#include <unity.h>
#include <stdio.h>
#include <string.h>
#include "AdminBackupCodec.h"

void setUp(void) {}
void tearDown(void) {}

struct ParamEntry {
    char key[16];
    int32_t value;
};

struct CollectCtx {
    ParamEntry items[64];
    size_t count;
};

static void collectParam(const char* key, int32_t value, void* raw) {
    CollectCtx* c = (CollectCtx*)raw;
    if (c->count < 64) {
        strncpy(c->items[c->count].key, key, sizeof(c->items[c->count].key) - 1);
        c->items[c->count].key[sizeof(c->items[c->count].key) - 1] = '\0';
        c->items[c->count].value = value;
        c->count++;
    }
}

static bool findParam(const CollectCtx& c, const char* key, int32_t& out) {
    for (size_t i = 0; i < c.count; i++) {
        if (strcmp(c.items[i].key, key) == 0) {
            out = c.items[i].value;
            return true;
        }
    }
    return false;
}

void test_admin_backup_3_zone_roundtrip(void) {
    AdminBackupParam params[5] = {
        {"intlk", 180},
        {"ovr", 240},
        {"gprice", 270},
        {"grate", 65},
        {"bkw", 28},
    };
    AdminBackupZone zones[3];
    memset(zones, 0, sizeof(zones));
    strcpy(zones[0].name, "Living");
    strcpy(zones[0].sensorMac, "A4:C1:38:A4:C1:DD");
    strcpy(zones[0].sensorName, "BLE-C1DD");
    zones[0].relayPin = 32; zones[0].enabled = 1; zones[0].solarGain = 1;
    zones[0].circuits = 3; zones[0].humidityComp = 0; zones[0].heatingType = 0;
    zones[0].offsetC10 = -5; zones[0].targetC10 = 230;

    strcpy(zones[1].name, "Kids");
    strcpy(zones[1].sensorMac, "A4:C1:38:84:A1:E8");
    strcpy(zones[1].sensorName, "BLE-A1E8");
    zones[1].relayPin = 25; zones[1].enabled = 1; zones[1].circuits = 2;
    zones[1].heatingType = 1; zones[1].offsetC10 = 3; zones[1].targetC10 = 215;

    strcpy(zones[2].name, "Adults");
    strcpy(zones[2].sensorMac, "A4:C1:38:94:0F:44");
    strcpy(zones[2].sensorName, "BLE-0F44");
    zones[2].relayPin = 33; zones[2].enabled = 0; zones[2].circuits = 2;
    zones[2].humidityComp = 1; zones[2].offsetC10 = 0; zones[2].targetC10 = 210;

    uint8_t buf[admin_backup::MAX_BYTES];
    size_t len = admin_backup::pack(params, 5, zones, 3, "44.5500,26.0667", false, buf, sizeof(buf));
    TEST_ASSERT_GREATER_THAN_UINT32(0, (uint32_t)len);

    CollectCtx ctx{};
    AdminBackupZone outZones[12];
    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = true;
    TEST_ASSERT_TRUE(admin_backup::unpack(buf, len, collectParam, &ctx, outZones, 12, zCount, loc, sizeof(loc), autoMode));
    TEST_ASSERT_EQUAL_UINT8(3, zCount);
    TEST_ASSERT_FALSE(autoMode);
    TEST_ASSERT_EQUAL_STRING("44.5500,26.0667", loc);
    TEST_ASSERT_EQUAL_UINT32(5, (uint32_t)ctx.count);

    int32_t v = 0;
    TEST_ASSERT_TRUE(findParam(ctx, "gprice", v));
    TEST_ASSERT_EQUAL_INT32(270, v);
    TEST_ASSERT_TRUE(findParam(ctx, "grate", v));
    TEST_ASSERT_EQUAL_INT32(65, v);
    TEST_ASSERT_EQUAL_STRING("Living", outZones[0].name);
    TEST_ASSERT_EQUAL_STRING("A4:C1:38:A4:C1:DD", outZones[0].sensorMac);
    TEST_ASSERT_EQUAL_UINT8(32, outZones[0].relayPin);
    TEST_ASSERT_EQUAL_INT16(-5, outZones[0].offsetC10);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[1].heatingType);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[2].humidityComp);
    TEST_ASSERT_EQUAL_UINT8(0, outZones[2].enabled);
}

void test_admin_backup_12_zone_max_capacity(void) {
    char keys[44][10];
    AdminBackupParam params[44];
    for (size_t i = 0; i < 44; i++) {
        snprintf(keys[i], sizeof(keys[i]), "p_%02u", (unsigned)i);
        params[i].key = keys[i];
        params[i].value = (int32_t)(1000 + i * 17);
    }
    AdminBackupZone zones[12];
    memset(zones, 0, sizeof(zones));
    for (size_t z = 0; z < 12; z++) {
        memset(zones[z].name, 'A' + (int)z, 31);
        zones[z].name[31] = '\0';
        snprintf(zones[z].sensorMac, sizeof(zones[z].sensorMac), "A4:C1:38:00:00:%02X", (unsigned)z);
        memset(zones[z].sensorName, 'a' + (int)z, 31);
        zones[z].sensorName[31] = '\0';
        zones[z].relayPin = 32;
        zones[z].enabled = (uint8_t)(z & 1);
        zones[z].circuits = (uint8_t)(z + 1);
        zones[z].offsetC10 = (int16_t)(z - 6);
        zones[z].targetC10 = (int16_t)(200 + z * 5);
    }

    uint8_t buf[admin_backup::MAX_BYTES];
    size_t len = admin_backup::pack(params, 44, zones, 12, "44.123456,26.987654", true, buf, sizeof(buf));
    TEST_ASSERT_GREATER_THAN_UINT32(0, (uint32_t)len);
    TEST_ASSERT_LESS_OR_EQUAL_UINT32(admin_backup::MAX_BYTES, (uint32_t)len);

    CollectCtx ctx{};
    AdminBackupZone outZones[12];
    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = false;
    TEST_ASSERT_TRUE(admin_backup::unpack(buf, len, collectParam, &ctx, outZones, 12, zCount, loc, sizeof(loc), autoMode));
    TEST_ASSERT_EQUAL_UINT8(12, zCount);
    TEST_ASSERT_TRUE(autoMode);
    TEST_ASSERT_EQUAL_UINT32(44, (uint32_t)ctx.count);
    TEST_ASSERT_EQUAL_UINT8(12, outZones[11].circuits);
    TEST_ASSERT_EQUAL_INT16(255, outZones[11].targetC10);
}

void test_admin_backup_forward_evolution_and_corruption_guards(void) {
    // Build a v2 backup manually: unknown param key + 4 trailing bytes inside zone record
    AdminBackupParam params[2] = {{"future_x", 999}, {"frost", 130}};
    AdminBackupZone z{};
    strcpy(z.name, "Hall");
    z.relayPin = 25; z.enabled = 1; z.circuits = 1; z.targetC10 = 220;

    uint8_t buf[admin_backup::MAX_BYTES];
    size_t baseLen = admin_backup::pack(params, 2, &z, 1, "45.0,25.0", true, buf, sizeof(buf));
    TEST_ASSERT_GREATER_THAN_UINT32(0, (uint32_t)baseLen);

    // Extend zone recLen by 4 extra future bytes and bump version to 2, recompute CRC
    size_t payloadLen = baseLen - 2;
    size_t recLenOff = admin_backup::HEADER_BYTES + strlen("45.0,25.0")
                     + (1 + strlen("future_x") + 4)
                     + (1 + strlen("frost") + 4);
    uint16_t oldRecLen = admin_backup::readU16(buf + recLenOff);
    admin_backup::writeU16(buf + recLenOff, (uint16_t)(oldRecLen + 4));
    buf[2] = 2;
    buf[payloadLen + 0] = 0xDE; buf[payloadLen + 1] = 0xAD;
    buf[payloadLen + 2] = 0xBE; buf[payloadLen + 3] = 0xEF;
    payloadLen += 4;
    uint16_t crc = admin_backup::crc16Ccitt(buf, payloadLen);
    admin_backup::writeU16(buf + payloadLen, crc);
    size_t newLen = payloadLen + 2;

    CollectCtx ctx{};
    AdminBackupZone outZones[4];
    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = false;
    TEST_ASSERT_TRUE(admin_backup::unpack(buf, newLen, collectParam, &ctx, outZones, 4, zCount, loc, sizeof(loc), autoMode));
    TEST_ASSERT_EQUAL_UINT8(1, zCount);
    TEST_ASSERT_EQUAL_STRING("Hall", outZones[0].name);
    TEST_ASSERT_EQUAL_INT16(220, outZones[0].targetC10);
    int32_t frost = 0;
    TEST_ASSERT_TRUE(findParam(ctx, "frost", frost));
    TEST_ASSERT_EQUAL_INT32(130, frost);

    // 1-bit flip -> rejected
    buf[12] ^= 0x01;
    TEST_ASSERT_FALSE(admin_backup::unpack(buf, newLen, collectParam, &ctx, outZones, 4, zCount, loc, sizeof(loc), autoMode));
    buf[12] ^= 0x01;

    // Bad magic -> rejected
    buf[0] = 0x00;
    TEST_ASSERT_FALSE(admin_backup::unpack(buf, newLen, collectParam, &ctx, outZones, 4, zCount, loc, sizeof(loc), autoMode));
    buf[0] = 0x43;

    // Truncated -> rejected
    TEST_ASSERT_FALSE(admin_backup::unpack(buf, newLen - 1, collectParam, &ctx, outZones, 4, zCount, loc, sizeof(loc), autoMode));
}

// Frozen golden AdminBackup v1 binary fixture (magic 0x4143, 104 B) for OTA anti-regression
void test_admin_backup_v1_golden_fixture(void) {
    static const uint8_t GOLDEN_AB_V1[104] = {
        0x43, 0x41, 0x01, 0x01, 0x03, 0x00, 0x01, 0x0F, 0x00, 0x00, 0x34, 0x34, 0x2E, 0x35, 0x35, 0x30,
        0x30, 0x2C, 0x32, 0x36, 0x2E, 0x30, 0x36, 0x36, 0x37, 0x05, 0x69, 0x6E, 0x74, 0x6C, 0x6B, 0xF0,
        0x00, 0x00, 0x00, 0x06, 0x67, 0x70, 0x72, 0x69, 0x63, 0x65, 0x59, 0x01, 0x00, 0x00, 0x05, 0x66,
        0x72, 0x6F, 0x73, 0x74, 0x7D, 0x00, 0x00, 0x00, 0x2C, 0x00, 0x06, 0x4C, 0x69, 0x76, 0x69, 0x6E,
        0x67, 0x11, 0x41, 0x34, 0x3A, 0x43, 0x31, 0x3A, 0x33, 0x38, 0x3A, 0x41, 0x34, 0x3A, 0x43, 0x31,
        0x3A, 0x44, 0x44, 0x08, 0x42, 0x4C, 0x45, 0x2D, 0x43, 0x31, 0x44, 0x44, 0x20, 0x01, 0x01, 0x03,
        0x00, 0x01, 0xFB, 0xFF, 0xE1, 0x00, 0xA7, 0xD1,
    };

    CollectCtx ctx{};
    AdminBackupZone outZones[4];
    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = false;
    TEST_ASSERT_TRUE(admin_backup::unpack(GOLDEN_AB_V1, sizeof(GOLDEN_AB_V1), collectParam, &ctx,
                                          outZones, 4, zCount, loc, sizeof(loc), autoMode));
    TEST_ASSERT_TRUE(autoMode);
    TEST_ASSERT_EQUAL_STRING("44.5500,26.0667", loc);
    TEST_ASSERT_EQUAL_UINT8(1, zCount);
    TEST_ASSERT_EQUAL_STRING("Living", outZones[0].name);
    TEST_ASSERT_EQUAL_STRING("A4:C1:38:A4:C1:DD", outZones[0].sensorMac);
    TEST_ASSERT_EQUAL_STRING("BLE-C1DD", outZones[0].sensorName);
    TEST_ASSERT_EQUAL_UINT8(32, outZones[0].relayPin);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[0].enabled);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[0].solarGain);
    TEST_ASSERT_EQUAL_UINT8(3, outZones[0].circuits);
    TEST_ASSERT_EQUAL_UINT8(0, outZones[0].humidityComp);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[0].heatingType);
    TEST_ASSERT_EQUAL_INT16(-5, outZones[0].offsetC10);
    TEST_ASSERT_EQUAL_INT16(225, outZones[0].targetC10);

    int32_t v = 0;
    TEST_ASSERT_TRUE(findParam(ctx, "intlk", v));
    TEST_ASSERT_EQUAL_INT32(240, v);
    TEST_ASSERT_TRUE(findParam(ctx, "gprice", v));
    TEST_ASSERT_EQUAL_INT32(345, v);
    TEST_ASSERT_TRUE(findParam(ctx, "frost", v));
    TEST_ASSERT_EQUAL_INT32(125, v);
}

void test_admin_backup_monitor_bypass_zones_roundtrip(void) {
    AdminBackupParam params[1] = {{"intlk", 180}};
    AdminBackupZone zones[2];
    memset(zones, 0, sizeof(zones));
    strcpy(zones[0].name, "Hallway");
    strcpy(zones[0].sensorMac, "A4:C1:38:8D:61:4A");
    zones[0].relayPin = 0;
    zones[0].enabled = 1;
    zones[0].circuits = 1;
    zones[0].controlMode = 1;
    zones[0].bypassNeedsPump = 0;
    zones[0].targetC10 = 210;

    strcpy(zones[1].name, "Bathroom");
    strcpy(zones[1].sensorMac, "A4:C1:38:8D:61:4B");
    zones[1].relayPin = 0;
    zones[1].enabled = 1;
    zones[1].circuits = 1;
    zones[1].controlMode = 2;
    zones[1].bypassNeedsPump = 1;
    zones[1].targetC10 = 230;

    uint8_t buf[admin_backup::MAX_BYTES];
    size_t len = admin_backup::pack(params, 1, zones, 2, "44.5500,26.0667", true, buf, sizeof(buf));
    TEST_ASSERT_GREATER_THAN_UINT32(0, (uint32_t)len);

    CollectCtx ctx{};
    AdminBackupZone outZones[12];
    uint8_t zCount = 0;
    char loc[32] = "";
    bool autoMode = false;
    TEST_ASSERT_TRUE(admin_backup::unpack(buf, len, collectParam, &ctx, outZones, 12, zCount, loc, sizeof(loc), autoMode));
    TEST_ASSERT_EQUAL_UINT8(2, zCount);
    TEST_ASSERT_EQUAL_UINT8(0, outZones[0].relayPin);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[0].controlMode);
    TEST_ASSERT_EQUAL_UINT8(0, outZones[0].bypassNeedsPump);
    TEST_ASSERT_EQUAL_UINT8(0, outZones[1].relayPin);
    TEST_ASSERT_EQUAL_UINT8(2, outZones[1].controlMode);
    TEST_ASSERT_EQUAL_UINT8(1, outZones[1].bypassNeedsPump);
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_admin_backup_3_zone_roundtrip);
    RUN_TEST(test_admin_backup_12_zone_max_capacity);
    RUN_TEST(test_admin_backup_forward_evolution_and_corruption_guards);
    RUN_TEST(test_admin_backup_v1_golden_fixture);
    RUN_TEST(test_admin_backup_monitor_bypass_zones_roundtrip);
    return UNITY_END();
}
