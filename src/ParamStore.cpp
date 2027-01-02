#include "ParamStore.h"
#include "AdminBackupCodec.h"
#include "Config.h"
#include "NetworkConsole.h"
#include "TelemetryHistoryManager.h"
#include <Preferences.h>
#include <nvs.h>

ParamStore paramStore;

// Schema of the NVS layout below. Version 1 replaces the per-module keys used up to firmware 1.2.0
// (namespaces "zones", "boiler", "location", "passport"), copied once by migrateLegacy(). The old keys are kept
// (not cleared) during migration step 1, so flashing back the previous firmware still finds its settings.
static const uint8_t SCHEMA_VERSION = 1;

static const char* NS_CFG = "cfg";      // parameters, schema, location
static const char* NS_ZONE = "zone";    // ZoneRecord per zone
static const char* NS_LEARN = "learn";  // learned TPI base duty per zone
static const char* NS_STATE = "state";  // persistent state
static const char* NS_BLOB = "sched";   // schedule blob (owned by the schedule)

// Defaults and ranges are requirements §6 (process rule R2), written in the parameter's own unit and stored as
// value * scale. tools/sh_process_check.py reads these rows and compares them with §6.
#define P(name, key, def, lo, hi, scale, flags) \
    {name, key, (int32_t)((def) * (scale) + 0.5f), (int32_t)((lo) * (scale) + 0.5f), (int32_t)((hi) * (scale) + 0.5f), scale, flags}

static const ParamDef PARAMS[(uint8_t)Param::Count] = {
    P("interlockDelay", "intlk", 180, 120, 600, 1, P_AUTH),
    P("overrun", "ovr", 180, 180, 600, 1, P_AUTH),
    P("burnerMinRun", "brun", 180, 120, 600, 1, P_AUTH),
    P("burnerMinPause", "bpause", 180, 120, 600, 1, P_AUTH),
    P("hysteresis", "hyst", 0.3, 0.1, 1.0, 100, P_NONE),
    P("sensorTimeout", "stout", 1200, 60, 3600, 1, P_AUTH),
    P("frostTemp", "frost", 12.0, 8.0, 16.0, 10, P_AUTH),
    P("windowThreshold", "window", 1.2, 0.2, 2.0, 10, P_NONE),
    P("hbInterval", "hb", 60, 30, 900, 1, P_AUTH),
    P("boilerLinkHeartbeat", "hb_en", 1, 0, 1, 1, P_AUTH),
    P("openLoopBypass", "olb", 0, 0, 1, 1, P_AUTH),
    P("actuatorType", "act", 0, 0, 1, 1, P_AUTH),
    P("pumpOutput", "pump", 0, 0, 1, 1, P_AUTH),
    P("boilerSetTemp", "btset", 40, 25, 60, 1, P_NONE),
    P("boilerFlowObserved", "btflow", 43, 25, 65, 1, P_NONE),
    P("gasFlameRate", "grate", 0.60f, 0.20f, 2.50f, 100, P_NONE),
    P("boilerPowerKw", "bkw", 24, 10, 45, 1, P_NONE),
    P("gasPrice", "gprice", 3.30f, 1.00f, 10.00f, 100, P_NONE),
    P("loginAttempts", "lgtry", 5, 3, 10, 1, P_NONE),
    P("loginLockout", "lglock", 300, 60, 3600, 1, P_NONE),
    P("telnetLoginTimeout", "tntout", 60, 30, 300, 1, P_NONE),
    P("validMin", "vmin", 5, 0, 10, 10, P_AUTH),
    P("validMax", "vmax", 45, 35, 50, 10, P_AUTH),
    P("maxJump", "mjump", 2.0, 0.5, 5.0, 10, P_AUTH),
    P("manualTimeout", "mtout", 10800, 3600, 21600, 1, P_NONE),
    P("boostDuration", "bdur", 14400, 3600, 21600, 1, P_NONE),
    P("heatLimit", "hlim", 15, 10, 18, 1, P_NONE),
    P("seasonOnDays", "son", 2, 1, 7, 1, P_NONE),
    P("seasonOffDays", "soff", 5, 1, 10, 1, P_NONE),
    P("seasonMode", "smode", 0, 0, 2, 1, P_NONE),
    P("heatingType", "htype", 0, 0, 1, 1, P_AUTH),
    P("boilerLinkType", "bltype", 0, 0, 2, 1, P_AUTH),
    P("faultDuty", "fduty", 20, 0, 30, 1, P_NONE),
    P("faultFrostOutdoor", "ffrost", 5, -10, 10, 1, P_NONE),
    P("exerciseIdleDays", "ex_days", 14, 7, 14, 1, P_NONE),
    P("selfTestBurn", "st_burn", 10, 5, 20, 1, P_NONE),
    P("overheatMargin", "ov_mrg", 2.0f, 1.0f, 5.0f, 10, P_NONE),
    P("overheatTime", "ov_tim", 60, 30, 180, 1, P_NONE),
    P("noEffectDuty", "ne_dty", 50, 30, 100, 1, P_NONE),
    P("noEffectTime", "ne_tim", 6, 1, 12, 1, P_NONE),
    P("noEffectRise", "ne_ris", 0.2f, 0.1f, 1.0f, 10, P_NONE),
    P("solarLimit", "sol_lim", 400, 200, 800, 1, P_NONE),
    P("solarReduction", "sol_red", 30, 10, 60, 1, P_NONE),
    P("minLoops", "min_loops", 3, 1, 7, 1, P_NONE),
    P("gasBillingDay", "gbill", 1, 1, 28, 1, P_NONE),
    P("windowFloorPauseMin", "wfpmin", 30, 5, 180, 1, P_NONE),
};

static const char* STATE_KEYS[(uint8_t)StateKey::Count] = {
    "auto", "as_epoch", "b_on", "rt_tot", "rt_today", "rt_yest", "rt_mon", "rt_lmon", "rt_day", "rt_month", "zcount",
    "mindex", "msec", "mepoch", "gmig", "gcomp", "s_heat", "s_don", "s_doff", "s_dkey", "aw_until",
};

static const uint8_t DEFAULT_PINS[3] = {PIN_RELAY_ZONE_1, PIN_RELAY_ZONE_2, PIN_RELAY_ZONE_3};

bool ParamStore::validRelayPin(uint8_t pin) {
    return pin == PIN_RELAY_ZONE_1 || pin == PIN_RELAY_ZONE_2 || pin == PIN_RELAY_ZONE_3 || pin == PIN_RELAY_SPARE;
}

static bool validPin(uint8_t pin) {
    return ParamStore::validRelayPin(pin);
}

static bool terminated(const char* s, size_t len) {
    return memchr(s, '\0', len) != nullptr;
}

static const char* zoneKey(size_t i) {
    static char key[8];
    snprintf(key, sizeof(key), "z%u", (unsigned)i);
    return key;
}

static const char* bandKey(size_t i) {
    static char key[8];
    snprintf(key, sizeof(key), "b%u", (unsigned)i);
    return key;
}

static const char* heatKey(size_t i) {
    static char key[8];
    snprintf(key, sizeof(key), "h%u", (unsigned)i);
    return key;
}

// ------------------------------------------------------------------------------------------------------------

const ParamDef& ParamStore::def(Param p) {
    return PARAMS[(uint8_t)p < (uint8_t)Param::Count ? (uint8_t)p : 0];
}

bool ParamStore::inRange(Param p, int32_t raw) const {
    const ParamDef& d = def(p);
    return raw >= d.min && raw <= d.max;
}

int32_t ParamStore::toRaw(Param p, float value) {
    return (int32_t)lroundf(value * def(p).scale);
}

void ParamStore::recordWriteResult(const char* what, bool ok) {
    _lastWriteOk = ok;
    if (!ok) {
        _writeFailCount++;
        nvs_stats_t st = {0};
        nvs_get_stats(NULL, &st);
        Serial.printf("[Params][ERR] NVS write failed: %s (nvs %u/%u, fails=%lu)\n",
                      what ? what : "?", (unsigned)st.used_entries, (unsigned)st.total_entries,
                      (unsigned long)_writeFailCount);
        netConsole.printf("[Params][ERR] NVS write failed: %s (nvs %u/%u, fails=%lu)\n",
                          what ? what : "?", (unsigned)st.used_entries, (unsigned)st.total_entries,
                          (unsigned long)_writeFailCount);
    }
}

bool ParamStore::set(Param p, int32_t raw) {
    if (!inRange(p, raw)) return false;
    if (_values[(uint8_t)p] != raw) {
        _values[(uint8_t)p] = raw;
        bool ok = writeParam(p);
        if (ok) _adminBackupDirty = true;
        return ok;
    }
    return true;
}

bool ParamStore::setf(Param p, float value) {
    return set(p, toRaw(p, value));
}

void ParamStore::defaultZone(size_t i, ZoneRecord& z) {
    memset(&z, 0, sizeof(z));
    // FR-11.1: no installation data in firmware; the zone stays off until it is mapped at commissioning.
    snprintf(z.name, sizeof(z.name), "Zone %u", (unsigned)(i + 1));
    z.relayPin = i < 3 ? DEFAULT_PINS[i] : 0;  // 0: no output (a slot beyond the zones in use)
    z.enabled = 0;
    z.circuits = (i == 0) ? 3 : 2; // reference: 3 / 2 / 2 circuits (FR-63)
    z.humidityComp = 0;            // FR-71: opt-in, default off
    z.heatingType = 0;             // default HEATING_TYPE_FLOOR
    z.targetC10 = (int16_t)lroundf(DEFAULT_SETPOINT_TEMP * 10);
    z.controlMode = (z.relayPin == 0) ? 1 : 0;
    z.bypassNeedsPump = 0;
}

bool ParamStore::validZone(const ZoneRecord& z) {
    bool pinOk = (z.controlMode == 0)
        ? (validPin(z.relayPin) || (z.relayPin == 0 && z.enabled == 0))
        : (z.relayPin == 0);
    return terminated(z.name, sizeof(z.name)) && terminated(z.sensorMac, sizeof(z.sensorMac)) &&
           terminated(z.sensorName, sizeof(z.sensorName)) && pinOk && z.enabled <= 1 &&
           z.solarGain <= 1 && z.circuits >= 1 && z.circuits <= 16 && z.humidityComp <= 1 && z.heatingType <= 1 &&
           z.offsetC10 >= -30 && z.offsetC10 <= 30 && z.targetC10 >= 50 && z.targetC10 <= 300 &&
           z.controlMode <= 2 && z.bypassNeedsPump <= 1;
}

bool ParamStore::validLocation(const char* coords) {
    if (!coords) return false;
    float lat, lon;
    char tail;
    if (sscanf(coords, " %f , %f %c", &lat, &lon, &tail) != 2) return false;
    return lat >= -90.0f && lat <= 90.0f && lon >= -180.0f && lon <= 180.0f;
}

// ------------------------------------------------------------------------------------------------------------

void ParamStore::begin() {
    for (uint8_t p = 0; p < (uint8_t)Param::Count; p++) _values[p] = PARAMS[p].def;
    for (size_t i = 0; i < PARAM_ZONES; i++) _learned[i] = 0;
    memset(_state, 0, sizeof(_state));
    _state[(uint8_t)StateKey::AutoMode] = 1;
    _state[(uint8_t)StateKey::SeasonDayKey] = 0xFFFFFFFFu;
    _state[(uint8_t)StateKey::SeasonHeating] = 1;  // a new controller heats until the weather says otherwise (FR-12.2)
    _state[(uint8_t)StateKey::GasMeterBaseIndex] = 0; // not calibrated: the user sets the meter reading (FR-35.1)
    _location[0] = '\0';

    Preferences prefs;
    _schema = 0;
    if (prefs.begin(NS_CFG, true)) {
        _schema = prefs.getUChar("schema", 0);
        prefs.end();
    }
    if (_schema == 0) {
        if (!hasLegacyKeys() && restoreFromAdminBackup()) {
            return;
        }
        migrateLegacy();  // no schema key: first boot of this layout (or pre-1.2.0 migration)
        if (_schema >= 1) flushAdminBackup(true);
    } else {
        if (_schema != SCHEMA_VERSION) {
            // Written by another firmware version: never overwrite it with defaults, load with range checks
            netConsole.printf("[Params] NVS schema %u, this firmware knows %u - loading with range checks\n",
                              _schema, SCHEMA_VERSION);
        }
        loadAll();
        cleanupLegacyNamespaces();
        flushAdminBackup(true);
    }
}

bool ParamStore::hasLegacyKeys() const {
    Preferences prefs;
    if (prefs.begin("zones", true)) {
        bool hit = prefs.isKey("z_init");
        prefs.end();
        if (hit) return true;
    }
    if (prefs.begin("boiler", true)) {
        bool hit = prefs.isKey("min_run") || prefs.isKey("last_cmd") || prefs.isKey("rt_tot");
        prefs.end();
        if (hit) return true;
    }
    const char* locNs[] = {"location", "passport"};
    for (const char* ns : locNs) {
        if (prefs.begin(ns, true)) {
            char loc[32] = "";
            prefs.getString("coords", loc, sizeof(loc));
            prefs.end();
            if (validLocation(loc)) return true;
        }
    }
    return false;
}

bool ParamStore::restoreFromAdminBackup() {
    uint8_t* buf = (uint8_t*)malloc(admin_backup::MAX_BYTES);
    AdminBackupZone* zBuf = (AdminBackupZone*)malloc(sizeof(AdminBackupZone) * PARAM_ZONES);
    if (!buf || !zBuf) {
        if (buf) free(buf);
        if (zBuf) free(zBuf);
        return false;
    }

    size_t n = telemetryHistory.loadAdminBackup(buf, admin_backup::MAX_BYTES);
    if (n == 0) {
        free(zBuf);
        free(buf);
        return false;
    }

    struct RestoreCtx {
        ParamStore* self;
        size_t appliedParams;
    } ctx{this, 0};

    auto onParam = [](const char* key, int32_t value, void* rawCtx) {
        RestoreCtx* c = (RestoreCtx*)rawCtx;
        for (uint8_t i = 0; i < (uint8_t)Param::Count; i++) {
            if (strcmp(PARAMS[i].key, key) == 0) {
                if (c->self->inRange((Param)i, value)) {
                    c->self->_values[i] = value;
                    c->appliedParams++;
                }
                break;
            }
        }
    };

    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = true;
    bool okDecode = admin_backup::unpack(buf, n, onParam, &ctx, zBuf, PARAM_ZONES, zCount, loc, sizeof(loc), autoMode);
    free(buf);
    if (!okDecode) {
        free(zBuf);
        Serial.println(F("[Params][WARN] /admin_cfg.bin invalid or CRC mismatch, ignoring backup"));
        netConsole.println(F("[Params][WARN] /admin_cfg.bin invalid or CRC mismatch, ignoring backup"));
        return false;
    }

    if (validLocation(loc)) strlcpy(_location, loc, sizeof(_location));
    _state[(uint8_t)StateKey::AutoMode] = autoMode ? 1 : 0;
    _state[(uint8_t)StateKey::ZoneCount] = zCount;

    bool ok = true;
    for (uint8_t i = 0; i < zCount; i++) {
        ZoneRecord zr;
        memset(&zr, 0, sizeof(zr));
        strlcpy(zr.name, zBuf[i].name, sizeof(zr.name));
        strlcpy(zr.sensorMac, zBuf[i].sensorMac, sizeof(zr.sensorMac));
        strlcpy(zr.sensorName, zBuf[i].sensorName, sizeof(zr.sensorName));
        zr.relayPin = zBuf[i].relayPin;
        zr.enabled = zBuf[i].enabled;
        zr.solarGain = zBuf[i].solarGain;
        zr.circuits = zBuf[i].circuits;
        zr.humidityComp = zBuf[i].humidityComp;
        zr.heatingType = zBuf[i].heatingType;
        zr.offsetC10 = zBuf[i].offsetC10;
        zr.targetC10 = zBuf[i].targetC10;
        zr.controlMode = zBuf[i].controlMode <= 2 ? zBuf[i].controlMode : ((zBuf[i].relayPin == 0) ? 1 : 0);
        zr.bypassNeedsPump = zBuf[i].bypassNeedsPump ? 1 : 0;
        if (!validZone(zr)) defaultZone(i, zr);
        ok &= writeZone(i, zr);
    }
    free(zBuf);

    for (uint8_t p = 0; p < (uint8_t)Param::Count; p++) ok &= writeParam((Param)p);
    for (uint8_t k = 0; k < (uint8_t)StateKey::Count; k++) ok &= writeState((StateKey)k);
    ok &= writeLocation();

    if (ok) {
        Preferences prefs;
        if (prefs.begin(NS_CFG, false)) {
            ok = prefs.putUChar("schema", SCHEMA_VERSION) == 1;
            prefs.end();
        } else {
            ok = false;
        }
        recordWriteResult("cfg/schema", ok);
    }
    if (ok) _schema = SCHEMA_VERSION;
    _adminBackupOk = ok;
    _adminBackupDirty = false;
    Serial.printf("[Params] Restored admin config from LittleFS backup (%u params, %u zones, ok=%d)\n",
                  (unsigned)ctx.appliedParams, (unsigned)zCount, ok ? 1 : 0);
    netConsole.printf("[Params] Restored admin config from LittleFS backup (%u params, %u zones, ok=%d)\n",
                      (unsigned)ctx.appliedParams, (unsigned)zCount, ok ? 1 : 0);
    return true;
}

bool ParamStore::flushAdminBackup(bool force) {
    if (!force && !_adminBackupDirty) return _adminBackupOk;

    AdminBackupZone* zBuf = (AdminBackupZone*)malloc(sizeof(AdminBackupZone) * PARAM_ZONES);
    uint8_t* outBuf = (uint8_t*)malloc(admin_backup::MAX_BYTES);
    if (!zBuf || !outBuf) {
        if (zBuf) free(zBuf);
        if (outBuf) free(outBuf);
        return false;
    }

    AdminBackupParam params[(uint8_t)Param::Count];
    for (uint8_t i = 0; i < (uint8_t)Param::Count; i++) {
        params[i].key = PARAMS[i].key;
        params[i].value = _values[i];
    }

    uint32_t rawZc = _state[(uint8_t)StateKey::ZoneCount];
    uint8_t zCount = (uint8_t)(rawZc > PARAM_ZONES ? 0 : rawZc);
    for (uint8_t i = 0; i < zCount; i++) {
        ZoneRecord zr = zone(i);
        memset(&zBuf[i], 0, sizeof(AdminBackupZone));
        strlcpy(zBuf[i].name, zr.name, sizeof(zBuf[i].name));
        strlcpy(zBuf[i].sensorMac, zr.sensorMac, sizeof(zBuf[i].sensorMac));
        strlcpy(zBuf[i].sensorName, zr.sensorName, sizeof(zBuf[i].sensorName));
        zBuf[i].relayPin = zr.relayPin;
        zBuf[i].enabled = zr.enabled;
        zBuf[i].solarGain = zr.solarGain;
        zBuf[i].circuits = zr.circuits;
        zBuf[i].humidityComp = zr.humidityComp;
        zBuf[i].heatingType = zr.heatingType;
        zBuf[i].offsetC10 = zr.offsetC10;
        zBuf[i].targetC10 = zr.targetC10;
        zBuf[i].controlMode = zr.controlMode;
        zBuf[i].bypassNeedsPump = zr.bypassNeedsPump;
    }

    size_t packed = admin_backup::pack(params, (uint8_t)Param::Count, zBuf, zCount,
                                       _location, _state[(uint8_t)StateKey::AutoMode] != 0,
                                       outBuf, admin_backup::MAX_BYTES);
    free(zBuf);
    bool ok = false;
    if (packed > 0) {
        ok = telemetryHistory.saveAdminBackup(outBuf, packed);
    }
    free(outBuf);
    _adminBackupOk = ok;
    if (ok) _adminBackupDirty = false;
    return ok;
}

// One-time cleanup of pre-1.2.0 legacy namespaces already migrated when schema >= 1.
// Guarded by cfg/leg_clr so subsequent boots perform zero NVS writes (NFR-2.9).
void ParamStore::cleanupLegacyNamespaces() {
    if (_schema < 1) return;
    Preferences prefs;
    bool alreadyDone = false;
    if (prefs.begin(NS_CFG, true)) {
        alreadyDone = (prefs.getUChar("leg_clr", 0) == 1);
        prefs.end();
    }
    if (alreadyDone) return;

    nvs_stats_t before = {0};
    nvs_get_stats(NULL, &before);
    static const char* const LEGACY_NS[] = {"zones", "boiler", "location", "passport", "presets"};
    for (const char* ns : LEGACY_NS) {
        if (prefs.begin(ns, false)) {
            prefs.clear();
            prefs.end();
        }
    }
    nvs_stats_t after = {0};
    nvs_get_stats(NULL, &after);

    if (prefs.begin(NS_CFG, false)) {
        prefs.putUChar("leg_clr", 1);
        prefs.end();
    }
    Serial.printf("[Params] Legacy NVS cleanup: %u -> %u/%u entries used\n",
                  (unsigned)before.used_entries, (unsigned)after.used_entries, (unsigned)after.total_entries);
    netConsole.printf("[Params] Legacy NVS cleanup: %u -> %u/%u entries used\n",
                      (unsigned)before.used_entries, (unsigned)after.used_entries, (unsigned)after.total_entries);
}

void ParamStore::loadAll() {
    Preferences prefs;
    bool repair[(uint8_t)Param::Count] = {false};
    if (prefs.begin(NS_CFG, true)) {
        for (uint8_t i = 0; i < (uint8_t)Param::Count; i++) {
            int32_t v = prefs.getInt(PARAMS[i].key, PARAMS[i].def);
            if (inRange((Param)i, v)) {
                _values[i] = v;
            } else {
                netConsole.printf("[Params] %s = %d out of range, default %d used\n", PARAMS[i].name, v, PARAMS[i].def);
                repair[i] = true;
            }
        }
        prefs.getString("loc", _location, sizeof(_location));
        prefs.end();
    }
    for (uint8_t i = 0; i < (uint8_t)Param::Count; i++) {
        if (repair[i]) writeParam((Param)i);
    }
    if (!validLocation(_location)) _location[0] = '\0';

    if (prefs.begin(NS_LEARN, true)) {
        for (size_t i = 0; i < PARAM_ZONES; i++) {
            int16_t v = prefs.getShort(zoneKey(i), 0);
            if (v >= 0 && v <= PARAM_LEARNED_MAX) {
                _learned[i] = v;
            } else {
                netConsole.printf("[Params] zone %u learned duty %d out of bounds, reset (DTC-301)\n", (unsigned)(i + 1), v);
                _learnedResets++;
            }
        }
        prefs.end();
    }

    // A controller that ran migration step 1 or earlier has its three zone records and keeps them (FR-69)
    if (prefs.begin(NS_ZONE, true)) {
        if (prefs.isKey(zoneKey(0))) _state[(uint8_t)StateKey::ZoneCount] = 3;
        prefs.end();
    }
    if (prefs.begin(NS_STATE, true)) {
        for (uint8_t k = 0; k < (uint8_t)StateKey::Count; k++) {
            _state[k] = prefs.getUInt(STATE_KEYS[k], _state[k]);
        }
        prefs.end();
    }
    netConsole.printf("[Params] Loaded (schema %u)\n", _schema);
}

// One-time copy of the keys used up to firmware 1.2.0. A value inside its §6 range is kept, anything else falls
// back to the default; both are logged. The schema key is written only when every record was stored, so a failed
// or interrupted copy is repeated at the next boot from the untouched old keys.
void ParamStore::migrateLegacy() {
    Preferences prefs;
    bool found = false;
    bool zonesOk = true;

    auto take = [this](Param p, int32_t raw, const char* from) {
        if (inRange(p, raw)) {
            _values[(uint8_t)p] = raw;
            netConsole.printf("[Params][Migrate] %s = %d (from %s)\n", def(p).name, raw, from);
        } else {
            netConsole.printf("[Params][Migrate] %s: old value %d out of range, default %d used\n",
                              def(p).name, raw, def(p).def);
        }
    };

    if (prefs.begin("zones", true)) {
        if (prefs.isKey("z_init")) {
            found = true;
            take(Param::FrostTemp, lroundf(prefs.getFloat("frz_temp", 12.0f) * 10), "zones/frz_temp");
            take(Param::SensorTimeout, (int32_t)prefs.getUInt("s_tout", 1200), "zones/s_tout");
            take(Param::ActuatorType, prefs.getBool("act_nc", true) ? 0 : 1, "zones/act_nc");
            take(Param::PumpOutput, prefs.getBool("pump_en", false) ? 1 : 0, "zones/pump_en");
            _state[(uint8_t)StateKey::AutoMode] = prefs.getBool("autoMode", true) ? 1 : 0;
            _state[(uint8_t)StateKey::AntiSeizeEpoch] = prefs.getUInt("as_epoch", 0);

            bool hystTaken = false, windowTaken = false;
            _state[(uint8_t)StateKey::ZoneCount] = 3;  // the old firmware always had three zones
            for (size_t i = 0; i < 3; i++) {
                char k[16];
                ZoneRecord z;
                defaultZone(i, z);
                snprintf(k, sizeof(k), "z%u_name", (unsigned)i);
                prefs.getString(k, z.name, sizeof(z.name));
                snprintf(k, sizeof(k), "z%u_mac", (unsigned)i);
                prefs.getString(k, z.sensorMac, sizeof(z.sensorMac));
                snprintf(k, sizeof(k), "z%u_sname", (unsigned)i);
                prefs.getString(k, z.sensorName, sizeof(z.sensorName));
                snprintf(k, sizeof(k), "z%u_pin", (unsigned)i);
                uint8_t pin = prefs.getUChar(k, z.relayPin);
                if (validPin(pin)) z.relayPin = pin;
                snprintf(k, sizeof(k), "z%u_en", (unsigned)i);
                z.enabled = prefs.getBool(k, true) ? 1 : 0;
                snprintf(k, sizeof(k), "z%u_ofs", (unsigned)i);
                int32_t ofs = lroundf(prefs.getFloat(k, 0.0f) * 10);
                if (ofs >= -30 && ofs <= 30) z.offsetC10 = (int16_t)ofs;
                snprintf(k, sizeof(k), "z%u_target", (unsigned)i);
                int32_t target = lroundf(prefs.getFloat(k, DEFAULT_SETPOINT_TEMP) * 10);
                if (target >= 50 && target <= 300) z.targetC10 = (int16_t)target;
                if (z.name[0] == '\0') snprintf(z.name, sizeof(z.name), "Zone %u", (unsigned)(i + 1));
                zonesOk &= writeZone(i, z);
                netConsole.printf("[Params][Migrate] zone %u '%s' sensor %s pin %u %s\n", (unsigned)(i + 1), z.name,
                                  z.sensorMac[0] ? z.sensorMac : "-", z.relayPin, z.enabled ? "enabled" : "disabled");

                // Hysteresis and window threshold become one global value each (§6): the first in-range zone value
                snprintf(k, sizeof(k), "z%u_hyst", (unsigned)i);
                int32_t hyst = lroundf(prefs.getFloat(k, 0.3f) * 100);
                if (!hystTaken && inRange(Param::Hysteresis, hyst)) {
                    take(Param::Hysteresis, hyst, k);
                    hystTaken = true;
                }
                snprintf(k, sizeof(k), "z%u_wdrop", (unsigned)i);
                int32_t wdrop = lroundf(prefs.getFloat(k, 1.2f) * 10);
                if (!windowTaken && inRange(Param::WindowThreshold, wdrop)) {
                    take(Param::WindowThreshold, wdrop, k);
                    windowTaken = true;
                } else if (!inRange(Param::WindowThreshold, wdrop)) {
                    netConsole.printf("[Params][Migrate] %s = %.1f C out of range, dropped\n", k, wdrop / 10.0f);
                }

                snprintf(k, sizeof(k), "z%u_tpi", (unsigned)i);
                int32_t learned = lroundf(prefs.getFloat(k, 0.0f) * 1000);
                if (learned >= 0 && learned <= PARAM_LEARNED_MAX) {
                    _learned[i] = (int16_t)learned;
                } else {
                    _learnedResets++;
                }
            }
        }
        prefs.end();
    }

    if (prefs.begin("boiler", true)) {
        if (prefs.isKey("min_run") || prefs.isKey("last_cmd") || prefs.isKey("rt_tot")) {
            found = true;
            take(Param::BurnerMinRun, (int32_t)(prefs.getUInt("min_run", 180000UL) / 1000UL), "boiler/min_run");
            take(Param::BurnerMinPause, (int32_t)(prefs.getUInt("min_pause", 180000UL) / 1000UL), "boiler/min_pause");
            take(Param::HbInterval, (int32_t)(prefs.getUInt("hb_ms", 60000UL) / 1000UL), "boiler/hb_ms");
            take(Param::BoilerLinkHeartbeat, prefs.getBool("hb_en", true) ? 1 : 0, "boiler/hb_en");
            take(Param::BoilerLinkType, (int32_t)prefs.getUChar("bltype", 0), "boiler/bltype");
            _state[(uint8_t)StateKey::BoilerLastOn] = prefs.getBool("last_cmd", false) ? 1 : 0;
            _state[(uint8_t)StateKey::RuntimeTotal] = prefs.getUInt("rt_tot", 0);
            _state[(uint8_t)StateKey::RuntimeToday] = prefs.getUInt("rt_today", 0);
            _state[(uint8_t)StateKey::RuntimeYesterday] = prefs.getUInt("rt_yest", 0);
            _state[(uint8_t)StateKey::RuntimeThisMonth] = prefs.getUInt("rt_mon", 0);
            _state[(uint8_t)StateKey::RuntimeLastMonth] = prefs.getUInt("rt_lmon", 0);
            _state[(uint8_t)StateKey::RuntimeDay] = prefs.getUChar("last_day", 0);
            _state[(uint8_t)StateKey::RuntimeMonth] = prefs.getUChar("last_mon", 0);
        }
        prefs.end();
    }

    const char* locNs[] = {"location", "passport"};
    for (const char* ns : locNs) {
        if (_location[0] == '\0' && prefs.begin(ns, true)) {
            char loc[32] = "";
            prefs.getString("coords", loc, sizeof(loc));
            prefs.end();
            if (validLocation(loc)) {
                strlcpy(_location, loc, sizeof(_location));
                found = true;
            }
        }
    }

    // Write the new layout; the schema key last and only if every write succeeded.
    bool ok = zonesOk;
    for (uint8_t p = 0; p < (uint8_t)Param::Count; p++) ok &= writeParam((Param)p);
    for (size_t i = 0; i < 3; i++) {
        ok &= writeLearned(i);
    }
    for (uint8_t k = 0; k < (uint8_t)StateKey::Count; k++) ok &= writeState((StateKey)k);
    ok &= writeLocation();

    if (ok && prefs.begin(NS_CFG, false)) {
        ok = prefs.putUChar("schema", SCHEMA_VERSION) == 1;
        prefs.end();
    }
    if (ok) _schema = SCHEMA_VERSION;
    netConsole.printf("[Params][Migrate] %s, %s\n", found ? "Old settings copied" : "No old settings, defaults",
                      ok ? "schema written" : "WRITE FAILED - running on the copied values, retry at next boot");
}

// ------------------------------------------------------------------------------------------------------------

bool ParamStore::writeParam(Param p) {
    Preferences prefs;
    if (!prefs.begin(NS_CFG, false)) {
        recordWriteResult(def(p).key, false);
        return false;
    }
    bool ok = prefs.putInt(def(p).key, _values[(uint8_t)p]) == sizeof(int32_t);
    prefs.end();
    recordWriteResult(def(p).key, ok);
    return ok;
}

// Zone records are read from NVS when needed (boot, migration, change check): a RAM copy of 32 records is 2.9 KB
ZoneRecord ParamStore::zone(size_t i) const {
    ZoneRecord z;
    defaultZone(i < PARAM_ZONES ? i : 0, z);
    if (i >= PARAM_ZONES) return z;
    Preferences prefs;
    if (prefs.begin(NS_ZONE, false)) {
        size_t len = prefs.getBytesLength(zoneKey(i));
        if (len == sizeof(ZoneRecord)) {
            ZoneRecord stored;
            if (prefs.getBytes(zoneKey(i), &stored, sizeof(stored)) == sizeof(stored) && validZone(stored)) {
                z = stored;
            } else {
                netConsole.printf("[Params] zone %u record invalid, defaults used\n", (unsigned)(i + 1));
            }
        } else if (len == sizeof(ZoneRecordV5)) {
            ZoneRecordV5 v5;
            if (prefs.getBytes(zoneKey(i), &v5, sizeof(v5)) == sizeof(v5)) {
                memcpy(z.name, v5.name, sizeof(z.name));
                memcpy(z.sensorMac, v5.sensorMac, sizeof(z.sensorMac));
                memcpy(z.sensorName, v5.sensorName, sizeof(z.sensorName));
                z.relayPin = v5.relayPin;
                z.enabled = v5.enabled;
                z.solarGain = v5.solarGain;
                z.circuits = v5.circuits;
                z.humidityComp = v5.humidityComp;
                z.heatingType = v5.heatingType;
                z.offsetC10 = v5.offsetC10;
                z.targetC10 = v5.targetC10;
                z.controlMode = (v5.relayPin == 0) ? 1 : 0;
                z.bypassNeedsPump = 0;
                if (validZone(z)) {
                    prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord));
                    netConsole.printf("[Params] zone %u migrated from v5 (%u B) to v6 (%u B)\n",
                                       (unsigned)(i + 1), (unsigned)sizeof(ZoneRecordV5), (unsigned)sizeof(ZoneRecord));
                } else {
                    defaultZone(i, z);
                    netConsole.printf("[Params] zone %u v5 record invalid, defaults used\n", (unsigned)(i + 1));
                }
            }
        } else if (len == sizeof(ZoneRecordV4)) {
            ZoneRecordV4 v4;
            if (prefs.getBytes(zoneKey(i), &v4, sizeof(v4)) == sizeof(v4)) {
                memcpy(z.name, v4.name, sizeof(z.name));
                memcpy(z.sensorMac, v4.sensorMac, sizeof(z.sensorMac));
                memcpy(z.sensorName, v4.sensorName, sizeof(z.sensorName));
                z.relayPin = v4.relayPin;
                z.enabled = v4.enabled;
                z.solarGain = v4.solarGain;
                z.circuits = v4.circuits;
                z.humidityComp = v4.humidityComp;
                z.heatingType = 0; // default HEATING_TYPE_FLOOR
                z.offsetC10 = v4.offsetC10;
                z.targetC10 = v4.targetC10;
                z.controlMode = (v4.relayPin == 0) ? 1 : 0;
                z.bypassNeedsPump = 0;
                if (validZone(z)) {
                    prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord));
                    netConsole.printf("[Params] zone %u migrated from v4 (%u B) to v5 (%u B)\n",
                                       (unsigned)(i + 1), (unsigned)sizeof(ZoneRecordV4), (unsigned)sizeof(ZoneRecord));
                } else {
                    defaultZone(i, z);
                    netConsole.printf("[Params] zone %u v4 record invalid, defaults used\n", (unsigned)(i + 1));
                }
            }
        } else if (len == sizeof(ZoneRecordV3)) {
            ZoneRecordV3 v3;
            if (prefs.getBytes(zoneKey(i), &v3, sizeof(v3)) == sizeof(v3)) {
                memcpy(z.name, v3.name, sizeof(z.name));
                memcpy(z.sensorMac, v3.sensorMac, sizeof(z.sensorMac));
                memcpy(z.sensorName, v3.sensorName, sizeof(z.sensorName));
                z.relayPin = v3.relayPin;
                z.enabled = v3.enabled;
                z.solarGain = v3.solarGain;
                z.circuits = v3.circuits;
                z.humidityComp = 0; // default off (FR-71)
                z.offsetC10 = v3.offsetC10;
                z.targetC10 = v3.targetC10;
                z.controlMode = (v3.relayPin == 0) ? 1 : 0;
                z.bypassNeedsPump = 0;
                if (validZone(z)) {
                    prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord));
                    netConsole.printf("[Params] zone %u migrated from v3 (%u B) to v4 (%u B)\n",
                                       (unsigned)(i + 1), (unsigned)sizeof(ZoneRecordV3), (unsigned)sizeof(ZoneRecord));
                } else {
                    defaultZone(i, z);
                    netConsole.printf("[Params] zone %u v3 record invalid, defaults used\n", (unsigned)(i + 1));
                }
            }
        } else if (len == sizeof(ZoneRecordV2)) {
            ZoneRecordV2 v2;
            if (prefs.getBytes(zoneKey(i), &v2, sizeof(v2)) == sizeof(v2)) {
                memcpy(z.name, v2.name, sizeof(z.name));
                memcpy(z.sensorMac, v2.sensorMac, sizeof(z.sensorMac));
                memcpy(z.sensorName, v2.sensorName, sizeof(z.sensorName));
                z.relayPin = v2.relayPin;
                z.enabled = v2.enabled;
                z.solarGain = v2.solarGain;
                z.circuits = (i == 0) ? 3 : 2; // reference: 3 / 2 / 2 circuits (FR-63)
                z.offsetC10 = v2.offsetC10;
                z.targetC10 = v2.targetC10;
                z.controlMode = (v2.relayPin == 0) ? 1 : 0;
                z.bypassNeedsPump = 0;
                if (validZone(z)) {
                    prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord));
                    netConsole.printf("[Params] zone %u migrated from v2 (%u B) to v3 (%u B)\n",
                                       (unsigned)(i + 1), (unsigned)sizeof(ZoneRecordV2), (unsigned)sizeof(ZoneRecord));
                } else {
                    defaultZone(i, z);
                    netConsole.printf("[Params] zone %u v2 record invalid, defaults used\n", (unsigned)(i + 1));
                }
            }
        } else if (len == sizeof(ZoneRecordV1)) {
            ZoneRecordV1 v1;
            if (prefs.getBytes(zoneKey(i), &v1, sizeof(v1)) == sizeof(v1)) {
                memcpy(z.name, v1.name, sizeof(z.name));
                memcpy(z.sensorMac, v1.sensorMac, sizeof(z.sensorMac));
                memcpy(z.sensorName, v1.sensorName, sizeof(z.sensorName));
                z.relayPin = v1.relayPin;
                z.enabled = v1.enabled;
                z.solarGain = 0;
                z.circuits = (i == 0) ? 3 : 2;
                z.offsetC10 = v1.offsetC10;
                z.targetC10 = v1.targetC10;
                z.controlMode = (v1.relayPin == 0) ? 1 : 0;
                z.bypassNeedsPump = 0;
                if (validZone(z)) {
                    prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord));
                    netConsole.printf("[Params] zone %u migrated from v1 (%u B) to v3 (%u B)\n",
                                       (unsigned)(i + 1), (unsigned)sizeof(ZoneRecordV1), (unsigned)sizeof(ZoneRecord));
                } else {
                    defaultZone(i, z);
                    netConsole.printf("[Params] zone %u v1 record invalid, defaults used\n", (unsigned)(i + 1));
                }
            }
        } else if (prefs.isKey(zoneKey(i))) {
            netConsole.printf("[Params] zone %u record invalid, defaults used\n", (unsigned)(i + 1));
        }
        prefs.end();
    }
    return z;
}

bool ParamStore::saveZone(size_t i, const ZoneRecord& z) {
    if (i >= PARAM_ZONES || !validZone(z)) return false;
    ZoneRecord stored;
    Preferences prefs;
    if (prefs.begin(NS_ZONE, true)) {
        bool same = prefs.getBytes(zoneKey(i), &stored, sizeof(stored)) == sizeof(stored) && memcmp(&stored, &z, sizeof(z)) == 0;
        prefs.end();
        if (same) return true;  // NFR-2.9: write on change only
    }
    bool ok = writeZone(i, z);
    if (ok) _adminBackupDirty = true;
    return ok;
}

bool ParamStore::writeZone(size_t i, const ZoneRecord& z) {
    Preferences prefs;
    if (!prefs.begin(NS_ZONE, false)) {
        recordWriteResult(zoneKey(i), false);
        return false;
    }
    bool ok = prefs.putBytes(zoneKey(i), &z, sizeof(ZoneRecord)) == sizeof(ZoneRecord);
    prefs.end();
    recordWriteResult(zoneKey(i), ok);
    return ok;
}

void ParamStore::saveLearned(size_t i, int16_t perMille) {
    if (i >= PARAM_ZONES || perMille < 0 || perMille > PARAM_LEARNED_MAX || _learned[i] == perMille) return;
    _learned[i] = perMille;
    writeLearned(i);
}

bool ParamStore::writeLearned(size_t i) {
    Preferences prefs;
    if (!prefs.begin(NS_LEARN, false)) return false;
    bool ok = prefs.putShort(zoneKey(i), _learned[i]) == sizeof(int16_t);
    prefs.end();
    return ok;
}

bool ParamStore::loadLearnedBands(size_t i, LearnedBandsRecord& out) const {
    if (i >= PARAM_ZONES) return false;
    Preferences prefs;
    if (!prefs.begin(NS_LEARN, true)) return false;
    LearnedBandsRecord stored;
    bool ok = prefs.getBytes(bandKey(i), &stored, sizeof(stored)) == sizeof(stored);
    prefs.end();
    if (!ok) return false;
    for (size_t b = 0; b < PARAM_OUTDOOR_BANDS; b++) {
        if (stored.bands[b] < 0 || stored.bands[b] > PARAM_LEARNED_MAX) return false;
    }
    out = stored;
    return true;
}

void ParamStore::saveLearnedBands(size_t i, const LearnedBandsRecord& rec) {
    if (i >= PARAM_ZONES) return;
    for (size_t b = 0; b < PARAM_OUTDOOR_BANDS; b++) {
        if (rec.bands[b] < 0 || rec.bands[b] > PARAM_LEARNED_MAX) return;
    }
    Preferences prefs;
    if (prefs.begin(NS_LEARN, true)) {
        LearnedBandsRecord stored;
        bool same = prefs.getBytes(bandKey(i), &stored, sizeof(stored)) == sizeof(stored) &&
                    memcmp(&stored, &rec, sizeof(rec)) == 0;
        prefs.end();
        if (same) return;  // NFR-2.9: write on change only
    }
    if (prefs.begin(NS_LEARN, false)) {
        prefs.putBytes(bandKey(i), &rec, sizeof(rec));
        prefs.end();
    }
}

bool ParamStore::loadHeatUp(size_t i, HeatUpRecord& out) const {
    if (i >= PARAM_ZONES) return false;
    Preferences prefs;
    if (!prefs.begin(NS_LEARN, true)) return false;
    HeatUpRecord stored;
    bool ok = prefs.getBytes(heatKey(i), &stored, sizeof(stored)) == sizeof(stored);
    prefs.end();
    if (!ok) return false;
    if (stored.rateC100 < 10 || stored.rateC100 > 200 || stored.learned > 1) return false;
    out = stored;
    return true;
}

void ParamStore::saveHeatUp(size_t i, const HeatUpRecord& rec) {
    if (i >= PARAM_ZONES) return;
    if (rec.rateC100 < 10 || rec.rateC100 > 200 || rec.learned > 1) return;
    Preferences prefs;
    if (prefs.begin(NS_LEARN, true)) {
        HeatUpRecord stored;
        bool same = prefs.getBytes(heatKey(i), &stored, sizeof(stored)) == sizeof(stored) &&
                    memcmp(&stored, &rec, sizeof(rec)) == 0;
        prefs.end();
        if (same) return;  // NFR-2.9: write on change only
    }
    if (prefs.begin(NS_LEARN, false)) {
        prefs.putBytes(heatKey(i), &rec, sizeof(rec));
        prefs.end();
    }
}

void ParamStore::saveState(StateKey k, uint32_t v) {
    if (_state[(uint8_t)k] == v) return;
    _state[(uint8_t)k] = v;
    if (writeState(k) && (k == StateKey::ZoneCount || k == StateKey::AutoMode)) {
        _adminBackupDirty = true;
    }
}

bool ParamStore::writeState(StateKey k) {
    Preferences prefs;
    if (!prefs.begin(NS_STATE, false)) {
        recordWriteResult(STATE_KEYS[(uint8_t)k], false);
        return false;
    }
    bool ok = prefs.putUInt(STATE_KEYS[(uint8_t)k], _state[(uint8_t)k]) == sizeof(uint32_t);
    prefs.end();
    recordWriteResult(STATE_KEYS[(uint8_t)k], ok);
    return ok;
}

bool ParamStore::setLocation(const char* coords) {
    if (!validLocation(coords)) return false;
    if (strcmp(coords, _location) != 0) {
        strlcpy(_location, coords, sizeof(_location));
        bool ok = writeLocation();
        if (ok) _adminBackupDirty = true;
        return ok;
    }
    return true;
}

bool ParamStore::writeLocation() {
    Preferences prefs;
    if (!prefs.begin(NS_CFG, false)) {
        recordWriteResult("cfg/loc", false);
        return false;
    }
    bool ok = prefs.putString("loc", _location) == strlen(_location);
    prefs.end();
    recordWriteResult("cfg/loc", ok);
    return ok;
}

bool ParamStore::loadBlob(const char* key, void* buf, size_t len) {
    Preferences prefs;
    if (!prefs.begin(NS_BLOB, true)) return false;
    bool ok = prefs.getBytes(key, buf, len) == len;
    prefs.end();
    return ok;
}

size_t ParamStore::loadBlobVar(const char* key, void* buf, size_t maxLen) {
    if (!key || !buf || maxLen == 0) return 0;
    Preferences prefs;
    if (!prefs.begin(NS_BLOB, true)) return 0;
    size_t stored = prefs.getBytesLength(key);
    if (stored == 0 || stored > maxLen) {
        prefs.end();
        return 0;
    }
    size_t got = prefs.getBytes(key, buf, stored);
    prefs.end();
    return (got == stored) ? got : 0;
}

bool ParamStore::saveBlob(const char* key, const void* buf, size_t len) {
    Preferences prefs;
    if (!prefs.begin(NS_BLOB, false)) {
        recordWriteResult(key ? key : "blob", false);
        Serial.printf("[Params][ERR] saveBlob(%s, %u B) begin failed\n", key ? key : "?", (unsigned)len);
        netConsole.printf("[Params][ERR] saveBlob(%s, %u B) begin failed\n", key ? key : "?", (unsigned)len);
        return false;
    }
    bool same = false;
    size_t stored = prefs.getBytesLength(key);
    if (stored == len) {
        if (len <= 512) {
            uint8_t current[512];
            if (prefs.getBytes(key, current, len) == len && memcmp(current, buf, len) == 0) {
                same = true;
            }
        } else {
            uint8_t* current = (uint8_t*)malloc(len);
            if (current) {
                if (prefs.getBytes(key, current, len) == len && memcmp(current, buf, len) == 0) {
                    same = true;
                }
                free(current);
            }
        }
    }
    if (same) {
        prefs.end();
        return true;
    }
    size_t written = prefs.putBytes(key, buf, len);
    prefs.end();
    if (written != len) {
        recordWriteResult(key ? key : "blob", false);
        nvs_stats_t st = {0};
        nvs_get_stats(NULL, &st);
        Serial.printf("[Params][ERR] saveBlob(%s, %u B) FAILED (wrote %u, nvs %u/%u)\n",
                      key ? key : "?", (unsigned)len, (unsigned)written,
                      (unsigned)st.used_entries, (unsigned)st.total_entries);
        netConsole.printf("[Params][ERR] saveBlob(%s, %u B) FAILED (wrote %u, nvs %u/%u)\n",
                          key ? key : "?", (unsigned)len, (unsigned)written,
                          (unsigned)st.used_entries, (unsigned)st.total_entries);
        return false;
    }
    _lastWriteOk = true;
    return true;
}

void ParamStore::eraseBlob(const char* key) {
    Preferences prefs;
    if (prefs.begin(NS_BLOB, true)) {
        bool exists = prefs.isKey(key);
        prefs.end();
        if (!exists) return;
    }
    if (!prefs.begin(NS_BLOB, false)) return;
    prefs.remove(key);
    prefs.end();
}
