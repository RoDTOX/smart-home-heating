#include "ThermalZoneManager.h"
#include "App.h"
#include "TelemetryHistoryManager.h"
#include <LittleFS.h>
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
        _windowStates[i].baselineTemp = -999.0f;
        _windowStates[i].bucketStartMs = 0;
        _windowStates[i].baselineMs = 0;
        _windowStates[i].pauseActive = false;
        _windowStates[i].pauseStartMs = 0;
        _windowStates[i].pauseMinTemp = 999.0f;
        _windowStates[i].dropInsightLogged = false;
        _windowStates[i].lastDetectionEpoch = 0;
        _windowStates[i].lastDetectionDurationSec = 0;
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
void ThermalZoneManager::clearZoneSlot(size_t i) {
    memset(&_configs[i], 0, sizeof(_configs[i]));
    _configs[i].id = i + 1;
    _configs[i].targetTemp = DEFAULT_SETPOINT_TEMP;
    _statuses[i] = ThermalZoneStatus();
    _statuses[i].state = ZONE_DISABLED;
    _tpi[i] = {0, 0.0f, 0.0f};
    _windowStates[i] = WindowDetectionState();
    _windowStates[i].baselineTemp = -999.0f;
    _windowStates[i].bucketStartMs = 0;
    _windowStates[i].pauseMinTemp = 999.0f;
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
        _configs[i].tempOffset = z.offsetC10 / 10.0f;
        _configs[i].targetTemp = z.targetC10 / 10.0f;
        _tpi[i].integral = paramStore.learned(i) / 1000.0f;
    }
    // A relay output serves one zone (FR-11.3): a record left half moved by a power cut is switched off, not trusted
    for (size_t i = 0; i < _zoneCount; i++) {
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

// The schedule as stored up to migration step 1: level temperatures for exactly three zones
struct ScheduleConfigV1 {
    bool enabled;
    bool preHeatEnabled;
    bool windowDetectionEnabled;
    bool away;
    float levelTemps[LEVEL_COUNT][3];
    uint8_t weekdayCount;
    ScheduleSlot weekday[MAX_SCHEDULE_SLOTS];
    uint8_t weekendCount;
    ScheduleSlot weekend[MAX_SCHEDULE_SLOTS];
};

static bool g_legacySchedBlobsCleared = false;

static void clearLegacyScheduleBlobs() {
    if (g_legacySchedBlobsCleared) return;
    paramStore.eraseBlob("cfg4");
    paramStore.eraseBlob("cfg3");
    paramStore.eraseBlob("cfg2");
    g_legacySchedBlobsCleared = true;
}

void ThermalZoneManager::loadSchedule() {
    ScheduleConfig loaded;
    uint8_t* buf = (uint8_t*)malloc(Schedule::MAX_COMPACT_BYTES);
    if (buf) {
        // Priority 1: compact v5 blob in NVS (276 B for 3 zones, dedicated constantTemps)
        size_t n = paramStore.loadBlobVar("cfg5", buf, Schedule::MAX_COMPACT_BYTES);
        if (n > 0 && Schedule::unpackCompact(buf, n, loaded)) {
            _schedule.setConfig(loaded);
            clearLegacyScheduleBlobs();
            telemetryHistory.saveScheduleBackup(buf, n);
            free(buf);
            Serial.printf("[Thermal] Schedule v5 loaded from NVS (%u B).\n", (unsigned)n);
            return;
        }
        // Priority 2: lossless migration from compact v4 blob in NVS (keep cfg4 until cfg5 write succeeds)
        size_t n4 = paramStore.loadBlobVar("cfg4", buf, Schedule::MAX_COMPACT_BYTES);
        if (n4 > 0 && Schedule::unpackCompact(buf, n4, loaded)) {
            _schedule.setConfig(loaded);
            free(buf);
            saveSchedule();
            Serial.printf("[Thermal] Schedule migrated from cfg4 (%u B) to compact cfg5.\n", (unsigned)n4);
            netConsole.printf("[Thermal] Schedule migrated from cfg4 (%u B) to compact cfg5.\n", (unsigned)n4);
            return;
        }
        // Priority 3: LittleFS atomic backup (/schedule.bin, accepts v5 or v4)
        size_t fn = telemetryHistory.loadScheduleBackup(buf, Schedule::MAX_COMPACT_BYTES);
        if (fn > 0 && Schedule::unpackCompact(buf, fn, loaded)) {
            _schedule.setConfig(loaded);
            free(buf);
            saveSchedule();
            Serial.printf("[Thermal] Schedule restored from LittleFS backup (%u B) -> cfg5.\n", (unsigned)fn);
            netConsole.printf("[Thermal] Schedule restored from LittleFS backup (%u B) -> cfg5.\n", (unsigned)fn);
            return;
        }
        free(buf);
    }

    // Priority 4: migrate legacy cfg3 (~1.5 KB NVS blob) -> compact cfg5 + LittleFS backup
    if (paramStore.loadBlob("cfg3", &loaded, sizeof(loaded))) {
        for (size_t z = 0; z < MAX_THERMAL_ZONES; z++) {
            loaded.constantTemps[z] = loaded.days[1][0].temps[z] > 0
                ? loaded.days[1][0].temps[z]
                : encodeTempByte(loaded.levelTemps[LEVEL_DAY][z]);
        }
        _schedule.setConfig(loaded);
        if (_schedule.getConfig().momentNames[0][0] == '\0') {
            _schedule.setMomentName(0, "Trezire");
            _schedule.setMomentName(1, "Plecat");
            _schedule.setMomentName(2, "Sear\xC4\x83");
            _schedule.setMomentName(3, "Noapte");
        }
        saveSchedule();
        Serial.println(F("[Thermal] Schedule migrated from cfg3 to compact cfg5."));
        netConsole.println(F("[Thermal] Schedule migrated from cfg3 to compact cfg5."));
        return;
    }

    // Priority 5: migrate legacy cfg2 -> compact cfg5 + LittleFS backup
    ScheduleConfigV1 old;
    if (paramStore.loadBlob("cfg2", &old, sizeof(old))) {
        loaded = getFactoryDefaultSchedule();
        loaded.enabled = old.enabled;
        loaded.preHeatEnabled = old.preHeatEnabled;
        loaded.windowDetectionEnabled = old.windowDetectionEnabled;
        loaded.away = old.away;
        for (uint8_t l = 0; l < LEVEL_COUNT; l++) {
            for (size_t i = 0; i < 3; i++) loaded.levelTemps[l][i] = old.levelTemps[l][i];
        }
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            loaded.awayTemps[i] = encodeTempByte(loaded.levelTemps[LEVEL_AWAY][i]);
            loaded.constantTemps[i] = encodeTempByte(loaded.levelTemps[LEVEL_DAY][i]);
        }
        loaded.weekdayCount = old.weekdayCount;
        loaded.weekendCount = old.weekendCount;
        memcpy(loaded.weekday, old.weekday, sizeof(loaded.weekday));
        memcpy(loaded.weekend, old.weekend, sizeof(loaded.weekend));
        _schedule.setConfig(loaded);
        saveSchedule();
        Serial.println(F("[Thermal] Schedule migrated from cfg2 to compact cfg5."));
        netConsole.println(F("[Thermal] Schedule migrated from cfg2 to compact cfg5."));
        return;
    }

    _schedule.setConfig(getFactoryDefaultSchedule());
    saveSchedule();
}

void ThermalZoneManager::saveSchedule() {
    if (_scheduleBatch) return;
    const ScheduleConfig& cfg = _schedule.getConfig();
    uint8_t nZones = (_zoneCount > 0 && _zoneCount <= MAX_THERMAL_ZONES) ? _zoneCount : 3;
    size_t need = Schedule::compactSize(nZones);

    uint8_t stackBuf[Schedule::MAX_COMPACT_BYTES];
    size_t packed = Schedule::packCompact(cfg, nZones, stackBuf, sizeof(stackBuf));
    if (packed > 0) {
        bool nvsOk = paramStore.saveBlob("cfg5", stackBuf, packed);
        if (!nvsOk) {
            // Reclaim legacy cfg4/cfg3/cfg2 space immediately and retry once
            paramStore.eraseBlob("cfg4");
            paramStore.eraseBlob("cfg3");
            paramStore.eraseBlob("cfg2");
            nvsOk = paramStore.saveBlob("cfg5", stackBuf, packed);
        }
        if (nvsOk) {
            clearLegacyScheduleBlobs();
        }
        bool fsOk = telemetryHistory.saveScheduleBackup(stackBuf, packed);
        if (!nvsOk) {
            Serial.printf("[Thermal][WARN] Schedule v5 NVS save failed (LittleFS backup=%s)\n", fsOk ? "ok" : "FAIL");
            netConsole.printf("[Thermal][WARN] Schedule v5 NVS save failed (LittleFS backup=%s)\n", fsOk ? "ok" : "FAIL");
        }
    }
    (void)need;
}

void ThermalZoneManager::endScheduleBatch() {
    if (_scheduleBatch) {
        _scheduleBatch = false;
        saveSchedule();
        evaluateSchedule(millis());
    }
}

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

int ThermalZoneManager::zoneUsingRelay(uint8_t pin, size_t exceptIndex) const {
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

void ThermalZoneManager::triggerAntiSeizeExercise() {
    if (_antiSeizeRunning) return;
    _antiSeizeRunning = true;
    _antiSeizeStartMs = millis();
    netConsole.println(F("[Thermal] >>> ANTI-SEIZE EXERCISE STARTED (Pumps & Valves) <<<"));

    // Open all enabled actuators
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        if (_configs[i].enabled) {
            applyRelay(_configs[i].relayPin, true, RS_EXERCISE);
        }
    }
    // Start circulation pump if enabled
    if (_pumpControlEnabled) {
        applyRelay(PIN_RELAY_SPARE, true, RS_EXERCISE);
        _pumpActive = true;
    }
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
        if (ParamStore::validRelayPin(relayPin) && relayPin != _configs[index].relayPin) {
            // The caller refuses a move while the valve is energised; both outputs are driven closed here
            uint8_t oldPin = _configs[index].relayPin;
            _configs[index].relayPin = relayPin;
            outputBank.claim(relayPin);
            applyRelay(relayPin, false, RS_CONFIG);
            applyRelay(oldPin, false, RS_CONFIG);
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

ThermalZoneManager::ZoneResult ThermalZoneManager::addZone(const char* name, size_t& index) {
    App::ControlLock lock;
    int pin = firstFreeRelayPin();
    if (pin < 0 || _zoneCount >= MAX_THERMAL_ZONES) return ZoneResult::NoFreeOutput;
    index = _zoneCount;
    clearZoneSlot(index);
    if (name && name[0] != '\0') strlcpy(_configs[index].name, name, sizeof(_configs[index].name));
    else snprintf(_configs[index].name, sizeof(_configs[index].name), "Zone %u", (unsigned)(index + 1));
    _configs[index].relayPin = (uint8_t)pin;
    _schedule.resetZoneLevels(index);
    _zoneCount++;
    outputBank.claim((uint8_t)pin);
    applyRelay((uint8_t)pin, false, RS_CONFIG);
    paramStore.saveLearned(index, 0);
    persistConfig();
    saveSchedule();
    netConsole.printf("[Thermal] Zone %u added on relay pin %d\n", (unsigned)(index + 1), pin);
    return ZoneResult::Ok;
}

ThermalZoneManager::ZoneResult ThermalZoneManager::deleteZone(size_t index) {
    App::ControlLock lock;
    if (index >= _zoneCount) return ZoneResult::NoSuchZone;
    if (_statuses[index].relayEngaged) return ZoneResult::ValveEnergised;  // FR-3, as FR-11.3
    applyRelay(_configs[index].relayPin, false, RS_CONFIG);  // closed per FR-15.1, while it still is a zone output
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
            if (_configs[i].enabled && _statuses[i].sensorValid &&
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
    if (index >= MAX_THERMAL_ZONES || _mode.isAutoMode()) return;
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
    if (st.frostActive || st.state == ZONE_FROST_GUARD) return "FROST";
    if (!_configs[index].enabled || st.state == ZONE_DISABLED) return "DISABLED";
    if (st.sensorFault || st.state == ZONE_FAULT_TIMEOUT) return "FAULT";
    if (st.state == ZONE_WARMUP) return "ACQUIRING";
    if (st.state == ZONE_WINDOW_PAUSE || isWindowPauseActive(index)) return "WINDOW";
    if (st.relayEngaged || st.state == ZONE_WARMING_UP || st.state == ZONE_HEATING) return "HEATING";
    return "IDLE";
}

void ThermalZoneManager::setScheduleMode(uint8_t mode) {
    App::ControlLock lock;
    _schedule.setScheduleMode(mode);
    saveSchedule();
    evaluateSchedule(millis());
}

bool ThermalZoneManager::setScheduleModeByName(const char* name) {
    App::ControlLock lock;
    if (!_schedule.setScheduleModeByName(name)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    return true;
}

bool ThermalZoneManager::setMoment(uint8_t dayIndex, uint8_t momentIndex, uint8_t hour, uint8_t minute, const float* temps) {
    App::ControlLock lock;
    if (!_schedule.setMoment(dayIndex, momentIndex, hour, minute, temps, _zoneCount)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    return true;
}

bool ThermalZoneManager::setMomentForGroup(const char* group, uint8_t momentIndex, uint8_t hour, uint8_t minute, const float* temps) {
    App::ControlLock lock;
    if (!_schedule.setMomentForGroup(group, momentIndex, hour, minute, temps, _zoneCount)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    return true;
}

bool ThermalZoneManager::setAwayTemp(size_t index, float temp) {
    App::ControlLock lock;
    if (!_schedule.setAwayTemp(index, _zoneCount, temp)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    return true;
}

bool ThermalZoneManager::setConstantTemp(size_t index, float temp) {
    App::ControlLock lock;
    if (!_schedule.setConstantTemp(index, _zoneCount, temp)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    return true;
}

bool ThermalZoneManager::setMomentName(uint8_t index, const char* name) {
    if (!_schedule.setMomentName(index, name)) return false;
    saveSchedule();
    return true;
}

bool ThermalZoneManager::setLevelTemp(size_t index, ComfortLevel level, float temp) {
    if (!_schedule.setLevelTemp(index, _zoneCount, level, temp)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    netConsole.printf("[Thermal] Zone %u (%s) %s level set to %.1f C\n",
                      _configs[index].id, _configs[index].name, getLevelName(level), temp);
    return true;
}

bool ThermalZoneManager::setSlots(bool weekend, const char* spec) {
    if (!_schedule.setSlots(weekend, spec)) return false;
    saveSchedule();
    evaluateSchedule(millis());
    char wkBuf[160];
    getSlotsString(weekend, wkBuf, sizeof(wkBuf));
    netConsole.printf("[Thermal] %s slots: %s\n", weekend ? "Weekend" : "Weekday", wkBuf);
    return true;
}

void ThermalZoneManager::getSlotsString(bool weekend, char* out, size_t cap) const {
    _schedule.formatSlots(weekend, out, cap);
}

void ThermalZoneManager::setAway(bool away, uint32_t untilEpoch) {
    setAwayInternal(away, untilEpoch, false, 0);
}

void ThermalZoneManager::setAwayInternal(bool away, uint32_t untilEpoch, bool autoArrival, uint32_t arrivalLeadMin) {
    App::ControlLock lock;
    uint32_t nextUntil = away ? untilEpoch : 0u;
    paramStore.saveState(StateKey::AwayUntilEpoch, nextUntil);
    bool changed = _schedule.setAway(away);
    if (!changed) {
        evaluateSchedule(millis());
        return;
    }
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        _statuses[i].isManualHold = false;
    }
    saveSchedule();
    if (away) {
        diagEngine.recordAwayEvent(EVT_AWAY_ON, nextUntil);
        eventLog.add(EV_AWAY, 0, RS_USER, 0, 0, 1);
    } else if (autoArrival) {
        diagEngine.recordAwayEvent(EVT_AWAY_PREHEAT, arrivalLeadMin);
        eventLog.add(EV_AWAY, (uint8_t)(arrivalLeadMin > 255u ? 255u : arrivalLeadMin), RS_ARRIVAL, 0, 1, 0);
    } else {
        diagEngine.recordAwayEvent(EVT_AWAY_OFF, 0);
        eventLog.add(EV_AWAY, 0, RS_USER, 0, 1, 0);
    }
    evaluateSchedule(millis());
    netConsole.printf("[Thermal] Away mode %s (until=%lu)\n",
                      away ? "ON (all zones at away level)" : (autoArrival ? "OFF (arrival pre-heat)" : "OFF (back to schedule)"),
                      (unsigned long)nextUntil);
}

void ThermalZoneManager::resetScheduleToDefault() {
    App::ControlLock lock;
    _schedule.resetToDefault();
    saveSchedule();
    evaluateSchedule(millis());
    netConsole.println(F("[Thermal] Schedule reset to factory default."));
}

void ThermalZoneManager::setScheduleEnabled(bool enabled) {
    App::ControlLock lock;
    if (_schedule.setEnabled(enabled)) {
        saveSchedule();
        evaluateSchedule(millis());
        netConsole.printf("[Thermal] Schedule %s\n", enabled ? "ENABLED" : "DISABLED");
    }
}

void ThermalZoneManager::setPreHeatEnabled(bool enabled) {
    if (_schedule.setPreHeatEnabled(enabled)) {
        saveSchedule();
        evaluateSchedule(millis());
        netConsole.printf("[Thermal] Predictive Pre-Heat %s\n", enabled ? "ENABLED" : "DISABLED");
    }
}

void ThermalZoneManager::setWindowDetectionEnabled(bool enabled) {
    if (_schedule.setWindowDetectionEnabled(enabled)) {
        saveSchedule();
        netConsole.printf("[Thermal] Open Window Detection %s\n", enabled ? "ENABLED" : "DISABLED");
    }
}

void ThermalZoneManager::evaluateSchedule(uint32_t now) {
    (void)now;
    if (_schedule.isAway()) {
        uint32_t untilEpoch = paramStore.state(StateKey::AwayUntilEpoch);
        if (untilEpoch > 0 && timeAndWeather.isTimeSynced()) {
            uint32_t nowEpoch = (uint32_t)time(nullptr);
            uint32_t leadSec = (_schedule.isPreHeatEnabled() ? getPreHeatLeadMinutes() : 0u) * 60u;
            if (nowEpoch > 1700000000UL && nowEpoch + leadSec >= untilEpoch) {
                uint32_t actualLeadMin = (nowEpoch < untilEpoch) ? ((untilEpoch - nowEpoch + 59u) / 60u) : 0u;
                netConsole.printf("[Thermal] Away return pre-heat reached (now=%lu, until=%lu, lead=%lum) -> resuming schedule\n",
                                  (unsigned long)nowEpoch, (unsigned long)untilEpoch, (unsigned long)actualLeadMin);
                setAwayInternal(false, 0, true, actualLeadMin);
                return;
            }
        }
    }
    ScheduleEvalInput in;
    in.timeSynced = timeAndWeather.isTimeSynced();
    in.weekend = timeAndWeather.isWeekend();
    in.hour = (uint8_t)timeAndWeather.getHour();
    in.minute = (uint8_t)timeAndWeather.getMinute();
    in.dayOfWeek = timeAndWeather.getDayOfWeekIndex();
    in.preHeatLeadMin = getPreHeatLeadMinutes();

    ScheduleEvalResult res = _schedule.evaluate(in);
    if (!res.evaluated) return;

    if (res.slotChanged) {
        if (res.hadPreviousSlot) {
            netConsole.printf("[Thermal][SCHEDULE] Slot %02u:%02u -> level %s (%s)\n",
                res.activeHour, res.activeMinute, getLevelName(_schedule.getActiveLevel()), in.weekend ? "Weekend" : "Weekday");
        }
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            if (_statuses[i].isManualHold) {
                _statuses[i].isManualHold = false;
                netConsole.printf("[Thermal] Zone %u (%s) Temporary Hold expired at slot change.\n",
                    (unsigned int)_configs[i].id, _configs[i].name);
            }
        }
    }

    // Keep static targets in sync (shown in status, used if the schedule is turned off)
    if (_schedule.isEnabled() || _schedule.isAway()) {
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
            if (!_statuses[i].isManualHold) {
                float t = getEffectiveTargetTemp(i);
                if (fabsf(_configs[i].targetTemp - t) > 0.05f) {  // FR-61: the last schedule level survives a restart without time
                    _configs[i].targetTemp = t;
                    _nvsSavePending = true;
                    _nvsSavePendingMs = millis() + 3000;
                }
            }
        }
    }
}

uint32_t ThermalZoneManager::getPreHeatLeadMinutes() const {
    float outT = timeAndWeather.getOutdoorTemperature();
    bool wValid = timeAndWeather.isWeatherValid() && !faultInjector.isWeatherLost();
    return heatUpModel.getPreHeatLeadMinutes(outT, wValid);
}

bool ThermalZoneManager::evaluateTpi(size_t index, float target, uint32_t now) {
    if (index >= MAX_THERMAL_ZONES) return false;
    float temp = _statuses[index].currentTemp;
    float outT = timeAndWeather.getEffectiveOutdoorTemp();
    bool weatherValid = timeAndWeather.isWeatherValid() && !faultInjector.isWeatherLost();
    bool demand = zoneController.evaluateTpi(index, temp, target, now, outT, weatherValid, _hysteresis);
    float duty = zoneController.getDuty(index);
    // FR-70: SolarThrottle factor
    float solarFactor = solarThrottle.getThrottleFactor(index);
    duty *= solarFactor;
    uint32_t onMs = (solarFactor >= 0.999f)
        ? zoneController.getOnMs(index)
        : (uint32_t)((float)zoneController.getOnMs(index) * solarFactor); // TPI cycle is 60 min (ZoneController::CYCLE_MS)
    // DTC-202 fail-safe: cap duty at 20% (12 min/h) when zone has active no-effect fault,
    // while keeping FR-16.1 frost protection unaffected at full power.
    if (plantMonitor.isZoneNoEffect(index) && !_statuses[index].frostActive && duty > 0.20f) {
        duty = 0.20f;
        static constexpr uint32_t FAILSAFE_MAX_ON_MS = 720000UL; // 12 min / 60 min
        if (onMs > FAILSAFE_MAX_ON_MS) onMs = FAILSAFE_MAX_ON_MS;
    }
    _tpi[index].duty = duty;
    _tpi[index].onMs = onMs;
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

// FR-1.2: the level the schedule (or away) asks now, ignoring a hold
float ThermalZoneManager::getScheduleTargetTemp(size_t index) const {
    return fminf(scheduleTargetRaw(index), TARGET_MAX_C);  // a stored level above the ceiling is used as the ceiling (C-36)
}

float ThermalZoneManager::scheduleTargetRaw(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return DEFAULT_SETPOINT_TEMP;
    return _schedule.targetRaw(index, timeAndWeather.isTimeSynced(),
                               timeAndWeather.getDayOfWeekIndex(), _configs[index].targetTemp);
}

void ThermalZoneManager::evaluateWindowDetection(size_t index, float currentTemp, uint32_t now) {
    if (index >= MAX_THERMAL_ZONES) return;
    if (!_schedule.isWindowDetectionEnabled()) {
        _windowStates[index].pauseActive = false;
        _windowStates[index].bucketStartMs = 0;
        for (uint8_t k = 0; k < 15; k++) _windowStates[index].bucketMaxC100[k] = WINDOW_BUCKET_EMPTY;
        if (_statuses[index].state == ZONE_WINDOW_PAUSE) {
            _statuses[index].state = ZONE_IDLE;
            _statuses[index].stateChangedMs = now;
        }
        return;
    }

    float dropThreshold = _windowThreshold;

    if (!_windowStates[index].pauseActive) {
        WindowDetectionState &w = _windowStates[index];
        // Baseline = highest reading of the last 15 min (adaptive) in fifteen 60 s buckets.
        if (w.bucketStartMs == 0 || now - w.bucketStartMs >= 900000UL) {
            for (uint8_t k = 0; k < 15; k++) w.bucketMaxC100[k] = WINDOW_BUCKET_EMPTY;
            w.bucketHead = 0;
            w.bucketStartMs = now;
            w.dropInsightLogged = false;
        } else {
            while (now - w.bucketStartMs >= 60000UL) {
                w.bucketHead = (w.bucketHead + 1) % 15;
                w.bucketMaxC100[w.bucketHead] = WINDOW_BUCKET_EMPTY;
                w.bucketStartMs += 60000UL;
            }
        }
        int16_t curC100 = (int16_t)lroundf(constrain(currentTemp, -300.0f, 300.0f) * 100.0f);
        if (w.bucketMaxC100[w.bucketHead] == WINDOW_BUCKET_EMPTY || curC100 > w.bucketMaxC100[w.bucketHead]) {
            w.bucketMaxC100[w.bucketHead] = curC100;
        }

        // 1. Fast 5-minute peak (last 5 buckets)
        float peak5m = -999.0f;
        uint8_t peakAge5m = 0;
        for (uint8_t k = 0; k < 5; k++) {
            uint8_t idx = (w.bucketHead + 15 - k) % 15;
            if (w.bucketMaxC100[idx] != WINDOW_BUCKET_EMPTY) {
                float v = (float)w.bucketMaxC100[idx] / 100.0f;
                if (v > peak5m) {
                    peak5m = v;
                    peakAge5m = k;
                }
            }
        }

        // 2. Adaptive 15-minute peak (all 15 buckets)
        float peak15m = -999.0f;
        uint8_t peakAge15m = 0;
        for (uint8_t k = 0; k < 15; k++) {
            uint8_t idx = (w.bucketHead + 15 - k) % 15;
            if (w.bucketMaxC100[idx] != WINDOW_BUCKET_EMPTY) {
                float v = (float)w.bucketMaxC100[idx] / 100.0f;
                if (v > peak15m) {
                    peak15m = v;
                    peakAge15m = k;
                }
            }
        }

        if (peak15m > w.baselineTemp || w.baselineMs == 0) w.dropInsightLogged = false;
        w.baselineTemp = peak15m;
        w.baselineMs = now - (uint32_t)peakAge15m * 60000UL;

        float drop5m = peak5m - currentTemp;
        float drop15m = peak15m - currentTemp;

        float outdoor = timeAndWeather.getOutdoorTemperature();
        bool outdoorCold = (outdoor > -50.0f) ? (currentTemp - outdoor >= 5.0f) : true;

        bool fastDrop = (drop5m >= dropThreshold);
        bool adaptiveDrop = (_heatingType == HEATING_TYPE_FLOOR && drop15m >= 0.30f && outdoorCold);

        if (fastDrop || adaptiveDrop) {
            w.pauseActive = true;
            w.pauseStartMs = now;
            w.pauseMinTemp = currentTemp;
            time_t nowEpoch = time(nullptr);
            w.lastDetectionEpoch = (nowEpoch >= 1700000000) ? (uint32_t)nowEpoch : (now / 1000);
            netConsole.printf("[Thermal][WINDOW] Open window detected on Zone %u (%s): %s (%.2f C -> %.2f C, drop %.2f C in %us)...\n",
                              _configs[index].id, _configs[index].name,
                              adaptiveDrop ? "adaptive 15m trend" : "fast 5m drop",
                              fastDrop ? peak5m : peak15m, currentTemp,
                              fastDrop ? drop5m : drop15m,
                              fastDrop ? (peakAge5m * 60) : (peakAge15m * 60));
        } else if (drop15m >= 0.30f && !w.dropInsightLogged) {
            w.dropInsightLogged = true;
            netConsole.printf("[Thermal][INSIGHT] Rapid cooling detected on Zone %u (%s): %.2f C -> %.2f C (-%.2f C in %us, possible aeration)\n",
                              _configs[index].id, _configs[index].name,
                              peak15m, currentTemp, drop15m, (now - w.baselineMs) / 1000);
        }
    } else {
        if (currentTemp < _windowStates[index].pauseMinTemp) {
            _windowStates[index].pauseMinTemp = currentTemp;
        }
        uint32_t elapsed = now - _windowStates[index].pauseStartMs;
        uint32_t pauseDelayMs = (_heatingType == HEATING_TYPE_FLOOR)
                                    ? (uint32_t)paramStore.get(Param::WindowFloorPauseMin) * 60000UL
                                    : 0UL;
        uint32_t maxDurationMs = pauseDelayMs + 1800000UL; // 30 min pause window (after floor alert-only delay)
        bool timeoutExpired = (elapsed >= maxDurationMs);
        float reboundTarget = (_heatingType == HEATING_TYPE_FLOOR) ? 0.30f : 0.60f;
        bool rebounded = (currentTemp >= _windowStates[index].pauseMinTemp + reboundTarget);
        if (timeoutExpired || rebounded) {
            _windowStates[index].lastDetectionDurationSec = elapsed / 1000;
            _windowStates[index].pauseActive = false;
            _windowStates[index].baselineTemp = currentTemp;
            _windowStates[index].baselineMs = now;
            _windowStates[index].bucketStartMs = 0;
            if (_statuses[index].state == ZONE_WINDOW_PAUSE) {
                _statuses[index].state = ZONE_IDLE;
                _statuses[index].stateChangedMs = now;
            }
            netConsole.printf("[Thermal][WINDOW] Zone %u (%s) window pause cleared (%s, lasted %us). Resuming normal thermostat loop.\n",
                              _configs[index].id, _configs[index].name,
                              timeoutExpired ? "timeout expired" : "temp rebounded",
                              _windowStates[index].lastDetectionDurationSec);
        }
    }
}

bool ThermalZoneManager::isWindowPauseActive(size_t index) const {
    if (index >= MAX_THERMAL_ZONES || !_windowStates[index].pauseActive) return false;
    if (_heatingType == HEATING_TYPE_RADIATORS) return true;
    uint32_t delayMs = (uint32_t)paramStore.get(Param::WindowFloorPauseMin) * 60000UL;
    return (millis() - _windowStates[index].pauseStartMs) >= delayMs;
}

bool ThermalZoneManager::isWindowDetected(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return false;
    return _windowStates[index].pauseActive;
}

void ThermalZoneManager::setHeatingType(uint8_t type) {
    if (type <= 1) {
        _heatingType = type;
        paramStore.set(Param::HeatingType, type);
    }
}

uint32_t ThermalZoneManager::getWindowPauseRemainingSec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES || !_windowStates[index].pauseActive) return 0;
    uint32_t elapsed = millis() - _windowStates[index].pauseStartMs;
    if (_heatingType == HEATING_TYPE_FLOOR) {
        uint32_t delayMs = (uint32_t)paramStore.get(Param::WindowFloorPauseMin) * 60000UL;
        if (elapsed < delayMs) return (delayMs - elapsed) / 1000;
        uint32_t maxMs = delayMs + 1800000UL;
        if (elapsed >= maxMs) return 0;
        return (maxMs - elapsed) / 1000;
    }
    if (elapsed >= 1800000UL) return 0;
    return (1800000UL - elapsed) / 1000;
}

bool ThermalZoneManager::clearWindowPause(size_t index) {
    if (index >= MAX_THERMAL_ZONES) return false;
    uint32_t now = millis();
    if (_windowStates[index].pauseActive) {
        _windowStates[index].lastDetectionDurationSec = (now - _windowStates[index].pauseStartMs) / 1000;
        _windowStates[index].pauseActive = false;
        _windowStates[index].baselineTemp = _statuses[index].currentTemp;
        _windowStates[index].baselineMs = now;
        _windowStates[index].bucketStartMs = 0;
        if (_statuses[index].state == ZONE_WINDOW_PAUSE) {
            _statuses[index].state = ZONE_IDLE;
            _statuses[index].stateChangedMs = now;
        }
        netConsole.printf("[Thermal][WINDOW] Zone %u (%s) window pause MANUALLY CLEARED (lasted %us). Re-armed baseline at %.2f C.\n",
                          _configs[index].id, _configs[index].name,
                          _windowStates[index].lastDetectionDurationSec,
                          _windowStates[index].baselineTemp);
        return true;
    }
    return false;
}

uint32_t ThermalZoneManager::getWindowLastDetectionEpoch(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0;
    return _windowStates[index].lastDetectionEpoch;
}

uint32_t ThermalZoneManager::getWindowLastDetectionDurationSec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0;
    return _windowStates[index].lastDetectionDurationSec;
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

bool ThermalZoneManager::boilerOnPermitted() const {
    return _safety.boilerOnPermitted(millis(), _mode.isAutoMode(), _openLoopBypass);  // FR-2 & FR-1.3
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
    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        uint32_t bit = 1UL << i;
        if (_statuses[i].demand) demandMask |= bit;
        if (_statuses[i].frostActive) frostMask |= bit;
    }

    SafetySupervisor::ValveAction actions[MAX_THERMAL_ZONES];
    _safety.arbitrateValves(now, boilerRadio.isLastCommandOn(), demandMask, frostMask,
                            MAX_THERMAL_ZONES, anyReady, anyReadyFrost, actions);

    for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        ThermalZoneStatus& st = _statuses[i];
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

                // FR-51: In AUTO mode, zone in FAULT keeps heating with learned duty or faultDuty
                if (_mode.isAutoMode() && !_statuses[i].frostActive) {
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

    // Self-check (FR-3, FR-4): the boiler never burns with every valve closed; a violation ends the run at once
    if (boiler.isLastCommandOn() && !(!_mode.isAutoMode() && _openLoopBypass)) {
        bool anyEnergised = false;
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) anyEnergised = anyEnergised || _statuses[i].relayEngaged;
        if (!anyEnergised) {
            netConsole.println(F("[Thermal] SAFETY SELF-CHECK: boiler ON with every valve closed (FR-3), forced OFF."));
            boiler.sendBoilerOff(true, RS_SAFETY);
        }
    }

    // 3. Pump guard (FR-14.2, FR-14.3, FR-14.5): ON only while a valve is open, the held overrun valve included
    if (_pumpControlEnabled) {
        bool pumpWanted = anyValveOpen(now);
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
            if (_statuses[i].relayEngaged) {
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
    File f = LittleFS.open("/zone_runtime.tmp", "w");
    if (!f) return;
    size_t w1 = f.write((const uint8_t*)&_lastDay, sizeof(_lastDay));
    size_t w2 = f.write((const uint8_t*)_zoneRuntimeTodaySec, sizeof(_zoneRuntimeTodaySec));
    size_t w3 = f.write((const uint8_t*)_zoneRuntimeYesterdaySec, sizeof(_zoneRuntimeYesterdaySec));
    f.close();
    if (w1 == sizeof(_lastDay) &&
        w2 == sizeof(_zoneRuntimeTodaySec) &&
        w3 == sizeof(_zoneRuntimeYesterdaySec) &&
        LittleFS.rename("/zone_runtime.tmp", "/zone_runtime.bin")) {
        _runtimeDirty = false;
    } else {
        LittleFS.remove("/zone_runtime.tmp");
    }
}

void ThermalZoneManager::loadRuntimeFromFlash() {
    if (LittleFS.exists("/zone_runtime.bin")) {
        File f = LittleFS.open("/zone_runtime.bin", "r");
        if (f) {
            uint8_t savedDay = 0;
            f.read((uint8_t*)&savedDay, sizeof(savedDay));
            f.read((uint8_t*)_zoneRuntimeTodaySec, sizeof(_zoneRuntimeTodaySec));
            f.read((uint8_t*)_zoneRuntimeYesterdaySec, sizeof(_zoneRuntimeYesterdaySec));
            f.close();
            _lastDay = savedDay;
        }
    }
    syncRuntimeFromHistory();
}
