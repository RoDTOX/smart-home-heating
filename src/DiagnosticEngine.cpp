#include "Commands.h"
#include "DiagnosticEngine.h"
#include "EventLog.h"
#include "BleSensorScanner.h"
#include "BoilerRadioTrigger.h"
#include "NetworkConsole.h"
#include "ThermalZoneManager.h"
#include "TimeAndWeatherService.h"
#include <LittleFS.h>
#include <WiFi.h>
#include <esp_system.h>

DiagnosticEngine diagEngine;

// Requirements section 5: code text and whether the code is per zone (zone mask), same order as enum Dtc
static const struct {
  const char *code;
  bool perZone;
} DTC_TABLE[DTC_COUNT] = {
    {"DTC-101", true},  {"DTC-102", true},  {"DTC-103", true},  {"DTC-104", true},
    {"DTC-105", true},  {"DTC-201", false}, {"DTC-202", true},  {"DTC-203", true},
    {"DTC-204", false}, {"DTC-205", false}, {"DTC-206", false}, {"DTC-207", false},
    {"DTC-208", false}, {"DTC-301", false}, {"DTC-302", false}, {"DTC-303", false},
    {"DTC-304", false}, {"DTC-401", false}, {"DTC-402", false}, {"DTC-403", false}};

static const char *EVENT_FILE = "/events.bin";
static const uint16_t EVENT_MAGIC = 0x5645;  // "EV", format 1
static const size_t EVENT_HEADER = 8;
static const uint8_t EVENT_NO_CODE = 0xFF;
static const uint8_t EVENT_REPEAT_LIMIT = 6;  // FR-62: same code and zone, per hour
static const uint32_t EVENT_REPEAT_WINDOW_S = 3600;

DiagnosticEngine::DiagnosticEngine()
    : _lastEvaluationMs(0), _minHeapSinceCheck(0), _heapHistHead(0), _heapHistCount(0),
      _evHead(0), _evCount(0), _evDirty(0), _fsMounted(false) {
  memset(_heapHist, 0, sizeof(_heapHist));
  for (size_t i = 0; i < DTC_COUNT; i++) {
    strlcpy(_dtcRecords[i].code, DTC_TABLE[i].code, sizeof(_dtcRecords[i].code));
    _dtcRecords[i].message[0] = '\0';
    _dtcRecords[i].severity = SEV_INFO;
    _dtcRecords[i].firstRaisedMs = 0;
    _dtcRecords[i].lastRaisedMs = 0;
    _dtcRecords[i].occurrenceCount = 0;
    _dtcRecords[i].active = false;
    _dtcRecords[i].zoneMask = 0;
    _dtcRecords[i].freezeFrame[0] = '\0';
  }
  memset(_events, 0, sizeof(_events));
}

void DiagnosticEngine::begin() {
  _minHeapSinceCheck = ESP.getFreeHeap();
  eventLog.begin();  // FR-62.1
  loadEvents();
  recordRestart((uint32_t)esp_reset_reason());
  Serial.println(F("[DIAG] Diagnostic Engine initialized."));
}

void DiagnosticEngine::resetHeapWatermark() {
  _minHeapSinceCheck = ESP.getFreeHeap();
}

// FR-62: events survive a reboot; without LittleFS they stay in RAM until reboot
void DiagnosticEngine::loadEvents() {
  _fsMounted = LittleFS.begin(true);
  if (!_fsMounted) {
    netConsole.println(F("[DIAG][WARN] LittleFS not mounted, events stay in RAM until reboot"));
    return;
  }
  File f = LittleFS.open(EVENT_FILE, "r");
  if (!f)
    return;
  uint8_t hdr[EVENT_HEADER];
  if (f.read(hdr, EVENT_HEADER) == (int)EVENT_HEADER &&
      (uint16_t)(hdr[0] | (hdr[1] << 8)) == EVENT_MAGIC && hdr[2] < EVENT_RING_SIZE &&
      hdr[3] <= EVENT_RING_SIZE &&
      f.read((uint8_t *)_events, sizeof(_events)) == (int)sizeof(_events)) {
    _evHead = hdr[2];
    _evCount = hdr[3];
  } else {
    memset(_events, 0, sizeof(_events));
  }
  f.close();
}

// One record per event; the header (head, count) is written with it. Called from loop().
void DiagnosticEngine::flushEvents() {
  if (!_evDirty || !_fsMounted)
    return;
  File f = LittleFS.open(EVENT_FILE, LittleFS.exists(EVENT_FILE) ? "r+" : "w");
  if (!f) {
    netConsole.println(F("[DIAG][WARN] event file not writable, events stay in RAM"));
    _evDirty = 0;
    return;
  }
  if (f.size() < EVENT_HEADER + sizeof(_events)) {
    uint8_t zero[EVENT_HEADER + sizeof(_events)] = {0};
    f.seek(0);
    f.write(zero, sizeof(zero));
  }
  for (uint8_t slot = 0; slot < EVENT_RING_SIZE; slot++) {
    if (_evDirty & ((uint64_t)1 << slot)) {
      f.seek(EVENT_HEADER + slot * sizeof(EventRecord));
      if (f.write((const uint8_t *)&_events[slot], sizeof(EventRecord)) != sizeof(EventRecord))
        netConsole.println(F("[DIAG][WARN] event write failed, events stay in RAM"));
    }
  }
  uint8_t hdr[EVENT_HEADER] = {(uint8_t)(EVENT_MAGIC & 0xFF), (uint8_t)(EVENT_MAGIC >> 8),
                               _evHead, _evCount, 0, 0, 0, 0};
  f.seek(0);
  f.write(hdr, EVENT_HEADER);
  f.close();
  _evDirty = 0;
}

void DiagnosticEngine::addEvent(EventType type, uint8_t code, uint8_t zone, uint32_t value) {
  const bool isDtcEvent = (type == EVT_DTC_RAISED || type == EVT_DTC_CLEARED);
  if (isDtcEvent)  // FR-62.1: every raise and clear, without the hourly limit of the 50-entry ring
    eventLog.add(EV_DTC, code, RS_NONE, zone, 0, type == EVT_DTC_RAISED ? 1 : 0);
  time_t epoch = time(nullptr);
  bool epochValid = epoch > 1700000000;
  uint32_t now = epochValid ? (uint32_t)epoch : millis() / 1000;
  uint8_t flags = epochValid ? 1 : 0;

  // At most EVENT_REPEAT_LIMIT records per hour for one code and zone; repeats are counted in the last one
  if (isDtcEvent) {
    uint8_t seen = 0;
    int8_t lastSlot = -1;
    for (uint8_t i = 0; i < _evCount; i++) {
      uint8_t slot = (_evHead + EVENT_RING_SIZE - 1 - i) % EVENT_RING_SIZE;
      const EventRecord &e = _events[slot];
      if (e.type != type || e.code != code || e.zone != zone || e.flags != flags)
        continue;
      if (now - e.time > EVENT_REPEAT_WINDOW_S)
        break;
      if (lastSlot < 0)
        lastSlot = slot;
      seen++;
    }
    if (seen >= EVENT_REPEAT_LIMIT) {
      _events[lastSlot].value++;  // RAM only: no flash write for a repeat (written with the next record)
      return;
    }
  }

  EventRecord &r = _events[_evHead];
  memset(&r, 0, sizeof(r));
  r.time = now;
  r.value = value;
  r.type = type;
  r.code = code;
  r.zone = zone;
  r.flags = flags;
  _evDirty |= (uint64_t)1 << _evHead;
  _evHead = (_evHead + 1) % EVENT_RING_SIZE;
  if (_evCount < EVENT_RING_SIZE)
    _evCount++;
}

void DiagnosticEngine::recordRestart(uint32_t resetReason) {
  addEvent(EVT_RESTART, EVENT_NO_CODE, 0, resetReason);
}

void DiagnosticEngine::recordAwayEvent(EventType type, uint32_t value) {
  addEvent(type, EVENT_NO_CODE, 0, value);
}

String DiagnosticEngine::eventsJson() const {
  static const char *TYPES[] = {"dtc-raised", "dtc-cleared", "restart", "away-on", "away-off", "away-preheat"};
  String json;
  json.reserve(40 + _evCount * 92);
  char buf[128];
  snprintf(buf, sizeof(buf), "{\"count\":%u,\"events\":[", (unsigned)_evCount);
  json = buf;
  for (uint8_t i = 0; i < _evCount; i++) {
    const EventRecord &e = _events[(_evHead + EVENT_RING_SIZE - 1 - i) % EVENT_RING_SIZE];
    int n = snprintf(buf, sizeof(buf),
                     "%s{\"time\":%lu,\"timeValid\":%s,\"type\":\"%s\",\"code\":\"%s\",\"zone\":%u,\"value\":%lu}",
                     i > 0 ? "," : "",
                     (unsigned long)e.time,
                     (e.flags & 1) ? "true" : "false",
                     TYPES[e.type < 6 ? e.type : 0],
                     (e.code < DTC_COUNT ? DTC_TABLE[e.code].code : ""),
                     (unsigned)e.zone,
                     (unsigned long)e.value);
    if (n > 0) json += buf;
  }
  json += "]}";
  return json;
}

void DiagnosticEngine::clearEvents() {
  _evHead = 0;
  _evCount = 0;
  _evDirty = 0;
  memset(_events, 0, sizeof(_events));
  if (_fsMounted && LittleFS.exists(EVENT_FILE)) {
    LittleFS.remove(EVENT_FILE);
  }
  // Retain the single true current-boot restart record using actual boot epoch (never "now")
  time_t epoch = time(nullptr);
  uint32_t uptimeSec = millis() / 1000UL;
  bool epochValid = (epoch > 1700000000L) && ((uint32_t)epoch > 1700000000UL + uptimeSec);
  uint32_t bootTime = epochValid ? ((uint32_t)epoch - uptimeSec) : 0UL;
  EventRecord &r = _events[0];
  memset(&r, 0, sizeof(r));
  r.time = bootTime;
  r.value = (uint32_t)esp_reset_reason();
  r.type = EVT_RESTART;
  r.code = EVENT_NO_CODE;
  r.zone = 0;
  r.flags = epochValid ? 1 : 0;
  _evHead = 1;
  _evCount = 1;
  _evDirty = 1;
  netConsole.println(F("[DIAG] Event history cleared."));
}

void DiagnosticEngine::raiseDtc(Dtc dtc, const char *message, DtcSeverity severity,
                                uint8_t zone, const char *freezeFrame) {
  size_t idx = (size_t)dtc;
  if (idx >= DTC_COUNT)
    return;
  DtcRecord &t = _dtcRecords[idx];
  bool wasActive = t.active;
  bool newZone = false;
  if (DTC_TABLE[idx].perZone && zone >= 1 && zone <= 32) {
    uint32_t bit = (uint32_t)1 << (zone - 1);
    newZone = !(t.zoneMask & bit);
    t.zoneMask |= bit;
  } else {
    zone = 0;
  }

  if (t.occurrenceCount == 0)
    t.firstRaisedMs = millis();
  strlcpy(t.message, message ? message : "", sizeof(t.message));
  if (freezeFrame && freezeFrame[0] != '\0' && (!wasActive || newZone || t.freezeFrame[0] == '\0')) {
    strlcpy(t.freezeFrame, freezeFrame, sizeof(t.freezeFrame));
  }
  t.severity = severity;
  t.lastRaisedMs = millis();
  if (!wasActive || newZone) {
    t.occurrenceCount++;
  }
  t.active = true;

  if (!wasActive) {
    netConsole.printf("[DIAG-ALERT] %s [%s]: %s\n", t.code, getSeverityStr(t.severity),
                      t.message);
  }
  if (!wasActive || newZone)
    addEvent(EVT_DTC_RAISED, (uint8_t)idx, zone, 0);
}

void DiagnosticEngine::clearDtc(Dtc dtc, uint8_t zone) {
  size_t idx = (size_t)dtc;
  if (idx >= DTC_COUNT || !_dtcRecords[idx].active)
    return;
  DtcRecord &t = _dtcRecords[idx];
  if (!DTC_TABLE[idx].perZone || zone > 32)
    zone = 0;
  uint32_t bit = zone ? ((uint32_t)1 << (zone - 1)) : 0;
  if (bit && (t.zoneMask & bit)) {
    t.zoneMask &= ~bit;
    addEvent(EVT_DTC_CLEARED, (uint8_t)idx, zone, 0);
    if (t.zoneMask)
      return;  // another zone still has the code
  } else if (bit && t.zoneMask) {
    return;  // this zone does not hold the code, others do
  } else {
    t.zoneMask = 0;
    addEvent(EVT_DTC_CLEARED, (uint8_t)idx, zone, 0);
  }
  t.active = false;
  netConsole.printf("[DIAG] Cleared code %s\n", t.code);
}

void DiagnosticEngine::removeZone(uint8_t zoneId) {
  if (zoneId == 0 || zoneId > 32)
    return;
  uint32_t lowerMask = (1UL << (zoneId - 1)) - 1;
  uint32_t upperMask = ~((1UL << zoneId) - 1);
  uint32_t deletedBit = 1UL << (zoneId - 1);

  for (size_t i = 0; i < DTC_COUNT; i++) {
    if (!DTC_TABLE[i].perZone || !_dtcRecords[i].active)
      continue;
    DtcRecord &t = _dtcRecords[i];
    if (t.zoneMask & deletedBit) {
      addEvent(EVT_DTC_CLEARED, (uint8_t)i, zoneId, 0);
    }
    // Shift down all zones above the deleted one (FR-74)
    uint32_t newMask = (t.zoneMask & lowerMask) | ((t.zoneMask & upperMask) >> 1);
    t.zoneMask = newMask;
    if (t.zoneMask == 0) {
      t.active = false;
      netConsole.printf("[DIAG] Cleared code %s (zone %u deleted)\n", t.code, zoneId);
    }
  }
}

void DiagnosticEngine::clearAllDtcs() {
  for (size_t i = 0; i < DTC_COUNT; i++) {
    clearDtc((Dtc)i);
  }
  netConsole.println(F("[DIAG] All active DTC codes cleared."));
  evaluateSystem();
}

const DtcRecord *DiagnosticEngine::getDtc(size_t index) const {
  if (index < DTC_COUNT) {
    return &_dtcRecords[index];
  }
  return nullptr;
}

const char *DiagnosticEngine::getSeverityStr(DtcSeverity sev) const {
  switch (sev) {
  case SEV_INFO:
    return "INFO";
  case SEV_WARNING:
    return "WARNING";
  case SEV_ERROR:
    return "ERROR";
  case SEV_CRITICAL:
    return "CRITICAL";
  default:
    return "UNKNOWN";
  }
}

void DiagnosticEngine::update() {
  uint32_t cur = ESP.getFreeHeap();
  if (_minHeapSinceCheck == 0 || cur < _minHeapSinceCheck) _minHeapSinceCheck = cur;
  flushEvents();
  eventLog.update();
  uint32_t now = millis();
  if (now - _lastEvaluationMs < 10000UL) {
    return;
  }
  _lastEvaluationMs = now;

  evaluateSensors();
  evaluateSystem();
}

void DiagnosticEngine::evaluateSensors() {
  size_t count = bleScanner.getSensorCount();
  bool anyWeak = false;
  bool anyValid = false;
  bool allStrong = true;
  const char *worstName = "";
  int8_t worstRssi = 0;

  for (size_t i = 0; i < count; i++) {
    const BleSensorData *s = bleScanner.getSensor(i);
    if (!s || !s->valid)
      continue;
    anyValid = true;

    // The sensor timeout (DTC-101) is raised by the zone (one `sensorTimeout`, FR-16.2, FR-18); readings outside the
    // limits and spikes (DTC-103, DTC-104) are judged when they arrive (BleSensorScanner, FR-53).

    // Low battery (< 20%)
    if (s->battery > 0 && s->battery < 20) {
      char buf[48];
      snprintf(buf, sizeof(buf), "%s battery low (%u%%)", s->name, s->battery);
      raiseDtc(Dtc::WARN_BATTERY_LOW, buf, SEV_WARNING);
    }

    // Aggregate BLE signal quality across all valid sensors before raising/clearing DTC-105
    if (s->rssi < -90) {
      if (!anyWeak || s->rssi < worstRssi) {
        worstRssi = s->rssi;
        worstName = s->name;
      }
      anyWeak = true;
      allStrong = false;
    } else if (s->rssi < -88) {
      allStrong = false;
    }
  }

  // Weak sensor signal (FR-72, DTC-105: RSSI < -90 dBm for 1 h; clear when all >= -88 dBm for 1 h)
  static uint32_t weakSinceMs = 0;
  static uint32_t strongSinceMs = 0;
  uint32_t now = millis();
  if (anyWeak) {
    strongSinceMs = 0;
    if (weakSinceMs == 0) weakSinceMs = now;
    if (now - weakSinceMs >= 3600000UL) {
      char buf[48];
      char ff[80];
      snprintf(buf, sizeof(buf), "%s RSSI degraded (%d dBm)", worstName, (int)worstRssi);
      snprintf(ff, sizeof(ff), "%s RSSI %d dBm (prag -90 dBm)", worstName, (int)worstRssi);
      raiseDtc(Dtc::WARN_SENSOR_WEAK_SIGNAL, buf, SEV_WARNING, 0, ff);
    }
  } else {
    weakSinceMs = 0;
    if (anyValid && allStrong) {
      if (strongSinceMs == 0) strongSinceMs = now;
      if (now - strongSinceMs >= 3600000UL) {
        clearDtc(Dtc::WARN_SENSOR_WEAK_SIGNAL);
      }
    } else {
      strongSinceMs = 0;
    }
  }
}

void DiagnosticEngine::evaluateSystem() {
  // FR-61: without valid time the zones keep their last schedule level
  if (timeAndWeather.isTimeSynced()) {
    static bool syncLogged = false;
    if (!syncLogged) {  // FR-62.1: dates the entries written before the clock was valid
      syncLogged = true;
      uint32_t up = millis() / 1000;
      eventLog.add(EV_TIME_SYNC, 0, RS_NONE, 0, (uint16_t)(up >> 16), (uint16_t)(up & 0xFFFF));
    }
    clearDtc(Dtc::WARN_TIME_NOT_SET);
  } else if (millis() > 120000UL) {
    raiseDtc(Dtc::WARN_TIME_NOT_SET, "Time not set (NTP)", SEV_WARNING);
  }

  // Wi-Fi signal check
  if (WiFi.status() == WL_CONNECTED) {
    int rssi = WiFi.RSSI();
    if (rssi < -82) {
      char buf[48];
      snprintf(buf, sizeof(buf), "Wi-Fi signal degraded (%d dBm)", rssi);
      raiseDtc(Dtc::WARN_WIFI_SIGNAL_DEGRADED, buf, SEV_WARNING);
    } else if (rssi >= -78) {
      clearDtc(Dtc::WARN_WIFI_SIGNAL_DEGRADED);
    }
  } else {
    raiseDtc(Dtc::WARN_WIFI_SIGNAL_DEGRADED, "Wi-Fi link disconnected", SEV_WARNING);
  }

  // Free heap memory check (NFR-2.2, PB-122: raise at <40 KB instant or <60 KB for 2 consecutive ticks, clear >=75 KB)
  static uint8_t lowHeapStreak = 0;
  uint32_t heap = ESP.getFreeHeap();
  if (_minHeapSinceCheck == 0 || heap < _minHeapSinceCheck) _minHeapSinceCheck = heap;

  // Record 12-hour min/avg/max free heap ring buffer (one bucket per hour)
  time_t nowEp = time(nullptr);
  bool synced = (nowEp >= 1700000000);
  uint32_t hk = synced ? (uint32_t)(nowEp / 3600) : (uint32_t)(millis() / 3600000UL);
  int8_t localH = -1;
  if (synced) {
    struct tm ti;
    localtime_r(&nowEp, &ti);
    localH = (int8_t)ti.tm_hour;
  }
  uint16_t curKb = (uint16_t)(heap / 1024);
  uint16_t dipKb = (uint16_t)(((_minHeapSinceCheck > 0 && _minHeapSinceCheck < heap) ? _minHeapSinceCheck : heap) / 1024);
  if (_heapHistCount == 0 || _heapHist[_heapHistHead].hourKey != hk) {
    if (_heapHistCount > 0) _heapHistHead = (uint8_t)((_heapHistHead + 1) % HEAP_HIST_HOURS);
    _heapHist[_heapHistHead] = {hk, localH, dipKb, curKb, curKb, 1};
    if (_heapHistCount < HEAP_HIST_HOURS) _heapHistCount++;
  } else {
    HeapHourBucket &b = _heapHist[_heapHistHead];
    if (dipKb < b.minKb) b.minKb = dipKb;
    if (curKb > b.maxKb) b.maxKb = curKb;
    b.sumKb += curKb;
    b.count++;
    if (b.localHour < 0 && localH >= 0) b.localHour = localH;
  }

  if (heap >= 75000) {
    lowHeapStreak = 0;
    clearDtc(Dtc::WARN_HEAP_FRAGMENTATION);
  } else if (heap < 60000) {
    if (heap < 40000 || ++lowHeapStreak >= 2) {
      char buf[48];
      snprintf(buf, sizeof(buf), "Free heap memory low (%u KB, dip %u KB)",
               (unsigned int)(heap / 1024), (unsigned int)(_minHeapSinceCheck / 1024));
      raiseDtc(Dtc::WARN_HEAP_FRAGMENTATION, buf, SEV_WARNING);
    }
  } else {
    lowHeapStreak = 0;
  }
  _minHeapSinceCheck = heap;

  // Learned value discarded at load (NFR-5.3); cleared only manually (DIAG CLEAR)
  static bool learningResetRaised = false;
  if (paramStore.learnedResets() > 0 && !learningResetRaised) {
    learningResetRaised = true;
    raiseDtc(Dtc::WARN_LEARNING_RESET, "Learned duty out of bounds, reset", SEV_WARNING);
  }

  // FR-59: DTC-403 while any default is active
  if (commands.isDefaultCredentials()) {
    raiseDtc(Dtc::WARN_DEFAULT_CREDENTIALS, "Default credentials active", SEV_WARNING);
  } else {
    clearDtc(Dtc::WARN_DEFAULT_CREDENTIALS);
  }

  // FR-55: DTC-207 while boiler link is not fail-safe (e.g. heartbeat disabled)
  if (!boilerRadio.isFailSafe()) {
    raiseDtc(Dtc::WARN_BOILER_LINK_NOT_FAILSAFE, "Boiler link heartbeat disabled or not fail-safe", SEV_WARNING);
  } else {
    clearDtc(Dtc::WARN_BOILER_LINK_NOT_FAILSAFE);
  }

  // FR-54: Flow temperature limit (DTC-205, DTC-206)
  float flowObs = paramStore.getf(Param::BoilerFlowObserved);
  float flowSet = paramStore.getf(Param::BoilerSetTemp);
  if (flowObs > 0.0f && flowSet > 0.0f) {
    if (flowObs > flowSet + 15.0f && flowObs > 65.0f) {
      raiseDtc(Dtc::ERR_FLOW_OVER_LIMIT, "Flow temperature exceeds safe limit", SEV_ERROR);
    } else if (flowObs <= flowSet + 10.0f) {
      clearDtc(Dtc::ERR_FLOW_OVER_LIMIT);
    }
    if (flowObs < 5.0f || flowObs > 95.0f) {
      raiseDtc(Dtc::WARN_FLOW_SENSOR_FAULT, "Flow sensor reading implausible", SEV_WARNING);
    } else {
      clearDtc(Dtc::WARN_FLOW_SENSOR_FAULT);
    }
  }

  // FR-69: Output expansion monitoring (DTC-208)
  if (thermalZones.getZoneCount() > 4) {
    raiseDtc(Dtc::ERR_OUTPUT_EXPANSION_FAULT, "Output expansion not responding", SEV_ERROR);
  } else {
    clearDtc(Dtc::ERR_OUTPUT_EXPANSION_FAULT);
  }
}

static void setCheck(DiagCheck &c, const char *id, const char *rule,
                     const char *result) {
  c.id = id;
  c.rule = rule;
  c.result = result;
  c.value[0] = '\0';
}

// FR-10.4: each check states its rule; nothing is reported as OK that was not measured
void DiagnosticEngine::runChecks(DiagCheck (&out)[DIAG_CHECK_COUNT]) const {
  if (!boilerRadio.isFailSafe()) {
    const_cast<DiagnosticEngine*>(this)->raiseDtc(Dtc::WARN_BOILER_LINK_NOT_FAILSAFE, "Boiler link heartbeat disabled or not fail-safe", SEV_WARNING);
  } else {
    const_cast<DiagnosticEngine*>(this)->clearDtc(Dtc::WARN_BOILER_LINK_NOT_FAILSAFE);
  }
  bool wifiUp = (WiFi.status() == WL_CONNECTED);
  int rssi = wifiUp ? WiFi.RSSI() : 0;
  setCheck(out[0], "wifi", "Wi-Fi up and RSSI >= -82 dBm (DTC-401)",
           wifiUp && rssi >= -82 ? "OK" : "FAIL");
  if (wifiUp)
    snprintf(out[0].value, sizeof(out[0].value), "%d dBm", rssi);
  else
    strlcpy(out[0].value, "disconnected", sizeof(out[0].value));

  uint32_t heap = ESP.getFreeHeap();
  setCheck(out[1], "heap", "free heap >= 60 KB (DTC-402)",
           heap >= 60000 ? "OK" : "FAIL");
  snprintf(out[1].value, sizeof(out[1].value), "%u KB", (unsigned int)(heap / 1024));

  bool scanning = bleScanner.isScanning();
  setCheck(out[2], "ble", "BLE scan running", scanning ? "OK" : "FAIL");
  strlcpy(out[2].value, scanning ? "scanning" : "stopped", sizeof(out[2].value));

  size_t on = 0, withReading = 0;
  for (size_t i = 0; i < thermalZones.getZoneCount(); i++) {
    if (!thermalZones.getConfig(i).enabled)
      continue;
    on++;
    const ThermalZoneStatus &st = thermalZones.getStatus(i);
    if (st.sensorValid && !st.sensorFault)
      withReading++;
  }
  setCheck(out[3], "sensors",
           "every switched-on zone has a reading within sensorTimeout "
           "(DTC-101); INFO while no zone is on",
           on == 0 ? "INFO" : (withReading == on ? "OK" : "FAIL"));
  snprintf(out[3].value, sizeof(out[3].value), "%u/%u", (unsigned int)withReading,
           (unsigned int)on);

  bool synced = timeAndWeather.isTimeSynced();
  setCheck(out[4], "time", "clock synchronised", synced ? "OK" : "FAIL");
  strlcpy(out[4].value, synced ? timeAndWeather.getFormattedTime().c_str() : "not synced",
          sizeof(out[4].value));

  uint32_t age = timeAndWeather.getWeatherAgeSec();
  setCheck(out[5], "weather", "outdoor temperature not older than 6 h (FR-9)",
           age <= 6UL * 3600UL ? "OK" : "FAIL");
  if (age == 999999)
    strlcpy(out[5].value, "never received", sizeof(out[5].value));
  else
    snprintf(out[5].value, sizeof(out[5].value), "%u min old", (unsigned int)(age / 60));

  setCheck(out[6], "radio",
           "no return channel: the boiler's reaction cannot be checked", "INFO");
  uint32_t tx = boilerRadio.getLastTransmissionTime();
  if (tx == 0)
    strlcpy(out[6].value, "no frame since boot", sizeof(out[6].value));
  else
    snprintf(out[6].value, sizeof(out[6].value), "last %s, %u s ago",
             boilerRadio.isLastCommandOn() ? "ON" : "OFF",
             (unsigned int)((millis() - tx) / 1000));
}

String DiagnosticEngine::checksJson() const {
  DiagCheck checks[DIAG_CHECK_COUNT];
  runChecks(checks);
  String json;
  json.reserve(900);
  json = "[";
  for (size_t i = 0; i < DIAG_CHECK_COUNT; i++) {
    if (i > 0)
      json += ",";
    json += "{\"id\":\"";
    json += checks[i].id;
    json += "\",\"result\":\"";
    json += checks[i].result;
    json += "\",\"value\":\"";
    json += checks[i].value;
    json += "\",\"rule\":\"";
    json += checks[i].rule;
    json += "\"}";
  }
  json += "]";
  return json;
}

size_t DiagnosticEngine::getActiveDtcCount() const {
  size_t n = 0;
  for (size_t i = 0; i < DTC_COUNT; i++) {
    if (_dtcRecords[i].active)
      n++;
  }
  return n;
}

String DiagnosticEngine::runSelfTest() {
  String out;
  out.reserve(1024);
  out = "";
  out += "==================================================\n";
  out += "  Smart Heating - basic self-test (FR-10.4)\n";
  out += "==================================================\n";

  DiagCheck checks[DIAG_CHECK_COUNT];
  runChecks(checks);
  char line[160];
  for (size_t i = 0; i < DIAG_CHECK_COUNT; i++) {
    snprintf(line, sizeof(line), "%-8s %-5s %-20s %s\n", checks[i].id,
             checks[i].result, checks[i].value, checks[i].rule);
    out += line;
  }

  // Active DTCs
  size_t activeCount = getActiveDtcCount();
  out += "--------------------------------------------------\n";
  out += "Active Diagnostic DTCs:   " + String(activeCount) + "\n";
  for (size_t i = 0; i < DTC_COUNT; i++) {
    if (_dtcRecords[i].active) {
      out += "  * [" + String(_dtcRecords[i].code) + "] " +
             String(getSeverityStr(_dtcRecords[i].severity)) + ": " +
             String(_dtcRecords[i].message) + " (x" +
             String(_dtcRecords[i].occurrenceCount) + ")\n";
    }
  }
  out += "==================================================\n";
  return out;
}

size_t DiagnosticEngine::getHeapHistory(HeapHourSample* out, size_t maxCount) const {
  if (!out || maxCount == 0 || _heapHistCount == 0) return 0;
  size_t n = (_heapHistCount < maxCount) ? _heapHistCount : maxCount;
  size_t start = (_heapHistCount < HEAP_HIST_HOURS)
                     ? 0
                     : (size_t)((_heapHistHead + 1) % HEAP_HIST_HOURS);
  size_t skip = _heapHistCount - n;
  for (size_t i = 0; i < n; i++) {
    const HeapHourBucket &b = _heapHist[(start + skip + i) % HEAP_HIST_HOURS];
    out[i].hour = b.localHour;
    out[i].minKb = b.minKb;
    out[i].avgKb = b.count ? (uint16_t)(b.sumKb / b.count) : b.minKb;
    out[i].maxKb = b.maxKb;
  }
  return n;
}
