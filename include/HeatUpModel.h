#ifndef HEATUP_MODEL_H
#define HEATUP_MODEL_H

#include <stddef.h>
#include <stdint.h>

// Persistence hook injected at begin() so HeatUpModel has no direct NVS/ParamStore dependency.
struct IHeatUpStore {
    virtual ~IHeatUpStore() = default;
    virtual bool loadHeatUp(size_t index, int16_t& rateC100, uint16_t& samples, bool& learned) const = 0;
    virtual void saveHeatUp(size_t index, int16_t rateC100, uint16_t samples, bool learned) = 0;
};

// Compact binary record for LittleFS /heatup_log.bin (16 bytes, packed)
#pragma pack(push, 1)
struct HeatUpSampleRecord {
    uint32_t epoch;        // Unix epoch (stamped in TelemetryHistoryManager)
    uint8_t  zoneIndex;    // 0..31
    uint8_t  reserved;
    int16_t  outdoorC10;   // Tout * 10 (-999 if invalid)
    uint16_t durationMin;  // heating run duration in minutes
    int16_t  riseC100;     // temperature rise * 100
    uint16_t measuredC100; // measured C/h * 100
    uint16_t emaC100;      // updated EMA C/h * 100
};
#pragma pack(pop)

// PB-160: one zone's input for the Away return lead
struct AwayLeadZone {
    float deficitC;        // return target - current temperature (C)
    float rateDegPerHour;  // learned heat-up rate (FR-67)
    bool learned;          // false -> FR-48 lead only (NFR-5.3)
    bool active;           // enabled, sensor valid, not a monitor zone
};

// FR-48, FR-67: HeatUpModel (Layer 4 Advisor)
// Learns per-zone heat-up speed (deg C / hour) and computes pre-heat lead minutes
// Fallback: FR-48 baseline formula [120 + 9*(5 - Tout)], clamped [45..240 min]; 90 min on weather lost.
class HeatUpModel {
public:
    static HeatUpModel& instance() {
        static HeatUpModel s_inst;
        return s_inst;
    }

    HeatUpModel();

    void begin(uint32_t now = 0, IHeatUpStore* store = nullptr);
    void update(uint32_t now); // Evaluates learning transitions periodically

    // Pure calculation & per-zone evaluation (host-testable without hardware/NVS)
    static uint32_t computePreHeatLeadMinutes(float outdoorTemp, bool weatherValid);
    // PB-160 / FR-67: Away return lead = max(baseLeadMin, max_zone(deficit / rate * 60 + AWAY_DEAD_TIME_MIN)),
    // limited to AWAY_LEAD_MAX_MIN. Only learned, active zones with a positive deficit extend the FR-48 lead.
    static constexpr uint32_t AWAY_DEAD_TIME_MIN = 60;   // screed dead time before the room starts rising
    static constexpr uint32_t AWAY_LEAD_MAX_MIN = 1080;  // 18 h
    static uint32_t computeAwayReturnLeadMinutes(const AwayLeadZone* zones, size_t count, uint32_t baseLeadMin);
    void evaluateZone(size_t zoneIndex, bool enabled, bool sensorValid,
                      bool heating, float curTemp, uint32_t now);

    uint32_t getPreHeatLeadMinutes(float outdoorTemp, bool weatherValid) const;
    float getZoneRateDegPerHour(size_t zoneIndex) const;
    bool isZoneLearned(size_t zoneIndex) const;
    uint16_t getZoneSamples(size_t zoneIndex) const;

    // Drained by TelemetryHistoryManager::update() into LittleFS /heatup_log.bin
    bool popHeatUpSample(HeatUpSampleRecord& out);

private:
    static constexpr size_t MAX_ZONES = 12;  // matches PARAM_ZONES (FR-69)
    static constexpr size_t PENDING_SAMPLES_CAP = 8;

    struct ZoneHeatRate {
        float rateDegPerHour; // default ~0.5 C/h for underfloor screed
        uint16_t samples;
        bool learned;

        // In-flight learning tracker
        uint32_t heatingStartMs;
        float heatingStartTemp;
        bool tracking;
    };

    void pushSample(const HeatUpSampleRecord& rec);

    ZoneHeatRate _zones[MAX_ZONES];
    uint32_t _lastUpdateMs;
    IHeatUpStore* _store;
    HeatUpSampleRecord _pendingSamples[PENDING_SAMPLES_CAP];
    uint8_t _sampleHead;
    uint8_t _sampleTail;
};

extern HeatUpModel heatUpModel;

#endif // HEATUP_MODEL_H
