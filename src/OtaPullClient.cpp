#include "OtaPullClient.h"

extern void shSaveUiVersion(const char* raw);
extern void shInvalidatePageEtag();
#include "App.h"
#include "CloudClient.h"
#include "Maintenance.h"
#include "ParamStore.h"
#include "ShCrypto.h"
#include "TelemetryHistoryManager.h"
#include "ThermalZoneManager.h"
#include "TimeAndWeatherService.h"
#include "Version.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <esp_heap_caps.h>
#include <esp_idf_version.h>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <mbedtls/sha256.h>
#include <memory>
#include <new>
#include <string.h>

OtaPullClient otaPull;
volatile uint32_t g_tlsStackFreeMin = 0;  // FR-10.6: lowest free stack across OTA/Cloud worker tasks

namespace {
constexpr uint8_t OTA_CFG_MAGIC_V1 = 0xA7;
constexpr uint8_t OTA_CFG_MAGIC_V2 = 0xA8;
constexpr uint32_t OTA_BOOT_CHECK_DELAY_MS = 300000UL;    // 5 min after boot
constexpr uint32_t OTA_PANIC_BACKOFF_MS = 3600000UL;      // 1 h backoff after ESP_RST_PANIC (avoid crash loop)
constexpr uint32_t OTA_POLL_INTERVAL_MS = 600000UL;       // 10 min polling so releases appear in 5-10 min
constexpr uint32_t OTA_CRITICAL_RETRY_MS = 1800000UL;    // 30 min backoff after failed/timed-out critical pull
constexpr uint32_t OTA_MIN_FREE_HEAP = 35000UL;           // no TLS record buffers; lightweight mbedTLS crypto
constexpr uint32_t OTA_MIN_FREE_HEAP_8BIT = 30000UL;
constexpr uint32_t OTA_MIN_LARGEST_BLOCK = 16000UL;
constexpr size_t OTA_BUF_SIZE = 1024;

static bool hasOtaHeadroom() {
  return ESP.getFreeHeap() > OTA_MIN_FREE_HEAP &&
         heap_caps_get_free_size(MALLOC_CAP_8BIT) >= OTA_MIN_FREE_HEAP_8BIT &&
         heap_caps_get_largest_free_block(MALLOC_CAP_8BIT) >= OTA_MIN_LARGEST_BLOCK;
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
constexpr const char* UI_FILE_PATH = "/index.html.gz";
constexpr const char* UI_TMP_PATH = "/index.html.gz.tmp";

struct __attribute__((packed)) OtaPullNvsRecordV1 {
  uint8_t magic;
  uint8_t checkEnabled;
  char serverUrl[96];
};

struct __attribute__((packed)) OtaPullNvsRecord {
  uint8_t magic;
  uint8_t checkEnabled;
  char serverUrl[96];
  uint8_t autoInstall;
};

static bool isHex64(const char* s) {
  if (!s || strlen(s) != 64) return false;
  for (size_t i = 0; i < 64; i++) {
    char c = s[i];
    bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
    if (!ok) return false;
  }
  return true;
}

static void shaToHex(const uint8_t hash[32], char out[65]) {
  static const char HEXC[] = "0123456789abcdef";
  for (size_t i = 0; i < 32; i++) {
    out[i * 2] = HEXC[(hash[i] >> 4) & 0x0F];
    out[i * 2 + 1] = HEXC[hash[i] & 0x0F];
  }
  out[64] = '\0';
}

static void shaStarts(mbedtls_sha256_context* ctx) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_starts(ctx, 0);
#else
  mbedtls_sha256_starts_ret(ctx, 0);
#endif
}

static void shaUpdate(mbedtls_sha256_context* ctx, const uint8_t* data, size_t len) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_update(ctx, data, len);
#else
  mbedtls_sha256_update_ret(ctx, data, len);
#endif
}

static void shaFinish(mbedtls_sha256_context* ctx, uint8_t out[32]) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_finish(ctx, out);
#else
  mbedtls_sha256_finish_ret(ctx, out);
#endif
}

static bool computeFileSha256(const char* path, char outHex[65]) {
  File f = LittleFS.open(path, "r");
  if (!f || f.isDirectory()) {
    if (f) f.close();
    return false;
  }
  std::unique_ptr<uint8_t[]> buf(new (std::nothrow) uint8_t[OTA_BUF_SIZE]);
  if (!buf) {
    f.close();
    return false;
  }
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  shaStarts(&ctx);
  while (f.available()) {
    int n = f.read(buf.get(), OTA_BUF_SIZE);
    if (n > 0) shaUpdate(&ctx, buf.get(), (size_t)n);
    vTaskDelay(1);
  }
  f.close();
  uint8_t digest[32];
  shaFinish(&ctx, digest);
  mbedtls_sha256_free(&ctx);
  shaToHex(digest, outHex);
  return true;
}

struct HttpSession {
  // Declared before `http` so `~HTTPClient()` runs `_client->stop()` while `plain` remains valid.
  std::unique_ptr<WiFiClient> plain;
  HTTPClient http;

  bool begin(const char* url) {
    char target[224];
    strlcpy(target, url ? url : "", sizeof(target));
    normalizeHttpUrl(target, sizeof(target));
    http.setTimeout(15000);
    http.setReuse(false);
    http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    plain.reset(new (std::nothrow) WiFiClient());
    if (!plain) return false;
    plain->setTimeout(15);  // WiFiClient::setTimeout takes seconds, not ms
    if (!http.begin(*plain, target)) return false;
    http.addHeader("Cache-Control", "no-store");
    return true;
  }

  void close() {
    http.end();
  }
};

static void checkTaskEntry(void* arg) {
  static_cast<OtaPullClient*>(arg)->runCheckTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}

static void pullTaskEntry(void* arg) {
  static_cast<OtaPullClient*>(arg)->runPullTask();
  uint32_t hw = uxTaskGetStackHighWaterMark(nullptr);
  if (g_tlsStackFreeMin == 0 || hw < g_tlsStackFreeMin) g_tlsStackFreeMin = hw;
  vTaskDelete(nullptr);
}
} // namespace

void OtaPullClient::begin() {
  _bootMs = millis();
  loadConfig();
}

void OtaPullClient::loadConfig() {
  OtaPullNvsRecord rec;
  memset(&rec, 0, sizeof(rec));
  if (paramStore.loadBlob("otacfg", &rec, sizeof(rec)) && rec.magic == OTA_CFG_MAGIC_V2) {
    _checkEnabled = (rec.checkEnabled != 0);
    _autoInstall = (rec.autoInstall != 0);
    if (strncmp(rec.serverUrl, "http://", 7) == 0 || strncmp(rec.serverUrl, "https://", 8) == 0) {
      strlcpy(_serverUrl, rec.serverUrl, sizeof(_serverUrl));
      normalizeHttpUrl(_serverUrl, sizeof(_serverUrl));
    }
    return;
  }
  OtaPullNvsRecordV1 v1;
  memset(&v1, 0, sizeof(v1));
  if (paramStore.loadBlob("otacfg", &v1, sizeof(v1)) && v1.magic == OTA_CFG_MAGIC_V1) {
    _checkEnabled = (v1.checkEnabled != 0);
    _autoInstall = true;
    if (strncmp(v1.serverUrl, "http://", 7) == 0 || strncmp(v1.serverUrl, "https://", 8) == 0) {
      strlcpy(_serverUrl, v1.serverUrl, sizeof(_serverUrl));
      normalizeHttpUrl(_serverUrl, sizeof(_serverUrl));
    }
  }
}

void OtaPullClient::saveConfig() {
  OtaPullNvsRecord rec;
  memset(&rec, 0, sizeof(rec));
  rec.magic = OTA_CFG_MAGIC_V2;
  rec.checkEnabled = _checkEnabled ? 1 : 0;
  rec.autoInstall = _autoInstall ? 1 : 0;
  strlcpy(rec.serverUrl, _serverUrl, sizeof(rec.serverUrl));
  paramStore.saveBlob("otacfg", &rec, sizeof(rec));
}

bool OtaPullClient::setConfig(bool checkEnabled, const char* serverUrl, int8_t autoInstall) {
  bool changed = (_checkEnabled != checkEnabled);
  char nextUrl[sizeof(_serverUrl)];
  strlcpy(nextUrl, _serverUrl, sizeof(nextUrl));
  if (serverUrl && serverUrl[0] != '\0') {
    if (strncmp(serverUrl, "http://", 7) != 0 && strncmp(serverUrl, "https://", 8) != 0) {
      return false;
    }
    size_t len = strlen(serverUrl);
    if (len >= sizeof(nextUrl)) return false;
    strlcpy(nextUrl, serverUrl, sizeof(nextUrl));
    normalizeHttpUrl(nextUrl, sizeof(nextUrl));
    if (strcmp(nextUrl, _serverUrl) != 0) changed = true;
  }
  bool nextAuto = (autoInstall < 0) ? _autoInstall : (autoInstall != 0);
  if (nextAuto != _autoInstall) changed = true;

  strlcpy(_serverUrl, nextUrl, sizeof(_serverUrl));
  _checkEnabled = checkEnabled;
  _autoInstall = nextAuto;
  if (!_checkEnabled && !_busy) {
    _updateAvailable = false;
    _uiOnlyUpdate = false;
    _critical = false;
  }
  if (changed) {
    saveConfig();
  }
  return true;
}

void OtaPullClient::update() {
  uint32_t now = millis();
  // Fail-safe invariant: OTA quiesce must never stay latched once OTA is idle.
  if (!_quiescePending && !_busy && thermalZones.isOtaQuiesced()) {
    thermalZones.setOtaQuiesce(false);
  }
  if (_quiescePending && !_busy) {
    static constexpr uint32_t OTA_QUIESCE_TIMEOUT_MS = 900000UL; // 15 min safety cap
    if (now - _quiesceStartMs >= OTA_QUIESCE_TIMEOUT_MS) {
      _quiescePending = false;
      thermalZones.setOtaQuiesce(false);
      setError("Timeout oprire centrala pentru OTA (posibil anti-inghet activ)");
      return;
    }
    const char* reason = nullptr;
    if (maintenance.canStartOta(&reason) && !cloudClient.isBusy() && !timeAndWeather.isFetching() &&
        WiFi.status() == WL_CONNECTED && hasOtaHeadroom()) {
      _quiescePending = false;
      char err[128] = "";
      if (!triggerPull(err, sizeof(err))) {
        thermalZones.setOtaQuiesce(false);
        setError(err[0] ? err : "Eroare pornire OTA dupa oprirea centralei");
      }
    }
    return;
  }

  if (!_checkEnabled || _busy || cloudClient.isBusy() || timeAndWeather.isFetching()) return;
  if (WiFi.status() != WL_CONNECTED || wifiIsSoftApActive()) return;
  if (!hasOtaHeadroom()) return;

  const bool hasPendingFw = _updateAvailable && shIsNewerVersion(_latestVersion, APP_VERSION);
  const bool hasPendingUi = _uiOnlyUpdate;
  if (hasPendingFw || hasPendingUi) {
    char targetTag[32];
    if (hasPendingFw) {
      snprintf(targetTag, sizeof(targetTag), "fw:%s", _latestVersion);
    } else {
      snprintf(targetTag, sizeof(targetTag), "ui:%s", _uiVersion[0] ? _uiVersion : _latestVersion);
    }
    bool newTarget = (strcmp(_autoAttemptedTag, targetTag) != 0);
    bool cooldownOk = newTarget || (_lastAutoAttemptMs == 0) || (now - _lastAutoAttemptMs >= OTA_CRITICAL_RETRY_MS);
    const char* reason = nullptr;
    bool canStartNow = maintenance.canStartOta(&reason);
    bool timeValid = timeAndWeather.isTimeSynced();
    int localHour = timeValid ? timeAndWeather.getHour() : -1;
    uint32_t criticalAgeMs = (_critical && _criticalDetectedMs != 0) ? (now - _criticalDetectedMs) : 0UL;
    if (shShouldAutoInstallOta(_autoInstall, _critical, hasPendingFw, hasPendingUi, canStartNow,
                               cooldownOk, timeValid, localHour, criticalAgeMs)) {
      strlcpy(_autoAttemptedTag, targetTag, sizeof(_autoAttemptedTag));
      _lastAutoAttemptMs = now;
      char err[128] = "";
      if (!triggerPull(err, sizeof(err))) {
        setError(err[0] ? err : "Eroare pornire OTA automat");
      }
      return;
    }
  }

  if (!_bootCheckDone) {
    uint32_t bootDelay = (esp_reset_reason() == ESP_RST_PANIC) ? OTA_PANIC_BACKOFF_MS : OTA_BOOT_CHECK_DELAY_MS;
    if (now - _bootMs < bootDelay) return;
    _bootCheckDone = true;
    triggerCheck();
    return;
  }
  if (_lastCheckMs != 0 && (now - _lastCheckMs >= OTA_POLL_INTERVAL_MS)) {
    triggerCheck();
  }
}

void OtaPullClient::setError(const char* msg) {
  if (_quiescePending || thermalZones.isOtaQuiesced()) {
    _quiescePending = false;
    thermalZones.setOtaQuiesce(false);
  }
  strlcpy(_lastError, msg ? msg : "unknown error", sizeof(_lastError));
  _state = OtaPullState::Error;
}

bool OtaPullClient::resolveUrl(const char* urlOrPath, char* out, size_t cap) const {
  if (!urlOrPath || !urlOrPath[0]) return false;
  if (strncmp(urlOrPath, "http://", 7) == 0 || strncmp(urlOrPath, "https://", 8) == 0) {
    strlcpy(out, urlOrPath, cap);
    normalizeHttpUrl(out, cap);
    return true;
  }
  if (urlOrPath[0] == '/') {
    snprintf(out, cap, "%s%s", _serverUrl, urlOrPath);
  } else {
    snprintf(out, cap, "%s/%s", _serverUrl, urlOrPath);
  }
  return true;
}

bool OtaPullClient::preflightCheck(char* errBuf, size_t errCap, bool ignoreCloudBusy) const {
  if (_busy) {
    if (errBuf) strlcpy(errBuf, "OTA deja in desfasurare", errCap);
    return false;
  }
  if (!ignoreCloudBusy && cloudClient.isBusy()) {
    if (errBuf) strlcpy(errBuf, "Sincronizare cloud in desfasurare", errCap);
    return false;
  }
  if (timeAndWeather.isFetching()) {
    if (errBuf) strlcpy(errBuf, "Actualizare meteo in desfasurare, reincearca in 2s", errCap);
    return false;
  }
  if (WiFi.status() != WL_CONNECTED) {
    if (errBuf) strlcpy(errBuf, "Wi-Fi neconectat", errCap);
    return false;
  }
  if (!hasOtaHeadroom()) {
    if (errBuf) strlcpy(errBuf, "Memorie RAM insuficienta pentru OTA", errCap);
    return false;
  }
  return true;
}

bool OtaPullClient::preflightPull(char* errBuf, size_t errCap, bool ignoreCloudBusy, bool allowQuiesce) const {
  if (_busy) {
    if (errBuf) strlcpy(errBuf, "OTA deja in desfasurare", errCap);
    return false;
  }
  if (!ignoreCloudBusy && cloudClient.isBusy()) {
    if (errBuf) strlcpy(errBuf, "Sincronizare cloud in desfasurare", errCap);
    return false;
  }
  if (timeAndWeather.isFetching()) {
    if (errBuf) strlcpy(errBuf, "Actualizare meteo in desfasurare, reincearca in 2s", errCap);
    return false;
  }
  if (!allowQuiesce) {
    const char* reason = nullptr;
    if (!maintenance.canStartOta(&reason)) {
      if (errBuf) strlcpy(errBuf, reason ? reason : "Centrala activa sau overrun", errCap);
      return false;
    }
  }
  if (WiFi.status() != WL_CONNECTED) {
    if (errBuf) strlcpy(errBuf, "Wi-Fi neconectat", errCap);
    return false;
  }
  if (!hasOtaHeadroom()) {
    if (errBuf) strlcpy(errBuf, "Memorie RAM insuficienta pentru OTA", errCap);
    return false;
  }
  if (!_serverUrl[0]) {
    if (errBuf) strlcpy(errBuf, "URL server OTA neconfigurat", errCap);
    return false;
  }
  return true;
}

bool OtaPullClient::triggerCheck(char* errBuf, size_t errCap) {
  if (!preflightCheck(errBuf, errCap, false)) return false;
  _busy = true;
  _state = OtaPullState::Checking;
  _lastError[0] = '\0';
  if (xTaskCreatePinnedToCore(checkTaskEntry, "ota_chk", 5120, this, 1, nullptr, 0) != pdPASS) {
    _busy = false;
    setError("Eroare pornire task verificare");
    if (errBuf) strlcpy(errBuf, _lastError, errCap);
    return false;
  }
  return true;
}

bool OtaPullClient::triggerPull(char* errBuf, size_t errCap) {
  if (_busy) {
    if (errBuf) strlcpy(errBuf, "OTA deja in desfasurare", errCap);
    return false;
  }
  if (_quiescePending) {
    return true;
  }
  if (!maintenance.canStartOta(nullptr)) {
    // Request controlled boiler shutdown (respects FR-3 overrun & FR-4 burnerMinRun; FR-16.1 frost still wins)
    if (!preflightPull(errBuf, errCap, false, true)) return false;
    _quiescePending = true;
    _quiesceStartMs = millis();
    _state = OtaPullState::WaitingBoilerOff;
    _progressPct = 0;
    _lastError[0] = '\0';
    thermalZones.setOtaQuiesce(true);
    return true;
  }
  if (!preflightPull(errBuf, errCap, false, false)) return false;
  _abortRequested = false;
  _busy = true;
  _state = OtaPullState::Downloading;
  _progressPct = 0;
  _lastError[0] = '\0';
  if (xTaskCreatePinnedToCore(pullTaskEntry, "ota_pull", 6144, this, 1, nullptr, 0) != pdPASS) {
    _busy = false;
    thermalZones.setOtaQuiesce(false);
    setError("Eroare pornire task OTA");
    if (errBuf) strlcpy(errBuf, _lastError, errCap);
    return false;
  }
  return true;
}

bool OtaPullClient::triggerAbort(char* errBuf, size_t errCap) {
  if (_state == OtaPullState::Rebooting) {
    if (errBuf) strlcpy(errBuf, "Instalarea este in etapa finala si nu mai poate fi anulata", errCap);
    return false;
  }
  if (_quiescePending) {
    _quiescePending = false;
    _abortRequested = false;
    thermalZones.setOtaQuiesce(false);
    _progressPct = 0;
    _state = OtaPullState::Idle;
    strlcpy(_lastError, "Instalare anulata de utilizator", sizeof(_lastError));
    return true;
  }
  if (_busy && _state == OtaPullState::Downloading) {
    _abortRequested = true;
    return true;
  }
  if (errBuf) strlcpy(errBuf, "Nicio instalare activa de anulat", errCap);
  return false;
}

bool OtaPullClient::fetchAndVerifyManifest() {
  char url[160];
  snprintf(url, sizeof(url), "%s/ota/latest.json", _serverUrl);

  String body;
  {
    HttpSession sess;
    if (!sess.begin(url)) {
      setError("Nu pot initializa client HTTP");
      return false;
    }

    int code = sess.http.GET();
    if (code != HTTP_CODE_OK) {
      char msg[64];
      snprintf(msg, sizeof(msg), "Hub raspuns HTTP %d", code);
      sess.close();
      setError(msg);
      _lastCheckMs = millis();
      _hasChecked = true;
      return false;
    }

    body = sess.http.getString();
    sess.close();
  }

  JsonDocument doc;
  DeserializationError jerr = deserializeJson(doc, body);
  if (jerr) {
    setError("Manifest JSON invalid");
    _lastCheckMs = millis();
    _hasChecked = true;
    return false;
  }

  const char* ver = doc["version"] | "";
  const char* fwUrl = doc["fwUrl"] | "";
  const char* fwSha = doc["fwSha256"] | "";
  uint32_t fwSz = doc["fwSize"] | 0;
  const char* uiUrl = doc["uiUrl"] | "";
  const char* uiSha = doc["uiSha256"] | "";
  const char* uiVer = doc["uiVersion"] | "";
  uint32_t uiSz = doc["uiSize"] | 0;
  const char* notes = doc["notes"] | "";
  const char* sig = doc["sig"] | "";
  bool isCrit = doc["critical"] | false;
  const char* critSig = doc["criticalSig"] | "";

  if (!ver[0] || !fwUrl[0] || !isHex64(fwSha)) {
    setError("Manifest incomplet (lipseste version/fwSha256)");
    _lastCheckMs = millis();
    _hasChecked = true;
    return false;
  }

  char canonical[512];
  int canonLen = snprintf(canonical, sizeof(canonical),
                          "sh-ota-v1\n%s\n%s\n%s\n%lu\n%s\n%s\n%lu",
                          ver, fwUrl, fwSha, (unsigned long)fwSz,
                          uiUrl, uiSha, (unsigned long)uiSz);
  if (canonLen <= 0 || (size_t)canonLen >= sizeof(canonical) ||
      !shVerifyOtaManifestSig(reinterpret_cast<const uint8_t*>(canonical), (size_t)canonLen, sig)) {
    setError("Semnatura ECDSA manifest OTA invalida");
    _lastCheckMs = millis();
    _hasChecked = true;
    return false;
  }

  if (isCrit) {
    char critCanon[160];
    int critLen = snprintf(critCanon, sizeof(critCanon), "sh-ota-crit-v1\n%s\n%s\n1", ver, fwSha);
    if (critLen <= 0 || (size_t)critLen >= sizeof(critCanon) ||
        !shVerifyOtaManifestSig(reinterpret_cast<const uint8_t*>(critCanon), (size_t)critLen, critSig)) {
      setError("Semnatura ECDSA critical OTA invalida");
      _lastCheckMs = millis();
      _hasChecked = true;
      return false;
    }
  }

  strlcpy(_latestVersion, ver, sizeof(_latestVersion));
  strlcpy(_fwUrl, fwUrl, sizeof(_fwUrl));
  strlcpy(_fwSha256, fwSha, sizeof(_fwSha256));
  _fwSize = fwSz;
  strlcpy(_uiUrl, uiUrl, sizeof(_uiUrl));
  strlcpy(_uiSha256, uiSha, sizeof(_uiSha256));
  strlcpy(_uiVersion, uiVer, sizeof(_uiVersion));
  _uiSize = uiSz;
  strlcpy(_releaseNotes, notes, sizeof(_releaseNotes));

  _critical = isCrit;
  bool fwNewer = shIsNewerVersion(_latestVersion, APP_VERSION);
  if (isCrit && fwNewer) {
    if (_criticalDetectedMs == 0 || strcmp(_criticalDetectedVer, _latestVersion) != 0) {
      _criticalDetectedMs = millis();
      if (_criticalDetectedMs == 0) _criticalDetectedMs = 1;
      strlcpy(_criticalDetectedVer, _latestVersion, sizeof(_criticalDetectedVer));
    }
  } else {
    _criticalDetectedMs = 0;
    _criticalDetectedVer[0] = '\0';
  }
  bool uiOnly = false;
  if (!fwNewer) {
    bool hasValidUi = (_uiUrl[0] != '\0' && isHex64(_uiSha256));
    bool localUiMatches = false;
    if (hasValidUi && shIsEqualVersion(_latestVersion, APP_VERSION)) {
      char existingSha[65] = "";
      localUiMatches = computeFileSha256(UI_FILE_PATH, existingSha) &&
                       (strcasecmp(existingSha, _uiSha256) == 0);
    }
    uiOnly = shShouldAllowUiOnlyOta(_latestVersion, APP_VERSION, hasValidUi, localUiMatches);
  }
  _uiOnlyUpdate = uiOnly;
  _updateAvailable = fwNewer || uiOnly;
  _lastCheckMs = millis();
  _hasChecked = true;
  return true;
}

void OtaPullClient::runCheckTask() {
  if (fetchAndVerifyManifest()) {
    _lastError[0] = '\0';
    _state = OtaPullState::Idle;
  }
  _busy = false;
}

void OtaPullClient::runPullTask() {
  // Always re-fetch and ECDSA-verify latest.json so a newer Hub release never triggers stale SHA-256 errors
  if (!fetchAndVerifyManifest()) {
    _busy = false;
    return;
  }
  bool fwNewer = shIsNewerVersion(_latestVersion, APP_VERSION);
  if (!_updateAvailable || (!fwNewer && !_uiOnlyUpdate)) {
    setError("Niciun update mai nou disponibil (versiune deja instalata)");
    _busy = false;
    return;
  }
  _progressPct = 5;

  std::unique_ptr<uint8_t[]> buf(new (std::nothrow) uint8_t[OTA_BUF_SIZE]);
  if (!buf) {
    setError("Memorie RAM insuficienta (buf OTA)");
    _busy = false;
    return;
  }

  // 1. Update UI in LittleFS first (if present in manifest and SHA differs from current file)
  if (_uiUrl[0] && isHex64(_uiSha256)) {
    char existingSha[65] = "";
    bool uiMatches = computeFileSha256(UI_FILE_PATH, existingSha) &&
                     (strcasecmp(existingSha, _uiSha256) == 0);
    if (!uiMatches) {
      LittleFS.remove(UI_TMP_PATH);
      size_t freeFs = LittleFS.totalBytes() - LittleFS.usedBytes();
      if (_uiSize > 0 && freeFs < (size_t)_uiSize + 4096U) {
        // Not enough room for two copies on 448 KB LittleFS; remove old UI first (FR-8.5 stub remains active)
        LittleFS.remove(UI_FILE_PATH);
      }

      char uiFullUrl[224];
      resolveUrl(_uiUrl, uiFullUrl, sizeof(uiFullUrl));
      int totalLen = -1;
      size_t written = 0;
      uint8_t digest[32];
      char gotHex[65];

      {
        HttpSession sess;
        if (!sess.begin(uiFullUrl)) {
          setError("Eroare conexiune descarcare UI");
          _busy = false;
          return;
        }
        int code = sess.http.GET();
        if (code != HTTP_CODE_OK) {
          char msg[64];
          snprintf(msg, sizeof(msg), "UI HTTP %d", code);
          sess.close();
          setError(msg);
          _busy = false;
          return;
        }
        totalLen = sess.http.getSize();
        File out = LittleFS.open(UI_TMP_PATH, "w");
        if (!out) {
          sess.close();
          setError("Nu pot scrie UI in LittleFS");
          _busy = false;
          return;
        }

        mbedtls_sha256_context ctx;
        mbedtls_sha256_init(&ctx);
        shaStarts(&ctx);
        WiFiClient* stream = sess.http.getStreamPtr();
        uint32_t lastRxMs = millis();
        while (sess.http.connected() && (totalLen < 0 || (int)written < totalLen)) {
          if (_abortRequested) {
            out.close();
            LittleFS.remove(UI_TMP_PATH);
            mbedtls_sha256_free(&ctx);
            sess.close();
            _abortRequested = false;
            _progressPct = 0;
            thermalZones.setOtaQuiesce(false);
            strlcpy(_lastError, "Instalare anulata de utilizator", sizeof(_lastError));
            _state = OtaPullState::Idle;
            _busy = false;
            return;
          }
          size_t avail = stream->available();
          if (avail > 0) {
            int n = stream->readBytes(buf.get(), avail > OTA_BUF_SIZE ? OTA_BUF_SIZE : avail);
            if (n > 0) {
              if (out.write(buf.get(), (size_t)n) != (size_t)n) {
                out.close();
                LittleFS.remove(UI_TMP_PATH);
                mbedtls_sha256_free(&ctx);
                sess.close();
                setError("Eroare scriere UI (spatiu LittleFS)");
                _busy = false;
                return;
              }
              shaUpdate(&ctx, buf.get(), (size_t)n);
              written += (size_t)n;
              lastRxMs = millis();
              if (totalLen > 0) {
                _progressPct = (uint8_t)((written * 15UL) / (uint32_t)totalLen);
              }
            }
          } else if (millis() - lastRxMs > 12000UL) {
            break;
          }
          vTaskDelay(1);
        }
        out.close();
        sess.close();

        shaFinish(&ctx, digest);
        mbedtls_sha256_free(&ctx);
        shaToHex(digest, gotHex);
      }

      if (_abortRequested) {
        LittleFS.remove(UI_TMP_PATH);
        _abortRequested = false;
        _progressPct = 0;
        thermalZones.setOtaQuiesce(false);
        strlcpy(_lastError, "Instalare anulata de utilizator", sizeof(_lastError));
        _state = OtaPullState::Idle;
        _busy = false;
        return;
      }
      if ((totalLen > 0 && (int)written != totalLen) || strcasecmp(gotHex, _uiSha256) != 0) {
        LittleFS.remove(UI_TMP_PATH);
        setError("UI SHA-256 invalid sau descarcare incompleta");
        _busy = false;
        return;
      }
      LittleFS.remove(UI_FILE_PATH);
      if (!LittleFS.rename(UI_TMP_PATH, UI_FILE_PATH)) {
        LittleFS.remove(UI_TMP_PATH);
        setError("Eroare activare index.html.gz");
        _busy = false;
        return;
      }
      shInvalidatePageEtag();
      if (_uiVersion[0]) {
        shSaveUiVersion(_uiVersion);
      }
    }
  }
  if (!fwNewer) {
    // UI-only OTA completed: no firmware flash or reboot required.
    // Release OTA quiesce so heating resumes immediately.
    thermalZones.setOtaQuiesce(false);
    _updateAvailable = false;
    _uiOnlyUpdate = false;
    _progressPct = 100;
    _lastError[0] = '\0';
    _state = OtaPullState::Idle;
    _busy = false;
    return;
  }
  _progressPct = 15;

  // 2. Stream firmware binary to OTA partition with SHA-256 verification
  char fwFullUrl[224];
  resolveUrl(_fwUrl, fwFullUrl, sizeof(fwFullUrl));
  int totalLen = -1;
  size_t written = 0;
  uint8_t digest[32];
  char gotHex[65];

  {
    HttpSession sess;
    if (!sess.begin(fwFullUrl)) {
      setError("Eroare conexiune descarcare firmware");
      _busy = false;
      return;
    }
    int code = sess.http.GET();
    if (code != HTTP_CODE_OK) {
      char msg[64];
      snprintf(msg, sizeof(msg), "Firmware HTTP %d", code);
      sess.close();
      setError(msg);
      _busy = false;
      return;
    }

    totalLen = sess.http.getSize();
    size_t expectedSize = (totalLen > 0) ? (size_t)totalLen : (size_t)_fwSize;
    if (!Update.begin(expectedSize > 0 ? expectedSize : UPDATE_SIZE_UNKNOWN, U_FLASH)) {
      sess.close();
      setError("Spatiu OTA insuficient (Update.begin)");
      _busy = false;
      return;
    }
    maintenance.noteOtaStarted();
    telemetryHistory.noteShutdown("Pull-OTA");

    mbedtls_sha256_context ctx;
    mbedtls_sha256_init(&ctx);
    shaStarts(&ctx);
    WiFiClient* stream = sess.http.getStreamPtr();
    uint32_t lastRxMs = millis();
    while (sess.http.connected() && (totalLen < 0 || (int)written < totalLen)) {
      if (_abortRequested) {
        Update.abort();
        mbedtls_sha256_free(&ctx);
        sess.close();
        _abortRequested = false;
        _progressPct = 0;
        thermalZones.setOtaQuiesce(false);
        strlcpy(_lastError, "Instalare anulata de utilizator", sizeof(_lastError));
        _state = OtaPullState::Idle;
        _busy = false;
        return;
      }
      size_t avail = stream->available();
      if (avail > 0) {
        int n = stream->readBytes(buf.get(), avail > OTA_BUF_SIZE ? OTA_BUF_SIZE : avail);
        if (n > 0) {
          if (Update.write(buf.get(), (size_t)n) != (size_t)n) {
            Update.abort();
            mbedtls_sha256_free(&ctx);
            sess.close();
            setError("Eroare scriere partitie OTA");
            _busy = false;
            return;
          }
          shaUpdate(&ctx, buf.get(), (size_t)n);
          written += (size_t)n;
          lastRxMs = millis();
          if (expectedSize > 0) {
            uint32_t p = 15UL + (uint32_t)((written * 85ULL) / expectedSize);
            _progressPct = (uint8_t)(p > 99 ? 99 : p);
          }
        }
      } else if (millis() - lastRxMs > 15000UL) {
        break;
      }
      vTaskDelay(1);
    }
    sess.close();

    shaFinish(&ctx, digest);
    mbedtls_sha256_free(&ctx);
    shaToHex(digest, gotHex);
  }

  if ((totalLen > 0 && (int)written != totalLen) ||
      (_fwSize > 0 && written != _fwSize) ||
      strcasecmp(gotHex, _fwSha256) != 0) {
    Update.abort();
    setError("Firmware SHA-256 invalid sau descarcare incompleta");
    _busy = false;
    return;
  }

  if (_abortRequested) {
    Update.abort();
    _abortRequested = false;
    _progressPct = 0;
    thermalZones.setOtaQuiesce(false);
    strlcpy(_lastError, "Instalare anulata de utilizator", sizeof(_lastError));
    _state = OtaPullState::Idle;
    _busy = false;
    return;
  }

  if (!Update.end(true)) {
    setError("Validare Update.end esuata");
    _busy = false;
    return;
  }

  _progressPct = 100;
  _state = OtaPullState::Rebooting;
  _busy = false;
  wifiScheduleReboot(1500);
}

void OtaPullClient::getStatus(OtaPullStatus& out) const {
  memset(&out, 0, sizeof(out));
  strlcpy(out.currentVersion, APP_VERSION, sizeof(out.currentVersion));
  out.checkEnabled = _checkEnabled;
  out.autoInstall = _autoInstall;
  strlcpy(out.serverUrl, _serverUrl, sizeof(out.serverUrl));
  out.state = _state;
  out.progressPct = _progressPct;
  out.updateAvailable = _updateAvailable;
  out.uiOnlyUpdate = _uiOnlyUpdate;
  out.critical = _critical;
  strlcpy(out.latestVersion, _latestVersion, sizeof(out.latestVersion));
  strlcpy(out.latestUiVersion, _uiVersion, sizeof(out.latestUiVersion));
  out.fwSize = _fwSize;
  out.uiSize = _uiSize;
  strlcpy(out.releaseNotes, _releaseNotes, sizeof(out.releaseNotes));
  out.hasChecked = _hasChecked;
  out.lastCheckSecAgo = _hasChecked ? ((millis() - _lastCheckMs) / 1000UL) : 0;
  strlcpy(out.lastError, _lastError, sizeof(out.lastError));

  const char* reason = nullptr;
  out.canStartOta = maintenance.canStartOta(&reason);
  if (reason) strlcpy(out.quietReason, reason, sizeof(out.quietReason));
}
