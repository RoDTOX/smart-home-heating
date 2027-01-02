#include "HeatUpModel.h"
#include <math.h>

#ifdef ARDUINO
#include <Arduino.h>
#include "ThermalZoneManager.h"
#include "TimeAndWeatherService.h"
#include "FaultInjector.h"
#include "ParamStore.h"

namespace {
class ParamStoreHeatUpAdapter final : public IHeatUpStore {
public:
    bool loadHeatUp(size_t index, int16_t& rateC100, uint16_t& samples, bool& learned) const override {
        HeatUpRecord rec;
        if (!paramStore.loadHeatUp(index, rec)) return false;
        rateC100 = rec.rateC100;
        samples = rec.samples;
        learned = (rec.learned != 0);
        return true;
    }

    void saveHeatUp(size_t index, int16_t rateC100, uint16_t samples, bool learned) override {
        HeatUpRecord rec;
        rec.rateC100 = rateC100;
        rec.samples = samples;
        rec.learned = learned ? 1 : 0;
        rec.reserved = 0;
        paramStore.saveHeatUp(index, rec);
    }
};
ParamStoreHeatUpAdapter s_defaultHeatUpStore;
}  // namespace
#endif

namespace {
inline float clampf(float v, float lo, float hi) {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}
inline int clampi(int v, int lo, int hi) {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}
}  // namespace

HeatUpModel heatUpModel;

HeatUpModel::HeatUpModel()
    : _lastUpdateMs(0), _store(nullptr), _sampleHead(0), _sampleTail(0) {
    for (size_t i = 0; i < MAX_ZONES; i++) {
        _zones[i].rateDegPerHour = 0.5f; // Baseline underfloor screed heat-up rate (0.5 C/h)
        _zones[i].samples = 0;
        _zones[i].learned = false;
        _zones[i].heatingStartMs = 0;
        _zones[i].heatingStartTemp = 0.0f;
        _zones[i].tracking = false;
    }
}

void HeatUpModel::begin(uint32_t now, IHeatUpStore* store) {
    _lastUpdateMs = now;
#ifdef ARDUINO
    _store = store ? store : &s_defaultHeatUpStore;
#else
    _store = store;
#endif
    if (!_store) return;
    for (size_t i = 0; i < MAX_ZONES; i++) {
        int16_t rateC100 = 0;
        uint16_t samples = 0;
        bool learned = false;
        if (_store->loadHeatUp(i, rateC100, samples, learned) && rateC100 >= 10 && rateC100 <= 200) {
            _zones[i].rateDegPerHour = (float)rateC100 / 100.0f;
            _zones[i].samples = samples;
            _zones[i].learned = learned;
        }
    }
}

uint32_t HeatUpModel::computePreHeatLeadMinutes(float outdoorTemp, bool weatherValid) {
    // FR-48: Weather lost or no weather data -> fixed 90 min fallback
    if (!weatherValid) {
        return 90;
    }

    // FR-48 formula: 120 + 9 * (5 - Tout), limited to [45 .. 240] min
    int lead = 120 + (int)((5.0f - outdoorTemp) * 9.0f);
    return (uint32_t)clampi(lead, 45, 240);
}

uint32_t HeatUpModel::computeAwayReturnLeadMinutes(const AwayLeadZone* zones, size_t count, uint32_t baseLeadMin) {
    uint32_t lead = baseLeadMin;
    if (zones != nullptr) {
        for (size_t i = 0; i < count; i++) {
            const AwayLeadZone& z = zones[i];
            if (!z.active || !z.learned || z.deficitC <= 0.05f) continue;
            float rate = clampf(z.rateDegPerHour, 0.1f, 2.0f);  // same physical bounds as learning
            float mins = ceilf((z.deficitC / rate) * 60.0f) + (float)AWAY_DEAD_TIME_MIN;
            uint32_t zoneLead = (mins >= (float)AWAY_LEAD_MAX_MIN) ? AWAY_LEAD_MAX_MIN : (uint32_t)mins;
            if (zoneLead > lead) lead = zoneLead;
        }
    }
    return (lead > AWAY_LEAD_MAX_MIN) ? AWAY_LEAD_MAX_MIN : lead;
}

uint32_t HeatUpModel::getPreHeatLeadMinutes(float outdoorTemp, bool weatherValid) const {
    bool effectiveValid = weatherValid;
#ifdef ARDUINO
    if (faultInjector.isWeatherLost()) effectiveValid = false;
#endif
    return computePreHeatLeadMinutes(outdoorTemp, effectiveValid);
}

float HeatUpModel::getZoneRateDegPerHour(size_t zoneIndex) const {
    if (zoneIndex >= MAX_ZONES) return 0.5f;
    return _zones[zoneIndex].rateDegPerHour;
}

bool HeatUpModel::isZoneLearned(size_t zoneIndex) const {
    if (zoneIndex >= MAX_ZONES) return false;
    return _zones[zoneIndex].learned;
}

uint16_t HeatUpModel::getZoneSamples(size_t zoneIndex) const {
    if (zoneIndex >= MAX_ZONES) return 0;
    return _zones[zoneIndex].samples;
}

void HeatUpModel::evaluateZone(size_t zoneIndex, bool enabled, bool sensorValid,
                                bool heating, float curTemp, uint32_t now) {
    if (zoneIndex >= MAX_ZONES) return;
    ZoneHeatRate& z = _zones[zoneIndex];

    if (!enabled || !sensorValid) {
        z.tracking = false;
        return;
    }

    // When heating starts, begin tracking a heat-up interval
    if (heating && !z.tracking) {
        z.tracking = true;
        z.heatingStartMs = now;
        z.heatingStartTemp = curTemp;
    } else if (!heating && z.tracking) {
        // Heating ended: compute rate if run lasted at least 60 minutes
        uint32_t durationMs = now - z.heatingStartMs;
        if (durationMs >= 60UL * 60UL * 1000UL) {
            float rise = curTemp - z.heatingStartTemp;
            if (rise > 0.2f) { // Meaningful rise
                float hours = (float)durationMs / (3600.0f * 1000.0f);
                float measuredRate = rise / hours;
                // Clamp to physical underfloor bounds [0.1 .. 2.0 C/h]
                measuredRate = clampf(measuredRate, 0.1f, 2.0f);

                // Exponential moving average: 80% prior, 20% new observation
                if (!z.learned) {
                    z.rateDegPerHour = measuredRate;
                    z.learned = true;
                } else {
                    z.rateDegPerHour = 0.8f * z.rateDegPerHour + 0.2f * measuredRate;
                }
                if (z.samples < 65535) z.samples++;

                int16_t rateC100 = (int16_t)lroundf(clampf(z.rateDegPerHour, 0.1f, 2.0f) * 100.0f);
                if (_store) {
                    _store->saveHeatUp(zoneIndex, rateC100, z.samples, z.learned);
                }

                HeatUpSampleRecord rec;
                rec.epoch = 0;
                rec.zoneIndex = (uint8_t)zoneIndex;
                rec.reserved = 0;
                rec.outdoorC10 = -999;  // stamped by TelemetryHistoryManager from live weather
                uint32_t mins = durationMs / 60000UL;
                rec.durationMin = (uint16_t)(mins > 65535UL ? 65535UL : mins);
                rec.riseC100 = (int16_t)lroundf(clampf(rise, 0.0f, 30.0f) * 100.0f);
                rec.measuredC100 = (uint16_t)lroundf(measuredRate * 100.0f);
                rec.emaC100 = (uint16_t)rateC100;
                pushSample(rec);
            }
        }
        z.tracking = false;
    }
}

void HeatUpModel::pushSample(const HeatUpSampleRecord& rec) {
    uint8_t next = (uint8_t)((_sampleHead + 1) % PENDING_SAMPLES_CAP);
    if (next == _sampleTail) {
        _sampleTail = (uint8_t)((_sampleTail + 1) % PENDING_SAMPLES_CAP);
    }
    _pendingSamples[_sampleHead] = rec;
    _sampleHead = next;
}

bool HeatUpModel::popHeatUpSample(HeatUpSampleRecord& out) {
    if (_sampleTail == _sampleHead) return false;
    out = _pendingSamples[_sampleTail];
    _sampleTail = (uint8_t)((_sampleTail + 1) % PENDING_SAMPLES_CAP);
    return true;
}

void HeatUpModel::update(uint32_t now) {
    if (now - _lastUpdateMs < 10000) return; // Evaluate every 10 seconds (L4 advisor, <= 2 ms)
    _lastUpdateMs = now;

#ifdef ARDUINO
    size_t count = thermalZones.getZoneCount();
    if (count > MAX_ZONES) count = MAX_ZONES;

    for (size_t i = 0; i < count; i++) {
        const auto& cfg = thermalZones.getConfig(i);
        const auto& st = thermalZones.getStatus(i);
        evaluateZone(i, cfg.enabled, st.sensorValid, st.relayEngaged, st.currentTemp, now);
    }
#endif
}

#ifdef ARDUINO
String getHeatUpStatusJson() {
    float outT = timeAndWeather.getOutdoorTemperature();
    bool wValid = timeAndWeather.isWeatherValid() && !faultInjector.isWeatherLost();
    uint32_t lead = heatUpModel.getPreHeatLeadMinutes(outT, wValid);

    String out = "{\"leadMinutes\":";
    out += String(lead);
    out += ",\"awayLeadMinutes\":";
    out += String(thermalZones.getAwayReturnLeadMinutes());
    out += ",\"weatherValid\":";
    out += wValid ? "true" : "false";
    out += ",\"outdoorTemp\":";
    out += String(outT, 1);
    out += ",\"zones\":[";

    size_t count = thermalZones.getZoneCount();
    for (size_t i = 0; i < count; i++) {
        if (i > 0) out += ",";
        out += "{\"zone\":";
        out += String(i + 1);
        out += ",\"rateDegPerHour\":";
        out += String(heatUpModel.getZoneRateDegPerHour(i), 2);
        out += ",\"samples\":";
        out += String(heatUpModel.getZoneSamples(i));
        out += ",\"learned\":";
        out += heatUpModel.isZoneLearned(i) ? "true" : "false";
        out += "}";
    }
    out += "]}";
    return out;
}
#endif
