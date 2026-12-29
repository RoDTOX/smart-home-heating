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
        _zones[i].inDeficit = false;
        _zones[i].iTerm = 0.0f;
        _zones[i].savedIntegral = 0.0f;
        _zones[i].bandsDirty = false;
        for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
            _zones[i].learnedBandsPm[b] = 0;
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
                _zones[i].learnedBandsPm[b] = (uint16_t)lroundf(v * 1000.0f);
                _zones[i].bandSamples[b] = samples[b];
            }
            _zones[i].savedIntegral = (float)_zones[i].learnedBandsPm[3] / 1000.0f;
        } else {
            // Fallback to legacy single scalar learned duty from store
            int16_t saved = _store ? _store->learned(i) : 0;
            if (saved > 0 && saved <= 600) {
                float base = (float)saved / 1000.0f;
                _zones[i].savedIntegral = base;
                for (size_t b = 0; b < NUM_OUTDOOR_BANDS; b++) {
                    _zones[i].learnedBandsPm[b] = (uint16_t)saved;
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
                                 float outdoorTemp, bool weatherValid, float hysteresis,
                                 float maxDutyCap) {
    if (index >= MAX_ZONES) return false;
    ZoneTpiData& z = _zones[index];

    float cap = clampf(maxDutyCap, 0.0f, 1.0f);
    uint32_t capOnMs = (uint32_t)(cap * CYCLE_MS);
    float err = target - currentTemp;
    bool cycleDone = z.cycleStartMs != 0 && now - z.cycleStartMs >= CYCLE_MS;

    // Deficit rule with hysteresis (FR-47): enter 100% continuous heating at err >= 0.40 C,
    // hold until err <= 0.15 C so cold walls/screed recharge after airing before pulsed TPI.
    // When maxDutyCap < 1.0 (e.g. DTC-202 20% fail-safe or SolarThrottle), run a real capped 60-min cycle instead.
    if (err >= DEFICIT_ENTER_C || (z.inDeficit && err > DEFICIT_EXIT_C)) {
        if (cap >= 0.999f) {
            z.inDeficit = true;
            z.duty = 1.0f;
            z.onMs = CYCLE_MS;
            z.cycleStartMs = now;
            z.target = target;
            z.lastCycleTemp = currentTemp;
            z.hasLastCycleTemp = true;
            z.lastDTerm = 0.0f;
            return true;
        }
        bool leavingUncappedDeficit = z.inDeficit;
        z.inDeficit = false;
        if (z.cycleStartMs == 0 || cycleDone) {
            z.cycleStartMs = now;
            z.target = target;
            z.lastCycleTemp = currentTemp;
            z.hasLastCycleTemp = true;
            z.lastDTerm = 0.0f;
        } else if (leavingUncappedDeficit) {
            z.target = target;
        }
        z.duty = cap;
        z.onMs = capOnMs;
        if (currentTemp >= target + hysteresis) {
            z.onMs = now - z.cycleStartMs;
            z.duty = 0.0f;
            return false;
        }
        return (now - z.cycleStartMs) < z.onMs;
    }

    bool leavingDeficit = z.inDeficit;
    z.inDeficit = false;

    uint8_t band = weatherValid ? getOutdoorBand(outdoorTemp) : 3;

    // Start a new cycle every 60 min, when leaving deficit, or when target moves > 0.4 C
    if (z.cycleStartMs == 0 || cycleDone || leavingDeficit || fabsf(target - z.target) > 0.4f) {
        float dTerm = 0.0f;
        if (cycleDone && z.hasLastCycleTemp) {
            float rateCPerHr = currentTemp - z.lastCycleTemp;
            dTerm = clampf(-rateCPerHr * KD, -MAX_D_TERM, MAX_D_TERM);
            // Gate negative D braking so warming recovery is never suppressed while err >= 0.15 C
            if (dTerm < 0.0f && err >= D_BRAKE_MAX_ERR_C) {
                dTerm = 0.0f;
            }
        }
        z.lastDTerm = dTerm;
        z.lastCycleTemp = currentTemp;
        z.hasLastCycleTemp = true;

        // Bounded anti-windup I-term (0..25%) updated on completed cycles outside deficit recovery
        if (cycleDone && !leavingDeficit) {
            if (currentTemp >= target + hysteresis) {
                z.iTerm = clampf(z.iTerm - 0.05f, 0.0f, MAX_I_TERM);
            } else if (err > I_DEADBAND_C && z.duty < 1.0f) {
                z.iTerm = clampf(z.iTerm + err * I_GAIN, 0.0f, MAX_I_TERM);
            } else if (err < -I_DEADBAND_C) {
                z.iTerm = clampf(z.iTerm + err * (I_GAIN * 2.0f), 0.0f, MAX_I_TERM);
            }
        }

        float fade = clampf(1.0f + err / METEO_FADE_C, 0.0f, 1.0f);
        float outdoorComp = 0.0f;
        if (weatherValid && outdoorTemp < 15.0f) {
            float rawMeteo = clampf((15.0f - outdoorTemp) * 0.015f, 0.0f, 0.30f);
            outdoorComp = rawMeteo * fade;
        }
        float effectiveITerm = z.iTerm * fade;

        z.duty = clampf(err / BAND_C + effectiveITerm + dTerm + outdoorComp, 0.0f, cap);
        uint32_t onMs = (uint32_t)(z.duty * CYCLE_MS);
        if (onMs < MIN_ON_MS) onMs = 0;
        else if (cap >= 0.999f && CYCLE_MS - onMs < MIN_ON_MS) onMs = CYCLE_MS;
        if (onMs > capOnMs) onMs = capOnMs;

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
            rec.dTermPm = (int16_t)lroundf(dTerm * 1000.0f);
            rec.iTermPm = (uint16_t)lroundf(effectiveITerm * 1000.0f);
            rec.totalDutyPct = (uint8_t)lroundf(((float)onMs / (float)CYCLE_MS) * 100.0f);
            rec.flags = (weatherValid ? ALGO_FLAG_WEATHER_VALID : 0) |
                        (currentTemp >= target + hysteresis ? ALGO_FLAG_OVERSHOOT_CUT : 0);
            pushCycleLog(rec);
        }

        z.cycleStartMs = now;
        z.onMs = onMs;
        z.target = target;
    }

    // Apply dynamic cap mid-cycle (e.g. DTC-202 fail-safe or SolarThrottle engaged mid-hour)
    if (z.duty > cap) z.duty = cap;
    if (z.onMs > capOnMs) z.onMs = capOnMs;

    // Overshoot cut: stop if temperature exceeds target + hysteresis
    uint32_t elapsed = now - z.cycleStartMs;
    if (currentTemp >= target + hysteresis && elapsed < z.onMs) {
        z.onMs = elapsed;
        z.duty = 0.0f;
        z.inDeficit = false;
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
    float learned = (float)z.learnedBandsPm[band] / 1000.0f;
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
    (void)now;
    _zones[index].cycleStartMs = 0;
    _zones[index].onMs = 0;
    _zones[index].duty = 0.0f;
    _zones[index].hasLastCycleTemp = false;
    _zones[index].inDeficit = false;
    _zones[index].lastDTerm = 0.0f;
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

float ZoneController::getITerm(size_t index) const {
    if (index >= MAX_ZONES) return 0.0f;
    return _zones[index].iTerm;
}

bool ZoneController::isInDeficit(size_t index) const {
    if (index >= MAX_ZONES) return false;
    return _zones[index].inDeficit;
}

float ZoneController::getLearnedDuty(size_t index, uint8_t band) const {
    if (index >= MAX_ZONES || band >= NUM_OUTDOOR_BANDS) return 0.0f;
    return (float)_zones[index].learnedBandsPm[band] / 1000.0f;
}

void ZoneController::setLearnedDuty(size_t index, uint8_t band, float duty) {
    if (index >= MAX_ZONES || band >= NUM_OUTDOOR_BANDS) return;
    _zones[index].learnedBandsPm[band] = (uint16_t)lroundf(clampf(duty, 0.0f, MAX_INTEGRAL) * 1000.0f);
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
            bandsPm[b] = (int16_t)_zones[i].learnedBandsPm[b];
            samples[b] = _zones[i].bandSamples[b];
        }
        _store->saveBands(i, bandsPm, samples);
    }
}
