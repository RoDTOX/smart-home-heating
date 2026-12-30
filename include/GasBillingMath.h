#ifndef GAS_BILLING_MATH_H
#define GAS_BILLING_MATH_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Pure gas billing, burner flow calibration, and DHW estimation math (FR-35.1).
// Zero Arduino / millis() / timezone dependencies so it compiles and tests natively.

static constexpr uint32_t SH_GAS_NO_RUNTIME = 0xFFFFFFFFUL;

inline bool shIsNightCalibrationInterval(int startHour, int endHour, uint32_t durSec) {
    // Night interval: between 4h and 16h duration
    if (durSec < 4UL * 3600UL || durSec > 16UL * 3600UL) return false;
    // Evening start (18:00 .. 02:00) and Morning end (05:00 .. 11:00)
    bool startEvening = (startHour >= 18 || startHour <= 2);
    bool endMorning = (endHour >= 5 && endHour <= 11);
    return startEvening && endMorning;
}

inline bool shComputeGasDayM3(bool haveStart,
                               bool haveEnd,
                               uint32_t startIdx,
                               uint32_t endIdx,
                               uint32_t endRt,
                               uint32_t currentTotalSec,
                               bool isToday,
                               float flameRate,
                               float& m3) {
    if (!haveStart || !haveEnd || endIdx < startIdx) return false;
    float deltaM3 = (float)(endIdx - startIdx) / 1000.0f;
    if (isToday && endRt != SH_GAS_NO_RUNTIME && currentTotalSec >= endRt) {
        uint32_t extraSec = currentTotalSec - endRt;
        deltaM3 += ((float)extraSec / 3600.0f) * flameRate;
    }
    m3 = deltaM3;
    return true;
}

struct GasFlowEstimator {
    uint32_t dIdxNight[8];
    uint32_t dSecNight[8];
    uint8_t nNight;
    uint32_t dIdxShort[8];
    uint32_t dSecShort[8];
    uint8_t nShort;
    uint32_t dIdxAll[8];
    uint32_t dSecAll[8];
    uint8_t nAll;

    void reset() {
        memset(this, 0, sizeof(*this));
    }

    static void pushSample(uint32_t* dIdx, uint32_t* dSec, uint8_t& n, uint32_t dm3, uint32_t sec) {
        if (n == 8) {
            memmove(dIdx, dIdx + 1, 7 * sizeof(uint32_t));
            memmove(dSec, dSec + 1, 7 * sizeof(uint32_t));
            n = 7;
        }
        dIdx[n] = dm3;
        dSec[n] = sec;
        n++;
    }

    void addInterval(uint32_t dm3, uint32_t runSec, uint32_t wallSec, bool fiveDay, bool isNight) {
        if (dm3 == 0 || wallSec < 1800UL || runSec < (fiveDay ? 14400UL : 3600UL)) return;
        float rate = ((float)dm3 / 1000.0f) / ((float)runSec / 3600.0f);
        // Reject corrupted jumps or pure DHW spikes before calibrating heating burn rate
        if (rate >= 0.10f && rate <= 1.50f) {
            if (isNight) {
                pushSample(dIdxNight, dSecNight, nNight, dm3, runSec);
            }
            if (wallSec <= 48UL * 3600UL) {
                pushSample(dIdxShort, dSecShort, nShort, dm3, runSec);
            }
            pushSample(dIdxAll, dSecAll, nAll, dm3, runSec);
        }
    }

    bool computeFlow(float& m3PerHour) const {
        // Priority: clean night windows -> recent <=48h intervals (avoids multi-week DHW bias) -> all clean intervals
        uint8_t useCount = nNight > 0 ? nNight : (nShort > 0 ? nShort : nAll);
        const uint32_t* useIdx = nNight > 0 ? dIdxNight : (nShort > 0 ? dIdxShort : dIdxAll);
        const uint32_t* useSec = nNight > 0 ? dSecNight : (nShort > 0 ? dSecShort : dSecAll);
        if (useCount == 0) return false;
        double wSumM3 = 0.0;
        double wSumH = 0.0;
        for (uint8_t i = 0; i < useCount; i++) {
            double w = (double)(i + 1);
            wSumM3 += w * (useIdx[i] / 1000.0);
            wSumH += w * (useSec[i] / 3600.0);
        }
        if (wSumH <= 0.0) return false;
        float flow = (float)(wSumM3 / wSumH);
        // Range defined by FR-35.1 for burner flow rate: 0.10 .. 4.00 m3/h
        if (flow < 0.10f || flow > 4.00f) return false;
        m3PerHour = flow;
        return true;
    }
};

struct GasDhwEstimator {
    float flameRate;
    uint32_t spanSec;
    float dhwToday;
    float dhwTotal;

    void reset(float rate) {
        flameRate = rate;
        spanSec = 0;
        dhwToday = 0.0f;
        dhwTotal = 0.0f;
    }

    void addInterval(uint32_t dm3,
                     uint32_t runSec,
                     uint32_t wallSec,
                     bool endsToday,
                     bool startsToday,
                     uint32_t secAfterMidnight) {
        spanSec += wallSec;
        float deltaM3 = (float)dm3 / 1000.0f;
        float heatingM3 = ((float)runSec / 3600.0f) * flameRate;
        if (deltaM3 > heatingM3) {
            float dhw = deltaM3 - heatingM3;
            dhwTotal += dhw;
            if (endsToday) {
                uint32_t inToday = (startsToday || wallSec == 0) ? wallSec : secAfterMidnight;
                if (inToday > wallSec) inToday = wallSec;
                dhwToday += (wallSec > 0) ? dhw * ((float)inToday / (float)wallSec) : dhw;
            }
        }
    }

    void finalize(bool haveToday,
                  uint32_t nowEpoch,
                  uint32_t lastEpoch,
                  uint32_t midnightToday,
                  float& outToday,
                  float& outTotal,
                  float& outEstSinceLast) const {
        outToday = dhwToday;
        outTotal = dhwTotal;
        outEstSinceLast = 0.0f;
        if (lastEpoch != 0 && haveToday && nowEpoch > lastEpoch && spanSec >= 86400UL) {
            float rate = dhwTotal / ((float)spanSec / 86400.0f);
            if (rate > 3.0f) rate = 3.0f;
            if (rate > 0.0f) {
                outEstSinceLast = ((float)(nowEpoch - lastEpoch) / 86400.0f) * rate;
                uint32_t unmStart = (lastEpoch > midnightToday) ? lastEpoch : midnightToday;
                if (nowEpoch > unmStart) {
                    outToday += ((float)(nowEpoch - unmStart) / 86400.0f) * rate;
                }
            }
        }
    }
};

#endif // GAS_BILLING_MATH_H
