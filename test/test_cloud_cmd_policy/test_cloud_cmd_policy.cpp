#include <unity.h>
#include <string.h>
#include "CloudCommandPolicy.h"

void setUp(void) {}
void tearDown(void) {}

void test_cloud_cmd_allowlist_accepts_valid_paths(void) {
    const char* allowed[] = {
        "/api/zones/setpoint",
        "/api/zones/toggle",
        "/api/zones/hold/clear",
        "/api/zones/window/clear?id=1",
        "/api/schedule/mode",
        "/api/schedule/constant",
        "/api/schedule/moment",
        "/api/schedule/enable",
        "/api/schedule/level",
        "/api/schedule/reset",
        "/api/season",
        "/api/mode",
        "/api/boiler/on",
        "/api/boiler/off",
        "/api/setup/zone-add",
        "/api/setup/zone-delete",
        "/api/setup/map-zone",
        "/api/config/system",
        "/api/ota/check",
        "/api/ota/pull",
        "/api/ota/config",
        "/api/diag/log?n=40",
        "/api/console/tail",
        "/api/system/reboot",
    };
    for (size_t i = 0; i < sizeof(allowed) / sizeof(allowed[0]); i++) {
        TEST_ASSERT_TRUE_MESSAGE(shIsCloudCommandPathAllowed(allowed[i]), allowed[i]);
    }
}

void test_cloud_cmd_allowlist_rejects_blocked_and_malformed_paths(void) {
    const char* blocked[] = {
        "/api/wifi/setup",
        "/api/wifi/finish",
        "/api/cloud/pair",
        "/api/cloud/unpair",
        "/api/cloud/enable",
        "/api/config/credentials",
        "/api/auth/verify",
        "/api/auth/lan-lock",
        "/api/web/update",
        "/api/web/remove",
        "/api/dev/sensor",
        "/api/diag/inject",
        "/api/diag/inject/clear",
        "/api/console/send",
        "/api/relay/test",
        "",
        "api/zones/setpoint",
        "/api/zones/setpoint/../wifi/setup",
        "/api/zones/setpoint\r\nHost: evil",
        "/api/zones/setpoint#frag",
        "/api/zones/setpoint?a=1 b=2",
        "/api/unknown",
        "/api//zones/setpoint",
        "/api/zones/setpoint\\foo",
    };
    TEST_ASSERT_FALSE(shIsCloudCommandPathAllowed(nullptr));
    for (size_t i = 0; i < sizeof(blocked) / sizeof(blocked[0]); i++) {
        TEST_ASSERT_FALSE_MESSAGE(shIsCloudCommandPathAllowed(blocked[i]), blocked[i]);
    }

    char tooLong[180];
    strcpy(tooLong, "/api/zones/setpoint?x=");
    size_t pos = strlen(tooLong);
    while (pos < 165) tooLong[pos++] = 'a';
    tooLong[pos] = '\0';
    TEST_ASSERT_FALSE(shIsCloudCommandPathAllowed(tooLong));
}

void test_cloud_constant_time_eq(void) {
    const char* a = "0123456789abcdef0123456789abcdef";
    const char* b = "0123456789abcdef0123456789abcdef";
    const char* c = "0123456789abcdef0123456789abcdee";
    const char* shortStr = "0123456789abcdef";

    TEST_ASSERT_TRUE(shCloudConstantTimeEq(a, b, 32));
    TEST_ASSERT_FALSE(shCloudConstantTimeEq(a, c, 32));
    TEST_ASSERT_FALSE(shCloudConstantTimeEq(a, shortStr, 32));
    TEST_ASSERT_FALSE(shCloudConstantTimeEq(a, b, 31));
    TEST_ASSERT_FALSE(shCloudConstantTimeEq(nullptr, b, 32));
    TEST_ASSERT_FALSE(shCloudConstantTimeEq(a, nullptr, 32));
}

void test_cloud_clamp_poll_sec(void) {
    TEST_ASSERT_EQUAL_UINT32(3, shClampCloudPollSec(0));
    TEST_ASSERT_EQUAL_UINT32(3, shClampCloudPollSec(-5));
    TEST_ASSERT_EQUAL_UINT32(3, shClampCloudPollSec(2));
    TEST_ASSERT_EQUAL_UINT32(4, shClampCloudPollSec(4));
    TEST_ASSERT_EQUAL_UINT32(20, shClampCloudPollSec(20));
    TEST_ASSERT_EQUAL_UINT32(60, shClampCloudPollSec(60));
    TEST_ASSERT_EQUAL_UINT32(60, shClampCloudPollSec(120));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_cloud_cmd_allowlist_accepts_valid_paths);
    RUN_TEST(test_cloud_cmd_allowlist_rejects_blocked_and_malformed_paths);
    RUN_TEST(test_cloud_constant_time_eq);
    RUN_TEST(test_cloud_clamp_poll_sec);
    return UNITY_END();
}
