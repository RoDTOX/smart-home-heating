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
  cloudClient.markConfigDirty(0x02);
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


