#include <unity.h>
#include "OtaPullClient.h"

void setUp(void) {}
void tearDown(void) {}

void test_ota_version_blocks_downgrade_and_equal(void) {
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.17.01", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.02", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("v1.12.17.01", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.01", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12", "1.12.0.1"));
}

void test_ota_version_allows_strictly_newer(void) {
    TEST_ASSERT_TRUE(shIsNewerVersion("1.12.19.03", "1.12.19.02"));
    TEST_ASSERT_TRUE(shIsNewerVersion("1.12.20.00", "1.12.19.99"));
    TEST_ASSERT_TRUE(shIsNewerVersion("1.12.10.00", "1.12.9.99"));
    TEST_ASSERT_TRUE(shIsNewerVersion("v2.0.0.0", "1.99.99.99"));
    TEST_ASSERT_TRUE(shIsNewerVersion("1.12.19.02", "1.12.17.01"));
    TEST_ASSERT_TRUE(shIsNewerVersion("1.12.0.1", "1.12"));
}

void test_ota_version_rejects_invalid_inputs(void) {
    TEST_ASSERT_FALSE(shIsNewerVersion(nullptr, "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.02", nullptr));
    TEST_ASSERT_FALSE(shIsNewerVersion("", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.02.1", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.abc.01", "1.12.19.02"));
    TEST_ASSERT_FALSE(shIsNewerVersion("1.12.19.02-rc1", "1.12.19.01"));
    TEST_ASSERT_FALSE(shIsNewerVersion("9999999.0.0.0", "1.0.0.0"));
}

void test_ota_version_year_rollover_and_legacy_upgrade(void) {
    // Legacy 1.MM.DD.NN -> new YY.MM.DD.NN (26 > 1)
    TEST_ASSERT_TRUE(shIsNewerVersion("26.12.27.01", "1.12.26.06"));
    // Year rollover 2026 -> 2027 must be strictly newer
    TEST_ASSERT_TRUE(shIsNewerVersion("27.01.01.01", "26.12.31.99"));
    TEST_ASSERT_FALSE(shIsNewerVersion("26.12.31.99", "27.01.01.01"));
}

void test_ota_version_equal_and_ui_only_policy(void) {
    TEST_ASSERT_TRUE(shIsEqualVersion("26.12.27.01", "26.12.27.01"));
    TEST_ASSERT_TRUE(shIsEqualVersion("v26.12.27.01", "26.12.27.01"));
    TEST_ASSERT_FALSE(shIsEqualVersion("26.12.27.01", "26.12.27.02"));
    TEST_ASSERT_FALSE(shIsEqualVersion(nullptr, "26.12.27.01"));
    TEST_ASSERT_FALSE(shIsEqualVersion("bad", "26.12.27.01"));

    // UI-only OTA allowed ONLY when FW version matches, UI manifest is valid, and local UI SHA differs
    TEST_ASSERT_TRUE(shShouldAllowUiOnlyOta("26.12.27.01", "26.12.27.01", true, false));
    // Already up-to-date local UI -> false
    TEST_ASSERT_FALSE(shShouldAllowUiOnlyOta("26.12.27.01", "26.12.27.01", true, true));
    // Missing/invalid UI manifest -> false
    TEST_ASSERT_FALSE(shShouldAllowUiOnlyOta("26.12.27.01", "26.12.27.01", false, false));
    // Older FW manifest (downgrade attempt) -> strictly blocked
    TEST_ASSERT_FALSE(shShouldAllowUiOnlyOta("26.12.26.01", "26.12.27.01", true, false));
    // Newer FW manifest -> handled as full FW+UI OTA, not UI-only
    TEST_ASSERT_FALSE(shShouldAllowUiOnlyOta("26.12.28.01", "26.12.27.01", true, false));
}

void test_ota_auto_install_policy(void) {
    // Non-critical FW update auto-installs ONLY overnight (00:00..05:59, NTP valid) AND when boiler idle
    TEST_ASSERT_TRUE(shShouldAutoInstallOta(true, false, true, false, true, true, true, 0, 0));
    TEST_ASSERT_TRUE(shShouldAutoInstallOta(true, false, true, false, true, true, true, 5, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, true, false, true, true, true, 6, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, true, false, true, true, true, 14, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, true, false, true, true, false, 2, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, true, false, false, true, true, 2, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(false, false, true, false, true, true, true, 2, 0));

    // UI-only update follows same overnight + idle gate
    TEST_ASSERT_TRUE(shShouldAutoInstallOta(true, false, false, true, true, true, true, 1, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, false, true, true, true, true, 12, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, false, true, false, true, true, 1, 0));
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(false, false, false, true, true, true, true, 1, 0));

    // Critical FW update: installs immediately if idle (even daytime, even autoInstall=false)
    TEST_ASSERT_TRUE(shShouldAutoInstallOta(false, true, true, false, true, true, true, 15, 0));
    // Critical FW while heating: waits up to 1h (3600000 ms), then triggers safe quiesce
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(false, true, true, false, false, true, true, 15, 1800000UL));
    TEST_ASSERT_TRUE(shShouldAutoInstallOta(false, true, true, false, false, true, true, 15, 3600000UL));

    // Cooldown backoff always respected
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, true, true, false, true, false, true, 2, 3600000UL));
    // Nothing pending -> false
    TEST_ASSERT_FALSE(shShouldAutoInstallOta(true, false, false, false, true, true, true, 2, 0));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_ota_version_blocks_downgrade_and_equal);
    RUN_TEST(test_ota_version_allows_strictly_newer);
    RUN_TEST(test_ota_version_rejects_invalid_inputs);
    RUN_TEST(test_ota_version_year_rollover_and_legacy_upgrade);
    RUN_TEST(test_ota_version_equal_and_ui_only_policy);
    RUN_TEST(test_ota_auto_install_policy);
    return UNITY_END();
}
