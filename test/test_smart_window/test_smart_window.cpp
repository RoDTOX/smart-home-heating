#include <unity.h>
#include "SmartWindow.h"

namespace {

SmartWindow sw;

}  // namespace

void setUp(void) {
    sw = SmartWindow();
    sw.begin(100000UL);
}

void tearDown(void) {}

// FR-40.2: Magnus formula AH = (6.112 * exp((17.67 * T) / (T + 243.5)) * RH * 2.1674) / (273.15 + T)
void test_fr40_2_absolute_humidity_magnus(void) {
    // At 20 C, 50% RH: P_sat ~ 23.38 hPa -> AH ~ 8.64 g/m3
    float ah = SmartWindow::calculateAbsoluteHumidity(20.0f, 50.0f);
    TEST_ASSERT_FLOAT_WITHIN(0.15f, 8.64f, ah);

    // Zero / negative humidity returns 0
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, SmartWindow::calculateAbsoluteHumidity(20.0f, 0.0f));
}

// FR-40.2: detection suspended when weather missing or (room - outdoor) < 5.0 C
void test_fr40_2_suspension_delta_t_rule(void) {
    TEST_ASSERT_TRUE(SmartWindow::isDetectionSuspended(false, 22.0f, 5.0f));
    TEST_ASSERT_TRUE(SmartWindow::isDetectionSuspended(true, 22.0f, 18.0f));  // dT = 4.0 < 5.0
    TEST_ASSERT_FALSE(SmartWindow::isDetectionSuspended(true, 22.0f, 17.0f)); // dT = 5.0
    TEST_ASSERT_FALSE(SmartWindow::isDetectionSuspended(true, 22.0f, 2.0f));  // dT = 20.0

    sw.update(110000UL);
}

// FR-40: fast 5m drop triggers on radiator and floor, ignores drops below threshold
void test_fr40_fast_drop_5m(void) {
    WindowDetectionState w;
    SmartWindow::resetState(w);
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 300000UL, true, false, false};
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::None, (uint8_t)SmartWindow::evaluate(w, in).event);

    // Small drop below threshold (0.8 C) does not trigger fast drop on radiator
    in.currentTemp = 21.2f;
    in.nowMs += 120000UL;
    WindowEvalResult rSmall = SmartWindow::evaluate(w, in);
    TEST_ASSERT_FALSE(w.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)rSmall.event);

    // Fast drop >= 1.2 C within 5m triggers DetectedFast on radiator
    in.currentTemp = 20.7f;
    in.nowMs += 60000UL;
    WindowEvalResult rFast = SmartWindow::evaluate(w, in);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DetectedFast, (uint8_t)rFast.event);
    TEST_ASSERT_TRUE(w.pauseActive);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 22.0f, rFast.peakTemp);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 1.3f, rFast.dropC);
    TEST_ASSERT_EQUAL_UINT32(1750000000UL, w.lastDetectionEpoch);
}

// FR-40: adaptive 15m drop triggers on floor when cold (or outdoor missing) at >= max(0.80, 0.75*threshold), not on small passive drops, warm weather, or radiator
void test_fr40_adaptive_drop_floor_only_when_cold(void) {
    WindowDetectionState wFloorSmall;
    SmartWindow::resetState(wFloorSmall);
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 100UL, 300000UL, true, true, false};
    SmartWindow::evaluate(wFloorSmall, in);
    in.currentTemp = 21.65f; // drop 0.35 C < max(0.80, 0.90) -> DropInsight only, no false window pause
    in.nowMs += 600000UL;
    WindowEvalResult rSmall = SmartWindow::evaluate(wFloorSmall, in);
    TEST_ASSERT_FALSE(wFloorSmall.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)rSmall.event);

    WindowDetectionState wFloorWarm;
    SmartWindow::resetState(wFloorWarm);
    in = {22.0f, 18.0f, 1.2f, 100000UL, 100UL, 300000UL, true, true, false};
    SmartWindow::evaluate(wFloorWarm, in);
    in.currentTemp = 21.05f; // drop 0.95 >= 0.90, but dT = 3.05 < 5.0
    in.nowMs += 600000UL;
    WindowEvalResult rWarm = SmartWindow::evaluate(wFloorWarm, in);
    TEST_ASSERT_FALSE(wFloorWarm.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)rWarm.event);

    // Outdoor missing (<= -50.0 C) treats outdoorCold = true -> triggers adaptive on floor
    WindowDetectionState wFloorMissing;
    SmartWindow::resetState(wFloorMissing);
    in = {22.0f, -99.0f, 1.2f, 100000UL, 100UL, 300000UL, true, true, false};
    SmartWindow::evaluate(wFloorMissing, in);
    in.currentTemp = 21.05f; // drop 0.95 >= max(0.80, 0.90)
    in.nowMs += 600000UL;
    WindowEvalResult rMissing = SmartWindow::evaluate(wFloorMissing, in);
    TEST_ASSERT_TRUE(wFloorMissing.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DetectedAdaptive, (uint8_t)rMissing.event);
    TEST_ASSERT_EQUAL_UINT32(in.nowMs / 1000UL, wFloorMissing.lastDetectionEpoch); // fallback to uptime sec

    // Outdoor cold (dT >= 5.0 C) on floor triggers adaptive drop
    WindowDetectionState wFloorCold;
    SmartWindow::resetState(wFloorCold);
    in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 300000UL, true, true, false};
    SmartWindow::evaluate(wFloorCold, in);
    in.currentTemp = 21.05f; // drop 0.95 >= 0.90
    in.nowMs += 600000UL;
    WindowEvalResult rCold = SmartWindow::evaluate(wFloorCold, in);
    TEST_ASSERT_TRUE(wFloorCold.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DetectedAdaptive, (uint8_t)rCold.event);

    // Outdoor cold (dT >= 5.0 C) on radiator does NOT trigger adaptive drop
    WindowDetectionState wRad;
    SmartWindow::resetState(wRad);
    in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 300000UL, true, false, false};
    SmartWindow::evaluate(wRad, in);
    in.currentTemp = 21.05f;
    in.nowMs += 600000UL;
    SmartWindow::evaluate(wRad, in);
    TEST_ASSERT_FALSE(wRad.pauseActive);
}

// PB-152: suppressAdaptive blocks gradual 15m trigger during Away/above-target cooldown, while fast 5m drop still pauses immediately
void test_pb152_adaptive_suppressed_during_away_fast_still_pauses(void) {
    WindowDetectionState w;
    SmartWindow::resetState(w);
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 0UL, true, true, true};
    SmartWindow::evaluate(w, in);

    // Gradual 15m drop of 0.95 C is suppressed when suppressAdaptive = true
    in.currentTemp = 21.05f;
    in.nowMs += 600000UL;
    WindowEvalResult rGrad = SmartWindow::evaluate(w, in);
    TEST_ASSERT_FALSE(w.pauseActive);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)rGrad.event);

    // Genuine fast 5m drop (1.3 C >= 1.2 C) still triggers DetectedFast and pauses immediately when floorPauseDelayMs = 0
    in.currentTemp = 22.0f;
    in.nowMs += 60000UL;
    SmartWindow::evaluate(w, in);
    in.currentTemp = 20.7f;
    in.nowMs += 120000UL;
    WindowEvalResult rFast = SmartWindow::evaluate(w, in);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DetectedFast, (uint8_t)rFast.event);
    TEST_ASSERT_TRUE(w.pauseActive);
    TEST_ASSERT_TRUE(SmartWindow::isPauseEnforced(w, true, 0UL, in.nowMs));
}

// FR-40: DropInsight fires once per peak until a higher peak resets dropInsightLogged
void test_fr40_drop_insight_dedup_and_reset(void) {
    WindowDetectionState w;
    SmartWindow::resetState(w);
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 0UL, true, false, false};
    SmartWindow::evaluate(w, in);

    in.currentTemp = 21.6f;
    in.nowMs += 60000UL;
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)SmartWindow::evaluate(w, in).event);

    in.currentTemp = 21.5f;
    in.nowMs += 60000UL;
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::None, (uint8_t)SmartWindow::evaluate(w, in).event);

    // Higher peak resets dropInsightLogged
    in.currentTemp = 22.3f;
    in.nowMs += 60000UL;
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::None, (uint8_t)SmartWindow::evaluate(w, in).event);
    TEST_ASSERT_FALSE(w.dropInsightLogged);

    in.currentTemp = 21.9f;
    in.nowMs += 60000UL;
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DropInsight, (uint8_t)SmartWindow::evaluate(w, in).event);
}

// FR-40: floor alert-only delay gates isPauseEnforced and drives pauseRemainingSec phases
void test_fr40_floor_delay_and_remaining_sec(void) {
    WindowDetectionState w;
    SmartWindow::resetState(w);
    uint32_t delayMs = 300000UL; // 5 min alert-only delay
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, delayMs, true, true, false};
    SmartWindow::evaluate(w, in);
    in.currentTemp = 20.5f;
    in.nowMs = 160000UL;
    SmartWindow::evaluate(w, in);
    TEST_ASSERT_TRUE(w.pauseActive);

    // Inside delay window
    TEST_ASSERT_FALSE(SmartWindow::isPauseEnforced(w, true, delayMs, 160000UL + 60000UL));
    TEST_ASSERT_EQUAL_UINT32(240UL, SmartWindow::pauseRemainingSec(w, true, delayMs, 160000UL + 60000UL));

    // After delay window
    TEST_ASSERT_TRUE(SmartWindow::isPauseEnforced(w, true, delayMs, 160000UL + delayMs));
    TEST_ASSERT_EQUAL_UINT32(1800UL, SmartWindow::pauseRemainingSec(w, true, delayMs, 160000UL + delayMs));
    TEST_ASSERT_EQUAL_UINT32(0UL, SmartWindow::pauseRemainingSec(w, true, delayMs, 160000UL + delayMs + 1800000UL));
}

// FR-40: rebound clears pause at +0.30 C (floor) and +0.60 C (radiator)
void test_fr40_rebound_thresholds(void) {
    WindowDetectionState wFloor;
    SmartWindow::resetState(wFloor);
    WindowEvalInput inF = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 300000UL, true, true, false};
    SmartWindow::evaluate(wFloor, inF);
    inF.currentTemp = 20.5f;
    inF.nowMs = 160000UL;
    SmartWindow::evaluate(wFloor, inF);
    inF.currentTemp = 20.75f; // +0.25 < 0.30
    inF.nowMs = 220000UL;
    SmartWindow::evaluate(wFloor, inF);
    TEST_ASSERT_TRUE(wFloor.pauseActive);
    inF.currentTemp = 20.80f; // +0.30
    inF.nowMs = 280000UL;
    WindowEvalResult rF = SmartWindow::evaluate(wFloor, inF);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::ClearedRebound, (uint8_t)rF.event);
    TEST_ASSERT_FALSE(wFloor.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(120UL, rF.durationSec);

    WindowDetectionState wRad;
    SmartWindow::resetState(wRad);
    WindowEvalInput inR = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 0UL, true, false, false};
    SmartWindow::evaluate(wRad, inR);
    inR.currentTemp = 20.5f;
    inR.nowMs = 160000UL;
    SmartWindow::evaluate(wRad, inR);
    inR.currentTemp = 21.0f; // +0.50 < 0.60
    inR.nowMs = 220000UL;
    SmartWindow::evaluate(wRad, inR);
    TEST_ASSERT_TRUE(wRad.pauseActive);
    inR.currentTemp = 21.1f; // +0.60
    inR.nowMs = 340000UL;
    WindowEvalResult rR = SmartWindow::evaluate(wRad, inR);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::ClearedRebound, (uint8_t)rR.event);
    TEST_ASSERT_FALSE(wRad.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(180UL, rR.durationSec);
}

// FR-40: timeout clears pause after delayMs + 1800s (floor) and 1800s (radiator)
void test_fr40_timeout_expiry(void) {
    WindowDetectionState wFloor;
    SmartWindow::resetState(wFloor);
    uint32_t delayMs = 300000UL;
    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, delayMs, true, true, false};
    SmartWindow::evaluate(wFloor, in);
    in.currentTemp = 20.5f;
    in.nowMs = 160000UL;
    SmartWindow::evaluate(wFloor, in);

    in.nowMs = 160000UL + delayMs + 1799000UL;
    SmartWindow::evaluate(wFloor, in);
    TEST_ASSERT_TRUE(wFloor.pauseActive);

    in.nowMs = 160000UL + delayMs + 1800000UL;
    WindowEvalResult rF = SmartWindow::evaluate(wFloor, in);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::ClearedTimeout, (uint8_t)rF.event);
    TEST_ASSERT_FALSE(wFloor.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(2100UL, rF.durationSec);

    WindowDetectionState wRad;
    SmartWindow::resetState(wRad);
    in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 0UL, true, false, false};
    SmartWindow::evaluate(wRad, in);
    in.currentTemp = 20.5f;
    in.nowMs = 160000UL;
    SmartWindow::evaluate(wRad, in);
    in.nowMs = 160000UL + 1800000UL;
    WindowEvalResult rR = SmartWindow::evaluate(wRad, in);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::ClearedTimeout, (uint8_t)rR.event);
    TEST_ASSERT_FALSE(wRad.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(1800UL, rR.durationSec);
}

// FR-40: clearPause and enabled=false reset state cleanly and record duration
void test_fr40_clear_pause_and_disable(void) {
    WindowDetectionState w;
    SmartWindow::resetState(w);
    TEST_ASSERT_FALSE(SmartWindow::clearPause(w, 21.0f, 100000UL));

    WindowEvalInput in = {22.0f, 5.0f, 1.2f, 100000UL, 1750000000UL, 0UL, true, false, false};
    SmartWindow::evaluate(w, in);
    in.currentTemp = 20.0f;
    in.nowMs = 160000UL;
    SmartWindow::evaluate(w, in);
    TEST_ASSERT_TRUE(w.pauseActive);

    TEST_ASSERT_TRUE(SmartWindow::clearPause(w, 20.2f, 250000UL));
    TEST_ASSERT_FALSE(w.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(90UL, w.lastDetectionDurationSec);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 20.2f, w.baselineTemp);
    TEST_ASSERT_EQUAL_UINT32(0UL, w.bucketStartMs);

    // Trigger again and disable
    in.currentTemp = 22.0f;
    in.nowMs = 300000UL;
    SmartWindow::evaluate(w, in);
    in.currentTemp = 20.0f;
    in.nowMs = 360000UL;
    SmartWindow::evaluate(w, in);
    TEST_ASSERT_TRUE(w.pauseActive);

    in.enabled = false;
    in.nowMs = 400000UL;
    WindowEvalResult rDis = SmartWindow::evaluate(w, in);
    TEST_ASSERT_EQUAL_UINT8((uint8_t)WindowEvalEvent::DisabledCleared, (uint8_t)rDis.event);
    TEST_ASSERT_FALSE(w.pauseActive);
    TEST_ASSERT_EQUAL_UINT32(0UL, w.bucketStartMs);
    for (uint8_t k = 0; k < 15; k++) {
        TEST_ASSERT_EQUAL_INT16(WINDOW_BUCKET_EMPTY, w.bucketMaxC100[k]);
    }
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_fr40_2_absolute_humidity_magnus);
    RUN_TEST(test_fr40_2_suspension_delta_t_rule);
    RUN_TEST(test_fr40_fast_drop_5m);
    RUN_TEST(test_fr40_adaptive_drop_floor_only_when_cold);
    RUN_TEST(test_pb152_adaptive_suppressed_during_away_fast_still_pauses);
    RUN_TEST(test_fr40_drop_insight_dedup_and_reset);
    RUN_TEST(test_fr40_floor_delay_and_remaining_sec);
    RUN_TEST(test_fr40_rebound_thresholds);
    RUN_TEST(test_fr40_timeout_expiry);
    RUN_TEST(test_fr40_clear_pause_and_disable);
    return UNITY_END();
}
