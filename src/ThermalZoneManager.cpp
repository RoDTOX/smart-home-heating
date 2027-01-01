#include "ThermalZoneManager.h"
#include "App.h"
#include "TelemetryHistoryManager.h"
#include "NetworkConsole.h"
#include "OutputBank.h"
#include "EventLog.h"
#include "BoilerRadioTrigger.h"
#include "BleSensorScanner.h"
#include "DiagnosticEngine.h"
#include "TimeAndWeatherService.h"
#include "ZoneController.h"
#include "FaultInjector.h"
#include "HeatUpModel.h"
#include "PlantMonitor.h"
#include "SolarThrottle.h"
#include <time.h>
#include <algorithm>

ThermalZoneManager thermalZones;

ThermalZoneManager::ThermalZoneManager()
    : _lastScheduleEvalMs(0),
      _boilerDemand(false),
      _pumpControlEnabled(false),
      _pumpActive(false),
      _frostProtectionActive(false),
      _antiSeizeRunning(false),
      _antiSeizeStartMs(0),
      _lastAntiSeizeEpoch(0),
      // Placeholders until begin() loads the requirements §6 values from ParamStore
      _sensorTimeoutSec(1200UL),
      _hysteresis(0.3f),
      _windowThreshold(1.2f),
      _bootWarmupActive(true),
      _bootWarmupStartMs(0),
      _openLoopBypass(false),
      _lastBoilerOffTime(0),
      _lastBoilerOnTime(0),
      _lastEvaluationMs(0),
      _nvsSavePending(false),
      _nvsSavePendingMs(0) {

    _schedule.begin();
    _schedule.setEnabled(false);

    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        SmartWindow::resetState(_windowStates[i]);
        _tpi[i] = {0, 0.0f, 0.0f};
        _configs[i].tempOffset = 0.0f;
    }

    // No installation data in firmware (FR-11.1): names, sensors and targets come from ParamStore
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) clearZoneSlot(i);

    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        _statuses[i].state = ZONE_IDLE;
        _statuses[i].currentTemp = 0.0f;
        _statuses[i].sensorValid = false;
        _statuses[i].sensorFault = false;
        _statuses[i].frostActive = false;
        _statuses[i].demand = false;
        _statuses[i].relayEngaged = false;
        _statuses[i].stateChangedMs = 0;
        _statuses[i].isManualHold = false;
        _zoneRuntimeTodaySec[i] = 0;
        _zoneRuntimeYesterdaySec[i] = 0;
        _zoneRuntimeMsAcc[i] = 0;
        _relayTestExpireMs[i] = 0;
    }
    _lastZoneRuntimeMs = 0;
    _lastDay = 0;
}

static_assert(MAX_THERMAL_ZONES == PARAM_ZONES, "ParamStore zone records must match the zone count");
static_assert(MAX_THERMAL_ZONES <= SafetySupervisor::MAX_ZONES, "SafetySupervisor zone capacity must cover MAX_THERMAL_ZONES");
static_assert(sizeof(ScheduleConfig) <= 1984, "ScheduleConfig must fit in single NVS blob");

// A slot that is not a zone: no output (pin 0), switched off, so no loop over the slots can act on it

void ThermalZoneManager::applyRelay(uint8_t pin, bool active, uint8_t reason) {
    // The pin level and the NC / NO polarity are the business of OutputBank (R-A1, FR-15.1)
    int z = zoneUsingRelay(pin, SIZE_MAX);
    if (z < 0) outputBank.applyDirect(pin, active, reason);  // pump, or an output no zone uses
    else outputBank.applyValve(pin, active, reason, _configs[z].id);
}

// FR-62.1: the boiler side at the moment of an entry; reads state only
uint8_t ThermalZoneManager::eventContext() const {
    uint8_t c = 0;
    if (boilerRadio.isLastCommandOn()) c |= EVCTX_BOILER_ON;
    if (_safety.isOverrunActive()) c |= EVCTX_OVERRUN;
    if (boilerRadio.getPendingAction() == PENDING_OFF) c |= EVCTX_PENDING_OFF;
    if (boilerRadio.getPendingAction() == PENDING_ON) c |= EVCTX_PENDING_ON;
    if (_mode.isAutoMode()) c |= EVCTX_AUTO;
    return c;
}

void ThermalZoneManager::begin() {
    eventLog.setContextFn([]() { return thermalZones.eventContext(); });
    boilerRadio.setOnPermit([]() { return thermalZones.boilerOnPermitted(); });  // FR-2, every ON source
    zoneController.begin();
    loadConfig();
    loadSchedule();
    evaluateSchedule(millis());
    loadRuntimeFromFlash();

    _bootWarmupActive = true;
    _bootWarmupStartMs = millis();

    // NFR-1.4: every relay output driven closed, also those no zone uses after a reassignment
    static const uint8_t RELAY_PINS[] = {PIN_RELAY_ZONE_1, PIN_RELAY_ZONE_2, PIN_RELAY_ZONE_3, PIN_RELAY_SPARE};
    for (uint8_t pin : RELAY_PINS) {
        outputBank.claim(pin);
        applyRelay(pin, false, RS_BOOT);
    }
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        _statuses[i].state = _configs[i].enabled ? ZONE_WARMUP : ZONE_DISABLED;
        _statuses[i].relayEngaged = false;
        _statuses[i].stateChangedMs = millis();
    }
    _pumpActive = false;

    Serial.printf("[Thermal] Initialized: %u zones, Actuators: %s, Pump Relay 4: %s\n", (unsigned)_zoneCount,
        outputBank.normallyClosed() ? "NC (Normally Closed)" : "NO (Normally Open)",
        _pumpControlEnabled ? "ENABLED" : "DISABLED");
}

const ThermalZoneConfig& ThermalZoneManager::getConfig(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return _configs[0];
    return _configs[index];
}

const ThermalZoneStatus& ThermalZoneManager::getStatus(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return _statuses[0];
    return _statuses[index];
}


void ThermalZoneManager::triggerAntiSeizeExercise() {
    if (_antiSeizeRunning) return;
    _antiSeizeRunning = true;
    _antiSeizeStartMs = millis();
    netConsole.println(F("[Thermal] >>> ANTI-SEIZE EXERCISE STARTED (Pumps & Valves) <<<"));

    // Open all enabled actuators (skip relay-less monitor/bypass zones)
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled && _configs[i].relayPin != 0) {
            applyRelay(_configs[i].relayPin, true, RS_EXERCISE);
        }
    }
    // Start circulation pump if enabled
    if (_pumpControlEnabled) {
        applyRelay(PIN_RELAY_SPARE, true, RS_EXERCISE);
        _pumpActive = true;
    }
}


void ThermalZoneManager::setOpenLoopBypass(bool en) {
    _openLoopBypass = en;
    paramStore.set(Param::OpenLoopBypass, en ? 1 : 0);
}

void ThermalZoneManager::setAutoMode(bool autoMode) {
    App::ControlLock lock;
    bool prev = _mode.isAutoMode();
    if (_mode.setAutoMode(autoMode, millis())) {
        eventLog.add(EV_MODE, 0, RS_USER, 0, prev ? 1 : 0, autoMode ? 1 : 0);
    }
    if (!autoMode) _boilerDemand = false;  // MANUAL: a running boiler is the user's, only frost (FR-16.1) starts or stops it
    else {
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) _relayTestExpireMs[i] = 0;
    }
    persistConfig();
    netConsole.printf("[Thermal] Operation mode switched to: %s\n", _mode.isAutoMode() ? "AUTO" : "MANUAL");
}

uint32_t ThermalZoneManager::manualRemainingSec() const {
    return _mode.manualRemainingSec(millis(), (uint32_t)paramStore.get(Param::ManualTimeout));
}

void ThermalZoneManager::applySeasonChange(const SeasonChange& sc) {
    if (!sc.changed) return;
    paramStore.saveState(StateKey::SeasonHeating, sc.heating ? 1 : 0);
    paramStore.saveState(StateKey::SeasonDaysOn, 0);
    paramStore.saveState(StateKey::SeasonDaysOff, 0);
    netConsole.printf("[Season] %s (%s)\n", sc.heating ? "HEATING" : "SUMMER (global OFF)", sc.reason ? sc.reason : "");
}

void ThermalZoneManager::setSeasonMode(uint8_t mode) {
    paramStore.set(Param::SeasonMode, mode);
    applySeasonChange(_mode.setSeasonMode(mode));
}

// FR-12.2: ON after seasonOnDays days in a row below heatLimit, OFF after seasonOffDays days in a row above
// heatLimit + 2 C; season mode ON / OFF ignore the weather
void ThermalZoneManager::seasonNewDay(float mean) {
    uint8_t mode = (uint8_t)paramStore.get(Param::SeasonMode);
    if (mode != 0) return;
    applySeasonChange(_mode.seasonNewDay(mean, mode, paramStore.getf(Param::HeatLimit),
                                         (uint8_t)paramStore.get(Param::SeasonOnDays),
                                         (uint8_t)paramStore.get(Param::SeasonOffDays)));
    paramStore.saveState(StateKey::SeasonDaysOn, _mode.daysOn());
    paramStore.saveState(StateKey::SeasonDaysOff, _mode.daysOff());
}

// Once per tick: MANUAL timeout (FR-52), a new previous-day mean, the season safety net (FR-12.2)
void ThermalZoneManager::modeTick(uint32_t now) {
    bool cold = false;
    uint8_t seasonMode = (uint8_t)paramStore.get(Param::SeasonMode);
    if (!_mode.isSeasonHeating() && seasonMode == 0) {
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            if (_configs[i].enabled && _configs[i].controlMode != ZONE_CTRL_MONITOR && _statuses[i].sensorValid &&
                _statuses[i].currentTemp < fminf(_schedule.getConfig().levelTemps[LEVEL_NIGHT][i], TARGET_MAX_C)) {
                cold = true;
                break;
            }
        }
    }
    ModeTickResult mt = _mode.tick({now, (uint32_t)paramStore.get(Param::ManualTimeout), seasonMode, cold});
    if (mt.manualTimedOut) {
        netConsole.println(F("[Thermal] MANUAL timeout (manualTimeout), back to AUTO."));
        eventLog.add(EV_MODE, 0, RS_USER, 0, 0, 1);
        persistConfig();
        netConsole.printf("[Thermal] Operation mode switched to: %s\n", "AUTO");
    }
    applySeasonChange(mt.seasonChanged);

    uint32_t boostDur = (uint32_t)paramStore.get(Param::BoostDuration);
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {  // FR-39: a boost also ends after boostDuration, with or without time
        if (ModeManager::isBoostExpired(_statuses[i].isManualHold, _statuses[i].holdStartMs, now, boostDur)) {
            _statuses[i].isManualHold = false;
            netConsole.printf("[Thermal] Zone %u (%s) boost ended after boostDuration.\n",
                (unsigned int)_configs[i].id, _configs[i].name);
        }
    }
    float mean;
    if (timeAndWeather.takeNewDayMean(mean)) seasonNewDay(mean);
}

void ThermalZoneManager::setRelayManual(size_t index, bool on) {
    App::ControlLock lock;
    if (index >= MAX_THERMAL_ZONES || _mode.isAutoMode() || _configs[index].relayPin == 0) return;
    uint32_t now = millis();
    ThermalZoneStatus& st = _statuses[index];
    if (on) {
        if (!st.relayEngaged) {
            applyRelay(_configs[index].relayPin, true, RS_MANUAL);
            st.relayEngaged = true;
            _safety.syncValveState(index, true, now);
            st.stateChangedMs = now;
            eventLog.add(EV_INTERLOCK, 0, RS_MANUAL, _configs[index].id, _safety.getInterlockDelayMs() / 1000, 1);
        }
        st.demand = true;
        if (st.state != ZONE_FROST_GUARD && st.state != ZONE_HEATING) st.state = ZONE_WARMING_UP;
    } else {
        bool otherOpen = false;
        for (size_t j = 0; j < MAX_THERMAL_ZONES; j++) {
            if (j != index && _statuses[j].demand && valveOpen(j, now)) otherOpen = true;
        }
        if (!otherOpen && st.demand && valveOpen(index, now)) _safety.setOverrunKeeperZone((int8_t)index);  // FR-3: the last valve
        st.demand = false;
        arbitrateNow();  // closes the valve unless the boiler burns or the overrun runs (FR-3)
        if (st.relayEngaged) netConsole.printf("[Thermal][MANUAL] Zone %u valve held open: boiler ON or overrun (FR-3)\n", _configs[index].id);
    }
    netConsole.printf("[Thermal][MANUAL] Relay Zone %u switched to %s\n", _configs[index].id, on ? "ON" : "OFF");
}

bool ThermalZoneManager::setRelayTest(size_t index, bool on, uint32_t autoOffMs, bool* keptOpenBySafety) {
    App::ControlLock lock;
    if (keptOpenBySafety) *keptOpenBySafety = false;
    if (index >= _zoneCount || index >= MAX_THERMAL_ZONES || _mode.isAutoMode()) return false;
    setRelayManual(index, on);
    if (on) {
        _relayTestExpireMs[index] = millis() + (autoOffMs > 0 ? autoOffMs : 600000UL);
        if (_relayTestExpireMs[index] == 0) _relayTestExpireMs[index] = 1;
    } else {
        _relayTestExpireMs[index] = 0;
        if (keptOpenBySafety && _statuses[index].relayEngaged) *keptOpenBySafety = true;
    }
    return true;
}

uint32_t ThermalZoneManager::getRelayTestRemainingSec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES || _mode.isAutoMode() || _relayTestExpireMs[index] == 0) return 0;
    int32_t rem = (int32_t)(_relayTestExpireMs[index] - millis());
    return rem > 0 ? (uint32_t)(rem / 1000UL) : 0;
}

void ThermalZoneManager::setOtaQuiesce(bool active) {
    App::ControlLock lock;
    _otaQuiesced = active;
    netConsole.printf("[Thermal] OTA quiesce %s\n", active ? "ENABLED (waiting safe boiler OFF)" : "CLEARED (resuming heating)");
}

void ThermalZoneManager::setPumpManual(bool on) {
    App::ControlLock lock;
    // Relay 4 is the pump only with pump control on; otherwise it may be a zone output (FR-11.3)
    if (!_mode.isAutoMode() && _pumpControlEnabled) {
        if (on && !anyValveOpen(millis())) {  // FR-14.2, FR-14.5: not before a valve has been open for interlockDelay
            netConsole.println(F("[Thermal][MANUAL] Pump ON refused: no valve open for interlockDelay (FR-14.5)"));
            return;
        }
        _pumpActive = on;
        applyRelay(PIN_RELAY_SPARE, on, RS_MANUAL);
        netConsole.printf("[Thermal][MANUAL] Circulation Pump Relay 4 switched to %s\n", on ? "ON" : "OFF");
    }
}

void ThermalZoneManager::setBoilerManual(BoilerRadioTrigger& boiler, bool on) {
    App::ControlLock lock;
    if (!_mode.isAutoMode()) {
        if (on) {
            if (boiler.sendBoilerOn(false, RS_MANUAL)) {
                _lastBoilerOnTime = millis();
            }
        } else {
            if (boiler.sendBoilerOff(false, RS_MANUAL)) {
                _lastBoilerOffTime = millis();
            }
        }
    }
}

// FR-8.4: the first state that applies from the top; architecture §7 "Displayed zone state"
const char* ThermalZoneManager::getStateCode(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return "DISABLED";
    const ThermalZoneStatus& st = _statuses[index];
    if (_configs[index].controlMode == ZONE_CTRL_MONITOR) {
        if (!_configs[index].enabled || st.state == ZONE_DISABLED) return "DISABLED";
        if (st.sensorFault || st.state == ZONE_FAULT_TIMEOUT) return "FAULT";
        if (st.state == ZONE_WARMUP) return "ACQUIRING";
        return "MONITOR";
    }
    if (st.frostActive || st.state == ZONE_FROST_GUARD) return "FROST";
    if (!_configs[index].enabled || st.state == ZONE_DISABLED) return "DISABLED";
    if (st.sensorFault || st.state == ZONE_FAULT_TIMEOUT) return "FAULT";
    if (st.state == ZONE_WARMUP) return "ACQUIRING";
    if (st.state == ZONE_WINDOW_PAUSE || isWindowPauseActive(index)) return "WINDOW";
    if (_configs[index].controlMode == ZONE_CTRL_BYPASS && st.demand) return "HEATING";
    if (st.relayEngaged || st.state == ZONE_WARMING_UP || st.state == ZONE_HEATING) return "HEATING";
    return "IDLE";
}


bool ThermalZoneManager::evaluateTpi(size_t index, float target, uint32_t now) {
    if (index >= MAX_THERMAL_ZONES) return false;
    float temp = _statuses[index].currentTemp;
    float outT = timeAndWeather.getEffectiveOutdoorTemp();
    bool weatherValid = timeAndWeather.isWeatherValid() && !faultInjector.isWeatherLost();
    // FR-70: SolarThrottle factor + PB-146/DTC-202 20% fail-safe cap applied inside ZoneController
    // so both reported duty and actual demand pulse are capped (FR-16.1 frost protection unaffected).
    float maxDutyCap = solarThrottle.getThrottleFactor(index);
    if (plantMonitor.isZoneNoEffect(index) && !_statuses[index].frostActive && maxDutyCap > 0.20f) {
        maxDutyCap = 0.20f;
    }
    bool demand = zoneController.evaluateTpi(index, temp, target, now, outT, weatherValid, _hysteresis, maxDutyCap);
    _tpi[index].duty = zoneController.getDuty(index);
    _tpi[index].onMs = zoneController.getOnMs(index);
    return demand;
}

float ThermalZoneManager::getHumidityCompReduction(size_t index) const {
    // FR-71: Relative humidity compensation lowers target by up to 0.5 C at RH >= 60%
    if (index >= MAX_THERMAL_ZONES || !_configs[index].humidityComp) return 0.0f;
    const BleSensorData* sens = bleScanner.findSensorByMac(_configs[index].sensorMac);
    if (!sens || !_statuses[index].sensorValid || _statuses[index].sensorFault) return 0.0f;
    float rh = sens->humidity;
    if (rh < 60.0f) return 0.0f;
    float red = (rh - 60.0f) * 0.025f;
    return constrain(red, 0.0f, 0.5f);
}

float ThermalZoneManager::getEffectiveTargetTemp(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return DEFAULT_SETPOINT_TEMP;
    float baseTarget = _statuses[index].isManualHold ? fminf(_configs[index].targetTemp, TARGET_MAX_C) : getScheduleTargetTemp(index);
    float reduction = getHumidityCompReduction(index);
    return fmaxf(baseTarget - reduction, 5.0f);
}


uint32_t ThermalZoneManager::getBootWarmupElapsedSec() const {
    if (!_bootWarmupActive) return 0;
    return (millis() - _bootWarmupStartMs) / 1000;
}

uint32_t ThermalZoneManager::getBootWarmupRemainingSec() const {
    if (!_bootWarmupActive) return 0;
    uint32_t elapsed = millis() - _bootWarmupStartMs;
    if (elapsed >= 300000UL) return 0;
    return (300000UL - elapsed) / 1000;
}

size_t ThermalZoneManager::getPairedZoneCount() const {
    size_t count = 0;
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled && (strlen(_configs[i].sensorMac) > 0 || strlen(_configs[i].sensorName) > 0)) {
            count++;
        }
    }
    return count;
}

size_t ThermalZoneManager::getAcquiredZoneCount() const {
    size_t count = 0;
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled && _statuses[i].sensorValid) {
            count++;
        }
    }
    return count;
}

void ThermalZoneManager::checkAntiSeizeSchedule(uint32_t now) {
    time_t nowEpoch = time(nullptr);
    if (nowEpoch < 1700000000) {
        return; // Wait until NTP is synced before scheduling anti-seize
    }
    // First boot with NTP synchronized: record now to prevent immediate triggering
    if (_lastAntiSeizeEpoch == 0) {
        _lastAntiSeizeEpoch = (uint32_t)nowEpoch;
        _nvsSavePending = true;
        _nvsSavePendingMs = now;
        return;
    }
    // If boiler/pumps ran within the last 7 days, defer anti-seize
    if (_lastBoilerOnTime > 0 && (now - _lastBoilerOnTime < 604800000UL)) {
        return;
    }
    // Run anti-seize exercise every 7 days (604800 seconds)
    if ((uint32_t)nowEpoch - _lastAntiSeizeEpoch >= 604800UL) {
        triggerAntiSeizeExercise();
    }
}

bool ThermalZoneManager::hasBypassDemand() const {
    for (size_t i = 0; i < _zoneCount && i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled && _configs[i].controlMode == ZONE_CTRL_BYPASS && _statuses[i].demand) {
            return true;
        }
    }
    return false;
}

bool ThermalZoneManager::hasEnabledBypass() const {
    for (size_t i = 0; i < _zoneCount && i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled && _configs[i].controlMode == ZONE_CTRL_BYPASS) {
            return true;
        }
    }
    return false;
}

bool ThermalZoneManager::boilerOnPermitted() const {
    return _safety.boilerOnPermitted(millis(), _mode.isAutoMode(), _openLoopBypass, hasBypassDemand());  // FR-2 & FR-1.3
}

// FR-3: the overrun starts with the OFF of a lit flame (a start cancelled before the ON never lit it, FR-3.2) and
// lasts `overrun`; the compare is wrap-safe (PB-7)
void ThermalZoneManager::trackBoilerState(uint32_t now) {
    SafetySupervisor::OverrunTransition tr = _safety.trackBoilerState(now, boilerRadio.isLastCommandOn());
    if (tr == SafetySupervisor::OverrunTransition::Started) {
        eventLog.add(EV_OVERRUN, 0, RS_NONE, 0, _safety.getPumpOverrunMs() / 1000, 1);
        netConsole.printf("[Thermal] Overrun started: the last valve stays open for %u s (FR-3).\n",
                          _safety.getPumpOverrunMs() / 1000);
    } else if (tr == SafetySupervisor::OverrunTransition::Finished) {
        eventLog.add(EV_OVERRUN, 0, RS_NONE, 0, 0, 2);
        netConsole.println(F("[Thermal] Overrun finished (FR-3)."));
    }
}

// FR-37, FR-3: every valve follows its zone's demand. The last valve that was open stays open while the boiler is
// ON or PENDING_OFF and during the overrun; it closes at the next tick after that. A valve counts for the boiler
// once it has been energised for interlockDelay (FR-2), frost zones included (FR-16.1).
void ThermalZoneManager::arbitrateValves(uint32_t now, bool& anyReady, bool& anyReadyFrost) {
    uint32_t demandMask = 0;
    uint32_t frostMask = 0;
    uint32_t bypassMask = 0;
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        uint32_t bit = 1UL << i;
        if (_configs[i].controlMode == ZONE_CTRL_MONITOR) continue;
        if (_configs[i].controlMode == ZONE_CTRL_BYPASS) {
            if (_configs[i].enabled) {
                bypassMask |= bit;
                if (_statuses[i].demand) demandMask |= bit;
                if (_statuses[i].frostActive) frostMask |= bit;
            }
            continue;
        }
        if (_statuses[i].demand) demandMask |= bit;
        if (_statuses[i].frostActive) frostMask |= bit;
    }

    SafetySupervisor::ValveAction actions[MAX_THERMAL_ZONES];
    _safety.arbitrateValves(now, boilerRadio.isLastCommandOn(), demandMask, frostMask,
                            MAX_THERMAL_ZONES, anyReady, anyReadyFrost, actions, bypassMask);

    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        ThermalZoneStatus& st = _statuses[i];
        if (_configs[i].controlMode == ZONE_CTRL_MONITOR) {
            st.relayEngaged = false;
            st.demand = false;
            continue;
        }
        if (_configs[i].controlMode == ZONE_CTRL_BYPASS) {
            st.relayEngaged = false;
            if (_configs[i].enabled && !st.frostActive && st.state != ZONE_FAULT_TIMEOUT &&
                st.state != ZONE_WARMUP && st.state != ZONE_WINDOW_PAUSE) {
                if (st.demand && st.state != ZONE_HEATING) {
                    st.state = ZONE_HEATING;
                    st.stateChangedMs = now;
                } else if (!st.demand && (st.state == ZONE_HEATING || st.state == ZONE_WARMING_UP)) {
                    st.state = ZONE_IDLE;
                    st.stateChangedMs = now;
                }
            }
            continue;
        }
        const SafetySupervisor::ValveAction& act = actions[i];

        if (act.has(SafetySupervisor::VA_OPEN_CHANGED)) {
            bool open = act.has(SafetySupervisor::VA_OPEN_TARGET);
            if (open) {
                applyRelay(_configs[i].relayPin, true, st.frostActive ? RS_FROST : (_mode.isAutoMode() ? RS_DEMAND : RS_MANUAL));
                st.relayEngaged = true;
                st.stateChangedMs = now;
                eventLog.add(EV_INTERLOCK, 0, RS_NONE, _configs[i].id, _safety.getInterlockDelayMs() / 1000, 1);
                if (st.state != ZONE_FROST_GUARD) st.state = ZONE_WARMING_UP;
                netConsole.printf("[Thermal] Actuator Zone %u (%s) opening on pin %u. Waiting %u s...\n",
                    _configs[i].id, _configs[i].name, _configs[i].relayPin, _safety.getInterlockDelayMs() / 1000);
            } else {
                bool wasHeld = act.has(SafetySupervisor::VA_OVERRUN_END);
                applyRelay(_configs[i].relayPin, false,
                           wasHeld ? RS_OVERRUN_END
                                   : (st.state == ZONE_FAULT_TIMEOUT ? RS_SENSOR_LOSS : (_mode.isAutoMode() ? RS_NO_DEMAND : RS_MANUAL)));
                st.relayEngaged = false;
                st.stateChangedMs = now;
                if (st.state == ZONE_HEATING || st.state == ZONE_WARMING_UP || st.state == ZONE_FROST_GUARD) st.state = ZONE_IDLE;
                netConsole.printf("[Thermal] Zone %u (%s) closed relay on pin %u.\n", _configs[i].id, _configs[i].name, _configs[i].relayPin);
            }
        } else if (st.demand && (st.state == ZONE_WARMING_UP || st.state == ZONE_IDLE) && _safety.valveOpen(i, now)) {
            st.state = ZONE_HEATING;
            st.stateChangedMs = now;
            netConsole.printf("[Thermal] Actuator Zone %u (%s) fully OPEN. Circuit ready!\n", _configs[i].id, _configs[i].name);
        }

        if (act.has(SafetySupervisor::VA_HOLD_STARTED)) {
            eventLog.add(EV_OVERRUN, 0, RS_NO_DEMAND, _configs[i].id, 0, 3);
        }
        if (act.has(SafetySupervisor::VA_INTERLOCK_DONE)) {
            eventLog.add(EV_INTERLOCK, 0, RS_NONE, _configs[i].id, act.interlockElapsedSec, 2);
        }
    }
}

void ThermalZoneManager::arbitrateNow() {
    uint32_t now = millis();
    bool ready, readyFrost;
    trackBoilerState(now);
    arbitrateValves(now, ready, readyFrost);
}

// FR-16.1: any zone, enabled or disabled, with an accepted reading below frostTemp heats in every mode until
// frostTemp + 1.5 C; the interlock (FR-2) and the burner guard (FR-4) still apply, because it is only a demand
void ThermalZoneManager::evaluateFrost(size_t index, bool found, float currentTemp) {
    ThermalZoneStatus& st = _statuses[index];
    SafetySupervisor::FrostEvalResult res = _safety.evaluateFrost(st.frostActive, found, currentTemp);
    st.frostActive = res.frostActive;
    if (st.frostActive) {
        _frostProtectionActive = true;
        st.demand = true;
        st.state = ZONE_FROST_GUARD;
        if (res.becameActive) {
            eventLog.add(EV_FROST, 0, RS_FROST, _configs[index].id, 0, 1);
            netConsole.printf("[Thermal][FROST GUARD] Heating triggered on Zone %u (%s): %.1f C < %.1f C\n",
                _configs[index].id, _configs[index].name, currentTemp, _safety.getFreezeProtectionTemp());
        }
    } else if (res.becameInactive) {
        eventLog.add(EV_FROST, 0, RS_FROST, _configs[index].id, 1, 0);
        st.demand = false;  // AUTO recomputes it right after; MANUAL returns to the user's request (closed)
        if (st.state == ZONE_FROST_GUARD) st.state = st.relayEngaged ? ZONE_HEATING : ZONE_IDLE;
    }
}

void ThermalZoneManager::update(BoilerRadioTrigger& boiler) {
    App::ControlLock lock;
    uint32_t now = millis();
    if (now - _lastEvaluationMs < 950) {
        return;
    }
    _lastEvaluationMs = now;

    // Handle ongoing Anti-Seize Exercise (20s duration)
    if (_antiSeizeRunning) {
        if (now - _antiSeizeStartMs >= 20000UL) {
            _antiSeizeRunning = false;
            time_t nowEpoch = time(nullptr);
            if (nowEpoch >= 1700000000) {
                _lastAntiSeizeEpoch = (uint32_t)nowEpoch;
            }
            _nvsSavePending = true;
            _nvsSavePendingMs = now;

            // Turn off pump
            if (_pumpControlEnabled) {
                applyRelay(PIN_RELAY_SPARE, false, RS_EXERCISE);
                _pumpActive = false;
            }
            // Restore every relay to its zone's valve state; a zone switched off during the exercise closes
            for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
                applyRelay(_configs[i].relayPin, _statuses[i].relayEngaged, RS_EXERCISE);
            }
            netConsole.println(F("[Thermal] Anti-seize exercise completed successfully."));
        }
        return; // Don't run standard logic during exercise
    }

    // Periodic schedule evaluation (every 10s)
    if (_schedule.isEnabled() && (now - _lastScheduleEvalMs >= 10000UL || _lastScheduleEvalMs == 0)) {
        _lastScheduleEvalMs = now;
        evaluateSchedule(now);
    }

    // Periodic check for anti-seize
    checkAntiSeizeSchedule(now);

    modeTick(now);

    // Safety auto-off for manual relay tests (10 min default)
    if (!_mode.isAutoMode()) {
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            if (_relayTestExpireMs[i] != 0 && (int32_t)(now - _relayTestExpireMs[i]) >= 0) {
                _relayTestExpireMs[i] = 0;
                setRelayManual(i, false);
                netConsole.printf("[Thermal][MANUAL] Zone %u relay test auto-off (safety timeout)\n", _configs[i].id);
            }
        }
    }

    // 1. Evaluate heat demand per zone
    _frostProtectionActive = false;

    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        float currentTemp = -999.0f;
        bool found = false;
        uint32_t timeoutMs = _sensorTimeoutSec * 1000UL;

        // Direct Native BLE Sensor Resolution
        if (faultInjector.isSensorLost(_configs[i].id)) {
            found = false;
        } else {
            if (strlen(_configs[i].sensorMac) > 0) {
                const BleSensorData* ble = bleScanner.findSensorByMac(_configs[i].sensorMac);
                if (ble && ble->valid && (millis() - ble->lastSeenMs < timeoutMs)) {
                    currentTemp = ble->temperature + _configs[i].tempOffset;
                    found = true;
                }
            }

            if (!found && strlen(_configs[i].sensorName) > 0) {
                const BleSensorData* ble = bleScanner.findSensorByName(_configs[i].sensorName);
                if (ble && ble->valid && (millis() - ble->lastSeenMs < timeoutMs)) {
                    currentTemp = ble->temperature + _configs[i].tempOffset;
                    found = true;
                }
            }
        }

        if (found) {
            _statuses[i].sensorValid = true;
            _statuses[i].sensorFault = false;
            _statuses[i].currentTemp = currentTemp;
        } else {
            _statuses[i].sensorValid = false;
        }

        if (_configs[i].controlMode == ZONE_CTRL_MONITOR) {
            _statuses[i].demand = false;
            _statuses[i].frostActive = false;
            _statuses[i].relayEngaged = false;
            if (!_configs[i].enabled) {
                _statuses[i].state = ZONE_DISABLED;
                _statuses[i].sensorFault = false;
                diagEngine.clearDtc(Dtc::ERR_SENSOR_TIMEOUT, _configs[i].id);
            } else if (found) {
                if (_statuses[i].state == ZONE_FAULT_TIMEOUT) {
                    eventLog.add(EV_SENSOR, 0, RS_NONE, _configs[i].id, 1, 0);
                    diagEngine.clearDtc(Dtc::ERR_SENSOR_TIMEOUT, _configs[i].id);
                }
                _statuses[i].state = ZONE_IDLE;
            } else if (_bootWarmupActive && !faultInjector.isSensorLost(_configs[i].id) && _statuses[i].state == ZONE_WARMUP) {
                _statuses[i].sensorFault = false;
            } else {
                bool newFault = _statuses[i].state != ZONE_FAULT_TIMEOUT;
                _statuses[i].sensorFault = true;
                _statuses[i].state = ZONE_FAULT_TIMEOUT;
                if (newFault) {
                    eventLog.add(EV_SENSOR, 0, RS_SENSOR_LOSS, _configs[i].id, 0, 1);
                    char dtcMsg[64];
                    snprintf(dtcMsg, sizeof(dtcMsg), "Zone %u monitor sensor timeout >%us", _configs[i].id, _sensorTimeoutSec);
                    diagEngine.raiseDtc(Dtc::ERR_SENSOR_TIMEOUT, dtcMsg, SEV_ERROR, _configs[i].id);
                }
            }
            continue;
        }

        if (!_configs[i].enabled) {
            bool manualRelayTestActive = (!_mode.isAutoMode() && _relayTestExpireMs[i] != 0);
            if (!manualRelayTestActive) {
                _statuses[i].state = ZONE_DISABLED;
                _statuses[i].demand = false;
            }
            _statuses[i].sensorFault = false;
            diagEngine.clearDtc(Dtc::ERR_SENSOR_TIMEOUT, _configs[i].id);  // a disabled zone has no sensor fault
            evaluateFrost(i, found, currentTemp);  // FR-16.1: a disabled zone is protected too
            continue;                              // its valve follows demand in arbitrateValves
        }

        if (found) {
            // Evaluate Open Window Detection
            evaluateWindowDetection(i, currentTemp, now);

            // Transition from warmup, timeout or re-enabled to normal state
            if (_statuses[i].state == ZONE_WARMUP || _statuses[i].state == ZONE_DISABLED) {
                _statuses[i].state = _statuses[i].demand ? ZONE_HEATING : ZONE_IDLE;
                size_t acquired = getAcquiredZoneCount();
                size_t paired = getPairedZoneCount();
                uint32_t elapsed = (now - _bootWarmupStartMs) / 1000;
                netConsole.printf("[INIT]   * Sensor Discovery: Acquired (%u/%u): %s -> %.1f \xC2\xB0""C at %us\n",
                                  (unsigned int)acquired, (unsigned int)paired,
                                  _configs[i].name, currentTemp, elapsed);
            } else if (_statuses[i].state == ZONE_FAULT_TIMEOUT) {
                _statuses[i].state = _statuses[i].demand ? ZONE_HEATING : ZONE_IDLE;
                eventLog.add(EV_SENSOR, 0, RS_NONE, _configs[i].id, 1, 0);
                diagEngine.clearDtc(Dtc::ERR_SENSOR_TIMEOUT, _configs[i].id);  // first accepted reading (FR-16.2)
                netConsole.printf("[Thermal] Zone %u (%s) sensor recovered: %.1f \xC2\xB0""C\n",
                                  _configs[i].id, _configs[i].name, currentTemp);
            }

            evaluateFrost(i, found, currentTemp);  // FR-16.1

            // Time-proportional control (only if autoMode and not forced by frost guard)
            if (_mode.isAutoMode() && !_statuses[i].frostActive) {
                if (isWindowPauseActive(i)) {
                    if (_statuses[i].state != ZONE_WINDOW_PAUSE) {
                        zoneController.stopCycle(i, now);
                        netConsole.printf("[Thermal][WINDOW] Zone %u (%s) valve PAUSED after open window.\n",
                                          _configs[i].id, _configs[i].name);
                    }
                    _statuses[i].demand = false;
                    _statuses[i].state = ZONE_WINDOW_PAUSE;
                } else {
                    if (_statuses[i].state == ZONE_WINDOW_PAUSE) { _statuses[i].state = ZONE_IDLE; _statuses[i].stateChangedMs = now; } // pause over: leave the stale state (FR-8.4)
                    _statuses[i].demand = _mode.isSeasonHeating() && evaluateTpi(i, getEffectiveTargetTemp(i), now);  // global OFF: no heat (FR-64)
                }
            }
        } else {
            evaluateFrost(i, false, 0.0f);  // no accepted reading: no frost duty (FR-16.1), FR-51 covers the loss
            if (_bootWarmupActive && !faultInjector.isSensorLost(_configs[i].id) && _statuses[i].state == ZONE_WARMUP) {
                _statuses[i].sensorValid = false;
                _statuses[i].sensorFault = false;
                _statuses[i].state = ZONE_WARMUP;
            } else {
                // Sensor missing > timeout: FR-51 Fallback Duty (fixes PB-23, PB-61)
                bool newFault = _statuses[i].state != ZONE_FAULT_TIMEOUT;
                _statuses[i].sensorValid = false;
                _statuses[i].sensorFault = true;
                _statuses[i].state = ZONE_FAULT_TIMEOUT;

                if (newFault) eventLog.add(EV_SENSOR, 0, RS_SENSOR_LOSS, _configs[i].id, 0, 1);
                if (newFault) {
                    char dtcMsg[64];
                    snprintf(dtcMsg, sizeof(dtcMsg), "Zone %u sensor timeout >%us - fallback heating active", _configs[i].id, _sensorTimeoutSec);
                    diagEngine.raiseDtc(Dtc::ERR_SENSOR_TIMEOUT, dtcMsg, SEV_ERROR, _configs[i].id);
                }

                if (_configs[i].controlMode == ZONE_CTRL_BYPASS) {
                    // Safety: bypass zone without sensor never fires boiler blindly (DTC-101 only)
                    _statuses[i].demand = false;
                    _tpi[i].duty = 0.0f;
                    _tpi[i].onMs = 0;
                } else if (_mode.isAutoMode() && !_statuses[i].frostActive) {
                    // FR-51: In AUTO mode, zone in FAULT keeps heating with learned duty or faultDuty
                    float outT = timeAndWeather.getOutdoorTemperature();
                    bool weatherValid = timeAndWeather.isWeatherValid() && !faultInjector.isWeatherLost();
                    float faultDutyPct = (float)paramStore.get(Param::FaultDuty);
                    float faultFrostOutdoor = (float)paramStore.get(Param::FaultFrostOutdoor);
                    _statuses[i].demand = zoneController.evaluateFaultDuty(i, now, outT, weatherValid,
                                                                         _mode.isSeasonHeating(), faultDutyPct, faultFrostOutdoor);
                    _tpi[i].duty = zoneController.getDuty(i);
                    _tpi[i].onMs = zoneController.getOnMs(i);
                }
            }
        }
    }

    // Evaluate Boot Warmup completion or expiration (5 min = 300,000 ms)
    if (_bootWarmupActive) {
        size_t paired = getPairedZoneCount();
        size_t acquired = getAcquiredZoneCount();
        if (paired > 0 && acquired >= paired) {
            _bootWarmupActive = false;
            eventLog.add(EV_WARMUP, 0, RS_NONE, 0, acquired, paired);
            netConsole.printf("[INIT]   * Sensor Discovery: All %u room sensors acquired in %us! System fully operational.\n",
                              (unsigned int)paired, (unsigned int)((now - _bootWarmupStartMs) / 1000));
        } else if (now - _bootWarmupStartMs >= 300000UL) {
            _bootWarmupActive = false;
            eventLog.add(EV_WARMUP, 0, RS_NONE, 0, acquired, paired);
            netConsole.printf("[INIT]   * Sensor Discovery: Warmup cutoff (300s): %u/%u sensors acquired. Activating system for operational zones.\n",
                              (unsigned int)acquired, (unsigned int)paired);
            for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
                if (_configs[i].enabled && !_statuses[i].sensorValid) {
                    _statuses[i].state = ZONE_FAULT_TIMEOUT;
                    _statuses[i].sensorFault = true;
                    eventLog.add(EV_SENSOR, 0, RS_SENSOR_LOSS, _configs[i].id, 0, 1);
                    char dtcMsg[64];
                    snprintf(dtcMsg, sizeof(dtcMsg), "Zone %u sensor missing at boot warmup cutoff", _configs[i].id);
                    diagEngine.raiseDtc(Dtc::ERR_SENSOR_TIMEOUT, dtcMsg, SEV_ERROR, _configs[i].id);
                }
            }
        }
        // Acquired operational zones can begin normal heating immediately;
        // zones still waiting for BLE sensors stay safe in ZONE_WARMUP (valves closed).
    }

    // 2. Valves (FR-37, FR-3, FR-16.1): the overrun window first, then every valve follows its demand
    trackBoilerState(now);
    bool anyZoneReadyForBoiler = false;
    bool anyFrostZoneReady = false;
    arbitrateValves(now, anyZoneReadyForBoiler, anyFrostZoneReady);

    // Self-check (FR-3, FR-4): the boiler never burns with no open flow path; a violation ends the run at once
    if (boiler.isLastCommandOn() && !(!_mode.isAutoMode() && _openLoopBypass)) {
        bool anyEnergised = false;
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) anyEnergised = anyEnergised || _statuses[i].relayEngaged;
        if (!anyEnergised && !hasEnabledBypass()) {
            netConsole.println(F("[Thermal] SAFETY SELF-CHECK: boiler ON with every valve closed (FR-3), forced OFF."));
            boiler.sendBoilerOff(true, RS_SAFETY);
        }
    }

    // 3. Pump guard (FR-14.2, FR-14.3, FR-14.5): ON while a valve is open or a bypass loop marked bypassNeedsPump runs
    if (_pumpControlEnabled) {
        bool bypassPumpWanted = false;
        for (size_t i = 0; i < _zoneCount && i < MAX_THERMAL_ZONES; i++) {
            if (_configs[i].enabled && _configs[i].controlMode == ZONE_CTRL_BYPASS && _configs[i].bypassNeedsPump &&
                (_statuses[i].demand || boiler.isLastCommandOn() || _safety.isOverrunActive())) {
                bypassPumpWanted = true;
                break;
            }
        }
        bool pumpWanted = anyValveOpen(now) || bypassPumpWanted;
        if (pumpWanted != _pumpActive && (_mode.isAutoMode() || !pumpWanted || anyFrostZoneReady || _safety.isOverrunActive())) {
            applyRelay(PIN_RELAY_SPARE, pumpWanted, RS_PUMP_GUARD);
            _pumpActive = pumpWanted;
            netConsole.printf("[Thermal] Circulation Pump (Relay 4) %s.\n", pumpWanted ? "STARTED" : "STOPPED");
        }
    }

    // 4. Boiler (FR-2, FR-4): AUTO follows the zones; MANUAL only frost (FR-16.1) starts or stops it
    bool wantOn = _mode.isAutoMode() ? anyZoneReadyForBoiler : anyFrostZoneReady;
    if (_otaQuiesced && !anyFrostZoneReady) wantOn = false;  // OTA quiesce: FR-16.1 frost still wins
    if (wantOn) {
        _boilerDemand = true;
        if (boiler.getPendingAction() == PENDING_OFF) boiler.cancelPendingAction(RS_DEMAND);  // desired ON again (FR-32)
        if (!boiler.isLastCommandOn()) {
            uint8_t guardWhy = RS_NONE;
            if (boiler.canTransmit(true, nullptr, nullptr, &guardWhy)) {
                if (boiler.sendBoilerOn(false, _mode.isAutoMode() ? RS_DEMAND : RS_FROST)) {
                    _lastBoilerOnTime = now;
                    netConsole.println(F("[Thermal] BOILER START commanded via RF 433MHz!"));
                }
            } else if (boiler.getPendingAction() != PENDING_ON) {
                boiler.setPendingAction(PENDING_ON, guardWhy);
                netConsole.println(F("[Thermal] BOILER START queued (Anti-short-cycling guard active)..."));
            }
        }
    } else if (_mode.isAutoMode() ? (_boilerDemand || boiler.isLastCommandOn()) : _boilerDemand) {
        bool flameWasActive = boiler.isLastCommandOn();
        _boilerDemand = false;
        _lastBoilerOffTime = now;
        if (flameWasActive) {
            // the valve of the last zone stays open while the OFF waits (PENDING_OFF) and for the overrun (FR-3)
            uint8_t guardWhy = RS_NONE;
            if (boiler.canTransmit(false, nullptr, nullptr, &guardWhy)) {
                if (boiler.sendBoilerOff(false, RS_NO_DEMAND)) {
                    netConsole.println(F("[Thermal] BOILER STOP commanded via RF 433MHz!"));
                }
            } else if (boiler.getPendingAction() != PENDING_OFF) {
                boiler.setPendingAction(PENDING_OFF, guardWhy);
                netConsole.println(F("[Thermal] BOILER STOP queued (Anti-short-cycling guard active)..."));
            }
        } else if (boiler.getPendingAction() == PENDING_ON) {
            boiler.cancelPendingAction(RS_DEMAND_LOST);
            netConsole.println(F("[Thermal] Pending boiler start CANCELLED (demand dropped before ignition, FR-3.2)."));
        }
    }

    // Accumulate active heating runtime per zone
    uint32_t nowMs = millis();
    static uint32_t lastFlashSaveMs = 0;
    if (_lastZoneRuntimeMs == 0) {
        _lastZoneRuntimeMs = nowMs;
    } else {
        uint32_t deltaMs = nowMs - _lastZoneRuntimeMs;
        _lastZoneRuntimeMs = nowMs;
        for (size_t i = 0; i < _zoneCount && i < MAX_THERMAL_ZONES; i++) {
            bool active = _statuses[i].relayEngaged ||
                          (_configs[i].controlMode == ZONE_CTRL_BYPASS && _configs[i].enabled &&
                           _statuses[i].demand && boiler.isLastCommandOn());
            if (active) {
                _zoneRuntimeMsAcc[i] += deltaMs;
                if (_zoneRuntimeMsAcc[i] >= 1000) {
                    uint32_t addSec = _zoneRuntimeMsAcc[i] / 1000;
                    _zoneRuntimeTodaySec[i] += addSec;
                    _zoneRuntimeMsAcc[i] %= 1000;
                    if (addSec > 0) _runtimeDirty = true;
                }
            }
        }
        if (_runtimeDirty && nowMs - lastFlashSaveMs >= 60000UL) {
            saveRuntimeToFlash();
            lastFlashSaveMs = nowMs;
        }
    }
}

