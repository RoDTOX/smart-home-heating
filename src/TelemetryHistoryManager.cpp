#include "TelemetryHistoryManager.h"
#include <LittleFS.h>
#include <time.h>
#include <WebServer.h>
#include <stdarg.h>
#include "ThermalZoneManager.h"
#include "BoilerRadioTrigger.h"
#include "TimeAndWeatherService.h"
#include "NetworkConsole.h"
#include "ParamStore.h"
#include "ZoneController.h"
#include "HeatUpModel.h"
#include "BleSensorScanner.h"

static const char* FILE_24H = "/telemetry_24h.bin";
static const char* FILE_5D  = "/telemetry_5d.bin";
static const char* FILE_BOOT = "/boot_events.bin";
static const char* FILE_LAST_ALIVE = "/last_alive.bin";
static const char* FILE_ALGO_LOG   = "/algo_log.bin";
static const char* FILE_HEATUP_LOG = "/heatup_log.bin";

static const uint32_t ALGO_LOG_MAGIC   = 0x5348414D; // 'SHAM' (P+D+Meteo_trend)
static const uint32_t HEATUP_LOG_MAGIC = 0x53484855; // 'SHHU'
static const uint16_t ALGO_LOG_CAP     = 512; // 512 * 18 B + 8 B = 9224 B
static const uint16_t HEATUP_LOG_CAP   = 96;  // 96 * 16 B + 8 B = 1544 B

#pragma pack(push, 1)
struct CircularLogHeader {
    uint32_t magic;
    uint16_t head;  // next slot to write [0..cap-1]
    uint16_t count; // valid records stored [0..cap]
};
#pragma pack(pop)

RTC_DATA_ATTR static uint32_t rtc_magic = 0;
RTC_DATA_ATTR static uint32_t rtc_lastAliveEpoch = 0;
RTC_DATA_ATTR static uint32_t rtc_shutdownEpoch = 0;
RTC_DATA_ATTR static uint8_t  rtc_shutdownReason = 0;
static const uint32_t SH_RTC_MAGIC = 0x53484254; // 'SHBT'

struct LastAliveRecord {
    uint32_t magic;
    uint32_t epoch;
};

TelemetryHistoryManager telemetryHistory;

TelemetryHistoryManager::TelemetryHistoryManager()
    : _fsMounted(false),
      _bootRecordCount(0),
      _currentBootRecorded(false),
      _bootMs(millis()),
      _bootReason((uint8_t)esp_reset_reason()),
      _savedRtcOffEpoch(0),
      _savedFlashOffEpoch(0),
      _savedRtcValid(false),
      _currentSlot1h(0),
      _currentSlot5d(0),
      _currentSlot24h(0),
      _lastSampleMs(0),
      _lastSampleEpoch(0),
      _lastRecorded1mSlot(255),
      _lastRecorded5mSlot(0xFFFF),
      _lastRecorded30mSlot(255),
      _dirty24h(false),
      _dirty5d(false) {
    memset(_ring1h, 0, sizeof(_ring1h));
    memset(&_livePoint24h, 0, sizeof(_livePoint24h));
    memset(&_livePoint5d, 0, sizeof(_livePoint5d));
    memset(_bootRecords, 0, sizeof(_bootRecords));
}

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

void TelemetryHistoryManager::drainAlgoLogs() {
    if (!_fsMounted) return;
    AlgoCycleRecord creq;
    while (zoneController.popCycleLog(creq)) {
        if (creq.epoch == 0) {
            time_t now = time(nullptr);
            creq.epoch = (now > 1700000000UL) ? (uint32_t)now : (uint32_t)(millis() / 1000UL);
        }
        appendAlgoCycle(creq);
    }

    HeatUpSampleRecord hreq;
    while (heatUpModel.popHeatUpSample(hreq)) {
        if (hreq.epoch == 0) {
            time_t now = time(nullptr);
            hreq.epoch = (now > 1700000000UL) ? (uint32_t)now : (uint32_t)(millis() / 1000UL);
        }
        if (timeAndWeather.isWeatherValid()) {
            hreq.outdoorC10 = (int16_t)lroundf(timeAndWeather.getOutdoorTemperature() * 10.0f);
        } else {
            hreq.outdoorC10 = -999;
        }
        appendHeatUpSample(hreq);
    }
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

void TelemetryHistoryManager::begin() {
    // Check RTC survival from previous run before resetting
    if (rtc_magic == SH_RTC_MAGIC && rtc_lastAliveEpoch > 1700000000UL) {
        _savedRtcValid = true;
        _savedRtcOffEpoch = rtc_shutdownEpoch ? rtc_shutdownEpoch : rtc_lastAliveEpoch;
        netConsole.printf("[HISTORY] RTC preserved: last alive %u\r\n", (unsigned)_savedRtcOffEpoch);
    } else {
        _savedRtcValid = false;
        _savedRtcOffEpoch = 0;
    }

    // Mount LittleFS with format-on-fail (idempotent if already mounted for schedule backup)
    if (mountFs()) {
        initFlashFiles();
        loadFromFlash();
        gasReadingsBegin();
        bleBatteryBegin();
    }
}

void TelemetryHistoryManager::loadFromFlash() {
    if (!_fsMounted) return;

    // Load last alive timestamp from flash
    if (LittleFS.exists(FILE_LAST_ALIVE)) {
        File f = LittleFS.open(FILE_LAST_ALIVE, "r");
        if (f) {
            LastAliveRecord la;
            if (f.read((uint8_t*)&la, sizeof(la)) == sizeof(la) && la.magic == SH_RTC_MAGIC) {
                _savedFlashOffEpoch = la.epoch;
                netConsole.printf("[HISTORY] Loaded flash last alive timestamp: %u\r\n", (unsigned)_savedFlashOffEpoch);
            }
            f.close();
        }
    }

    // Read current live slot if already populated on flash
    readPoint24h(_currentSlot24h, _livePoint24h);
    readPoint5d(_currentSlot5d, _livePoint5d);
    netConsole.println(F("[HISTORY] Telemetry flash rings initialized (RAM cache 20 B)."));

    // Load Boot Records
    if (LittleFS.exists(FILE_BOOT)) {
        File f = LittleFS.open(FILE_BOOT, "r");
        if (f) {
            size_t sz = f.size();
            if (sz % sizeof(BootRecord) == 0) {
                size_t bytesRead = f.read((uint8_t*)_bootRecords, sizeof(_bootRecords));
                _bootRecordCount = bytesRead / sizeof(BootRecord);
            } else if (sz % 8 == 0) {
                // Migration from legacy 8-byte struct (epoch, slot24h, slot5d, reason)
                struct LegacyBootRecord {
                    uint32_t epoch;
                    uint16_t slot24h;
                    uint8_t  slot5d;
                    uint8_t  reason;
                } leg[10];
                size_t bytesRead = f.read((uint8_t*)leg, sizeof(leg));
                size_t count = bytesRead / sizeof(LegacyBootRecord);
                if (count > 10) count = 10;
                _bootRecordCount = count;
                for (size_t i = 0; i < count; i++) {
                    _bootRecords[i].epoch = leg[i].epoch;
                    _bootRecords[i].offEpoch = (leg[i].epoch > 120) ? (leg[i].epoch - 120) : 0;
                    _bootRecords[i].slot24h = leg[i].slot24h;
                    _bootRecords[i].slot5d = leg[i].slot5d;
                    _bootRecords[i].reason = leg[i].reason;
                }
            }
            f.close();
            netConsole.printf("[HISTORY] Loaded %u boot event records\r\n", (unsigned int)_bootRecordCount);
        }
    }
}

void TelemetryHistoryManager::recordBootEvent() {
    if (_currentBootRecorded || !_fsMounted) return;
    _currentBootRecorded = true;
    time_t now = time(nullptr);
    uint32_t bootEpoch = 0;
    if (now > 1700000000UL) {
        bootEpoch = (uint32_t)now - (millis() - _bootMs) / 1000UL;
    } else {
        bootEpoch = (uint32_t)(millis() / 1000UL);
    }

    uint32_t offEpoch = 0;
    if (_savedRtcValid && _savedRtcOffEpoch > 0 && _savedRtcOffEpoch < bootEpoch) {
        offEpoch = _savedRtcOffEpoch;
    } else if (_savedFlashOffEpoch > 0 && _savedFlashOffEpoch < bootEpoch) {
        offEpoch = _savedFlashOffEpoch;
    }

    if (_bootRecordCount >= 10) {
        for (size_t i = 1; i < 10; i++) _bootRecords[i - 1] = _bootRecords[i];
        _bootRecordCount = 9;
    }
    BootRecord& rec = _bootRecords[_bootRecordCount++];
    rec.epoch = bootEpoch;
    rec.offEpoch = offEpoch;
    rec.slot24h = _currentSlot24h;
    rec.slot5d = _currentSlot5d;
    rec.reason = _bootReason;

    // Armed RTC tracking for current session
    rtc_magic = SH_RTC_MAGIC;
    rtc_lastAliveEpoch = (now > 1700000000UL) ? (uint32_t)now : bootEpoch;
    rtc_shutdownEpoch = 0;
    rtc_shutdownReason = 0;

    File f = LittleFS.open(FILE_BOOT, "w");
    if (f) {
        f.write((const uint8_t*)_bootRecords, _bootRecordCount * sizeof(BootRecord));
        f.close();
        netConsole.printf("[HISTORY] Recorded boot event (reason: %u, off: %u, on: %u, slot24: %u, slot5d: %u)\r\n",
                           rec.reason, (unsigned)rec.offEpoch, (unsigned)rec.epoch, rec.slot24h, rec.slot5d);
    }
}

void TelemetryHistoryManager::noteShutdown(const char* reason) {
    time_t now = time(nullptr);
    if (now > 1700000000UL) {
        rtc_magic = SH_RTC_MAGIC;
        rtc_lastAliveEpoch = (uint32_t)now;
        rtc_shutdownEpoch = (uint32_t)now;
        rtc_shutdownReason = 1;
        if (_fsMounted) {
            File f = LittleFS.open(FILE_LAST_ALIVE, "w");
            if (f) {
                LastAliveRecord la = { SH_RTC_MAGIC, (uint32_t)now };
                f.write((const uint8_t*)&la, sizeof(la));
                f.close();
            }
        }
        netConsole.printf("[HISTORY] Shutdown noted at %u: %s\r\n", (unsigned)now, reason ? reason : "reboot");
    }
}

void TelemetryHistoryManager::saveToFlash() {
    if (!_fsMounted) return;

    if (_dirty24h) {
        writePoint24h(_currentSlot24h, _livePoint24h);
        _dirty24h = false;
        time_t now = time(nullptr);
        if (now > 1700000000UL) {
            File fla = LittleFS.open(FILE_LAST_ALIVE, "w");
            if (fla) {
                LastAliveRecord la = { SH_RTC_MAGIC, (uint32_t)now };
                fla.write((const uint8_t*)&la, sizeof(la));
                fla.close();
            }
        }
    }

    if (_dirty5d) {
        writePoint5d(_currentSlot5d, _livePoint5d);
        _dirty5d = false;
    }
}

void TelemetryHistoryManager::clearHistory() {
    memset(_ring1h, 0, sizeof(_ring1h));
    _lastRecorded1mSlot = 255;
    memset(&_livePoint24h, 0, sizeof(_livePoint24h));
    memset(&_livePoint5d, 0, sizeof(_livePoint5d));
    _dirty24h = false;
    _dirty5d = false;
    if (_fsMounted) {
        LittleFS.remove(FILE_24H);
        LittleFS.remove(FILE_5D);
        initFlashFiles();
    }
    netConsole.println(F("[HISTORY] Cleared all history buffers in flash."));
}

void TelemetryHistoryManager::clear5dHistory() {
    memset(&_livePoint5d, 0, sizeof(_livePoint5d));
    _dirty5d = false;
    if (_fsMounted) {
        LittleFS.remove(FILE_5D);
        initFlashFiles();
    }
    netConsole.println(F("[HISTORY] Cleared 5d history buffer in flash."));
}

void TelemetryHistoryManager::sync24hTo5d() {
    if (!_fsMounted) return;
    for (uint16_t s = 0; s < TELEMETRY_24H_POINTS; s++) {
        if (s % 6 == 0) {
            TelemetryPoint pt;
            if (readPoint24h(s, pt) && (pt.flags & 0x80)) {
                uint8_t slot30m = (uint8_t)((s / 6) % TELEMETRY_5D_POINTS);
                writePoint5d(slot30m, pt);
            }
        }
    }
}

void TelemetryHistoryManager::setLocalTimeFromClient(uint32_t epochSec) {
    if (epochSec > 1700000000UL) {
        struct timeval tv = { (time_t)epochSec, 0 };
        settimeofday(&tv, nullptr);
        netConsole.printf("[HISTORY] Local time injected from client: %u\r\n", (unsigned int)epochSec);
        captureSample();
    }
}

void TelemetryHistoryManager::captureSample() {
    updateLiveSample(true);
}

void TelemetryHistoryManager::updateLiveSample(bool forceNewSlot) {
    time_t now = time(nullptr);
    uint8_t slot1m = 0;
    uint16_t slot5m = 0;
    uint8_t slot30m = 0;

    if (now > 1700000000UL) {
        struct tm tmInfo;
        localtime_r(&now, &tmInfo);
        slot1m = (uint8_t)((now / 60UL) % TELEMETRY_1H_POINTS);
        slot5m = (tmInfo.tm_hour * 60 + tmInfo.tm_min) / 5;
        slot30m = (uint8_t)((now / 1800UL) % TELEMETRY_5D_POINTS);
        _lastSampleEpoch = (uint32_t)now;
        rtc_magic = SH_RTC_MAGIC;
        rtc_lastAliveEpoch = (uint32_t)now;
    } else {
        // Fallback to uptime-based slot
        slot1m = (uint8_t)((millis() / 60000UL) % TELEMETRY_1H_POINTS);
        slot5m = (uint16_t)((millis() / 300000UL) % TELEMETRY_24H_POINTS);
        slot30m = (uint8_t)((millis() / 1800000UL) % TELEMETRY_5D_POINTS);
        _lastSampleEpoch = (uint32_t)(millis() / 1000);
    }

    _currentSlot1h = slot1m;
    _currentSlot24h = slot5m;
    _currentSlot5d = slot30m;

    if (!_currentBootRecorded && (now > 1700000000UL || millis() > 15000UL)) {
        recordBootEvent();
    }

    bool isNew5mSlot = (slot5m != _lastRecorded5mSlot);
    if (isNew5mSlot && _lastRecorded5mSlot != 0xFFFF) {
        // Finalize previous 24h slot on flash
        if (_dirty24h) {
            writePoint24h(_lastRecorded5mSlot, _livePoint24h);
            _dirty24h = false;
        }
        // Load target slot from flash into live cache
        memset(&_livePoint24h, 0, sizeof(_livePoint24h));
        readPoint24h(slot5m, _livePoint24h);
    }

    bool isNew30mSlot = (slot30m != _lastRecorded30mSlot);
    if (isNew30mSlot && _lastRecorded30mSlot != 255) {
        // Finalize previous 5d slot on flash
        if (_dirty5d) {
            writePoint5d(_lastRecorded30mSlot, _livePoint5d);
            _dirty5d = false;
        }
        // Load target slot from flash into live cache
        memset(&_livePoint5d, 0, sizeof(_livePoint5d));
        readPoint5d(slot30m, _livePoint5d);
    }

    // Build current live sample point
    TelemetryPoint p;
    memset(&p, 0, sizeof(p));

    // Sample Zone Temperatures
    int16_t zt[3] = { -999, -999, -999 };
    for (size_t i = 0; i < 3 && i < thermalZones.getZoneCount(); i++) {
        const auto& st = thermalZones.getStatus(i);
        if (st.sensorValid) {
            zt[i] = (int16_t)(roundf(st.currentTemp * 10.0f));
        }
    }
    p.z1_temp  = zt[0];
    p.z2_temp  = zt[1];
    p.z3_temp  = zt[2];

    if (timeAndWeather.isWeatherValid()) {
        p.out_temp = (int16_t)(roundf(timeAndWeather.getOutdoorTemperature() * 10.0f));
    } else {
        p.out_temp = -999;
    }

    // Flags: Bit 0: Boiler ON, Bit 1: Pump ON, Bit 2: Z1 Valve, Bit 3: Z2 Valve, Bit 4: Z3 Valve, Bit 7: Valid
    uint8_t f = 0x80; // Valid bit
    if (boilerRadio.isLastCommandOn()) f |= 0x01;
    if (thermalZones.isPumpActive())   f |= 0x02;
    if (thermalZones.getZoneCount() > 0 && thermalZones.getStatus(0).relayEngaged) f |= 0x04;
    if (thermalZones.getZoneCount() > 1 && thermalZones.getStatus(1).relayEngaged) f |= 0x08;
    if (thermalZones.getZoneCount() > 2 && thermalZones.getStatus(2).relayEngaged) f |= 0x10;

    // Bit 5-6: Zone in window pause (0: none, 1: Z1, 2: Z2, 3: Z3)
    uint8_t winCode = 0;
    for (size_t i = 0; i < thermalZones.getZoneCount() && i < 3; i++) {
        if (thermalZones.isWindowDetected(i)) {
            winCode = (uint8_t)(i + 1);
            break;
        }
    }
    f |= ((winCode & 0x03) << 5);

    // Within same 5-minute slot: latch active flags if boiler/valves/window operated at any point during this slot
    if (!isNew5mSlot && !forceNewSlot && (_livePoint24h.flags & 0x80)) {
        f |= (_livePoint24h.flags & 0x7F);
    }
    p.flags = f;
    p.reserved = 0;

    // 0. Update 1h high-res RAM ring (1 sample/minute, zero flash wear)
    bool isNew1mSlot = (slot1m != _lastRecorded1mSlot);
    TelemetryPoint p1m = p;
    if (!isNew1mSlot && !forceNewSlot && (_ring1h[slot1m].flags & 0x80)) {
        p1m.flags |= (_ring1h[slot1m].flags & 0x7F);
    } else {
        p1m.flags = f;
    }
    p1m.reserved = 0;
    _ring1h[slot1m] = p1m;
    _lastRecorded1mSlot = slot1m;

    // 1. Update 24h live slot
    _livePoint24h = p;
    _dirty24h = true;
    _lastRecorded5mSlot = slot5m;

    // 2. Update 5d live slot
    uint8_t f5d = f;
    if (!isNew30mSlot && (_livePoint5d.flags & 0x80)) {
        f5d |= (_livePoint5d.flags & 0x7F);
    }
    TelemetryPoint p5d = p;
    p5d.flags = f5d;
    _livePoint5d = p5d;
    _dirty5d = true;
    if (isNew30mSlot) {
        _lastRecorded30mSlot = slot30m;
    }

    _lastSampleMs = millis();

    // Commit to flash on slot boundary crossing or explicit forced capture
    if (isNew5mSlot || isNew30mSlot || forceNewSlot) {
        saveToFlash();
    }
}

void TelemetryHistoryManager::update() {
    // Non-blocking drain of TPI cycle and HeatUpModel RAM queues to LittleFS (Rule R-A8)
    drainAlgoLogs();
    checkBleBatteryMonthly();

    // Check every 10 seconds to update ongoing slot in live cache and commit on 5-minute boundaries
    if (millis() - _lastSampleMs < 10000UL && _lastSampleMs > 0) {
        return;
    }

    updateLiveSample(false);
}

// FR-34, AR-15: the answer is streamed in chunks from one static buffer; no String grows with the history
namespace {
struct Chunker {
    WebServer& srv;
    char buf[512];
    size_t n = 0;
    explicit Chunker(WebServer& s) : srv(s) {}
    void flush() { if (n) { buf[n] = '\0'; srv.sendContent(buf, n); n = 0; } }
    void put(const char* fmt, ...) __attribute__((format(printf, 2, 3))) {
        if (n > sizeof(buf) - 160) flush();  // one item is at most ~120 characters
        va_list ap;
        va_start(ap, fmt);
        int w = vsnprintf(buf + n, sizeof(buf) - n, fmt, ap);
        va_end(ap);
        if (w > 0) n += ((size_t)w < sizeof(buf) - n) ? (size_t)w : sizeof(buf) - n - 1;
    }
    void temp(int16_t v, char tail) {
        if (v == -999) put("null%c", tail); else put("%.1f%c", (float)v / 10.0f, tail);
    }
};
}  // namespace

void TelemetryHistoryManager::streamHistoryJson(WebServer& server, const String& range) {
    updateLiveSample(false);  // RAM live slot reflects the ongoing state before the export

    bool is1h = (range == "1h");
    bool is5d = (!is1h && range == "5d");
    size_t count = is1h ? TELEMETRY_1H_POINTS : (is5d ? TELEMETRY_5D_POINTS : TELEMETRY_24H_POINTS);
    uint16_t curSlot = is1h ? _currentSlot1h : (is5d ? _currentSlot5d : _currentSlot24h);
    server.setContentLength(CONTENT_LENGTH_UNKNOWN);
    server.send(200, "application/json", "");
    Chunker c(server);
    c.put("{\"range\":\"%s\",\"stepSec\":%u,\"currentSlot\":%u,\"points\":[",
          is1h ? "1h" : (is5d ? "5d" : "24h"),
          is1h ? 60u : (is5d ? 1800u : 300u), (unsigned)curSlot);

    File f = (!is1h && _fsMounted) ? LittleFS.open(is5d ? FILE_5D : FILE_24H, "r") : File();
    size_t written = 0;
    for (size_t i = 0; i < count; i++) {
        TelemetryPoint pt;
        bool ok = false;
        if (is1h) {
            pt = _ring1h[i];
            ok = (pt.flags & 0x80);
        } else if (i == curSlot) {
            pt = is5d ? _livePoint5d : _livePoint24h;
            ok = (pt.flags & 0x80);
            if (f) f.seek((i + 1) * sizeof(TelemetryPoint));
        } else if (f) {
            if (f.read((uint8_t*)&pt, sizeof(TelemetryPoint)) == sizeof(TelemetryPoint)) {
                ok = (pt.flags & 0x80);
            }
        }
        if (!ok) continue; // Skip invalid
        c.put("%s[%u,", written ? "," : "", (unsigned)i);
        c.temp(pt.z1_temp, ',');
        c.temp(pt.z2_temp, ',');
        c.temp(pt.z3_temp, ',');
        c.temp(pt.out_temp, ',');
        c.put("%u]", (unsigned)pt.flags);
        written++;
    }
    if (f) f.close();

    c.put("],\"reboots\":[");
    for (size_t b = 0; b < _bootRecordCount; b++) {
        const char* why;
        switch (_bootRecords[b].reason) {
            case ESP_RST_SW:       why = "Firmware Update / Software Reboot"; break;
            case ESP_RST_POWERON:  why = "Pană curent / Pornire la rece"; break;
            case ESP_RST_PANIC:    why = "Eroare sistem (Crash)"; break;
            case ESP_RST_INT_WDT:
            case ESP_RST_TASK_WDT: why = "Watchdog Timeout"; break;
            case ESP_RST_BROWNOUT: why = "Cădere tensiune (Brownout)"; break;
            default:               why = "Repornire sistem"; break;
        }
        c.put("%s{\"epoch\":%u,\"offEpoch\":%u,\"slot24h\":%u,\"slot5d\":%u,\"reason\":\"%s\"}", b ? "," : "",
              (unsigned)_bootRecords[b].epoch, (unsigned)_bootRecords[b].offEpoch,
              (unsigned)_bootRecords[b].slot24h, (unsigned)_bootRecords[b].slot5d, why);
    }
    c.put("],\"windows\":[");
    size_t wWritten = 0;
    for (size_t i = 0; i < thermalZones.getZoneCount() && i < 3; i++) {
        if (thermalZones.isWindowDetected(i)) {
            c.put("%s{\"id\":%u,\"name\":\"%s\",\"remainingSec\":%u,\"lastEpoch\":%u}", wWritten ? "," : "",
                  (unsigned)(i + 1), thermalZones.getConfig(i).name, (unsigned)thermalZones.getWindowPauseRemainingSec(i),
                  (unsigned)thermalZones.getWindowLastDetectionEpoch(i));
            wWritten++;
        }
    }
    c.put("]}");
    c.flush();
    server.sendContent("");  // ends the chunked answer
}

void TelemetryHistoryManager::streamAlgoHistoryJson(WebServer& server, int zone1Based) {
    drainAlgoLogs();

    size_t zCount = thermalZones.getZoneCount();
    int clampedZone = zone1Based;
    if (clampedZone < 1) clampedZone = 1;
    if (zCount > 0 && clampedZone > (int)zCount) clampedZone = (int)zCount;
    size_t zIdx = (size_t)(clampedZone - 1);

    bool weatherValid = timeAndWeather.isWeatherValid();
    float outdoorTemp = timeAndWeather.getOutdoorTemperature();
    uint8_t activeBand = ZoneController::getOutdoorBand(outdoorTemp);
    const char* zName = (zCount > 0 && zIdx < zCount) ? thermalZones.getConfig(zIdx).name : "Zona 1";

    server.setContentLength(CONTENT_LENGTH_UNKNOWN);
    server.send(200, "application/json", "");
    Chunker c(server);

    c.put("{\"zone\":%d,\"zoneName\":\"%s\",\"outdoorTemp\":%.1f,\"weatherValid\":%s,\"activeBand\":%u,\"learnedBands\":[",
          clampedZone, zName, (double)outdoorTemp, weatherValid ? "true" : "false", (unsigned)activeBand);
    for (uint8_t b = 0; b < ZoneController::NUM_OUTDOOR_BANDS; b++) {
        c.put("%s%.1f", b ? "," : "", (double)(zoneController.getLearnedDuty(zIdx, b) * 100.0f));
    }
    c.put("],\"bandSamples\":[");
    for (uint8_t b = 0; b < ZoneController::NUM_OUTDOOR_BANDS; b++) {
        c.put("%s%u", b ? "," : "", (unsigned)zoneController.getBandSamples(zIdx, b));
    }
    c.put("],\"savedIntegralPct\":%.1f,\"heatRateDegPerHour\":%.2f,\"heatRateLearned\":%s,\"heatRateSamples\":%u,\"cycles\":[",
          (double)(zoneController.getSavedIntegral(zIdx) * 100.0f),
          (double)heatUpModel.getZoneRateDegPerHour(zIdx),
          heatUpModel.isZoneLearned(zIdx) ? "true" : "false",
          (unsigned)heatUpModel.getZoneSamples(zIdx));

    // Stream TPI cycle history chronologically from /algo_log.bin
    if (_fsMounted) {
        File f = LittleFS.open(FILE_ALGO_LOG, "r");
        if (f) {
            CircularLogHeader hdr;
            if (f.read((uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr) &&
                hdr.magic == ALGO_LOG_MAGIC && hdr.head < ALGO_LOG_CAP && hdr.count <= ALGO_LOG_CAP) {
                uint16_t start = (hdr.count < ALGO_LOG_CAP) ? 0 : hdr.head;
                size_t written = 0;
                // First contiguous segment: start .. min(start + count, CAP)
                uint16_t firstRun = (uint16_t)(ALGO_LOG_CAP - start);
                if (firstRun > hdr.count) firstRun = hdr.count;
                uint16_t secondRun = (uint16_t)(hdr.count - firstRun);

                auto emitSegment = [&](uint16_t slotStart, uint16_t runLen) {
                    if (runLen == 0) return;
                    if (!f.seek(sizeof(CircularLogHeader) + (size_t)slotStart * sizeof(AlgoCycleRecord))) return;
                    AlgoCycleRecord rec;
                    for (uint16_t k = 0; k < runLen; k++) {
                        if (f.read((uint8_t*)&rec, sizeof(rec)) != sizeof(rec)) break;
                        if (rec.zoneIndex != zIdx) continue;
                        c.put("%s{\"epoch\":%u,\"band\":%u,\"outdoor\":", written ? "," : "",
                              (unsigned)rec.epoch, (unsigned)rec.band);
                        c.temp(rec.outdoorC10, ',');
                        c.put("\"error\":%.2f,\"pTerm\":%d,\"weatherComp\":%u,\"dTerm\":%.1f,\"iTerm\":%.1f,\"learnedBefore\":%.1f,\"learnedAfter\":%.1f,\"duty\":%u,\"flags\":%u}",
                              (double)rec.errorC100 / 100.0,
                              (int)rec.pTermPct,
                              (unsigned)rec.weatherCompPct,
                              (double)rec.dTermPm / 10.0,
                              (double)rec.iTermPm / 10.0,
                              (double)rec.iTermPm / 10.0,
                              (double)rec.dTermPm / 10.0,
                              (unsigned)rec.totalDutyPct,
                              (unsigned)rec.flags);
                        written++;
                    }
                };
                emitSegment(start, firstRun);
                emitSegment(0, secondRun);
            }
            f.close();
        }
    }

    c.put("],\"heatUpSamples\":[");

    // Stream HeatUpModel learning history chronologically from /heatup_log.bin
    if (_fsMounted) {
        File f = LittleFS.open(FILE_HEATUP_LOG, "r");
        if (f) {
            CircularLogHeader hdr;
            if (f.read((uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr) &&
                hdr.magic == HEATUP_LOG_MAGIC && hdr.head < HEATUP_LOG_CAP && hdr.count <= HEATUP_LOG_CAP) {
                uint16_t start = (hdr.count < HEATUP_LOG_CAP) ? 0 : hdr.head;
                size_t written = 0;
                uint16_t firstRun = (uint16_t)(HEATUP_LOG_CAP - start);
                if (firstRun > hdr.count) firstRun = hdr.count;
                uint16_t secondRun = (uint16_t)(hdr.count - firstRun);

                auto emitHeatSegment = [&](uint16_t slotStart, uint16_t runLen) {
                    if (runLen == 0) return;
                    if (!f.seek(sizeof(CircularLogHeader) + (size_t)slotStart * sizeof(HeatUpSampleRecord))) return;
                    HeatUpSampleRecord rec;
                    for (uint16_t k = 0; k < runLen; k++) {
                        if (f.read((uint8_t*)&rec, sizeof(rec)) != sizeof(rec)) break;
                        if (rec.zoneIndex != zIdx) continue;
                        c.put("%s{\"epoch\":%u,\"outdoor\":", written ? "," : "", (unsigned)rec.epoch);
                        c.temp(rec.outdoorC10, ',');
                        c.put("\"durationMin\":%u,\"rise\":%.2f,\"measured\":%.2f,\"ema\":%.2f}",
                              (unsigned)rec.durationMin,
                              (double)rec.riseC100 / 100.0,
                              (double)rec.measuredC100 / 100.0,
                              (double)rec.emaC100 / 100.0);
                        written++;
                    }
                };
                emitHeatSegment(start, firstRun);
                emitHeatSegment(0, secondRun);
            }
            f.close();
        }
    }

    c.put("]}");
    c.flush();
    server.sendContent("");
}

void TelemetryHistoryManager::streamAlgoHistoryCsv(WebServer& server, int zone1Based) {
    drainAlgoLogs();

    size_t zCount = thermalZones.getZoneCount();
    int clampedZone = zone1Based;
    if (clampedZone < 1) clampedZone = 1;
    if (zCount > 0 && clampedZone > (int)zCount) clampedZone = (int)zCount;
    size_t zIdx = (size_t)(clampedZone - 1);

    char disp[64];
    snprintf(disp, sizeof(disp), "attachment; filename=\"algo_z%d.csv\"", clampedZone);
    server.sendHeader("Content-Disposition", disp);
    server.setContentLength(CONTENT_LENGTH_UNKNOWN);
    server.send(200, "text/csv; charset=utf-8", "");
    Chunker c(server);
    c.put("epoch,zone,band,outdoor_c,error_c,p_term_pct,weather_comp_pct,learned_before_pct,learned_after_pct,duty_pct,flags\n");

    if (_fsMounted) {
        File f = LittleFS.open(FILE_ALGO_LOG, "r");
        if (f) {
            CircularLogHeader hdr;
            if (f.read((uint8_t*)&hdr, sizeof(hdr)) == sizeof(hdr) &&
                hdr.magic == ALGO_LOG_MAGIC && hdr.head < ALGO_LOG_CAP && hdr.count <= ALGO_LOG_CAP) {
                uint16_t start = (hdr.count < ALGO_LOG_CAP) ? 0 : hdr.head;
                uint16_t firstRun = (uint16_t)(ALGO_LOG_CAP - start);
                if (firstRun > hdr.count) firstRun = hdr.count;
                uint16_t secondRun = (uint16_t)(hdr.count - firstRun);

                auto emitCsvSegment = [&](uint16_t slotStart, uint16_t runLen) {
                    if (runLen == 0) return;
                    if (!f.seek(sizeof(CircularLogHeader) + (size_t)slotStart * sizeof(AlgoCycleRecord))) return;
                    AlgoCycleRecord rec;
                    for (uint16_t k = 0; k < runLen; k++) {
                        if (f.read((uint8_t*)&rec, sizeof(rec)) != sizeof(rec)) break;
                        if (rec.zoneIndex != zIdx) continue;
                        if (rec.outdoorC10 == -999) {
                            c.put("%u,%d,%u,,%.2f,%d,%u,%.1f,%.1f,%u,%u\n",
                                  (unsigned)rec.epoch, clampedZone, (unsigned)rec.band,
                                  (double)rec.errorC100 / 100.0, (int)rec.pTermPct,
                                  (unsigned)rec.weatherCompPct,
                                  (double)rec.iTermPm / 10.0,
                                  (double)rec.dTermPm / 10.0,
                                  (unsigned)rec.totalDutyPct, (unsigned)rec.flags);
                        } else {
                            c.put("%u,%d,%u,%.1f,%.2f,%d,%u,%.1f,%.1f,%u,%u\n",
                                  (unsigned)rec.epoch, clampedZone, (unsigned)rec.band,
                                  (double)rec.outdoorC10 / 10.0,
                                  (double)rec.errorC100 / 100.0, (int)rec.pTermPct,
                                  (unsigned)rec.weatherCompPct,
                                  (double)rec.iTermPm / 10.0,
                                  (double)rec.dTermPm / 10.0,
                                  (unsigned)rec.totalDutyPct, (unsigned)rec.flags);
                        }
                    }
                };
                emitCsvSegment(start, firstRun);
                emitCsvSegment(0, secondRun);
            }
            f.close();
        }
    }

    c.flush();
    server.sendContent("");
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
    paramStore.saveState(StateKey::GasMeterBaseSec, lastSec != GAS_NO_RUNTIME ? lastSec : boilerRadio.getRuntimeTotalSec());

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
    paramStore.saveState(StateKey::GasMeterBaseSec, lastSec != GAS_NO_RUNTIME ? lastSec : boilerRadio.getRuntimeTotalSec());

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

    if (!c.haveStart || !c.haveEnd || c.endIdx < c.startIdx) return false;

    float deltaM3 = (float)(c.endIdx - c.startIdx) / 1000.0f;
    time_t nowT = time(nullptr);
    if (nowT >= 1700000000 && gasDayKey((uint32_t)nowT) == targetDay && c.endRt != GAS_NO_RUNTIME && currentTotalSec >= c.endRt) {
        uint32_t extraSec = currentTotalSec - c.endRt;
        deltaM3 += ((float)extraSec / 3600.0f) * flameRate;
    }
    m3 = deltaM3;
    return true;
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

bool TelemetryHistoryManager::boilerOnSeconds(uint32_t t1, uint32_t t2, uint32_t& onSec, bool& fiveDay) const {
    time_t nowT = time(nullptr);
    if (nowT < 1700000000 || t2 < t1 || t2 > (uint32_t)nowT) return false;
    uint32_t age1 = (uint32_t)nowT - t1;
    bool use24 = age1 < 86400UL;
    if (!use24 && age1 >= 5UL * 86400UL) return false;
    uint32_t step = use24 ? 300UL : 1800UL;
    uint32_t on = 0;
    if (!_fsMounted) return false;
    File f = use24 ? LittleFS.open(FILE_24H, "r") : LittleFS.open(FILE_5D, "r");
    if (!f) return false;
    bool success = true;
    for (uint32_t tt = t1 - (t1 % step); tt <= t2; tt += step) {
        uint16_t slot;
        if (use24) {
            time_t t = (time_t)tt;
            struct tm tmv;
            localtime_r(&t, &tmv);
            slot = (uint16_t)((tmv.tm_hour * 60 + tmv.tm_min) / 5);
        } else {
            slot = (uint16_t)((tt / 1800UL) % TELEMETRY_5D_POINTS);
        }
        TelemetryPoint pt;
        bool ok = false;
        if (use24 && slot == _currentSlot24h && (_livePoint24h.flags & 0x80)) {
            pt = _livePoint24h;
            ok = true;
        } else {
            if (f.seek(slot * sizeof(TelemetryPoint)) && f.read((uint8_t*)&pt, sizeof(TelemetryPoint)) == sizeof(TelemetryPoint)) {
                ok = true;
            }
        }
        if (!ok || !(pt.flags & 0x80)) { success = false; break; }  // a step that was not recorded: the history does not cover the interval
        if (pt.flags & 0x01) on += step;
    }
    f.close();
    if (!success) return false;
    onSec = on;
    fiveDay = !use24;
    return true;
}

static bool isNightCalibrationInterval(uint32_t t1, uint32_t t2) {
    if (t2 <= t1) return false;
    uint32_t dur = t2 - t1;
    // Night interval: between 4h and 16h duration
    if (dur < 4UL * 3600UL || dur > 16UL * 3600UL) return false;
    time_t time1 = (time_t)t1, time2 = (time_t)t2;
    struct tm tm1, tm2;
    localtime_r(&time1, &tm1);
    localtime_r(&time2, &tm2);
    // Evening start (18:00 .. 02:00) and Morning end (05:00 .. 11:00)
    bool startEvening = (tm1.tm_hour >= 18 || tm1.tm_hour <= 2);
    bool endMorning = (tm2.tm_hour >= 5 && tm2.tm_hour <= 11);
    return startEvening && endMorning;
}

static void pushFlowSample(uint32_t* dIdx, uint32_t* dSec, uint8_t& n, uint32_t dm3, uint32_t sec) {
    if (n == 8) {
        memmove(dIdx, dIdx + 1, 7 * sizeof(uint32_t));
        memmove(dSec, dSec + 1, 7 * sizeof(uint32_t));
        n = 7;
    }
    dIdx[n] = dm3;
    dSec[n] = sec;
    n++;
}

struct GasFlowCtx {
    const TelemetryHistoryManager* self;
    bool havePrev;
    uint32_t prevEpoch, prevIdx, prevRt;
    uint32_t dIdxNight[8], dSecNight[8];
    uint8_t nNight;
    uint32_t dIdxShort[8], dSecShort[8];
    uint8_t nShort;
    uint32_t dIdxAll[8], dSecAll[8];
    uint8_t nAll;
};

bool TelemetryHistoryManager::gasFlowMeasured(float& m3PerHour) const {
    GasFlowCtx c;
    memset(&c, 0, sizeof(c));
    c.self = this;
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
            if (ok && wallSec >= 1800UL && sec >= (five ? 14400UL : 3600UL)) {
                uint32_t dm3 = idx - x->prevIdx;
                float rate = ((float)dm3 / 1000.0f) / ((float)sec / 3600.0f);
                // Reject corrupted jumps or pure DHW spikes before calibrating heating burn rate
                if (rate >= 0.10f && rate <= 1.50f) {
                    if (isNightCalibrationInterval(x->prevEpoch, epoch)) {
                        pushFlowSample(x->dIdxNight, x->dSecNight, x->nNight, dm3, sec);
                    }
                    if (wallSec <= 48UL * 3600UL) {
                        pushFlowSample(x->dIdxShort, x->dSecShort, x->nShort, dm3, sec);
                    }
                    pushFlowSample(x->dIdxAll, x->dSecAll, x->nAll, dm3, sec);
                }
            }
        }
        x->havePrev = true;
        x->prevEpoch = epoch;
        x->prevIdx = idx;
        x->prevRt = rt;
    }, &c);

    // Priority: clean night windows -> recent <=48h intervals (avoids multi-week DHW bias) -> all clean intervals
    uint8_t useCount = c.nNight > 0 ? c.nNight : (c.nShort > 0 ? c.nShort : c.nAll);
    const uint32_t* useIdx = c.nNight > 0 ? c.dIdxNight : (c.nShort > 0 ? c.dIdxShort : c.dIdxAll);
    const uint32_t* useSec = c.nNight > 0 ? c.dSecNight : (c.nShort > 0 ? c.dSecShort : c.dSecAll);

    if (useCount == 0) return false;
    double wSumM3 = 0.0, wSumH = 0.0;
    for (uint8_t i = 0; i < useCount; i++) {
        double w = (double)(i + 1);
        wSumM3 += w * (useIdx[i] / 1000.0);
        wSumH  += w * (useSec[i] / 3600.0);
    }
    if (wSumH <= 0.0) return false;
    float flow = (float)(wSumM3 / wSumH);
    // Range defined by FR-35.1 for burner flow rate: 0.10 .. 4.00 m3/h
    if (flow < 0.10f || flow > 4.00f) return false;
    m3PerHour = flow;
    return true;
}

struct DhwCtx {
    const TelemetryHistoryManager* self;
    float flameRate;
    bool havePrev;
    uint32_t prevEpoch, prevIdx, prevRt;
    uint32_t todayKey, midnightToday, spanSec;
    float dhwToday;
    float dhwTotal;
};

bool TelemetryHistoryManager::gasDhwFromReadings(float flameRate, uint32_t lastEpoch, float& dhwToday, float& dhwTotal, float& estDhwSinceLast) const {
    estDhwSinceLast = 0.0f;
    if (flameRate <= 0.05f) return false;
    DhwCtx c;
    memset(&c, 0, sizeof(c));
    c.self = this;
    c.flameRate = flameRate;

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
                x->spanSec += wallSec;
                float deltaM3 = (float)(idx - x->prevIdx) / 1000.0f;
                float heatingM3 = ((float)sec / 3600.0f) * x->flameRate;
                if (deltaM3 > heatingM3) {
                    float dhw = deltaM3 - heatingM3;
                    x->dhwTotal += dhw;
                    if (x->todayKey != 0 && x->prevEpoch > 0 && gasDayKey(epoch) == x->todayKey) {
                        uint32_t inToday = (gasDayKey(x->prevEpoch) == x->todayKey || wallSec == 0)
                                               ? wallSec
                                               : (epoch > x->midnightToday ? (epoch - x->midnightToday) : 0);
                        if (inToday > wallSec) inToday = wallSec;
                        x->dhwToday += (wallSec > 0) ? dhw * ((float)inToday / (float)wallSec) : dhw;
                    }
                }
            }
        }
        x->havePrev = true;
        x->prevEpoch = epoch;
        x->prevIdx = idx;
        x->prevRt = rt;
    }, &c);

    dhwToday = c.dhwToday;
    dhwTotal = c.dhwTotal;
    if (lastEpoch != 0 && c.todayKey != 0 && (uint32_t)nowT > lastEpoch && c.spanSec >= 86400UL) {
        float rate = c.dhwTotal / ((float)c.spanSec / 86400.0f);
        if (rate > 3.0f) rate = 3.0f;
        if (rate > 0.0f) {
            estDhwSinceLast = ((float)((uint32_t)nowT - lastEpoch) / 86400.0f) * rate;
            uint32_t unmStart = (lastEpoch > c.midnightToday) ? lastEpoch : c.midnightToday;
            if ((uint32_t)nowT > unmStart) {
                dhwToday += ((float)((uint32_t)nowT - unmStart) / 86400.0f) * rate;
            }
        }
    }
    return true;
}

// ── Monthly BLE battery history (/ble_bat.bin, 24 B/record, 36 months/sensor) ───────────────
static const char* FILE_BLE_BAT = "/ble_bat.bin";
static const char* FILE_BLE_BAT_TMP = "/ble_bat.tmp";
static const uint16_t BLE_BAT_MAX_MONTHS = 36;

#pragma pack(push, 1)
struct BleBatteryRecord {
    uint16_t yearMonth; // YYYY * 12 + (MM - 1)
    uint8_t  batteryPct;
    uint8_t  reserved;
    char     mac[18];   // "AA:BB:CC:DD:EE:FF\0"
    uint8_t  pad[2];
};
#pragma pack(pop)

struct BleBatCacheEntry {
    char     mac[18];
    uint16_t lastYearMonth;
};

static BleBatCacheEntry s_batCache[16];
static size_t           s_batCacheCount = 0;
static uint32_t         s_lastBatCheckMs = 0;

static void updateBatCache(const char* mac, uint16_t ym) {
    for (size_t i = 0; i < s_batCacheCount; i++) {
        if (strcmp(s_batCache[i].mac, mac) == 0) {
            if (ym > s_batCache[i].lastYearMonth) s_batCache[i].lastYearMonth = ym;
            return;
        }
    }
    if (s_batCacheCount < 16) {
        strncpy(s_batCache[s_batCacheCount].mac, mac, sizeof(s_batCache[s_batCacheCount].mac) - 1);
        s_batCache[s_batCacheCount].mac[17] = '\0';
        s_batCache[s_batCacheCount].lastYearMonth = ym;
        s_batCacheCount++;
    }
}

static uint16_t getBatCacheYm(const char* mac) {
    for (size_t i = 0; i < s_batCacheCount; i++) {
        if (strcmp(s_batCache[i].mac, mac) == 0) return s_batCache[i].lastYearMonth;
    }
    return 0;
}

void TelemetryHistoryManager::bleBatteryBegin() {
    s_batCacheCount = 0;
    s_lastBatCheckMs = 0;
    if (!_fsMounted || !LittleFS.exists(FILE_BLE_BAT)) return;
    File f = LittleFS.open(FILE_BLE_BAT, "r");
    if (!f) return;
    BleBatteryRecord rec;
    while (f.read((uint8_t*)&rec, sizeof(rec)) == sizeof(rec)) {
        rec.mac[17] = '\0';
        updateBatCache(rec.mac, rec.yearMonth);
    }
    f.close();
}

static bool appendBleBatteryRecord(const BleBatteryRecord& newRec) {
    uint16_t countForMac = 0;
    uint16_t oldestYm = 0xFFFF;
    if (LittleFS.exists(FILE_BLE_BAT)) {
        File in = LittleFS.open(FILE_BLE_BAT, "r");
        if (in) {
            BleBatteryRecord rec;
            while (in.read((uint8_t*)&rec, sizeof(rec)) == sizeof(rec)) {
                rec.mac[17] = '\0';
                if (strcmp(rec.mac, newRec.mac) == 0) {
                    countForMac++;
                    if (rec.yearMonth < oldestYm) oldestYm = rec.yearMonth;
                }
            }
            in.close();
        }
    }
    if (countForMac < BLE_BAT_MAX_MONTHS) {
        File out = LittleFS.open(FILE_BLE_BAT, LittleFS.exists(FILE_BLE_BAT) ? "a" : "w");
        if (!out) return false;
        size_t w = out.write((const uint8_t*)&newRec, sizeof(newRec));
        out.close();
        return w == sizeof(newRec);
    }
    // Compact: drop the oldest record for this MAC so retention stays 36 months
    File in = LittleFS.open(FILE_BLE_BAT, "r");
    File out = LittleFS.open(FILE_BLE_BAT_TMP, "w");
    if (!in || !out) {
        if (in) in.close();
        if (out) out.close();
        return false;
    }
    bool dropped = false;
    bool ok = true;
    BleBatteryRecord rec;
    while (in.read((uint8_t*)&rec, sizeof(rec)) == sizeof(rec)) {
        rec.mac[17] = '\0';
        if (!dropped && strcmp(rec.mac, newRec.mac) == 0 && rec.yearMonth == oldestYm) {
            dropped = true;
            continue;
        }
        if (out.write((const uint8_t*)&rec, sizeof(rec)) != sizeof(rec)) {
            ok = false;
            break;
        }
    }
    if (ok && out.write((const uint8_t*)&newRec, sizeof(newRec)) != sizeof(newRec)) ok = false;
    in.close();
    out.close();
    if (ok && LittleFS.rename(FILE_BLE_BAT_TMP, FILE_BLE_BAT)) return true;
    LittleFS.remove(FILE_BLE_BAT_TMP);
    return false;
}

void TelemetryHistoryManager::checkBleBatteryMonthly() {
    uint32_t nowMs = millis();
    if (s_lastBatCheckMs > 0 && nowMs - s_lastBatCheckMs < 60000UL) return;
    s_lastBatCheckMs = nowMs;
    if (!_fsMounted || !timeAndWeather.isTimeSynced()) return;

    time_t nowSec = time(nullptr);
    if (nowSec < 1700000000L) return;
    struct tm tmNow;
    localtime_r(&nowSec, &tmNow);
    uint16_t curYm = (uint16_t)((tmNow.tm_year + 1900) * 12 + tmNow.tm_mon);

    size_t count = bleScanner.getSensorCount();
    for (size_t i = 0; i < count; i++) {
        const BleSensorData* sd = bleScanner.getSensor(i);
        if (!sd || !sd->valid || sd->battery == 0 || sd->battery > 100) continue;
        if (getBatCacheYm(sd->mac) >= curYm) continue;

        BleBatteryRecord rec;
        memset(&rec, 0, sizeof(rec));
        rec.yearMonth = curYm;
        rec.batteryPct = sd->battery;
        strncpy(rec.mac, sd->mac, sizeof(rec.mac) - 1);
        if (appendBleBatteryRecord(rec)) {
            updateBatCache(sd->mac, curYm);
            netConsole.printf("[BLE][BAT] Saved monthly battery %s: %u%% (%04d-%02d)\n",
                              sd->mac, (unsigned)sd->battery, tmNow.tm_year + 1900, tmNow.tm_mon + 1);
        }
    }
}

void TelemetryHistoryManager::streamBleBatteryHistoryJson(WebServer& server) {
    server.setContentLength(CONTENT_LENGTH_UNKNOWN);
    server.send(200, "application/json", "");
    Chunker c(server);
    c.put("{\"status\":\"ok\",\"maxMonths\":%u,\"records\":[", (unsigned)BLE_BAT_MAX_MONTHS);
    bool first = true;
    if (_fsMounted && LittleFS.exists(FILE_BLE_BAT)) {
        File f = LittleFS.open(FILE_BLE_BAT, "r");
        if (f) {
            BleBatteryRecord rec;
            while (f.read((uint8_t*)&rec, sizeof(rec)) == sizeof(rec)) {
                rec.mac[17] = '\0';
                uint16_t yr = rec.yearMonth / 12;
                uint16_t mo = (rec.yearMonth % 12) + 1;
                c.put("%s{\"mac\":\"%s\",\"month\":\"%04u-%02u\",\"pct\":%u}",
                      first ? "" : ",", rec.mac, (unsigned)yr, (unsigned)mo, (unsigned)rec.batteryPct);
                first = false;
            }
            f.close();
        }
    }
    c.put("]}");
    c.flush();
}

void TelemetryHistoryManager::clearAllData() {
    clearHistory();
    clearAlgoHistory();
    if (_fsMounted) {
        LittleFS.remove(FILE_GAS_LOG);
        LittleFS.remove(FILE_GAS_LOG_TMP);
        LittleFS.remove(FILE_GAS_READINGS_V1);
        LittleFS.remove(FILE_GAS_CALIB_OLD);
        LittleFS.remove(FILE_BLE_BAT);
        LittleFS.remove(FILE_BLE_BAT_TMP);
    }
    s_batCacheCount = 0;
    s_lastBatCheckMs = 0;
    paramStore.saveState(StateKey::GasMeterBaseIndex, 0);
    paramStore.saveState(StateKey::GasMeterBaseSec, 0);
    paramStore.saveState(StateKey::GasMeterBaseEpoch, 0);
    paramStore.saveState(StateKey::GasCompacted, 0);
    paramStore.saveState(StateKey::GasLogMigrated, 1);
    netConsole.println(F("[HISTORY] Cleared all history, gas readings, algo logs, and battery history."));
}
