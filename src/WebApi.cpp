#include "Commands.h"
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

static bool sanitizeUiVersion(const char* raw, char* out, size_t cap) {
  if (!raw || !out || cap < 2) return false;
  size_t n = 0;
  for (const char* p = raw; *p != '\0' && n + 1 < cap; ++p) {
    char c = *p;
    bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              c == '.' || c == '-' || c == '_' || c == '+' || c == '(' || c == ')' || c == ' ';
    if (!ok) continue;
    out[n++] = c;
  }
  while (n > 0 && out[n - 1] == ' ') --n;
  out[n] = '\0';
  return n > 0;
}

static const char* getUiVersion() {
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

static void sendCorsHeaders();
static bool requireAuth();

static bool isWifiPortalClient() {
  return wifiIsSoftApActive() && server.client().localIP() == WiFi.softAPIP();
}

static bool requireWifiPortalOrAuth() {
  if (isWifiPortalClient()) return true;
  return requireAuth();
}

static void sendCaptiveRedirect() {
  server.sendHeader("Location", String("http://") + WiFi.softAPIP().toString() + "/wifi", true);
  server.send(302, "text/plain", "");
}

void handleRoot() {
  if (isWifiPortalClient()) {
    sendCaptiveRedirect();
    return;
  }
  sendCorsHeaders();
  server.sendHeader("Cache-Control", "no-cache");
  if (pageFileOk()) {
    File f = LittleFS.open(PAGE_FILE, "r");
    server.sendHeader("X-Page-Source", "littlefs");
    server.streamFile(f, "text/html; charset=utf-8");  // the .gz name makes the core add Content-Encoding: gzip
    f.close();
    return;
  }
  server.sendHeader("X-Page-Source", "stub");
  server.send_P(200, "text/html; charset=utf-8", STUB_HTML);
}

static void sendCorsHeaders() {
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

static bool isCloudLocalRequest() {
  return server.client().remoteIP() == IPAddress(127, 0, 0, 1) &&
         server.hasHeader("X-SH-Cloud-Local") &&
         cloudClient.verifyLocalSecret(server.header("X-SH-Cloud-Local").c_str());
}

static bool webAuthOk() {
  if (isCloudLocalRequest()) return true;
  if (!commands.isLanAuthEnabled()) return true;
  if (server.hasHeader("X-SH-Pass") && server.header("X-SH-Pass") == commands.getPass()) {
    return true;
  }
  return server.authenticate(commands.getUser(), commands.getPass());
}

static bool requireAuth() {
  if (webAuthOk()) return true;
  sendCorsHeaders();
  // Browser fetch calls send X-Requested-With: return 403 (never 401) so Chrome does not wipe reverse-proxy Basic Auth (nginx)
  if (server.hasHeader("X-Requested-With") || server.hasHeader("X-SH-Pass")) {
    server.send(403, "application/json", F("{\"status\":\"error\",\"authenticated\":false,\"error\":\"auth_required\"}"));
  } else {
    server.send(401, "application/json", F("{\"status\":\"error\",\"authenticated\":false,\"error\":\"auth_required\"}"));
  }
  return false;
}

static size_t fsFreeBytes() { return LittleFS.totalBytes() - LittleFS.usedBytes(); }

extern HTTPUpdateServer httpUpdater;

static bool parseStrictFloat(const String &s, float &out) {
  String t = s;
  t.trim();
  if (t.length() == 0) return false;
  char *end = nullptr;
  float v = strtof(t.c_str(), &end);
  if (!end || *end != '\0' || !isfinite(v)) return false;
  out = v;
  return true;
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
  server.send(200, "application/json", F("{\"status\":\"ok\",\"updated\":true}"));
}

// NFR-2.2: a JSON answer is written in chunks from one fixed buffer, never built as a growing String
struct JsonOut {
  char b[384];
  size_t n = 0;
  String* dst = nullptr;
  JsonOut() {
    sendCorsHeaders();
    server.setContentLength(CONTENT_LENGTH_UNKNOWN);
    server.send(200, "application/json", "");
  }
  explicit JsonOut(String* target, size_t reserveBytes = 1024) : dst(target) {
    if (dst) dst->reserve(reserveBytes);
  }
  void flush() {
    if (n) {
      if (dst) {
        b[n] = '\0';
        dst->concat(b, n);
      } else {
        server.sendContent(b, n);
      }
      n = 0;
    }
  }
  void put(const char *fmt, ...) __attribute__((format(printf, 2, 3))) {
    va_list ap;
    va_start(ap, fmt);
    int w = vsnprintf(b + n, sizeof(b) - n, fmt, ap);
    va_end(ap);
    if (w >= (int)(sizeof(b) - n)) {  // did not fit: send what is there, write again into the empty buffer
      flush();
      va_start(ap, fmt);
      w = vsnprintf(b, sizeof(b), fmt, ap);
      va_end(ap);
    }
    if (w > 0) n += ((size_t)w < sizeof(b) ? (size_t)w : sizeof(b) - 1);
  }
  void text(const String &t) {
    flush();
    if (dst) *dst += t;
    else server.sendContent(t);
  }
  void end() {
    flush();
    if (!dst) server.sendContent("");
  }
};
static const char *tf(bool v) { return v ? "true" : "false"; }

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
    o.put("\"demand\":%s,\"relayEngaged\":%s,\"openSec\":%lu,\"isManualHold\":%s,\"duty\":%.2f,\"dutyPct\":%d,\"onTimeSec\":%lu,\"cycleElapsedSec\":%lu,\"learnedDuty\":%.1f,\"tempOffset\":%.1f,\"solarGain\":%s,\"circuits\":%u,\"humidityComp\":%s,\"heatingType\":%u,\"heatingTypeStr\":\"%s\",",
          tf(st.demand), tf(st.relayEngaged), (unsigned long)openSec, tf(st.isManualHold), (double)thermalZones.getDuty(i), (int)(thermalZones.getDuty(i) * 100),
          (unsigned long)(thermalZones.getZoneOnMs(i) / 1000),
          (unsigned long)(zoneController.getCycleElapsedMs(i, millis()) / 1000),
          (double)thermalZones.getLearnedDutyPct(i), (double)cfg.tempOffset, tf(cfg.solarGain), (unsigned)cfg.circuits, tf(cfg.humidityComp),
          (unsigned)cfg.heatingType, cfg.heatingType == 0 ? "floor" : "radiators");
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

static void sendSetupError(const String &message);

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

static bool validHexKey32(const String &s) {
  if (s.length() != 32) return false;
  for (size_t i = 0; i < 32; i++) {
    if (!isxdigit((unsigned char)s[i])) return false;
  }
  return true;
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

static void sendSetupError(const String &message) {
  sendCorsHeaders();
  server.send(400, "application/json",
              "{\"status\":\"error\",\"message\":\"" + message + "; nothing changed\"}");
}

// Printable text that fits the record and cannot break the JSON it is written into
static bool validLabel(const String &s, size_t capacity, bool allowEmpty) {
  if (s.length() >= capacity || (!allowEmpty && s.length() == 0)) return false;
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if ((uint8_t)c < 0x20 || c == '"' || c == '\\') return false;
  }
  return true;
}

static bool validMac(const String &s) {
  if (s.length() == 0) return true;
  if (s.length() != 17) return false;
  for (size_t i = 0; i < 17; i++) {
    char c = s[i];
    if (i % 3 == 2 ? c != ':' : !isxdigit((unsigned char)c)) return false;
  }
  return true;
}

// FR-73: add a zone on the lowest free relay output
void handleApiSetupZoneAdd() {
  String name = server.hasArg("name") ? server.arg("name") : String();
  if (name.length() > 0 && !validLabel(name, 32, false)) {
    sendSetupError("Name must be 1-31 characters, no quotes or backslash");
    return;
  }
  size_t index = 0;
  sendCorsHeaders();
  if (thermalZones.addZone(name.c_str(), index) != ThermalZoneManager::ZoneResult::Ok) {
    server.send(409, "application/json", F("{\"status\":\"error\",\"message\":\"No relay output is free; nothing changed\"}"));
    return;
  }
  paramStore.flushAdminBackup();
  server.send(200, "application/json",
              "{\"status\":\"ok\",\"zone\":" + String((unsigned)(index + 1)) + ",\"relayPin\":" +
                  String(thermalZones.getConfig(index).relayPin) + "}");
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
  uint8_t pin =
      server.hasArg("pin") ? (uint8_t)server.arg("pin").toInt() : cur.relayPin;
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
  // FR-3: no overrun hold before migration step 4, so an energised valve is neither moved nor switched off
  if (thermalZones.getStatus(z).relayEngaged && (pin != cur.relayPin || (cur.enabled && !en))) {
    sendSetupError("Valve is open; change the relay or switch the zone off once the valve is closed");
    return;
  }
  if (!ParamStore::validRelayPin(pin)) {
    sendSetupError("Invalid relay pin. Allowed: 32, 33, 25, 26");
    return;
  }
  int other = thermalZones.zoneUsingRelay(pin, z);
  if (other >= 0) {
    sendSetupError("Relay already used by zone " + String(other + 1));
    return;
  }
  if (mac.length() > 0) {  // FR-11.3: a sensor MAC serves one zone
    for (size_t k = 0; k < thermalZones.getZoneCount(); k++) {
      if (k != z && strcasecmp(thermalZones.getConfig(k).sensorMac, mac.c_str()) == 0) {
        sendSetupError("Sensor already used by zone " + String((unsigned)(k + 1)));
        return;
      }
    }
  }
  if (thermalZones.isPumpControlEnabled() && pin == thermalZones.getPumpRelayPin()) {
    sendSetupError("Relay is the pump output");
    return;
  }
  if (boilerRadio.getLinkType() == BoilerLinkType::Wired && pin == PIN_RELAY_BOILER_WIRED) {
    sendSetupError("Relay 4 is reserved for wired boiler ON/OFF");
    return;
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

static void writeDiagStatusJson(JsonOut& o) {
  o.put("{\"checks\":");
  o.text(diagEngine.checksJson());
  o.put(",\"dtcCount\":%u,\"dtcs\":[", (unsigned)diagEngine.getActiveDtcCount());
  size_t written = 0;
  for (size_t i = 0; i < diagEngine.getDtcCount(); i++) {
    const DtcRecord *d = diagEngine.getDtc(i);
    if (!d || !d->active)
      continue;
    o.put("%s{\"code\":\"%s\",\"severity\":\"%s\",\"message\":\"%s\",\"freezeFrame\":\"%s\",\"zoneMask\":%lu,\"count\":%lu,\"ageSec\":%lu}", written > 0 ? "," : "",
          d->code, diagEngine.getSeverityStr(d->severity), d->message, d->freezeFrame,
          (unsigned long)d->zoneMask, (unsigned long)d->occurrenceCount,
          (unsigned long)((millis() - d->lastRaisedMs) / 1000));
    written++;
  }
  o.put("],\"pins\":[");
  // FR-10.5: live pad level of every board pin; digitalRead never changes the pin
  static const struct { const char *name; uint8_t gpio; } pinList[] = {
    {"Relay 1", PIN_RELAY_ZONE_1}, {"Relay 2", PIN_RELAY_ZONE_2},
    {"Relay 3", PIN_RELAY_ZONE_3}, {"Relay 4", PIN_RELAY_SPARE},
    {"433 MHz TX", PIN_RF_DATA}, {"Status LED", PIN_STATUS_LED}};
  for (size_t p = 0; p < sizeof(pinList) / sizeof(pinList[0]); p++)
    o.put("%s{\"name\":\"%s\",\"gpio\":%d,\"level\":%d}", p > 0 ? "," : "", pinList[p].name, (int)pinList[p].gpio,
          digitalRead(pinList[p].gpio) ? 1 : 0);
  o.put("]}");
}

void handleApiDiagStatus() {
  JsonOut o;
  writeDiagStatusJson(o);
  o.end();
}

String buildDiagStatusJson() {
  String out;
  JsonOut o(&out, 1024);
  writeDiagStatusJson(o);
  o.end();
  return out;
}

void handleApiPlantStatus() {
  sendCorsHeaders();
  server.send(200, "application/json", statusModel.buildPlantStatusJson());
}

void handleApiHeatUpStatus() {
  extern String getHeatUpStatusJson();
  sendCorsHeaders();
  server.send(200, "application/json", getHeatUpStatusJson());
}

void handleApiSolarStatus() {
  extern String getSolarStatusJson();
  sendCorsHeaders();
  server.send(200, "application/json", getSolarStatusJson());
}

void handleApiDiagInjectGet() {
  sendCorsHeaders();
  server.send(200, "application/json", faultInjector.getInjectionsJsonString());
}

void handleApiDiagInjectPost() {
  if (!requireAuth()) return;
  if (!server.hasArg("plain")) {
    server.send(400, "application/json", "{\"error\":\"missing body\"}");
    return;
  }
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, server.arg("plain"));
  if (err) {
    server.send(400, "application/json", "{\"error\":\"invalid json\"}");
    return;
  }
  const char* pt = doc["point"] | "";
  uint8_t zone = doc["zone"] | 0;
  if (!pt || strlen(pt) == 0) {
    server.send(400, "application/json", "{\"error\":\"missing point\"}");
    return;
  }
  if (faultInjector.inject(String(pt), zone)) {
    sendCorsHeaders();
    server.send(200, "application/json", "{\"status\":\"ok\"}");
  } else {
    server.send(400, "application/json", "{\"error\":\"injection refused or unsupported\"}");
  }
}

void handleApiDiagInjectClear() {
  if (!requireAuth()) return;
  faultInjector.clear();
  sendCorsHeaders();
  server.send(200, "application/json", "{\"status\":\"ok\"}");
}

void handleApiDiagEvents() {
  sendCorsHeaders();
  server.send(200, "application/json", diagEngine.eventsJson());
}

// FR-62.1: the event log, newest first, streamed in chunks from one fixed buffer
struct LogOut {
  JsonOut *j;
  bool first;
};

static void logEntryOut(const EventEntry &e, void *arg) {
  LogOut *o = (LogOut *)arg;
  JsonOut &j = *o->j;
  // FR-62.1: local time as yymmddhhmmss, uptime seconds until the clock is set
  char when[16];
  if (e.flags & 1) {
    time_t t = (time_t)e.time;
    struct tm ti;
    localtime_r(&t, &ti);
    strftime(when, sizeof(when), "%y%m%d%H%M%S", &ti);
  } else {
    snprintf(when, sizeof(when), "%lu", (unsigned long)e.time);
  }
  j.put("%s{\"time\":\"%s\",\"timeValid\":%s,\"type\":\"%s\",\"subject\":%u,\"zone\":%u,\"reason\":\"%s\",\"old\":%u,\"new\":%u,"
        "\"boiler\":%s,\"overrun\":%s,\"pending\":\"%s\"",
        o->first ? "" : ",", when, tf(e.flags & 1), EventLog::typeName(e.type), e.subject, e.zone,
        EventLog::reasonName(e.reason), e.oldV, e.newV, tf(e.ctx & EVCTX_BOILER_ON), tf(e.ctx & EVCTX_OVERRUN),
        (e.ctx & EVCTX_PENDING_OFF) ? "off" : ((e.ctx & EVCTX_PENDING_ON) ? "on" : "none"));
  if (e.type == EV_DTC) {
    const DtcRecord *d = diagEngine.getDtc(e.subject);
    j.put(",\"code\":\"%s\"", d ? d->code : "");
  }
  j.put("}");
  o->first = false;
}

void handleApiDiagLog() {
  long v = server.hasArg("n") ? server.arg("n").toInt() : 200;
  size_t n = v < 1 ? 1 : (v > 4096 ? 4096 : (size_t)v);
  size_t have = eventLog.queued() + eventLog.stored();
  if (n > have) n = have;
  JsonOut j;
  j.put("{\"count\":%u,\"stored\":%u,\"queued\":%u,\"events\":[", (unsigned)n, (unsigned)eventLog.stored(),
        (unsigned)eventLog.queued());
  LogOut o = {&j, true};
  eventLog.forEachNewest(n, logEntryOut, &o);
  j.put("]}");
  j.end();
}

extern volatile uint32_t g_wxStackFreeMin;   // TimeAndWeatherService.cpp
extern volatile uint32_t g_tlsStackFreeMin;  // OtaPullClient.cpp

// FR-10.6: read-only memory probe, one fixed buffer, no String
void handleApiDiagMem() {
  multi_heap_info_t i8;
  heap_caps_get_info(&i8, MALLOC_CAP_8BIT);

  esp_chip_info_t chip;
  esp_chip_info(&chip);
  const esp_partition_t* running = esp_ota_get_running_partition();
  const esp_partition_t* next = esp_ota_get_next_update_partition(NULL);
  nvs_stats_t nvsSt = {0};
  nvs_get_stats(NULL, &nvsSt);
  esp_app_desc_t nextDesc;
  const char* nextVer = "";
  if (next && esp_ota_get_partition_description(next, &nextDesc) == ESP_OK) {
    nextVer = nextDesc.version;
  }
  float chipTemp = temperatureRead();

  char b[1650];
  int n = snprintf(b, sizeof(b),
    "{\"free\":%u,\"minFreeEver\":%u,\"largestBlock\":%u,\"allocated\":%u,\"allocBlocks\":%u,\"freeBlocks\":%u,"
    "\"internalFree\":%u,\"internalMin\":%u,\"internalLargest\":%u,\"heapSize\":%u,\"freeIram32\":%u,\"uptime\":%lu,"
    "\"fsTotal\":%u,\"fsUsed\":%u,\"appUsed\":%u,\"appTotal\":%u,\"nextTotal\":%u,\"nvsUsed\":%u,\"nvsTotal\":%u,\"nvsWriteFails\":%lu,\"adminBackupOk\":%s,"
    "\"appVer\":\"%s\",\"nextVer\":\"%s\",\"controlStackFree\":%u,\"loopStackFree\":%u,"
    "\"cpuFreqMHz\":%u,\"chipTemp\":%.1f,\"chipCores\":%u,\"chipRev\":%u,"
    "\"flashSize\":%u,\"flashSpeed\":%u,\"partRunning\":\"%s\",\"partNext\":\"%s\",\"tasks\":[",
    (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT), (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT),
    (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_8BIT), (unsigned)i8.total_allocated_bytes,
    (unsigned)i8.allocated_blocks, (unsigned)i8.free_blocks,
    (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL), (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL),
    (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL), (unsigned)ESP.getHeapSize(),
    (unsigned)heap_caps_get_free_size(MALLOC_CAP_IRAM_8BIT), (unsigned long)(millis() / 1000),
    (unsigned)LittleFS.totalBytes(), (unsigned)LittleFS.usedBytes(),
    (unsigned)ESP.getSketchSize(), (unsigned)(running ? running->size : 0), (unsigned)(next ? next->size : 0),
    (unsigned)nvsSt.used_entries, (unsigned)nvsSt.total_entries,
    (unsigned long)paramStore.writeFailCount(), paramStore.adminBackupOk() ? "true" : "false",
    APP_VERSION, nextVer,
    (unsigned)App::getControlStackFree(), (unsigned)App::getLoopStackFree(),
    (unsigned)ESP.getCpuFreqMHz(), chipTemp, (unsigned)chip.cores, (unsigned)chip.revision,
    (unsigned)ESP.getFlashChipSize(), (unsigned)ESP.getFlashChipSpeed(),
    running ? running->label : "unknown", next ? next->label : "none");
  static const char *const names[] = {"loopTask", "ctl", "wifi", "tiT", "btController", "nimble_host", "wx", "tls"};
  bool first = true;
  for (size_t k = 0; k < sizeof(names) / sizeof(names[0]) && n > 0 && n < (int)sizeof(b) - 96; k++) {
    TaskHandle_t h = (k < 7) ? xTaskGetHandle(names[k]) : nullptr;
    unsigned hw;
    if (h) hw = (unsigned)uxTaskGetStackHighWaterMark(h);
    else if (k == 6 && g_wxStackFreeMin) hw = g_wxStackFreeMin;  // "wx" lives only while it fetches: report the last figure
    else if (k == 7 && g_tlsStackFreeMin) hw = g_tlsStackFreeMin;  // "tls" reports min stack across short-lived HTTPS tasks
    else continue;
    n += snprintf(b + n, sizeof(b) - n, "%s{\"name\":\"%s\",\"stackFree\":%u,\"stackFreeMin\":%u}", first ? "" : ",", names[k], hw, hw);
    first = false;
  }
  n += snprintf(b + n, sizeof(b) - n, "],\"heapHistory\":[");
  HeapHourSample hh[HEAP_HIST_HOURS];
  size_t hhCount = diagEngine.getHeapHistory(hh, HEAP_HIST_HOURS);
  for (size_t i = 0; i < hhCount && n > 0 && n < (int)sizeof(b) - 48; i++) {
    n += snprintf(b + n, sizeof(b) - n, "%s{\"h\":%d,\"min\":%u,\"avg\":%u,\"max\":%u}",
                  i ? "," : "", (int)hh[i].hour, (unsigned)hh[i].minKb, (unsigned)hh[i].avgKb, (unsigned)hh[i].maxKb);
  }
  snprintf(b + n, sizeof(b) - n, "]}");
  sendCorsHeaders();
  server.send(200, "application/json", b);
}

void handleApiDiagSelfTest() {
  String report = diagEngine.runSelfTest();
  sendCorsHeaders();
  server.send(200, "text/plain", report);
}

void handleApiDiagClear() {
  if (!requireAuth()) return;
  diagEngine.clearAllDtcs();
  if (server.hasArg("events") && server.arg("events") == "1") {
    diagEngine.clearEvents();
  }
  sendCorsHeaders();
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"message\":\"All DTC codes cleared\"}"));
}

void handleApiDiagEventsClear() {
  if (!requireAuth()) return;
  diagEngine.clearEvents();
  sendCorsHeaders();
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"message\":\"Diagnostic event history cleared\"}"));
}

void handleApiSetupActuatorType() {
  if (server.method() == HTTP_POST) {
    if (!requireAuth()) return;
    if (server.hasArg("type")) {
      String t = server.arg("type");
      t.toLowerCase();
      thermalZones.setActuatorNormallyClosed(t == "nc");
    } else if (server.hasArg("nc")) {
      String v = server.arg("nc");
      v.toLowerCase();
      thermalZones.setActuatorNormallyClosed(v == "true" || v == "1");
    }
  }
  String json = "{\"status\":\"ok\",\"actuatorType\":\"" +
                String(thermalZones.isActuatorNormallyClosed() ? "NC" : "NO") +
                "\"}";
  sendCorsHeaders();
  server.send(200, "application/json", json);
}

void handleApiSetupPump() {
  if (server.method() == HTTP_POST) {
    if (!requireAuth()) return;
    if (server.hasArg("enabled")) {
      String v = server.arg("enabled");
      v.toLowerCase();
      if (!thermalZones.setPumpControlEnabled(v == "true" || v == "1")) {
        sendSetupError("Relay 4 is a zone output, the pump cannot use it");
        return;
      }
    }
  }
  String json = "{\"status\":\"ok\",\"pumpEnabled\":" +
                String(thermalZones.isPumpControlEnabled() ? "true" : "false") +
                ",\"pumpActive\":" +
                String(thermalZones.isPumpActive() ? "true" : "false") + "}";
  sendCorsHeaders();
  server.send(200, "application/json", json);
}

void handleApiDiagExercise() {
  if (!requireAuth()) return;
  thermalZones.triggerAntiSeizeExercise();
  sendCorsHeaders();
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"message\":\"Anti-seize exercise cycle "
                "started (20s)\"}"));
}

void handleApiSetupSensorTimeout() {
  if (server.method() == HTTP_POST) {
    if (!requireAuth()) return;
  }
  if (server.method() == HTTP_POST && (server.hasArg("timeoutSec") || server.hasArg("sec"))) {
    String v = server.hasArg("timeoutSec") ? server.arg("timeoutSec") : server.arg("sec");
    if (!thermalZones.setSensorTimeoutSec((uint32_t)v.toInt())) {
      sendCorsHeaders();
      server.send(400, "application/json",
                  F("{\"status\":\"error\",\"message\":\"sensorTimeout out of range (60 to 3600 s)\"}"));
      return;
    }
  }
  String json = "{\"status\":\"ok\",\"sensorTimeoutSec\":" +
                String(thermalZones.getSensorTimeoutSec()) + "}";
  sendCorsHeaders();
  server.send(200, "application/json", json);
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

String buildScheduleJson() {
  return statusModel.buildScheduleJson();
}

static void sendScheduleJson() {
  if (server.method() == HTTP_POST && isCloudLocalRequest()) {
    server.send(200, "application/json", F("{\"status\":\"ok\"}"));
    return;
  }
  server.send(200, "application/json", statusModel.buildScheduleJson());
}

void handleApiScheduleGet() {
  sendCorsHeaders();
  sendScheduleJson();
}

void handleApiScheduleEnable() {
  sendCorsHeaders();
  if (server.hasArg("enabled")) {
    thermalZones.setScheduleEnabled(server.arg("enabled") == "true" || server.arg("enabled") == "1");
  }
  if (server.hasArg("preheat")) {
    bool pre = (server.arg("preheat") == "true" || server.arg("preheat") == "1");
    thermalZones.setPreHeatEnabled(pre);
  }
  if (server.hasArg("window")) {
    bool win = (server.arg("window") == "true" || server.arg("window") == "1");
    thermalZones.setWindowDetectionEnabled(win);
  }
  if (server.hasArg("temp")) {
    float awayTemp = server.arg("temp").toFloat();
    if (awayTemp >= 5.0f && awayTemp <= 25.0f) {
      size_t zCount = thermalZones.getZoneCount();
      for (size_t i = 0; i < zCount; i++) {
        thermalZones.setAwayTemp(i, awayTemp);
      }
    }
  }
  if (server.hasArg("away")) {
    bool awayOn = (server.arg("away") == "true" || server.arg("away") == "1");
    uint32_t untilEpoch = server.hasArg("until") ? (uint32_t)strtoul(server.arg("until").c_str(), nullptr, 10) : 0u;
    thermalZones.setAway(awayOn, untilEpoch);
  }
  sendScheduleJson();
}

void handleApiScheduleLevel() {
  sendCorsHeaders();
  String zoneArg = server.arg("zone");
  int level = ThermalZoneManager::parseLevel(server.arg("level").c_str());
  float temp = server.arg("temp").toFloat();
  if (zoneArg == "all" || zoneArg == "0") {
    if (level != (int)LEVEL_AWAY || temp < 5.0f || temp > 28.0f) {
      server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use zone=all with level=away, temp=5..28\"}"));
      return;
    }
    thermalZones.beginScheduleBatch();
    size_t zCount = thermalZones.getZoneCount();
    for (size_t i = 0; i < zCount; i++) {
      thermalZones.setLevelTemp(i, (ComfortLevel)level, temp);
    }
    thermalZones.endScheduleBatch();
    sendScheduleJson();
    return;
  }
  int zone = zoneArg.toInt();
  if (zone < 1 || level < 0 ||
      !thermalZones.setLevelTemp(zone - 1, (ComfortLevel)level, temp)) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use zone=1..3, level=day|night|away, temp=5..28\"}"));
    return;
  }
  sendScheduleJson();
}

void handleApiScheduleSlots() {
  sendCorsHeaders();
  bool weekend = server.arg("weekend") == "true" || server.arg("weekend") == "1";
  if (!thermalZones.setSlots(weekend, server.arg("slots").c_str())) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use slots=HH:MM=day|night|away,... (max 8)\"}"));
    return;
  }
  sendScheduleJson();
}

void handleApiScheduleReset() {
  sendCorsHeaders();
  thermalZones.resetScheduleToDefault();
  sendScheduleJson();
}

void handleApiScheduleMode() {
  sendCorsHeaders();
  String m = server.hasArg("mode") ? server.arg("mode") : "";
  if (m.length() == 0 && server.hasArg("plain")) {
    JsonDocument doc;
    if (!deserializeJson(doc, server.arg("plain")) && doc.containsKey("mode")) {
      m = doc["mode"].as<String>();
    }
  }
  if (m.length() == 0 || !thermalZones.setScheduleModeByName(m.c_str())) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use mode=5+2|constant|unified|7day\"}"));
    return;
  }
  sendScheduleJson();
}

void handleApiScheduleConstant() {
  sendCorsHeaders();
  bool anyApplied = false;
  bool validEmptyZeroZones = false;
  thermalZones.beginScheduleBatch();
  if (server.hasArg("plain")) {
    JsonDocument doc;
    if (!deserializeJson(doc, server.arg("plain")) && doc["temps"].is<JsonObject>()) {
      if (thermalZones.getZoneCount() == 0) validEmptyZeroZones = true;
      JsonObject tempsObj = doc["temps"].as<JsonObject>();
      for (JsonPair p : tempsObj) {
        int zId = atoi(p.key().c_str());
        float t = p.value().as<float>();
        if (zId >= 1 && zId <= (int)thermalZones.getZoneCount() && t >= 5.0f && t <= TARGET_MAX_C) {
          if (thermalZones.setConstantTemp((size_t)(zId - 1), t)) anyApplied = true;
        }
      }
    }
  }
  if (!anyApplied && server.hasArg("zone") && server.hasArg("temp")) {
    int zId = server.arg("zone").toInt();
    float t = server.arg("temp").toFloat();
    if (zId >= 1 && zId <= (int)thermalZones.getZoneCount() &&
        thermalZones.setConstantTemp((size_t)(zId - 1), t)) {
      anyApplied = true;
    }
  }
  if (!anyApplied) {
    size_t zCount = thermalZones.getZoneCount();
    for (size_t i = 0; i < zCount; i++) {
      String key = "temp_" + String(i + 1);
      if (server.hasArg(key)) {
        float t = server.arg(key).toFloat();
        if (thermalZones.setConstantTemp(i, t)) anyApplied = true;
      }
    }
  }
  thermalZones.endScheduleBatch();
  if (!anyApplied && !validEmptyZeroZones) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use temps JSON or zone=1..N&temp=5..28\"}"));
    return;
  }
  sendScheduleJson();
}

void handleApiScheduleMoment() {
  sendCorsHeaders();
  String day = server.arg("day");
  int moment = server.arg("moment").toInt();
  String timeStr = server.arg("time");

  if (server.hasArg("plain")) {
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, server.arg("plain"));
    if (!err) {
      if (doc.containsKey("day")) day = doc["day"].as<String>();
      if (doc.containsKey("moment")) moment = doc["moment"].as<int>();
      if (doc.containsKey("time")) timeStr = doc["time"].as<String>();
      if (doc.containsKey("temps")) {
        JsonObject tempsObj = doc["temps"].as<JsonObject>();
        float tArr[MAX_THERMAL_ZONES];
        for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) tArr[i] = -1.0f;
        for (JsonPair p : tempsObj) {
          int zId = atoi(p.key().c_str());
          if (zId >= 1 && zId <= (int)thermalZones.getZoneCount()) {
            tArr[zId - 1] = p.value().as<float>();
          }
        }
        int h = 0, m = 0;
        if (sscanf(timeStr.c_str(), "%d:%d", &h, &m) == 2 && moment >= 1 && moment <= 4 && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
          if (thermalZones.setMomentForGroup(day.c_str(), (uint8_t)(moment - 1), (uint8_t)h, (uint8_t)m, tArr)) {
            sendScheduleJson();
            return;
          }
        }
      }
    }
  }

  if (moment >= 1 && moment <= 4) {
    int h = 0, m = 0;
    if (sscanf(timeStr.c_str(), "%d:%d", &h, &m) == 2 && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      float tArr[MAX_THERMAL_ZONES];
      for (size_t i = 0; i < MAX_THERMAL_ZONES; i++) {
        String key = "temp_" + String(i + 1);
        tArr[i] = server.hasArg(key) ? server.arg(key).toFloat() : -1.0f;
      }
      if (thermalZones.setMomentForGroup(day.c_str(), (uint8_t)(moment - 1), (uint8_t)h, (uint8_t)m, tArr)) {
        sendScheduleJson();
        return;
      }
    }
  }

  server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Invalid moment parameters\"}"));
}

void handleApiScheduleNames() {
  sendCorsHeaders();
  if (server.hasArg("plain")) {
    JsonDocument doc;
    if (!deserializeJson(doc, server.arg("plain"))) {
      if (doc.containsKey("names") && doc["names"].is<JsonArray>()) {
        JsonArray arr = doc["names"].as<JsonArray>();
        for (size_t i = 0; i < arr.size() && i < MAX_SCHEDULE_MOMENTS; i++) {
          thermalZones.setMomentName((uint8_t)i, arr[i].as<const char*>());
        }
        sendScheduleJson();
        return;
      } else if (doc.containsKey("moment") && doc.containsKey("name")) {
        int m = doc["moment"].as<int>();
        if (m >= 1 && m <= MAX_SCHEDULE_MOMENTS) {
          thermalZones.setMomentName((uint8_t)(m - 1), doc["name"].as<const char*>());
          sendScheduleJson();
          return;
        }
      }
    }
  }
  for (size_t i = 0; i < MAX_SCHEDULE_MOMENTS; i++) {
    String pKey = "p" + String(i + 1);
    if (server.hasArg(pKey)) {
      thermalZones.setMomentName((uint8_t)i, server.arg(pKey).c_str());
    }
  }
  if (server.hasArg("moment") && server.hasArg("name")) {
    int m = server.arg("moment").toInt();
    if (m >= 1 && m <= MAX_SCHEDULE_MOMENTS) {
      thermalZones.setMomentName((uint8_t)(m - 1), server.arg("name").c_str());
    }
  }
  sendScheduleJson();
}

void handleApiHistory() {
  sendCorsHeaders();
  if (server.hasArg("time")) {
    uint32_t clientTime = (uint32_t)server.arg("time").toInt();
    if (clientTime > 1700000000UL) {
      telemetryHistory.setLocalTimeFromClient(clientTime);
    }
  }
  String range = server.hasArg("range") ? server.arg("range") : "24h";
  telemetryHistory.streamHistoryJson(server, range);
}

void handleApiHistoryClear() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (server.hasArg("scope") && server.arg("scope") == "all") {
    telemetryHistory.clearAllData();
    boilerRadio.resetRuntime();
    diagEngine.clearEvents();
    server.send(200, "application/json", F("{\"status\":\"ok\",\"cleared\":true,\"scope\":\"all\"}"));
    return;
  }
  telemetryHistory.clearHistory();
  server.send(200, "application/json", F("{\"status\":\"ok\",\"cleared\":true}"));
}

void handleApiAlgoHistory() {
  sendCorsHeaders();
  int z = server.hasArg("zone") ? server.arg("zone").toInt() : 1;
  if (z < 1) z = 1;
  if (server.hasArg("format") && server.arg("format") == "csv") {
    telemetryHistory.streamAlgoHistoryCsv(server, z);
    return;
  }
  telemetryHistory.streamAlgoHistoryJson(server, z);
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

String buildEventsJson() {
  return diagEngine.eventsJson();
}

static void writeConfigSystemJson(JsonOut &o) {
  auto pi = [](Param q) { return (long)paramStore.get(q); };
  auto pf = [](Param q) { return (double)paramStore.getf(q); };
  o.put("{\"status\":\"ok\",\"zonesCount\":%u,\"openLoopBypass\":%s,\"actuatorDelaySec\":%lu,\"pumpOverrunSec\":%lu,",
        (unsigned)thermalZones.getZoneCount(), tf(thermalZones.isOpenLoopBypass()),
        (unsigned long)(thermalZones.getInterlockDelayMs() / 1000), (unsigned long)(thermalZones.getPumpOverrunMs() / 1000));
  o.put("\"burnerMinRunSec\":%lu,\"burnerMinPauseSec\":%lu,\"rfMinCooldownSec\":%lu,\"rfSafetyHeartbeatSec\":%lu,\"rfSafetyHeartbeatEnabled\":%s,",
        (unsigned long)(boilerRadio.getMinRunTimeMs() / 1000), (unsigned long)(boilerRadio.getMinPauseTimeMs() / 1000),
        (unsigned long)(boilerRadio.getRfMinCooldownMs() / 1000), (unsigned long)(boilerRadio.getSafetyHeartbeatMs() / 1000),
        tf(boilerRadio.isSafetyHeartbeatEnabled()));
  o.put("\"pumpControlEnabled\":%s,\"pumpRelayPin\":%d,\"actuatorNormallyClosed\":%s,\"freezeProtectionTemp\":%.1f,\"sensorTimeoutSec\":%lu,",
        tf(thermalZones.isPumpControlEnabled()), (int)thermalZones.getPumpRelayPin(), tf(thermalZones.isActuatorNormallyClosed()),
        (double)thermalZones.getFreezeProtectionTemp(), (unsigned long)thermalZones.getSensorTimeoutSec());
  o.put("\"hysteresis\":%.2f,\"windowThreshold\":%.1f,\"boilerSetTemp\":%ld,\"boilerFlowObserved\":%ld,\"gasFlameRate\":%.2f,\"boilerPowerKw\":%ld,",
        (double)thermalZones.getHysteresis(), (double)thermalZones.getWindowThreshold(), pi(Param::BoilerSetTemp),
        pi(Param::BoilerFlowObserved), pf(Param::GasFlameRate), pi(Param::BoilerPowerKw));
  o.put("\"gasPrice\":%.2f,\"validMin\":%.1f,\"validMax\":%.1f,\"maxJump\":%.1f,\"manualTimeoutSec\":%ld,\"boostDurationSec\":%ld,",
        pf(Param::GasPrice), pf(Param::ValidMin), pf(Param::ValidMax), pf(Param::MaxJump), pi(Param::ManualTimeout), pi(Param::BoostDuration));
  o.put("\"heatLimit\":%ld,\"seasonOnDays\":%ld,\"seasonOffDays\":%ld,\"heatingType\":%ld,\"boilerLinkType\":%ld,\"faultDuty\":%ld,\"faultFrostOutdoor\":%ld,\"adaptiveWindow\":%s,\"exerciseIdleDays\":%ld,\"selfTestBurn\":%ld,\"overheatMargin\":%.1f,\"overheatTime\":%ld,\"noEffectDuty\":%ld,\"noEffectTime\":%ld,\"noEffectRise\":%.1f,\"solarLimit\":%ld,\"solarReduction\":%ld,\"minLoops\":%ld,\"gasBillingDay\":%ld,\"windowFloorPauseMin\":%ld,", pi(Param::HeatLimit), pi(Param::SeasonOnDays),
        pi(Param::SeasonOffDays), pi(Param::HeatingType), pi(Param::BoilerLinkType), pi(Param::FaultDuty), pi(Param::FaultFrostOutdoor), tf(thermalZones.getHeatingType() == HEATING_TYPE_FLOOR), pi(Param::ExerciseIdleDays), pi(Param::SelfTestBurn), pf(Param::OverheatMargin), pi(Param::OverheatTime), pi(Param::NoEffectDuty), pi(Param::NoEffectTime), pf(Param::NoEffectRise), pi(Param::SolarLimit), pi(Param::SolarReduction), pi(Param::MinLoops), pi(Param::GasBillingDay), pi(Param::WindowFloorPauseMin));
  char devName[40] = "";
  cloudClient.getDeviceName(devName, sizeof(devName));
  o.put("\"deviceName\":\"%s\",\"location\":\"%s\",\"mdnsHost\":\"%s\",\"zones\":[",
        devName, timeAndWeather.getLocation(), wifiGetMdnsHost());
  for (size_t i = 0; i < thermalZones.getZoneCount(); i++) {
    const auto& z = thermalZones.getConfig(i);
    o.put("%s{\"id\":%d,\"name\":\"%s\",\"mac\":\"%s\",\"relayPin\":%d,\"enabled\":%s,\"circuits\":%u}", i > 0 ? "," : "", (int)z.id, z.name,
          z.sensorMac, (int)z.relayPin, tf(z.enabled), (unsigned)z.circuits);
  }
  o.put("]}");
}

String buildConfigSystemJson() {
  String out;
  JsonOut o(&out, 1400);
  writeConfigSystemJson(o);
  o.end();
  return out;
}

void handleApiConfigSystemGet() {
  JsonOut o;
  writeConfigSystemJson(o);
  o.end();
}

// FR-42: numeric settings of requirements §6, by their API name.
struct ConfigArg {
  const char* arg;
  Param param;
};
static const ConfigArg CONFIG_ARGS[] = {
    {"actuatorDelaySec", Param::InterlockDelay},
    {"pumpOverrunSec", Param::Overrun},
    {"burnerMinRunSec", Param::BurnerMinRun},
    {"burnerMinPauseSec", Param::BurnerMinPause},
    {"rfSafetyHeartbeatSec", Param::HbInterval},
    {"freezeProtectionTemp", Param::FrostTemp},
    {"sensorTimeoutSec", Param::SensorTimeout},
    {"hysteresis", Param::Hysteresis},
    {"windowThreshold", Param::WindowThreshold},
    {"windowFloorPauseMin", Param::WindowFloorPauseMin},
    {"boilerSetTemp", Param::BoilerSetTemp},
    {"boilerFlowObserved", Param::BoilerFlowObserved},
    {"gasPrice", Param::GasPrice},
    {"gasBillingDay", Param::GasBillingDay},
    {"gasFlameRate", Param::GasFlameRate},
    {"boilerPowerKw", Param::BoilerPowerKw},
    {"validMin", Param::ValidMin},
    {"validMax", Param::ValidMax},
    {"maxJump", Param::MaxJump},
    {"manualTimeoutSec", Param::ManualTimeout},
    {"boostDurationSec", Param::BoostDuration},
    {"heatLimit", Param::HeatLimit},
    {"seasonOnDays", Param::SeasonOnDays},
    {"seasonOffDays", Param::SeasonOffDays},
    {"heatingType", Param::HeatingType},
    {"boilerLinkType", Param::BoilerLinkType},
    {"faultDuty", Param::FaultDuty},
    {"faultFrostOutdoor", Param::FaultFrostOutdoor},
    {"hbInterval", Param::HbInterval},
    {"boilerLinkHeartbeat", Param::BoilerLinkHeartbeat},
    {"exerciseIdleDays", Param::ExerciseIdleDays},
    {"selfTestBurn", Param::SelfTestBurn},
    {"overheatMargin", Param::OverheatMargin},
    {"overheatTime", Param::OverheatTime},
    {"noEffectDuty", Param::NoEffectDuty},
    {"noEffectTime", Param::NoEffectTime},
    {"noEffectRise", Param::NoEffectRise},
    {"solarLimit", Param::SolarLimit},
    {"solarReduction", Param::SolarReduction},
    {"minLoops", Param::MinLoops},
};
static const char* CONFIG_FLAGS[] = {"openLoopBypass", "rfSafetyHeartbeatEnabled", "pumpControlEnabled",
                                     "actuatorNormallyClosed", "boilerLinkHeartbeat"};

static bool isNumber(const String& v) {
  if (v.length() == 0) return false;
  char* end = nullptr;
  strtod(v.c_str(), &end);
  return end && *end == '\0';
}

// A value must lie exactly on the parameter's step (1 s, 0.1 C, 0.01 C) and inside its §6 range; nothing is
// rounded into range (FR-42).
static bool validParamValue(Param p, const String& v) {
  if (!isNumber(v)) return false;
  double scaled = strtod(v.c_str(), nullptr) * ParamStore::def(p).scale;
  int32_t raw = (int32_t)lround(scaled);
  return fabs(scaled - raw) < 1e-6 && paramStore.inRange(p, raw);
}

static bool isFlag(const String& v) {
  return v == "true" || v == "false" || v == "1" || v == "0";
}

static bool flagOn(const String& v) {
  return v == "true" || v == "1";
}

// Every value is checked first; one value outside requirements §6 rejects the whole request (HTTP 400) and
// nothing is changed (FR-42).
void handleApiConfigSystemPost() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  String bad;
  for (int i = 0; i < server.args(); i++) {
    String name = server.argName(i);
    if (name == "plain") continue;
    String v = server.arg(i);
    bool known = false, ok = false;
    for (const auto& c : CONFIG_ARGS) {
      if (name == c.arg) {
        known = true;
        ok = validParamValue(c.param, v);
      }
    }
    for (const char* f : CONFIG_FLAGS) {
      if (name == f) {
        known = true;
        ok = isFlag(v);
      }
    }
    if (name == "deviceName") {
      String trimmed = v;
      trimmed.trim();
      known = true;
      ok = trimmed.length() >= 1 && trimmed.length() <= 32;
      if (ok) {
        for (size_t k = 0; k < trimmed.length(); k++) {
          unsigned char ch = (unsigned char)trimmed[k];
          if (ch < 0x20 || ch == 0x7F || ch == '"' || ch == '\\') { ok = false; break; }
        }
      }
      if (!ok) bad += (bad.length() ? ",\"" : "\"") + name + "\"";
      continue;
    }
    // FR-11.3: the pump relay must not be a zone output
    if (name == "pumpControlEnabled" && ok && flagOn(v) && !thermalZones.isPumpControlEnabled() &&
        thermalZones.zoneUsingRelay(thermalZones.getPumpRelayPin(), SIZE_MAX) >= 0)
      ok = false;
    if (!known || !ok) bad += (bad.length() ? ",\"" : "\"") + name + "\"";
  }
  if (!bad.length() && (server.hasArg("validMin") || server.hasArg("freezeProtectionTemp"))) {  // FR-53: validMin < frostTemp
    float vmin = server.hasArg("validMin") ? server.arg("validMin").toFloat() : paramStore.getf(Param::ValidMin);
    float frost = server.hasArg("freezeProtectionTemp") ? server.arg("freezeProtectionTemp").toFloat() : thermalZones.getFreezeProtectionTemp();
    if (vmin > frost - 0.05f) bad = server.hasArg("validMin") ? "\"validMin\"" : "\"freezeProtectionTemp\"";
  }
  if (bad.length()) {
    server.send(400, "application/json",
                "{\"status\":\"error\",\"message\":\"Unknown, read-only or out of range (requirements \u00a76); "
                "nothing changed\",\"fields\":[" + bad + "]}");
    return;
  }

  uint32_t failsBefore = paramStore.writeFailCount();
  if (server.hasArg("actuatorDelaySec")) thermalZones.setInterlockDelaySec(server.arg("actuatorDelaySec").toInt());
  if (server.hasArg("pumpOverrunSec")) thermalZones.setOverrunSec(server.arg("pumpOverrunSec").toInt());
  if (server.hasArg("burnerMinRunSec")) boilerRadio.setMinRunSec(server.arg("burnerMinRunSec").toInt());
  if (server.hasArg("burnerMinPauseSec")) boilerRadio.setMinPauseSec(server.arg("burnerMinPauseSec").toInt());
  if (server.hasArg("rfSafetyHeartbeatSec")) boilerRadio.setHeartbeatSec(server.arg("rfSafetyHeartbeatSec").toInt());
  if (server.hasArg("validMin") && server.arg("validMin").toFloat() < paramStore.getf(Param::ValidMin))
    paramStore.setf(Param::ValidMin, server.arg("validMin").toFloat());  // lowered first, so a lower frostTemp fits
  if (server.hasArg("freezeProtectionTemp")) thermalZones.setFreezeProtectionTemp(server.arg("freezeProtectionTemp").toFloat());
  if (server.hasArg("sensorTimeoutSec")) thermalZones.setSensorTimeoutSec(server.arg("sensorTimeoutSec").toInt());
  if (server.hasArg("hysteresis")) thermalZones.setHysteresis(server.arg("hysteresis").toFloat());
  if (server.hasArg("windowThreshold")) thermalZones.setWindowThreshold(server.arg("windowThreshold").toFloat());
  if (server.hasArg("boilerSetTemp")) paramStore.set(Param::BoilerSetTemp, server.arg("boilerSetTemp").toInt());
  if (server.hasArg("boilerFlowObserved")) paramStore.set(Param::BoilerFlowObserved, server.arg("boilerFlowObserved").toInt());
  if (server.hasArg("gasFlameRate")) paramStore.setf(Param::GasFlameRate, server.arg("gasFlameRate").toFloat());
  if (server.hasArg("boilerPowerKw")) paramStore.set(Param::BoilerPowerKw, server.arg("boilerPowerKw").toInt());
  if (server.hasArg("gasPrice")) paramStore.setf(Param::GasPrice, server.arg("gasPrice").toFloat());
  for (size_t k = 0; k < sizeof(CONFIG_ARGS) / sizeof(CONFIG_ARGS[0]); k++)  // plain parameters (steps 6, 8): the store checks the range
    if (CONFIG_ARGS[k].param >= Param::ValidMin &&
        CONFIG_ARGS[k].param != Param::BoilerLinkType &&
        server.hasArg(CONFIG_ARGS[k].arg))
      paramStore.setf(CONFIG_ARGS[k].param, server.arg(CONFIG_ARGS[k].arg).toFloat());
  if (server.hasArg("openLoopBypass")) thermalZones.setOpenLoopBypass(flagOn(server.arg("openLoopBypass")));
  if (server.hasArg("rfSafetyHeartbeatEnabled")) boilerRadio.setSafetyHeartbeatEnabled(flagOn(server.arg("rfSafetyHeartbeatEnabled")));
  if (server.hasArg("boilerLinkHeartbeat")) boilerRadio.setSafetyHeartbeatEnabled(flagOn(server.arg("boilerLinkHeartbeat")));
  if (server.hasArg("rfSafetyHeartbeatSec")) boilerRadio.setHeartbeatSec(server.arg("rfSafetyHeartbeatSec").toInt());
  if (server.hasArg("hbInterval")) boilerRadio.setHeartbeatSec(server.arg("hbInterval").toInt());
  if (server.hasArg("boilerLinkType")) {
    BoilerLinkType nextType = (BoilerLinkType)server.arg("boilerLinkType").toInt();
    if (nextType == BoilerLinkType::Wired) {
      if (thermalZones.zoneUsingRelay(PIN_RELAY_BOILER_WIRED, SIZE_MAX) >= 0) {
        server.send(409, "application/json",
                    F("{\"status\":\"error\",\"message\":\"Relay 4 is already assigned to a zone\"}"));
        return;
      }
      if (thermalZones.isPumpControlEnabled()) {
        thermalZones.setPumpControlEnabled(false);
      }
    }
    boilerRadio.setLinkType(nextType);
  }
  if (server.hasArg("pumpControlEnabled")) {
    bool wantPump = flagOn(server.arg("pumpControlEnabled"));
    if (wantPump && boilerRadio.getLinkType() == BoilerLinkType::Wired) {
      server.send(409, "application/json",
                  F("{\"status\":\"error\",\"message\":\"Relay 4 is reserved for wired boiler ON/OFF\"}"));
      return;
    }
    thermalZones.setPumpControlEnabled(wantPump);
  }
  if (server.hasArg("actuatorNormallyClosed")) thermalZones.setActuatorNormallyClosed(flagOn(server.arg("actuatorNormallyClosed")));
  if (server.hasArg("heatingType")) thermalZones.setHeatingType(server.arg("heatingType").toInt());
  if (server.hasArg("deviceName")) {
    String devName = server.arg("deviceName");
    devName.trim();
    cloudClient.setDeviceName(devName.c_str());
  }
  paramStore.flushAdminBackup();
  if (paramStore.writeFailCount() > failsBefore) {
    server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"NVS write failed\"}"));
    return;
  }
  handleApiConfigSystemGet();
}

// FR-65.1: the settings file. No Access-Control-Allow-Origin header (FR-65.7).
void handleApiConfigExport() {
  server.send(200, "application/json", configExportJson());
}

// FR-65.7: checks in this order, the first that fails answers and nothing is changed: media type (415), size (413),
// JSON object with "format": 1 (400, inside configImport). Authentication (401, FR-58) comes with migration step 9.
void handleApiConfigImport() {
  if (!requireAuth()) return;
  String type = server.header("Content-Type");
  type.toLowerCase();
  type.trim();
  bool json = type.startsWith("application/json") && (type.length() == 16 || type[16] == ';' || type[16] == ' ');
  if (!json) {
    server.send(415, "application/json", F("{\"status\":\"error\",\"message\":\"Content-Type must be application/json; nothing changed\"}"));
    return;
  }
  const String& body = server.arg("plain");
  if (body.length() > CONFIG_IMPORT_MAX_BYTES) {
    server.send(413, "application/json", F("{\"status\":\"error\",\"message\":\"Body over 16384 bytes; nothing changed\"}"));
    return;
  }
  String answer;
  int code = configImport(body, answer);
  server.send(code, "application/json", answer);
}

// FR-59: change credentials via API without re-flashing
void handleApiConfigCredentials() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("user") || !server.hasArg("pass")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing user or pass (FR-59)\"}"));
    return;
  }
  String user = server.arg("user");
  String pass = server.arg("pass");
  user.trim();
  pass.trim();
  if (!validLabel(user, 32, false) || pass.length() < 8 || pass.length() > 63) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"user must be 1-31 clean chars and pass 8-63 chars (FR-59)\"}"));
    return;
  }
  if (commands.setCredentials(user.c_str(), pass.c_str(), true)) {
#ifndef SH_DEV_OPEN
    httpUpdater.setup(&server, "/update", commands.getUser(), commands.getPass());
#endif
    server.send(200, "application/json", String("{\"status\":\"ok\",\"user\":\"") + user + "\"}");
  } else {
    server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving credentials\"}"));
  }
}

static const char WIFI_PORTAL_HTML[] PROGMEM = R"rawliteral(<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Configurare Wi-Fi · SmartHeating</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f1117;color:#e5e7eb;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}main{width:100%;max-width:440px;background:#171a23;border:1px solid #2a3040;border-radius:16px;padding:20px;box-sizing:border-box}h1{margin:0 0 6px;font-size:18px}p{margin:0 0 14px;font-size:13px;color:#9ca3af;word-break:break-word}label{display:block;font-size:12px;font-weight:600;margin:12px 0 6px;color:#cbd5e1}select,input,button{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid #334155;background:#0b0d13;color:#f1f5f9;padding:10px 12px;font-size:14px}button{margin-top:14px;background:#f59e0b;color:#111827;font-weight:700;border:none;cursor:pointer}button.sec{background:#1e293b;color:#e2e8f0;border:1px solid #334155;margin-top:0}button:disabled{opacity:.5;cursor:wait}.row{display:flex;gap:8px;align-items:center}.row button{width:auto;white-space:nowrap;padding:10px 14px}.msg{margin-top:12px;padding:12px;border-radius:10px;font-size:13px;display:none;line-height:1.45;word-break:break-word}.ok{display:block;background:#064e3b;color:#a7f3d0}.err{display:block;background:#7f1d1d;color:#fecaca}.inf{display:block;background:#1e293b;color:#cbd5e1}.code{margin:8px 0;padding:8px;border-radius:8px;background:rgba(0,0,0,.28);font-family:monospace;font-size:18px;font-weight:800;letter-spacing:.12em;text-align:center;color:#fde68a;user-select:all}.ipbox{display:flex;gap:8px;align-items:center;margin:8px 0}.ipbox .code{flex:1;margin:0;letter-spacing:.02em;font-size:15px}.ipbox button{width:auto;margin:0;white-space:nowrap;padding:9px 12px;font-size:12px}#manBox{display:none}a{display:inline-block;margin-top:14px;font-size:12px;color:#93c5fd;text-decoration:none}</style></head><body><main><h1>Configurare Wi-Fi</h1><p id="cur">Se incarca starea...</p><label for="net">Retea Wi-Fi</label><select id="net" style="margin-bottom:8px"><option value="">Se scaneaza retelele...</option></select><button type="button" class="sec" id="scanBtn" style="margin-bottom:4px">Scaneaza retele</button><div id="manBox"><label for="man">Nume retea (SSID manual)</label><input id="man" maxlength="32" placeholder="SSID Wi-Fi"></div><label for="pw">Parola Wi-Fi</label><div class="row"><input id="pw" type="password" maxlength="63" placeholder="Lasa gol doar pentru retea deschisa"><button type="button" class="sec" id="eye">Arata</button></div><label for="dname">Nume placa (optional)</label><input id="dname" maxlength="32" placeholder="ex: Casa Tata / Apartament"><div id="cldRow"><label style="display:flex;gap:8px;align-items:center;font-weight:500;cursor:pointer"><input id="cld" type="checkbox" checked style="width:auto"> Activeaza acces Cloud (heating.mysmarthome.cc)</label></div><div id="authBox" style="display:none"><label for="apw">Parola Admin SmartHeating (LAN)</label><input id="apw" type="password" placeholder="smarthome"></div><button type="button" id="saveBtn">Testeaza &amp; Salveaza</button><div id="msg" class="msg"></div><a id="backLink" href="./">&larr; Inapoi la panou</a></main><script>
const $=id=>document.getElementById(id);
function hdrs(){const h={'X-Requested-With':'XMLHttpRequest'};const p=localStorage.getItem('sh_admin_pass_v2')||$('apw').value.trim();if(p)h['X-SH-Pass']=p;return h;}
function show(cls,txt){const m=$('msg');m.className='msg '+cls;m.textContent=txt;}
function copyTxt(txt,btn){const done=()=>{const o=btn.textContent;btn.textContent='Copiat!';setTimeout(()=>btn.textContent=o,1600);};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(done).catch(()=>fallbackCopy(txt,done));}else{fallbackCopy(txt,done);}}
function fallbackCopy(txt,done){try{const t=document.createElement('textarea');t.value=txt;t.style.position='fixed';t.style.opacity='0';document.body.appendChild(t);t.focus();t.select();document.execCommand('copy');document.body.removeChild(t);done();}catch(_){}}
function showOkDone(d){
  const m=$('msg');m.className='msg ok';m.textContent='';
  const add=(t,cls)=>{const el=document.createElement('div');if(cls)el.className=cls;el.textContent=t;m.appendChild(el);return el;};
  add('Conectat la '+d.ssid+'! Placa asteapta sa termini (auto-restart de siguranta dupa 3 min).');
  const ipUrl='http://'+d.ip;
  add('Adresa locala (LAN):');
  const ipRow=document.createElement('div');ipRow.className='ipbox';
  const ipEl=document.createElement('div');ipEl.className='code';ipEl.textContent=ipUrl;
  const cpBtn=document.createElement('button');cpBtn.type='button';cpBtn.className='sec';cpBtn.textContent='Copiaza IP';cpBtn.onclick=()=>copyTxt(ipUrl,cpBtn);
  ipRow.appendChild(ipEl);ipRow.appendChild(cpBtn);m.appendChild(ipRow);
  add('mDNS: '+(d.mdns||'http://smartheating.local'));
  if(d.cloudEnabled&&(d.pairCode||d.serial)){
    if(d.pairCode){
      add('Cod asociere Cloud (6 caractere):');
      const pcRow=document.createElement('div');pcRow.className='ipbox';
      const pcEl=document.createElement('div');pcEl.className='code';pcEl.textContent=d.pairCode;
      const cpPc=document.createElement('button');cpPc.type='button';cpPc.className='sec';cpPc.textContent='Copiaza cod';cpPc.onclick=()=>copyTxt(d.pairCode,cpPc);
      pcRow.appendChild(pcEl);pcRow.appendChild(cpPc);m.appendChild(pcRow);
    }
    if(d.serial){
      add('Serial placa (alternativ):');
      const srRow=document.createElement('div');srRow.className='ipbox';
      const srEl=document.createElement('div');srEl.className='code';srEl.textContent=d.serial;
      const cpSr=document.createElement('button');cpSr.type='button';cpSr.className='sec';cpSr.textContent='Copiaza';cpSr.onclick=()=>copyTxt(d.serial,cpSr);
      srRow.appendChild(srEl);srRow.appendChild(cpSr);m.appendChild(srRow);
    }
    const claimCode=d.pairCode||d.serial;
    const a=document.createElement('a');
    a.href=d.claimUrl||('https://heating.mysmarthome.cc/?claim='+encodeURIComponent(claimCode));
    a.target='_blank';a.rel='noopener';
    a.textContent='Asociaza in Cloud (heating.mysmarthome.cc) ->';
    a.style.cssText='display:block;margin:8px 0;padding:10px;border-radius:10px;background:#f59e0b;color:#111827;font-weight:700;text-align:center;text-decoration:none';
    m.appendChild(a);
    add('Reconecteaza telefonul la Wi-Fi/4G inainte sa deschizi linkul de Cloud.');
  }
  const finBtn=document.createElement('button');
  finBtn.type='button';
  finBtn.textContent='Finalizeaza & Reporneste placa';
  finBtn.style.cssText='margin-top:10px;background:#10b981;color:#06281e;font-weight:700';
  finBtn.onclick=async()=>{
    finBtn.disabled=true;finBtn.textContent='Se reporneste placa...';
    try{await fetch('api/wifi/finish',{method:'POST',headers:hdrs()});}catch(_){}
    show('ok','Placa reporneste (~3s). Reconecteaza telefonul la '+d.ssid+' si deschide '+ipUrl+' !');
  };
  m.appendChild(finBtn);
  try{m.scrollIntoView({behavior:'smooth',block:'nearest'});}catch(_){}
}
async function scan(){
  $('scanBtn').disabled=true;show('inf','Scanez retelele Wi-Fi...');
  try{
    const r=await fetch('api/wifi/scan',{headers:hdrs()});
    if(r.status===401||r.status===403){$('authBox').style.display='block';show('err','Introdu parola Admin LAN si apasa Scaneaza retele.');return;}
    const d=await r.json();
    const ser=d.serial?(' · Serial: '+d.serial):'';
    const pc=(!d.cloudPaired&&d.pairCode)?(' · Cod asociere: '+d.pairCode):'';
    $('cur').textContent=(d.connected?('Conectat la: '+d.currentSsid+' ('+d.ip+')'):('Neconectat · SSID curent: '+(d.currentSsid||'—')))+ser+pc;
    if(d.cloudPaired)$('cldRow').style.display='none';
    const sel=$('net');sel.innerHTML='';
    (d.networks||[]).forEach(n=>{const o=document.createElement('option');o.value=n.ssid;o.textContent=n.ssid+' ('+n.rssi+' dBm'+(n.secure?' · WPA':'')+')';if(n.ssid===d.currentSsid)o.selected=true;sel.appendChild(o);});
    const m=document.createElement('option');m.value='__manual__';m.textContent='+ Introdu SSID manual...';sel.appendChild(m);
    if(!(d.networks||[]).length){sel.value='__manual__';$('manBox').style.display='block';}
    show('inf','Gasite '+(d.networks||[]).length+' retele.');
  }catch(e){show('err','Eroare scanare: '+e);}finally{$('scanBtn').disabled=false;}
}
$('net').onchange=()=>{$('manBox').style.display=$('net').value==='__manual__'?'block':'none';};
$('eye').onclick=()=>{const p=$('pw');p.type=p.type==='password'?'text':'password';$('eye').textContent=p.type==='password'?'Arata':'Ascunde';};
$('scanBtn').onclick=scan;
function waitOnline(ssid){
  $('saveBtn').disabled=true;$('scanBtn').disabled=true;
  const bl=$('backLink');bl.style.pointerEvents='none';bl.style.opacity='.4';
  show('inf','Salvat! Placa reporneste pe '+ssid+'... Se incarca pagina, asteapta (~10-15s) fara sa inchizi.');
  let left=10;
  const tick=async()=>{
    try{
      const r=await fetch('./api/diag/status',{cache:'no-store'});
      if(r.ok){show('ok','Placa este online! Redirectionez catre panou...');setTimeout(()=>location.href='./',600);return;}
    }catch(_){}
    if(--left>0){setTimeout(tick,2000);}
    else{bl.style.pointerEvents='';bl.style.opacity='';$('saveBtn').disabled=false;$('scanBtn').disabled=false;show('err','Placa nu a raspuns inca pe aceasta retea. Daca parola a fost gresita, conecteaza-te la hotspot-ul deschis SmartHeating-Setup (fara parola).');}
  };
  setTimeout(tick,4000);
}
$('saveBtn').onclick=async()=>{
  const ssid=$('net').value==='__manual__'?$('man').value.trim():$('net').value;
  if(!ssid){show('err','Selecteaza sau introdu un SSID.');return;}
  let keepLocked=false;
  $('saveBtn').disabled=true;show('inf','Testez conexiunea Wi-Fi (max 10s)...');
  try{
    const ap=$('apw').value.trim();if(ap)localStorage.setItem('sh_admin_pass_v2',ap);
    const body=new URLSearchParams({ssid,pass:$('pw').value,cloud:$('cld').checked?'1':'0',name:$('dname').value.trim()});
    const r=await fetch('api/wifi/setup',{method:'POST',headers:{...hdrs(),'Content-Type':'application/x-www-form-urlencoded'},body});
    if(r.status===401||r.status===403){$('authBox').style.display='block';show('err','Parola Admin gresita sau lipsa.');return;}
    const txt=await r.text();let d={};try{d=JSON.parse(txt);}catch(_){}
    if(!r.ok||d.status!=='ok'){show('err',d.error||('Eroare HTTP '+r.status+' — conexiune intrerupta.'));return;}
    keepLocked=true;
    if(d.deferred){waitOnline(d.ssid);return;}
    showOkDone(d);
  }catch(e){show('err','Eroare: '+e);}finally{if(!keepLocked)$('saveBtn').disabled=false;}
};
scan();
</script></body></html>)rawliteral";

static void jsonEscapeInto(const char* src, char* dst, size_t cap) {
  size_t j = 0;
  for (size_t i = 0; src && src[i] && j + 2 < cap; i++) {
    unsigned char c = (unsigned char)src[i];
    if (c == '"' || c == '\\') {
      if (j + 3 >= cap) break;
      dst[j++] = '\\';
      dst[j++] = (char)c;
    } else if (c >= 0x20) {
      dst[j++] = (char)c;
    }
  }
  dst[j] = '\0';
}

void handleWifiPortal() {
  sendCorsHeaders();
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "text/html; charset=utf-8", WIFI_PORTAL_HTML);
}

void handleApiWifiScan() {
  if (!requireWifiPortalOrAuth()) return;
  if (WiFi.status() != WL_CONNECTED) {
    // Abort ongoing STA reconnect attempts before scanning in AP_STA mode so scanNetworks() succeeds.
    WiFi.disconnect(false, false);
    delay(100);
  }
  App::feedLoopWatchdog();
  int n = WiFi.scanNetworks(false, false);
  App::feedLoopWatchdog();
  struct NetEntry { String ssid; int32_t rssi; bool sec; };
  NetEntry best[20];
  int count = 0;
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    if (s.length() == 0) continue;
    int32_t rssi = WiFi.RSSI(i);
    bool sec = (WiFi.encryptionType(i) != WIFI_AUTH_OPEN);
    int found = -1;
    for (int k = 0; k < count; k++) {
      if (best[k].ssid == s) { found = k; break; }
    }
    if (found >= 0) {
      if (rssi > best[found].rssi) { best[found].rssi = rssi; best[found].sec = sec; }
    } else if (count < 20) {
      best[count++] = {s, rssi, sec};
    } else {
      int weakest = 0;
      for (int k = 1; k < count; k++) if (best[k].rssi < best[weakest].rssi) weakest = k;
      if (rssi > best[weakest].rssi) best[weakest] = {s, rssi, sec};
    }
  }
  WiFi.scanDelete();
  for (int i = 0; i < count; i++) {
    for (int k = i + 1; k < count; k++) {
      if (best[k].rssi > best[i].rssi) { NetEntry tmp = best[i]; best[i] = best[k]; best[k] = tmp; }
    }
  }

  char curSsid[33], escSsid[72], ser[12], escSer[24], pairCode[8] = "", escCode[16];
  wifiGetActiveSsid(curSsid, sizeof(curSsid));
  jsonEscapeInto(curSsid, escSsid, sizeof(escSsid));
  cloudClient.getSerial(ser, sizeof(ser));
  jsonEscapeInto(ser, escSer, sizeof(escSer));
  if (!cloudClient.isPaired()) {
    CloudStatus cst;
    cloudClient.getStatus(cst);
    strlcpy(pairCode, cst.pairCode, sizeof(pairCode));
  }
  jsonEscapeInto(pairCode, escCode, sizeof(escCode));
  JsonOut o;
  o.put("{\"status\":\"ok\",\"currentSsid\":\"%s\",\"connected\":%s,\"ip\":\"%s\",\"serial\":\"%s\",\"cloudPaired\":%s,\"pairCode\":\"%s\",\"networks\":[",
        escSsid, tf(WiFi.status() == WL_CONNECTED),
        WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString().c_str() : "",
        escSer, tf(cloudClient.isPaired()), escCode);
  for (int i = 0; i < count; i++) {
    char esc[72];
    jsonEscapeInto(best[i].ssid.c_str(), esc, sizeof(esc));
    o.put("%s{\"ssid\":\"%s\",\"rssi\":%ld,\"secure\":%s}",
          i > 0 ? "," : "", esc, (long)best[i].rssi, tf(best[i].sec));
  }
  o.put("]}");
  o.end();
}

void handleApiWifiSetup() {
  if (!requireWifiPortalOrAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("ssid")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Lipseste parametrul ssid\"}"));
    return;
  }
  String ssid = server.arg("ssid");
  String pass = server.hasArg("pass") ? server.arg("pass") : "";
  ssid.trim();
  if (ssid.length() == 0 || ssid.length() > 32 || pass.length() > 63) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"SSID (1-32) sau parola (max 63) invalida\"}"));
    return;
  }

  // When accessed over LAN/reverse proxy, respond before resetting STA Wi-Fi so the proxy does not emit HTTP 502.
  if (!isWifiPortalClient()) {
    wifiSaveCredentials(ssid.c_str(), pass.c_str());
    char esc[72];
    jsonEscapeInto(ssid.c_str(), esc, sizeof(esc));
    char resp[192];
    snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"deferred\":true,\"ssid\":\"%s\"}", esc);
    server.send(200, "application/json", resp);
    wifiScheduleReboot(1500);
    return;
  }

  // Keep AP active during STA test so captive clients keep the connection
  WiFi.mode(wifiIsSoftApActive() ? WIFI_AP_STA : WIFI_STA);
  WiFi.begin(ssid.c_str(), pass.c_str());
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - t0) < 10000UL) {
    App::feedLoopWatchdog();
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    WiFi.setAutoReconnect(true);
    wifiSaveCredentials(ssid.c_str(), pass.c_str());
    if (server.hasArg("name")) {
      String devName = server.arg("name");
      devName.trim();
      if (devName.length() > 0) {
        cloudClient.setDeviceName(devName.c_str());
      }
    }
    bool wantCloud = !server.hasArg("cloud") || server.arg("cloud") != "0";
    cloudClient.setEnabled(wantCloud);
    char pairCode[8] = "";
    char cloudErr[128] = "";
    if (wantCloud && !cloudClient.isPaired()) {
      if (cloudClient.startPairing(cloudErr, sizeof(cloudErr), true)) {
        uint32_t waitStart = millis();
        while (cloudClient.isBusy() && (millis() - waitStart) < 7000UL) {
          App::feedLoopWatchdog();
          delay(100);
        }
        cloudClient.flushPendingSave();
        CloudStatus cst;
        cloudClient.getStatus(cst);
        strlcpy(pairCode, cst.pairCode, sizeof(pairCode));
        if (!pairCode[0] && cst.lastError[0]) {
          strlcpy(cloudErr, cst.lastError, sizeof(cloudErr));
        }
      }
    }
    wifiRestartMdns();
    char ser[12] = "";
    cloudClient.getSerial(ser, sizeof(ser));
    char esc[72], escSer[24], escCode[16], escCloudErr[192], escMdns[48];
    jsonEscapeInto(ssid.c_str(), esc, sizeof(esc));
    jsonEscapeInto(ser, escSer, sizeof(escSer));
    jsonEscapeInto(pairCode, escCode, sizeof(escCode));
    jsonEscapeInto(cloudErr, escCloudErr, sizeof(escCloudErr));
    jsonEscapeInto(wifiGetMdnsHost(), escMdns, sizeof(escMdns));
    char resp[576];
    snprintf(resp, sizeof(resp),
             "{\"status\":\"ok\",\"ssid\":\"%s\",\"ip\":\"%s\",\"mdns\":\"http://%s.local\",\"serial\":\"%s\",\"cloudEnabled\":%s,\"claimUrl\":\"https://heating.mysmarthome.cc/?claim=%s\",\"pairCode\":\"%s\",\"cloudError\":\"%s\"}",
             esc, WiFi.localIP().toString().c_str(), escMdns, escSer, tf(wantCloud),
             pairCode[0] ? escCode : escSer, escCode, escCloudErr);
    server.send(200, "application/json", resp);
    wifiScheduleReboot(180000);
    return;
  }

  wifiReconnectSaved();
  server.send(400, "application/json",
              F("{\"status\":\"error\",\"error\":\"Conectare esuata in 10s. Verifica parola sau semnalul Wi-Fi.\"}"));
}

void handleApiWifiFinish() {
  if (!requireWifiPortalOrAuth()) return;
  sendCorsHeaders();
  server.send(200, "application/json", F("{\"status\":\"ok\",\"rebooting\":true}"));
  wifiScheduleReboot(600);
}

void handleApiConsoleTail() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  String full = netConsole.getLogsSince(0);
  const size_t kMaxRaw = 1350;
  size_t total = full.length();
  bool truncated = total > kMaxRaw;
  size_t start = truncated ? (total - kMaxRaw) : 0;
  if (truncated) {
    int nl = full.indexOf('\n', (unsigned int)start);
    if (nl >= 0 && (size_t)nl + 1 < total) {
      start = (size_t)nl + 1;
    }
  }

  String out;
  while (true) {
    JsonDocument doc;
    doc["status"] = "ok";
    doc["truncated"] = truncated;
    doc["logs"] = full.substring((unsigned int)start);
    out = "";
    serializeJson(doc, out);
    if (out.length() <= 1980 || start + 64 >= total) break;
    truncated = true;
    start += 128;
    int nl = full.indexOf('\n', (unsigned int)start);
    if (nl >= 0 && (size_t)nl + 1 < total) start = (size_t)nl + 1;
  }
  server.send(200, "application/json", out);
}

void handleApiSystemReboot() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  // FR-3 safety gate: refuse reboot while boiler is ON or in overrun PENDING_OFF
  if ((boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) ||
      boilerRadio.getPendingAction() == PENDING_OFF) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"error\":\"Centrala este pornita sau in oprire intarziata; asteapta oprirea inainte de restart.\"}"));
    return;
  }
  netConsole.println(F("[SYSTEM] Remote reboot scheduled (4.5s)"));
  server.send(200, "application/json", F("{\"status\":\"ok\",\"rebooting\":true,\"delayMs\":4500}"));
  wifiScheduleReboot(4500);
}

void handleApiSystemFactoryReset() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  // FR-3 safety gate: refuse factory reset while boiler is ON or in overrun PENDING_OFF
  if ((boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) ||
      boilerRadio.getPendingAction() == PENDING_OFF) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"error\":\"Centrala este pornita sau in oprire intarziata; asteapta oprirea inainte de resetare la fabrica.\"}"));
    return;
  }
  String confirm = server.arg("confirm");
  if (confirm.length() == 0 && server.hasArg("plain")) {
    JsonDocument doc;
    if (deserializeJson(doc, server.arg("plain")) == DeserializationError::Ok) {
      confirm = doc["confirm"] | "";
    }
  }
  if (confirm != "FACTORY_RESET") {
    server.send(400, "application/json",
                F("{\"status\":\"error\",\"error\":\"Confirmare invalida. Trimite confirm=FACTORY_RESET.\"}"));
    return;
  }
  netConsole.println(F("[SYSTEM] Remote factory reset scheduled (2.5s)"));
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"factoryResetting\":true,\"delayMs\":2500}"));
  systemScheduleFactoryReset(2500);
}

void handleCaptiveProbe() {
  if (isWifiPortalClient()) {
    sendCaptiveRedirect();
    return;
  }
  server.send(404, "application/json", F("{\"status\":\"error\",\"error\":\"not_found\"}"));
}

void handleApiAuthVerify() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char resp[96];
  snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"authenticated\":true,\"lanAuthEnabled\":%s}",
           tf(commands.isLanAuthEnabled()));
  server.send(200, "application/json", resp);
}

void handleApiAuthLanLock() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("enabled")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing enabled\"}"));
    return;
  }
  bool en = (server.arg("enabled") == "1" || server.arg("enabled") == "true");
  if (en && server.hasArg("pass")) {
    String pass = server.arg("pass");
    pass.trim();
    if (pass.length() < 8 || pass.length() > 63) {
      server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Parola trebuie sa aiba 8-63 caractere\"}"));
      return;
    }
    if (!commands.setCredentials(commands.getUser(), pass.c_str(), true)) {
      server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving credentials\"}"));
      return;
    }
#ifndef SH_DEV_OPEN
    httpUpdater.setup(&server, "/update", commands.getUser(), commands.getPass());
#endif
  }
  if (!commands.setLanAuthEnabled(en)) {
    server.send(500, "application/json", F("{\"status\":\"error\",\"error\":\"failed saving lanAuthEnabled\"}"));
    return;
  }
  char resp[96];
  snprintf(resp, sizeof(resp), "{\"status\":\"ok\",\"lanAuthEnabled\":%s}", tf(commands.isLanAuthEnabled()));
  server.send(200, "application/json", resp);
}

// FR-43: only in MANUAL mode, only an output of a zone or the pump, respecting NC / NO (FR-15.1)
void handleApiRelayTest() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("pin")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"message\":\"Missing 'pin' parameter.\"}"));
    return;
  }
  long pin = server.arg("pin").toInt();
  if (pin < 0 || pin > 255 || !ParamStore::validRelayPin((uint8_t)pin)) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"message\":\"Invalid relay pin. Allowed: 32, 33, 25, 26.\"}"));
    return;
  }
  int zone = thermalZones.zoneUsingRelay((uint8_t)pin, SIZE_MAX);
  bool isPump = zone < 0 && thermalZones.isPumpControlEnabled() && (uint8_t)pin == thermalZones.getPumpRelayPin();
  if (thermalZones.isAutoMode() || (zone < 0 && !isPump)) {
    server.send(409, "application/json",
                F("{\"status\":\"error\",\"message\":\"Relay test needs MANUAL mode and an output of a zone or the pump\"}"));
    return;
  }
  bool state = (server.arg("state") == "1" || server.arg("state") == "true" || server.arg("state") == "on");
  if (zone >= 0) thermalZones.setRelayManual((size_t)zone, state);
  else thermalZones.setPumpManual(state);
  netConsole.printf("[RELAY-TEST] Relay test: pin %ld -> %s\n", pin, state ? "ON" : "OFF");
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

#ifdef SH_DEV_OPEN
// Development build only (FR-75.6): readings and weather states for the system tests, which cannot reach the board's
// sensors or the Internet otherwise. Not compiled into the release profile.
void handleApiDevSensor() {
  if (!server.hasArg("mac") || !server.hasArg("temp")) {
    server.send(400, "application/json", F("{\"error\":\"mac and temp needed\"}"));
    return;
  }
  String mac = server.arg("mac");
  mac.toUpperCase();
  bleScanner.ingestExternalReading(mac.c_str(), "", server.arg("temp").toFloat(),
                                   server.hasArg("hum") ? server.arg("hum").toFloat() : 50.0f,
                                   (uint8_t)server.arg("bat").toInt(), (int8_t)server.arg("rssi").toInt());
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiDevSeasonDay() {
  if (server.arg("mean") != "none") thermalZones.seasonNewDay(server.arg("mean").toFloat());  // no data: no change
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}

void handleApiDevWeather() {
  if (server.hasArg("failed")) timeAndWeather.devSetPollFailed((uint32_t)server.arg("ageSec").toInt());
  if (server.hasArg("refresh")) timeAndWeather.forceWeatherUpdate();
  server.send(200, "application/json", F("{\"status\":\"ok\"}"));
}
#endif

void handleApiMaintStatus() {
  sendCorsHeaders();
  const char* gateReason = nullptr;
  bool canOta = maintenance.canStartOta(&gateReason);
  char resp[384];
  snprintf(resp, sizeof(resp),
           "{\"otaQuietGate\":{\"canStartOta\":%s,\"boilerOff\":%s,\"reason\":\"%s\"},"
           "\"ota\":{\"rollbackSupported\":%s,\"appValid\":%s},"
           "\"exercise\":{\"running\":%s,\"remainingSec\":%u,\"lastEpoch\":%u}}",
           canOta ? "true" : "false",
           !boilerRadio.isLastCommandOn() ? "true" : "false",
           gateReason ? gateReason : "OK",
           maintenance.isRollbackSupported() ? "true" : "false",
           maintenance.isAppValid() ? "true" : "false",
           maintenance.isExerciseRunning() ? "true" : "false",
           (unsigned)maintenance.getExerciseRemainingSec(),
           (unsigned)maintenance.getLastExerciseEpoch());
  server.send(200, "application/json", resp);
}

void handleApiMaintSelfTest() {
  sendCorsHeaders();
  bool includeBurn = server.hasArg("burn") && server.arg("burn") == "1";
  const auto& rep = maintenance.runSelfTest(includeBurn);
  char resp[768];
  int n = snprintf(resp, sizeof(resp), "{\"timestamp\":%u,\"allPassed\":%s,\"checks\":[",
                   (unsigned)rep.timestamp, rep.allPassed ? "true" : "false");
  if (n < 0) n = 0;
  if ((size_t)n >= sizeof(resp)) n = (int)sizeof(resp) - 1;
  for (uint8_t i = 0; i < rep.checkCount && (size_t)n + 3 < sizeof(resp); i++) {
    size_t rem = sizeof(resp) - (size_t)n;
    int w = snprintf(resp + n, rem, "%s{\"name\":\"%s\",\"ok\":%s,\"detail\":\"%s\"}",
                     i > 0 ? "," : "", rep.checks[i].name, rep.checks[i].ok ? "true" : "false", rep.checks[i].detail);
    if (w < 0) break;
    if ((size_t)w >= rem) {
      n = (int)sizeof(resp) - 3;
      break;
    }
    n += w;
  }
  snprintf(resp + n, sizeof(resp) - (size_t)n, "]}");
  server.send(200, "application/json", resp);
}

void handleApiMaintExercise() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  maintenance.triggerManualExercise();
  server.send(200, "application/json", F("{\"status\":\"ok\",\"message\":\"Valve exercise triggered (5 min)\"}"));
}

void handleApiCyclesStatus() {
  extern String getCycleAlignerStatusJson(uint32_t nowMs);
  sendCorsHeaders();
  server.send(200, "application/json", getCycleAlignerStatusJson(millis()));
}

void handleApiHumidityStatus() {
  extern String getHumidityStatusJson();
  sendCorsHeaders();
  server.send(200, "application/json", getHumidityStatusJson());
}

void handleApiWindowStatus() {
  extern String getSmartWindowStatusJson();
  sendCorsHeaders();
  server.send(200, "application/json", getSmartWindowStatusJson());
}

#pragma pack(push, 1)
struct GeminiKeyRecord {
  uint8_t magic;  // 0x5A
  char key[128];
};
#pragma pack(pop)

static bool loadGeminiKey(char* out, size_t outSize) {
  if (!out || outSize == 0) return false;
  out[0] = '\0';
  GeminiKeyRecord rec;
  if (!paramStore.loadBlob("gemkey", &rec, sizeof(rec)) || rec.magic != 0x5A) return false;
  rec.key[sizeof(rec.key) - 1] = '\0';
  if (rec.key[0] == '\0') return false;
  strlcpy(out, rec.key, outSize);
  return true;
}

void handleApiAssistantHealth() {
  sendCorsHeaders();
  char kbuf[128];
  bool hasKey = loadGeminiKey(kbuf, sizeof(kbuf));
  char out[192];
  snprintf(out, sizeof(out),
           "{\"ok\":true,\"configured\":%s,\"directBrowserMode\":true,\"voiceSupported\":false,\"textModel\":\"%s\",\"backend\":\"esp32\"}",
           hasKey ? "true" : "false", GEMINI_MODEL);
  server.send(200, "application/json", out);
}

void handleApiAssistantKeyGet() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char kbuf[128];
  bool hasKey = loadGeminiKey(kbuf, sizeof(kbuf));
  char out[192];
  snprintf(out, sizeof(out), "{\"configured\":%s,\"key\":\"%s\"}",
           hasKey ? "true" : "false", hasKey ? kbuf : "");
  server.send(200, "application/json", out);
}

void handleApiAssistantKeyPost() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  String k = server.hasArg("key") ? server.arg("key") : String("");
  k.trim();
  if (k.length() == 0) {
    paramStore.eraseBlob("gemkey");
    server.send(200, "application/json", F("{\"status\":\"ok\",\"configured\":false}"));
    return;
  }
  if (k.length() < 8 || k.length() >= 128 || k.indexOf('"') >= 0 || k.indexOf('\\') >= 0) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"invalid key\"}"));
    return;
  }
  GeminiKeyRecord rec;
  memset(&rec, 0, sizeof(rec));
  rec.magic = 0x5A;
  strlcpy(rec.key, k.c_str(), sizeof(rec.key));
  paramStore.saveBlob("gemkey", &rec, sizeof(rec));
  server.send(200, "application/json", F("{\"status\":\"ok\",\"configured\":true}"));
}

void handleApiAssistantChat() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  server.send(501, "application/json",
              "{\"error\":\"Pe ESP32 asistentul text apeleaza Gemini API direct din browser (cheia se salveaza in UI).\"}");
}

static const char* otaStateName(OtaPullState s) {
  switch (s) {
    case OtaPullState::Checking:    return "checking";
    case OtaPullState::Downloading: return "downloading";
    case OtaPullState::Rebooting:        return "rebooting";
    case OtaPullState::Error:            return "error";
    case OtaPullState::WaitingBoilerOff: return "waiting_boiler_off";
    default:                        return "idle";
  }
}

static void writeOtaStatusJson(JsonOut& o) {
  OtaPullStatus st;
  otaPull.getStatus(st);
  char escUrl[192], escVer[48], escUiVer[48], escLatest[48], escLatestUi[48], escNotes[256], escErr[256], escQuiet[128];
  jsonEscapeInto(st.serverUrl, escUrl, sizeof(escUrl));
  jsonEscapeInto(st.currentVersion, escVer, sizeof(escVer));
  jsonEscapeInto(getUiVersion(), escUiVer, sizeof(escUiVer));
  jsonEscapeInto(st.latestVersion, escLatest, sizeof(escLatest));
  jsonEscapeInto(st.latestUiVersion, escLatestUi, sizeof(escLatestUi));
  jsonEscapeInto(st.releaseNotes, escNotes, sizeof(escNotes));
  jsonEscapeInto(st.lastError, escErr, sizeof(escErr));
  jsonEscapeInto(st.quietReason, escQuiet, sizeof(escQuiet));

  o.put("{\"currentVersion\":\"%s\",\"uiVersion\":\"%s\",\"checkEnabled\":%s,\"autoInstall\":%s,\"serverUrl\":\"%s\",",
        escVer, escUiVer, tf(st.checkEnabled), tf(st.autoInstall), escUrl);
  o.put("\"state\":\"%s\",\"progressPct\":%u,\"updateAvailable\":%s,\"uiOnlyUpdate\":%s,\"critical\":%s,",
        otaStateName(st.state), (unsigned)st.progressPct, tf(st.updateAvailable), tf(st.uiOnlyUpdate), tf(st.critical));
  o.put("\"latestVersion\":\"%s\",\"latestUiVersion\":\"%s\",\"fwSize\":%lu,\"uiSize\":%lu,\"releaseNotes\":\"%s\",",
        escLatest, escLatestUi, (unsigned long)st.fwSize, (unsigned long)st.uiSize, escNotes);
  o.put("\"hasChecked\":%s,\"lastCheckSecAgo\":%lu,\"lastError\":\"%s\",",
        tf(st.hasChecked), (unsigned long)st.lastCheckSecAgo, escErr);
  o.put("\"canStartOta\":%s,\"quietReason\":\"%s\"}",
        tf(st.canStartOta), escQuiet);
  o.end();
}

void handleApiOtaStatus() {
  JsonOut o;
  writeOtaStatusJson(o);
}

String buildOtaStatusJson() {
  String out;
  JsonOut o(&out, 512);
  writeOtaStatusJson(o);
  return out;
}

void handleApiOtaConfig() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("checkEnabled") && !server.hasArg("autoInstall")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing checkEnabled or autoInstall\"}"));
    return;
  }
  OtaPullStatus cur;
  otaPull.getStatus(cur);
  bool enabled = cur.checkEnabled;
  if (server.hasArg("checkEnabled")) {
    String ce = server.arg("checkEnabled");
    ce.trim();
    enabled = (ce == "1" || ce == "true" || ce == "on");
  }
  int8_t autoInst = -1;
  if (server.hasArg("autoInstall")) {
    String ai = server.arg("autoInstall");
    ai.trim();
    autoInst = (ai == "1" || ai == "true" || ai == "on") ? 1 : 0;
  }
  String url = server.hasArg("serverUrl") ? server.arg("serverUrl") : String("");
  url.trim();
  if (!otaPull.setConfig(enabled, url.length() > 0 ? url.c_str() : nullptr, autoInst)) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"serverUrl invalid (http/https)\"}"));
    return;
  }
  handleApiOtaStatus();
}

void handleApiOtaCheck() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char err[128] = "";
  if (isCloudLocalRequest()) {
    if (!otaPull.preflightCheck(err, sizeof(err), true)) {
      char esc[192];
      jsonEscapeInto(err, esc, sizeof(esc));
      char resp[256];
      snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
      server.send(409, "application/json", resp);
      return;
    }
    cloudClient.deferOtaCheck();
    server.send(200, "application/json", F("{\"status\":\"ok\",\"state\":\"checking\"}"));
    return;
  }
  if (!otaPull.triggerCheck(err, sizeof(err))) {
    char esc[192];
    jsonEscapeInto(err, esc, sizeof(esc));
    char resp[256];
    snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
    server.send(409, "application/json", resp);
    return;
  }
  server.send(200, "application/json", F("{\"status\":\"ok\",\"state\":\"checking\"}"));
}

void handleApiOtaPull() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  // Pull-OTA uses controlled quiesce (respects FR-3 overrun, FR-4 burnerMinRun, FR-16.1 frost)
  // and heap/fragmentation gating lives in OtaPullClient::preflightPull().
  char err[128] = "";
  if (isCloudLocalRequest()) {
    if (!otaPull.preflightPull(err, sizeof(err), true, true)) {
      char esc[192];
      jsonEscapeInto(err, esc, sizeof(esc));
      char resp[256];
      snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
      server.send(400, "application/json", resp);
      return;
    }
    const bool waitBoiler = !maintenance.canStartOta(nullptr);
    cloudClient.deferOtaPull();
    server.send(200, "application/json",
                waitBoiler ? F("{\"status\":\"ok\",\"state\":\"waiting_boiler_off\"}")
                           : F("{\"status\":\"ok\",\"state\":\"downloading\"}"));
    return;
  }
  if (!otaPull.triggerPull(err, sizeof(err))) {
    char esc[192];
    jsonEscapeInto(err, esc, sizeof(esc));
    char resp[256];
    snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
    server.send(400, "application/json", resp);
    return;
  }
  OtaPullStatus st;
  otaPull.getStatus(st);
  server.send(200, "application/json",
              (st.state == OtaPullState::WaitingBoilerOff)
                  ? F("{\"status\":\"ok\",\"state\":\"waiting_boiler_off\"}")
                  : F("{\"status\":\"ok\",\"state\":\"downloading\"}"));
}

void handleApiOtaAbort() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char err[128] = "";
  if (!otaPull.triggerAbort(err, sizeof(err))) {
    char esc[192];
    jsonEscapeInto(err, esc, sizeof(esc));
    char resp[256];
    snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
    server.send(409, "application/json", resp);
    return;
  }
  server.send(200, "application/json", F("{\"status\":\"ok\",\"state\":\"idle\"}"));
}

void handleApiCloudStatus() {
  CloudStatus st;
  cloudClient.getStatus(st);
  char escSer[24], escDev[48], escUrl[192], escCode[16], escErr[256], escMdns[48];
  jsonEscapeInto(st.serial, escSer, sizeof(escSer));
  jsonEscapeInto(st.deviceId, escDev, sizeof(escDev));
  jsonEscapeInto(st.serverUrl, escUrl, sizeof(escUrl));
  jsonEscapeInto(st.pairCode, escCode, sizeof(escCode));
  jsonEscapeInto(st.lastError, escErr, sizeof(escErr));
  jsonEscapeInto(wifiGetMdnsHost(), escMdns, sizeof(escMdns));

  JsonOut o;
  o.put("{\"enabled\":%s,\"paired\":%s,\"serial\":\"%s\",\"deviceId\":\"%s\",\"serverUrl\":\"%s\",\"mdnsHost\":\"%s\",",
        tf(st.enabled), tf(st.paired), escSer, escDev, escUrl, escMdns);
  o.put("\"pairingActive\":%s,\"pairCode\":\"%s\",\"pairExpiresSec\":%lu,",
        tf(st.pairingActive), escCode, (unsigned long)st.pairExpiresSec);
  o.put("\"busy\":%s,\"syncedOnce\":%s,\"lastSyncSecAgo\":%lu,\"lastError\":\"%s\"}",
        tf(st.busy), tf(st.syncedOnce), (unsigned long)st.lastSyncSecAgo, escErr);
  o.end();
}

void handleApiCloudPair() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char err[128] = "";
  if (!cloudClient.startPairing(err, sizeof(err))) {
    char esc[192];
    jsonEscapeInto(err, esc, sizeof(esc));
    char resp[256];
    snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
    server.send(409, "application/json", resp);
    return;
  }
  server.send(200, "application/json", F("{\"status\":\"ok\",\"pairing\":true}"));
}

void handleApiCloudEnable() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  if (!server.hasArg("enabled")) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"missing enabled\"}"));
    return;
  }
  bool en = (server.arg("enabled") == "1" || server.arg("enabled") == "true");
  cloudClient.setEnabled(en);
  if (en && !cloudClient.isPaired()) {
    char err[128] = "";
    cloudClient.startPairing(err, sizeof(err));
  }
  handleApiCloudStatus();
}

void handleApiCloudUnpair() {
  if (!requireAuth()) return;
  sendCorsHeaders();
  char err[128] = "";
  if (!cloudClient.unpair(err, sizeof(err))) {
    char esc[192];
    jsonEscapeInto(err, esc, sizeof(esc));
    char resp[256];
    snprintf(resp, sizeof(resp), "{\"status\":\"error\",\"error\":\"%s\"}", esc);
    server.send(409, "application/json", resp);
    return;
  }
  handleApiCloudStatus();
}

void registerWebRoutes() {
  static const char* headerKeys[] = {"Content-Type", "Content-Length", "Authorization", "Origin", "X-SH-Pass", "X-Requested-With", "X-SH-Cloud-Local"};  // FR-58, FR-65.7, FR-75.1, Et. 3B-2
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
