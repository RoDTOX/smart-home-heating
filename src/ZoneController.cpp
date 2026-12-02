#include "ZoneController.h"
#include <math.h>

#ifdef ARDUINO
#include "ParamStore.h"

namespace {
class ParamStoreLearnedAdapter final : public ILearnedDutyStore {
public:
    int16_t learned(size_t index) const override { return paramStore.learned(index); }
    void saveLearned(size_t index, int16_t perMille) override { paramStore.saveLearned(index, perMille); }

    bool loadBands(size_t index, int16_t bandsOut[7], uint16_t samplesOut[7]) const override {
        LearnedBandsRecord rec;
        if (!paramStore.loadLearnedBands(index, rec)) return false;
        for (size_t b = 0; b < 7; b++) {
            bandsOut[b] = rec.bands[b];
            samplesOut[b] = rec.samples[b];
        }
        return true;
    }

    void saveBands(size_t index, const int16_t bands[7], const uint16_t samples[7]) override {
        LearnedBandsRecord rec;
        for (size_t b = 0; b < 7; b++) {
            rec.bands[b] = bands[b];
            rec.samples[b] = samples[b];
        }
        paramStore.saveLearnedBands(index, rec);
    }
};
ParamStoreLearnedAdapter s_defaultLearnedStore;
}  // namespace
#endif

static inline float clampf(float v, float lo, float hi) {
    return (v < lo) ? lo : ((v > hi) ? hi : v);
}

ZoneController zoneController;

ZoneController::ZoneController() {
    for (size_t i = 0; i < MAX_ZONES; i++) {
        _zones[i].cycleStartMs = 0;
        _zones[i].onMs = 0;
        _zones[i].target = 21.0f;
        _zones[i].duty = 0.0f;
        _zones[i].savedIntegral = 0.0f;
        _zones[i].bandsDirty = false;
        for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
            _zones[i].learnedBands[b] = 0.0f;
            _zones[i].savedBands[b] = 0.0f;
            _zones[i].bandSamples[b] = 0;
        }
    }
    _logHead = 0;
    _logTail = 0;
}

void ZoneController::begin(ILearnedDutyStore* store) {
#ifdef ARDUINO
    _store = store ? store : &s_defaultLearnedStore;
#else
    _store = store;
#endif
    for (size_t i = 0; i < MAX_ZONES; i++) {
        _zones[i].bandsDirty = false;
        int16_t bandsPm[NUM_OUTDOOR_BANDS] = {0};
        uint16_t samples[NUM_OUTDOOR_BANDS] = {0};
        if (_store && _store->loadBands(i, bandsPm, samples)) {
            for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
                float v = clampf((float)bandsPm[b] / 1000.0f, 0.0f, MAX_INTEGRAL);
                _zones[i].learnedBands[b] = v;
                _zones[i].savedBands[b] = v;
                _zones[i].bandSamples[b] = samples[b];
            }
            _zones[i].savedIntegral = _zones[i].learnedBands[3];
        } else {
            // Fallback to legacy single scalar learned duty from store
            int16_t saved = _store ? _store->learned(i) : 0;
            if (saved > 0 && saved <= 600) {
                float base = (float)saved / 1000.0f;
                _zones[i].savedIntegral = base;
                for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
                    _zones[i].learnedBands[b] = base;
                    _zones[i].savedBands[b] = base;
                    _zones[i].bandSamples[b] = 0;
                }
            }
        }
    }
}

uint8_t ZoneController::getOutdoorBand(float outdoorTemp) {
    if (outdoorTemp < -10.0f) return 0;
    if (outdoorTemp < -5.0f) return 1;
    if (outdoorTemp < 0.0f) return 2;
    if (outdoorTemp < 5.0f) return 3;
    if (outdoorTemp < 10.0f) return 4;
    if (outdoorTemp < 15.0f) return 5;
    return 6;
}

bool ZoneController::evaluateTpi(size_t index, float currentTemp, float target, uint32_t now,
                                 float outdoorTemp, bool weatherValid, float hysteresis) {
    if (index >= MAX_ZONES) return false;
    ZoneTpiData& z = _zones[index];

    float err = target - currentTemp;
    bool cycleDone = z.cycleStartMs != 0 && now - z.cycleStartMs >= CYCLE_MS;

    // Deficit rule (FR-47): 100% duty when error >= 0.4 C
    if (err >= 0.4f) {
        z.duty = 1.0f;
        z.onMs = CYCLE_MS;
        z.cycleStartMs = now;
        z.target = target;
        return true;
    }

    uint8_t band = weatherValid ? getOutdoorBand(outdoorTemp) : 3;

    // Start a new cycle every 60 min, when leaving deficit, or when target moves > 0.4 C
    if (z.cycleStartMs == 0 || cycleDone || z.duty >= 1.0f || fabsf(target - z.target) > 0.4f) {
        float learnedBefore = z.learnedBands[band];
        bool nvsSaved = false;

        if (cycleDone && fabsf(err) < 1.0f) {
            z.learnedBands[band] = clampf(z.learnedBands[band] + KI * err, 0.0f, MAX_INTEGRAL);
            if (z.bandSamples[band] < 65535) z.bandSamples[band]++;
            if (fabsf(z.learnedBands[band] - z.savedBands[band]) >= 0.005f || (z.bandSamples[band] % 4) == 0) {
                z.savedBands[band] = z.learnedBands[band];
                z.bandsDirty = true;
                nvsSaved = true;
            }
            if (fabsf(z.learnedBands[band] - z.savedIntegral) >= 0.05f) {
                if (_store) _store->saveLearned(index, (int16_t)lroundf(z.learnedBands[band] * 1000));
                z.savedIntegral = z.learnedBands[band];
                nvsSaved = true;
            }
        }

        float outdoorComp = 0.0f;
        if (weatherValid && outdoorTemp < 15.0f) {
            outdoorComp = clampf((15.0f - outdoorTemp) * 0.015f, 0.0f, 0.30f);
        }

        float baseDuty = z.learnedBands[band];
        // If current band has no learning, use nearest band with non-zero duty
        if (baseDuty <= 0.0f) {
            for (int offset = 1; offset < (int)NUM_OUTDOOR_BANDS; offset++) {
                if (band + offset < NUM_OUTDOOR_BANDS && z.learnedBands[band + offset] > 0.0f) {
                    baseDuty = z.learnedBands[band + offset];
                    break;
                }
                if ((int)band - offset >= 0 && z.learnedBands[band - offset] > 0.0f) {
                    baseDuty = z.learnedBands[band - offset];
                    break;
                }
            }
        }

        z.duty = clampf(err / BAND_C + outdoorComp + baseDuty, 0.0f, 1.0f);
        uint32_t onMs = (uint32_t)(z.duty * CYCLE_MS);
        if (onMs < MIN_ON_MS) onMs = 0;
        else if (CYCLE_MS - onMs < MIN_ON_MS) onMs = CYCLE_MS;

        if (cycleDone) {
            AlgoCycleRecord rec;
            rec.epoch = 0;  // stamped by TelemetryHistoryManager in loop()
            rec.zoneIndex = (uint8_t)index;
            rec.band = band;
            rec.outdoorC10 = weatherValid ? (int16_t)lroundf(outdoorTemp * 10.0f) : -999;
            float clampedErr = clampf(err, -30.0f, 30.0f);
            rec.errorC100 = (int16_t)lroundf(clampedErr * 100.0f);
            float pPct = clampf((err / BAND_C) * 100.0f, -100.0f, 100.0f);
            rec.pTermPct = (int8_t)lroundf(pPct);
            rec.weatherCompPct = (uint8_t)lroundf(outdoorComp * 100.0f);
            rec.learnedBeforePm = (uint16_t)lroundf(learnedBefore * 1000.0f);
            rec.learnedAfterPm = (uint16_t)lroundf(z.learnedBands[band] * 1000.0f);
            rec.totalDutyPct = (uint8_t)lroundf(((float)onMs / (float)CYCLE_MS) * 100.0f);
            rec.flags = (nvsSaved ? ALGO_FLAG_NVS_SAVED : 0) |
                        (weatherValid ? ALGO_FLAG_WEATHER_VALID : 0) |
                        (currentTemp >= target + hysteresis ? ALGO_FLAG_OVERSHOOT_CUT : 0);
            pushCycleLog(rec);
        }

        z.cycleStartMs = now;
        z.onMs = onMs;
        z.target = target;
    }

    // Overshoot cut: stop if temperature exceeds target + hysteresis
    uint32_t elapsed = now - z.cycleStartMs;
    if (currentTemp >= target + hysteresis && elapsed < z.onMs) {
        z.onMs = elapsed;
        z.duty = 0.0f;
    }

    return elapsed < z.onMs;
}

bool ZoneController::evaluateFaultDuty(size_t index, uint32_t now, float outdoorTemp, bool weatherValid,
                                       bool seasonHeating, float faultDutyPct, float faultFrostOutdoor) {
    if (index >= MAX_ZONES) return false;
    ZoneTpiData& z = _zones[index];

    // Global OFF / season OFF rule (FR-51, FR-64):
    // In global OFF, fault duty runs ONLY if outdoor < faultFrostOutdoor or outdoor is Lost
    if (!seasonHeating) {
        if (weatherValid && outdoorTemp >= faultFrostOutdoor) {
            z.duty = 0.0f;
            z.onMs = 0;
            return false;
        }
    }

    uint8_t band = weatherValid ? getOutdoorBand(outdoorTemp) : 3;
    float learned = z.learnedBands[band];
    float duty = (learned > 0.05f) ? learned : (faultDutyPct / 100.0f);
    duty = clampf(duty, 0.0f, 0.30f); // Bounded by NFR-5.3 (max 30% fault duty)

    if (z.cycleStartMs == 0 || now - z.cycleStartMs >= CYCLE_MS) {
        z.cycleStartMs = now;
    }

    uint32_t onMs = (uint32_t)(duty * CYCLE_MS);
    // PB-61: Minimum valve ON time 10 min (600s)
    if (onMs > 0 && onMs < MIN_ON_MS) {
        onMs = MIN_ON_MS;
    }

    z.onMs = onMs;
    z.duty = duty;

    uint32_t elapsed = now - z.cycleStartMs;
    return elapsed < z.onMs;
}

void ZoneController::stopCycle(size_t index, uint32_t now) {
    if (index >= MAX_ZONES) return;
    uint32_t elapsed = now - _zones[index].cycleStartMs;
    if (elapsed < _zones[index].onMs) {
        _zones[index].onMs = elapsed;
    }
    _zones[index].duty = 0.0f;
}

float ZoneController::getDuty(size_t index) const {
    if (index >= MAX_ZONES) return 0.0f;
    return _zones[index].duty;
}

uint32_t ZoneController::getOnMs(size_t index) const {
    if (index >= MAX_ZONES) return 0;
    return _zones[index].onMs;
}

uint32_t ZoneController::getCycleElapsedMs(size_t index, uint32_t now) const {
    if (index >= MAX_ZONES || _zones[index].cycleStartMs == 0) return 0;
    return now - _zones[index].cycleStartMs;
}

float ZoneController::getLearnedDuty(size_t index, uint8_t band) const {
    if (index >= MAX_ZONES || band >= NUM_OUTDOOR_BANDS) return 0.0f;
    return _zones[index].learnedBands[band];
}

void ZoneController::setLearnedDuty(size_t index, uint8_t band, float duty) {
    if (index >= MAX_ZONES || band >= NUM_OUTDOOR_BANDS) return;
    _zones[index].learnedBands[band] = clampf(duty, 0.0f, MAX_INTEGRAL);
}

uint16_t ZoneController::getBandSamples(size_t index, uint8_t band) const {
    if (index >= MAX_ZONES || band >= NUM_OUTDOOR_BANDS) return 0;
    return _zones[index].bandSamples[band];
}

float ZoneController::getSavedIntegral(size_t index) const {
    if (index >= MAX_ZONES) return 0.0f;
    return _zones[index].savedIntegral;
}

void ZoneController::pushCycleLog(const AlgoCycleRecord& rec) {
    uint8_t next = (uint8_t)((_logHead + 1) % PENDING_LOG_CAP);
    if (next == _logTail) {
        // Queue full: drop oldest pending sample to stay bounded and non-blocking
        _logTail = (uint8_t)((_logTail + 1) % PENDING_LOG_CAP);
    }
    _pendingLogs[_logHead] = rec;
    _logHead = next;
}

bool ZoneController::popCycleLog(AlgoCycleRecord& out) {
    if (_logTail == _logHead) return false;
    out = _pendingLogs[_logTail];
    _logTail = (uint8_t)((_logTail + 1) % PENDING_LOG_CAP);
    return true;
}

void ZoneController::flushPendingPersistence() {
    if (!_store) return;
    for (size_t i = 0; i < MAX_ZONES; i++) {
        if (!_zones[i].bandsDirty) continue;
        _zones[i].bandsDirty = false;
        int16_t bandsPm[NUM_OUTDOOR_BANDS];
        uint16_t samples[NUM_OUTDOOR_BANDS];
        for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
            bandsPm[b] = (int16_t)lroundf(_zones[i].learnedBands[b] * 1000.0f);
            samples[b] = _zones[i].bandSamples[b];
        }
        _store->saveBands(i, bandsPm, samples);
    }
}
