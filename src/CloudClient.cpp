#include "CloudClient.h"
#include "App.h"
#include "OtaPullClient.h"
#include "ParamStore.h"
#include "ShCrypto.h"
#include "TimeAndWeatherService.h"
#include "Version.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <memory>
#include <new>
#include <string.h>
#include <time.h>
#include <utility>

extern volatile uint32_t g_tlsStackFreeMin;  // defined in OtaPullClient.cpp

CloudClient cloudClient;

namespace {
constexpr uint8_t CLOUD_CFG_MAGIC_V3 = 0xC3;
constexpr uint8_t CLOUD_CFG_MAGIC_V4 = 0xC4;
constexpr uint8_t CLOUD_CFG_MAGIC_V5 = 0xC5;
constexpr uint8_t CLOUD_NAME_MAGIC = 0x4E;
struct __attribute__((packed)) CloudNameRecord {
  uint8_t magic;
  char name[36];
};
constexpr uint32_t CLOUD_HEARTBEAT_MS = 20000UL;
constexpr uint32_t CLOUD_BOOT_DELAY_MS = 10000UL;
constexpr uint32_t CLOUD_PAIR_POLL_MS = 5000UL;
constexpr uint32_t CLOUD_AUTO_PAIR_POLL_MS = 15000UL;
constexpr uint32_t CLOUD_AUTO_ANNOUNCE_RETRY_MS = 60000UL;
constexpr uint32_t CLOUD_MIN_FREE_HEAP = 35000UL;
constexpr uint32_t CLOUD_MIN_FREE_HEAP_8BIT = 30000UL;
constexpr uint32_t CLOUD_MIN_LARGEST_BLOCK = 16000UL;
constexpr uint32_t CLOUD_AP_MIN_FREE_HEAP = 28000UL;
constexpr uint32_t CLOUD_AP_MIN_FREE_HEAP_8BIT = 24000UL;
constexpr uint32_t CLOUD_AP_MIN_LARGEST_BLOCK = 14000UL;

static bool hasCloudHeadroom(bool allowWhileAp) {
  uint32_t minFree = allowWhileAp ? CLOUD_AP_MIN_FREE_HEAP : CLOUD_MIN_FREE_HEAP;
  uint32_t min8 = allowWhileAp ? CLOUD_AP_MIN_FREE_HEAP_8BIT : CLOUD_MIN_FREE_HEAP_8BIT;
  uint32_t minBlk = allowWhileAp ? CLOUD_AP_MIN_LARGEST_BLOCK : CLOUD_MIN_LARGEST_BLOCK;
  return ESP.getFreeHeap() > minFree &&
         heap_caps_get_free_size(MALLOC_CAP_8BIT) >= min8 &&
         heap_caps_get_largest_free_block(MALLOC_CAP_8BIT) >= minBlk;
}

static void normalizeHttpUrl(char* url, size_t cap) {
  if (!url || cap < 8) return;
  if (strncmp(url, "https://", 8) == 0) {
    char tmp[160];
    snprintf(tmp, sizeof(tmp), "http://%s", url + 8);
    strlcpy(url, tmp, cap);
  }
  size_t len = strlen(url);
  while (len > 8 && url[len - 1] == '/') {
    url[--len] = '\0';
  }
}

static bool readBinaryResponse(HTTPClient& http, uint8_t* dst, size_t cap, size_t& outLen) {
  outLen = 0;
  int totalLen = http.getSize();
  if (totalLen > 0 && (size_t)totalLen > cap) return false;
  WiFiClient* stream = http.getStreamPtr();
  if (!stream) return false;
  uint32_t lastRxMs = millis();
  while (outLen < cap) {
    size_t avail = stream->available();
    if (avail > 0) {
      size_t want = cap - outLen;
      if (avail < want) want = avail;
      if (totalLen > 0 && outLen + want > (size_t)totalLen) {
        want = (size_t)totalLen - outLen;
      }
      int n = stream->readBytes(dst + outLen, want);
      if (n > 0) {
        outLen += (size_t)n;
        lastRxMs = millis();
        if (totalLen > 0 && outLen >= (size_t)totalLen) break;
      }
    } else if (!http.connected() || (millis() - lastRxMs > 8000UL)) {
      break;
    } else {
      vTaskDelay(1);
    }
  }
  if (totalLen > 0 && outLen != (size_t)totalLen) return false;
  return outLen > 0;
}

struct __attribute__((packed)) CloudNvsRecordV3 {
  uint8_t magic;
  uint8_t paired;
  char deviceId[24];
  char deviceToken[65];
  char serverUrl[96];
};

struct __attribute__((packed)) CloudNvsRecordV4 {
  uint8_t magic;
  uint8_t paired;
  char deviceId[24];
  char deviceToken[65];
  char serverUrl[96];
  uint8_t pairPending;
  char pairCode[8];
  char claimSecret[65];
};

struct __attribute__((packed)) CloudNvsRecordV5 {
  uint8_t magic;
  uint8_t paired;
  char deviceId[24];
  char deviceToken[65];
  char serverUrl[96];
  uint8_t pairPending;
  char pairCode[8];
  char claimSecret[65];
  uint8_t cloudEnabled;
};

struct CloudHttpSession {
  // Declared before `http` so `~HTTPClient()` stops the client while `plain` remains valid.
  std::unique_ptr<WiFiClient> plain;
  HTTPClient http;

  bool begin(const char* url) {
    char target[224];
    strlcpy(target, url ? url : "", sizeof(target));
    normalizeHttpUrl(target, sizeof(target));
    http.setTimeout(12000);
    http.setReuse(false);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    plain.reset(new (std::nothrow) WiFiClient());
    if (!plain) return false;
    plain->setTimeout(12000);
    if (!http.begin(*plain, target)) return false;
    http.addHeader("Cache-Control", "no-store");
    return true;
  }

  void close() {
    http.end();
  }
};

static void pairStartEntry(void* arg) {
  static_cast<CloudClient*>(arg)->runPairStartTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}

static void pairPollEntry(void* arg) {
  static_cast<CloudClient*>(arg)->runPairPollTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}

static void heartbeatEntry(void* arg) {
  static_cast<CloudClient*>(arg)->runHeartbeatTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}

static void releaseEntry(void* arg) {
  static_cast<CloudClient*>(arg)->runReleaseTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}
} // namespace

void CloudClient::begin() {
  _bootMs = millis();
  loadConfig();
}

void CloudClient::getSerial(char* out, size_t cap) const {
  if (!out || cap == 0) return;
  uint8_t mac[6] = {0};
  WiFi.macAddress(mac);
  snprintf(out, cap, "SH-%02X%02X%02X", mac[3], mac[4], mac[5]);
}

void CloudClient::setDeviceName(const char* name) {
  char clean[36];
  size_t n = 0;
  if (name) {
    while (*name == ' ' || *name == '\t' || *name == '\r' || *name == '\n') ++name;
    for (const char* p = name; *p != '\0' && n < 32; ++p) {
      unsigned char c = (unsigned char)*p;
      if (c < 0x20 || c == 0x7F) continue;
      clean[n++] = (char)c;
    }
    while (n > 0 && clean[n - 1] == ' ') --n;
  }
  clean[n] = '\0';
  strlcpy(_deviceName, clean, sizeof(_deviceName));
  CloudNameRecord nr;
  memset(&nr, 0, sizeof(nr));
  nr.magic = CLOUD_NAME_MAGIC;
  strlcpy(nr.name, _deviceName, sizeof(nr.name));
  paramStore.saveBlob("cldname", &nr, sizeof(nr));
}

void CloudClient::getDeviceName(char* out, size_t cap) const {
  if (!out || cap == 0) return;
  if (_deviceName[0] != '\0') {
    strlcpy(out, _deviceName, cap);
    return;
  }
  char ser[12] = "";
  getSerial(ser, sizeof(ser));
  const char* suffix = (strncmp(ser, "SH-", 3) == 0) ? ser + 3 : ser;
  snprintf(out, cap, "SmartHeating-%s", suffix);
}

void CloudClient::loadConfig() {
  CloudNameRecord nr;
  memset(&nr, 0, sizeof(nr));
  if (paramStore.loadBlob("cldname", &nr, sizeof(nr)) && nr.magic == CLOUD_NAME_MAGIC) {
    nr.name[sizeof(nr.name) - 1] = '\0';
    strlcpy(_deviceName, nr.name, sizeof(_deviceName));
  }
  CloudNvsRecordV5 rec5;
  memset(&rec5, 0, sizeof(rec5));
  if (paramStore.loadBlob("cloudcfg", &rec5, sizeof(rec5)) && rec5.magic == CLOUD_CFG_MAGIC_V5) {
    _paired = (rec5.paired != 0 && rec5.deviceId[0] != '\0' && rec5.deviceToken[0] != '\0');
    _cloudEnabled = _paired || (rec5.cloudEnabled != 0);
    strlcpy(_deviceId, rec5.deviceId, sizeof(_deviceId));
    strlcpy(_deviceToken, rec5.deviceToken, sizeof(_deviceToken));
    if (strncmp(rec5.serverUrl, "http://", 7) == 0 || strncmp(rec5.serverUrl, "https://", 8) == 0) {
      strlcpy(_serverUrl, rec5.serverUrl, sizeof(_serverUrl));
      normalizeHttpUrl(_serverUrl, sizeof(_serverUrl));
    }
    if (!_paired && _cloudEnabled && rec5.pairPending != 0 && rec5.pairCode[0] != '\0' && rec5.claimSecret[0] != '\0') {
      strlcpy(_pairCode, rec5.pairCode, sizeof(_pairCode));
      strlcpy(_claimSecret, rec5.claimSecret, sizeof(_claimSecret));
      _pairingActive = true;
      _pairExpiresMs = millis() + 3600000UL;
      _lastPairPollMs = 0;
    }
    return;
  }

  CloudNvsRecordV4 rec4;
  memset(&rec4, 0, sizeof(rec4));
  if (paramStore.loadBlob("cloudcfg", &rec4, sizeof(rec4)) && rec4.magic == CLOUD_CFG_MAGIC_V4) {
    _paired = (rec4.paired != 0 && rec4.deviceId[0] != '\0' && rec4.deviceToken[0] != '\0');
    _cloudEnabled = _paired || (rec4.pairPending != 0);
    strlcpy(_deviceId, rec4.deviceId, sizeof(_deviceId));
    strlcpy(_deviceToken, rec4.deviceToken, sizeof(_deviceToken));
    if (strncmp(rec4.serverUrl, "http://", 7) == 0 || strncmp(rec4.serverUrl, "https://", 8) == 0) {
      strlcpy(_serverUrl, rec4.serverUrl, sizeof(_serverUrl));
      normalizeHttpUrl(_serverUrl, sizeof(_serverUrl));
    }
    if (!_paired && rec4.pairPending != 0 && rec4.pairCode[0] != '\0' && rec4.claimSecret[0] != '\0') {
      strlcpy(_pairCode, rec4.pairCode, sizeof(_pairCode));
      strlcpy(_claimSecret, rec4.claimSecret, sizeof(_claimSecret));
      _pairingActive = true;
      _pairExpiresMs = millis() + 3600000UL;
      _lastPairPollMs = 0;
    }
    return;
  }

  CloudNvsRecordV3 rec3;
  memset(&rec3, 0, sizeof(rec3));
  if (paramStore.loadBlob("cloudcfg", &rec3, sizeof(rec3)) && rec3.magic == CLOUD_CFG_MAGIC_V3) {
    _paired = (rec3.paired != 0 && rec3.deviceId[0] != '\0' && rec3.deviceToken[0] != '\0');
    _cloudEnabled = _paired;
    strlcpy(_deviceId, rec3.deviceId, sizeof(_deviceId));
    strlcpy(_deviceToken, rec3.deviceToken, sizeof(_deviceToken));
    if (strncmp(rec3.serverUrl, "http://", 7) == 0 || strncmp(rec3.serverUrl, "https://", 8) == 0) {
      strlcpy(_serverUrl, rec3.serverUrl, sizeof(_serverUrl));
      normalizeHttpUrl(_serverUrl, sizeof(_serverUrl));
    }
  }
}

void CloudClient::saveConfig() {
  CloudNvsRecordV5 rec;
  memset(&rec, 0, sizeof(rec));
  rec.magic = CLOUD_CFG_MAGIC_V5;
  rec.paired = _paired ? 1 : 0;
  rec.cloudEnabled = _cloudEnabled ? 1 : 0;
  strlcpy(rec.deviceId, _deviceId, sizeof(rec.deviceId));
  strlcpy(rec.deviceToken, _deviceToken, sizeof(rec.deviceToken));
  strlcpy(rec.serverUrl, _serverUrl, sizeof(rec.serverUrl));
  if (!_paired && _cloudEnabled && _pairingActive && _pairCode[0] != '\0' && _claimSecret[0] != '\0') {
    rec.pairPending = 1;
    strlcpy(rec.pairCode, _pairCode, sizeof(rec.pairCode));
    strlcpy(rec.claimSecret, _claimSecret, sizeof(rec.claimSecret));
  }
  paramStore.saveBlob("cloudcfg", &rec, sizeof(rec));
}

void CloudClient::setEnabled(bool en) {
  if (_cloudEnabled == en) return;
  _cloudEnabled = en;
  if (!en) {
    _pairingActive = false;
    _persistPair = false;
    _pairCode[0] = '\0';
    _claimSecret[0] = '\0';
  } else {
    _lastAutoAnnounceMs = 0;
  }
  if (_busy) {
    _pendingSave = true;
  } else {
    saveConfig();
  }
}

void CloudClient::flushPendingSave() {
  if (_pendingSave && !_busy) {
    _pendingSave = false;
    saveConfig();
  }
}

void CloudClient::setError(const char* msg) {
  strlcpy(_lastError, msg ? msg : "eroare necunoscuta", sizeof(_lastError));
}

bool CloudClient::startPairing(char* errBuf, size_t errCap, bool allowWhileAp, bool persist) {
  if (_busy) {
    if (errBuf) strlcpy(errBuf, "Cerere cloud in desfasurare", errCap);
    return false;
  }
  if (otaPull.isBusy()) {
    if (errBuf) strlcpy(errBuf, "OTA in desfasurare", errCap);
    return false;
  }
  if (timeAndWeather.isFetching()) {
    if (errBuf) strlcpy(errBuf, "Actualizare meteo in desfasurare, reincearca in 2s", errCap);
    return false;
  }
  if (WiFi.status() != WL_CONNECTED || (!allowWhileAp && wifiIsSoftApActive())) {
    if (errBuf) strlcpy(errBuf, "Wi-Fi neconectat la internet", errCap);
    return false;
  }
  if (!hasCloudHeadroom(allowWhileAp)) {
    if (errBuf) strlcpy(errBuf, "Memorie RAM insuficienta pentru Cloud", errCap);
    return false;
  }

  JsonDocument doc;
  doc["mac"] = WiFi.macAddress();
  char devName[36] = "";
  getDeviceName(devName, sizeof(devName));
  doc["name"] = devName;
  doc["fwVersion"] = APP_VERSION;
  doc["lanIp"] = WiFi.localIP().toString();
  _pendingPayload = "";
  serializeJson(doc, _pendingPayload);

  _cloudEnabled = true;
  _lastError[0] = '\0';
  _pairingActive = false;
  _persistPair = persist;
  _pairCode[0] = '\0';
  _claimSecret[0] = '\0';
  _busy = true;

  if (xTaskCreatePinnedToCore(pairStartEntry, "cld_pstart", 5120, this, 1, nullptr, 0) != pdPASS) {
    _busy = false;
    _pendingPayload = "";
    setError("Eroare pornire task pairing");
    if (errBuf) strlcpy(errBuf, _lastError, errCap);
    return false;
  }
  return true;
}

bool CloudClient::unpair(char* errBuf, size_t errCap) {
  if (_busy) {
    if (errBuf) strlcpy(errBuf, "Cloud ocupat, reincearca in 2s", errCap);
    return false;
  }
  // PB-135: preserve credentials for async encrypted POST /api/device/release before clearing local state
  if (_paired && _deviceId[0] != '\0' && _deviceToken[0] != '\0') {
    strlcpy(_releaseDeviceId, _deviceId, sizeof(_releaseDeviceId));
    strlcpy(_releaseToken, _deviceToken, sizeof(_releaseToken));
    _releasePending = true;
  }
  _cloudEnabled = false;
  _paired = false;
  _pairingActive = false;
  _persistPair = false;
  _pendingSave = false;
  _syncedOnce = false;
  _deviceId[0] = '\0';
  _deviceToken[0] = '\0';
  _pairCode[0] = '\0';
  _claimSecret[0] = '\0';
  _lastError[0] = '\0';
  _pendingPayload = "";
  saveConfig();
  if (_releasePending && WiFi.status() == WL_CONNECTED && !otaPull.isBusy() &&
      !timeAndWeather.isFetching() && hasCloudHeadroom(true)) {
    _busy = true;
    if (xTaskCreatePinnedToCore(releaseEntry, "cld_rel", 5120, this, 1, nullptr, 0) != pdPASS) {
      _busy = false;
    }
  }
  return true;
}

void CloudClient::update() {
  flushPendingSave();

  if (_releasePending && !_busy && !otaPull.isBusy() && !timeAndWeather.isFetching() &&
      WiFi.status() == WL_CONNECTED && hasCloudHeadroom(true)) {
    _busy = true;
    if (xTaskCreatePinnedToCore(releaseEntry, "cld_rel", 5120, this, 1, nullptr, 0) != pdPASS) {
      _busy = false;
    }
  }

  uint32_t now = millis();
  if (_pairingActive && (int32_t)(now - _pairExpiresMs) >= 0) {
    _pairingActive = false;
    _pairCode[0] = '\0';
    _claimSecret[0] = '\0';
    if (_persistPair) _pendingSave = true;
    _persistPair = false;
  }

  if (!_cloudEnabled && !_paired) return;
  if (_busy || otaPull.isBusy() || timeAndWeather.isFetching()) return;
  if (WiFi.status() != WL_CONNECTED || wifiIsSoftApActive()) return;
  if (!hasCloudHeadroom(false)) return;

  if (_pairingActive) {
    const uint32_t pollMs = _persistPair ? CLOUD_PAIR_POLL_MS : CLOUD_AUTO_PAIR_POLL_MS;
    if (_lastPairPollMs == 0 || (now - _lastPairPollMs >= pollMs)) {
      _lastPairPollMs = now;
      JsonDocument doc;
      doc["code"] = _pairCode;
      doc["claimSecret"] = _claimSecret;
      _pendingPayload = "";
      serializeJson(doc, _pendingPayload);
      _busy = true;
      if (xTaskCreatePinnedToCore(pairPollEntry, "cld_ppoll", 5120, this, 1, nullptr, 0) != pdPASS) {
        _busy = false;
        _pendingPayload = "";
      }
    }
    return;
  }

  if (!_paired) {
    if (now - _bootMs < CLOUD_BOOT_DELAY_MS) return;
    if (_lastAutoAnnounceMs == 0 || (now - _lastAutoAnnounceMs >= CLOUD_AUTO_ANNOUNCE_RETRY_MS)) {
      _lastAutoAnnounceMs = now;
      startPairing(nullptr, 0, false, false);
    }
    return;
  }
  if (now - _bootMs < CLOUD_BOOT_DELAY_MS) return;
  if (_lastSyncAttemptMs != 0 && (now - _lastSyncAttemptMs < CLOUD_HEARTBEAT_MS)) return;

  // Assemble JSON snapshots one section at a time on Core 1 to avoid holding 6 Strings simultaneously
  _pendingPayload = String();
  _pendingPayload.reserve(5120);
  _pendingPayload += "{\"fwVersion\":\"";
  _pendingPayload += APP_VERSION;
  _pendingPayload += "\",\"lanIp\":\"";
  _pendingPayload += WiFi.localIP().toString();
  _pendingPayload += "\",\"zones\":";
  { String s = buildZonesJson(); _pendingPayload += s; }
  _pendingPayload += ",\"boilerStatus\":";
  { String s = buildBoilerStatusJson(); _pendingPayload += s; }
  _pendingPayload += ",\"diag\":";
  { String s = buildDiagStatusJson(); _pendingPayload += s; }
  _pendingPayload += ",\"ble\":";
  { String s = buildBleSensorsJson(); _pendingPayload += s; }
  _pendingPayload += ",\"schedule\":";
  { String s = buildScheduleJson(); _pendingPayload += s; }
  _pendingPayload += ",\"ota\":";
  { String s = buildOtaStatusJson(); _pendingPayload += s; }
  _pendingPayload += "}";

  _lastSyncAttemptMs = now;
  _busy = true;
  if (xTaskCreatePinnedToCore(heartbeatEntry, "cld_hb", 5120, this, 1, nullptr, 0) != pdPASS) {
    _busy = false;
    _pendingPayload = "";
    setError("Eroare pornire task heartbeat");
  }
}

void CloudClient::runPairStartTask() {
  static constexpr const char* kPath = "/api/device/pair/start";
  char url[160];
  snprintf(url, sizeof(url), "%s%s", _serverUrl, kPath);

  String reqBody = std::move(_pendingPayload);
  _pendingPayload = String();

  uint8_t devPub[SH_PUB_KEY_LEN];
  uint8_t reqKey[SH_AES_KEY_LEN];
  uint8_t respKey[SH_AES_KEY_LEN];
  if (!shEcdhDerivePairKeys(devPub, reqKey, respKey)) {
    setError("Eroare cripto ECDH pairing");
    _busy = false;
    return;
  }

  size_t plainLen = reqBody.length();
  size_t wireLen = SH_PUB_KEY_LEN + SH_GCM_OVERHEAD + plainLen;
  std::unique_ptr<uint8_t[]> wire(new (std::nothrow) uint8_t[wireLen]);
  bool encOk = wire != nullptr;
  if (encOk) {
    memcpy(wire.get(), devPub, SH_PUB_KEY_LEN);
    encOk = shAes256GcmEncrypt(reqKey,
                               reinterpret_cast<const uint8_t*>(kPath), strlen(kPath),
                               reinterpret_cast<const uint8_t*>(reqBody.c_str()), plainLen,
                               wire.get() + SH_PUB_KEY_LEN);
  }
  reqBody = String();
  memset(reqKey, 0, sizeof(reqKey));
  if (!encOk) {
    memset(respKey, 0, sizeof(respKey));
    setError("Eroare criptare pairing");
    _busy = false;
    return;
  }

  uint8_t respWire[512];
  size_t respWireLen = 0;
  int code = -1;
  {
    CloudHttpSession sess;
    if (!sess.begin(url)) {
      memset(respKey, 0, sizeof(respKey));
      setError("Eroare init HTTP pairing");
      _busy = false;
      return;
    }
    sess.http.addHeader("Content-Type", "application/octet-stream");
    sess.http.addHeader("X-SH-Enc", "ecdh-aes256gcm-v1");
    code = sess.http.POST(wire.get(), wireLen);
    wire.reset();
    if (code == HTTP_CODE_OK) {
      readBinaryResponse(sess.http, respWire, sizeof(respWire), respWireLen);
    }
    sess.close();
  }

  if (code != HTTP_CODE_OK) {
    memset(respKey, 0, sizeof(respKey));
    char msg[64];
    snprintf(msg, sizeof(msg), "Pairing HTTP %d", code);
    setError(msg);
    _busy = false;
    return;
  }

  uint8_t respPlain[512];
  size_t respPlainLen = 0;
  bool decOk = (respWireLen >= SH_GCM_OVERHEAD && respWireLen < sizeof(respPlain)) &&
               shAes256GcmDecrypt(respKey,
                                  reinterpret_cast<const uint8_t*>(kPath), strlen(kPath),
                                  respWire, respWireLen, respPlain, &respPlainLen);
  memset(respKey, 0, sizeof(respKey));
  if (!decOk) {
    setError("Raspuns pairing criptat invalid");
    _busy = false;
    return;
  }
  respPlain[respPlainLen] = '\0';

  JsonDocument doc;
  if (deserializeJson(doc, reinterpret_cast<const char*>(respPlain), respPlainLen)) {
    setError("Raspuns pairing invalid");
    _busy = false;
    return;
  }

  const char* pcode = doc["code"] | "";
  const char* secret = doc["claimSecret"] | "";
  uint32_t expSec = doc["expiresInSec"] | 600;
  if (strlen(pcode) != 6 || strlen(secret) < 16) {
    setError("Cod pairing invalid de la hub");
    _busy = false;
    return;
  }

  strlcpy(_pairCode, pcode, sizeof(_pairCode));
  strlcpy(_claimSecret, secret, sizeof(_claimSecret));
  _pairExpiresMs = millis() + expSec * 1000UL;
  _lastPairPollMs = millis();
  _pairingActive = true;
  _cloudEnabled = true;
  _lastError[0] = '\0';
  if (_persistPair) _pendingSave = true;
  _busy = false;
}

void CloudClient::runPairPollTask() {
  static constexpr const char* kPath = "/api/device/pair/poll";
  char url[160];
  snprintf(url, sizeof(url), "%s%s", _serverUrl, kPath);

  String reqBody = std::move(_pendingPayload);
  _pendingPayload = String();

  uint8_t devPub[SH_PUB_KEY_LEN];
  uint8_t reqKey[SH_AES_KEY_LEN];
  uint8_t respKey[SH_AES_KEY_LEN];
  if (!shEcdhDerivePairKeys(devPub, reqKey, respKey)) {
    _busy = false;
    return;
  }

  size_t plainLen = reqBody.length();
  size_t wireLen = SH_PUB_KEY_LEN + SH_GCM_OVERHEAD + plainLen;
  std::unique_ptr<uint8_t[]> wire(new (std::nothrow) uint8_t[wireLen]);
  bool encOk = wire != nullptr;
  if (encOk) {
    memcpy(wire.get(), devPub, SH_PUB_KEY_LEN);
    encOk = shAes256GcmEncrypt(reqKey,
                               reinterpret_cast<const uint8_t*>(kPath), strlen(kPath),
                               reinterpret_cast<const uint8_t*>(reqBody.c_str()), plainLen,
                               wire.get() + SH_PUB_KEY_LEN);
  }
  reqBody = String();
  memset(reqKey, 0, sizeof(reqKey));
  if (!encOk) {
    memset(respKey, 0, sizeof(respKey));
    _busy = false;
    return;
  }

  uint8_t respWire[512];
  size_t respWireLen = 0;
  int code = -1;
  {
    CloudHttpSession sess;
    if (!sess.begin(url)) {
      memset(respKey, 0, sizeof(respKey));
      _busy = false;
      return;
    }
    sess.http.addHeader("Content-Type", "application/octet-stream");
    sess.http.addHeader("X-SH-Enc", "ecdh-aes256gcm-v1");
    code = sess.http.POST(wire.get(), wireLen);
    wire.reset();
    if (code == HTTP_CODE_OK) {
      readBinaryResponse(sess.http, respWire, sizeof(respWire), respWireLen);
    }
    sess.close();
  }

  if (code != HTTP_CODE_OK) {
    memset(respKey, 0, sizeof(respKey));
    if (code == 400 || code == 403 || code == 404) {
      _pairingActive = false;
      _pairCode[0] = '\0';
      _claimSecret[0] = '\0';
      if (_persistPair) _pendingSave = true;
      _persistPair = false;
    }
    _busy = false;
    return;
  }

  uint8_t respPlain[512];
  size_t respPlainLen = 0;
  bool decOk = (respWireLen >= SH_GCM_OVERHEAD && respWireLen < sizeof(respPlain)) &&
               shAes256GcmDecrypt(respKey,
                                  reinterpret_cast<const uint8_t*>(kPath), strlen(kPath),
                                  respWire, respWireLen, respPlain, &respPlainLen);
  memset(respKey, 0, sizeof(respKey));
  if (!decOk) {
    _busy = false;
    return;
  }
  respPlain[respPlainLen] = '\0';

  JsonDocument doc;
  if (deserializeJson(doc, reinterpret_cast<const char*>(respPlain), respPlainLen)) {
    _busy = false;
    return;
  }

  const char* st = doc["status"] | "";
  if (strcmp(st, "claimed") == 0) {
    const char* devId = doc["deviceId"] | "";
    const char* devTok = doc["deviceToken"] | "";
    if (devId[0] != '\0' && devTok[0] != '\0') {
      strlcpy(_deviceId, devId, sizeof(_deviceId));
      strlcpy(_deviceToken, devTok, sizeof(_deviceToken));
      _paired = true;
      _pairingActive = false;
      _persistPair = false;
      _pairCode[0] = '\0';
      _claimSecret[0] = '\0';
      _lastSyncAttemptMs = 0;  // trigger first heartbeat promptly
      _lastSentSeq = 0;
      _cloudEnabled = true;
      _lastError[0] = '\0';
      _pendingSave = true;
    }
  }
  _busy = false;
}

void CloudClient::runHeartbeatTask() {
  char url[160];
  snprintf(url, sizeof(url), "%s/api/device/heartbeat", _serverUrl);

  String reqBody = std::move(_pendingPayload);
  _pendingPayload = String();

  uint64_t nowEpoch = static_cast<uint64_t>(time(nullptr));
  uint32_t ctr = ++_hbSeqCounter;
  uint64_t seq = (nowEpoch > 1700000000ULL) ? (nowEpoch * 1000ULL + (ctr % 1000ULL)) : ctr;
  if (seq <= _lastSentSeq) seq = _lastSentSeq + 1;
  _lastSentSeq = seq;

  char seqStr[24];
  snprintf(seqStr, sizeof(seqStr), "%llu", (unsigned long long)seq);
  char aad[64];
  int aadLen = snprintf(aad, sizeof(aad), "hb:%s:%s", _deviceId, seqStr);
  if (aadLen <= 0 || (size_t)aadLen >= sizeof(aad)) {
    setError("Eroare AAD heartbeat");
    _busy = false;
    return;
  }

  uint8_t hbKey[SH_AES_KEY_LEN];
  shDeriveHeartbeatKey(_deviceToken, hbKey);

  size_t plainLen = reqBody.length();
  size_t wireLen = SH_GCM_OVERHEAD + plainLen;
  std::unique_ptr<uint8_t[]> wire(new (std::nothrow) uint8_t[wireLen]);
  bool encOk = wire != nullptr &&
               shAes256GcmEncrypt(hbKey,
                                  reinterpret_cast<const uint8_t*>(aad), (size_t)aadLen,
                                  reinterpret_cast<const uint8_t*>(reqBody.c_str()), plainLen,
                                  wire.get());
  reqBody = String();
  memset(hbKey, 0, sizeof(hbKey));
  if (!encOk) {
    setError("Eroare criptare heartbeat");
    _busy = false;
    return;
  }

  int code = -1;
  {
    CloudHttpSession sess;
    if (!sess.begin(url)) {
      setError("Eroare init HTTP heartbeat");
      _busy = false;
      return;
    }
    sess.http.addHeader("Content-Type", "application/octet-stream");
    sess.http.addHeader("X-SH-Enc", "aes256gcm-v1");
    sess.http.addHeader("X-SH-Device", _deviceId);
    sess.http.addHeader("X-SH-Seq", seqStr);
    code = sess.http.POST(wire.get(), wireLen);
    wire.reset();
    sess.close();
  }

  if (code == HTTP_CODE_OK) {
    _syncedOnce = true;
    _lastSyncOkMs = millis();
    _lastError[0] = '\0';
  } else if (code == 401) {
    // Token revoked on hub: stop retrying until re-paired
    _paired = false;
    _pendingSave = true;
    setError("Token cloud revocat (re-asociaza)");
  } else {
    char msg[64];
    snprintf(msg, sizeof(msg), "Cloud sync HTTP %d", code);
    setError(msg);
  }
  _busy = false;
}

void CloudClient::runReleaseTask() {
  char devId[24];
  char devTok[65];
  strlcpy(devId, _releaseDeviceId, sizeof(devId));
  strlcpy(devTok, _releaseToken, sizeof(devTok));
  _releasePending = false;
  _releaseDeviceId[0] = '\0';
  memset(_releaseToken, 0, sizeof(_releaseToken));

  if (devId[0] == '\0' || devTok[0] == '\0') {
    memset(devTok, 0, sizeof(devTok));
    _busy = false;
    return;
  }

  char url[160];
  snprintf(url, sizeof(url), "%s/api/device/release", _serverUrl);

  uint64_t nowEpoch = static_cast<uint64_t>(time(nullptr));
  uint32_t ctr = ++_hbSeqCounter;
  uint64_t seq = (nowEpoch > 1700000000ULL) ? (nowEpoch * 1000ULL + (ctr % 1000ULL)) : ctr;
  if (seq <= _lastSentSeq) seq = _lastSentSeq + 1;
  _lastSentSeq = seq;

  char seqStr[24];
  snprintf(seqStr, sizeof(seqStr), "%llu", (unsigned long long)seq);
  char aad[64];
  int aadLen = snprintf(aad, sizeof(aad), "hb:%s:%s", devId, seqStr);
  if (aadLen <= 0 || (size_t)aadLen >= sizeof(aad)) {
    memset(devTok, 0, sizeof(devTok));
    _busy = false;
    return;
  }

  uint8_t hbKey[SH_AES_KEY_LEN];
  shDeriveHeartbeatKey(devTok, hbKey);
  memset(devTok, 0, sizeof(devTok));

  static constexpr const char kEmptyJson[] = "{}";
  uint8_t wire[SH_GCM_OVERHEAD + sizeof(kEmptyJson) - 1];
  bool encOk = shAes256GcmEncrypt(hbKey,
                                  reinterpret_cast<const uint8_t*>(aad), (size_t)aadLen,
                                  reinterpret_cast<const uint8_t*>(kEmptyJson), sizeof(kEmptyJson) - 1,
                                  wire);
  memset(hbKey, 0, sizeof(hbKey));
  if (!encOk) {
    _busy = false;
    return;
  }

  {
    CloudHttpSession sess;
    if (sess.begin(url)) {
      sess.http.addHeader("Content-Type", "application/octet-stream");
      sess.http.addHeader("X-SH-Enc", "aes256gcm-v1");
      sess.http.addHeader("X-SH-Device", devId);
      sess.http.addHeader("X-SH-Seq", seqStr);
      (void)sess.http.POST(wire, sizeof(wire));
      sess.close();
    }
  }
  _busy = false;
}

void CloudClient::getStatus(CloudStatus& out) const {
  memset(&out, 0, sizeof(out));
  out.enabled = _cloudEnabled;
  out.paired = _paired;
  getSerial(out.serial, sizeof(out.serial));
  strlcpy(out.deviceId, _deviceId, sizeof(out.deviceId));
  strlcpy(out.serverUrl, _serverUrl, sizeof(out.serverUrl));
  out.pairingActive = _pairingActive;
  strlcpy(out.pairCode, _pairCode, sizeof(out.pairCode));
  if (_pairingActive && (int32_t)(_pairExpiresMs - millis()) > 0) {
    out.pairExpiresSec = (_pairExpiresMs - millis()) / 1000UL;
  }
  out.busy = _busy;
  out.syncedOnce = _syncedOnce;
  out.lastSyncSecAgo = _syncedOnce ? ((millis() - _lastSyncOkMs) / 1000UL) : 0;
  strlcpy(out.lastError, _lastError, sizeof(out.lastError));
}
