#ifndef WEB_API_INTERNAL_H
#define WEB_API_INTERNAL_H

#include <Arduino.h>
#include <WebServer.h>
#include <stdarg.h>
#include <stdio.h>
#include "App.h"

// Shared helpers defined in src/WebApi.cpp
void sendCorsHeaders();
bool requireAuth();
bool requireWifiPortalOrAuth();
bool isCloudLocalRequest();
bool webAuthOk();
bool isWifiPortalClient();
void sendCaptiveRedirect();
const char* getUiVersion();
void sendSetupError(const String& message);
const char* tf(bool v);
bool parseStrictFloat(const String& s, float& out);
bool validLabel(const String& s, size_t capacity, bool allowEmpty);
bool validMac(const String& s);
bool validHexKey32(const String& s);
size_t fsFreeBytes();
void jsonEscapeInto(const char* src, char* dst, size_t cap);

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
  void put(const char* fmt, ...) __attribute__((format(printf, 2, 3))) {
    va_list ap;
    va_start(ap, fmt);
    int w = vsnprintf(b + n, sizeof(b) - n, fmt, ap);
    va_end(ap);
    if (w >= (int)(sizeof(b) - n)) {
      flush();
      va_start(ap, fmt);
      w = vsnprintf(b, sizeof(b), fmt, ap);
      va_end(ap);
    }
    if (w > 0) n += ((size_t)w < sizeof(b) ? (size_t)w : sizeof(b) - 1);
  }
  void text(const String& t) {
    flush();
    if (dst) *dst += t;
    else server.sendContent(t);
  }
  void end() {
    flush();
    if (!dst) server.sendContent("");
  }
};

// WebApiDiag.cpp
void writeDiagStatusJson(JsonOut& o);
void handleApiDiagStatus();
void handleApiPlantStatus();
void handleApiHeatUpStatus();
void handleApiSolarStatus();
void handleApiDiagInjectGet();
void handleApiDiagInjectPost();
void handleApiDiagInjectClear();
void handleApiDiagEvents();
void handleApiDiagLog();
void handleApiDiagMem();
void handleApiDiagSelfTest();
void handleApiDiagClear();
void handleApiDiagEventsClear();
void handleApiDiagExercise();
void handleApiRelayTest();
void handleApiDevSensor();
void handleApiDevSeasonDay();
void handleApiDevWeather();
void handleApiMaintStatus();
void handleApiMaintSelfTest();
void handleApiMaintExercise();
void handleApiCyclesStatus();
void handleApiHumidityStatus();
void handleApiWindowStatus();

// WebApiConfig.cpp
void handleApiSetupActuatorType();
void handleApiSetupPump();
void handleApiSetupSensorTimeout();
void handleApiConfigSystemGet();
void handleApiConfigSystemPost();
void handleApiConfigExport();
void handleApiConfigImport();

// WebApiSchedule.cpp
void handleApiScheduleGet();
void handleApiScheduleEnable();
void handleApiScheduleLevel();
void handleApiScheduleSlots();
void handleApiScheduleReset();
void handleApiScheduleMode();
void handleApiScheduleConstant();
void handleApiScheduleMoment();
void handleApiScheduleNames();
void handleApiHistory();
void handleApiHistoryClear();
void handleApiAlgoHistory();

// WebApiWifiAuth.cpp
void handleApiConfigCredentials();
void handleWifiPortal();
void handleApiWifiScan();
void handleApiWifiSetup();
void handleApiWifiFinish();
void handleApiConsoleTail();
void handleApiSystemReboot();
void handleApiSystemFactoryReset();
void handleCaptiveProbe();
void handleApiAuthVerify();
void handleApiAuthLanLock();

// WebApiOtaCloud.cpp
void handleApiAssistantHealth();
void handleApiAssistantKeyGet();
void handleApiAssistantKeyPost();
void handleApiAssistantChat();
void handleApiOtaStatus();
void handleApiOtaConfig();
void handleApiOtaCheck();
void handleApiOtaPull();
void handleApiOtaAbort();
void handleApiCloudStatus();
void handleApiCloudPair();
void handleApiCloudEnable();
void handleApiCloudUnpair();

#endif // WEB_API_INTERNAL_H
