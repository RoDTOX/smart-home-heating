#include "ThermalZoneManager.h"
#include "App.h"
#include "TelemetryHistoryManager.h"
#include "NetworkConsole.h"
#include "EventLog.h"
#include "DiagnosticEngine.h"
#include "TimeAndWeatherService.h"
#include "HeatUpModel.h"
#include "FaultInjector.h"
#include <time.h>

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
            uint32_t leadSec = (_schedule.isPreHeatEnabled() ? getAwayReturnLeadMinutes() : 0u) * 60u;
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

uint32_t ThermalZoneManager::getAwayReturnLeadMinutes() const {
    uint32_t base = getPreHeatLeadMinutes();
    int dow = timeAndWeather.getDayOfWeekIndex();
    uint8_t hh = (uint8_t)timeAndWeather.getHour();
    uint8_t mm = (uint8_t)timeAndWeather.getMinute();
    uint32_t untilEpoch = paramStore.state(StateKey::AwayUntilEpoch);
    if (untilEpoch > 1700000000UL) {  // return target = schedule moment at the return time
        time_t ep = (time_t)untilEpoch;
        struct tm ti;
        localtime_r(&ep, &ti);
        dow = ti.tm_wday;
        hh = (uint8_t)ti.tm_hour;
        mm = (uint8_t)ti.tm_min;
    }
    AwayLeadZone zones[MAX_THERMAL_ZONES];
    size_t n = (_zoneCount > MAX_THERMAL_ZONES) ? MAX_THERMAL_ZONES : _zoneCount;
    for (size_t i = 0; i < n; i++) {
        const ThermalZoneConfig& cfg = _configs[i];
        const ThermalZoneStatus& st = _statuses[i];
        zones[i].active = cfg.enabled && st.sensorValid && cfg.controlMode != ZONE_CTRL_MONITOR;
        zones[i].deficitC = _schedule.returnTargetAt(i, dow, hh, mm, cfg.targetTemp) - st.currentTemp;
        zones[i].rateDegPerHour = heatUpModel.getZoneRateDegPerHour(i);
        zones[i].learned = heatUpModel.isZoneLearned(i);
    }
    return HeatUpModel::computeAwayReturnLeadMinutes(zones, n, base);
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


static uint32_t effectiveFloorWindowDelayMs(uint8_t heatingType, bool away) {
    if (heatingType != HEATING_TYPE_FLOOR || away) return 0UL;
    return (uint32_t)paramStore.get(Param::WindowFloorPauseMin) * 60000UL;
}

void ThermalZoneManager::evaluateWindowDetection(size_t index, float currentTemp, uint32_t now) {
    if (index >= MAX_THERMAL_ZONES) return;
    time_t nowEpoch = time(nullptr);
    bool isFloor = (_heatingType == HEATING_TYPE_FLOOR);
    bool away = _schedule.isAway();
    uint32_t floorDelayMs = effectiveFloorWindowDelayMs(_heatingType, away);
    bool suppressAdaptive = (away || currentTemp > getEffectiveTargetTemp(index) + _hysteresis);
    WindowEvalInput in = {
        currentTemp,
        timeAndWeather.getOutdoorTemperature(),
        _windowThreshold,
        now,
        (nowEpoch >= 1700000000) ? (uint32_t)nowEpoch : 0U,
        floorDelayMs,
        _schedule.isWindowDetectionEnabled(),
        isFloor,
        suppressAdaptive
    };
    WindowEvalResult res = SmartWindow::evaluate(_windowStates[index], in);
    switch (res.event) {
        case WindowEvalEvent::DisabledCleared:
        case WindowEvalEvent::ClearedTimeout:
        case WindowEvalEvent::ClearedRebound:
            if (_statuses[index].state == ZONE_WINDOW_PAUSE) {
                _statuses[index].state = ZONE_IDLE;
                _statuses[index].stateChangedMs = now;
            }
            if (res.event == WindowEvalEvent::ClearedTimeout || res.event == WindowEvalEvent::ClearedRebound) {
                netConsole.printf("[Thermal][WINDOW] Zone %u (%s) window pause cleared (%s, lasted %us). Resuming normal thermostat loop.\n",
                                  _configs[index].id, _configs[index].name,
                                  (res.event == WindowEvalEvent::ClearedTimeout) ? "timeout expired" : "temp rebounded",
                                  res.durationSec);
            }
            break;
        case WindowEvalEvent::DetectedFast:
        case WindowEvalEvent::DetectedAdaptive:
            netConsole.printf("[Thermal][WINDOW] Open window detected on Zone %u (%s): %s (%.2f C -> %.2f C, drop %.2f C in %us)...\n",
                              _configs[index].id, _configs[index].name,
                              (res.event == WindowEvalEvent::DetectedAdaptive) ? "adaptive 15m trend" : "fast 5m drop",
                              res.peakTemp, currentTemp, res.dropC, res.peakAgeSec);
            break;
        case WindowEvalEvent::DropInsight:
            netConsole.printf("[Thermal][INSIGHT] Rapid cooling detected on Zone %u (%s): %.2f C -> %.2f C (-%.2f C in %us, possible aeration)\n",
                              _configs[index].id, _configs[index].name,
                              res.peakTemp, currentTemp, res.dropC, res.peakAgeSec);
            break;
        case WindowEvalEvent::None:
        default:
            break;
    }
}

bool ThermalZoneManager::isWindowPauseActive(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return false;
    bool isFloor = (_heatingType == HEATING_TYPE_FLOOR);
    uint32_t delayMs = effectiveFloorWindowDelayMs(_heatingType, _schedule.isAway());
    return SmartWindow::isPauseEnforced(_windowStates[index], isFloor, delayMs, millis());
}

bool ThermalZoneManager::isWindowDetected(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return false;
    return _windowStates[index].pauseActive;
}

uint32_t ThermalZoneManager::getWindowPauseRemainingSec(size_t index) const {
    if (index >= MAX_THERMAL_ZONES) return 0;
    bool isFloor = (_heatingType == HEATING_TYPE_FLOOR);
    uint32_t delayMs = effectiveFloorWindowDelayMs(_heatingType, _schedule.isAway());
    return SmartWindow::pauseRemainingSec(_windowStates[index], isFloor, delayMs, millis());
}

bool ThermalZoneManager::clearWindowPause(size_t index) {
    if (index >= MAX_THERMAL_ZONES) return false;
    uint32_t now = millis();
    if (SmartWindow::clearPause(_windowStates[index], _statuses[index].currentTemp, now)) {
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
