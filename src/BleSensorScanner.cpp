#include "BleSensorScanner.h"
#include "NetworkConsole.h"
#include "ParamStore.h"
#include "DiagnosticEngine.h"
#include <mbedtls/ccm.h>
#include <ctype.h>
#include <math.h>
#include <new>
#include <stdlib.h>

BleSensorScanner bleScanner;

static bool isMiThermometerPid(uint16_t pid) {
    return pid == 0x5BEA || pid == 0x55B5 || pid == 0x055B || pid == 0x2832;
}

BleSensorScanner::BleSensorScanner()
    : _pBLEScan(nullptr),
      _sensorCount(0),
      _isScanning(false),
      _lastScanCheckMs(0) {
    memset(&_sensors, 0, sizeof(_sensors));
    for (size_t i = 0; i < BLE_STATIC_SLOTS; i++) {
        _sensors[i].temperature = -999.0f;
        _sensors[i].humidity = 0.0f;
        _sensors[i].battery = 100;
        _sensors[i].source = SRC_NONE;
        _sensors[i].protocol = PROTO_UNKNOWN;
    }
    memset(&_keyStore, 0, sizeof(_keyStore));
    _keyStore.magic = 0x5B;
    _keyStore.version = 1;
}

void BleSensorScanner::begin() {
    loadBindKeys();
    Serial.println(F("[BLE] Initializing ESP32 NimBLE stack (passive observer)..."));
    NimBLEDevice::init("ESP32-SmartHeating");

    _pBLEScan = NimBLEDevice::getScan();
    if (!_pBLEScan) {
        Serial.println(F("[BLE] ERROR: Failed to acquire NimBLEScan instance!"));
        return;
    }

    _pBLEScan->setScanCallbacks(this, true); // true = wantDuplicates for continuous updates
    _pBLEScan->setActiveScan(false);         // Passive scan: zero RF emissions, zero battery impact on sensors
    _pBLEScan->setInterval((_softApCoex && _softApAllowScan) ? 200 : BLE_SCAN_INTERVAL_MS);
    _pBLEScan->setWindow((_softApCoex && _softApAllowScan) ? 30 : BLE_SCAN_WINDOW_MS);
    _pBLEScan->setMaxResults(0);             // 0 == none (callbacks only): Prevents accumulation of advertised devices in RAM!

    if (_paused) {
        _isScanning = false;
        Serial.println(F("[BLE] Passive scan paused while Wi-Fi setup AP is active (0 zones)."));
    } else {
        restartScan();
    }
}

void BleSensorScanner::setSoftApCoex(bool active, bool allowScan) {
    bool wantPaused = active && !allowScan;
    if (_softApCoex == active && _softApAllowScan == allowScan && _paused == wantPaused) {
        return;
    }
    _softApCoex = active;
    _softApAllowScan = allowScan;
    _paused = wantPaused;
    if (!_pBLEScan) return;

    if (_paused) {
        _pBLEScan->stop();
        _pBLEScan->clearResults();
        _isScanning = false;
        Serial.println(F("[BLE] Passive scan paused while Wi-Fi setup AP is active (0 zones)."));
    } else {
        _pBLEScan->stop();
        delay(20);
        _pBLEScan->setInterval(active ? 200 : BLE_SCAN_INTERVAL_MS);
        _pBLEScan->setWindow(active ? 30 : BLE_SCAN_WINDOW_MS);
        restartScan();
    }
}

void BleSensorScanner::restartScan() {
    if (!_pBLEScan) return;
    
    _pBLEScan->stop();
    delay(20);
    _pBLEScan->clearResults();

    // start(durationSeconds, isContinue, restart) -> 0 = scan indefinitely
    bool started = _pBLEScan->start(0, false, true);
    _isScanning = started;
    _lastScanCheckMs = millis();

    if (started) {
        Serial.println(F("[BLE] Continuous passive BLE scanner active (listening for BTHome v2, PVVX & MiBeacon v5)..."));
    } else {
        Serial.println(F("[BLE] WARNING: BLE scan failed to start. Will retry in update loop."));
    }
}

static portMUX_TYPE tableMux = portMUX_INITIALIZER_UNLOCKED;  // the table is changed by the BLE task and by loop()

BleSensorData* BleSensorScanner::slotPtr(size_t i) {
    if (i < BLE_STATIC_SLOTS) return &_sensors[i];
    if (_searchSensors && i < MAX_BLE_SENSORS) return &_searchSensors[i - BLE_STATIC_SLOTS];
    return nullptr;
}

const BleSensorData* BleSensorScanner::slotPtr(size_t i) const {
    if (i < BLE_STATIC_SLOTS) return &_sensors[i];
    if (_searchSensors && i < MAX_BLE_SENSORS) return &_searchSensors[i - BLE_STATIC_SLOTS];
    return nullptr;
}

void BleSensorScanner::startSearch() {
    if (_searching) return;  // a second start does not restart the 10 min (FR-11.5)
    if (!_inGrace) prune();  // preserve sensors discovered within grace window
    BleSensorData* buf = nullptr;
    if (!_searchSensors) {
        buf = new (std::nothrow) BleSensorData[BLE_SEARCH_MAX_UNASSIGNED];
        if (buf) memset(buf, 0, sizeof(BleSensorData) * BLE_SEARCH_MAX_UNASSIGNED);
    }
    portENTER_CRITICAL(&tableMux);
    if (buf && !_searchSensors) { _searchSensors = buf; buf = nullptr; }
    _searchStartMs = millis();
    _searching = true;
    _inGrace = false;
    portEXIT_CRITICAL(&tableMux);
    delete[] buf;
    netConsole.println(F("[BLE] Sensor search started"));
}

void BleSensorScanner::stopSearch(bool pruneNow) {
    if (!_searching) return;
    _searching = false;
    if (pruneNow) {
        _inGrace = false;
        prune();
        portENTER_CRITICAL(&tableMux);
        BleSensorData* old = _searchSensors;
        _searchSensors = nullptr;
        if (_sensorCount > BLE_STATIC_SLOTS) _sensorCount = BLE_STATIC_SLOTS;
        portEXIT_CRITICAL(&tableMux);
        delete[] old;
        netConsole.println(F("[BLE] Sensor search ended"));
        return;
    }

    // Auto-expiry: free search heap buffer, keep assigned + up to BLE_STATIC_SLOTS
    // discovered sensors (bindkey-paired first) for BLE_DISCOVERED_GRACE_MS.
    portENTER_CRITICAL(&tableMux);
    uint8_t keep[MAX_BLE_SENSORS];
    memset(keep, 0, sizeof(keep));
    size_t keepCount = 0;
    for (size_t i = 0; i < _sensorCount && keepCount < BLE_STATIC_SLOTS; i++) {
        const BleSensorData* s = slotPtr(i);
        if (s && isAssigned(s->mac, s->name)) { keep[i] = 1; keepCount++; }
    }
    for (size_t i = 0; i < _sensorCount && keepCount < BLE_STATIC_SLOTS; i++) {
        if (keep[i]) continue;
        const BleSensorData* s = slotPtr(i);
        if (s && hasBindKey(s->mac)) { keep[i] = 1; keepCount++; }
    }
    for (size_t i = 0; i < _sensorCount && keepCount < BLE_STATIC_SLOTS; i++) {
        if (keep[i]) continue;
        const BleSensorData* s = slotPtr(i);
        if (s) { keep[i] = 1; keepCount++; }
    }
    size_t dst = 0;
    for (size_t i = 0; i < _sensorCount; i++) {
        if (!keep[i]) continue;
        if (dst != i) {
            BleSensorData* d = slotPtr(dst);
            BleSensorData* src = slotPtr(i);
            if (d && src) *d = *src;
        }
        dst++;
    }
    _sensorCount = dst;
    BleSensorData* old = _searchSensors;
    _searchSensors = nullptr;
    _inGrace = true;
    _graceStartMs = millis();
    portEXIT_CRITICAL(&tableMux);
    delete[] old;
    netConsole.println(F("[BLE] Sensor search ended (keeping discovered list 30m)"));
}

uint32_t BleSensorScanner::searchRemainingSec() const {
    if (!_searching) return 0;
    uint32_t elapsed = millis() - _searchStartMs;
    return elapsed >= BLE_SEARCH_MAX_MS ? 0 : (BLE_SEARCH_MAX_MS - elapsed + 999) / 1000;
}

// FR-11.6: outside a search (and after the auto-expiry grace window) only sensors assigned to zones stay
void BleSensorScanner::prune() {
    if (_inGrace) {
        if ((uint32_t)(millis() - _graceStartMs) < BLE_DISCOVERED_GRACE_MS) return;
        _inGrace = false;
    }
    portENTER_CRITICAL(&tableMux);
    size_t kept = 0;
    for (size_t i = 0; i < _sensorCount; i++) {
        BleSensorData* s = slotPtr(i);
        if (s && isAssigned(s->mac, s->name)) {
            if (kept != i) {
                BleSensorData* dst = slotPtr(kept);
                if (dst) *dst = *s;
            }
            kept++;
        }
    }
    _sensorCount = kept;
    portEXIT_CRITICAL(&tableMux);
}

void BleSensorScanner::update() {
    uint32_t now = millis();
    if (now - _lastSuspectCheckMs >= 60000UL) {  // DTC-104 clears after 24 h without a discarded reading (FR-53)
        _lastSuspectCheckMs = now;
        for (size_t i = 0; i < _sensorCount; i++) {
            BleSensorData* s = slotPtr(i);
            if (s && s->suspect && now - s->lastDiscardMs > 24UL * 3600UL * 1000UL) s->suspect = false;
        }
    }
    char msg[48];
    if (_raise103) {
        _raise103 = false;
        snprintf(msg, sizeof(msg), "%s reading %.1f C outside limits", _evtName, _evtTemp);
        diagEngine.raiseDtc(Dtc::ERR_TEMP_OUT_OF_BOUNDS, msg, SEV_ERROR);
        _dtc103Active = true;
    }
    if (_raise104) {
        _raise104 = false;
        snprintf(msg, sizeof(msg), "%s: 3 discarded readings in 1 h", _evtName);
        diagEngine.raiseDtc(Dtc::WARN_SENSOR_SUSPECT, msg, SEV_WARNING);
        _dtc104Active = true;
    }
    if (_dtc103Active || _dtc104Active) {  // clear when no sensor is left in that state (also after a prune)
        bool anyOob = false, anySus = false;
        for (size_t i = 0; i < _sensorCount; i++) {
            const BleSensorData* s = slotPtr(i);
            if (!s) continue;
            anyOob = anyOob || s->outOfBounds;
            anySus = anySus || s->suspect;
        }
        if (_dtc103Active && !anyOob) { diagEngine.clearDtc(Dtc::ERR_TEMP_OUT_OF_BOUNDS); _dtc103Active = false; }
        if (_dtc104Active && !anySus) { diagEngine.clearDtc(Dtc::WARN_SENSOR_SUSPECT); _dtc104Active = false; }
    }
    if (_searching && now - _searchStartMs >= BLE_SEARCH_MAX_MS) stopSearch(false);
    if (!_searching && now - _lastPruneMs >= 1000UL) {  // a zone may have been deleted or given another sensor
        _lastPruneMs = now;
        prune();
    }
    if (now - _lastScanCheckMs >= 30000UL) {
        _lastScanCheckMs = now;
        // Watchdog check: ensure scan is alive (skip while paused for SoftAP setup)
        if (!_paused && (!_isScanning || !_pBLEScan->isScanning())) {
            netConsole.println(F("[BLE] Watchdog detected inactive scanner. Restarting scan..."));
            restartScan();
        }
    }
}


const char* BleSensorScanner::resolveNameForMac(const char* mac, const char* advName, uint16_t productId, char* outBuf, size_t bufLen) {
    if (!mac || bufLen == 0) return "";

    // 1. Check if advertised name has useful text (e.g. "ATC_84A1E8" or "MJWSD06MMC")
    if (advName && strlen(advName) > 0 && strncasecmp(advName, "ESP", 3) != 0) {
        strncpy(outBuf, advName, bufLen - 1);
        outBuf[bufLen - 1] = '\0';
        return outBuf;
    }

    // 2. Fallback: generate friendly name from model hint + last 4 characters of MAC
    const char* prefix = "BLE";
    if (productId == 0x5BEA || productId == 0x55B5) prefix = "Mi3Mini";
    else if (productId == 0x055B) prefix = "Mi2";
    else if (productId == 0x2832) prefix = "Mi3";

    size_t macLen = strlen(mac);
    if (macLen >= 5) {
        snprintf(outBuf, bufLen, "%s-%c%c%c%c",
                 prefix, mac[macLen - 5], mac[macLen - 4], mac[macLen - 2], mac[macLen - 1]);
    } else {
        snprintf(outBuf, bufLen, "%s-Sensor", prefix);
    }
    return outBuf;
}

bool BleSensorScanner::parseMacBytes(const char* macStr, uint8_t outBe[6]) {
    if (!macStr || !outBe || strlen(macStr) != 17) return false;
    for (int i = 0; i < 6; i++) {
        char hi = macStr[i * 3];
        char lo = macStr[i * 3 + 1];
        if (!isxdigit((unsigned char)hi) || !isxdigit((unsigned char)lo)) return false;
        if (i < 5 && macStr[i * 3 + 2] != ':') return false;
        char pair[3] = { hi, lo, '\0' };
        outBe[i] = (uint8_t)strtoul(pair, nullptr, 16);
    }
    return true;
}

void BleSensorScanner::formatMacStr(const uint8_t macBe[6], char outStr[18]) {
    snprintf(outStr, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             macBe[0], macBe[1], macBe[2], macBe[3], macBe[4], macBe[5]);
}

static int hexNibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

void BleSensorScanner::loadBindKeys() {
    BleBindKeyStore loaded;
    memset(&loaded, 0, sizeof(loaded));
    bool ok = paramStore.loadBlob("blekeys", &loaded, sizeof(loaded));
    portENTER_CRITICAL(&tableMux);
    if (ok && loaded.magic == 0x5B && loaded.version == 1) {
        uint8_t count = 0;
        for (size_t i = 0; i < BLE_MAX_BINDKEYS; i++) {
            if (loaded.entries[i].used > 1) {
                loaded.entries[i].used = 0;
            }
            if (loaded.entries[i].used == 1) count++;
        }
        loaded.count = count;
        _keyStore = loaded;
    } else {
        memset(&_keyStore, 0, sizeof(_keyStore));
        _keyStore.magic = 0x5B;
        _keyStore.version = 1;
    }
    portEXIT_CRITICAL(&tableMux);
    Serial.printf("[BLE] Loaded %u MiBeacon bindkey(s) from NVS\n", (unsigned)_keyStore.count);
}

bool BleSensorScanner::saveBindKeys() {
    BleBindKeyStore snap;
    portENTER_CRITICAL(&tableMux);
    snap = _keyStore;
    portEXIT_CRITICAL(&tableMux);
    return paramStore.saveBlob("blekeys", &snap, sizeof(snap));
}

bool BleSensorScanner::lookupBindKeyBytes(const uint8_t macBe[6], uint8_t outKey[16]) const {
    bool found = false;
    portENTER_CRITICAL(&tableMux);
    for (size_t i = 0; i < BLE_MAX_BINDKEYS; i++) {
        if (_keyStore.entries[i].used == 1 && memcmp(_keyStore.entries[i].mac, macBe, 6) == 0) {
            if (outKey) memcpy(outKey, _keyStore.entries[i].key, 16);
            found = true;
            break;
        }
    }
    portEXIT_CRITICAL(&tableMux);
    return found;
}

void BleSensorScanner::syncSlotKeyState(const char* mac, bool hasKey) {
    portENTER_CRITICAL(&tableMux);
    for (size_t i = 0; i < _sensorCount; i++) {
        BleSensorData* s = slotPtr(i);
        if (s && strcasecmp(s->mac, mac) == 0) {
            s->hasBindKey = hasKey;
            s->decryptFail = false;
            s->hasMiCnt = false;
            break;
        }
    }
    portEXIT_CRITICAL(&tableMux);
}

bool BleSensorScanner::setBindKey(const char* mac, const char* hexKey32) {
    if (!mac) return false;
    if (!hexKey32 || hexKey32[0] == '\0') {
        return removeBindKey(mac);
    }
    uint8_t macBe[6];
    if (!parseMacBytes(mac, macBe)) return false;
    if (strlen(hexKey32) != 32) return false;
    uint8_t keyBytes[16];
    for (size_t i = 0; i < 16; i++) {
        int hi = hexNibble(hexKey32[i * 2]);
        int lo = hexNibble(hexKey32[i * 2 + 1]);
        if (hi < 0 || lo < 0) return false;
        keyBytes[i] = (uint8_t)((hi << 4) | lo);
    }

    bool changed = false;
    bool ok = false;
    portENTER_CRITICAL(&tableMux);
    int idx = -1;
    int freeIdx = -1;
    for (size_t i = 0; i < BLE_MAX_BINDKEYS; i++) {
        if (_keyStore.entries[i].used == 1) {
            if (memcmp(_keyStore.entries[i].mac, macBe, 6) == 0) {
                idx = (int)i;
                break;
            }
        } else if (freeIdx < 0) {
            freeIdx = (int)i;
        }
    }
    if (idx >= 0) {
        if (memcmp(_keyStore.entries[idx].key, keyBytes, 16) != 0) {
            memcpy(_keyStore.entries[idx].key, keyBytes, 16);
            changed = true;
        }
        ok = true;
    } else if (freeIdx >= 0) {
        memcpy(_keyStore.entries[freeIdx].mac, macBe, 6);
        memcpy(_keyStore.entries[freeIdx].key, keyBytes, 16);
        _keyStore.entries[freeIdx].used = 1;
        _keyStore.count++;
        changed = true;
        ok = true;
    }
    portEXIT_CRITICAL(&tableMux);

    if (!ok) return false;
    char normMac[18];
    formatMacStr(macBe, normMac);
    syncSlotKeyState(normMac, true);
    if (changed) {
        saveBindKeys();
    }
    return true;
}

bool BleSensorScanner::removeBindKey(const char* mac) {
    uint8_t macBe[6];
    if (!parseMacBytes(mac, macBe)) return false;

    bool changed = false;
    portENTER_CRITICAL(&tableMux);
    for (size_t i = 0; i < BLE_MAX_BINDKEYS; i++) {
        if (_keyStore.entries[i].used == 1 && memcmp(_keyStore.entries[i].mac, macBe, 6) == 0) {
            memset(&_keyStore.entries[i], 0, sizeof(_keyStore.entries[i]));
            if (_keyStore.count > 0) _keyStore.count--;
            changed = true;
            break;
        }
    }
    portEXIT_CRITICAL(&tableMux);

    char normMac[18];
    formatMacStr(macBe, normMac);
    syncSlotKeyState(normMac, false);
    if (changed) {
        saveBindKeys();
    }
    return changed;
}

bool BleSensorScanner::hasBindKey(const char* mac) const {
    uint8_t macBe[6];
    if (!parseMacBytes(mac, macBe)) return false;
    return lookupBindKeyBytes(macBe, nullptr);
}

size_t BleSensorScanner::getBindKeyCount() const {
    size_t c = 0;
    portENTER_CRITICAL(&tableMux);
    c = _keyStore.count;
    portEXIT_CRITICAL(&tableMux);
    return c;
}

bool BleSensorScanner::getBindKeyMac(size_t index, char* outMac, size_t outLen) const {
    if (!outMac || outLen < 18) return false;
    bool found = false;
    uint8_t macBe[6] = {0};
    portENTER_CRITICAL(&tableMux);
    size_t seen = 0;
    for (size_t i = 0; i < BLE_MAX_BINDKEYS; i++) {
        if (_keyStore.entries[i].used == 1) {
            if (seen == index) {
                memcpy(macBe, _keyStore.entries[i].mac, 6);
                found = true;
                break;
            }
            seen++;
        }
    }
    portEXIT_CRITICAL(&tableMux);
    if (found) formatMacStr(macBe, outMac);
    return found;
}

bool BleSensorScanner::decodeMiBeaconObjects(const uint8_t* buf, size_t len,
                                             bool& hasTemp, float& outTemp,
                                             bool& hasHum, float& outHum,
                                             bool& hasBat, uint8_t& outBat) {
    hasTemp = false;
    hasHum = false;
    hasBat = false;
    size_t idx = 0;
    while (idx + 3 <= len) {
        uint16_t objId = (uint16_t)(buf[idx] | ((uint16_t)buf[idx + 1] << 8));
        uint8_t objLen = buf[idx + 2];
        idx += 3;
        if (idx + objLen > len) break;
        const uint8_t* v = &buf[idx];
        idx += objLen;

        if (objId == 0x1004 && objLen == 2) {
            int16_t raw = (int16_t)(v[0] | ((uint16_t)v[1] << 8));
            outTemp = raw / 10.0f;
            hasTemp = true;
        } else if (objId == 0x1006 && objLen == 2) {
            uint16_t raw = (uint16_t)(v[0] | ((uint16_t)v[1] << 8));
            outHum = raw / 10.0f;
            hasHum = true;
        } else if (objId == 0x100A && objLen == 1) {
            outBat = v[0] > 100 ? 100 : v[0];
            hasBat = true;
        } else if (objId == 0x100D && objLen == 4) {
            int16_t tRaw = (int16_t)(v[0] | ((uint16_t)v[1] << 8));
            uint16_t hRaw = (uint16_t)(v[2] | ((uint16_t)v[3] << 8));
            outTemp = tRaw / 10.0f;
            outHum = hRaw / 10.0f;
            hasTemp = true;
            hasHum = true;
        } else if ((objId == 0x4801 || objId == 0x4C01) && objLen == 4) {
            float f = 0.0f;
            memcpy(&f, v, sizeof(float));
            if (isfinite(f)) {
                outTemp = f;
                hasTemp = true;
            }
        } else if (objId == 0x4802 && objLen == 1) {
            outHum = (float)v[0];
            hasHum = true;
        } else if (objId == 0x4C08 && objLen == 4) {
            float f = 0.0f;
            memcpy(&f, v, sizeof(float));
            if (isfinite(f)) {
                outHum = f;
                hasHum = true;
            }
        } else if (objId == 0x4A01 && objLen == 1) {
            outBat = v[0] > 100 ? 100 : v[0];
            hasBat = true;
        }
    }
    return hasTemp || hasHum || hasBat;
}

bool BleSensorScanner::handleMiBeacon(const char* mac, const char* advName, const uint8_t* data, size_t len, int8_t rssi) {
    if (!mac || !data || len < 5) return false;

    uint16_t frameCtrl = (uint16_t)(data[0] | ((uint16_t)data[1] << 8));
    uint16_t productId = (uint16_t)(data[2] | ((uint16_t)data[3] << 8));
    uint8_t frameCnt = data[4];

    bool isEncrypted = (frameCtrl & 0x0008u) != 0;
    bool hasMac = (frameCtrl & 0x0010u) != 0;
    bool hasCap = (frameCtrl & 0x0020u) != 0;
    bool hasObj = (frameCtrl & 0x0040u) != 0;
    uint8_t version = (uint8_t)((frameCtrl >> 12) & 0x0Fu);

    uint8_t macBe[6];
    if (!parseMacBytes(mac, macBe)) return false;

    uint8_t keyBuf[16] = {0};
    bool hasKey = lookupBindKeyBytes(macBe, keyBuf);
    bool knownThermo = isMiThermometerPid(productId);
    if (!knownThermo && !hasKey && !isAssigned(mac, advName)) {
        return false; // Ignore unrelated Xiaomi bands/phones/neighbors
    }

    size_t off = 5;
    uint8_t macLe[6];
    for (int i = 0; i < 6; i++) macLe[i] = macBe[5 - i];
    if (hasMac) {
        if (off + 6 > len) return false;
        memcpy(macLe, data + off, 6);
        off += 6;
    }
    if (hasCap) {
        if (off + 1 > len) return false;
        uint8_t cap = data[off++];
        if (cap & 0x20u) {
            if (off + 2 > len) return false;
            off += 2;
        }
    }

    if (!hasObj) {
        if (knownThermo && _searching) {
            updateOrAddSensor(mac, advName, false, 0.0f, false, 0.0f, false, 0, rssi,
                              SRC_BLE_DIRECT, PROTO_MIBEACON, productId, isEncrypted, hasKey, false);
        }
        return true;
    }

    bool hasTemp = false, hasHum = false, hasBat = false;
    float temp = 0.0f, hum = 0.0f;
    uint8_t bat = 0;
    uint32_t fullCnt = frameCnt;

    if (isEncrypted) {
        if (version < 4 || len < off + 8) {
            return false;
        }
        size_t cipherLen = len - off - 7;
        if (cipherLen == 0 || cipherLen > 32) {
            return false;
        }
        if (!hasKey) {
            // Expose sensor during search or when assigned so the UI prompts for its bindkey
            updateOrAddSensor(mac, advName, false, 0.0f, false, 0.0f, false, 0, rssi,
                              SRC_BLE_DIRECT, PROTO_MIBEACON, productId, true, false, false);
            return true;
        }

        const uint8_t* cipher = data + off;
        const uint8_t* extCnt = data + off + cipherLen;
        const uint8_t* mic = extCnt + 3;
        fullCnt = (uint32_t)frameCnt
                | ((uint32_t)extCnt[0] << 8)
                | ((uint32_t)extCnt[1] << 16)
                | ((uint32_t)extCnt[2] << 24);

        // Deduplicate repeated RF broadcasts with same (frame_cnt, ext_cnt) so FR-53 jump check stays accurate
        bool isDup = false;
        portENTER_CRITICAL(&tableMux);
        for (size_t i = 0; i < _sensorCount; i++) {
            BleSensorData* s = slotPtr(i);
            if (s && strcasecmp(s->mac, mac) == 0) {
                if (s->hasMiCnt && s->lastMiCnt == fullCnt && !s->decryptFail) {
                    s->rssi = rssi;
                    if (rssi < s->minRssi) s->minRssi = rssi;
                    if (rssi > s->maxRssi) s->maxRssi = rssi;
                    s->packetCount++;
                    s->lastAdvMs = millis();
                    isDup = true;
                }
                break;
            }
        }
        portEXIT_CRITICAL(&tableMux);
        if (isDup) return true;

        uint8_t nonce[12];
        memcpy(nonce, macLe, 6);
        nonce[6] = data[2];
        nonce[7] = data[3];
        nonce[8] = frameCnt;
        nonce[9] = extCnt[0];
        nonce[10] = extCnt[1];
        nonce[11] = extCnt[2];
        const uint8_t aad[1] = { 0x11 };
        uint8_t plain[32] = {0};

        mbedtls_ccm_context ccm;
        mbedtls_ccm_init(&ccm);
        int rc = mbedtls_ccm_setkey(&ccm, MBEDTLS_CIPHER_ID_AES, keyBuf, 128);
        if (rc == 0) {
            rc = mbedtls_ccm_auth_decrypt(&ccm, cipherLen, nonce, sizeof(nonce), aad, sizeof(aad),
                                          cipher, plain, mic, 4);
        }
        mbedtls_ccm_free(&ccm);

        if (rc != 0) {
            updateOrAddSensor(mac, advName, false, 0.0f, false, 0.0f, false, 0, rssi,
                              SRC_BLE_DIRECT, PROTO_MIBEACON, productId, true, true, true);
            return true;
        }
        decodeMiBeaconObjects(plain, cipherLen, hasTemp, temp, hasHum, hum, hasBat, bat);
    } else {
        // Unencrypted MiBeacon objects
        if (off >= len) return false;
        bool isDup = false;
        portENTER_CRITICAL(&tableMux);
        for (size_t i = 0; i < _sensorCount; i++) {
            BleSensorData* s = slotPtr(i);
            if (s && strcasecmp(s->mac, mac) == 0) {
                if (s->hasMiCnt && s->lastMiCnt == fullCnt) {
                    s->rssi = rssi;
                    if (rssi < s->minRssi) s->minRssi = rssi;
                    if (rssi > s->maxRssi) s->maxRssi = rssi;
                    s->packetCount++;
                    s->lastAdvMs = millis();
                    isDup = true;
                }
                break;
            }
        }
        portEXIT_CRITICAL(&tableMux);
        if (isDup) return true;
        decodeMiBeaconObjects(data + off, len - off, hasTemp, temp, hasHum, hum, hasBat, bat);
    }

    if (hasTemp && (temp < -40.0f || temp > 80.0f)) hasTemp = false;
    if (hasHum && (hum < 0.0f || hum > 100.0f)) hasHum = false;

    updateOrAddSensor(mac, advName, hasTemp, temp, hasHum, hum, hasBat, bat, rssi,
                      SRC_BLE_DIRECT, PROTO_MIBEACON, productId, isEncrypted, hasKey, false, true, fullCnt);
    return true;
}

bool BleSensorScanner::parsePayload(const uint8_t* payload, size_t length, float& outTemp, float& outHum, uint8_t& outBat,
                                    SensorProtocol& outProto, const uint8_t*& outMiData, size_t& outMiLen) {
    outProto = PROTO_UNKNOWN;
    outMiData = nullptr;
    outMiLen = 0;
    if (!payload || length < 4) return false;

    size_t idx = 0;
    while (idx < length) {
        uint8_t adLen = payload[idx];
        if (adLen == 0 || idx + adLen + 1 > length) break;
        uint8_t adType = payload[idx + 1];
        const uint8_t* adData = &payload[idx + 2];
        size_t adDataLen = adLen - 1;

        // 0x16 = Service Data (16-bit UUID)
        if (adType == 0x16 && adDataLen >= 3) {
            uint16_t uuid = (uint16_t)(adData[0] | (adData[1] << 8));

            // 1. PVVX Custom Format (UUID 0x181A)
            if (uuid == 0x181A && adDataLen >= 15) {
                int16_t temp_raw = (int16_t)(adData[8] | (adData[9] << 8));
                uint16_t hum_raw = (uint16_t)(adData[10] | (adData[11] << 8));
                outTemp = temp_raw / 100.0f;
                outHum = hum_raw / 100.0f;
                outBat = adData[14];
                outProto = PROTO_PVVX;
                return true;
            }

            // 2. BTHome v2 unencrypted (UUID 0xFCD2)
            if (uuid == 0xFCD2 && adDataLen >= 4) {
                uint8_t hdr = adData[2];
                if ((hdr & 0x01u) == 0 && (hdr & 0xE0u) == 0x40u) {
                    size_t bi = 3; // Skip 2 bytes UUID + 1 byte BTHome header
                    bool gotTemp = false;
                    bool gotHum = false;
                    uint8_t bat = 100;
                    while (bi < adDataLen) {
                        uint8_t objId = adData[bi++];
                        if (objId == 0x01 && bi < adDataLen) {
                            bat = adData[bi++];
                        } else if (objId == 0x02 && bi + 1 < adDataLen) {
                            int16_t t_raw = (int16_t)(adData[bi] | (adData[bi + 1] << 8));
                            outTemp = t_raw * 0.01f;
                            bi += 2;
                            gotTemp = true;
                        } else if (objId == 0x03 && bi + 1 < adDataLen) {
                            uint16_t h_raw = (uint16_t)(adData[bi] | (adData[bi + 1] << 8));
                            outHum = h_raw * 0.01f;
                            bi += 2;
                            gotHum = true;
                        } else if (objId == 0x0C && bi + 1 < adDataLen) {
                            bi += 2; // Voltage in mV
                        } else if (objId == 0x00 && bi < adDataLen) {
                            bi += 1; // Packet counter
                        } else {
                            break;
                        }
                    }
                    if (gotTemp && gotHum) {
                        outBat = bat;
                        outProto = PROTO_BTHOME_V2;
                        return true;
                    }
                }
            }

            // 3. MiBeacon (UUID 0xFE95)
            if (uuid == 0xFE95 && adDataLen >= 7) {
                outMiData = adData + 2;
                outMiLen = adDataLen - 2;
            }
        }
        idx += adLen + 1;
    }
    return false;
}

void BleSensorScanner::onResult(const NimBLEAdvertisedDevice* advertisedDevice) {
    if (!advertisedDevice) return;

    std::string macStd = advertisedDevice->getAddress().toString();
    char mac[18];
    strncpy(mac, macStd.c_str(), sizeof(mac) - 1);
    mac[sizeof(mac) - 1] = '\0';
    for (size_t i = 0; mac[i]; i++) {
        mac[i] = toupper((unsigned char)mac[i]);
    }

    int rssi = advertisedDevice->getRSSI();
    std::string advNameStd = advertisedDevice->getName();

    float temp = -999.0f;
    float hum = -999.0f;
    uint8_t bat = 0;
    bool gotBat = false;
    bool decoded = false;
    SensorProtocol proto = PROTO_UNKNOWN;
    std::string miData;

    // 1. Try parsing service data via UUID directly (NimBLE convenience methods)
    if (advertisedDevice->haveServiceData()) {
        // Check PVVX (0x181A)
        std::string pvvxData = advertisedDevice->getServiceData(NimBLEUUID((uint16_t)0x181A));
        if (pvvxData.size() >= 13) {
            const uint8_t* bytes = (const uint8_t*)pvvxData.data();
            int16_t temp_raw = (int16_t)(bytes[6] | (bytes[7] << 8));
            uint16_t hum_raw = (uint16_t)(bytes[8] | (bytes[9] << 8));
            temp = temp_raw / 100.0f;
            hum = hum_raw / 100.0f;
            bat = bytes[12];
            gotBat = true;
            proto = PROTO_PVVX;
            decoded = true;
        }

        // Check BTHome v2 unencrypted (0xFCD2)
        if (!decoded) {
            std::string bthomeData = advertisedDevice->getServiceData(NimBLEUUID((uint16_t)0xFCD2));
            if (bthomeData.size() >= 2) {
                const uint8_t* bytes = (const uint8_t*)bthomeData.data();
                size_t len = bthomeData.size();
                uint8_t hdr = bytes[0];
                if ((hdr & 0x01u) == 0 && (hdr & 0xE0u) == 0x40u) {
                    size_t bi = 1; // Skip BTHome header byte
                    bool gotTemp = false;
                    bool gotHum = false;
                    uint8_t b = 100;
                    while (bi < len) {
                        uint8_t objId = bytes[bi++];
                        if (objId == 0x01 && bi < len) {
                            b = bytes[bi++];
                            gotBat = true;
                        } else if (objId == 0x02 && bi + 1 < len) {
                            int16_t t_raw = (int16_t)(bytes[bi] | (bytes[bi + 1] << 8));
                            temp = t_raw * 0.01f;
                            bi += 2;
                            gotTemp = true;
                        } else if (objId == 0x03 && bi + 1 < len) {
                            uint16_t h_raw = (uint16_t)(bytes[bi] | (bytes[bi + 1] << 8));
                            hum = h_raw * 0.01f;
                            bi += 2;
                            gotHum = true;
                        } else if (objId == 0x0C && bi + 1 < len) {
                            bi += 2;
                        } else if (objId == 0x00 && bi < len) {
                            bi += 1;
                        } else {
                            break;
                        }
                    }
                    if (gotTemp && gotHum) {
                        bat = b;
                        proto = PROTO_BTHOME_V2;
                        decoded = true;
                    }
                }
            }
        }

        // Check MiBeacon v4/v5 (0xFE95)
        if (!decoded) {
            miData = advertisedDevice->getServiceData(NimBLEUUID((uint16_t)0xFE95));
        }
    }

    // 2. Fallback: Parse raw payload vector if service data lookup didn't decode
    const uint8_t* rawMiPtr = nullptr;
    size_t rawMiLen = 0;
    if (!decoded) {
        const std::vector<uint8_t>& rawPayload = advertisedDevice->getPayload();
        if (!rawPayload.empty()) {
            decoded = parsePayload(rawPayload.data(), rawPayload.size(), temp, hum, bat, proto, rawMiPtr, rawMiLen);
            if (decoded && proto == PROTO_PVVX) gotBat = true;
        }
    }

    if (!decoded) {
        if (miData.size() >= 5) {
            handleMiBeacon(mac, advNameStd.c_str(), (const uint8_t*)miData.data(), miData.size(), (int8_t)rssi);
        } else if (rawMiPtr && rawMiLen >= 5) {
            handleMiBeacon(mac, advNameStd.c_str(), rawMiPtr, rawMiLen, (int8_t)rssi);
        }
        return;
    }

    // Filter spurious out-of-range sensor spikes
    if (temp < -40.0f || temp > 80.0f || hum < 0.0f || hum > 100.0f) {
        return;
    }

    updateOrAddSensor(mac, advNameStd.c_str(), true, temp, true, hum, gotBat, bat, (int8_t)rssi,
                      SRC_BLE_DIRECT, proto, 0, false, false, false);
}

void BleSensorScanner::updateOrAddSensor(const char* mac, const char* advName, bool hasTemp, float temp,
                                         bool hasHum, float hum, bool hasBat, uint8_t bat, int8_t rssi,
                                         SensorSource src, SensorProtocol proto, uint16_t productId,
                                         bool encrypted, bool hasKey, bool decryptFail,
                                         bool setMiCnt, uint32_t miCnt) {
    BleSensorData* target = nullptr;
    const float vMin = paramStore.getf(Param::ValidMin), vMax = paramStore.getf(Param::ValidMax);
    const float maxJump = paramStore.getf(Param::MaxJump);
    bool accepted = true, raise103 = false, raise104 = false;
    char dtcName[32] = "";
    char nameBuf[32] = "";
    resolveNameForMac(mac, advName, productId, nameBuf, sizeof(nameBuf));
    bool hasRealAdvName = advName && strlen(advName) > 0 && strncasecmp(advName, "ESP", 3) != 0;

    portENTER_CRITICAL(&tableMux);  // prune() in loop() compacts the table; lookup and update must not interleave

    for (size_t i = 0; i < _sensorCount; i++) {
        BleSensorData* s = slotPtr(i);
        if (s && strcasecmp(s->mac, mac) == 0) {
            target = s;
            break;
        }
    }

    if (!target) {
        // A zone's sensor always has its place; others are kept only during a search, 32 at most (FR-11.5, FR-11.6)
        bool assigned = isAssigned(mac, nameBuf);
        size_t unassigned = 0;
        if (!assigned && _searching) {
            for (size_t i = 0; i < _sensorCount; i++) {
                const BleSensorData* s = slotPtr(i);
                if (s && !isAssigned(s->mac, s->name)) unassigned++;
            }
        }
        bool room = _sensorCount < slotCapacity() && (assigned || (_searching && unassigned < BLE_SEARCH_MAX_UNASSIGNED));
        if (room) {
            target = slotPtr(_sensorCount);
            if (target) {
                _sensorCount++;
                memset(target, 0, sizeof(*target));  // a slot freed by prune() still holds the old sensor
                target->temperature = -999.0f;
                target->humidity = 0.0f;
                target->battery = 100;
                target->minRssi = rssi;
                target->maxRssi = rssi;
                target->valid = false;
            }
        }
    }
    if (target && target->mac[0] == '\0') {
        strncpy(target->mac, mac, sizeof(target->mac) - 1);
        target->mac[sizeof(target->mac) - 1] = '\0';
        target->packetCount = 0;
        target->minRssi = rssi;
        target->maxRssi = rssi;
    }

    if (target) {
        if (hasRealAdvName || target->name[0] == '\0') {
            strncpy(target->name, nameBuf, sizeof(target->name) - 1);
            target->name[sizeof(target->name) - 1] = '\0';
        }
        if (hasBat) target->battery = bat;
        if (hasHum) target->humidity = hum;
        target->rssi = rssi;
        if (rssi < target->minRssi) target->minRssi = rssi;
        if (rssi > target->maxRssi) target->maxRssi = rssi;
        target->packetCount++;
        target->lastAdvMs = millis();
        target->source = src;
        if (proto != PROTO_UNKNOWN) target->protocol = proto;
        if (productId != 0) target->productId = productId;
        target->encrypted = encrypted;
        target->hasBindKey = hasKey;
        target->decryptFail = decryptFail;
        if (setMiCnt) {
            target->hasMiCnt = true;
            target->lastMiCnt = miCnt;
        }

        // Plausibility (FR-53): only accepted temperature readings reach control, window detection and the timeout
        if (hasTemp) {
            if (temp < vMin || temp > vMax) {
                accepted = false;
                raise103 = !target->outOfBounds && isAssigned(target->mac, target->name);
                target->outOfBounds = true;
            } else {
                target->outOfBounds = false;
                if (target->valid && fabsf(temp - target->temperature) > maxJump) {
                    if (target->pendValid && fabsf(temp - target->pending) <= 0.5f) {
                        target->pendValid = false;  // confirmed by the next reading
                    } else {
                        if (target->pendValid) raise104 = noteDiscard(target) && isAssigned(target->mac, target->name);  // the held value was not confirmed
                        target->pending = temp;
                        target->pendValid = true;
                        accepted = false;
                    }
                } else if (target->pendValid) {
                    target->pendValid = false;
                    raise104 = noteDiscard(target) && isAssigned(target->mac, target->name);
                }
            }
            if (accepted) {
                target->temperature = temp;
                target->lastSeenMs = millis();
                target->valid = true;
            }
        }
        strlcpy(dtcName, target->name, sizeof(dtcName));
    }
    if (raise103 || raise104) {
        strlcpy(_evtName, dtcName, sizeof(_evtName));
        _evtTemp = temp;
        if (raise103) _raise103 = true;
        if (raise104) _raise104 = true;
    }
    portEXIT_CRITICAL(&tableMux);
}

// A held jump was discarded (FR-53). Returns true when this is the third one within 1 h (DTC-104).
bool BleSensorScanner::noteDiscard(BleSensorData* s) {
    uint32_t now = millis();
    if (s->discardCount == 0 || now - s->discardWindowMs > 3600UL * 1000UL) {
        s->discardCount = 1;
        s->discardWindowMs = now;
    } else if (s->discardCount < 255) {
        s->discardCount++;
    }
    s->lastDiscardMs = now;
    if (s->discardCount >= 3 && !s->suspect) {
        s->suspect = true;
        return true;
    }
    return false;
}

void BleSensorScanner::ingestExternalReading(const char* mac, const char* name, float temp, float hum, uint8_t bat, int8_t rssi) {
    if (!mac || strlen(mac) == 0) return;

    updateOrAddSensor(mac, name, true, temp, true, hum, true, bat, rssi,
                      SRC_BLE_DIRECT, PROTO_PVVX, 0, false, false, false);
}

const BleSensorData* BleSensorScanner::getSensor(size_t index) const {
    if (index < _sensorCount) {
        const BleSensorData* s = slotPtr(index);
        if (s && s->valid) return s;
    }
    return nullptr;
}

const BleSensorData* BleSensorScanner::getSensorSlot(size_t index) const {
    if (index < _sensorCount) {
        const BleSensorData* s = slotPtr(index);
        if (s && s->mac[0] != '\0') return s;
    }
    return nullptr;
}

const BleSensorData* BleSensorScanner::findSensorByName(const char* name) const {
    for (size_t i = 0; i < _sensorCount; i++) {
        const BleSensorData* s = slotPtr(i);
        if (s && s->valid && strcasecmp(s->name, name) == 0) {
            return s;
        }
    }
    return nullptr;
}

const BleSensorData* BleSensorScanner::findSensorByMac(const char* mac) const {
    for (size_t i = 0; i < _sensorCount; i++) {
        const BleSensorData* s = slotPtr(i);
        if (s && s->valid && strcasecmp(s->mac, mac) == 0) {
            return s;
        }
    }
    return nullptr;
}

float BleSensorScanner::getTemperatureByName(const char* name, float fallback) const {
    const BleSensorData* s = findSensorByName(name);
    if (s && s->valid) {
        return s->temperature;
    }
    return fallback;
}

const char* BleSensorScanner::getSourceStr(SensorSource src) const {
    switch (src) {
        case SRC_BLE_DIRECT:   return "BLE-Direct (ESP32)";
        default:               return "None";
    }
}

const char* BleSensorScanner::getProtocolStr(SensorProtocol proto) {
    switch (proto) {
        case PROTO_PVVX:      return "pvvx";
        case PROTO_BTHOME_V2: return "bthome2";
        case PROTO_MIBEACON:  return "mibeacon";
        default:              return "unknown";
    }
}

const char* BleSensorScanner::getModelStr(SensorProtocol proto, uint16_t productId) {
    if (proto == PROTO_PVVX) return "PVVX";
    if (proto == PROTO_BTHOME_V2) return "BTHome v2";
    if (proto == PROTO_MIBEACON) {
        if (productId == 0x5BEA || productId == 0x55B5) return "MJWSD06MMC";
        if (productId == 0x055B) return "LYWSD03MMC";
        if (productId == 0x2832) return "MJWSD05MMC";
        return "MiBeacon";
    }
    return "Unknown";
}
