#include <unity.h>
#include "BoilerRuntimeTracker.h"

void setUp(void) {}
void tearDown(void) {}

void test_continuous_burn_across_checkpoints(void) {
    BoilerRuntimeTracker rt;
    rt.load(0, 0, 0, 0, 0, 31, 12);

    rt.onBoilerOn(0UL);
    TEST_ASSERT_TRUE(rt.isBurning());

    // First 15-min NVS checkpoint
    TEST_ASSERT_TRUE(rt.checkpoint(900000UL));
    TEST_ASSERT_EQUAL_UINT32(900UL, rt.storedTodaySec());
    TEST_ASSERT_EQUAL_UINT32(900UL, rt.getCurrentBurnSec(900000UL));

    // At 18 min (the PB-148 bug reported 3 min instead of 18 min)
    TEST_ASSERT_EQUAL_UINT32(1080UL, rt.getCurrentBurnSec(1080000UL));
    TEST_ASSERT_EQUAL_UINT32(1080UL, rt.getTodaySec(1080000UL));
    TEST_ASSERT_EQUAL_UINT32(1080UL, rt.getTotalSec(1080000UL));

    // Second 15-min checkpoint at 30 min, check at 95 min
    TEST_ASSERT_TRUE(rt.checkpoint(1800000UL));
    TEST_ASSERT_EQUAL_UINT32(5700UL, rt.getCurrentBurnSec(5700000UL));
    TEST_ASSERT_EQUAL_UINT32(5700UL, rt.getTodaySec(5700000UL));

    // Turn OFF at 95 min
    uint32_t sessionSec = 0;
    bool corrupt = true;
    TEST_ASSERT_TRUE(rt.onBoilerOff(5700000UL, &sessionSec, &corrupt));
    TEST_ASSERT_FALSE(corrupt);
    TEST_ASSERT_EQUAL_UINT32(5700UL, sessionSec);
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.getCurrentBurnSec(5700000UL));
    TEST_ASSERT_EQUAL_UINT32(5700UL, rt.getTodaySec(5700000UL));
    TEST_ASSERT_EQUAL_UINT32(5700UL, rt.getTotalSec(5700000UL));
    TEST_ASSERT_EQUAL_UINT32(5700UL, rt.getThisMonthSec(5700000UL));
}

void test_midnight_rollover_preserves_burn_session(void) {
    BoilerRuntimeTracker rt;
    rt.load(0, 0, 0, 0, 0, 30, 12);

    // ON at 23:40 -> t = 0
    rt.onBoilerOn(0UL);

    // Rollover at 00:00 (20 min later)
    bool dayRolled = false;
    bool monthRolled = false;
    TEST_ASSERT_TRUE(rt.updateDayMonth(31, 12, 1200000UL, &dayRolled, &monthRolled));
    TEST_ASSERT_TRUE(dayRolled);
    TEST_ASSERT_FALSE(monthRolled);
    TEST_ASSERT_EQUAL_UINT32(1200UL, rt.yesterdaySec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedTodaySec());

    // At 00:05 (25 min continuous burn)
    TEST_ASSERT_EQUAL_UINT32(1500UL, rt.getCurrentBurnSec(1500000UL));
    TEST_ASSERT_EQUAL_UINT32(300UL, rt.getTodaySec(1500000UL));
    TEST_ASSERT_EQUAL_UINT32(1500UL, rt.getTotalSec(1500000UL));
}

void test_month_rollover_preserves_burn_session(void) {
    BoilerRuntimeTracker rt;
    rt.load(1000, 600, 0, 1000, 0, 31, 12);

    rt.onBoilerOn(0UL);
    bool dayRolled = false;
    bool monthRolled = false;
    TEST_ASSERT_TRUE(rt.updateDayMonth(1, 1, 600000UL, &dayRolled, &monthRolled));
    TEST_ASSERT_TRUE(dayRolled);
    TEST_ASSERT_TRUE(monthRolled);
    TEST_ASSERT_EQUAL_UINT32(1200UL, rt.yesterdaySec());
    TEST_ASSERT_EQUAL_UINT32(1600UL, rt.lastMonthSec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedTodaySec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedThisMonthSec());
    TEST_ASSERT_EQUAL_UINT32(600UL, rt.getCurrentBurnSec(600000UL));
    TEST_ASSERT_EQUAL_UINT32(1600UL, rt.getTotalSec(600000UL));
}

void test_forced_on_while_burning_is_noop(void) {
    BoilerRuntimeTracker rt;
    rt.load(0, 0, 0, 0, 0, 1, 1);

    rt.onBoilerOn(10000UL);
    rt.onBoilerOn(610000UL); // forced ON 10 min later

    TEST_ASSERT_EQUAL_UINT32(600UL, rt.getCurrentBurnSec(610000UL));
    TEST_ASSERT_EQUAL_UINT32(600UL, rt.getTodaySec(610000UL));
}

void test_uint32_millis_wraparound(void) {
    BoilerRuntimeTracker rt;
    rt.load(0, 0, 0, 0, 0, 1, 1);

    const uint32_t start = 0xFFFF0000UL; // 65536 ms before wrap
    const uint32_t later = 0x00020000UL; // 131072 ms after wrap -> 196608 ms delta = 196 s
    rt.onBoilerOn(start);
    TEST_ASSERT_EQUAL_UINT32(196UL, rt.getCurrentBurnSec(later));
    TEST_ASSERT_EQUAL_UINT32(196UL, rt.getTodaySec(later));

    TEST_ASSERT_TRUE(rt.checkpoint(later));
    TEST_ASSERT_EQUAL_UINT32(196UL, rt.storedTodaySec());
    TEST_ASSERT_EQUAL_UINT32(196UL, rt.getCurrentBurnSec(later));
}

void test_reset_keeps_active_burn_duration(void) {
    BoilerRuntimeTracker rt;
    rt.load(5000, 1000, 2000, 4000, 3000, 1, 1);

    rt.onBoilerOn(0UL);
    rt.reset(600000UL); // reset after 10 min burning

    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedTotalSec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedTodaySec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.yesterdaySec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.storedThisMonthSec());
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.lastMonthSec());

    // Ongoing session duration remains intact; new runtime accrues from reset
    TEST_ASSERT_EQUAL_UINT32(660UL, rt.getCurrentBurnSec(660000UL));
    TEST_ASSERT_EQUAL_UINT32(60UL, rt.getTodaySec(660000UL));
}

void test_subsecond_remainder_preserved_across_checkpoints(void) {
    BoilerRuntimeTracker rt;
    rt.load(0, 0, 0, 0, 0, 1, 1);

    rt.onBoilerOn(0UL);
    TEST_ASSERT_TRUE(rt.checkpoint(900500UL)); // 900 s + 500 ms remainder
    TEST_ASSERT_EQUAL_UINT32(900UL, rt.storedTodaySec());

    TEST_ASSERT_TRUE(rt.checkpoint(1800100UL)); // +899 600 ms -> +900 s with remainder
    TEST_ASSERT_EQUAL_UINT32(1800UL, rt.storedTodaySec());
    TEST_ASSERT_EQUAL_UINT32(1800UL, rt.getCurrentBurnSec(1800100UL));
}

void test_off_when_not_burning_is_safe_noop(void) {
    BoilerRuntimeTracker rt;
    rt.load(100, 50, 0, 100, 0, 1, 1);

    uint32_t sessionSec = 999;
    bool corrupt = true;
    TEST_ASSERT_FALSE(rt.onBoilerOff(5000UL, &sessionSec, &corrupt));
    TEST_ASSERT_EQUAL_UINT32(0UL, sessionSec);
    TEST_ASSERT_FALSE(corrupt);
    TEST_ASSERT_EQUAL_UINT32(50UL, rt.getTodaySec(5000UL));
    TEST_ASSERT_EQUAL_UINT32(0UL, rt.getCurrentBurnSec(5000UL));
}

int main(int argc, char **argv) {
    (void)argc;
    (void)argv;
    UNITY_BEGIN();
    RUN_TEST(test_continuous_burn_across_checkpoints);
    RUN_TEST(test_midnight_rollover_preserves_burn_session);
    RUN_TEST(test_month_rollover_preserves_burn_session);
    RUN_TEST(test_forced_on_while_burning_is_noop);
    RUN_TEST(test_uint32_millis_wraparound);
    RUN_TEST(test_reset_keeps_active_burn_duration);
    RUN_TEST(test_subsecond_remainder_preserved_across_checkpoints);
    RUN_TEST(test_off_when_not_burning_is_safe_noop);
    return UNITY_END();
}
