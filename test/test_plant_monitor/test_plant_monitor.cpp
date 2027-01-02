#include <unity.h>
#include "PlantMonitor.h"

namespace {

PlantMonitor pm;
constexpr uint32_t T0 = 100000UL;
constexpr uint32_t OVERHEAT_MS = 60UL * 60UL * 1000UL;   // FR-56: 60 min default
constexpr uint32_t FLOOR_MS = 21600000UL;                // FR-57 (PB-159): 6 h for underfloor
constexpr uint32_t RAD_MS = 2700000UL;                   // FR-57: 45 min for radiators

}  // namespace

void setUp(void) {
    pm = PlantMonitor();
    pm.begin(T0);
}

void tearDown(void) {}

// FR-56: valve closed, temp > target + margin (2 C) and rising >= 0.6 C for overheatTime (60 min) with boiler ON -> DTC-203; clears at <= target
void test_fr56_overheat_raise_and_clear(void) {
    auto ev0 = pm.evaluateZone(0, T0, true, true, 24.5f, 22.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_FALSE(ev0.raiseOverheat);
    TEST_ASSERT_FALSE(pm.isZoneOverheating(0));

    // 30 min in (< 60 min): not yet
    auto ev1 = pm.evaluateZone(0, T0 + 1800000UL, true, true, 25.1f, 22.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_FALSE(ev1.raiseOverheat);

    // 60 min in and still rising (+0.6 C >= 0.6 C) -> raises overheat
    auto ev2 = pm.evaluateZone(0, T0 + OVERHEAT_MS, true, true, 25.1f, 22.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_TRUE(ev2.raiseOverheat);
    TEST_ASSERT_TRUE(pm.isZoneOverheating(0));

    // Recovers down to target -> clears overheat
    auto ev3 = pm.evaluateZone(0, T0 + OVERHEAT_MS + 60000UL, true, true, 22.0f, 22.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_TRUE(ev3.clearOverheat);
    TEST_ASSERT_FALSE(pm.isZoneOverheating(0));
}

// FR-57 (PB-159): floor enforces >= 6 h (21600000 ms) vs radiators >= 45 min (2700000 ms), clears when rise >= noEffectRise (0.2 C)
void test_fr57_no_effect_floor_vs_radiators(void) {
    // Verify thresholds: even if noEffectTime configured to 1h (3600000 ms), floor keeps 6h and radiators keep 45m
    TEST_ASSERT_EQUAL_UINT32(FLOOR_MS, PlantMonitor::effectiveNoEffectTimeMs(true, 3600000UL));
    TEST_ASSERT_EQUAL_UINT32(RAD_MS, PlantMonitor::effectiveNoEffectTimeMs(false, 1800000UL));

    // Floor zone 0 with 80% duty (>= 50%), stagnant (+0.1 C < 0.2 C): must NOT raise at 5h, MUST raise at 6h
    pm.evaluateZone(0, T0, true, true, 20.0f, 22.0f, true, 0.8f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    auto at5h = pm.evaluateZone(0, T0 + 5UL * 3600000UL, true, true, 20.1f, 22.0f, true, 0.8f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_FALSE(at5h.raiseNoEffect);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));

    auto at6h = pm.evaluateZone(0, T0 + FLOOR_MS, true, true, 20.1f, 22.0f, true, 0.8f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_TRUE(at6h.raiseNoEffect);
    TEST_ASSERT_TRUE(pm.isZoneNoEffect(0));

    // Radiator zone 1 raises after 45 min
    pm.evaluateZone(1, T0, true, true, 20.0f, 22.0f, true, 0.8f, false, 2.0f, OVERHEAT_MS, 0.5f, 1800000UL, 0.2f);
    auto radAt45m = pm.evaluateZone(1, T0 + RAD_MS, true, true, 20.0f, 22.0f, true, 0.8f, false, 2.0f, OVERHEAT_MS, 0.5f, 1800000UL, 0.2f);
    TEST_ASSERT_TRUE(radAt45m.raiseNoEffect);
    TEST_ASSERT_TRUE(pm.isZoneNoEffect(1));
}

// FR-56: passive overheat when boiler is OFF must NOT raise DTC-203
void test_fr56_overheat_ignored_when_boiler_off(void) {
    pm.evaluateZone(0, T0, true, true, 24.5f, 20.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f, false);
    auto ev1 = pm.evaluateZone(0, T0 + OVERHEAT_MS, true, true, 25.0f, 20.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f, false);
    TEST_ASSERT_FALSE(ev1.raiseOverheat);
    TEST_ASSERT_FALSE(pm.isZoneOverheating(0));
}

// FR-56: passive transit-pipe drift (+0.4 C < 0.6 C) over 60 min must NOT raise DTC-203
void test_fr56_overheat_ignores_01c_noise(void) {
    pm.evaluateZone(0, T0, true, true, 24.5f, 20.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f, true);
    auto ev1 = pm.evaluateZone(0, T0 + OVERHEAT_MS, true, true, 24.9f, 20.0f, false, 0.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f, true);
    TEST_ASSERT_FALSE(ev1.raiseOverheat);
    TEST_ASSERT_FALSE(pm.isZoneOverheating(0));
}

// FR-57 (PB-125): cross-zone misdirection requires boiler ON + target + 1.5 C + >= 0.6 C rise over 45 min, and clears with hysteresis
void test_fr57_cross_misdirection_requires_rise_and_hysteresis(void) {
    // 1. Static warm closed zone (23.6 C vs 20.0 C, zero rise over 45 min) -> must NOT trigger
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(1, T0, true, true, true, true, false, 23.6f, 20.0f));
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(1, T0 + 2700000UL, true, true, true, true, false, 23.6f, 20.0f));

    // 2. Passive transit-pipe drift (+0.4 C over 45 min while boiler ON) -> must NOT trigger
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(3, T0, true, true, true, true, false, 21.6f, 20.0f));
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(3, T0 + 2700000UL, true, true, true, true, false, 22.0f, 20.0f));

    // 3. Boiler OFF while rising +0.7 C over 45 min -> must NOT trigger
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(2, T0, false, true, true, true, false, 21.6f, 20.0f));
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(2, T0 + 2700000UL, false, true, true, true, false, 22.3f, 20.0f));

    // 4. Boiler ON + stagnant demand + >= target+1.5 C + rising >= +0.6 C over 45 min -> triggers; no flap at 21.0 C; clears at <= 20.0 C
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(2, T0 + 3000000UL, true, true, true, true, false, 21.6f, 20.0f));
    TEST_ASSERT_TRUE(pm.evaluateMisdirectionZone(2, T0 + 3000000UL + 2700000UL, true, true, true, true, false, 22.2f, 20.0f));
    // Oscillates near threshold (21.0 C > target 20.0 C) -> stays active (no flap)
    TEST_ASSERT_TRUE(pm.evaluateMisdirectionZone(2, T0 + 3000000UL + 2760000UL, true, true, true, true, false, 21.0f, 20.0f));
    // Drops to <= target (20.0 C) -> clears cleanly
    TEST_ASSERT_FALSE(pm.evaluateMisdirectionZone(2, T0 + 3000000UL + 2820000UL, true, true, true, true, false, 20.0f, 20.0f));
}

// FR-57: sliding window - initial rise (+0.4 C in 3.5h) followed by stagnation (+0.1 C in next 3.5h) MUST raise DTC-202,
// and a subsequent rise >= 0.2 C while still demanding MUST clear DTC-202.
void test_fr57_no_effect_sliding_window_after_initial_rise(void) {
    // Start at 21.6 C with 100% duty (floor)
    pm.evaluateZone(0, T0, true, true, 21.6f, 23.0f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    // After 3.5h, rose to 22.0 C (+0.4 C >= 0.2 C) -> healthy, window advances to (T0 + FLOOR_MS, 22.0 C)
    auto ev1 = pm.evaluateZone(0, T0 + FLOOR_MS, true, true, 22.0f, 23.0f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_FALSE(ev1.raiseNoEffect);
    TEST_ASSERT_FALSE(ev1.zoneStagnant);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));

    // 3h later (still < 6h in new window), temp is 22.1 C -> not raised yet
    auto ev2 = pm.evaluateZone(0, T0 + FLOOR_MS + 3UL * 3600000UL, true, true, 22.1f, 23.0f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_FALSE(ev2.raiseNoEffect);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));

    // 6h into new window, temp is still 22.1 C (+0.1 C < 0.2 C) -> MUST raise DTC-202
    auto ev3 = pm.evaluateZone(0, T0 + 2UL * FLOOR_MS, true, true, 22.1f, 23.0f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_TRUE(ev3.raiseNoEffect);
    TEST_ASSERT_TRUE(ev3.zoneStagnant);
    TEST_ASSERT_TRUE(pm.isZoneNoEffect(0));

    // Later temp finally rises to 22.4 C (+0.3 C >= 0.2 C from 22.1 C) while still at 100% duty -> MUST clear DTC-202
    auto ev4 = pm.evaluateZone(0, T0 + 2UL * FLOOR_MS + 1800000UL, true, true, 22.4f, 23.0f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 3UL * 3600000UL, 0.2f);
    TEST_ASSERT_TRUE(ev4.clearNoEffect);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));
}

// PB-159: open-window airing resets highDutySinceMs so recovery after airing never raises DTC-202
void test_fr57_airing_window_resets_no_effect_timer(void) {
    pm.evaluateZone(0, T0, true, true, 22.1f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    // Airing 2h later drops temp to 19.3 C with windowActive=true -> resets timer
    auto airing = pm.evaluateZone(0, T0 + 2UL * 3600000UL, true, true, 19.3f, 22.5f, false, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, true);
    TEST_ASSERT_FALSE(airing.raiseNoEffect);
    TEST_ASSERT_FALSE(airing.demandActive);
    // 4h later (6h since original T0, only 4h since airing ended) at 22.0 C -> MUST NOT raise
    auto afterAiring = pm.evaluateZone(0, T0 + FLOOR_MS, true, true, 22.0f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    TEST_ASSERT_FALSE(afterAiring.raiseNoEffect);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));
}

// PB-159: trough recovery (22.1 -> 19.3 -> 22.0) does NOT raise DTC-202, while monotonic cooling (22.0 -> 21.2) DOES
void test_fr57_trough_recovery_vs_stuck_valve(void) {
    // Zone 0: dips to 19.3 C then recovers to 22.0 C (+2.7 C from trough) -> healthy, no DTC-202
    pm.evaluateZone(0, T0, true, true, 22.1f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    pm.evaluateZone(0, T0 + 2UL * 3600000UL, true, true, 19.3f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    auto recovered = pm.evaluateZone(0, T0 + FLOOR_MS, true, true, 22.0f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    TEST_ASSERT_FALSE(recovered.raiseNoEffect);
    TEST_ASSERT_FALSE(pm.isZoneNoEffect(0));

    // Zone 1: monotonic cooling 22.0 -> 21.2 C (0.0 C rise from trough) over 6h -> stuck valve, MUST raise DTC-202
    pm.evaluateZone(1, T0, true, true, 22.0f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    pm.evaluateZone(1, T0 + 3UL * 3600000UL, true, true, 21.6f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    auto stuck = pm.evaluateZone(1, T0 + FLOOR_MS, true, true, 21.2f, 22.5f, true, 1.0f, true, 2.0f, OVERHEAT_MS, 0.5f, 6UL * 3600000UL, 0.2f, true, false);
    TEST_ASSERT_TRUE(stuck.raiseNoEffect);
    TEST_ASSERT_TRUE(pm.isZoneNoEffect(1));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_fr56_overheat_raise_and_clear);
    RUN_TEST(test_fr57_no_effect_floor_vs_radiators);
    RUN_TEST(test_fr56_overheat_ignored_when_boiler_off);
    RUN_TEST(test_fr56_overheat_ignores_01c_noise);
    RUN_TEST(test_fr57_cross_misdirection_requires_rise_and_hysteresis);
    RUN_TEST(test_fr57_no_effect_sliding_window_after_initial_rise);
    RUN_TEST(test_fr57_airing_window_resets_no_effect_timer);
    RUN_TEST(test_fr57_trough_recovery_vs_stuck_valve);
    return UNITY_END();
}
