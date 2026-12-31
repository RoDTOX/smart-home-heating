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
#include <LittleFS.h>
#include <esp_ota_ops.h>
#include <esp_chip_info.h>
#include <nvs.h>

void writeDiagStatusJson(JsonOut& o) {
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
  j.put("%s{\"time\":\"%s\",\"timeValid\":%s,\"type\":\"%s\",\"subject\":%u,\"zone\":%u,\"reason\":\"%s\",\"source\":\"%s\",\"old\":%u,\"new\":%u,"
        "\"boiler\":%s,\"overrun\":%s,\"pending\":\"%s\"",
        o->first ? "" : ",", when, tf(e.flags & 1), EventLog::typeName(e.type), e.subject, e.zone,
        EventLog::reasonName(e.reason), EventLog::sourceName(EventLog::entrySource(e)), e.oldV, e.newV,
        tf(e.ctx & EVCTX_BOILER_ON), tf(e.ctx & EVCTX_OVERRUN),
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


void handleApiDiagExercise() {
  if (!requireAuth()) return;
  thermalZones.triggerAntiSeizeExercise();
  sendCorsHeaders();
  server.send(200, "application/json",
              F("{\"status\":\"ok\",\"message\":\"Anti-seize exercise cycle "
                "started (20s)\"}"));
}


String buildEventsJson() {
  return diagEngine.eventsJson();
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


