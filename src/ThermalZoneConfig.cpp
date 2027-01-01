#include "ThermalZoneManager.h"
#include "App.h"
#include "TelemetryHistoryManager.h"
#include "NetworkConsole.h"
#include "OutputBank.h"
#include "EventLog.h"
#include "BleSensorScanner.h"
#include "DiagnosticEngine.h"
#include "TimeAndWeatherService.h"
#include "ZoneController.h"
#include <math.h>

void ThermalZoneManager::clearZoneSlot(size_t i) {
    memset(&_configs[i], 0, sizeof(_configs[i]));
    _configs[i].id = i + 1;
    _configs[i].targetTemp = DEFAULT_SETPOINT_TEMP;
    _configs[i].controlMode = ZONE_CTRL_VALVE;
    _configs[i].bypassNeedsPump = false;
    _statuses[i] = ThermalZoneStatus();
    _statuses[i].state = ZONE_DISABLED;
    _tpi[i] = {0, 0.0f, 0.0f};
    SmartWindow::resetState(_windowStates[i]);
}

void ThermalZoneManager::loadConfig() {
    _safety.setInterlockDelayMs((uint32_t)paramStore.get(Param::InterlockDelay) * 1000UL);
    _safety.setPumpOverrunMs((uint32_t)paramStore.get(Param::Overrun) * 1000UL);
    _hysteresis = paramStore.getf(Param::Hysteresis);
    _sensorTimeoutSec = (uint32_t)paramStore.get(Param::SensorTimeout);
    _safety.setFreezeProtectionTemp(paramStore.getf(Param::FrostTemp));
    _windowThreshold = paramStore.getf(Param::WindowThreshold);

    _heatingType = (uint8_t)paramStore.get(Param::HeatingType);
    _openLoopBypass = paramStore.get(Param::OpenLoopBypass) != 0;
    outputBank.setNormallyClosed(paramStore.get(Param::ActuatorType) == 0);
    _pumpControlEnabled = paramStore.get(Param::PumpOutput) != 0;
    _mode.loadState(paramStore.state(StateKey::AutoMode) != 0, millis(),
                    paramStore.state(StateKey::SeasonHeating) != 0,
                    (uint8_t)paramStore.state(StateKey::SeasonDaysOn),
                    (uint8_t)paramStore.state(StateKey::SeasonDaysOff),
                    (uint8_t)paramStore.get(Param::SeasonMode));
    _lastAntiSeizeEpoch = paramStore.state(StateKey::AntiSeizeEpoch);

    uint32_t stored = paramStore.state(StateKey::ZoneCount);
    _zoneCount = (uint8_t)(stored > MAX_THERMAL_ZONES ? 0 : stored);
    for (size_t i = 0; i < _zoneCount; i++) {
        const ZoneRecord z = paramStore.zone(i);
        strlcpy(_configs[i].name, z.name, sizeof(_configs[i].name));
        strlcpy(_configs[i].sensorMac, z.sensorMac, sizeof(_configs[i].sensorMac));
        strlcpy(_configs[i].sensorName, z.sensorName, sizeof(_configs[i].sensorName));
        _configs[i].relayPin = z.relayPin;
        _configs[i].enabled = z.enabled != 0;
        _configs[i].solarGain = z.solarGain != 0;
        _configs[i].circuits = (z.circuits >= 1 && z.circuits <= 16) ? z.circuits : ((i == 0) ? 3 : 2);
        _configs[i].humidityComp = z.humidityComp != 0;
        _configs[i].heatingType = z.heatingType <= 1 ? z.heatingType : 0;
        _configs[i].controlMode = z.controlMode <= ZONE_CTRL_BYPASS
            ? z.controlMode
            : (z.relayPin == 0 ? ZONE_CTRL_MONITOR : ZONE_CTRL_VALVE);
        _configs[i].bypassNeedsPump = z.bypassNeedsPump != 0;
        _configs[i].tempOffset = z.offsetC10 / 10.0f;
        _configs[i].targetTemp = z.targetC10 / 10.0f;
        _tpi[i].integral = paramStore.learned(i) / 1000.0f;
    }
    // A relay output serves one zone (FR-11.3): a record left half moved by a power cut is switched off, not trusted
    for (size_t i = 0; i < _zoneCount; i++) {
        if (_configs[i].relayPin == 0) continue;
        for (size_t j = 0; j < i; j++) {
            if (_configs[i].relayPin == _configs[j].relayPin && _configs[i].enabled) {
                netConsole.printf("[Params] zone %u shares relay %u with zone %u: switched off\n", (unsigned)(i + 1),
                                  _configs[i].relayPin, (unsigned)(j + 1));
                _configs[i].enabled = false;
            }
        }
    }
}

// Hands every zone record and state value to ParamStore, which writes only what changed (NFR-2.9).
void ThermalZoneManager::persistConfig() {
    paramStore.saveState(StateKey::ZoneCount, _zoneCount);
    for (size_t i = 0; i < _zoneCount; i++) {
        ZoneRecord z;
        memset(&z, 0, sizeof(z));
        strlcpy(z.name, _configs[i].name, sizeof(z.name));
        strlcpy(z.sensorMac, _configs[i].sensorMac, sizeof(z.sensorMac));
        strlcpy(z.sensorName, _configs[i].sensorName, sizeof(z.sensorName));
        z.relayPin = _configs[i].relayPin;
        z.enabled = _configs[i].enabled ? 1 : 0;
        z.solarGain = _configs[i].solarGain ? 1 : 0;
        z.circuits = _configs[i].circuits >= 1 && _configs[i].circuits <= 16 ? _configs[i].circuits : 1;
        z.humidityComp = _configs[i].humidityComp ? 1 : 0;
        z.heatingType = _configs[i].heatingType <= 1 ? _configs[i].heatingType : 0;
        z.controlMode = _configs[i].controlMode <= ZONE_CTRL_BYPASS ? _configs[i].controlMode : ZONE_CTRL_VALVE;
        z.bypassNeedsPump = _configs[i].bypassNeedsPump ? 1 : 0;
        z.offsetC10 = (int16_t)lroundf(_configs[i].tempOffset * 10);
        z.targetC10 = (int16_t)lroundf(_configs[i].targetTemp * 10);
        paramStore.saveZone(i, z);
    }
    paramStore.saveState(StateKey::AutoMode, _mode.isAutoMode() ? 1 : 0);
    paramStore.saveState(StateKey::AntiSeizeEpoch, _lastAntiSeizeEpoch);
}

// Rule R-A8: debounced NVS writes run in loop(), not in the control task
void ThermalZoneManager::flushPendingNvs() {
    App::ControlLock lock;
    uint32_t now = millis();
    if (_nvsSavePending && now >= _nvsSavePendingMs) {
        _nvsSavePending = false;
        persistConfig();
    }
}


int ThermalZoneManager::zoneUsingRelay(uint8_t pin, size_t exceptIndex) const {
    if (pin == 0) return -1;
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        if (i != exceptIndex && _configs[i].relayPin == pin) return (int)i;
    }
    return -1;
}

bool ThermalZoneManager::setPumpControlEnabled(bool enabled) {
    if (_pumpControlEnabled == enabled) return true;
    // FR-11.3: the pump relay must not be a zone output or the wired boiler relay
    if (enabled && boilerRadio.getLinkType() == BoilerLinkType::Wired) return false;
    if (enabled && zoneUsingRelay(getPumpRelayPin(), SIZE_MAX) >= 0) return false;
    _pumpControlEnabled = enabled;
    if (!enabled && _pumpActive) {
        applyRelay(PIN_RELAY_SPARE, false, RS_CONFIG);
        _pumpActive = false;
    }
    paramStore.set(Param::PumpOutput, enabled ? 1 : 0);
    netConsole.printf("[Thermal] Circulation pump control via Relay 4 %s\n", enabled ? "ENABLED" : "DISABLED");
    return true;
}

bool ThermalZoneManager::isActuatorNormallyClosed() const { return outputBank.normallyClosed(); }

void ThermalZoneManager::setActuatorNormallyClosed(bool nc) {
    if (outputBank.normallyClosed() == nc) return;
    outputBank.setNormallyClosed(nc);
    paramStore.set(Param::ActuatorType, nc ? 0 : 1);
    // Refresh all zone relays with new logic polarity
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        applyRelay(_configs[i].relayPin, _statuses[i].relayEngaged, RS_CONFIG);  // a disabled zone may be energised (frost, FR-3 hold)
    }
    netConsole.printf("[Thermal] Actuator type set to: %s\n", nc ? "NC (Normally Closed)" : "NO (Normally Open)");
}

bool ThermalZoneManager::setFreezeProtectionTemp(float temp) {
    if (temp < paramStore.getf(Param::ValidMin) + 0.05f) return false;  // validMin stays below frostTemp (FR-53)
    if (!paramStore.setf(Param::FrostTemp, temp)) return false;
    _safety.setFreezeProtectionTemp(paramStore.getf(Param::FrostTemp));
    netConsole.printf("[Thermal] Frost protection threshold: %.1f C\n", _safety.getFreezeProtectionTemp());
    return true;
}

bool ThermalZoneManager::setSensorTimeoutSec(uint32_t sec) {
    if (!paramStore.set(Param::SensorTimeout, (int32_t)sec)) return false;
    _sensorTimeoutSec = sec;
    netConsole.printf("[Thermal] Sensor timeout: %u s\n", _sensorTimeoutSec);
    return true;
}

bool ThermalZoneManager::setHysteresis(float hyst) {
    if (!paramStore.setf(Param::Hysteresis, hyst)) return false;
    _hysteresis = paramStore.getf(Param::Hysteresis);
    netConsole.printf("[Thermal] Hysteresis (overshoot cut): %.2f C\n", _hysteresis);
    return true;
}

bool ThermalZoneManager::setWindowThreshold(float threshold) {
    if (!paramStore.setf(Param::WindowThreshold, threshold)) return false;
    _windowThreshold = paramStore.getf(Param::WindowThreshold);

    netConsole.printf("[Thermal] Window drop threshold (all zones): %.1f C\n", _windowThreshold);
    return true;
}

bool ThermalZoneManager::setInterlockDelaySec(uint32_t sec) {
    if (!paramStore.set(Param::InterlockDelay, (int32_t)sec)) return false;
    _safety.setInterlockDelayMs(sec * 1000UL);
    netConsole.printf("[Thermal] Actuator interlock: %u s\n", sec);
    return true;
}

bool ThermalZoneManager::setOverrunSec(uint32_t sec) {
    if (!paramStore.set(Param::Overrun, (int32_t)sec)) return false;
    _safety.setPumpOverrunMs(sec * 1000UL);
    netConsole.printf("[Thermal] Overrun: %u s\n", sec);
    return true;
}


void ThermalZoneManager::setTargetTemperature(size_t index, float target) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES) {
        if (target < 15.0f) target = 15.0f;
        if (target > TARGET_MAX_C) target = TARGET_MAX_C;
        if (fabsf(_configs[index].targetTemp - target) > 0.05f) {
            _configs[index].targetTemp = target;
            // Debounce NVS flash write by 3000ms to protect flash and smooth slider changes
            _nvsSavePending = true;
            _nvsSavePendingMs = millis() + 3000;
        }

        // A set target is a hold: it ends after boostDuration, or at the next slot while the schedule runs (FR-39)
        _statuses[index].isManualHold = true;
        _statuses[index].holdStartMs = millis();
        if (_schedule.isEnabled() && timeAndWeather.isTimeSynced()) {
            netConsole.printf("[Thermal] Zone %u (%s) TEMPORARY HOLD set to %.1f C (holds until next slot: %s in %u min)\n",
                _configs[index].id, _configs[index].name, target, getLevelName(_schedule.getNextLevel()), _schedule.getMinutesToNextSlot());
        } else {
            netConsole.printf("[Thermal] Zone %u (%s) new target temp: %.1f C\n",
                _configs[index].id, _configs[index].name, target);
        }
    }
}

// FR-1.2: a boost is 0.1 - 2.0 C above the schedule level in 0.1 C steps; a target at or below it is a plain hold
bool ThermalZoneManager::setTargetTemperatureChecked(size_t index, float target) {
    if (index >= MAX_THERMAL_ZONES || target > TARGET_MAX_C + 0.05f) return false;  // C-36: refused, never cut
    float up = target - getScheduleTargetTemp(index);
    if (up > 0.05f) {
        float steps = up / 0.1f;
        if (up > 2.05f || fabsf(steps - roundf(steps)) > 0.15f) return false;
    }
    setTargetTemperature(index, target);
    return true;
}

void ThermalZoneManager::clearManualHold(size_t index) {
    App::ControlLock lock;
    if (index >= MAX_THERMAL_ZONES) return;
    _statuses[index].isManualHold = false;
    if (_schedule.isEnabled() && timeAndWeather.isTimeSynced()) {
        _configs[index].targetTemp = getEffectiveTargetTemp(index);
        _nvsSavePending = true;
        _nvsSavePendingMs = millis() + 3000;
        netConsole.printf("[Thermal] Zone %u (%s) manual hold CLEARED. Reverted to schedule target %.1f C\n",
            _configs[index].id, _configs[index].name, _configs[index].targetTemp);
    }
}

void ThermalZoneManager::setZoneEnabled(size_t index, bool enabled) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES) {
        _configs[index].enabled = enabled;
        if (!enabled) {
            _statuses[index].demand = false;
            _statuses[index].state = ZONE_DISABLED;
            arbitrateNow();  // the valve closes unless FR-3 holds it (frost FR-16.1 keeps a disabled zone protected)
        } else {
            if (_statuses[index].state == ZONE_DISABLED) {
                _statuses[index].state = ZONE_IDLE;
            }
        }
        persistConfig();
        netConsole.printf("[Thermal] Zone %u (%s) %s\n",
            _configs[index].id, _configs[index].name, enabled ? "ENABLED" : "DISABLED");
    }
}

void ThermalZoneManager::setZoneName(size_t index, const char* name) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES && name) {
        strncpy(_configs[index].name, name, sizeof(_configs[index].name) - 1);
        _configs[index].name[sizeof(_configs[index].name) - 1] = '\0';
        persistConfig();
    }
}

void ThermalZoneManager::setSensorName(size_t index, const char* sensorName) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES && sensorName) {
        strncpy(_configs[index].sensorName, sensorName, sizeof(_configs[index].sensorName) - 1);
        _configs[index].sensorName[sizeof(_configs[index].sensorName) - 1] = '\0';
        persistConfig();
        netConsole.printf("[Thermal] Zone %u (%s) assigned to sensor name '%s'\n",
            _configs[index].id, _configs[index].name, _configs[index].sensorName);
    }
}

void ThermalZoneManager::setSensorMac(size_t index, const char* sensorMac) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES && sensorMac) {
        strncpy(_configs[index].sensorMac, sensorMac, sizeof(_configs[index].sensorMac) - 1);
        _configs[index].sensorMac[sizeof(_configs[index].sensorMac) - 1] = '\0';
        persistConfig();
        netConsole.printf("[Thermal] Zone %u (%s) assigned to sensor MAC '%s'\n",
            _configs[index].id, _configs[index].name, _configs[index].sensorMac);
    }
}

void ThermalZoneManager::setRelayPin(size_t index, uint8_t pin) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES && ParamStore::validRelayPin(pin)) {
        _configs[index].relayPin = pin;
        outputBank.claim(pin);
        applyRelay(pin, false, RS_CONFIG);
        persistConfig();
    }
}

bool ThermalZoneManager::setTempOffset(size_t index, float offset) {
    App::ControlLock lock;
    if (index >= MAX_THERMAL_ZONES || offset < -3.0f || offset > 3.0f) return false;
    if (fabsf(_configs[index].tempOffset - offset) > 0.01f) {
        _configs[index].tempOffset = offset;
        persistConfig();
    }
    netConsole.printf("[Thermal] Zone %u (%s) sensor offset %+.1f C\n", _configs[index].id, _configs[index].name, offset);
    return true;
}

void ThermalZoneManager::setSolarGain(size_t index, bool enabled) {
    if (index < MAX_THERMAL_ZONES && _configs[index].solarGain != enabled) {
        _configs[index].solarGain = enabled;
        persistConfig();
    }
}

void ThermalZoneManager::setCircuits(size_t index, uint8_t circuits) {
    if (index < MAX_THERMAL_ZONES && circuits >= 1 && circuits <= 16 && _configs[index].circuits != circuits) {
        _configs[index].circuits = circuits;
        persistConfig();
    }
}

void ThermalZoneManager::setHumidityComp(size_t index, bool enabled) {
    if (index < MAX_THERMAL_ZONES && _configs[index].humidityComp != enabled) {
        _configs[index].humidityComp = enabled;
        persistConfig();
    }
}

void ThermalZoneManager::setHeatingType(size_t index, uint8_t type) {
    if (index < MAX_THERMAL_ZONES && type <= 1 && _configs[index].heatingType != type) {
        _configs[index].heatingType = type;
        persistConfig();
    }
}

void ThermalZoneManager::mapZone(size_t index, const char* name, const char* sensorMac, const char* sensorName, uint8_t relayPin, float targetTemp, bool enabled) {
    App::ControlLock lock;
    if (index < MAX_THERMAL_ZONES) {
        if (name && strlen(name) > 0) strncpy(_configs[index].name, name, sizeof(_configs[index].name) - 1);
        if (sensorMac) strncpy(_configs[index].sensorMac, sensorMac, sizeof(_configs[index].sensorMac) - 1);
        if (sensorName) strncpy(_configs[index].sensorName, sensorName, sizeof(_configs[index].sensorName) - 1);
        if (relayPin != _configs[index].relayPin) {
            // The caller refuses a move while the valve is energised; old and new outputs are driven closed here
            uint8_t oldPin = _configs[index].relayPin;
            if (oldPin > 0) applyRelay(oldPin, false, RS_CONFIG);
            if (ParamStore::validRelayPin(relayPin)) {
                _configs[index].relayPin = relayPin;
                outputBank.claim(relayPin);
                applyRelay(relayPin, false, RS_CONFIG);
            } else {
                _configs[index].relayPin = 0;
            }
        }
        if (targetTemp >= 15.0f && targetTemp <= TARGET_MAX_C) _configs[index].targetTemp = targetTemp;
        _configs[index].enabled = enabled;
        persistConfig();
        netConsole.printf("[Thermal] Zone %u mapped: '%s' | MAC: %s | Pin: %u | Target: %.1f C\n",
            _configs[index].id, _configs[index].name, _configs[index].sensorMac, _configs[index].relayPin, _configs[index].targetTemp);
    }
}


float ThermalZoneManager::getLearnedDutyPct(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0.0f;
    return (float)lroundf(_tpi[index].integral * 1000) / 10.0f;
}

void ThermalZoneManager::setLearnedDutyPct(size_t index, float pct) {
    if (index >= MAX_THERMAL_ZONES || !(pct >= 0.0f && pct <= PARAM_LEARNED_MAX / 10.0f)) return;
    int16_t perMille = (int16_t)lroundf(pct * 10);
    if (lroundf(_tpi[index].integral * 1000) == perMille) return;
    _tpi[index].integral = perMille / 1000.0f;
    paramStore.saveLearned(index, perMille);
}

// ---- Zones added and deleted by the user (FR-73, FR-74) ----------------------------------------------------

int ThermalZoneManager::firstFreeRelayPin() const {
    static const uint8_t ORDER[] = {PIN_RELAY_ZONE_1, PIN_RELAY_ZONE_2, PIN_RELAY_ZONE_3, PIN_RELAY_SPARE};
    const bool boilerWired = (boilerRadio.getLinkType() == BoilerLinkType::Wired);
    for (uint8_t pin : ORDER) {
        if (boilerWired && pin == PIN_RELAY_BOILER_WIRED) continue;
        if (zoneUsingRelay(pin, SIZE_MAX) >= 0) continue;
        if (_pumpControlEnabled && pin == getPumpRelayPin()) continue;
        return pin;
    }
    return -1;
}

ThermalZoneManager::ZoneResult ThermalZoneManager::addZone(const char* name, size_t& index, uint8_t requestedMode) {
    App::ControlLock lock;
    if (_zoneCount >= MAX_THERMAL_ZONES) return ZoneResult::NoFreeOutput;
    int pin = -1;
    uint8_t effectiveMode = ZONE_CTRL_VALVE;
    if (requestedMode == ZONE_CTRL_MONITOR || requestedMode == ZONE_CTRL_BYPASS) {
        pin = 0;
        effectiveMode = requestedMode;
    } else {
        pin = firstFreeRelayPin();
        if (pin < 0) {
            pin = 0;
            effectiveMode = ZONE_CTRL_MONITOR;
        }
    }
    index = _zoneCount;
    clearZoneSlot(index);
    if (name && name[0] != '\0') strlcpy(_configs[index].name, name, sizeof(_configs[index].name));
    else snprintf(_configs[index].name, sizeof(_configs[index].name), "Zone %u", (unsigned)(index + 1));
    _configs[index].relayPin = (uint8_t)pin;
    _configs[index].controlMode = effectiveMode;
    _configs[index].bypassNeedsPump = false;
    _schedule.resetZoneLevels(index);
    _zoneCount++;
    if (pin > 0) {
        outputBank.claim((uint8_t)pin);
        applyRelay((uint8_t)pin, false, RS_CONFIG);
    }
    paramStore.saveLearned(index, 0);
    persistConfig();
    saveSchedule();
    netConsole.printf("[Thermal] Zone %u added (pin=%d, mode=%u)\n",
                      (unsigned)(index + 1), pin, (unsigned)effectiveMode);
    return ZoneResult::Ok;
}

void ThermalZoneManager::setControlMode(size_t index, uint8_t mode) {
    App::ControlLock lock;
    if (index >= MAX_THERMAL_ZONES || mode > ZONE_CTRL_BYPASS) return;
    if (_configs[index].controlMode == mode && (mode == ZONE_CTRL_VALVE || _configs[index].relayPin == 0)) return;
    if (mode != ZONE_CTRL_VALVE && _configs[index].relayPin != 0 && _statuses[index].relayEngaged) return;
    if (mode != ZONE_CTRL_VALVE && _configs[index].relayPin != 0) {
        applyRelay(_configs[index].relayPin, false, RS_CONFIG);
        _configs[index].relayPin = 0;
    }
    _configs[index].controlMode = mode;
    if (mode == ZONE_CTRL_MONITOR) {
        _configs[index].bypassNeedsPump = false;
        _statuses[index].demand = false;
        _statuses[index].frostActive = false;
        _statuses[index].relayEngaged = false;
        if (_configs[index].enabled && _statuses[index].state != ZONE_FAULT_TIMEOUT && _statuses[index].state != ZONE_WARMUP) {
            _statuses[index].state = ZONE_IDLE;
        }
    } else if (mode == ZONE_CTRL_BYPASS) {
        _statuses[index].relayEngaged = false;
    }
    persistConfig();
    netConsole.printf("[Thermal] Zone %u (%s) controlMode set to %u\n",
                      _configs[index].id, _configs[index].name, (unsigned)mode);
}

void ThermalZoneManager::setBypassNeedsPump(size_t index, bool needsPump) {
    App::ControlLock lock;
    if (index >= MAX_THERMAL_ZONES) return;
    bool effective = (_configs[index].controlMode == ZONE_CTRL_BYPASS) && needsPump;
    if (_configs[index].bypassNeedsPump == effective) return;
    _configs[index].bypassNeedsPump = effective;
    persistConfig();
    netConsole.printf("[Thermal] Zone %u (%s) bypassNeedsPump=%d\n",
                      _configs[index].id, _configs[index].name, effective ? 1 : 0);
}

ThermalZoneManager::ZoneResult ThermalZoneManager::deleteZone(size_t index) {
    App::ControlLock lock;
    if (index >= _zoneCount) return ZoneResult::NoSuchZone;
    if (_configs[index].relayPin != 0 && _statuses[index].relayEngaged) return ZoneResult::ValveEnergised;  // FR-3, as FR-11.3
    if (_configs[index].relayPin != 0) applyRelay(_configs[index].relayPin, false, RS_CONFIG);  // closed per FR-15.1, while it still is a zone output
    const size_t oldCount = _zoneCount;
    for (size_t j = index; j + 1 < _zoneCount; j++) {  // everything of a zone moves with it
        _configs[j] = _configs[j + 1];
        _configs[j].id = j + 1;
        _statuses[j] = _statuses[j + 1];
        _tpi[j] = _tpi[j + 1];
        _windowStates[j] = _windowStates[j + 1];
        paramStore.saveLearned(j, paramStore.learned(j + 1));
    }
    _schedule.onZoneRemoved(index, oldCount);
    _safety.onZoneRemoved(index);
    size_t last = _zoneCount - 1;
    clearZoneSlot(last);
    paramStore.saveLearned(last, 0);
    _zoneCount--;
    diagEngine.removeZone((uint8_t)(index + 1));  // clears bit and shifts remaining zones (FR-74, PB-116)
    persistConfig();
    saveSchedule();
    netConsole.printf("[Thermal] Zone %u deleted\n", (unsigned)(index + 1));
    return ZoneResult::Ok;
}


void ThermalZoneManager::setHeatingType(uint8_t type) {
    if (type <= 1) {
        _heatingType = type;
        paramStore.set(Param::HeatingType, type);
    }
}


void ThermalZoneManager::updateRuntimeDay(uint8_t day) {
    if (day == 0) return;
    App::ControlLock lock;
    if (_lastDay == 0) {
        _lastDay = day;
        return;
    }
    if (day != _lastDay) {
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            _zoneRuntimeYesterdaySec[i] = _zoneRuntimeTodaySec[i];
            _zoneRuntimeTodaySec[i] = 0;
            _zoneRuntimeMsAcc[i] = 0;
        }
        _lastDay = day;
        _runtimeDirty = true;
        saveRuntimeToFlash();
        netConsole.printf("[Thermal][Runtime] Rollover to new day %u.\n", day);
    }
}


uint32_t ThermalZoneManager::getZoneRuntimeTodaySec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0;
    uint32_t hist = (index < 3) ? telemetryHistory.getZoneRuntimeTodayFromHistory(index) : 0;
    return (_zoneRuntimeTodaySec[index] > hist) ? _zoneRuntimeTodaySec[index] : hist;
}

uint32_t ThermalZoneManager::getZoneRuntimeYesterdaySec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0;
    uint32_t hist = (index < 3) ? telemetryHistory.getZoneRuntimeYesterdayFromHistory(index) : 0;
    return (_zoneRuntimeYesterdaySec[index] > hist) ? _zoneRuntimeYesterdaySec[index] : hist;
}

void ThermalZoneManager::syncRuntimeFromHistory() {
    for (size_t i = 0; i < MAX_THERMAL_ZONES && i < 3; i++) {
        uint32_t histToday = telemetryHistory.getZoneRuntimeTodayFromHistory(i);
        uint32_t histYest  = telemetryHistory.getZoneRuntimeYesterdayFromHistory(i);
        if (_zoneRuntimeTodaySec[i] < histToday) {
            _zoneRuntimeTodaySec[i] = histToday;
        }
        if (_zoneRuntimeYesterdaySec[i] < histYest) {
            _zoneRuntimeYesterdaySec[i] = histYest;
        }
    }
}

void ThermalZoneManager::saveRuntimeToFlash() {
    uint8_t buf[sizeof(_lastDay) + sizeof(_zoneRuntimeTodaySec) + sizeof(_zoneRuntimeYesterdaySec)];
    size_t off = 0;
    memcpy(buf + off, &_lastDay, sizeof(_lastDay));
    off += sizeof(_lastDay);
    memcpy(buf + off, _zoneRuntimeTodaySec, sizeof(_zoneRuntimeTodaySec));
    off += sizeof(_zoneRuntimeTodaySec);
    memcpy(buf + off, _zoneRuntimeYesterdaySec, sizeof(_zoneRuntimeYesterdaySec));
    if (telemetryHistory.saveZoneRuntimeBackup(buf, sizeof(buf))) {
        _runtimeDirty = false;
    }
}

void ThermalZoneManager::loadRuntimeFromFlash() {
    uint8_t buf[sizeof(_lastDay) + sizeof(_zoneRuntimeTodaySec) + sizeof(_zoneRuntimeYesterdaySec)];
    if (telemetryHistory.loadZoneRuntimeBackup(buf, sizeof(buf)) == sizeof(buf)) {
        size_t off = 0;
        memcpy(&_lastDay, buf + off, sizeof(_lastDay));
        off += sizeof(_lastDay);
        memcpy(_zoneRuntimeTodaySec, buf + off, sizeof(_zoneRuntimeTodaySec));
        off += sizeof(_zoneRuntimeTodaySec);
        memcpy(_zoneRuntimeYesterdaySec, buf + off, sizeof(_zoneRuntimeYesterdaySec));
    }
    syncRuntimeFromHistory();
}
