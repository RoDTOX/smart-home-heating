#pragma once
#include <stddef.h>
#include <stdint.h>

/**
 * ZoneController (L4 Control Layer, Step 7, FR-47, FR-51, AR-12)
 *
 * Implements:
 * 1. TPI control law (60 min cycle, 1.5 C band, deficit rule enter >= 0.40 C / exit <= 0.15 C -> 100% duty,
 *    gated negative D braking only when err < 0.15 C, bounded anti-windup I-term 0..25%, min valve ON/OFF 10 min)
 * 2. Learned duty table per outdoor temperature band (7 bands of 5 C, AR-12)
 * 3. FR-51 fallback duty upon sensor loss (fixes PB-23, PB-61)
 * 4. Zone control state tracking (DISABLED, ACQUIRING, NORMAL, FAULT, WINDOW)
 */

enum class ZoneControlState : uint8_t {
    Disabled = 0,
    Acquiring,
    Normal,
    Fault,
    Window
};

// Small persistence hook injected at begin() so ZoneController has no direct NVS/ParamStore dependency.
struct ILearnedDutyStore {
    virtual ~ILearnedDutyStore() = default;
    virtual int16_t learned(size_t index) const = 0;
    virtual void saveLearned(size_t index, int16_t perMille) = 0;

    // Optional 7-band persistence (AR-12): default no-op preserves compatibility with legacy stores/mocks
    virtual bool loadBands(size_t /*index*/, int16_t /*bandsOut*/[7], uint16_t /*samplesOut*/[7]) const {
        return false;
    }
    virtual void saveBands(size_t /*index*/, const int16_t /*bands*/[7], const uint16_t /*samples*/[7]) {}
};

// Compact binary record for LittleFS /algo_log.bin (18 bytes, packed)
enum AlgoCycleFlags : uint8_t {
    ALGO_FLAG_NVS_SAVED     = 0x01,
    ALGO_FLAG_DEFICIT_RULE  = 0x02,
    ALGO_FLAG_OVERSHOOT_CUT = 0x04,
    ALGO_FLAG_WEATHER_VALID = 0x08,
};

#pragma pack(push, 1)
struct AlgoCycleRecord {
    uint32_t epoch;           // Unix epoch (0 when queued from ctl task; stamped in loop())
    uint8_t  zoneIndex;       // 0..31
    uint8_t  band;            // 0..6 (AR-12)
    int16_t  outdoorC10;      // Tout * 10 (-999 if invalid)
    int16_t  errorC100;       // (target - room) * 100
    int8_t   pTermPct;        // -100..+100 %
    uint8_t  weatherCompPct;  // 0..30 %
    int16_t  dTermPm;         // -300..+300 per mille (-30.0..+30.0%)
    uint16_t iTermPm;         // 0..250 per mille (0.0..25.0%, keeps 18-byte packed record)
    uint8_t  totalDutyPct;    // 0..100 %
    uint8_t  flags;           // AlgoCycleFlags bitmask
};
#pragma pack(pop)

class ZoneController {
public:
    static constexpr size_t MAX_ZONES = 12;  // matches PARAM_ZONES (FR-69)
    static constexpr size_t NUM_OUTDOOR_BANDS = 7;
    static constexpr uint32_t CYCLE_MS = 3600000UL;      // 60 min
    static constexpr uint32_t MIN_ON_MS = 600000UL;       // 10 min min valve ON time
    static constexpr float BAND_C = 1.5f;                 // 1.5 C proportional band
    static constexpr float DEFICIT_ENTER_C = 0.40f;       // Enter 100% continuous recovery at err >= 0.40 C
    static constexpr float DEFICIT_EXIT_C = 0.15f;        // Exit 100% recovery once err <= 0.15 C (hysteresis)
    static constexpr float KD = 0.50f;                    // Derivative gain (% duty per C/h)
    static constexpr float MAX_D_TERM = 0.30f;            // Max D term (+/- 30%)
    static constexpr float D_BRAKE_MAX_ERR_C = 0.15f;     // Gate negative D braking to err < 0.15 C
    static constexpr float I_GAIN = 0.15f;                // Slow integral gain (duty per C error / 60m cycle)
    static constexpr float MAX_I_TERM = 0.25f;            // Bounded I-term ceiling (25%)
    static constexpr float I_DEADBAND_C = 0.05f;          // Deadband where I-term holds steady (+/- 0.05 C)
    static constexpr float METEO_FADE_C = 0.15f;          // Attenuate outdoor comp & I-term to 0 at target + 0.15 C
    static constexpr float KI = 0.05f;                    // Legacy constant kept for API compatibility
    static constexpr float MAX_INTEGRAL = 0.60f;          // Legacy max learned base duty 60%

    ZoneController();

    void begin(ILearnedDutyStore* store = nullptr);

    // Map outdoor temperature to band index 0..6 (AR-12)
    static uint8_t getOutdoorBand(float outdoorTemp);

    // Evaluate TPI for normal control with valid sensor (FR-47).
    // Optional maxDutyCap (0..1) caps both reported duty and actual demand pulse (e.g. DTC-202 fail-safe 20%, SolarThrottle).
    bool evaluateTpi(size_t index, float currentTemp, float target, uint32_t now,
                     float outdoorTemp, bool weatherValid, float hysteresis,
                     float maxDutyCap = 1.0f);

    // Evaluate FR-51 fallback duty when sensor is lost/timeout (FR-51, PB-23, PB-61)
    bool evaluateFaultDuty(size_t index, uint32_t now, float outdoorTemp, bool weatherValid,
                           bool seasonHeating, float faultDutyPct, float faultFrostOutdoor);

    // Reset or stop cycle (e.g. overshoot or pause)
    void stopCycle(size_t index, uint32_t now);

    float getDuty(size_t index) const;
    uint32_t getOnMs(size_t index) const;
    uint32_t getCycleElapsedMs(size_t index, uint32_t now) const;
    float getITerm(size_t index) const;
    bool isInDeficit(size_t index) const;
    float getLearnedDuty(size_t index, uint8_t band) const;
    void setLearnedDuty(size_t index, uint8_t band, float duty);
    uint16_t getBandSamples(size_t index, uint8_t band) const;
    float getSavedIntegral(size_t index) const;

    // Called from loop() (Rule R-A8): drains cycle logs to LittleFS and flushes dirty 7-band NVS tables
    bool popCycleLog(AlgoCycleRecord& out);
    void flushPendingPersistence();

private:
    static constexpr size_t PENDING_LOG_CAP = 16;

    struct ZoneTpiData {
        uint32_t cycleStartMs = 0;
        uint32_t onMs = 0;
        float target = 21.0f;
        float duty = 0.0f;
        float lastCycleTemp = 0.0f;
        float lastDTerm = 0.0f;
        float iTerm = 0.0f;
        float savedIntegral = 0.0f;
        uint16_t learnedBandsPm[NUM_OUTDOOR_BANDS] = {0};  // PB-134: per-mille 0..600 (saves 1.3 KB DRAM vs 2x float[7])
        uint16_t bandSamples[NUM_OUTDOOR_BANDS] = {0};
        bool hasLastCycleTemp = false;
        bool inDeficit = false;
        bool bandsDirty = false;
    };

    void pushCycleLog(const AlgoCycleRecord& rec);

    ZoneTpiData _zones[MAX_ZONES];
    ILearnedDutyStore* _store = nullptr;
    AlgoCycleRecord _pendingLogs[PENDING_LOG_CAP];
    volatile uint8_t _logHead = 0;
    volatile uint8_t _logTail = 0;
};

extern ZoneController zoneController;
