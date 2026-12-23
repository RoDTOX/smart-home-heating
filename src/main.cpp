#include "Commands.h"
#include "App.h"
#include "BleSensorScanner.h"
#include "BoilerRadioTrigger.h"
#include "Config.h"
#include "DiagnosticEngine.h"
#include "EventLog.h"
#include "NetworkConsole.h"
#include "ConsoleAuth.h"
#include "ThermalZoneManager.h"
#include "TelemetryHistoryManager.h"
#include "TimeAndWeatherService.h"
#include "Maintenance.h"
#include "PlantMonitor.h"
#include "HeatUpModel.h"
#include "SolarThrottle.h"
#include "CycleAligner.h"
#include "HumidityComp.h"
#include "SmartWindow.h"
#include "ZoneController.h"
#include "CloudClient.h"
#include "OtaPullClient.h"
#include "Version.h"
#include <Arduino.h>
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <HTTPUpdateServer.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_task_wdt.h>
#include <esp_idf_version.h>

WebServer server(80);
HTTPUpdateServer httpUpdater;

static bool softApActive = false;
static String serialBuffer = "";

// FR-62.1: every level change of the status LED is one entry; `log` false for the blink while connecting
static uint8_t _ledLevel = 255;
static void ledWrite(uint8_t level, uint8_t reason, bool log = true) {
  digitalWrite(PIN_STATUS_LED, level);
  if (level != _ledLevel) {
    if (log) eventLog.add(EV_OUT, PIN_STATUS_LED, reason, 0, _ledLevel, level);
    _ledLevel = level;
  }
}

void blinkLed(uint8_t count, uint16_t delayMs) {
  for (uint8_t i = 0; i < count; i++) {
    ledWrite(HIGH, RS_USER); // Active HIGH on ESP32 Relay board
    delay(delayMs);
    ledWrite(LOW, RS_USER);
    delay(delayMs);
  }
}

const char* getResetReasonStr(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON:   return "Power-On Reset (Cold Boot)";
    case ESP_RST_SW:        return "Software Reboot (Firmware Update / Restart)";
    case ESP_RST_PANIC:     return "Software Exception / Panic";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:       return "Hardware Watchdog Timer Expiry (TWDT)";
    case ESP_RST_BROWNOUT:  return "Brownout Reset (Voltage Dip)";
    case ESP_RST_DEEPSLEEP: return "Deep-Sleep Wakeup";
    default:                return "Normal / External Reset";
  }
}

void printBootBannerAndSelfTest() {
  esp_reset_reason_t rstReason = esp_reset_reason();
  time_t nowEpoch = time(nullptr);
  char bootTimeBuf[36];
  if (nowEpoch > 1700000000) {
    struct tm ti;
    localtime_r(&nowEpoch, &ti);
    strftime(bootTimeBuf, sizeof(bootTimeBuf), "%Y-%m-%d %H:%M:%S", &ti);
  } else {
    snprintf(bootTimeBuf, sizeof(bootTimeBuf), "Pending NTP Sync (pool.ntp.org)");
  }

  netConsole.println();
  netConsole.println(F("=================================================="));
  netConsole.printf("  Smart Heating Controller v%s\n", APP_VERSION);
  netConsole.printf("  Build: %s %s | Git: %s\n", APP_BUILD_DATE, APP_BUILD_TIME, APP_GIT_COMMIT);
  netConsole.printf("  Boot Time: %s\n", bootTimeBuf);
  netConsole.printf("  Reset Cause: %s\n", getResetReasonStr(rstReason));
  netConsole.println(F("=================================================="));

  // FR-10.4: the boot self-test prints the measured checks only, no PASS without a check
  DiagCheck checks[DIAG_CHECK_COUNT];
  diagEngine.runChecks(checks);
  netConsole.println(F("[POST] Power-On Self-Test (FR-10.4):"));
  for (size_t i = 0; i < DIAG_CHECK_COUNT; i++) {
    netConsole.printf("  * %-8s %-5s %-20s %s\n", checks[i].id, checks[i].result,
                      checks[i].value, checks[i].rule);
  }
  netConsole.printf("  * Flash Telemetry: LittleFS %s\n",
                    telemetryHistory.isFsMounted() ? "mounted" : "NOT mounted");
  netConsole.println(F("--------------------------------------------------"));
  netConsole.println(F("[Ready] Type 'HELP' or '?' for command list."));
  netConsole.println(F("=================================================="));
  netConsole.println(F("[INIT] Background Tasks Dispatched:"));
  netConsole.println(F("  * Real-Time Clock:  Background NTP sync initiated (pool.ntp.org)"));
  netConsole.println(F("  * Outdoor Weather:  Background sync initiated (Open-Meteo REST API)"));
  netConsole.println(F("  * Sensor Discovery: Continuous BLE scanner active (Warmup grace period: 300s)"));
  netConsole.println();
}

// Wi-Fi Connection Supervisor State
static uint32_t _wifiDisconnectMs = 0;
static bool     _wifiWasConnected = true;
static bool     _mdnsStarted = false;
static char     _mdnsHost[40] = "smartheating";
static DNSServer dnsServer;
static bool     wifiSetupPinned = false;
static uint32_t pendingRebootMs = 0;
static char     g_wifiSsid[33] = {0};
static char     g_wifiPass[65] = {0};

#pragma pack(push, 1)
struct WifiCredRecord {
  uint8_t magic;
  char ssid[33];
  char pass[65];
};
#pragma pack(pop)
static const uint8_t WIFI_CRED_MAGIC = 0x5A;

static void loadWifiCreds() {
  WifiCredRecord rec;
  if (paramStore.loadBlob("wificfg", &rec, sizeof(rec)) &&
      rec.magic == WIFI_CRED_MAGIC && rec.ssid[0] != '\0') {
    strlcpy(g_wifiSsid, rec.ssid, sizeof(g_wifiSsid));
    strlcpy(g_wifiPass, rec.pass, sizeof(g_wifiPass));
  } else {
    strlcpy(g_wifiSsid, DEFAULT_WIFI_SSID, sizeof(g_wifiSsid));
    strlcpy(g_wifiPass, DEFAULT_WIFI_PASS, sizeof(g_wifiPass));
  }
}

bool wifiIsSoftApActive() { return softApActive; }

void wifiGetActiveSsid(char* out, size_t cap) {
  if (!out || cap == 0) return;
  strlcpy(out, g_wifiSsid, cap);
}

bool wifiSaveCredentials(const char* ssid, const char* pass) {
  if (!ssid || ssid[0] == '\0' || strlen(ssid) > 32) return false;
  if (pass && strlen(pass) > 63) return false;
  WifiCredRecord rec;
  memset(&rec, 0, sizeof(rec));
  rec.magic = WIFI_CRED_MAGIC;
  strlcpy(rec.ssid, ssid, sizeof(rec.ssid));
  if (pass) strlcpy(rec.pass, pass, sizeof(rec.pass));
  paramStore.saveBlob("wificfg", &rec, sizeof(rec));
  strlcpy(g_wifiSsid, rec.ssid, sizeof(g_wifiSsid));
  strlcpy(g_wifiPass, rec.pass, sizeof(g_wifiPass));
  return true;
}

static bool hasConfiguredWifiSsid() {
  return g_wifiSsid[0] != '\0' && strcmp(g_wifiSsid, "Your_WiFi_SSID") != 0;
}

void wifiReconnectSaved() {
  if (hasConfiguredWifiSsid() && !softApActive) {
    WiFi.setAutoReconnect(true);
    WiFi.begin(g_wifiSsid, g_wifiPass);
  } else {
    WiFi.setAutoReconnect(false);
    WiFi.disconnect(false, false);
  }
}

void wifiScheduleReboot(uint32_t delayMs) {
  pendingRebootMs = millis() + delayMs;
}

void wifiStartSetupPortal(bool pinned) {
  wifiSetupPinned = wifiSetupPinned || pinned;
  if (!softApActive) {
    // Stop STA auto-reconnect scans so ESP32's single 2.4 GHz radio stays on AP channel 1
    WiFi.setAutoReconnect(false);
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.disconnect(false, false);
      delay(50);
    }
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
    bool apOk = WiFi.softAP(AP_SSID, (AP_PASS[0] != '\0') ? AP_PASS : nullptr, 1, 0, 4);
    dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
    dnsServer.start(53, "*", WiFi.softAPIP());
    softApActive = true;
    bleScanner.setSoftApCoex(true, thermalZones.getZoneCount() > 0);
    Serial.printf("[WiFi] Setup AP active: '%s', IP: %s (apOk=%d, pinned=%s)\n",
                  AP_SSID, WiFi.softAPIP().toString().c_str(), apOk ? 1 : 0, pinned ? "yes" : "no");
    netConsole.printf("[WiFi] Setup portal active on '%s' (%s)\n",
                      AP_SSID, WiFi.softAPIP().toString().c_str());
  }
}

static void getUniqueMdnsHost(char* out, size_t cap) {
  if (!out || cap == 0) return;
  uint8_t mac[6] = {0};
  WiFi.macAddress(mac);
  snprintf(out, cap, "smartheating-%02x%02x%02x", mac[3], mac[4], mac[5]);
}

static void buildMdnsBaseName(char* out, size_t cap) {
  if (!out || cap == 0) return;
  char raw[40] = "";
  if (!cloudClient.getCustomDeviceName(raw, sizeof(raw)) || raw[0] == '\0') {
    strlcpy(out, "smartheating", cap);
    return;
  }

  char slug[24] = "";
  size_t len = 0;
  bool pendingDash = false;
  const unsigned char* p = reinterpret_cast<const unsigned char*>(raw);
  while (*p != '\0' && len < 20) {
    char mapped = 0;
    if (*p == 0xC3 && p[1] != '\0') {
      if (p[1] == 0x82 || p[1] == 0xA2) mapped = 'a';
      else if (p[1] == 0x8E || p[1] == 0xAE) mapped = 'i';
      p += 2;
    } else if (*p == 0xC4 && p[1] != '\0') {
      if (p[1] == 0x82 || p[1] == 0x83) mapped = 'a';
      p += 2;
    } else if (*p == 0xC5 && p[1] != '\0') {
      if (p[1] == 0x9E || p[1] == 0x9F) mapped = 's';
      else if (p[1] == 0xA2 || p[1] == 0xA3) mapped = 't';
      p += 2;
    } else if (*p == 0xC8 && p[1] != '\0') {
      if (p[1] == 0x98 || p[1] == 0x99) mapped = 's';
      else if (p[1] == 0x9A || p[1] == 0x9B) mapped = 't';
      p += 2;
    } else if (*p >= 0x80) {
      size_t skip = 1;
      if ((*p & 0xE0) == 0xC0) skip = 2;
      else if ((*p & 0xF0) == 0xE0) skip = 3;
      else if ((*p & 0xF8) == 0xF0) skip = 4;
      for (size_t i = 0; i < skip && *p != '\0'; i++) p++;
    } else {
      unsigned char c = *p++;
      if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
        mapped = static_cast<char>(c);
      } else if (c >= 'A' && c <= 'Z') {
        mapped = static_cast<char>(c - 'A' + 'a');
      }
    }

    if (mapped != 0) {
      if (pendingDash && len > 0 && len + 1 < 20) {
        slug[len++] = '-';
      }
      pendingDash = false;
      slug[len++] = mapped;
    } else if (len > 0) {
      pendingDash = true;
    }
  }
  while (len > 0 && slug[len - 1] == '-') len--;
  slug[len] = '\0';

  if (slug[0] == '\0' || strcmp(slug, "smartheating") == 0) {
    strlcpy(out, "smartheating", cap);
  } else if (strncmp(slug, "smartheating-", 13) == 0) {
    if (slug[13] != '\0') strlcpy(out, slug, cap);
    else strlcpy(out, "smartheating", cap);
  } else {
    snprintf(out, cap, "smartheating-%s", slug);
  }
}

static void ensureMdnsStarted(bool forceRestart = false) {
  if (WiFi.status() != WL_CONNECTED) return;
  if (_mdnsStarted) {
    if (!forceRestart) return;
    MDNS.end();
    _mdnsStarted = false;
  }

  char fallback[32] = "";
  getUniqueMdnsHost(fallback, sizeof(fallback));
  bool probeReady = MDNS.begin(fallback);

  char base[32] = "";
  buildMdnsBaseName(base, sizeof(base));
  char chosen[40] = "";
  strlcpy(chosen, fallback, sizeof(chosen));

  if (probeReady) {
    // Allow ESP32 mDNS UDP multicast socket to settle before probing peers on LAN
    delay(400);
    for (uint8_t idx = 1; idx <= 4; idx++) {
      char cand[40] = "";
      if (idx == 1) strlcpy(cand, base, sizeof(cand));
      else snprintf(cand, sizeof(cand), "%s-%u", base, (unsigned)idx);
      IPAddress found(0, 0, 0, 0);
      for (uint8_t attempt = 0; attempt < 2; attempt++) {
        found = MDNS.queryHost(cand, 1500);
        yield();
        if ((uint32_t)found != 0) break;
        if (attempt == 0) delay(150);
      }
      if ((uint32_t)found == 0 || found == WiFi.localIP()) {
        strlcpy(chosen, cand, sizeof(chosen));
        break;
      }
    }
    MDNS.end();
  }

  if (MDNS.begin(chosen)) {
    MDNS.addService("http", "tcp", 80);
    strlcpy(_mdnsHost, chosen, sizeof(_mdnsHost));
    WiFi.setHostname(_mdnsHost);
    _mdnsStarted = true;
    Serial.printf("[mDNS] Local address active: http://%s.local/\n", _mdnsHost);
    netConsole.printf("[mDNS] Local address active: http://%s.local/\n", _mdnsHost);
  }
}

const char* wifiGetMdnsHost() {
  return _mdnsHost;
}

void wifiRestartMdns() {
  ensureMdnsStarted(true);
}

void setupWifi() {
  loadWifiCreds();
  if (!hasConfiguredWifiSsid()) {
    Serial.println(F("[WiFi] No Wi-Fi credentials configured. Starting Setup AP immediately..."));
    wifiStartSetupPortal(true);
    _wifiWasConnected = false;
    _wifiDisconnectMs = millis();
    return;
  }
  WiFi.mode(WIFI_STA);
  char host[32] = "";
  getUniqueMdnsHost(host, sizeof(host));
  WiFi.setHostname(host);
  WiFi.setAutoReconnect(true);

  Serial.printf("[WiFi] Connecting to '%s'...\n", g_wifiSsid);
  WiFi.begin(g_wifiSsid, g_wifiPass);

  uint32_t startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 15000) {
    delay(300);
    Serial.print(F("."));
    ledWrite(!_ledLevel, RS_WIFI, false);
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WiFi] Connected successfully! Local IP: %s\n",
                  WiFi.localIP().toString().c_str());
    ledWrite(LOW, RS_WIFI); // LED off when connected
    _wifiWasConnected = true;
    _wifiDisconnectMs = 0;
    ensureMdnsStarted();
  } else {
    Serial.println(F("[WiFi] Could not connect to router within 15s. Starting "
                     "Fallback Access Point..."));
    wifiStartSetupPortal(false);
    _wifiWasConnected = false;
    _wifiDisconnectMs = millis();
  }
}

// Wi-Fi Connection Supervisor & Auto-Recovery Watchdog
static uint32_t _lastWifiCheckMs = 0;
static uint32_t _lastCloudRecoveryMs = 0;
static uint32_t _lastSeenCloudOkMs = 0;
static uint8_t _wifiRecoveryStrikes = 0;

void updateWifiWatchdog() {
  uint32_t now = millis();
  if (now - _lastWifiCheckMs < 10000UL) return; // Non-blocking check every 10s
  _lastWifiCheckMs = now;

  uint32_t cloudOkMs = cloudClient.getLastSyncOkMs();
  if (cloudOkMs != _lastSeenCloudOkMs) {
    _lastSeenCloudOkMs = cloudOkMs;
    _wifiRecoveryStrikes = 0;
  }

  if (WiFi.status() == WL_CONNECTED) {
    if (softApActive && !wifiSetupPinned) {
      dnsServer.stop();
      WiFi.softAPdisconnect(true);
      WiFi.mode(WIFI_STA);
      WiFi.setAutoReconnect(true);
      softApActive = false;
      ledWrite(LOW, RS_WIFI);
      bleScanner.setSoftApCoex(false, true);
      netConsole.println(F("[WiFi] Fallback AP stopped after STA connected"));
    }
    if (!_wifiWasConnected) {
      _wifiWasConnected = true;
      _wifiDisconnectMs = 0;
      ledWrite(LOW, RS_WIFI);
      netConsole.printf("[WiFi][RECOVERED] Reconnected successfully! Local IP: %s (RSSI: %d dBm)\n",
                        WiFi.localIP().toString().c_str(), WiFi.RSSI());
      diagEngine.clearDtc(Dtc::WARN_WIFI_SIGNAL_DEGRADED);
      ensureMdnsStarted(true);
    }
    if (cloudClient.consumeWifiRecoveryRequest() &&
        hasConfiguredWifiSsid() &&
        !softApActive &&
        (_lastCloudRecoveryMs == 0 || (now - _lastCloudRecoveryMs) >= 60000UL)) {
      _lastCloudRecoveryMs = now;
      _wifiRecoveryStrikes++;
      netConsole.printf("[WiFi][WARN] Cloud unreachable while STA connected (strike %u) — forcing clean STA reconnect...\n",
                        (unsigned)_wifiRecoveryStrikes);
      bool boilerBusy = (boilerRadio.hasTransmittedOnce() && boilerRadio.isLastCommandOn()) ||
                        boilerRadio.getPendingAction() == PENDING_OFF;
      if (_wifiRecoveryStrikes >= 4 && !boilerBusy) {
        netConsole.println(F("[WiFi][RECOVERY] Persistent zombie Wi-Fi link — performing FR-3 safe reboot"));
        wifiScheduleReboot(1000);
      } else {
        WiFi.disconnect(false, false);
        delay(50);
        WiFi.mode(WIFI_STA);
        WiFi.setAutoReconnect(true);
        WiFi.begin(g_wifiSsid, g_wifiPass);
      }
    }
  } else {
    if (_wifiWasConnected) {
      _wifiWasConnected = false;
      _wifiDisconnectMs = now;
      if (_mdnsStarted) {
        MDNS.end();
        _mdnsStarted = false;
      }
      ledWrite(HIGH, RS_WIFI); // Status LED ON indicates connection lost
      netConsole.println(F("[WiFi][WARN] Wi-Fi connection lost! Initiating auto-recovery..."));
      diagEngine.raiseDtc(Dtc::WARN_WIFI_SIGNAL_DEGRADED, "Wi-Fi link disconnected", SEV_WARNING);
    }

    uint32_t disconnectedDurationSec = (now - _wifiDisconnectMs) / 1000;
    if (disconnectedDurationSec > 60 && !softApActive) {
      wifiStartSetupPortal(false);
    }

    // While SoftAP is active, never interrupt the radio with STA channel scans if a phone is connected
    // or if setup mode was explicitly pinned. Only retry saved STA once every 3 min when idle.
    if (softApActive) {
      if (hasConfiguredWifiSsid() && !wifiSetupPinned && WiFi.softAPgetStationNum() == 0 && disconnectedDurationSec >= 180) {
        netConsole.println(F("[WiFi][RETRY] Fallback AP idle 3m — tearing down AP and retrying saved Wi-Fi..."));
        dnsServer.stop();
        WiFi.softAPdisconnect(true);
        WiFi.mode(WIFI_STA);
        softApActive = false;
        bleScanner.setSoftApCoex(false, true);
        WiFi.setAutoReconnect(true);
        WiFi.begin(g_wifiSsid, g_wifiPass);
        _wifiDisconnectMs = now;
      }
    } else if (disconnectedDurationSec > 90) {
      netConsole.println(F("[WiFi][RETRY] Disconnected > 90s. Hard reset Wi-Fi radio and reconnecting..."));
      WiFi.disconnect();
      delay(50);
      WiFi.begin(g_wifiSsid, g_wifiPass);
      _wifiDisconnectMs = now;
    } else {
      netConsole.println(F("[WiFi][RETRY] Attempting non-blocking Wi-Fi reconnect..."));
      WiFi.reconnect();
    }
  }
}

// Hardware Reset Button (GPIO0 / BOOT) Supervisor (5s = Wi-Fi portal, 10s = credentials reset + portal)
static void checkPhysicalResetButton() {
  static uint32_t pressStartMs = 0;
  static bool wasPressed = false;
  static uint32_t lastBlinkMs = 0;
  static uint8_t blinkState = LOW;

  bool pressed = (digitalRead(PIN_BOOT_BTN) == LOW); // Active LOW on ESP32 BOOT button

  if (pressed) {
    if (!wasPressed) {
      wasPressed = true;
      pressStartMs = millis();
    }
    uint32_t holdMs = millis() - pressStartMs;

    // Visual feedback on Status LED:
    if (holdMs >= 10000) {
      // 10s reached: fast blinking (100 ms toggle = 5 Hz)
      if (millis() - lastBlinkMs >= 100) {
        lastBlinkMs = millis();
        blinkState = (blinkState == HIGH) ? LOW : HIGH;
        ledWrite(blinkState, RS_USER, false);
      }
    } else if (holdMs >= 5000) {
      // 5s..10s: medium blinking (200 ms toggle = 2.5 Hz) -> Wi-Fi setup hotspot
      if (millis() - lastBlinkMs >= 200) {
        lastBlinkMs = millis();
        blinkState = (blinkState == HIGH) ? LOW : HIGH;
        ledWrite(blinkState, RS_USER, false);
      }
    } else if (holdMs >= 3000) {
      // 3s..5s: slow blinking (500 ms toggle = 1 Hz)
      if (millis() - lastBlinkMs >= 500) {
        lastBlinkMs = millis();
        blinkState = (blinkState == HIGH) ? LOW : HIGH;
        ledWrite(blinkState, RS_USER, false);
      }
    }
  } else {
    if (wasPressed) {
      uint32_t holdMs = millis() - pressStartMs;
      wasPressed = false;
      ledWrite(LOW, RS_USER, false); // Restore LED off

      if (holdMs >= 10000 && holdMs < 30000) {
        // Credential reset to default (LAN lock OFF) + open Wi-Fi setup portal
        Serial.println(F("[SYSTEM] BOOT button held 10s+: Resetting admin credentials (LAN open) and opening Wi-Fi setup portal."));
        netConsole.println(F("[SYSTEM] Hardware reset: LAN lock disabled + Wi-Fi AP active."));
        commands.resetToDefault();
        consoleAuth.unlockAll();
        diagEngine.clearDtc(Dtc::WARN_DEFAULT_CREDENTIALS);
        wifiStartSetupPortal(true);
        blinkLed(3, 80);
      } else if (holdMs >= 5000 && holdMs < 10000) {
        Serial.println(F("[WiFi] BOOT button held 5s+: Opening Wi-Fi setup portal."));
        wifiStartSetupPortal(true);
        blinkLed(2, 80);
      } else if (holdMs >= 30000) {
        Serial.println(F("[SYSTEM] BOOT button held 30s+: Full factory reset deferred to Step 14."));
      } else {
        Serial.println(F("[SYSTEM] BOOT button released < 5s (ignored)."));
      }
    }
  }
}

// Returns visible display character count, properly ignoring UTF-8 continuation bytes (0x80..0xBF)
void setup() {
  Serial.setTxBufferSize(1024);  // NFR-2.2: 3 KB of heap back; the log goes to the network console
  Serial.begin(115200);
  delay(200);

  App::init();
  eventLog.add(EV_BOOT, 0, RS_BOOT, 0, 0, (uint16_t)esp_reset_reason());  // FR-62.1: first entry of this run
  pinMode(PIN_STATUS_LED, OUTPUT);
  pinMode(PIN_BOOT_BTN, INPUT_PULLUP);
  ledWrite(LOW, RS_BOOT); // Off (active HIGH)

  Serial.printf("[Hardware] Initializing RF transmitter on GPIO%d...\n",
                PIN_RF_DATA);
  telemetryHistory.mountFs();  // mount LittleFS first so admin & schedule backups can restore NVS if wiped
  paramStore.begin();          // every module reads its settings from it
  heatUpModel.begin(millis());
  commands.begin();
  boilerRadio.begin(PIN_RF_DATA);

  // Initialize Multi-Zone Thermal Controller (NC actuator relays)
  thermalZones.begin();

  setupWifi();

  // Initialize 2-Way Network Console (Telnet :23 and /api/console)
  netConsole.begin(&server);
  consoleAuth.begin();
  netConsole.setCommandHandler(handleSerialCommand);

  // Initialize Time & NTP Service
  timeAndWeather.begin();

  // Quick settle for NTP time synchronization (up to 2 seconds)
  uint32_t ntpWaitStart = millis();
  while (!timeAndWeather.isTimeSynced() && (millis() - ntpWaitStart < 2000)) {
    timeAndWeather.update();
    delay(50);
    yield();
  }



  // Initialize Native Passive BLE Scanner (Xiaomi BTHome v2 & PVVX)
  // FR-11.6: the sensors a zone uses (by MAC or alias) always have their place in the sensor table
  bleScanner.setAssignedFn([](const char* mac, const char* name) {
    for (size_t i = 0; i < thermalZones.getZoneCount(); i++) {
      const ThermalZoneConfig& z = thermalZones.getConfig(i);
      if (z.sensorMac[0] && strcasecmp(z.sensorMac, mac) == 0) return true;
      if (z.sensorName[0] && name && strcasecmp(z.sensorName, name) == 0) return true;
    }
    return false;
  });
  bleScanner.begin();

  // Initialize Diagnostic Engine
  diagEngine.begin();

  // Initialize Flash Telemetry History Manager (LittleFS wear-leveling ring buffer)
  telemetryHistory.begin();
  maintenance.begin();
  otaPull.begin();
  cloudClient.begin();

  registerWebRoutes();
  // Initialize Hardware Task Watchdog Timer (90 seconds timeout)
#if defined(ESP_IDF_VERSION_MAJOR) && (ESP_IDF_VERSION_MAJOR >= 5)
  esp_task_wdt_config_t twdt_config = {
      .timeout_ms = 90000,
      .idle_core_mask = 0,
      .trigger_panic = true,
  };
  esp_task_wdt_init(&twdt_config);
#else
  esp_task_wdt_init(90, true);
#endif
  esp_task_wdt_add(NULL);
  Serial.println(
      F("[System] Hardware Task Watchdog Timer (TWDT) armed: 90s."));

  // AR-21: Start control task on Core 1 (priority 3, period 1s, TWDT registered)
  App::startControlTask(&boilerRadio, &thermalZones);

  // Feed TWDT during OTA flash writes so watchdog never triggers
  Update.onProgress([](size_t progress, size_t total) {
    if (esp_task_wdt_status(NULL) == ESP_OK) {
      esp_task_wdt_reset();
    }
    telemetryHistory.noteShutdown("OTA Update");
  });

  // Enable Web OTA on /update (admin / admin123)
#ifdef SH_DEV_OPEN
  httpUpdater.setup(&server, "/update");  // FR-75.6: development profile, /update open
#else
  httpUpdater.setup(&server, "/update", commands.getUser(), commands.getPass());
#endif
  server.begin();

  printBootBannerAndSelfTest();
  diagEngine.resetHeapWatermark();  // PB-134: ignore transient boot-init heap dip
}

void loop() {
  uint32_t loopStart = millis();
  App::feedLoopWatchdog();
  if (softApActive) {
    dnsServer.processNextRequest();
    // Visual Setup AP heartbeat (250 ms ON / 1000 ms OFF) unless BOOT button is held
    if (digitalRead(PIN_BOOT_BTN) == HIGH) {
      ledWrite((millis() % 1250UL) < 250UL ? HIGH : LOW, RS_WIFI, false);
    }
  }
  if (pendingRebootMs != 0 && (int32_t)(millis() - pendingRebootMs) >= 0) {
    ESP.restart();
  }
  server.handleClient();
  netConsole.update();
  bleScanner.update();
  timeAndWeather.update();
  otaPull.update();
  cloudClient.update();
  if (timeAndWeather.isTimeSynced()) {
    boilerRadio.updateRuntimeDayMonth(timeAndWeather.getDay(), timeAndWeather.getMonth());
    thermalZones.updateRuntimeDay(timeAndWeather.getDay());
  }
  telemetryHistory.update();
  diagEngine.update();
  maintenance.update();
  uint32_t advNow = millis();
  plantMonitor.update(advNow);
  heatUpModel.update(advNow);
  solarThrottle.update(advNow);
  cycleAligner.update(advNow);
  humidityComp.update(advNow);
  smartWindow.update(advNow);
  thermalZones.flushPendingNvs();
  zoneController.flushPendingPersistence();
  paramStore.flushAdminBackup();
  updateWifiWatchdog();
  checkPhysicalResetButton();

  // Non-blocking serial command reader
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialBuffer.length() > 0) {
        netConsole.executeCommand(serialBuffer);
        serialBuffer = "";
      }
    } else {
      serialBuffer += c;
    }
  }

  App::recordLoopPass(millis() - loopStart);
}
