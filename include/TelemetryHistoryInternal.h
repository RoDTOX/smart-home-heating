#ifndef TELEMETRY_HISTORY_INTERNAL_H
#define TELEMETRY_HISTORY_INTERNAL_H

#include <stdint.h>

static const char* FILE_24H = "/telemetry_24h.bin";
static const char* FILE_5D  = "/telemetry_5d.bin";
static const char* FILE_BOOT = "/boot_events.bin";
static const char* FILE_LAST_ALIVE = "/last_alive.bin";
static const char* FILE_ALGO_LOG   = "/algo_log.bin";
static const char* FILE_HEATUP_LOG = "/heatup_log.bin";

static const uint32_t ALGO_LOG_MAGIC   = 0x5348414D; // 'SHAM' (P+D+Meteo_trend)
static const uint32_t HEATUP_LOG_MAGIC = 0x53484855; // 'SHHU'
static const uint16_t ALGO_LOG_CAP     = 512; // 512 * 18 B + 8 B = 9224 B
static const uint16_t HEATUP_LOG_CAP   = 96;  // 96 * 16 B + 8 B = 1544 B

#pragma pack(push, 1)
struct CircularLogHeader {
    uint32_t magic;
    uint16_t head;  // next slot to write [0..cap-1]
    uint16_t count; // valid records stored [0..cap]
};
#pragma pack(pop)

#endif // TELEMETRY_HISTORY_INTERNAL_H
