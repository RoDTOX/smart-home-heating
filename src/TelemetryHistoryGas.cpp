#include "TelemetryHistoryManager.h"
#include "GasBillingMath.h"
#include <LittleFS.h>
#include <time.h>
#include "NetworkConsole.h"
#include "ParamStore.h"

static_assert(TelemetryHistoryManager::GAS_NO_RUNTIME == SH_GAS_NO_RUNTIME, "GAS_NO_RUNTIME must match GasBillingMath.h");

// ---------------------------------------------------------------------------------------------------------
// FR-35.1: gas meter readings typed by the user (the owner's data: never dropped, the oldest is replaced when full)
// ---------------------------------------------------------------------------------------------------------
static const char* FILE_GAS_LOG = "/gas_log.bin";
static const char* FILE_GAS_LOG_TMP = "/gas_log.tmp";
static const char* FILE_GAS_READINGS_V1 = "/gas_readings.bin";  // 8-byte records of the first version
static const char* FILE_GAS_CALIB_OLD = "/gas_calib.json";
static const uint32_t GAS_READINGS_CAP = 1000;  // full: the oldest entry is replaced
static const size_t GAS_REC = 12;

static uint32_t gasMonthKey(uint32_t epoch) {
    time_t t = (time_t)epoch;
    struct tm tmv;
    localtime_r(&t, &tmv);
    return (uint32_t)(tmv.tm_year * 12 + tmv.tm_mon);
}

void TelemetryHistoryManager::gasReadingsBegin() {
    if (!_fsMounted) return;
    if (paramStore.state(StateKey::GasLogMigrated) == 0) {
        // First start with the reading log: the old calibration ring (test entries included) is dropped and the base
        // of the old firmware is not a reading; the log starts with the readings the owner confirms.
        LittleFS.remove(FILE_GAS_CALIB_OLD);
        paramStore.saveState(StateKey::GasMeterBaseIndex, 0);
        paramStore.saveState(StateKey::GasMeterBaseSec, 0);
        paramStore.saveState(StateKey::GasMeterBaseEpoch, 0);
        paramStore.saveState(StateKey::GasLogMigrated, 1);
        netConsole.println(F("[GAS] Old calibration log dropped; reading log started (FR-35.1)."));
    }
    // The first version of the log had 8-byte records without a runtime: convert once, keep every reading.
    if (LittleFS.exists(FILE_GAS_READINGS_V1) && !LittleFS.exists(FILE_GAS_LOG)) {
        File in = LittleFS.open(FILE_GAS_READINGS_V1, "r");
        File out = LittleFS.open(FILE_GAS_LOG_TMP, "w");
        bool ok = in && out;
        uint32_t rec8[2];
        uint32_t converted = 0;
        uint32_t expected = in ? (uint32_t)(in.size() / 8) : 0;
        while (ok && in.read((uint8_t*)rec8, 8) == 8) {
            converted++;
            uint32_t rec[3] = {rec8[0], rec8[1], GAS_NO_RUNTIME};
            if (out.write((const uint8_t*)rec, GAS_REC) != GAS_REC) ok = false;
        }
        if (in) in.close();
        if (out) out.close();
        if (ok && converted == expected && LittleFS.rename(FILE_GAS_LOG_TMP, FILE_GAS_LOG)) {
            LittleFS.remove(FILE_GAS_READINGS_V1);
            netConsole.println(F("[GAS] Reading log converted to the version with runtime."));
        } else {
            LittleFS.remove(FILE_GAS_LOG_TMP);
        }
    }
}

uint32_t TelemetryHistoryManager::gasReadingsReplaced() const {
    return paramStore.state(StateKey::GasCompacted);
}

uint32_t TelemetryHistoryManager::gasReadingCount() const {
    if (!_fsMounted) return 0;
    File f = LittleFS.open(FILE_GAS_LOG, "r");
    if (!f) return 0;
    uint32_t n = (uint32_t)(f.size() / GAS_REC);
    f.close();
    return n;
}

void TelemetryHistoryManager::gasReadingsForEach(void (*cb)(uint32_t, uint32_t, uint32_t, void*), void* ctx) const {
    if (!_fsMounted) return;
    File f = LittleFS.open(FILE_GAS_LOG, "r");
    if (!f) return;
    uint32_t rec[3];
    while (f.read((uint8_t*)rec, GAS_REC) == GAS_REC) cb(rec[0], rec[1], rec[2], ctx);
    f.close();
}

// One pass old file -> temp file: the new reading goes in at its place by time; with dropOldest the first (oldest)
// entry is left out. The temp file replaces the log only when complete.
static bool gasRewrite(const uint32_t* nr, bool dropOldest, uint32_t count) {
    File in = LittleFS.open(FILE_GAS_LOG, "r");
    if (!in && count > 0) return false;  // never replace a log that could not be read
    File out = LittleFS.open(FILE_GAS_LOG_TMP, "w");
    if (!out) {
        if (in) in.close();
        return false;
    }
    uint32_t readCount = 0;
    bool newDone = false;
    bool first = true;
    bool ok = true;
    uint32_t rec[3];
    while (in && in.read((uint8_t*)rec, GAS_REC) == GAS_REC) {
        readCount++;
        if (first && dropOldest) {
            first = false;
            continue;
        }
        first = false;
        if (!newDone && nr[0] < rec[0]) {
            if (out.write((const uint8_t*)nr, GAS_REC) != GAS_REC) ok = false;
            newDone = true;
        }
        if (out.write((const uint8_t*)rec, GAS_REC) != GAS_REC) ok = false;
    }
    if (!newDone && out.write((const uint8_t*)nr, GAS_REC) != GAS_REC) ok = false;
    if (in) in.close();
    out.close();
    if (readCount != count) ok = false;  // a short read: keep the old log
    if (!ok) {
        LittleFS.remove(FILE_GAS_LOG_TMP);
        return false;
    }
    return LittleFS.rename(FILE_GAS_LOG_TMP, FILE_GAS_LOG);
}

bool TelemetryHistoryManager::gasReadingAdd(uint32_t epoch, uint32_t indexMilli, uint32_t runtimeSec) {
    if (!_fsMounted) return false;
    if (LittleFS.exists(FILE_GAS_READINGS_V1) && !LittleFS.exists(FILE_GAS_LOG)) return false;  // conversion pending: never mix
    uint32_t count = gasReadingCount();
    uint32_t lastEpoch = 0;
    if (count > 0) {
        File f = LittleFS.open(FILE_GAS_LOG, "r");
        if (!f) return false;
        f.seek((count - 1) * GAS_REC);
        uint32_t rec[3] = {0, 0, 0};
        f.read((uint8_t*)rec, GAS_REC);
        f.close();
        lastEpoch = rec[0];
    }
    uint32_t nr[3] = {epoch, indexMilli, runtimeSec};
    bool full = count >= GAS_READINGS_CAP;
    if (epoch >= lastEpoch && !full) {
        File f = LittleFS.open(FILE_GAS_LOG, "a");
        if (!f) return false;
        bool ok = f.write((uint8_t*)nr, GAS_REC) == GAS_REC;
        f.close();
        return ok;
    }
    if (!gasRewrite(nr, full, count)) return false;
    if (full) {
        paramStore.saveState(StateKey::GasCompacted, paramStore.state(StateKey::GasCompacted) + 1);
        netConsole.println(F("[GAS] Reading log full (1000): the oldest reading was replaced."));
    }
    return true;
}

bool TelemetryHistoryManager::gasReadingDelete(uint32_t epoch) {
    if (!_fsMounted) return false;
    uint32_t count = gasReadingCount();
    if (count == 0) return false;
    File in = LittleFS.open(FILE_GAS_LOG, "r");
    if (!in) return false;
    File out = LittleFS.open(FILE_GAS_LOG_TMP, "w");
    if (!out) { in.close(); return false; }

    uint32_t rec[3];
    uint32_t lastEpoch = 0, lastIndex = 0, lastSec = 0;
    bool deleted = false;
    bool writeOk = true;
    while (in.read((uint8_t*)rec, GAS_REC) == GAS_REC) {
        if (!deleted && rec[0] == epoch) {
            deleted = true;
            continue; // drop this record
        }
        if (out.write((const uint8_t*)rec, GAS_REC) != GAS_REC) {
            writeOk = false;
            break;
        }
        lastEpoch = rec[0];
        lastIndex = rec[1];
        lastSec = rec[2];
    }
    in.close();
    out.close();

    if (!deleted || !writeOk) {
        LittleFS.remove(FILE_GAS_LOG_TMP);
        return false;
    }

    if (!LittleFS.rename(FILE_GAS_LOG_TMP, FILE_GAS_LOG)) {
        LittleFS.remove(FILE_GAS_LOG_TMP);
        return false;
    }

    // Re-anchor ParamStore base values to last remaining reading
    paramStore.saveState(StateKey::GasMeterBaseEpoch, lastEpoch);
    paramStore.saveState(StateKey::GasMeterBaseIndex, lastIndex);
    paramStore.saveState(StateKey::GasMeterBaseSec, lastSec != GAS_NO_RUNTIME ? lastSec : currentBoilerRuntimeSec());

    return true;
}

bool TelemetryHistoryManager::gasReadingUpdate(uint32_t epoch, uint32_t newIndexMilli) {
    if (!_fsMounted) return false;
    uint32_t count = gasReadingCount();
    if (count == 0) return false;
    File in = LittleFS.open(FILE_GAS_LOG, "r");
    if (!in) return false;
    File out = LittleFS.open(FILE_GAS_LOG_TMP, "w");
    if (!out) { in.close(); return false; }

    uint32_t rec[3];
    uint32_t lastEpoch = 0, lastIndex = 0, lastSec = 0;
    bool updated = false;
    bool writeOk = true;
    while (in.read((uint8_t*)rec, GAS_REC) == GAS_REC) {
        if (!updated && rec[0] == epoch) {
            rec[1] = newIndexMilli;
            updated = true;
        }
        if (out.write((const uint8_t*)rec, GAS_REC) != GAS_REC) {
            writeOk = false;
            break;
        }
        lastEpoch = rec[0];
        lastIndex = rec[1];
        lastSec = rec[2];
    }
    in.close();
    out.close();

    if (!updated || !writeOk) {
        LittleFS.remove(FILE_GAS_LOG_TMP);
        return false;
    }

    if (!LittleFS.rename(FILE_GAS_LOG_TMP, FILE_GAS_LOG)) {
        LittleFS.remove(FILE_GAS_LOG_TMP);
        return false;
    }

    // Re-anchor ParamStore base values to last remaining reading
    paramStore.saveState(StateKey::GasMeterBaseEpoch, lastEpoch);
    paramStore.saveState(StateKey::GasMeterBaseIndex, lastIndex);
    paramStore.saveState(StateKey::GasMeterBaseSec, lastSec != GAS_NO_RUNTIME ? lastSec : currentBoilerRuntimeSec());

    return true;
}


static uint32_t gasDayKey(uint32_t epoch) {
    time_t t = (time_t)epoch;
    struct tm tmv;
    localtime_r(&t, &tmv);
    return (uint32_t)(tmv.tm_year * 1000 + tmv.tm_yday);
}

struct GasDayCtx {
    uint32_t targetDay;
    uint32_t startIdx;
    uint32_t startEpoch;
    uint32_t startRt;
    uint32_t endIdx;
    uint32_t endEpoch;
    uint32_t endRt;
    bool haveStart;
    bool haveEnd;
};

bool TelemetryHistoryManager::gasDayFromReadings(uint32_t dayEpoch, uint32_t currentTotalSec, float flameRate, float& m3) const {
    uint32_t targetDay = gasDayKey(dayEpoch);

    GasDayCtx c;
    memset(&c, 0, sizeof(c));
    c.targetDay = targetDay;

    gasReadingsForEach([](uint32_t epoch, uint32_t idx, uint32_t rt, void* p) {
        GasDayCtx* x = (GasDayCtx*)p;
        uint32_t d = gasDayKey(epoch);
        if (d == x->targetDay) {
            if (!x->haveStart) {
                x->startIdx = idx;
                x->startEpoch = epoch;
                x->startRt = rt;
                x->haveStart = true;
            } else {
                x->endIdx = idx;
                x->endEpoch = epoch;
                x->endRt = rt;
                x->haveEnd = true;
            }
        }
    }, &c);

    time_t nowT = time(nullptr);
    bool isToday = (nowT >= 1700000000 && gasDayKey((uint32_t)nowT) == targetDay);
    return shComputeGasDayM3(c.haveStart, c.haveEnd, c.startIdx, c.endIdx, c.endRt, currentTotalSec, isToday, flameRate, m3);
}

struct GasMonthCtx {
    uint32_t thisKey, prevKey;
    bool haveThis, havePrev;
    uint32_t thisIdx, prevIdx;
};

bool TelemetryHistoryManager::gasMonthFromReadings(uint32_t epoch, float& m3) const {
    GasMonthCtx c = {gasMonthKey(epoch), 0, false, false, 0, 0};
    c.prevKey = c.thisKey - 1;  // months are consecutive keys
    gasReadingsForEach([](uint32_t e, uint32_t idx, uint32_t, void* p) {
        GasMonthCtx* x = (GasMonthCtx*)p;
        uint32_t k = gasMonthKey(e);
        if (k == x->thisKey) { x->haveThis = true; x->thisIdx = idx; }
        else if (k == x->prevKey) { x->havePrev = true; x->prevIdx = idx; }
    }, &c);
    if (!c.haveThis || !c.havePrev || c.thisIdx < c.prevIdx) return false;
    m3 = (float)(c.thisIdx - c.prevIdx) / 1000.0f;
    return true;
}

static bool isNightCalibrationEpochInterval(uint32_t t1, uint32_t t2) {
    if (t2 <= t1) return false;
    time_t time1 = (time_t)t1, time2 = (time_t)t2;
    struct tm tm1, tm2;
    localtime_r(&time1, &tm1);
    localtime_r(&time2, &tm2);
    return shIsNightCalibrationInterval(tm1.tm_hour, tm2.tm_hour, t2 - t1);
}

struct GasFlowCtx {
    const TelemetryHistoryManager* self;
    GasFlowEstimator est;
    bool havePrev;
    uint32_t prevEpoch, prevIdx, prevRt;
};

bool TelemetryHistoryManager::gasFlowMeasured(float& m3PerHour) const {
    GasFlowCtx c;
    c.self = this;
    c.est.reset();
    c.havePrev = false;
    c.prevEpoch = 0;
    c.prevIdx = 0;
    c.prevRt = 0;
    gasReadingsForEach([](uint32_t epoch, uint32_t idx, uint32_t rt, void* p) {
        GasFlowCtx* x = (GasFlowCtx*)p;
        if (x->havePrev && idx > x->prevIdx) {
            uint32_t wallSec = (epoch > x->prevEpoch) ? (epoch - x->prevEpoch) : 0;
            uint32_t sec = 0;
            bool ok = false, five = false;
            if (rt != GAS_NO_RUNTIME && x->prevRt != GAS_NO_RUNTIME) {
                ok = rt >= x->prevRt;
                sec = ok ? rt - x->prevRt : 0;
            } else {
                ok = x->self->boilerOnSeconds(x->prevEpoch, epoch, sec, five);
            }
            if (ok) {
                uint32_t dm3 = idx - x->prevIdx;
                bool isNight = isNightCalibrationEpochInterval(x->prevEpoch, epoch);
                x->est.addInterval(dm3, sec, wallSec, five, isNight);
            }
        }
        x->havePrev = true;
        x->prevEpoch = epoch;
        x->prevIdx = idx;
        x->prevRt = rt;
    }, &c);

    return c.est.computeFlow(m3PerHour);
}

struct DhwCtx {
    const TelemetryHistoryManager* self;
    GasDhwEstimator est;
    bool havePrev;
    uint32_t prevEpoch, prevIdx, prevRt;
    uint32_t todayKey, midnightToday;
};

bool TelemetryHistoryManager::gasDhwFromReadings(float flameRate, uint32_t lastEpoch, float& dhwToday, float& dhwTotal, float& estDhwSinceLast) const {
    estDhwSinceLast = 0.0f;
    if (flameRate <= 0.05f) return false;
    DhwCtx c;
    c.self = this;
    c.est.reset(flameRate);
    c.havePrev = false;
    c.prevEpoch = 0;
    c.prevIdx = 0;
    c.prevRt = 0;
    c.todayKey = 0;
    c.midnightToday = 0;

    time_t nowT = time(nullptr);
    if (nowT >= 1700000000) {
        c.todayKey = gasDayKey((uint32_t)nowT);
        struct tm tmv;
        localtime_r(&nowT, &tmv);
        c.midnightToday = (uint32_t)nowT - (uint32_t)(tmv.tm_hour * 3600 + tmv.tm_min * 60 + tmv.tm_sec);
    }

    gasReadingsForEach([](uint32_t epoch, uint32_t idx, uint32_t rt, void* p) {
        DhwCtx* x = (DhwCtx*)p;
        if (x->havePrev && idx > x->prevIdx) {
            uint32_t sec = 0;
            bool ok = false, five = false;
            if (rt != GAS_NO_RUNTIME && x->prevRt != GAS_NO_RUNTIME) {
                ok = rt >= x->prevRt;
                sec = ok ? rt - x->prevRt : 0;
            } else {
                ok = x->self->boilerOnSeconds(x->prevEpoch, epoch, sec, five);
            }
            if (ok) {
                uint32_t wallSec = (epoch > x->prevEpoch) ? (epoch - x->prevEpoch) : 0;
                uint32_t dm3 = idx - x->prevIdx;
                bool endsToday = (x->todayKey != 0 && x->prevEpoch > 0 && gasDayKey(epoch) == x->todayKey);
                bool startsToday = endsToday && (gasDayKey(x->prevEpoch) == x->todayKey);
                uint32_t secAfterMidnight = (epoch > x->midnightToday) ? (epoch - x->midnightToday) : 0;
                x->est.addInterval(dm3, sec, wallSec, endsToday, startsToday, secAfterMidnight);
            }
        }
        x->havePrev = true;
        x->prevEpoch = epoch;
        x->prevIdx = idx;
        x->prevRt = rt;
    }, &c);

    c.est.finalize(c.todayKey != 0, (uint32_t)nowT, lastEpoch, c.midnightToday, dhwToday, dhwTotal, estDhwSinceLast);
    return true;
}

void TelemetryHistoryManager::clearGasReadings() {
    if (!_fsMounted) return;
    LittleFS.remove(FILE_GAS_LOG);
    LittleFS.remove(FILE_GAS_LOG_TMP);
    LittleFS.remove(FILE_GAS_READINGS_V1);
    LittleFS.remove(FILE_GAS_CALIB_OLD);
}
