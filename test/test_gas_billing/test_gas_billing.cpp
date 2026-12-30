#include <unity.h>
#include "GasBillingMath.h"

void setUp(void) {}
void tearDown(void) {}

void test_night_calibration_window_boundaries(void) {
    // Valid: 22 -> 07, 9h
    TEST_ASSERT_TRUE(shIsNightCalibrationInterval(22, 7, 9UL * 3600UL));
    // Valid boundary: 18 -> 05, 4h
    TEST_ASSERT_TRUE(shIsNightCalibrationInterval(18, 5, 4UL * 3600UL));
    // Valid boundary: 2 -> 11, 16h
    TEST_ASSERT_TRUE(shIsNightCalibrationInterval(2, 11, 16UL * 3600UL));

    // Reject too short / too long
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(22, 7, 4UL * 3600UL - 1UL));
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(22, 7, 16UL * 3600UL + 1UL));

    // Reject non-evening start / non-morning end
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(17, 7, 9UL * 3600UL));
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(3, 8, 5UL * 3600UL));
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(22, 4, 6UL * 3600UL));
    TEST_ASSERT_FALSE(shIsNightCalibrationInterval(22, 12, 14UL * 3600UL));
}

void test_gas_day_m3_projection_and_past_day(void) {
    float m3 = -1.0f;
    // Today with live extra runtime (3600s extra at 0.8 m3/h = +0.8 m3)
    TEST_ASSERT_TRUE(shComputeGasDayM3(true, true, 100000UL, 102500UL, 10000UL, 13600UL, true, 0.8f, m3));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.3f, m3);

    // Past day: no extra runtime projection even if currentTotalSec > endRt
    TEST_ASSERT_TRUE(shComputeGasDayM3(true, true, 100000UL, 102500UL, 10000UL, 13600UL, false, 0.8f, m3));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.5f, m3);

    // Missing endRt: no projection
    TEST_ASSERT_TRUE(shComputeGasDayM3(true, true, 100000UL, 102500UL, SH_GAS_NO_RUNTIME, 13600UL, true, 0.8f, m3));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.5f, m3);

    // Missing start/end or descending index -> false
    TEST_ASSERT_FALSE(shComputeGasDayM3(false, true, 100000UL, 102500UL, 10000UL, 13600UL, true, 0.8f, m3));
    TEST_ASSERT_FALSE(shComputeGasDayM3(true, false, 100000UL, 102500UL, 10000UL, 13600UL, true, 0.8f, m3));
    TEST_ASSERT_FALSE(shComputeGasDayM3(true, true, 102500UL, 100000UL, 10000UL, 13600UL, true, 0.8f, m3));
}

void test_gas_flow_priority_and_recency_weighting(void) {
    GasFlowEstimator est;
    est.reset();
    float flow = 0.0f;
    TEST_ASSERT_FALSE(est.computeFlow(flow));

    // Add long (>48h) sample -> only All
    est.addInterval(5000UL, 5UL * 3600UL, 60UL * 3600UL, false, false); // 1.0 m3/h
    TEST_ASSERT_TRUE(est.computeFlow(flow));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, flow);

    // Add short (<=48h) sample -> beats All
    est.addInterval(1600UL, 2UL * 3600UL, 10UL * 3600UL, false, false); // 0.8 m3/h
    TEST_ASSERT_TRUE(est.computeFlow(flow));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.8f, flow);

    // Add two night samples (0.6 m3/h then 0.9 m3/h, 1h each) -> beats Short & All, weighted (1*0.6 + 2*0.9)/3 = 0.8
    est.addInterval(600UL, 3600UL, 8UL * 3600UL, false, true);
    est.addInterval(900UL, 3600UL, 8UL * 3600UL, false, true);
    TEST_ASSERT_TRUE(est.computeFlow(flow));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.8f, flow);
}

void test_gas_flow_sliding_8_sample_window(void) {
    GasFlowEstimator est;
    est.reset();
    // Push 2 high samples (1.4 m3/h) then 8 uniform samples (0.7 m3/h) -> oldest 2 evicted
    est.addInterval(1400UL, 3600UL, 6UL * 3600UL, false, true);
    est.addInterval(1400UL, 3600UL, 6UL * 3600UL, false, true);
    for (int i = 0; i < 8; i++) {
        est.addInterval(700UL, 3600UL, 6UL * 3600UL, false, true);
    }
    TEST_ASSERT_EQUAL_UINT8(8, est.nNight);
    float flow = 0.0f;
    TEST_ASSERT_TRUE(est.computeFlow(flow));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.7f, flow);
}

void test_gas_flow_rejects_outliers_and_short_runs(void) {
    GasFlowEstimator est;
    est.reset();
    // Zero dm3
    est.addInterval(0UL, 3600UL, 7200UL, false, true);
    // wallSec < 1800
    est.addInterval(1000UL, 3600UL, 1799UL, false, true);
    // runSec < 3600 (24h ring)
    est.addInterval(1000UL, 3599UL, 7200UL, false, true);
    // fiveDay && runSec < 14400
    est.addInterval(4000UL, 14399UL, 20000UL, true, true);
    // rate < 0.10 m3/h
    est.addInterval(90UL, 3600UL, 7200UL, false, true);
    // rate > 1.50 m3/h (DHW spike)
    est.addInterval(1600UL, 3600UL, 7200UL, false, true);

    TEST_ASSERT_EQUAL_UINT8(0, est.nAll);
    float flow = 0.0f;
    TEST_ASSERT_FALSE(est.computeFlow(flow));
}

void test_dhw_estimation_and_midnight_proration(void) {
    GasDhwEstimator est;
    est.reset(0.8f); // 0.8 m3/h heating burn rate

    // Heating-only interval: 2h runtime, 1.5 m3 (< 1.6 m3 heating) -> 0 DHW
    est.addInterval(1500UL, 2UL * 3600UL, 10UL * 3600UL, false, false, 0UL);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, est.dhwTotal);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, est.dhwToday);

    // Cross-midnight interval: 10h wall, 3h after midnight, 2h runtime (1.6 m3 heat), 2.6 m3 meter -> 1.0 m3 DHW total, 0.3 m3 today
    est.addInterval(2600UL, 2UL * 3600UL, 10UL * 3600UL, true, false, 3UL * 3600UL);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, est.dhwTotal);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.3f, est.dhwToday);
}

void test_dhw_daily_rate_projection_and_cap(void) {
    GasDhwEstimator est;
    est.reset(0.8f);
    float today = 0.0f, total = 0.0f, sinceLast = 0.0f;

    // spanSec < 86400 -> no projection
    est.addInterval(1800UL, 3600UL, 12UL * 3600UL, true, true, 0UL); // 1.0 m3 DHW in 12h
    est.finalize(true, 1750010000UL, 1750000000UL, 1749990000UL, today, total, sinceLast);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, sinceLast);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, today);

    // spanSec == 86400, 1.0 m3 DHW -> rate = 1.0 m3/day; 12h since last -> +0.5 m3
    est.addInterval(1800UL, 3600UL, 12UL * 3600UL, false, false, 0UL); // total 2.0 m3 in 24h -> rate 2.0 m3/day
    est.finalize(true, 1750043200UL, 1750000000UL, 1750021600UL, today, total, sinceLast);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, sinceLast); // 12h / 24h * 2.0
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.5f, today);     // 1.0 + 6h / 24h * 2.0

    // High DHW (5.0 m3 in 1 day) -> rate capped at 3.0 m3/day
    est.reset(0.8f);
    est.addInterval(5000UL, 0UL, 86400UL, false, false, 0UL);
    est.finalize(true, 1750086400UL, 1750000000UL, 1750000000UL, today, total, sinceLast);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, sinceLast);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, today);
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_night_calibration_window_boundaries);
    RUN_TEST(test_gas_day_m3_projection_and_past_day);
    RUN_TEST(test_gas_flow_priority_and_recency_weighting);
    RUN_TEST(test_gas_flow_sliding_8_sample_window);
    RUN_TEST(test_gas_flow_rejects_outliers_and_short_runs);
    RUN_TEST(test_dhw_estimation_and_midnight_proration);
    RUN_TEST(test_dhw_daily_rate_projection_and_cap);
    return UNITY_END();
}
