#ifndef ADMIN_BACKUP_CODEC_H
#define ADMIN_BACKUP_CODEC_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Pure C++17 binary codec for internal Admin Config backup (/admin_cfg.bin).
// No Arduino.h, no millis(), no LittleFS, no Preferences, no String/new (R-A4, R-A7, R-A9).
// Self-describing little-endian layout keyed by NVS param key name so enum reordering
// or adding new fields/params across OTA updates never corrupts client configuration.

struct AdminBackupParam {
    const char* key;
    int32_t value;
};

struct AdminBackupZone {
    char name[32];
    char sensorMac[18];
    char sensorName[32];
    uint8_t relayPin;
    uint8_t enabled;
    uint8_t solarGain;
    uint8_t circuits;
    uint8_t humidityComp;
    uint8_t heatingType;
    int16_t offsetC10;
    int16_t targetC10;
    uint8_t controlMode;     // 0=valve, 1=monitor, 2=bypass (optional trailing bytes in v1 codec)
    uint8_t bypassNeedsPump; // 0/1 (optional trailing bytes in v1 codec)
};

namespace admin_backup {

static constexpr uint16_t MAGIC = 0x4143;  // "AC"
static constexpr uint8_t VERSION = 1;
static constexpr size_t HEADER_BYTES = 10;
static constexpr size_t TRAILER_BYTES = 2;
static constexpr size_t MAX_BYTES = 2048;  // Fits 12 zones w/ full strings + 44+ params + loc + CRC
static constexpr size_t MAX_KEY_LEN = 15;
static constexpr size_t MAX_LOC_LEN = 31;
static constexpr uint8_t FLAG_AUTO_MODE = 0x01;
static constexpr uint16_t MIN_ZONE_REC_BYTES = 13;  // 3 len bytes + 6 u8 + 2 i16

inline uint16_t crc16Ccitt(const uint8_t* data, size_t len) {
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < len; i++) {
        crc ^= (uint16_t)data[i] << 8;
        for (uint8_t b = 0; b < 8; b++) {
            if (crc & 0x8000) crc = (uint16_t)((crc << 1) ^ 0x1021);
            else crc = (uint16_t)(crc << 1);
        }
    }
    return crc;
}

inline void writeU16(uint8_t* dst, uint16_t v) {
    dst[0] = (uint8_t)(v & 0xFF);
    dst[1] = (uint8_t)((v >> 8) & 0xFF);
}

inline uint16_t readU16(const uint8_t* src) {
    return (uint16_t)src[0] | ((uint16_t)src[1] << 8);
}

inline void writeI32(uint8_t* dst, int32_t v) {
    uint32_t u = (uint32_t)v;
    dst[0] = (uint8_t)(u & 0xFF);
    dst[1] = (uint8_t)((u >> 8) & 0xFF);
    dst[2] = (uint8_t)((u >> 16) & 0xFF);
    dst[3] = (uint8_t)((u >> 24) & 0xFF);
}

inline int32_t readI32(const uint8_t* src) {
    uint32_t u = (uint32_t)src[0] |
                 ((uint32_t)src[1] << 8) |
                 ((uint32_t)src[2] << 16) |
                 ((uint32_t)src[3] << 24);
    return (int32_t)u;
}

inline bool validKeyBytes(const uint8_t* key, size_t len) {
    if (len == 0 || len > MAX_KEY_LEN) return false;
    for (size_t i = 0; i < len; i++) {
        if (key[i] < 0x21 || key[i] > 0x7E) return false;
    }
    return true;
}

inline size_t pack(const AdminBackupParam* params,
                   size_t paramCount,
                   const AdminBackupZone* zones,
                   uint8_t zoneCount,
                   const char* location,
                   bool autoMode,
                   uint8_t* out,
                   size_t maxLen) {
    if (!out || maxLen < HEADER_BYTES + TRAILER_BYTES) return 0;
    if (paramCount > 0 && !params) return 0;
    if (zoneCount > 0 && !zones) return 0;
    if (paramCount > 0xFFFFu) return 0;

    size_t locLen = location ? strnlen(location, MAX_LOC_LEN + 1) : 0;
    if (locLen > MAX_LOC_LEN) return 0;

    size_t pos = HEADER_BYTES;
    if (pos + locLen + TRAILER_BYTES > maxLen) return 0;
    if (locLen > 0) memcpy(out + pos, location, locLen);
    pos += locLen;

    for (size_t i = 0; i < paramCount; i++) {
        if (!params[i].key) return 0;
        size_t kl = strnlen(params[i].key, MAX_KEY_LEN + 1);
        if (!validKeyBytes((const uint8_t*)params[i].key, kl)) return 0;
        if (pos + 1 + kl + 4 + TRAILER_BYTES > maxLen) return 0;
        out[pos++] = (uint8_t)kl;
        memcpy(out + pos, params[i].key, kl);
        pos += kl;
        writeI32(out + pos, params[i].value);
        pos += 4;
    }

    for (uint8_t z = 0; z < zoneCount; z++) {
        const AdminBackupZone& zr = zones[z];
        size_t nl = strnlen(zr.name, sizeof(zr.name));
        size_t ml = strnlen(zr.sensorMac, sizeof(zr.sensorMac));
        size_t sl = strnlen(zr.sensorName, sizeof(zr.sensorName));
        if (nl >= sizeof(zr.name) || ml >= sizeof(zr.sensorMac) || sl >= sizeof(zr.sensorName)) return 0;

        size_t recLen = MIN_ZONE_REC_BYTES + 2 + nl + ml + sl;
        if (recLen > 0xFFFFu || pos + 2 + recLen + TRAILER_BYTES > maxLen) return 0;

        writeU16(out + pos, (uint16_t)recLen);
        pos += 2;
        out[pos++] = (uint8_t)nl;
        if (nl > 0) memcpy(out + pos, zr.name, nl);
        pos += nl;
        out[pos++] = (uint8_t)ml;
        if (ml > 0) memcpy(out + pos, zr.sensorMac, ml);
        pos += ml;
        out[pos++] = (uint8_t)sl;
        if (sl > 0) memcpy(out + pos, zr.sensorName, sl);
        pos += sl;
        out[pos++] = zr.relayPin;
        out[pos++] = zr.enabled;
        out[pos++] = zr.solarGain;
        out[pos++] = zr.circuits;
        out[pos++] = zr.humidityComp;
        out[pos++] = zr.heatingType;
        writeU16(out + pos, (uint16_t)zr.offsetC10);
        pos += 2;
        writeU16(out + pos, (uint16_t)zr.targetC10);
        pos += 2;
        out[pos++] = zr.controlMode;
        out[pos++] = zr.bypassNeedsPump;
    }

    writeU16(out + 0, MAGIC);
    out[2] = VERSION;
    out[3] = autoMode ? FLAG_AUTO_MODE : 0;
    writeU16(out + 4, (uint16_t)paramCount);
    out[6] = zoneCount;
    out[7] = (uint8_t)locLen;
    writeU16(out + 8, 0);

    uint16_t crc = crc16Ccitt(out, pos);
    writeU16(out + pos, crc);
    pos += 2;
    return pos;
}

typedef void (*ParamCallback)(const char* key, int32_t value, void* ctx);

inline bool unpack(const uint8_t* in,
                   size_t len,
                   ParamCallback onParam,
                   void* paramCtx,
                   AdminBackupZone* zonesOut,
                   uint8_t maxZones,
                   uint8_t& zoneCountOut,
                   char* locOut,
                   size_t locCap,
                   bool& autoModeOut) {
    zoneCountOut = 0;
    autoModeOut = true;
    if (locOut && locCap > 0) locOut[0] = '\0';
    if (!in || len < HEADER_BYTES + TRAILER_BYTES) return false;
    if (readU16(in + 0) != MAGIC) return false;
    uint8_t ver = in[2];
    if (ver < 1) return false;

    size_t payloadLen = len - TRAILER_BYTES;
    if (crc16Ccitt(in, payloadLen) != readU16(in + payloadLen)) return false;

    uint8_t flags = in[3];
    uint16_t paramCount = readU16(in + 4);
    uint8_t zoneCount = in[6];
    uint8_t locLen = in[7];
    if (zoneCount > maxZones || locLen > MAX_LOC_LEN) return false;
    if (locOut && locLen >= locCap) return false;

    size_t pos = HEADER_BYTES;
    if (pos + locLen > payloadLen) return false;

    // Pass 1: validate framing of the entire buffer before invoking callbacks or writing outputs.
    size_t scan = pos + locLen;
    for (uint16_t i = 0; i < paramCount; i++) {
        if (scan + 1 > payloadLen) return false;
        uint8_t kl = in[scan++];
        if (kl == 0 || kl > MAX_KEY_LEN || scan + kl + 4 > payloadLen) return false;
        if (!validKeyBytes(in + scan, kl)) return false;
        scan += kl + 4;
    }
    for (uint8_t z = 0; z < zoneCount; z++) {
        if (scan + 2 > payloadLen) return false;
        uint16_t recLen = readU16(in + scan);
        scan += 2;
        if (recLen < MIN_ZONE_REC_BYTES || scan + recLen > payloadLen) return false;
        size_t zEnd = scan + recLen;
        size_t zPos = scan;
        if (zPos + 1 > zEnd) return false;
        uint8_t nl = in[zPos++];
        if (nl >= sizeof(AdminBackupZone::name) || zPos + nl + 1 > zEnd) return false;
        zPos += nl;
        uint8_t ml = in[zPos++];
        if (ml >= sizeof(AdminBackupZone::sensorMac) || zPos + ml + 1 > zEnd) return false;
        zPos += ml;
        uint8_t sl = in[zPos++];
        if (sl >= sizeof(AdminBackupZone::sensorName) || zPos + sl + 10 > zEnd) return false;
        scan = zEnd;
    }
    if (scan != payloadLen) return false;

    // Pass 2: decode verified fields.
    autoModeOut = (flags & FLAG_AUTO_MODE) != 0;
    if (locOut && locCap > 0) {
        if (locLen > 0) memcpy(locOut, in + pos, locLen);
        locOut[locLen] = '\0';
    }
    pos += locLen;

    for (uint16_t i = 0; i < paramCount; i++) {
        uint8_t kl = in[pos++];
        char keyBuf[MAX_KEY_LEN + 1];
        memcpy(keyBuf, in + pos, kl);
        keyBuf[kl] = '\0';
        pos += kl;
        int32_t val = readI32(in + pos);
        pos += 4;
        if (onParam) onParam(keyBuf, val, paramCtx);
    }

    for (uint8_t z = 0; z < zoneCount; z++) {
        uint16_t recLen = readU16(in + pos);
        pos += 2;
        size_t zEnd = pos + recLen;
        if (zonesOut) {
            AdminBackupZone& zr = zonesOut[z];
            memset(&zr, 0, sizeof(zr));
            uint8_t nl = in[pos++];
            if (nl > 0) memcpy(zr.name, in + pos, nl);
            zr.name[nl] = '\0';
            pos += nl;
            uint8_t ml = in[pos++];
            if (ml > 0) memcpy(zr.sensorMac, in + pos, ml);
            zr.sensorMac[ml] = '\0';
            pos += ml;
            uint8_t sl = in[pos++];
            if (sl > 0) memcpy(zr.sensorName, in + pos, sl);
            zr.sensorName[sl] = '\0';
            pos += sl;
            zr.relayPin = in[pos++];
            zr.enabled = in[pos++];
            zr.solarGain = in[pos++];
            zr.circuits = in[pos++];
            zr.humidityComp = in[pos++];
            zr.heatingType = in[pos++];
            zr.offsetC10 = (int16_t)readU16(in + pos);
            pos += 2;
            zr.targetC10 = (int16_t)readU16(in + pos);
            pos += 2;
            if (pos + 2 <= zEnd) {
                zr.controlMode = in[pos++];
                zr.bypassNeedsPump = in[pos++];
            } else {
                zr.controlMode = (zr.relayPin == 0) ? 1 : 0;
                zr.bypassNeedsPump = 0;
            }
        }
        pos = zEnd;  // Forward-compat: skip any unknown trailing bytes added by newer firmware
    }

    zoneCountOut = zoneCount;
    return true;
}

}  // namespace admin_backup

#endif  // ADMIN_BACKUP_CODEC_H
