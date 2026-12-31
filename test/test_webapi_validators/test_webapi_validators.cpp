#include <unity.h>
#include <math.h>
#include "WebApiValidators.h"

void setUp(void) {}
void tearDown(void) {}

void test_sanitize_ui_version_normal_and_unsafe(void) {
    char buf[32] = "";
    TEST_ASSERT_TRUE(shSanitizeUiVersion("26.12.30.01 (abc1234)  ", buf, sizeof(buf)));
    TEST_ASSERT_EQUAL_STRING("26.12.30.01 (abc1234)", buf);

    TEST_ASSERT_TRUE(shSanitizeUiVersion("ui-26.12.30.01\n\";<script>", buf, sizeof(buf)));
    TEST_ASSERT_EQUAL_STRING("ui-26.12.30.01script", buf);

    // Truncation respects cap - 1
    char small[6] = "";
    TEST_ASSERT_TRUE(shSanitizeUiVersion("26.12.30.01", small, sizeof(small)));
    TEST_ASSERT_EQUAL_STRING("26.12", small);

    TEST_ASSERT_FALSE(shSanitizeUiVersion(nullptr, buf, sizeof(buf)));
    TEST_ASSERT_FALSE(shSanitizeUiVersion("26.12.30.01", nullptr, sizeof(buf)));
    TEST_ASSERT_FALSE(shSanitizeUiVersion("26.12.30.01", buf, 1));
    TEST_ASSERT_FALSE(shSanitizeUiVersion("", buf, sizeof(buf)));
    TEST_ASSERT_FALSE(shSanitizeUiVersion("   \"\"  ", buf, sizeof(buf)));
}

void test_parse_strict_float_valid_and_invalid(void) {
    float v = 0.0f;
    TEST_ASSERT_TRUE(shParseStrictFloat("22.5", v));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 22.5f, v);

    TEST_ASSERT_TRUE(shParseStrictFloat("  -3.25\t\n", v));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, -3.25f, v);

    TEST_ASSERT_TRUE(shParseStrictFloat("0", v));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, v);

    TEST_ASSERT_FALSE(shParseStrictFloat(nullptr, v));
    TEST_ASSERT_FALSE(shParseStrictFloat("", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("   ", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("NaN", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("inf", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("-inf", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("22.5abc", v));
    TEST_ASSERT_FALSE(shParseStrictFloat("abc", v));
}

void test_valid_hex_key32(void) {
    TEST_ASSERT_TRUE(shValidHexKey32("0123456789abcdef0123456789ABCDEF"));
    TEST_ASSERT_FALSE(shValidHexKey32(nullptr));
    TEST_ASSERT_FALSE(shValidHexKey32(""));
    TEST_ASSERT_FALSE(shValidHexKey32("0123456789abcdef0123456789abcde"));   // 31 chars
    TEST_ASSERT_FALSE(shValidHexKey32("0123456789abcdef0123456789abcdef0")); // 33 chars
    TEST_ASSERT_FALSE(shValidHexKey32("0123456789abcdef0123456789abcdeg"));  // non-hex
}

void test_valid_label(void) {
    TEST_ASSERT_TRUE(shValidLabel("Olari 16", 32, false));
    TEST_ASSERT_TRUE(shValidLabel("", 32, true));
    TEST_ASSERT_FALSE(shValidLabel("", 32, false));
    TEST_ASSERT_FALSE(shValidLabel(nullptr, 32, true));
    TEST_ASSERT_FALSE(shValidLabel("12345", 5, false));       // len == capacity must fail
    TEST_ASSERT_TRUE(shValidLabel("1234", 5, false));         // len == capacity - 1 OK
    TEST_ASSERT_FALSE(shValidLabel("bad\"name", 32, false));  // double quote
    TEST_ASSERT_FALSE(shValidLabel("bad\\name", 32, false));  // backslash
    TEST_ASSERT_FALSE(shValidLabel("bad\nname", 32, false));  // control char < 0x20
}

void test_valid_mac(void) {
    TEST_ASSERT_TRUE(shValidMac(""));
    TEST_ASSERT_TRUE(shValidMac("A4:C1:38:4B:12:01"));
    TEST_ASSERT_TRUE(shValidMac("a4:c1:38:4b:12:0f"));
    TEST_ASSERT_FALSE(shValidMac(nullptr));
    TEST_ASSERT_FALSE(shValidMac("A4:C1:38:4B:12"));
    TEST_ASSERT_FALSE(shValidMac("A4-C1-38-4B-12-01"));
    TEST_ASSERT_FALSE(shValidMac("G4:C1:38:4B:12:01"));
    TEST_ASSERT_FALSE(shValidMac("A4:C1:38:4B:12:01:FF"));
}

void test_etag_matches(void) {
    const char* etag = "\"0123456789abcdef\"";
    TEST_ASSERT_TRUE(shEtagMatches("\"0123456789abcdef\"", etag));
    TEST_ASSERT_TRUE(shEtagMatches("W/\"0123456789abcdef\"", etag));
    TEST_ASSERT_TRUE(shEtagMatches("  \"aaaa\", \"bbbb\", W/\"0123456789abcdef\"  ", etag));
    TEST_ASSERT_TRUE(shEtagMatches("*", etag));
    TEST_ASSERT_TRUE(shEtagMatches(" * ", etag));

    TEST_ASSERT_FALSE(shEtagMatches("\"0123456789abcde\"", etag));
    TEST_ASSERT_FALSE(shEtagMatches("\"0123456789abcdef0\"", etag));
    TEST_ASSERT_FALSE(shEtagMatches("\"deadbeef00000000\", \"cafebabe11111111\"", etag));
    TEST_ASSERT_FALSE(shEtagMatches("", etag));
    TEST_ASSERT_FALSE(shEtagMatches(nullptr, etag));
    TEST_ASSERT_FALSE(shEtagMatches(etag, nullptr));
    TEST_ASSERT_FALSE(shEtagMatches(etag, ""));
    TEST_ASSERT_FALSE(shEtagMatches("   ,  ", etag));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_sanitize_ui_version_normal_and_unsafe);
    RUN_TEST(test_parse_strict_float_valid_and_invalid);
    RUN_TEST(test_valid_hex_key32);
    RUN_TEST(test_valid_label);
    RUN_TEST(test_valid_mac);
    RUN_TEST(test_etag_matches);
    return UNITY_END();
}
