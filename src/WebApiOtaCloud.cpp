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
#include <ArduinoJson.h>
#include <WiFi.h>
#include <math.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <esp_ota_ops.h>
#include <esp_chip_info.h>
#include <nvs.h>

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


