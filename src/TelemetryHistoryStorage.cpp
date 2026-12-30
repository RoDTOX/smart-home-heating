#include "TelemetryHistoryManager.h"
#include "TelemetryHistoryInternal.h"
#include <LittleFS.h>
#include "NetworkConsole.h"
#include "ZoneController.h"
#include "HeatUpModel.h"

void TelemetryHistoryManager::initFlashFiles() {
    if (!_fsMounted) return;

    // Check or initialize 24h file (fixed size 2880 bytes)
    const size_t sz24h = TELEMETRY_24H_POINTS * sizeof(TelemetryPoint);
    if (!LittleFS.exists(FILE_24H) || LittleFS.open(FILE_24H, "r").size() < sz24h) {
        File f = LittleFS.open(FILE_24H, "w");
        if (f) {
            TelemetryPoint blank;
            memset(&blank, 0, sizeof(blank));
            for (size_t i = 0; i < TELEMETRY_24H_POINTS; i++) {
                f.write((const uint8_t*)&blank, sizeof(blank));
            }
            f.close();
            netConsole.println(F("[HISTORY] Formatted 24h telemetry flash ring file (2880 B)."));
        }
    }

    // Check or initialize 5d file (fixed size 2400 bytes)
    const size_t sz5d = TELEMETRY_5D_POINTS * sizeof(TelemetryPoint);
    if (!LittleFS.exists(FILE_5D) || LittleFS.open(FILE_5D, "r").size() < sz5d) {
        File f = LittleFS.open(FILE_5D, "w");
        if (f) {
            TelemetryPoint blank;
            memset(&blank, 0, sizeof(blank));
            for (size_t i = 0; i < TELEMETRY_5D_POINTS; i++) {
                f.write((const uint8_t*)&blank, sizeof(blank));
            }
            f.close();
            netConsole.println(F("[HISTORY] Formatted 5d telemetry flash ring file (2400 B)."));
        }
    }

    initAlgoLogFiles();
}

static void formatCircularLogFile(const char* path, uint32_t magic, uint16_t cap, size_t recSize) {
    const size_t expectedSize = sizeof(CircularLogHeader) + (size_t)cap * recSize;
    bool valid = false;
    if (LittleFS.exists(path)) {
        File rf = LittleFS.open(path, "r");
        if (rf) {
            if (rf.size() == expectedSize) {
                CircularLogHeader hdr;
                if (rf.read((uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr) &&
                    hdr.magic == magic && hdr.head < cap && hdr.count <= cap) {
                    valid = true;
                }
            }
            rf.close();
        }
    }
    if (valid) return;

    File wf = LittleFS.open(path, "w");
    if (!wf) return;
    CircularLogHeader hdr = { magic, 0, 0 };
    wf.write((const uint8_t*)&hdr, sizeof(hdr));
    uint8_t zeros[64];
    memset(zeros, 0, sizeof(zeros));
    size_t rem = (size_t)cap * recSize;
    while (rem > 0) {
        size_t chunk = rem < sizeof(zeros) ? rem : sizeof(zeros);
        wf.write(zeros, chunk);
        rem -= chunk;
    }
    wf.close();
    netConsole.printf("[HISTORY] Formatted %s (%u B, cap %u).\r\n", path, (unsigned)expectedSize, (unsigned)cap);
}

void TelemetryHistoryManager::initAlgoLogFiles() {
    if (!_fsMounted) return;
    formatCircularLogFile(FILE_ALGO_LOG, ALGO_LOG_MAGIC, ALGO_LOG_CAP, sizeof(AlgoCycleRecord));
    formatCircularLogFile(FILE_HEATUP_LOG, HEATUP_LOG_MAGIC, HEATUP_LOG_CAP, sizeof(HeatUpSampleRecord));
}

bool TelemetryHistoryManager::appendAlgoCycle(const AlgoCycleRecord& rec) {
    if (!_fsMounted) return false;
    File f = LittleFS.open(FILE_ALGO_LOG, "r+");
    if (!f) return false;
    CircularLogHeader hdr;
    if (f.read((uint8_t*)&hdr, sizeof(hdr)) != sizeof(hdr) ||
        hdr.magic != ALGO_LOG_MAGIC || hdr.head >= ALGO_LOG_CAP || hdr.count > ALGO_LOG_CAP) {
        f.close();
        initAlgoLogFiles();
        f = LittleFS.open(FILE_ALGO_LOG, "r+");
        if (!f || f.read((uint8_t*)&hdr, sizeof(hdr)) != sizeof(hdr)) {
            if (f) f.close();
            return false;
        }
    }
    size_t offset = sizeof(CircularLogHeader) + (size_t)hdr.head * sizeof(AlgoCycleRecord);
    bool ok = f.seek(offset) && (f.write((const uint8_t*)&rec, sizeof(rec)) == sizeof(rec));
    if (ok) {
        hdr.head = (uint16_t)((hdr.head + 1) % ALGO_LOG_CAP);
        if (hdr.count < ALGO_LOG_CAP) hdr.count++;
        ok = f.seek(0) && (f.write((const uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr));
    }
    f.close();
    return ok;
}

bool TelemetryHistoryManager::appendHeatUpSample(const HeatUpSampleRecord& rec) {
    if (!_fsMounted) return false;
    File f = LittleFS.open(FILE_HEATUP_LOG, "r+");
    if (!f) return false;
    CircularLogHeader hdr;
    if (f.read((uint8_t*)&hdr, sizeof(hdr)) != sizeof(hdr) ||
        hdr.magic != HEATUP_LOG_MAGIC || hdr.head >= HEATUP_LOG_CAP || hdr.count > HEATUP_LOG_CAP) {
        f.close();
        initAlgoLogFiles();
        f = LittleFS.open(FILE_HEATUP_LOG, "r+");
        if (!f || f.read((uint8_t*)&hdr, sizeof(hdr)) != sizeof(hdr)) {
            if (f) f.close();
            return false;
        }
    }
    size_t offset = sizeof(CircularLogHeader) + (size_t)hdr.head * sizeof(HeatUpSampleRecord);
    bool ok = f.seek(offset) && (f.write((const uint8_t*)&rec, sizeof(rec)) == sizeof(rec));
    if (ok) {
        hdr.head = (uint16_t)((hdr.head + 1) % HEATUP_LOG_CAP);
        if (hdr.count < HEATUP_LOG_CAP) hdr.count++;
        ok = f.seek(0) && (f.write((const uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr));
    }
    f.close();
    return ok;
}


void TelemetryHistoryManager::clearAlgoHistory() {
    if (!_fsMounted) return;
    LittleFS.remove(FILE_ALGO_LOG);
    LittleFS.remove(FILE_HEATUP_LOG);
    initAlgoLogFiles();
    netConsole.println(F("[HISTORY] Cleared algorithm calibration logs in flash."));
}

bool TelemetryHistoryManager::readPoint24h(uint16_t slot, TelemetryPoint& pt) const {
    if (slot >= TELEMETRY_24H_POINTS) return false;
    if (slot == _currentSlot24h && (_livePoint24h.flags & 0x80)) {
        pt = _livePoint24h;
        return true;
    }
    if (!_fsMounted) return false;
    File f = LittleFS.open(FILE_24H, "r");
    if (!f) return false;
    if (!f.seek(slot * sizeof(TelemetryPoint))) { f.close(); return false; }
    size_t rd = f.read((uint8_t*)&pt, sizeof(TelemetryPoint));
    f.close();
    return (rd == sizeof(TelemetryPoint));
}

bool TelemetryHistoryManager::writePoint24h(uint16_t slot, const TelemetryPoint& pt) {
    if (slot >= TELEMETRY_24H_POINTS || !_fsMounted) return false;
    File f = LittleFS.open(FILE_24H, "r+");
    if (!f) return false;
    if (!f.seek(slot * sizeof(TelemetryPoint))) { f.close(); return false; }
    size_t wr = f.write((const uint8_t*)&pt, sizeof(TelemetryPoint));
    f.close();
    return (wr == sizeof(TelemetryPoint));
}

bool TelemetryHistoryManager::readPoint5d(uint8_t slot, TelemetryPoint& pt) const {
    if (slot >= TELEMETRY_5D_POINTS) return false;
    if (slot == _currentSlot5d && (_livePoint5d.flags & 0x80)) {
        pt = _livePoint5d;
        return true;
    }
    if (!_fsMounted) return false;
    File f = LittleFS.open(FILE_5D, "r");
    if (!f) return false;
    if (!f.seek(slot * sizeof(TelemetryPoint))) { f.close(); return false; }
    size_t rd = f.read((uint8_t*)&pt, sizeof(TelemetryPoint));
    f.close();
    return (rd == sizeof(TelemetryPoint));
}

bool TelemetryHistoryManager::writePoint5d(uint8_t slot, const TelemetryPoint& pt) {
    if (slot >= TELEMETRY_5D_POINTS || !_fsMounted) return false;
    File f = LittleFS.open(FILE_5D, "r+");
    if (!f) return false;
    if (!f.seek(slot * sizeof(TelemetryPoint))) { f.close(); return false; }
    size_t wr = f.write((const uint8_t*)&pt, sizeof(TelemetryPoint));
    f.close();
    return (wr == sizeof(TelemetryPoint));
}

bool TelemetryHistoryManager::mountFs() {
    if (_fsMounted) return true;
    if (!LittleFS.begin(true)) {
        netConsole.println(F("[HISTORY][WARN] LittleFS mount failed!"));
        _fsMounted = false;
        return false;
    }
    _fsMounted = true;
    netConsole.println(F("[HISTORY] LittleFS mounted successfully."));
    return true;
}

bool TelemetryHistoryManager::saveAtomicBackup(const char* path, const char* tmpPath, const void* data, size_t len) {
    if (!_fsMounted || !path || !tmpPath || !data || len == 0) return false;

    // Write-on-change check to minimize flash wear (NFR-2.9)
    if (LittleFS.exists(path)) {
        File rf = LittleFS.open(path, "r");
        if (rf) {
            if (rf.size() == len) {
                uint8_t* existing = (uint8_t*)malloc(len);
                if (existing) {
                    size_t got = rf.read(existing, len);
                    rf.close();
                    bool same = (got == len && memcmp(existing, data, len) == 0);
                    free(existing);
                    if (same) return true;
                } else {
                    rf.close();
                }
            } else {
                rf.close();
            }
        }
    }

    LittleFS.remove(tmpPath);
    File wf = LittleFS.open(tmpPath, "w");
    if (!wf) return false;
    size_t written = wf.write((const uint8_t*)data, len);
    wf.close();
    if (written != len) {
        LittleFS.remove(tmpPath);
        return false;
    }
    LittleFS.remove(path);
    if (!LittleFS.rename(tmpPath, path)) {
        LittleFS.remove(tmpPath);
        return false;
    }
    return true;
}

size_t TelemetryHistoryManager::loadAtomicBackup(const char* path, void* buf, size_t maxLen) const {
    if (!_fsMounted || !path || !buf || maxLen == 0 || !LittleFS.exists(path)) return 0;
    File rf = LittleFS.open(path, "r");
    if (!rf) return 0;
    size_t sz = rf.size();
    if (sz == 0 || sz > maxLen) {
        rf.close();
        return 0;
    }
    size_t got = rf.read((uint8_t*)buf, sz);
    rf.close();
    return (got == sz) ? got : 0;
}

bool TelemetryHistoryManager::saveScheduleBackup(const void* data, size_t len) {
    return saveAtomicBackup("/schedule.bin", "/schedule.bin.tmp", data, len);
}

size_t TelemetryHistoryManager::loadScheduleBackup(void* buf, size_t maxLen) const {
    return loadAtomicBackup("/schedule.bin", buf, maxLen);
}

bool TelemetryHistoryManager::saveAdminBackup(const void* data, size_t len) {
    return saveAtomicBackup("/admin_cfg.bin", "/admin_cfg.bin.tmp", data, len);
}

size_t TelemetryHistoryManager::loadAdminBackup(void* buf, size_t maxLen) const {
    return loadAtomicBackup("/admin_cfg.bin", buf, maxLen);
}

bool TelemetryHistoryManager::saveZoneRuntimeBackup(const void* data, size_t len) {
    return saveAtomicBackup("/zone_runtime.bin", "/zone_runtime.tmp", data, len);
}

size_t TelemetryHistoryManager::loadZoneRuntimeBackup(void* buf, size_t maxLen) const {
    return loadAtomicBackup("/zone_runtime.bin", buf, maxLen);
}


uint32_t TelemetryHistoryManager::getZoneRuntimeTodayFromHistory(size_t zoneIndex) const {
    if (zoneIndex >= 3) return 0;
    uint8_t bit = 1 << (zoneIndex + 2);
    uint32_t count = 0;
    File f = _fsMounted ? LittleFS.open(FILE_24H, "r") : File();
    for (uint16_t s = 0; s <= _currentSlot24h && s < TELEMETRY_24H_POINTS; s++) {
        TelemetryPoint pt;
        bool ok = false;
        if (s == _currentSlot24h) {
            pt = _livePoint24h;
            ok = true;
        } else if (f) {
            if (f.read((uint8_t*)&pt, sizeof(TelemetryPoint)) == sizeof(TelemetryPoint)) {
                ok = true;
            }
        }
        if (ok && (pt.flags & 0x80) && (pt.flags & bit)) {
            count++;
        }
    }
    if (f) f.close();
    return count * 300UL;
}

uint32_t TelemetryHistoryManager::getZoneRuntimeYesterdayFromHistory(size_t zoneIndex) const {
    if (zoneIndex >= 3) return 0;
    uint8_t bit = 1 << (zoneIndex + 2);
    uint32_t count = 0;
    File f = _fsMounted ? LittleFS.open(FILE_24H, "r") : File();
    if (f && (_currentSlot24h + 1 < TELEMETRY_24H_POINTS)) {
        f.seek((_currentSlot24h + 1) * sizeof(TelemetryPoint));
        TelemetryPoint pt;
        for (uint16_t s = _currentSlot24h + 1; s < TELEMETRY_24H_POINTS; s++) {
            if (f.read((uint8_t*)&pt, sizeof(TelemetryPoint)) == sizeof(TelemetryPoint)) {
                if ((pt.flags & 0x80) && (pt.flags & bit)) {
                    count++;
                }
            }
        }
    }
    if (f) f.close();
    return count * 300UL;
}

