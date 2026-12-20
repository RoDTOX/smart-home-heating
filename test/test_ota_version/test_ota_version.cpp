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

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_ota_version_blocks_downgrade_and_equal);
    RUN_TEST(test_ota_version_allows_strictly_newer);
    RUN_TEST(test_ota_version_rejects_invalid_inputs);
    return UNITY_END();
}
