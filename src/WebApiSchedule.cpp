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
  cloudClient.markConfigDirty(0x01);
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
    cloudClient.markConfigDirty(0x01);
    sendScheduleJson();
    return;
  }
  int zone = zoneArg.toInt();
  if (zone < 1 || level < 0 ||
      !thermalZones.setLevelTemp(zone - 1, (ComfortLevel)level, temp)) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use zone=1..3, level=day|night|away, temp=5..28\"}"));
    return;
  }
  cloudClient.markConfigDirty(0x01);
  sendScheduleJson();
}

void handleApiScheduleSlots() {
  sendCorsHeaders();
  bool weekend = server.arg("weekend") == "true" || server.arg("weekend") == "1";
  if (!thermalZones.setSlots(weekend, server.arg("slots").c_str())) {
    server.send(400, "application/json", F("{\"status\":\"error\",\"error\":\"Use slots=HH:MM=day|night|away,... (max 8)\"}"));
    return;
  }
  cloudClient.markConfigDirty(0x01);
  sendScheduleJson();
}

void handleApiScheduleReset() {
  sendCorsHeaders();
  thermalZones.resetScheduleToDefault();
  cloudClient.markConfigDirty(0x01);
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
  cloudClient.markConfigDirty(0x01);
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
  cloudClient.markConfigDirty(0x01);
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
            cloudClient.markConfigDirty(0x01);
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
        cloudClient.markConfigDirty(0x01);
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
        cloudClient.markConfigDirty(0x01);
        sendScheduleJson();
        return;
      } else if (doc.containsKey("moment") && doc.containsKey("name")) {
        int m = doc["moment"].as<int>();
        if (m >= 1 && m <= MAX_SCHEDULE_MOMENTS) {
          thermalZones.setMomentName((uint8_t)(m - 1), doc["name"].as<const char*>());
          cloudClient.markConfigDirty(0x01);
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
  cloudClient.markConfigDirty(0x01);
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


