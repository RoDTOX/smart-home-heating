#ifndef THERMAL_ZONE_MANAGER_H
#define THERMAL_ZONE_MANAGER_H

#include <Arduino.h>
#include "EventLog.h"
#include "Config.h"
#include "ParamStore.h"
#include "BoilerRadioTrigger.h"
#include "SafetySupervisor.h"
#include "Schedule.h"
#include "ModeManager.h"
#include "SmartWindow.h"

#define MAX_THERMAL_ZONES 12  // zone slots reserved statically (FR-69); the zones in use are getZoneCount()

// Time-proportional (TPI) control: each hour the valve is open for duty * cycle.
// Floor screed reacts in hours, so dosing energy beats ON/OFF hysteresis (no overshoot).
#define TPI_CYCLE_MS      (60UL * 60UL * 1000UL)
#define TPI_MIN_ON_MS     (10UL * 60UL * 1000UL)  // Wax actuators need 3-5 min just to open
#define TPI_BAND_C        1.5f                     // 1.5 C below target -> 100 %
#define TPI_KI            0.05f                    // Learned duty change per hour per C of error
#define TPI_MAX_INTEGRAL  0.6f

struct TpiState {
    uint32_t onMs;
    float duty;      // Duty of the current cycle (0..1)
    float integral;  // Learned base duty that holds the target (heat loss)
};

enum ZoneState {
    ZONE_DISABLED = 0,
    ZONE_IDLE,          // Target reached, valve closed
    ZONE_WARMING_UP,    // Valve opening in progress (waiting for actuator interlock)
    ZONE_HEATING,       // Valve fully open, boiler and pump active
    ZONE_FAULT_TIMEOUT, // Sensor missing > timeout, zone shut down for safety
    ZONE_FROST_GUARD,   // Emergency frost protection active (<12C)
    ZONE_WARMUP,        // Boot grace period: acquiring sensor beacons (max 5 min)
    ZONE_WINDOW_PAUSE   // Smart pause: open window detected (>1.2C drop in <5 min)
};

enum HeatingType : uint8_t {
    HEATING_TYPE_FLOOR = 0,
    HEATING_TYPE_RADIATORS = 1
};

enum ZoneControlMode : uint8_t {
    ZONE_CTRL_VALVE = 0,   // Standard relay/actuator zone (FR-2 interlock, FR-3 overrun)
    ZONE_CTRL_MONITOR = 1, // Passive info-only sensor (no relay, no boiler/pump/frost demand)
    ZONE_CTRL_BYPASS = 2   // Always-open loop without actuator (0s interlock, optional pump GPA)
};

struct ThermalZoneConfig {
    float targetTemp;
    float tempOffset;          // Sensor calibration offset added to the reading (-3..+3 C)
    char name[32];
    char sensorName[32];  // Friendly name or alias
    char sensorMac[18];   // Direct MAC mapping (e.g. "A4:C1:38:A4:C1:DD")
    uint8_t id;
    uint8_t relayPin;
    uint8_t circuits;          // FR-63: underfloor heating loops/circuits (1..16, default 1)
    uint8_t heatingType;       // 0 = HEATING_TYPE_FLOOR, 1 = HEATING_TYPE_RADIATORS
    uint8_t controlMode;       // ZoneControlMode (0=valve, 1=monitor, 2=bypass)
    bool enabled;
    bool solarGain;            // FR-70: zone participates in solar throttling (e.g. South/West exposure)
    bool humidityComp;         // FR-71: relative humidity compensation enabled
    bool bypassNeedsPump;      // Start circulation pump (Relay 4) when a bypass zone demands heat
};

struct ThermalZoneStatus {
    float currentTemp;
    uint32_t stateChangedMs;
    uint32_t holdStartMs;  // boostDuration counts from here (FR-39)
    ZoneState state;
    bool sensorValid;
    bool sensorFault;
    bool frostActive;
    bool demand;
    bool relayEngaged;
    bool isManualHold;
};

class ThermalZoneManager {
public:
    ThermalZoneManager();

    void begin();
    void update(BoilerRadioTrigger& boiler);

    // Persistence (ParamStore, NVS writes only on change)
    void loadConfig();
    void persistConfig();
    void flushPendingNvs();

    // Getters
    size_t getZoneCount() const { return _zoneCount; }
    // FR-73 / FR-74: zones are added and deleted by the user; numbers stay 1..N
    enum class ZoneResult : uint8_t { Ok, NoFreeOutput, NoSuchZone, ValveEnergised };
    ZoneResult addZone(const char* name, size_t& index, uint8_t requestedMode = ZONE_CTRL_VALVE);  // name empty: "Zone n"
    ZoneResult deleteZone(size_t index);
    void setControlMode(size_t index, uint8_t mode);
    void setBypassNeedsPump(size_t index, bool needsPump);
    bool hasBypassDemand() const;
    bool hasEnabledBypass() const;
    int firstFreeRelayPin() const;  // lowest free output in the order of the board's relays, -1 when none
    bool isRelayOutput(uint8_t pin) const { return ParamStore::validRelayPin(pin); }
    const ThermalZoneConfig& getConfig(size_t index) const;
    const ThermalZoneStatus& getStatus(size_t index) const;
    bool isBoilerDemanded() const { return _boilerDemand; }
    // FR-2: Boiler ON only after a valve has been energised for interlockDelay (MANUAL with openLoopBypass: always)
    bool boilerOnPermitted() const;
    bool isAutoMode() const { return _mode.isAutoMode(); }
    // Operating mode and season (architecture 7.5, 7.6): MANUAL while a manual session runs, else AUTO in season
    // HEATING and OFF (global OFF, FR-64) in season SUMMER
    using EffMode = ::EffMode;
    EffMode effectiveMode() const { return _mode.effectiveMode(); }
    uint32_t manualRemainingSec() const;   // FR-52, 0 when not in MANUAL
    bool isSeasonHeating() const { return _mode.isSeasonHeating(); }
    void setSeasonMode(uint8_t mode);      // 0 AUTO, 1 ON, 2 OFF (FR-12.2)
    void seasonNewDay(float prevDayMean);  // a new previous-day mean arrived (FR-12.2)
    bool setTargetTemperatureChecked(size_t index, float target);  // false: not a valid boost step (FR-1.2)
    uint32_t getInterlockDelayMs() const { return _safety.getInterlockDelayMs(); }
    uint32_t getPumpOverrunMs() const { return _safety.getPumpOverrunMs(); }
    // Requirements §6 ranges are enforced by ParamStore: a setter returns false and changes nothing when out of range
    bool setInterlockDelaySec(uint32_t sec);
    bool setOverrunSec(uint32_t sec);

    // Hydraulic & Installation Settings
    bool isOpenLoopBypass() const { return _openLoopBypass; }
    void setOpenLoopBypass(bool en);
    uint8_t getPumpRelayPin() const { return PIN_RELAY_SPARE; }

    // Pump Control (Relay 4 on PIN_RELAY_SPARE / GPIO26)
    bool isPumpControlEnabled() const { return _pumpControlEnabled; }
    bool isPumpActive() const { return _pumpActive; }
    uint8_t eventContext() const;  // FR-62.1: boiler side state for every log entry
    bool setPumpControlEnabled(bool enabled);  // false: a zone uses the pump relay (FR-11.3), nothing changed
    // FR-11.3: index of the zone (other than exceptIndex) driving this relay output, -1 when none
    int zoneUsingRelay(uint8_t pin, size_t exceptIndex) const;

    // Actuator Type (NC vs NO)
    bool isActuatorNormallyClosed() const;  // held by OutputBank (FR-15.1)
    void setActuatorNormallyClosed(bool nc);

    // Frost Protection (<12C)
    float getFreezeProtectionTemp() const { return _safety.getFreezeProtectionTemp(); }
    bool setFreezeProtectionTemp(float temp);
    bool isFrostProtectionActive() const { return _frostProtectionActive; }

    // Summer Anti-Seize Exercise (Pumps & Valves)
    void triggerAntiSeizeExercise();
    bool isAntiSeizeRunning() const { return _antiSeizeRunning; }
    uint32_t getLastAntiSeizeEpoch() const { return _lastAntiSeizeEpoch; }

    // Sensor timeout `sensorTimeout` (FR-16.2, FR-18)
    uint32_t getSensorTimeoutSec() const { return _sensorTimeoutSec; }
    bool setSensorTimeoutSec(uint32_t sec);

    // One global hysteresis (overshoot cut, FR-47) and window threshold (FR-40), requirements §6
    float getHysteresis() const { return _hysteresis; }
    bool setHysteresis(float hyst);
    float getWindowThreshold() const { return _windowThreshold; }
    bool setWindowThreshold(float threshold);

    // Boot Sensor Warmup (Grace period: max 300s / 5min)
    bool isBootWarmupActive() const { return _bootWarmupActive; }
    uint32_t getBootWarmupElapsedSec() const;
    uint32_t getBootWarmupRemainingSec() const;
    size_t getPairedZoneCount() const;
    size_t getAcquiredZoneCount() const;

    // Zone heating runtime counters (today / yesterday) - single source of truth
    uint32_t getZoneRuntimeTodaySec(size_t index) const;
    uint32_t getZoneRuntimeYesterdaySec(size_t index) const;
    void updateRuntimeDay(uint8_t day);
    void saveRuntimeToFlash();
    void loadRuntimeFromFlash();
    void syncRuntimeFromHistory();

    // Setters
    void setTargetTemperature(size_t index, float target);
    void setZoneEnabled(size_t index, bool enabled);
    void setZoneName(size_t index, const char* name);
    void setSensorName(size_t index, const char* sensorName);
    void setSensorMac(size_t index, const char* sensorMac);
    void setRelayPin(size_t index, uint8_t pin);
    bool setTempOffset(size_t index, float offset);
    void setSolarGain(size_t index, bool enabled);
    bool isSolarGain(size_t index) const { return index < MAX_THERMAL_ZONES ? _configs[index].solarGain : false; }
    void setCircuits(size_t index, uint8_t circuits);
    uint8_t getCircuits(size_t index) const { return index < MAX_THERMAL_ZONES ? _configs[index].circuits : 1; }
    void setHumidityComp(size_t index, bool enabled);
    bool isHumidityComp(size_t index) const { return index < MAX_THERMAL_ZONES ? _configs[index].humidityComp : false; }
    void setHeatingType(size_t index, uint8_t type);
    uint8_t getHeatingType(size_t index) const { return index < MAX_THERMAL_ZONES ? _configs[index].heatingType : 0; }
    float getHumidityCompReduction(size_t index) const;

    // TPI control state (for diagnostics)
    float getDuty(size_t index) const { return index < MAX_THERMAL_ZONES ? _tpi[index].duty : 0.0f; }
    uint32_t getZoneOnMs(size_t index) const { return index < MAX_THERMAL_ZONES ? _tpi[index].onMs : 0; }
    float getLearnedDuty(size_t index) const { return index < MAX_THERMAL_ZONES ? _tpi[index].integral : 0.0f; }
    // Learned base duty in % with one decimal (the resolution of the stored per-mille value), 0..60 (FR-47)
    float getLearnedDutyPct(size_t index) const;
    void setLearnedDutyPct(size_t index, float pct);  // FR-65.3: stored on change only (NFR-2.9)
    uint32_t getPreHeatLeadMinutes() const;
    // PB-160 / FR-67: Away return lead from the learned per-zone rates and the deficit to the return target
    uint32_t getAwayReturnLeadMinutes() const;
    void mapZone(size_t index, const char* name, const char* sensorMac, const char* sensorName, uint8_t relayPin, float targetTemp, bool enabled);
    void setAutoMode(bool autoMode);

    // Manual Hold (Temporary Override until next schedule slot)
    bool isManualHoldActive(size_t index) const {
        if (index >= MAX_THERMAL_ZONES) return false;
        return _statuses[index].isManualHold;
    }
    void clearManualHold(size_t index);

    // Manual Control
    void setRelayManual(size_t index, bool on);
    bool setRelayTest(size_t index, bool on, uint32_t autoOffMs = 600000UL, bool* keptOpenBySafety = nullptr);
    uint32_t getRelayTestRemainingSec(size_t index) const;
    void setOtaQuiesce(bool active);
    bool isOtaQuiesced() const { return _otaQuiesced; }
    void setPumpManual(bool on);
    void setBoilerManual(BoilerRadioTrigger& boiler, bool on);

    // Schedule: same slots for all zones, each slot selects a comfort level
    const ScheduleConfig& getScheduleConfig() const { return _schedule.getConfig(); }
    void setScheduleEnabled(bool enabled);
    bool isScheduleEnabled() const { return _schedule.isEnabled(); }
    void setPreHeatEnabled(bool enabled);
    bool isPreHeatEnabled() const { return _schedule.isPreHeatEnabled(); }
    void setWindowDetectionEnabled(bool enabled);
    bool isWindowDetectionEnabled() const { return _schedule.isWindowDetectionEnabled(); }
    void setAway(bool away, uint32_t untilEpoch = 0);
    bool isAway() const { return _schedule.isAway(); }
    uint32_t getAwayUntilEpoch() const { return paramStore.state(StateKey::AwayUntilEpoch); }
    bool setLevelTemp(size_t index, ComfortLevel level, float temp);
    bool setSlots(bool weekend, const char* spec);  // e.g. "06:30=day,22:30=night"
    void getSlotsString(bool weekend, char* out, size_t cap) const;
    void resetScheduleToDefault();
    static ScheduleConfig getFactoryDefaultSchedule() { return Schedule::getFactoryDefaultSchedule(); }
    static const char* getLevelName(uint8_t level) { return Schedule::getLevelName(level); }
    static int parseLevel(const char* name) { return Schedule::parseLevel(name); }

    uint8_t getActiveLevel() const { return _schedule.getActiveLevel(); }
    uint8_t getNextLevel() const { return _schedule.getNextLevel(); }
    uint8_t getActiveMomentIdx() const { return _schedule.getActiveMomentIdx(); }
    uint8_t getNextMomentIdx() const { return _schedule.getNextMomentIdx(); }
    uint32_t getMinutesToNextSlot() const { return _schedule.getMinutesToNextSlot(); }
    bool isPreHeatActive() const { return _schedule.isPreHeatActive(); }

    void setScheduleMode(uint8_t mode);
    uint8_t getScheduleMode() const { return _schedule.getScheduleMode(); }
    const char* getScheduleModeName() const { return _schedule.getScheduleModeName(); }
    bool setScheduleModeByName(const char* name);
    bool setMoment(uint8_t dayIndex, uint8_t momentIndex, uint8_t hour, uint8_t minute, const float* temps);
    bool setMomentForGroup(const char* group, uint8_t momentIndex, uint8_t hour, uint8_t minute, const float* temps);
    bool setAwayTemp(size_t index, float temp);
    float getAwayTemp(size_t index) const { return _schedule.getAwayTemp(index); }
    bool setConstantTemp(size_t index, float temp);
    float getConstantTemp(size_t index) const { return _schedule.getConstantTemp(index); }
    const char* getMomentName(uint8_t index) const { return _schedule.getMomentName(index); }
    bool setMomentName(uint8_t index, const char* name);

    // Open Window Detection State
    bool isWindowPauseActive(size_t index) const;
    bool isWindowDetected(size_t index) const;
    uint32_t getWindowPauseRemainingSec(size_t index) const;
    bool clearWindowPause(size_t index);
    uint32_t getWindowLastDetectionEpoch(size_t index) const;
    uint32_t getWindowLastDetectionDurationSec(size_t index) const;
    uint8_t getHeatingType() const { return _heatingType; }
    void setHeatingType(uint8_t type);

    // Effective Target (considers hold, away, schedule & pre-heat)
    float getEffectiveTargetTemp(size_t index) const;
    float getScheduleTargetTemp(size_t index) const;
    // FR-1.2: boost only while the held target is above the schedule level
    bool isBoost(size_t index) const {
        return index < MAX_THERMAL_ZONES && _statuses[index].isManualHold &&
               _configs[index].targetTemp > getScheduleTargetTemp(index) + 0.05f;
    }

    // Schedule Persistence
    void loadSchedule();
    void saveSchedule();
    void beginScheduleBatch() { _scheduleBatch = true; }
    void endScheduleBatch();

    // Helpers
    // FR-8.4: displayed zone state code (FROST, DISABLED, FAULT, ACQUIRING, WINDOW, HEATING, IDLE)
    const char* getStateCode(size_t index) const;

private:
    float scheduleTargetRaw(size_t index) const;  // schedule level before the ceiling of C-36
    ThermalZoneConfig _configs[MAX_THERMAL_ZONES];
    ThermalZoneStatus _statuses[MAX_THERMAL_ZONES];

    // Schedule State
    Schedule _schedule;
    bool _scheduleBatch = false;
    WindowDetectionState _windowStates[MAX_THERMAL_ZONES];
    TpiState _tpi[MAX_THERMAL_ZONES];
    uint8_t _zoneCount = 0;
    uint32_t _zoneRuntimeTodaySec[MAX_THERMAL_ZONES];
    uint32_t _zoneRuntimeYesterdaySec[MAX_THERMAL_ZONES];
    uint32_t _zoneRuntimeMsAcc[MAX_THERMAL_ZONES];
    uint32_t _relayTestExpireMs[MAX_THERMAL_ZONES];
    volatile bool _otaQuiesced = false;
    uint32_t _lastZoneRuntimeMs = 0;
    uint8_t _lastDay = 0;
    bool _runtimeDirty = false;
    void clearZoneSlot(size_t index);
    void setAwayInternal(bool away, uint32_t untilEpoch, bool autoArrival, uint32_t arrivalLeadMin);
    uint32_t _lastScheduleEvalMs;

    ModeManager _mode;
    void applySeasonChange(const SeasonChange& sc);
    void modeTick(uint32_t now);
    bool _boilerDemand;
    bool _pumpControlEnabled;
    bool _pumpActive;
    SafetySupervisor _safety;
    bool _frostProtectionActive;
    bool _antiSeizeRunning;
    uint32_t _antiSeizeStartMs;
    uint32_t _lastAntiSeizeEpoch;
    uint32_t _sensorTimeoutSec;
    float _hysteresis;
    float _windowThreshold;
    uint8_t _heatingType = 0;
    bool _bootWarmupActive;
    uint32_t _bootWarmupStartMs;

    bool _openLoopBypass;

    uint32_t _lastBoilerOffTime;
    uint32_t _lastBoilerOnTime;
    uint32_t _lastEvaluationMs;
    volatile bool _nvsSavePending;
    volatile uint32_t _nvsSavePendingMs;

    void applyRelay(uint8_t pin, bool active, uint8_t reason = RS_NONE);
    bool valveOpen(size_t index, uint32_t now) const { return _safety.valveOpen(index, now); }
    bool anyValveOpen(uint32_t now) const { return _safety.anyValveOpen(now); }
    void trackBoilerState(uint32_t now);                // starts and ends the overrun window (FR-3)
    void arbitrateValves(uint32_t now, bool& anyReady, bool& anyReadyFrost);  // FR-37, FR-3, FR-3.2
    void arbitrateNow();
    void evaluateFrost(size_t index, bool found, float currentTemp);  // FR-16.1, every zone, every mode
    void checkAntiSeizeSchedule(uint32_t now);
    void evaluateSchedule(uint32_t now);
    void evaluateWindowDetection(size_t index, float currentTemp, uint32_t now);
    bool evaluateTpi(size_t index, float target, uint32_t now);
};

extern ThermalZoneManager thermalZones;

#endif // THERMAL_ZONE_MANAGER_H
