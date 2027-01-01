#include "WebApiInternal.h"
#include "Commands.h"
#include "WebApiValidators.h"
#include "App.h"
#include "BleSensorScanner.h"
#include "BoilerRadioTrigger.h"
#include "Config.h"
#include "ConfigTransfer.h"
#include "DiagnosticEngine.h"
#include "EventLog.h"
#include "NetworkConsole.h"
#include "ThermalZoneManager.h"
#include "TelemetryHistoryManager.h"
#include "TimeAndWeatherService.h"
#include "Version.h"
#include "FaultInjector.h"
#include "ZoneController.h"
#include "Maintenance.h"
#include "PlantMonitor.h"
#include "HeatUpModel.h"
#include "SolarThrottle.h"
#include "CycleAligner.h"
#include "HumidityComp.h"
#include "SmartWindow.h"
#include "StatusModel.h"
#include "CloudClient.h"
#include "OtaPullClient.h"
#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPUpdateServer.h>
#include <WebServer.h>
#include <WiFi.h>
#include <math.h>
#include <mbedtls/sha256.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <LittleFS.h>
#include <esp_ota_ops.h>
#include <esp_chip_info.h>
#include <nvs.h>

// FR-8.5 / FR-8.6: the page is a gzip file on LittleFS; an embedded stub answers when it is missing or corrupt
static const char PAGE_FILE[] = "/index.html.gz";
static const char PAGE_TMP[] = "/index.html.tmp";
static const char UI_VER_FILE[] = "/ui_version";
static char g_uiVersion[32] = "";
static bool g_uiVersionLoaded = false;
static char g_pageEtag[24] = "";
static bool g_pageEtagValid = false;

void shInvalidatePageEtag() {
  g_pageEtag[0] = '\0';
  g_pageEtagValid = false;
}

static bool ensurePageEtag() {
  if (g_pageEtagValid) return g_pageEtag[0] != '\0';
  g_pageEtag[0] = '\0';
  g_pageEtagValid = true;
  File f = LittleFS.open(PAGE_FILE, "r");
  if (!f || f.isDirectory()) {
    if (f) f.close();
    return false;
  }
  uint8_t buf[512];
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_starts(&ctx, 0);
#else
  mbedtls_sha256_starts_ret(&ctx, 0);
#endif
  while (f.available()) {
    int n = f.read(buf, sizeof(buf));
    if (n > 0) {
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
      mbedtls_sha256_update(&ctx, buf, (size_t)n);
#else
      mbedtls_sha256_update_ret(&ctx, buf, (size_t)n);
#endif
    }
  }
  f.close();
  uint8_t digest[32];
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  mbedtls_sha256_finish(&ctx, digest);
#else
  mbedtls_sha256_finish_ret(&ctx, digest);
#endif
  mbedtls_sha256_free(&ctx);
  static const char kHex[] = "0123456789abcdef";
  g_pageEtag[0] = '"';
  for (int i = 0; i < 8; ++i) {
    g_pageEtag[1 + i * 2] = kHex[(digest[i] >> 4) & 0x0F];
    g_pageEtag[2 + i * 2] = kHex[digest[i] & 0x0F];
  }
  g_pageEtag[17] = '"';
  g_pageEtag[18] = '\0';
  return true;
}

static bool sanitizeUiVersion(const char* raw, char* out, size_t cap) {
  return shSanitizeUiVersion(raw, out, cap);
}

const char* getUiVersion() {
  if (!g_uiVersionLoaded) {
    g_uiVersionLoaded = true;
    strlcpy(g_uiVersion, "unknown", sizeof(g_uiVersion));
    File f = LittleFS.open(UI_VER_FILE, "r");
    if (f) {
      char buf[32] = "";
      size_t r = f.readBytes(buf, sizeof(buf) - 1);
      buf[r] = '\0';
      f.close();
      char clean[32] = "";
      if (sanitizeUiVersion(buf, clean, sizeof(clean))) {
        strlcpy(g_uiVersion, clean, sizeof(g_uiVersion));
      }
    }
  }
  return g_uiVersion;
}

static void saveUiVersion(const char* raw) {
  char clean[32] = "";
  if (!sanitizeUiVersion(raw, clean, sizeof(clean))) return;
  File f = LittleFS.open(UI_VER_FILE, "w");
  if (!f) return;
  f.print(clean);
  f.close();
  strlcpy(g_uiVersion, clean, sizeof(g_uiVersion));
  g_uiVersionLoaded = true;
}

void shSaveUiVersion(const char* raw) {
  saveUiVersion(raw);
}
static const size_t PAGE_MAX_BYTES = 286720;  // FR-8.6 (PB-143): 280 KB budget on 448 KB LittleFS
static const size_t PAGE_MIN_BYTES = 100;
static const size_t FS_FLOOR_BYTES = 24576;  // free LittleFS kept for the gas log, events and history
static const char STUB_HTML[] PROGMEM =
    "<!doctype html><meta charset=utf-8><title>Heating</title><body style=font-family:sans-serif>"
    "<h3>The page is missing</h3><p>The controller keeps heating. Upload the page:</p>"
    "<form method=post action=/api/web/update enctype=multipart/form-data><input type=file name=f><button>Upload</button></form>"
    "<p>Firmware update: <a href=/update>/update</a></p>";

static bool pageFileOk() {
  File f = LittleFS.open(PAGE_FILE, "r");
  if (!f) return false;
  bool ok = f.size() >= PAGE_MIN_BYTES && f.read() == 0x1F && f.read() == 0x8B;
  f.close();
  return ok;
}

void sendCorsHeaders();
bool requireAuth();

bool isWifiPortalClient() {
  return wifiIsSoftApActive() && server.client().localIP() == WiFi.softAPIP();
}

bool requireWifiPortalOrAuth() {
  if (isWifiPortalClient()) return true;
  return requireAuth();
}

void sendCaptiveRedirect() {
  server.sendHeader("Location", String("http://") + WiFi.softAPIP().toString() + "/wifi", true);
  server.send(302, "text/plain", "");
}

void handleRoot() {
  if (isWifiPortalClient()) {
    sendCaptiveRedirect();
    return;
  }
  sendCorsHeaders();
  if (pageFileOk()) {
    server.sendHeader("Cache-Control", "no-cache");
    server.sendHeader("X-Page-Source", "littlefs");
    if (ensurePageEtag()) {
      server.sendHeader("ETag", g_pageEtag);
      if (server.hasHeader("If-None-Match") &&
          shEtagMatches(server.header("If-None-Match").c_str(), g_pageEtag)) {
        server.send(304, "", "");
        return;
      }
    }
    File f = LittleFS.open(PAGE_FILE, "r");
    server.streamFile(f, "text/html; charset=utf-8");  // the .gz name makes the core add Content-Encoding: gzip
    f.close();
    return;
  }
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("X-Page-Source", "stub");
  server.send_P(200, "text/html; charset=utf-8", STUB_HTML);
}

void sendCorsHeaders() {
  if (server.hasHeader("Origin")) {
    String origin = server.header("Origin");
    String host = server.hostHeader();
    if (host.length() > 0 && origin.indexOf(host) >= 0) {
      server.sendHeader("Access-Control-Allow-Origin", origin);
      server.sendHeader("Access-Control-Allow-Credentials", "true");
      server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-SH-Pass, X-Requested-With");
    } else {
      String localIp = WiFi.localIP().toString();
      if (localIp.length() > 0 && origin.indexOf(localIp) >= 0) {
        server.sendHeader("Access-Control-Allow-Origin", origin);
        server.sendHeader("Access-Control-Allow-Credentials", "true");
        server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-SH-Pass, X-Requested-With");
      }
    }
  }
}

bool isCloudLocalRequest() {
  return server.client().remoteIP() == IPAddress(127, 0, 0, 1) &&
         server.hasHeader("X-SH-Cloud-Local") &&
         cloudClient.verifyLocalSecret(server.header("X-SH-Cloud-Local").c_str());
}

bool webAuthOk() {
  if (isCloudLocalRequest()) return true;
  if (!commands.isLanAuthEnabled()) return true;
  if (server.hasHeader("X-SH-Pass") && server.header("X-SH-Pass") == commands.getPass()) {
    return true;
  }
  return server.authenticate(commands.getUser(), commands.getPass());
}

bool requireAuth() {
  if (webAuthOk()) {
    eventLog.setActiveSource(isCloudLocalRequest() ? EVSRC_CLOUD : EVSRC_LOCAL);
    return true;
  }
  sendCorsHeaders();
  // Browser fetch calls send X-Requested-With: return 403 (never 401) so Chrome does not wipe reverse-proxy Basic Auth (nginx)
  if (server.hasHeader("X-Requested-With") || server.hasHeader("X-SH-Pass")) {
    server.send(403, "application/json", F("{\"status\":\"error\",\"authenticated\":false,\"error\":\"auth_required\"}"));
  } else {
    server.send(401, "application/json", F("{\"status\":\"error\",\"authenticated\":false,\"error\":\"auth_required\"}"));
  }
  return false;
}

size_t fsFreeBytes() { return LittleFS.totalBytes() - LittleFS.usedBytes(); }

extern HTTPUpdateServer httpUpdater;

bool parseStrictFloat(const String &s, float &out) {
  return shParseStrictFloat(s.c_str(), out);
}

static File g_upFile;
static int g_upErr = 0;      // 0 = fine so far, else the HTTP code of the refusal
static bool g_upSeen = false;
static size_t g_upBytes = 0;
static size_t g_upOldBytes = 0;
static size_t g_upStartFree = 0;

static void upAbort(int code) {
  g_upErr = code;
  if (g_upFile) g_upFile.close();
  LittleFS.remove(PAGE_TMP);
}

void handleWebUpdateUpload() {
  HTTPUpload &u = server.upload();
  if (u.status == UPLOAD_FILE_START) {
    g_upSeen = true; g_upErr = 0; g_upBytes = 0; g_upOldBytes = 0; g_upStartFree = 0;
    if (g_upFile) g_upFile.close();
    if (!webAuthOk()) { g_upErr = 401; return; }
    if (server.hasHeader("Content-Length")) {
      size_t cl = (size_t)strtoul(server.header("Content-Length").c_str(), nullptr, 10);
      if (cl > PAGE_MAX_BYTES + 1024U) { g_upErr = 413; return; }
    }
    LittleFS.remove(PAGE_TMP);
    File old = LittleFS.open(PAGE_FILE, "r");
    if (old) { g_upOldBytes = old.size(); old.close(); }
    g_upStartFree = fsFreeBytes();
    g_upFile = LittleFS.open(PAGE_TMP, "w");
    if (!g_upFile) g_upErr = 500;
  } else if (u.status == UPLOAD_FILE_WRITE && !g_upErr) {
    if (g_upBytes == 0 && (u.currentSize < 2 || u.buf[0] != 0x1F || u.buf[1] != 0x8B)) {
      upAbort(400);
    } else if (g_upBytes + u.currentSize > PAGE_MAX_BYTES) {
      upAbort(413);
    } else {
      if (g_upBytes == 0 && g_upOldBytes > 0 && g_upStartFree < PAGE_MAX_BYTES) {
        LittleFS.remove(PAGE_FILE);
        shInvalidatePageEtag();
        g_upStartFree = fsFreeBytes();
        g_upOldBytes = 0;
      }
      if (g_upStartFree + g_upOldBytes < FS_FLOOR_BYTES + g_upBytes + u.currentSize) upAbort(507);
      else if (g_upFile.write(u.buf, u.currentSize) != u.currentSize) upAbort(507);
      else g_upBytes += u.currentSize;
    }
  } else if (u.status == UPLOAD_FILE_END && !g_upErr) {
    if (g_upFile) g_upFile.close();
    if (g_upBytes < PAGE_MIN_BYTES) upAbort(400);
    else if (!LittleFS.rename(PAGE_TMP, PAGE_FILE)) upAbort(500);  // replaces the old page in one step
    else shInvalidatePageEtag();
  } else if (u.status == UPLOAD_FILE_ABORTED) {
    upAbort(500);
  }
}

void handleWebUpdateDone() {
  if (!webAuthOk()) { server.requestAuthentication(); g_upSeen = false; return; }
  int code = g_upErr ? g_upErr : (g_upSeen ? 200 : 400);
  g_upSeen = false; g_upErr = 0;
  if (code == 200 && server.hasArg("uiVersion")) {
    saveUiVersion(server.arg("uiVersion").c_str());
  }
  char b[96];
  if (code == 200) snprintf(b, sizeof(b), "{\"status\":\"ok\",\"bytes\":%u,\"fsFree\":%u}", (unsigned)g_upBytes, (unsigned)fsFreeBytes());
  else snprintf(b, sizeof(b), "{\"status\":\"error\",\"code\":%d}", code);
  sendCorsHeaders();
  server.send(code, "application/json", b);
}

void handleWebRemove() {
  if (!webAuthOk()) { server.requestAuthentication(); return; }
  LittleFS.remove(PAGE_FILE);
  LittleFS.remove(UI_VER_FILE);
  shInvalidatePageEtag();
  strlcpy(g_uiVersion, "unknown", sizeof(g_uiVersion));
  g_uiVersionLoaded = true;
  sendCorsHeaders();
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiOn() {
  if (!requireAuth()) return;
  uint32_t waitSec = 0;
  bool isIdempotent = false;

  sendCorsHeaders();

  // If a pending OFF was scheduled, user pressing ON cancels the scheduled shutdown
  if (boilerRadio.getPendingAction() == PENDING_OFF) {
    boilerRadio.cancelPendingAction();
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"ON\",\"pendingCancelled\":true,\"message\":\"Oprirea programata a fost anulata. Cazanul ramane ACTIV.\"}"));
    return;
  }

  // 1. Check idempotency (FR-17.1)
  if (boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) {
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"ON\",\"idempotent\":true}"));
    return;
  }

  // 2. Interlock (FR-2): no boiler ON, queued or not, before a zone valve has been energised for interlockDelay
  if (!thermalZones.boilerOnPermitted()) {
    boilerRadio.noteRefusal(RS_INTERLOCK, 0, true);
    boilerRadio.recordSpamAttempt();  // a rejected manual request counts for DTC-201 (FR-17.5)
    server.send(409, "application/json", F("{\"status\":\"interlock\",\"error\":\"No zone valve has been open for interlockDelay\",\"boiler\":\"OFF\"}"));
    return;
  }

  // 3. Pre-validate against anti-short-cycling guard & RF cooldown (FR-17.2, FR-17.3, FR-17.4)
  uint8_t guardWhy = RS_NONE;
  if (!boilerRadio.canTransmit(true, &waitSec, &isIdempotent, &guardWhy)) {
    boilerRadio.noteRefusal(guardWhy, waitSec, true);
    boilerRadio.recordSpamAttempt();
    // Schedule deferred startup if not already running
    if (!boilerRadio.isLastCommandOn()) {
      boilerRadio.setPendingAction(PENDING_ON);
      String resp = "{\"status\":\"pending\",\"error\":\"Anti-short-cycling guard active\",\"target\":\"ON\",\"waitSec\":" + String(waitSec) +
                    ",\"pending\":true,\"boiler\":\"OFF\",\"message\":\"Pornire programata automat dupa expirarea pauzei minime (" + String(waitSec) + "s)\"}";
      server.send(429, "application/json", resp);
      return;
    }
    String resp = "{\"status\":\"rate_limited\",\"error\":\"Anti-short-cycling guard active\",\"waitSec\":" +
                  String(waitSec) + ",\"boiler\":\"" + (boilerRadio.isLastCommandOn() ? "ON" : "OFF") + "\"}";
    server.send(429, "application/json", resp);
    return;
  }

  blinkLed(1, 40);
  bool success = boilerRadio.sendBoilerOn();
  blinkLed(1, 40);

  if (success) {
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"ON\"}"));
  } else {
    String resp = "{\"status\":\"rate_limited\",\"error\":\"Transmission throttled\",\"waitSec\":" +
                  String(waitSec) + ",\"boiler\":\"" + (boilerRadio.isLastCommandOn() ? "ON" : "OFF") + "\"}";
    server.send(429, "application/json", resp);
  }
}

void handleApiOff() {
  if (!requireAuth()) return;
  // Forcing a stop is always safe; forcing a start is never allowed.
  bool force = server.hasArg("force") && server.arg("force") == "true";
  uint32_t waitSec = 0;
  bool isIdempotent = false;

  sendCorsHeaders();

  // If a pending ON was scheduled, user pressing OFF cancels the scheduled startup
  if (boilerRadio.getPendingAction() == PENDING_ON) {
    boilerRadio.cancelPendingAction();
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"OFF\",\"pendingCancelled\":true,\"message\":\"Pornirea programata a fost anulata.\"}"));
    return;
  }

  // 1. Check idempotency (FR-17.1)
  if (!force && boilerRadio.hasTransmittedOnce() && !boilerRadio.isLastCommandOn()) {
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"OFF\",\"idempotent\":true}"));
    return;
  }

  // 2. Pre-validate against anti-short-cycling guard & RF cooldown (FR-17.2, FR-17.3, FR-17.4)
  uint8_t guardWhy = RS_NONE;
  if (!force && !boilerRadio.canTransmit(false, &waitSec, &isIdempotent, &guardWhy)) {
    boilerRadio.noteRefusal(guardWhy, waitSec, false);
    boilerRadio.recordSpamAttempt();
    // Schedule deferred shutdown: remember command and automatically trigger OFF when cooldown ends!
    if (boilerRadio.isLastCommandOn()) {
      boilerRadio.setPendingAction(PENDING_OFF);
      String resp = "{\"status\":\"pending\",\"error\":\"Anti-short-cycling guard active\",\"target\":\"OFF\",\"waitSec\":" + String(waitSec) +
                    ",\"pending\":true,\"boiler\":\"ON\",\"message\":\"Oprire programata automat dupa expirarea timpului minim de ardere (" + String(waitSec) + "s)\"}";
      server.send(429, "application/json", resp);
      return;
    }
    String resp = "{\"status\":\"rate_limited\",\"error\":\"Anti-short-cycling guard active\",\"waitSec\":" +
                  String(waitSec) + ",\"boiler\":\"" + (boilerRadio.isLastCommandOn() ? "ON" : "OFF") + "\"}";
    server.send(429, "application/json", resp);
    return;
  }

  blinkLed(1, 40);
  bool success = boilerRadio.sendBoilerOff(force);
  blinkLed(1, 40);

  if (success) {
    server.send(200, "application/json", F("{\"status\":\"ok\",\"boiler\":\"OFF\"}"));
  } else {
    String resp = "{\"status\":\"rate_limited\",\"error\":\"Transmission throttled\",\"waitSec\":" +
                  String(waitSec) + ",\"boiler\":\"" + (boilerRadio.isLastCommandOn() ? "ON" : "OFF") + "\"}";
    server.send(429, "application/json", resp);
  }
}

void handleApiBoilerCancelPending() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  boilerRadio.cancelPendingAction();
  String resp = String("{\"status\":\"ok\",\"pendingCancelled\":true,\"boiler\":\"") + (boilerRadio.isLastCommandOn() ? "ON" : "OFF") + "\"}";
  server.send(200, "application/json", resp);
}

static const char* getGasMeterJson() {
  static char j[512];
  float measuredFlow = 0.0f;
  bool haveMeasured = telemetryHistory.gasFlowMeasured(measuredFlow);
  float flameRate = haveMeasured ? measuredFlow : paramStore.getf(Param::GasFlameRate);
  uint32_t lastEpoch = paramStore.state(StateKey::GasMeterBaseEpoch);  // 0 = no reading typed yet (FR-35.1)
  bool haveReading = lastEpoch != 0;
  float lastIndex = (float)paramStore.state(StateKey::GasMeterBaseIndex) / 1000.0f;
  uint32_t baseSec = paramStore.state(StateKey::GasMeterBaseSec);
  uint32_t totalSec = boilerRadio.getRuntimeTotalSec();
  uint32_t elapsedSec = (totalSec >= baseSec) ? (totalSec - baseSec) : 0;
  float gasTodayHeat = ((float)boilerRadio.getRuntimeTodaySec() / 3600.0f) * flameRate;
  float dhwToday = 0.0f, dhwTotal = 0.0f, estDhwSinceLast = 0.0f;
  telemetryHistory.gasDhwFromReadings(flameRate, lastEpoch, dhwToday, dhwTotal, estDhwSinceLast);
  float sinceLastM3 = (elapsedSec / 3600.0f) * flameRate + estDhwSinceLast;
  float currentEstimatedIndex = lastIndex + sinceLastM3;
  float gasToday = gasTodayHeat + dhwToday;
  float gasYesterday = ((float)boilerRadio.getRuntimeYesterdaySec() / 3600.0f) * flameRate;
  float gasThisMonth = ((float)boilerRadio.getRuntimeThisMonthSec() / 3600.0f) * flameRate + dhwToday;
  time_t nowT = time(nullptr);
  if (nowT >= 1700000000) {
    float fromDay = 0.0f;
    if (telemetryHistory.gasDayFromReadings((uint32_t)nowT, totalSec, flameRate, fromDay)) {
      gasToday = fromDay;
      dhwToday = (gasToday > gasTodayHeat) ? (gasToday - gasTodayHeat) : 0.0f;
    }
    float fromYest = 0.0f;
    if (telemetryHistory.gasDayFromReadings((uint32_t)(nowT - 86400UL), totalSec, flameRate, fromYest)) {
      gasYesterday = fromYest;
    }
    float fromReadings = 0.0f;
    if (telemetryHistory.gasMonthFromReadings((uint32_t)nowT, fromReadings)) {
      gasThisMonth = fromReadings + sinceLastM3;
    }
  }

  char lastIdxStr[16], lastTimeStr[16], estIdxStr[16], measFlowStr[16];
  if (haveReading) {
    snprintf(lastIdxStr, sizeof(lastIdxStr), "%.3f", lastIndex);
    snprintf(lastTimeStr, sizeof(lastTimeStr), "%u", (unsigned)lastEpoch);
    snprintf(estIdxStr, sizeof(estIdxStr), "%.3f", currentEstimatedIndex);
  } else {
    strcpy(lastIdxStr, "null");
    strcpy(lastTimeStr, "null");
    strcpy(estIdxStr, "null");
  }
  if (haveMeasured) {
    snprintf(measFlowStr, sizeof(measFlowStr), "%.3f", measuredFlow);
  } else {
    strcpy(measFlowStr, "null");
  }

  snprintf(j, sizeof(j),
           "\"gasMeter\":{\"lastReadingIndex\":%s,\"lastReadingTime\":%s,\"estimatedIndex\":%s,"
           "\"readingCount\":%u,\"gasTodayM3\":%.2f,\"gasTodayHeatM3\":%.2f,\"gasTodayDhwM3\":%.2f,"
           "\"gasYesterdayM3\":%.2f,\"gasThisMonthM3\":%.2f,\"gasDhwTotalM3\":%.2f,"
           "\"gasFlowMeasured\":%s,\"gasFlameRate\":%.2f,\"boilerSetTemp\":%u,\"boilerFlowObserved\":%u,"
           "\"boilerPowerKw\":%u,\"gasPrice\":%.2f},",
           lastIdxStr, lastTimeStr, estIdxStr,
           (unsigned)telemetryHistory.gasReadingCount(),
           gasToday, gasTodayHeat, dhwToday,
           gasYesterday, gasThisMonth, dhwTotal, measFlowStr,
           paramStore.getf(Param::GasFlameRate),
           (unsigned)paramStore.get(Param::BoilerSetTemp),
           (unsigned)paramStore.get(Param::BoilerFlowObserved),
           (unsigned)paramStore.get(Param::BoilerPowerKw),
           paramStore.getf(Param::GasPrice));
  return j;
}

void handleApiBoilerResetRuntime() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  boilerRadio.resetRuntime();
  server.send(200, "application/json", F("{\"status\":\"ok\",\"message\":\"Boiler runtime counters reset to 0\"}"));
}

void handleApiStatus();

// FR-35.1: the only call that writes a reading. dryRun=1 validates and answers, stores nothing (test mode).
void handleApiBoilerGasMeter() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  String idxArg = server.hasArg("index") ? server.arg("index") : String("");
  char* end = nullptr;
  double idx = strtod(idxArg.c_str(), &end);
  if (idxArg.length() == 0 || !end || *end != '\0' || !(idx >= 0.0 && idx <= 999999.9995)) {
    server.send(400, "application/json",
                F("{\"status\":\"error\",\"error\":\"index missing or outside 0 to 999999 (FR-35.1)\"}"));
    return;
  }
  uint32_t now = (uint32_t)time(nullptr);
  uint32_t epoch = now;
  if (server.hasArg("time")) {
    String tArg = server.arg("time");
    char* tEnd = nullptr;
    unsigned long tv = strtoul(tArg.c_str(), &tEnd, 10);
    if (tArg.length() == 0 || !tEnd || *tEnd != '\0' || tv < 1700000000UL || tv > (unsigned long)now) {
      server.send(400, "application/json",
                  F("{\"status\":\"error\",\"error\":\"time must be an epoch in the past (FR-35.1)\"}"));
      return;
    }
    epoch = (uint32_t)tv;
  }
  if (epoch < 1700000000UL) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"clock not set, give time (FR-35.1)\"}"));
    return;
  }
  uint32_t idxMilli = (uint32_t)lround(idx * 1000.0);
  if (server.hasArg("dryRun") && server.arg("dryRun") != "1" && server.arg("dryRun") != "0") {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"dryRun must be 0 or 1\"}"));
    return;
  }
  bool dry = server.hasArg("dryRun") && server.arg("dryRun") == "1";
  bool stored = false;
  if (!dry) {
    // the burner runtime is known only for a reading typed now, not for a back-dated one
    uint32_t runtimeAtReading = (epoch + 120UL >= now) ? boilerRadio.getRuntimeTotalSec() : TelemetryHistoryManager::GAS_NO_RUNTIME;
    if (!telemetryHistory.gasReadingAdd(epoch, idxMilli, runtimeAtReading)) {
      server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"reading not stored\"}"));
      return;
    }
    stored = true;
    // the last reading (by time) is the base of the estimate; an older reading only joins the log
    if (epoch >= paramStore.state(StateKey::GasMeterBaseEpoch)) {
      paramStore.saveState(StateKey::GasMeterBaseIndex, idxMilli);
      paramStore.saveState(StateKey::GasMeterBaseSec, boilerRadio.getRuntimeTotalSec());
      paramStore.saveState(StateKey::GasMeterBaseEpoch, epoch);
    }
    cloudClient.markConfigDirty(0x04);
  }
  char resp[768];
  const char* gm = getGasMeterJson();
  size_t gmLen = strlen(gm);
  char gmClean[512];
  if (gmLen > 0 && gm[gmLen - 1] == ',') {
    strncpy(gmClean, gm, gmLen - 1);
    gmClean[gmLen - 1] = '\0';
  } else {
    strncpy(gmClean, gm, sizeof(gmClean) - 1);
    gmClean[sizeof(gmClean) - 1] = '\0';
  }
  snprintf(resp, sizeof(resp),
           "{\"status\":\"ok\",\"stored\":%s,\"reading\":{\"time\":%u,\"index\":%.3f},%s}",
           stored ? "true" : "false", (unsigned)epoch, (double)idxMilli / 1000.0, gmClean);
  server.send(200, "application/json", resp);
}

struct GasListCtx {
  char buf[512];
  size_t len;
  bool first;
  void flush() {
    if (len > 0) {
      server.sendContent(buf, len);
      len = 0;
    }
  }
  void append(const char* s, size_t n) {
    if (len + n >= sizeof(buf)) flush();
    if (n >= sizeof(buf)) {
      server.sendContent(s, n);
      return;
    }
    memcpy(buf + len, s, n);
    len += n;
  }
};

// FR-35.1: all stored readings, oldest first, streamed with zero String churn (PB-134)
void handleApiGasReadings() {
  sendCorsHeaders();
  server.setContentLength(CONTENT_LENGTH_UNKNOWN);
  server.send(200, "application/json", "");
  GasListCtx ctx;
  ctx.len = 0;
  ctx.first = true;
  char hdr[96];
  int hn = snprintf(hdr, sizeof(hdr), "{\"count\":%u,\"replaced\":%lu,\"readings\":[",
                    (unsigned)telemetryHistory.gasReadingCount(),
                    (unsigned long)telemetryHistory.gasReadingsReplaced());
  if (hn > 0) ctx.append(hdr, (size_t)hn);
  telemetryHistory.gasReadingsForEach(
      [](uint32_t e, uint32_t idx, uint32_t rt, void* p) {
        GasListCtx* c = (GasListCtx*)p;
        char item[96];
        int n;
        if (rt == TelemetryHistoryManager::GAS_NO_RUNTIME) {
          n = snprintf(item, sizeof(item), "%s{\"time\":%lu,\"index\":%.3f,\"runtimeSec\":null}",
                       c->first ? "" : ",", (unsigned long)e, (double)idx / 1000.0);
        } else {
          n = snprintf(item, sizeof(item), "%s{\"time\":%lu,\"index\":%.3f,\"runtimeSec\":%lu}",
                       c->first ? "" : ",", (unsigned long)e, (double)idx / 1000.0, (unsigned long)rt);
        }
        c->first = false;
        if (n > 0) c->append(item, (size_t)n);
      },
      &ctx);
  ctx.append("]}", 2);
  ctx.flush();
  server.sendContent("");
}

void handleApiGasReadingDelete() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("time")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing time\"}"));
    return;
  }
  uint32_t epoch = (uint32_t)strtoul(server.arg("time").c_str(), nullptr, 10);
  if (!telemetryHistory.gasReadingDelete(epoch)) {
    server.send(404, "application/json", F("{\"status\":\"error\",\"error\":\"reading not found or delete failed\"}"));
    return;
  }
  cloudClient.markConfigDirty(0x04);
  server.send(200, "application/json", F("{\"status\":\"ok\",\"deleted\":true}"));
}

void handleApiGasReadingUpdate() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("time") || !server.hasArg("index")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing time or index\"}"));
    return;
  }
  String tArg = server.arg("time");
  char *tEnd = nullptr;
  unsigned long epochUl = strtoul(tArg.c_str(), &tEnd, 10);
  float idxF = 0.0f;
  if (tArg.length() == 0 || !tEnd || *tEnd != '\0' || epochUl < 1700000000UL ||
      !parseStrictFloat(server.arg("index"), idxF) || idxF < 0.0f || idxF > 1000000.0f) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"invalid epoch or index\"}"));
    return;
  }
  uint32_t epoch = (uint32_t)epochUl;
  uint32_t idxMilli = (uint32_t)lroundf(idxF * 1000.0f);
  if (!telemetryHistory.gasReadingUpdate(epoch, idxMilli)) {
    server.send(404, "application/json", F("{\"status\":\"error\",\"error\":\"reading not found or update failed\"}"));
    return;
  }
  cloudClient.markConfigDirty(0x04);
  server.send(200, "application/json", F("{\"status\":\"ok\",\"updated\":true}"));
}

const char *tf(bool v) { return v ? "true" : "false"; }

static void writeZonesJson(JsonOut& o) {
  uint32_t boilerWaitSec = 0;
  boilerRadio.canTransmit(!boilerRadio.isLastCommandOn(), &boilerWaitSec);
  o.put("{\"autoMode\":%s,\"boiler\":\"%s\",\"boilerCooldownSec\":%lu,\"pendingAction\":\"%s\",\"pendingWaitSec\":%lu,",
        tf(thermalZones.isAutoMode()), boilerRadio.isLastCommandOn() ? "ON" : "OFF", (unsigned long)boilerWaitSec,
        boilerRadio.getPendingActionStr(), (unsigned long)boilerWaitSec);
  o.put("\"boilerDemand\":%s,\"actuatorType\":\"%s\",\"pumpEnabled\":%s,\"pumpActive\":%s,\"frostGuardActive\":%s,",
        tf(thermalZones.isBoilerDemanded()), thermalZones.isActuatorNormallyClosed() ? "NC" : "NO",
        tf(thermalZones.isPumpControlEnabled()), tf(thermalZones.isPumpActive()), tf(thermalZones.isFrostProtectionActive()));
  o.put("\"sensorTimeoutSec\":%lu,\"lastAntiSeizeEpoch\":%lu,\"scheduleEnabled\":%s,\"away\":%s,",
        (unsigned long)thermalZones.getSensorTimeoutSec(), (unsigned long)thermalZones.getLastAntiSeizeEpoch(),
        tf(thermalZones.isScheduleEnabled()), tf(thermalZones.isAway()));
  o.put("\"activeLevel\":\"%s\",\"nextLevel\":\"%s\",\"minsToNextSlot\":%ld,\"preHeatActive\":%s,",
        ThermalZoneManager::getLevelName(thermalZones.getActiveLevel()), ThermalZoneManager::getLevelName(thermalZones.getNextLevel()),
        (long)thermalZones.getMinutesToNextSlot(), tf(thermalZones.isPreHeatActive()));
  o.put("\"outdoorTemp\":%.1f,\"outdoorBand\":%u,", (double)timeAndWeather.getOutdoorTemperature(), (unsigned)ZoneController::getOutdoorBand(timeAndWeather.getOutdoorTemperature()));
  o.put("\"boilerRuntime\":{\"totalSec\":%lu,\"todaySec\":%lu,\"yesterdaySec\":%lu,\"thisMonthSec\":%lu,\"lastMonthSec\":%lu,\"currentBurnSec\":%lu},\"zones\":[",
        (unsigned long)boilerRadio.getRuntimeTotalSec(), (unsigned long)boilerRadio.getRuntimeTodaySec(),
        (unsigned long)boilerRadio.getRuntimeYesterdaySec(), (unsigned long)boilerRadio.getRuntimeThisMonthSec(),
        (unsigned long)boilerRadio.getRuntimeLastMonthSec(), (unsigned long)boilerRadio.getCurrentFlameDurationSec());

  for (size_t i = 0; i < thermalZones.getZoneCount(); i++) {
    const ThermalZoneConfig &cfg = thermalZones.getConfig(i);
    const ThermalZoneStatus &st = thermalZones.getStatus(i);
    uint32_t openSec = 0;
    if (st.relayEngaged) {
      if (st.stateChangedMs > 0 && millis() >= st.stateChangedMs) {
        openSec = (millis() - st.stateChangedMs) / 1000;
        if (openSec > 120) openSec = 120;
      } else {
        openSec = 120;
      }
    } else {
      // Linear cooling contraction: 120s -> 0s
      if (st.stateChangedMs > 0 && millis() >= st.stateChangedMs) {
        uint32_t offElapsed = (millis() - st.stateChangedMs) / 1000;
        openSec = offElapsed < 120 ? 120 - offElapsed : 0;
      }
    }
    o.put("%s{\"id\":%d,\"name\":\"%s\",\"sensor\":\"%s\",\"sensorMac\":\"%s\",\"relayPin\":%d,",
          i > 0 ? "," : "", (int)cfg.id, cfg.name, cfg.sensorName, cfg.sensorMac, (int)cfg.relayPin);
    o.put("\"targetTemp\":%.1f,\"effectiveTarget\":%.1f,\"scheduleTarget\":%.1f,\"isBoost\":%s,\"hysteresis\":%.2f,\"enabled\":%s,",
          (double)cfg.targetTemp, (double)thermalZones.getEffectiveTargetTemp(i), (double)thermalZones.getScheduleTargetTemp(i),
          tf(thermalZones.isBoost(i)), (double)thermalZones.getHysteresis(), tf(cfg.enabled));
    o.put("\"currentTemp\":%.1f,\"sensorValid\":%s,\"sensorFault\":%s,\"frostActive\":%s,\"windowPauseActive\":%s,\"windowDetected\":%s,",
          (double)st.currentTemp, tf(st.sensorValid), tf(st.sensorFault), tf(st.frostActive), tf(thermalZones.isWindowPauseActive(i)), tf(thermalZones.isWindowDetected(i)));
    o.put("\"windowPauseRemainingSec\":%lu,\"windowDropThreshold\":%.1f,\"lastWindowEpoch\":%lu,\"lastWindowDurationSec\":%lu,",
          (unsigned long)thermalZones.getWindowPauseRemainingSec(i), (double)thermalZones.getWindowThreshold(),
          (unsigned long)thermalZones.getWindowLastDetectionEpoch(i), (unsigned long)thermalZones.getWindowLastDetectionDurationSec(i));
    const char* ctrlModeStr = (cfg.controlMode == ZONE_CTRL_MONITOR)
        ? "monitor"
        : (cfg.controlMode == ZONE_CTRL_BYPASS ? "bypass" : "valve");
    o.put("\"demand\":%s,\"relayEngaged\":%s,\"openSec\":%lu,\"isManualHold\":%s,\"duty\":%.2f,\"dutyPct\":%d,\"onTimeSec\":%lu,\"cycleElapsedSec\":%lu,\"learnedDuty\":%.1f,\"tempOffset\":%.1f,\"solarGain\":%s,\"circuits\":%u,\"humidityComp\":%s,\"heatingType\":%u,\"heatingTypeStr\":\"%s\",\"controlMode\":%u,\"controlModeStr\":\"%s\",\"bypassNeedsPump\":%s,",
          tf(st.demand), tf(st.relayEngaged), (unsigned long)openSec, tf(st.isManualHold), (double)thermalZones.getDuty(i), (int)(thermalZones.getDuty(i) * 100),
          (unsigned long)(thermalZones.getZoneOnMs(i) / 1000),
          (unsigned long)(zoneController.getCycleElapsedMs(i, millis()) / 1000),
          (double)thermalZones.getLearnedDutyPct(i), (double)cfg.tempOffset, tf(cfg.solarGain), (unsigned)cfg.circuits, tf(cfg.humidityComp),
          (unsigned)cfg.heatingType, cfg.heatingType == 0 ? "floor" : "radiators",
          (unsigned)cfg.controlMode, ctrlModeStr, tf(cfg.bypassNeedsPump));
    o.put("\"runtimeTodaySec\":%lu,\"runtimeYesterdaySec\":%lu,\"state\":\"%s\"}",
          (unsigned long)thermalZones.getZoneRuntimeTodaySec(i), (unsigned long)thermalZones.getZoneRuntimeYesterdaySec(i),
          thermalZones.getStateCode(i));
  }
  o.put("]}");
}

void handleApiZones() {
  JsonOut o;
  writeZonesJson(o);
  o.end();
}

String buildZonesJson() {
  String out;
  JsonOut o(&out, 1536);
  writeZonesJson(o);
  o.end();
  return out;
}

void handleApiZoneSetpoint() {
  if (!server.hasArg("id") || !server.hasArg("target")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameters (id and target)\"}"));
    return;
  }
  int idVal = server.arg("id").toInt();
  size_t idx = (idVal >= 1 && idVal <= (int)thermalZones.getZoneCount())
                   ? (size_t)(idVal - 1)
                   : (size_t)idVal;
  if (idx >= thermalZones.getZoneCount()) {
    server.send(400, "application/json",
                F("{\"error\":\"Invalid zone index\"}"));
    return;
  }
  float target = 0.0f;
  sendCorsHeaders();
  if (!parseStrictFloat(server.arg("target"), target) || target < 5.0f || target > TARGET_MAX_C) {
    server.send(400, "application/json", F("{\"error\":\"Invalid target temperature (5.0 to 28.0 C)\"}"));
    return;
  }
  if (!thermalZones.setTargetTemperatureChecked(idx, target)) {  // FR-1.2: boost limits for every source
    server.send(400, "application/json", F("{\"error\":\"A boost is 0.1 to 2.0 C above the schedule level in 0.1 C steps\"}"));
    return;
  }
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiZoneHoldClear() {
  if (!server.hasArg("id")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameter (id)\"}"));
    return;
  }
  int idVal = server.arg("id").toInt();
  size_t idx = (idVal >= 1 && idVal <= (int)thermalZones.getZoneCount())
                   ? (size_t)(idVal - 1)
                   : (size_t)idVal;
  if (idx < thermalZones.getZoneCount()) {
    thermalZones.clearManualHold(idx);
    sendCorsHeaders();
    server.send(200, "application/json", F("{\"status\":\"ok\"}"));
  } else {
    server.send(404, "application/json", F("{\"error\":\"Zone not found\"}"));
  }
}

void handleApiZoneWindowClear() {
  sendCorsHeaders();
  if (!server.hasArg("id")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameter (id)\"}"));
    return;
  }
  String idStr = server.arg("id");
  if (idStr.equalsIgnoreCase("all")) {
    for (size_t i = 0; i < thermalZones.getZoneCount(); i++) {
      thermalZones.clearWindowPause(i);
    }
    server.send(200, "application/json", F("{\"status\":\"ok\",\"cleared\":\"all\"}"));
    return;
  }
  int idVal = idStr.toInt();
  size_t idx = (idVal >= 1 && idVal <= (int)thermalZones.getZoneCount())
                   ? (size_t)(idVal - 1)
                   : (size_t)idVal;
  if (idx < thermalZones.getZoneCount()) {
    bool cleared = thermalZones.clearWindowPause(idx);
    server.send(200, "application/json",
                cleared ? F("{\"status\":\"ok\"}")
                        : F("{\"status\":\"noop\",\"message\":\"Window pause was not active\"}"));
  } else {
    server.send(404, "application/json", F("{\"error\":\"Zone not found\"}"));
  }
}

void handleApiZoneWindowThreshold() {
  sendCorsHeaders();
  if (!server.hasArg("threshold")) {
    server.send(400, "application/json", F("{\"error\":\"Missing parameter threshold\"}"));
    return;
  }
  // One global `windowThreshold` for all zones (FR-40); a zone id, if sent, is ignored.
  if (!thermalZones.setWindowThreshold(server.arg("threshold").toFloat())) {
    server.send(400, "application/json",
                F("{\"error\":\"windowThreshold out of range (requirements \u00a76: 0.2 to 2.0 C)\"}"));
    return;
  }
  server.send(200, "application/json",
              String("{\"status\":\"ok\",\"windowThreshold\":") + String(thermalZones.getWindowThreshold(), 1) + "}");
}

void sendSetupError(const String &message);

void handleApiZoneToggle() {
  if (!server.hasArg("id")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameter (id)\"}"));
    return;
  }
  int idVal = server.arg("id").toInt();
  size_t idx = (idVal >= 1 && idVal <= (int)thermalZones.getZoneCount())
                   ? (size_t)(idVal - 1)
                   : (size_t)idVal;
  if (idx < thermalZones.getZoneCount()) {
    const ThermalZoneConfig &cfg = thermalZones.getConfig(idx);
    bool current = cfg.enabled;
    // FR-11.3: on only with a sensor; FR-3: not off while the valve is energised (no overrun hold before step 4)
    if (!current && strlen(cfg.sensorMac) == 0 && strlen(cfg.sensorName) == 0) {
      sendSetupError("A zone is switched on only with a sensor");
      return;
    }
    if (current && thermalZones.getStatus(idx).relayEngaged) {
      sendSetupError("Valve is open; switch the zone off once the valve is closed");
      return;
    }
    thermalZones.setZoneEnabled(idx, !current);
    sendCorsHeaders();
    server.send(200, "application/json", F("{\"status\":\"ok\"}"));
  } else {
    server.send(404, "application/json", F("{\"error\":\"Zone not found\"}"));
  }
}

void handleApiZoneRelayTest() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (thermalZones.isAutoMode()) {
    server.send(409, "application/json", F("{\"status\":\"error\",\"error\":\"manual_mode_required\"}"));
    return;
  }
  if (!server.hasArg("id") && !server.hasArg("zone")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing zone id\"}"));
    return;
  }
  int idVal = server.hasArg("id") ? server.arg("id").toInt() : server.arg("zone").toInt();
  size_t idx = (idVal >= 1 && idVal <= (int)thermalZones.getZoneCount())
                   ? (size_t)(idVal - 1)
                   : (size_t)idVal;
  if (idx >= thermalZones.getZoneCount()) {
    server.send(404, "application/json", F("{\"status\":\"error\",\"error\":\"zone_not_found\"}"));
    return;
  }
  bool on = !thermalZones.getStatus(idx).relayEngaged;
  if (server.hasArg("state")) {
    String s = server.arg("state");
    s.toLowerCase();
    on = (s == "on" || s == "1" || s == "true");
  }
  bool keptOpen = false;
  if (!thermalZones.setRelayTest(idx, on, 600000UL, &keptOpen)) {
    server.send(409, "application/json", F("{\"status\":\"error\",\"error\":\"manual_mode_required\"}"));
    return;
  }
  JsonOut o;
  o.put("{\"status\":\"ok\",\"zone\":%u,\"relayEngaged\":%s,\"heldOpen\":%s,\"remainingSec\":%lu,\"autoOffSec\":600}",
        (unsigned)thermalZones.getConfig(idx).id,
        tf(thermalZones.getStatus(idx).relayEngaged),
        tf(keptOpen),
        (unsigned long)thermalZones.getRelayTestRemainingSec(idx));
  o.end();
}

void handleApiSeason() {
  String m = server.arg("mode");
  m.toLowerCase();
  sendCorsHeaders();
  if (m != "auto" && m != "on" && m != "off") {
    server.send(400, "application/json", F("{\"error\":\"mode must be auto, on or off\"}"));
    return;
  }
  thermalZones.setSeasonMode(m == "auto" ? 0 : m == "on" ? 1 : 2);
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiMode() {
  if (!server.hasArg("mode")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameter (mode)\"}"));
    return;
  }
  String m = server.arg("mode");
  m.toLowerCase();
  if (m == "auto") {
    thermalZones.setAutoMode(true);
  } else if (m == "manual") {
    if (!requireAuth()) return;
    thermalZones.setAutoMode(false);
  }
  sendCorsHeaders();
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiZoneSensor() {
  if (!requireAuth()) return;
  if (!server.hasArg("id") || !server.hasArg("sensor")) {
    server.send(400, "application/json",
                F("{\"error\":\"Missing parameters (id and sensor)\"}"));
    return;
  }
  size_t id = server.arg("id").toInt();
  String sensorName = server.arg("sensor");
  if (id < thermalZones.getZoneCount()) {
    thermalZones.setSensorName(id, sensorName.c_str());
    sendCorsHeaders();
    server.send(200, "application/json", F("{\"status\":\"ok\"}"));
  } else {
    server.send(404, "application/json", F("{\"error\":\"Zone not found\"}"));
  }
}

void handleApiBleBatteryHistory() {
  sendCorsHeaders();
  telemetryHistory.streamBleBatteryHistoryJson(server);
}

static void writeBleSensorsJson(JsonOut& o) {
  if (!bleScanner.isSearching()) bleScanner.prune();
  size_t count = bleScanner.getSensorCount();
  size_t validCount = 0;
  for (size_t i = 0; i < count; i++) {
    if (bleScanner.getSensorSlot(i)) validCount++;
  }
  o.put("{\"scanning\":%s,\"searching\":%s,\"searchRemainingSec\":%lu,\"count\":%u,\"sensors\":[",
        tf(bleScanner.isScanning()), tf(bleScanner.isSearching()),
        (unsigned long)bleScanner.searchRemainingSec(), (unsigned)validCount);
  size_t written = 0;
  uint32_t nowMs = millis();
  for (size_t i = 0; i < count; i++) {
    const BleSensorData *s = bleScanner.getSensorSlot(i);
    if (!s)
      continue;
    uint32_t refMs = s->valid ? s->lastSeenMs : s->lastAdvMs;
    uint32_t ageSec = refMs ? ((nowMs - refMs) / 1000UL) : 0UL;
    double tempOut = s->valid ? (double)s->temperature : 0.0;
    o.put("%s{\"name\":\"%s\",\"mac\":\"%s\",\"temp\":%.2f,\"hum\":%.1f,\"bat\":%d,\"rssi\":%d,\"packets\":%lu,"
          "\"source\":\"%s\",\"ageSec\":%lu,\"valid\":%s,\"protocol\":\"%s\",\"productId\":%u,"
          "\"model\":\"%s\",\"encrypted\":%s,\"hasKey\":%s,\"decryptFail\":%s}",
          written > 0 ? "," : "", s->name, s->mac, tempOut, (double)s->humidity, (int)s->battery, (int)s->rssi,
          (unsigned long)s->packetCount, bleScanner.getSourceStr(s->source), (unsigned long)ageSec,
          tf(s->valid), BleSensorScanner::getProtocolStr(s->protocol), (unsigned)s->productId,
          BleSensorScanner::getModelStr(s->protocol, s->productId),
          tf(s->encrypted), tf(s->hasBindKey), tf(s->decryptFail));
    written++;
  }
  o.put("]}");
}

void handleApiBleSensors() {
  JsonOut o;
  writeBleSensorsJson(o);
  o.end();
}

static void writeBleBindkeysJson(JsonOut &o) {
  size_t n = bleScanner.getBindKeyCount();
  o.put("{\"count\":%u,\"max\":%u,\"keys\":[", (unsigned)n, (unsigned)BLE_MAX_BINDKEYS);
  size_t written = 0;
  for (size_t i = 0; i < n; i++) {
    char macBuf[18];
    if (!bleScanner.getBindKeyMac(i, macBuf, sizeof(macBuf))) continue;
    o.put("%s\"%s\"", written > 0 ? "," : "", macBuf);
    written++;
  }
  o.put("]}");
}

String buildBleBindkeysJson() {
  String out;
  JsonOut o(&out, 256);
  writeBleBindkeysJson(o);
  o.end();
  return out;
}

void handleApiBleBindkeysGet() {
  JsonOut o;
  writeBleBindkeysJson(o);
  o.end();
}

bool validHexKey32(const String &s) {
  return shValidHexKey32(s.c_str());
}

void handleApiBleBindkeyPost() {
  if (!requireAuth()) return;
  sendCorsHeaders();

  // Batch JSON mode: {"AA:BB:CC:DD:EE:FF": "32hex", ...}
  if (server.hasArg("plain")) {
    String body = server.arg("plain");
    body.trim();
    if (body.startsWith("{")) {
      JsonDocument doc;
      DeserializationError err = deserializeJson(doc, body);
      if (err || !doc.is<JsonObject>()) {
        server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"invalid JSON object\"}"));
        return;
      }
      size_t imported = 0, skipped = 0;
      for (JsonPairConst kv : doc.as<JsonObjectConst>()) {
        String mac = String(kv.key().c_str());
        mac.trim();
        mac.toUpperCase();
        String key = kv.value().is<const char*>() ? String(kv.value().as<const char*>()) : String("");
        key.trim();
        if (mac.length() != 17 || !validHexKey32(key)) {
          skipped++;
          continue;
        }
        if (bleScanner.setBindKey(mac.c_str(), key.c_str())) {
          imported++;
        } else {
          skipped++;
        }
      }
      if (imported > 0) bleScanner.startSearch();
      JsonOut o;
      o.put("{\"status\":\"ok\",\"imported\":%u,\"skipped\":%u,\"total\":%u}",
            (unsigned)imported, (unsigned)skipped, (unsigned)bleScanner.getBindKeyCount());
      o.end();
      return;
    }
  }

  // Single form/query mode: mac=AA:BB:...&key=32hex (empty key removes)
  String mac = server.hasArg("mac") ? server.arg("mac") : String("");
  mac.trim();
  mac.toUpperCase();
  String key = server.hasArg("key") ? server.arg("key") : String("");
  key.trim();
  if (mac.length() != 17) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Invalid MAC (expected AA:BB:CC:DD:EE:FF)\"}"));
    return;
  }
  for (size_t i = 0; i < 17; i++) {
    char c = mac[i];
    if (i % 3 == 2 ? c != ':' : !isxdigit((unsigned char)c)) {
      server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Invalid MAC format\"}"));
      return;
    }
  }

  if (key.length() == 0) {
    bleScanner.removeBindKey(mac.c_str());
    JsonOut o;
    o.put("{\"status\":\"ok\",\"mac\":\"%s\",\"configured\":false,\"total\":%u}",
          mac.c_str(), (unsigned)bleScanner.getBindKeyCount());
    o.end();
    return;
  }

  if (!validHexKey32(key)) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Bindkey must be exactly 32 hex characters\"}"));
    return;
  }

  if (!bleScanner.setBindKey(mac.c_str(), key.c_str())) {
    server.send(409, "application/json", F("{\"status\":\"error\",\"error\":\"Bindkey store full (max 12)\"}"));
    return;
  }
  bleScanner.startSearch();
  JsonOut o;
  o.put("{\"status\":\"ok\",\"mac\":\"%s\",\"configured\":true,\"total\":%u}",
        mac.c_str(), (unsigned)bleScanner.getBindKeyCount());
  o.end();
}

String buildBleSensorsJson() {
  String out;
  JsonOut o(&out, 512);
  writeBleSensorsJson(o);
  o.end();
  return out;
}

void handleApiSetupLocation() {
  sendCorsHeaders();
  if (server.method() == HTTP_POST) {
    if (!timeAndWeather.setLocation(server.arg("coords").c_str())) {
      server.send(400, "application/json",
                  F("{\"status\":\"error\",\"message\":\"Use coords=lat,lon (-90..90, -180..180)\"}"));
      return;
    }
    timeAndWeather.forceWeatherUpdate();
    paramStore.flushAdminBackup();
  }
  server.send(200, "application/json",
              String("{\"coords\":\"") + timeAndWeather.getLocation() + "\"}");
}

void handleApiSetupDiscoveredSensors() {
  if (!bleScanner.isSearching()) bleScanner.prune();  // FR-11.6: right after a zone was deleted or re-mapped
  String json;
  json.reserve(1536);
  json = "{\"active\":" + String(bleScanner.isSearching() ? "true" : "false") +
         ",\"remainingSec\":" + String(bleScanner.searchRemainingSec()) + ",\"sensors\":[";
  size_t count = bleScanner.getSensorCount();
  size_t written = 0;
  for (size_t i = 0; i < count; i++) {
    const BleSensorData *s = bleScanner.getSensorSlot(i);
    if (!s)
      continue;
    if (written > 0)
      json += ",";
    uint32_t refMs = s->valid ? s->lastSeenMs : s->lastAdvMs;
    uint32_t ageSec = refMs ? ((millis() - refMs) / 1000UL) : 0UL;
    json += "{";
    json += "\"mac\":\"" + String(s->mac) + "\",";
    json += "\"name\":\"" + String(s->name) + "\",";
    json += "\"temp\":" + String(s->valid ? s->temperature : 0.0f, 1) + ",";
    json += "\"hum\":" + String(s->humidity, 1) + ",";
    json += "\"bat\":" + String(s->battery) + ",";
    json += "\"rssi\":" + String(s->rssi) + ",";
    json += "\"ageSec\":" + String(ageSec) + ",";
    json += "\"valid\":" + String(s->valid ? "true" : "false") + ",";
    json += "\"protocol\":\"" + String(BleSensorScanner::getProtocolStr(s->protocol)) + "\",";
    json += "\"productId\":" + String((unsigned)s->productId) + ",";
    json += "\"model\":\"" + String(BleSensorScanner::getModelStr(s->protocol, s->productId)) + "\",";
    json += "\"encrypted\":" + String(s->encrypted ? "true" : "false") + ",";
    json += "\"hasKey\":" + String(s->hasBindKey ? "true" : "false") + ",";
    json += "\"decryptFail\":" + String(s->decryptFail ? "true" : "false") + ",";
    int zoneNumber = 0;  // 1-based number of the zone that uses this sensor, 0 = none (FR-11.5)
    for (size_t z = 0; z < thermalZones.getZoneCount(); z++) {
      const ThermalZoneConfig &zc = thermalZones.getConfig(z);
      if ((zc.sensorMac[0] && strcasecmp(zc.sensorMac, s->mac) == 0) ||
          (zc.sensorName[0] && strcasecmp(zc.sensorName, s->name) == 0)) {
        zoneNumber = (int)z + 1;
        break;
      }
    }
    json += "\"zone\":" + String(zoneNumber);
    json += "}";
    written++;
  }
  json += "]}";
  sendCorsHeaders();
  server.send(200, "application/json", json);
}

void sendSetupError(const String &message) {
  sendCorsHeaders();
  server.send(400, "application/json",
              "{\"status\":\"error\",\"message\":\"" + message + "; nothing changed\"}");
}

// Printable text that fits the record and cannot break the JSON it is written into
bool validLabel(const String &s, size_t capacity, bool allowEmpty) {
  return shValidLabel(s.c_str(), capacity, allowEmpty);
}

bool validMac(const String &s) {
  return shValidMac(s.c_str());
}

// FR-73: add a zone on the lowest free relay output, or relay-less (monitor/bypass) when requested or full
void handleApiSetupZoneAdd() {
  String name = server.hasArg("name") ? server.arg("name") : String();
  if (name.length() > 0 && !validLabel(name, 32, false)) {
    sendSetupError("Name must be 1-31 characters, no quotes or backslash");
    return;
  }
  uint8_t reqMode = ZONE_CTRL_VALVE;
  if (server.hasArg("mode")) {
    String m = server.arg("mode");
    m.toLowerCase();
    if (m == "monitor" || m == "1") reqMode = ZONE_CTRL_MONITOR;
    else if (m == "bypass" || m == "2") reqMode = ZONE_CTRL_BYPASS;
    else if (m == "valve" || m == "0") reqMode = ZONE_CTRL_VALVE;
    else {
      sendSetupError("mode must be valve, monitor, or bypass");
      return;
    }
  }
  size_t index = 0;
  sendCorsHeaders();
  if (thermalZones.addZone(name.c_str(), index, reqMode) != ThermalZoneManager::ZoneResult::Ok) {
    server.send(409, "application/json", F("{\"status\":\"error\",\"message\":\"Max zones reached; nothing changed\"}"));
    return;
  }
  paramStore.flushAdminBackup();
  server.send(200, "application/json",
              "{\"status\":\"ok\",\"zone\":" + String((unsigned)(index + 1)) + ",\"relayPin\":" +
                  String(thermalZones.getConfig(index).relayPin) + ",\"controlMode\":" +
                  String((unsigned)thermalZones.getConfig(index).controlMode) + "}");
}

// FR-74: delete a zone (1-based number); later zones move up
void handleApiSetupZoneDelete() {
  int number = server.hasArg("zone") ? server.arg("zone").toInt() : 0;
  if (number < 1 || number > (int)thermalZones.getZoneCount()) {
    sendSetupError("Unknown zone number");
    return;
  }
  sendCorsHeaders();
  if (thermalZones.deleteZone((size_t)number - 1) != ThermalZoneManager::ZoneResult::Ok) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"message\":\"Valve is open; delete the zone once the valve is closed; nothing changed\"}"));
    return;
  }
  paramStore.flushAdminBackup();
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

// FR-11.5: start or stop the sensor search
void handleApiSetupSensorSearch() {
  String action = server.arg("action");
  if (action == "start") bleScanner.startSearch();
  else if (action == "stop") bleScanner.stopSearch();
  else {
    sendSetupError("action must be start or stop");
    return;
  }
  handleApiSetupDiscoveredSensors();
}

// FR-11.3: every field is checked before anything changes; a rejected setting returns 400 and changes nothing.
void handleApiSetupMapZone() {
  if (!server.hasArg("zone") || !isDigit(server.arg("zone")[0])) {
    sendSetupError("Missing or invalid zone index");
    return;
  }
  size_t z = (size_t)server.arg("zone").toInt();
  if (z >= thermalZones.getZoneCount()) {
    sendSetupError("Invalid zone index");
    return;
  }
  const ThermalZoneConfig &cur = thermalZones.getConfig(z);
  String name = server.hasArg("name") ? server.arg("name") : String(cur.name);
  String mac = server.hasArg("mac") ? server.arg("mac") : String(cur.sensorMac);
  mac.toUpperCase();
  String sname =
      server.hasArg("sname") ? server.arg("sname") : String(cur.sensorName);
  uint8_t nextMode = cur.controlMode;
  if (server.hasArg("controlMode")) {
    String cm = server.arg("controlMode");
    cm.toLowerCase();
    if (cm == "valve" || cm == "0") nextMode = ZONE_CTRL_VALVE;
    else if (cm == "monitor" || cm == "1") nextMode = ZONE_CTRL_MONITOR;
    else if (cm == "bypass" || cm == "2") nextMode = ZONE_CTRL_BYPASS;
    else {
      sendSetupError("controlMode must be 0/valve, 1/monitor, or 2/bypass");
      return;
    }
  }
  bool nextBypassPump = cur.bypassNeedsPump;
  if (server.hasArg("bypassNeedsPump")) {
    String bp = server.arg("bypassNeedsPump");
    nextBypassPump = (bp == "true" || bp == "1");
    if (!nextBypassPump && bp != "false" && bp != "0") {
      sendSetupError("bypassNeedsPump must be 1/0 or true/false");
      return;
    }
  }
  uint8_t pin =
      server.hasArg("pin") ? (uint8_t)server.arg("pin").toInt() : (nextMode == ZONE_CTRL_VALVE ? cur.relayPin : 0);
  if (nextMode != ZONE_CTRL_VALVE) {
    if (server.hasArg("pin") && pin != 0) {
      sendSetupError("Monitor and bypass zones must use pin 0");
      return;
    }
    pin = 0;
  }
  float target = cur.targetTemp;
  if (server.hasArg("target") && !parseStrictFloat(server.arg("target"), target)) {
    sendSetupError("Target out of range (15 to 28 C)");
    return;
  }
  float offset = cur.tempOffset;
  if (server.hasArg("offset") && !parseStrictFloat(server.arg("offset"), offset)) {
    sendSetupError("Offset out of range (-3 to +3 C)");
    return;
  }
  String enArg = server.hasArg("enabled") ? server.arg("enabled") : String(cur.enabled ? "1" : "0");
  bool en = (enArg == "true" || enArg == "1");

  if (!(en || enArg == "false" || enArg == "0")) {
    sendSetupError("enabled must be 1/0 or true/false");
    return;
  }
  if (!validLabel(name, sizeof(cur.name), false)) {
    sendSetupError("Name must be 1-31 characters, no quotes or backslash");
    return;
  }
  if (!validMac(mac)) {
    sendSetupError("Sensor MAC must be AA:BB:CC:DD:EE:FF or empty");
    return;
  }
  if (!validLabel(sname, sizeof(cur.sensorName), true)) {
    sendSetupError("Sensor alias must be up to 31 characters, no quotes or backslash");
    return;
  }
  // FR-3: an energised valve is neither moved nor switched off
  if (cur.relayPin != 0 && thermalZones.getStatus(z).relayEngaged &&
      (pin != cur.relayPin || nextMode != cur.controlMode || (cur.enabled && !en))) {
    sendSetupError("Valve is open; change the relay or switch the zone off once the valve is closed");
    return;
  }
  if (nextMode == ZONE_CTRL_VALVE) {
    if (!ParamStore::validRelayPin(pin)) {
      sendSetupError("Invalid relay pin. Allowed: 32, 33, 25, 26");
      return;
    }
    int other = thermalZones.zoneUsingRelay(pin, z);
    if (other >= 0) {
      sendSetupError("Relay already used by zone " + String(other + 1));
      return;
    }
    if (thermalZones.isPumpControlEnabled() && pin == thermalZones.getPumpRelayPin()) {
      sendSetupError("Relay is the pump output");
      return;
    }
    if (boilerRadio.getLinkType() == BoilerLinkType::Wired && pin == PIN_RELAY_BOILER_WIRED) {
      sendSetupError("Relay 4 is reserved for wired boiler ON/OFF");
      return;
    }
  }
  if (mac.length() > 0) {  // FR-11.3: a sensor MAC serves one zone
    for (size_t k = 0; k < thermalZones.getZoneCount(); k++) {
      if (k != z && strcasecmp(thermalZones.getConfig(k).sensorMac, mac.c_str()) == 0) {
        sendSetupError("Sensor already used by zone " + String((unsigned)(k + 1)));
        return;
      }
    }
  }
  if (en && mac.length() == 0 && sname.length() == 0) {
    sendSetupError("A zone is switched on only with a sensor");
    return;
  }
  if (server.hasArg("target") && (target < 15.0f || target > TARGET_MAX_C)) {
    sendSetupError("Target out of range (15 to 28 C)");
    return;
  }
  if (offset < -3.0f || offset > 3.0f) {
    sendSetupError("Offset out of range (-3 to +3 C)");
    return;
  }
  // `hysteresis` is one global value (requirements §6); "hyst" sets it for all zones.
  float hystVal = thermalZones.getHysteresis();
  if (server.hasArg("hyst") &&
      (!parseStrictFloat(server.arg("hyst"), hystVal) ||
       !paramStore.inRange(Param::Hysteresis,
                           ParamStore::toRaw(Param::Hysteresis, hystVal)))) {
    sendSetupError("hysteresis out of range (0.1 to 1.0 C)");
    return;
  }

  if (server.hasArg("hyst")) thermalZones.setHysteresis(hystVal);
  thermalZones.setControlMode(z, nextMode);
  thermalZones.setBypassNeedsPump(z, nextBypassPump);
  thermalZones.mapZone(z, name.c_str(), mac.c_str(), sname.c_str(), pin, target, en);
  thermalZones.setTempOffset(z, offset);
  if (server.hasArg("solarGain")) {
    bool sg = (server.arg("solarGain") == "true" || server.arg("solarGain") == "1");
    thermalZones.setSolarGain(z, sg);
  }
  if (server.hasArg("circuits")) {
    int c = server.arg("circuits").toInt();
    if (c >= 1 && c <= 16) thermalZones.setCircuits(z, (uint8_t)c);
  }
  if (server.hasArg("humidityComp")) {
    bool hc = (server.arg("humidityComp") == "true" || server.arg("humidityComp") == "1");
    thermalZones.setHumidityComp(z, hc);
  }
  if (server.hasArg("heatingType")) {
    int ht = server.arg("heatingType").toInt();
    if (ht >= 0 && ht <= 1) thermalZones.setHeatingType(z, (uint8_t)ht);
  }
  paramStore.flushAdminBackup();
  sendCorsHeaders();
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"message\":\"Zone configuration updated "
                "and saved to NVS\"}"));
}

void handleApiSetupTime() {
  if (server.hasArg("refreshWeather")) {
    timeAndWeather.forceWeatherUpdate();
    paramStore.flushAdminBackup();
  }
  sendCorsHeaders();
  server.send(200, "application/json", timeAndWeather.toJson());
}

static void writeBoilerStatusJson(JsonOut& o) {
  uint32_t bWaitSec = 0;
  boilerRadio.canTransmit(!boilerRadio.isLastCommandOn(), &bWaitSec);
  ThermalZoneManager::EffMode em = thermalZones.effectiveMode();
  uint32_t sm = paramStore.get(Param::SeasonMode);
  o.put("{\"profile\":\"%s\",\"firmwareVersion\":\"%s\",\"buildDate\":\"%s\",\"gitCommit\":\"%s\",\"resetReason\":\"%s\",",
#ifdef SH_DEV_OPEN
        "dev-open",
#else
        "release",
#endif
        APP_VERSION, APP_BUILD_DATE " " APP_BUILD_TIME, APP_GIT_COMMIT, getResetReasonStr(esp_reset_reason()));
  o.put("\"boiler\":\"%s\",\"boilerCooldownSec\":%lu,\"pendingAction\":\"%s\",\"pendingWaitSec\":%lu,\"lastTxMs\":%lu,",
        boilerRadio.isLastCommandOn() ? "ON" : "OFF", (unsigned long)bWaitSec, boilerRadio.getPendingActionStr(),
        (unsigned long)bWaitSec, (unsigned long)boilerRadio.getLastTransmissionTime());
  o.put("\"freeHeap\":%lu,\"loopStackFree\":%u,\"controlStackFree\":%u,\"longestTickDelayMs\":%lu,\"longestLoopPassMs\":%lu,\"rssi\":%d,\"uptimeSec\":%lu,\"wifiWatchdog\":\"active\",",  // FR-23: stack watermarks & timing
        (unsigned long)ESP.getFreeHeap(), (unsigned)App::getLoopStackFree(), (unsigned)App::getControlStackFree(),
        (unsigned long)App::getLongestTickDelayMs(), (unsigned long)App::getLongestLoopPassMs(),
        (int)WiFi.RSSI(), (unsigned long)(millis() / 1000));
  o.put("\"time\":\"%s\",\"date\":\"%s\",\"season\":\"%s\",", timeAndWeather.getFormattedTime().c_str(),
        timeAndWeather.getFormattedDate().c_str(), timeAndWeather.getSeason().c_str());
  o.put("\"isHeatingSeason\":%s,\"seasonMode\":\"%s\",\"seasonState\":\"%s\",\"effectiveMode\":\"%s\",\"manualRemainingSec\":%lu,",
        tf(thermalZones.isSeasonHeating()), sm == 1 ? "ON" : sm == 2 ? "OFF" : "AUTO",
        thermalZones.isSeasonHeating() ? "HEATING" : "SUMMER",
        em == ThermalZoneManager::EffMode::Manual ? "MANUAL" : em == ThermalZoneManager::EffMode::Off ? "OFF" : "AUTO",
        (unsigned long)thermalZones.manualRemainingSec());
  o.put("\"outdoorTemp\":%.1f,\"outdoorForecast2h\":%.1f,\"outdoorEffective\":%.1f,\"bleScanning\":%s,\"autoMode\":%s,\"boilerDemand\":%s,\"actuatorType\":\"%s\",",
        (double)timeAndWeather.getOutdoorTemperature(),
        (double)timeAndWeather.getOutdoorForecast2h(),
        (double)timeAndWeather.getEffectiveOutdoorTemp(),
        tf(bleScanner.isScanning()), tf(thermalZones.isAutoMode()),
        tf(thermalZones.isBoilerDemanded()), thermalZones.isActuatorNormallyClosed() ? "NC" : "NO");
  o.put("\"pumpEnabled\":%s,\"pumpActive\":%s,\"frostGuardActive\":%s,\"sensorTimeoutSec\":%lu,\"lastAntiSeizeEpoch\":%lu,",
        tf(thermalZones.isPumpControlEnabled()), tf(thermalZones.isPumpActive()), tf(thermalZones.isFrostProtectionActive()),
        (unsigned long)thermalZones.getSensorTimeoutSec(), (unsigned long)thermalZones.getLastAntiSeizeEpoch());
  o.put("\"scheduleEnabled\":%s,\"away\":%s,\"awayUntilEpoch\":%lu,\"activeLevel\":\"%s\",\"minsToNextSlot\":%ld,\"preHeatActive\":%s,",
        tf(thermalZones.isScheduleEnabled()), tf(thermalZones.isAway()),
        (unsigned long)thermalZones.getAwayUntilEpoch(),
        ThermalZoneManager::getLevelName(thermalZones.getActiveLevel()), (long)thermalZones.getMinutesToNextSlot(),
        tf(thermalZones.isPreHeatActive()));
  o.put("\"boilerRuntime\":{\"totalSec\":%lu,\"todaySec\":%lu,\"yesterdaySec\":%lu,\"thisMonthSec\":%lu,\"lastMonthSec\":%lu,\"currentBurnSec\":%lu},",
        (unsigned long)boilerRadio.getRuntimeTotalSec(), (unsigned long)boilerRadio.getRuntimeTodaySec(),
        (unsigned long)boilerRadio.getRuntimeYesterdaySec(), (unsigned long)boilerRadio.getRuntimeThisMonthSec(),
        (unsigned long)boilerRadio.getRuntimeLastMonthSec(), (unsigned long)boilerRadio.getCurrentFlameDurationSec());
  o.text(getGasMeterJson());
  o.put("\"sensors\":[");
  size_t count = bleScanner.getSensorCount();
  size_t written = 0;
  for (size_t i = 0; i < count; i++) {
    const BleSensorData *sd = bleScanner.getSensor(i);
    if (!sd || !sd->valid)
      continue;
    o.put("%s{\"name\":\"%s\",\"mac\":\"%s\",\"temp\":%.2f,\"hum\":%.1f,\"bat\":%d,\"rssi\":%d,\"ageSec\":%lu}",
          written > 0 ? "," : "", sd->name, sd->mac, (double)sd->temperature, (double)sd->humidity, (int)sd->battery, (int)sd->rssi,
          (unsigned long)((millis() - sd->lastSeenMs) / 1000));
    written++;
  }
  o.put("]}");
}

void handleApiStatus() {
  JsonOut o;
  writeBoilerStatusJson(o);
  o.end();
}

String buildBoilerStatusJson() {
  String out;
  JsonOut o(&out, 1536);
  writeBoilerStatusJson(o);
  o.end();
  return out;
}

void handleApiSnapshot() {
  JsonOut o;
  o.put("{\"zones\":");
  writeZonesJson(o);
  o.put(",\"boilerStatus\":");
  writeBoilerStatusJson(o);
  o.put(",\"diag\":");
  writeDiagStatusJson(o);
  o.put(",\"ble\":");
  writeBleSensorsJson(o);
  o.put(",\"schedule\":");
  {
    String s = statusModel.buildScheduleJson();
    o.text(s);
  }
  o.put("}");
  o.end();
}

String buildGasReadingsJson() {
  String out;
  out.reserve(1200);
  struct StrGasCtx {
    String* dst;
    bool first;
  } ctx{&out, true};
  char hdr[96];
  int hn = snprintf(hdr, sizeof(hdr), "{\"count\":%u,\"replaced\":%lu,\"readings\":[",
                    (unsigned)telemetryHistory.gasReadingCount(),
                    (unsigned long)telemetryHistory.gasReadingsReplaced());
  if (hn > 0) out += hdr;
  telemetryHistory.gasReadingsForEach(
      [](uint32_t e, uint32_t idx, uint32_t rt, void* p) {
        StrGasCtx* c = (StrGasCtx*)p;
        char item[96];
        int n;
        if (rt == TelemetryHistoryManager::GAS_NO_RUNTIME) {
          n = snprintf(item, sizeof(item), "%s{\"time\":%lu,\"index\":%.3f,\"runtimeSec\":null}",
                       c->first ? "" : ",", (unsigned long)e, (double)idx / 1000.0);
        } else {
          n = snprintf(item, sizeof(item), "%s{\"time\":%lu,\"index\":%.3f,\"runtimeSec\":%lu}",
                       c->first ? "" : ",", (unsigned long)e, (double)idx / 1000.0, (unsigned long)rt);
        }
        c->first = false;
        if (n > 0) *(c->dst) += item;
      },
      &ctx);
  out += "]}";
  return out;
}

void registerWebRoutes() {
  static const char* headerKeys[] = {"Content-Type", "Content-Length", "Authorization", "Origin", "X-SH-Pass", "X-Requested-With", "X-SH-Cloud-Local", "If-None-Match"};  // FR-58, FR-65.7, FR-75.1, Et. 3B-2, PB-142
  server.collectHeaders(headerKeys, sizeof(headerKeys) / sizeof(headerKeys[0]));
  // Web Server routes
#ifdef SH_DEV_OPEN
  server.on("/api/dev/sensor", HTTP_POST, handleApiDevSensor);
  server.on("/api/dev/weather", HTTP_POST, handleApiDevWeather);
  server.on("/api/dev/season-day", HTTP_POST, handleApiDevSeasonDay);
#endif
  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/setup/location", handleApiSetupLocation);
  server.on("/api/setup/discovered-sensors", HTTP_GET,
            handleApiSetupDiscoveredSensors);
  server.on("/api/setup/map-zone", HTTP_POST, handleApiSetupMapZone);
  server.on("/api/setup/zone-add", HTTP_POST, handleApiSetupZoneAdd);
  server.on("/api/setup/zone-delete", HTTP_POST, handleApiSetupZoneDelete);
  server.on("/api/setup/sensor-search", HTTP_POST, handleApiSetupSensorSearch);
  server.on("/api/setup/time", HTTP_GET, handleApiSetupTime);
  server.on("/api/boiler/on", HTTP_POST, handleApiOn);
  server.on("/api/boiler/off", HTTP_POST, handleApiOff);
  server.on("/api/boiler/cancel", HTTP_POST, handleApiBoilerCancelPending);
  server.on("/api/boiler/runtime/reset", HTTP_POST, handleApiBoilerResetRuntime);
  server.on("/api/boiler/gas-meter", HTTP_POST, handleApiBoilerGasMeter);
  server.on("/api/boiler/gas-meter/delete", HTTP_POST, handleApiGasReadingDelete);
  server.on("/api/boiler/gas-meter/update", HTTP_POST, handleApiGasReadingUpdate);
  server.on("/api/boiler/gas-readings", HTTP_GET, handleApiGasReadings);
  server.on("/api/boiler/status", HTTP_GET, handleApiStatus);
  server.on("/api/status", HTTP_GET, handleApiStatus);
  server.on("/api/zones", HTTP_GET, handleApiZones);
  server.on("/api/snapshot", HTTP_GET, handleApiSnapshot);
  server.on("/api/zones/setpoint", HTTP_POST, handleApiZoneSetpoint);
  server.on("/api/zones/toggle", HTTP_POST, handleApiZoneToggle);
  server.on("/api/zones/hold/clear", HTTP_POST, handleApiZoneHoldClear);
  server.on("/api/zones/window/clear", HTTP_POST, handleApiZoneWindowClear);
  server.on("/api/zones/window/threshold", HTTP_POST, handleApiZoneWindowThreshold);
  server.on("/api/zones/sensor", HTTP_POST, handleApiZoneSensor);
  server.on("/api/zones/relay-test", HTTP_POST, handleApiZoneRelayTest);
  server.on("/api/mode", HTTP_POST, handleApiMode);
  server.on("/api/season", HTTP_POST, handleApiSeason);
  server.on("/api/ble/sensors", HTTP_GET, handleApiBleSensors);
  server.on("/api/ble/bindkeys", HTTP_GET, handleApiBleBindkeysGet);
  server.on("/api/ble/bindkey", HTTP_POST, handleApiBleBindkeyPost);
  server.on("/api/ble/battery-history", HTTP_GET, handleApiBleBatteryHistory);
  server.on("/api/diag/status", HTTP_GET, handleApiDiagStatus);
  server.on("/api/diag/inject", HTTP_GET, handleApiDiagInjectGet);
  server.on("/api/diag/inject", HTTP_POST, handleApiDiagInjectPost);
  server.on("/api/diag/inject/clear", HTTP_POST, handleApiDiagInjectClear);
  server.on("/api/diag/events", HTTP_GET, handleApiDiagEvents);
  server.on("/api/diag/events/clear", HTTP_POST, handleApiDiagEventsClear);
  server.on("/api/diag/log", HTTP_GET, handleApiDiagLog);
  server.on("/api/diag/log", HTTP_POST, handleApiDiagLog);
  server.on("/api/diag/mem", HTTP_GET, handleApiDiagMem);
  server.on("/api/web/update", HTTP_POST, handleWebUpdateDone, handleWebUpdateUpload);
  server.on("/api/web/remove", HTTP_POST, handleWebRemove);
  server.on("/api/diag/selftest", HTTP_GET, handleApiDiagSelfTest);
  server.on("/api/diag/clear", HTTP_POST, handleApiDiagClear);
  server.on("/api/diag/exercise", HTTP_POST, handleApiDiagExercise);
  server.on("/api/setup/actuator-type", handleApiSetupActuatorType);
  server.on("/api/setup/pump", handleApiSetupPump);
  server.on("/api/setup/sensor-timeout", handleApiSetupSensorTimeout);
  server.on("/api/schedule", HTTP_GET, handleApiScheduleGet);
  server.on("/api/schedule/enable", HTTP_POST, handleApiScheduleEnable);
  server.on("/api/schedule/level", HTTP_POST, handleApiScheduleLevel);
  server.on("/api/schedule/slots", HTTP_POST, handleApiScheduleSlots);
  server.on("/api/schedule/reset", HTTP_POST, handleApiScheduleReset);
  server.on("/api/schedule/mode", HTTP_POST, handleApiScheduleMode);
  server.on("/api/schedule/constant", HTTP_POST, handleApiScheduleConstant);
  server.on("/api/schedule/moment", HTTP_POST, handleApiScheduleMoment);
  server.on("/api/schedule/names", HTTP_POST, handleApiScheduleNames);
  server.on("/api/history", HTTP_GET, handleApiHistory);
  server.on("/api/history/clear", HTTP_POST, handleApiHistoryClear);
  server.on("/api/algo-history", HTTP_GET, handleApiAlgoHistory);
  server.on("/api/config/system", HTTP_GET, handleApiConfigSystemGet);
  server.on("/api/config/system", HTTP_POST, handleApiConfigSystemPost);
  server.on("/api/relay/test", HTTP_POST, handleApiRelayTest);
  server.on("/api/config/export", HTTP_GET, handleApiConfigExport);
  server.on("/api/config/import", HTTP_POST, handleApiConfigImport);
  server.on("/api/config/credentials", HTTP_POST, handleApiConfigCredentials);
  server.on("/wifi", HTTP_GET, handleWifiPortal);
  server.on("/api/wifi/scan", HTTP_GET, handleApiWifiScan);
  server.on("/api/wifi/setup", HTTP_POST, handleApiWifiSetup);
  server.on("/api/wifi/finish", HTTP_POST, handleApiWifiFinish);
  server.on("/generate_204", HTTP_GET, handleCaptiveProbe);
  server.on("/hotspot-detect.html", HTTP_GET, handleCaptiveProbe);
  server.on("/connecttest.txt", HTTP_GET, handleCaptiveProbe);
  server.on("/fwlink", HTTP_GET, handleCaptiveProbe);
  server.on("/ncsi.txt", HTTP_GET, handleCaptiveProbe);
  server.onNotFound(handleCaptiveProbe);
  server.on("/api/auth/verify", HTTP_POST, handleApiAuthVerify);
  server.on("/api/auth/verify", HTTP_GET, handleApiAuthVerify);
  server.on("/api/auth/lan-lock", HTTP_POST, handleApiAuthLanLock);
  server.on("/api/maint/status", HTTP_GET, handleApiMaintStatus);
  server.on("/api/maint/selftest", HTTP_GET, handleApiMaintSelfTest);
  server.on("/api/maint/selftest", HTTP_POST, handleApiMaintSelfTest);
  server.on("/api/maint/exercise", HTTP_POST, handleApiMaintExercise);
  server.on("/api/plant/status", HTTP_GET, handleApiPlantStatus);
  server.on("/api/heatup/status", HTTP_GET, handleApiHeatUpStatus);
  server.on("/api/solar/status", HTTP_GET, handleApiSolarStatus);
  server.on("/api/cycles/status", HTTP_GET, handleApiCyclesStatus);
  server.on("/api/humidity/status", HTTP_GET, handleApiHumidityStatus);
  server.on("/api/window/status", HTTP_GET, handleApiWindowStatus);
  server.on("/api/assistant/health", HTTP_GET, handleApiAssistantHealth);
  server.on("/api/assistant/key", HTTP_GET, handleApiAssistantKeyGet);
  server.on("/api/assistant/key", HTTP_POST, handleApiAssistantKeyPost);
  server.on("/api/assistant/chat", HTTP_POST, handleApiAssistantChat);
  server.on("/api/ota/status", HTTP_GET, handleApiOtaStatus);
  server.on("/api/ota/config", HTTP_POST, handleApiOtaConfig);
  server.on("/api/ota/check", HTTP_POST, handleApiOtaCheck);
  server.on("/api/ota/pull", HTTP_POST, handleApiOtaPull);
  server.on("/api/ota/abort", HTTP_POST, handleApiOtaAbort);
  server.on("/api/cloud/status", HTTP_GET, handleApiCloudStatus);
  server.on("/api/cloud/enable", HTTP_POST, handleApiCloudEnable);
  server.on("/api/cloud/pair", HTTP_POST, handleApiCloudPair);
  server.on("/api/cloud/unpair", HTTP_POST, handleApiCloudUnpair);
  server.on("/api/console/tail", HTTP_GET, handleApiConsoleTail);
  server.on("/api/console/tail", HTTP_POST, handleApiConsoleTail);
  server.on("/api/system/reboot", HTTP_POST, handleApiSystemReboot);
  server.on("/api/system/factory-reset", HTTP_POST, handleApiSystemFactoryReset);
}
