#include <unity.h>
#include "ZoneController.h"

namespace {

class FakeLearnedStore final : public ILearnedDutyStore {
public:
    int16_t values[ZoneController::MAX_ZONES] = {0};
    int saveCount = 0;
    size_t lastSavedIndex = 0;
    int16_t lastSavedVal = 0;

    int16_t learned(size_t index) const override {
        return index < ZoneController::MAX_ZONES ? values[index] : 0;
    }

    void saveLearned(size_t index, int16_t perMille) override {
        if (index < ZoneController::MAX_ZONES) {
            values[index] = perMille;
        }
        saveCount++;
        lastSavedIndex = index;
        lastSavedVal = perMille;
    }
};

constexpr uint32_t TPI_CYCLE_MS = 3600000UL;   // FR-47: 60 min TPI cycle
constexpr uint32_t MIN_VALVE_MS = 600000UL;    // FR-47: 10 min min ON / OFF
constexpr uint32_t T0 = 1000000UL;             // non-zero start time so cycleStartMs != 0

FakeLearnedStore fakeStore;
ZoneController zc;

}  // namespace

void setUp(void) {
    fakeStore = FakeLearnedStore();
    zc = ZoneController();
    zc.begin(&fakeStore);
}

void tearDown(void) {}

// AR-12: 7 outdoor temperature bands of 5 C: < -10, [-10,-5), [-5,0), [0,5), [5,10), [10,15), >= 15
void test_outdoor_band_boundaries_ar12(void) {
    TEST_ASSERT_EQUAL_UINT8(0, ZoneController::getOutdoorBand(-10.1f));
    TEST_ASSERT_EQUAL_UINT8(1, ZoneController::getOutdoorBand(-10.0f));
    TEST_ASSERT_EQUAL_UINT8(1, ZoneController::getOutdoorBand(-5.1f));
    TEST_ASSERT_EQUAL_UINT8(2, ZoneController::getOutdoorBand(-5.0f));
    TEST_ASSERT_EQUAL_UINT8(2, ZoneController::getOutdoorBand(-0.1f));
    TEST_ASSERT_EQUAL_UINT8(3, ZoneController::getOutdoorBand(0.0f));
    TEST_ASSERT_EQUAL_UINT8(3, ZoneController::getOutdoorBand(4.9f));
    TEST_ASSERT_EQUAL_UINT8(4, ZoneController::getOutdoorBand(5.0f));
    TEST_ASSERT_EQUAL_UINT8(4, ZoneController::getOutdoorBand(9.9f));
    TEST_ASSERT_EQUAL_UINT8(5, ZoneController::getOutdoorBand(10.0f));
    TEST_ASSERT_EQUAL_UINT8(5, ZoneController::getOutdoorBand(14.9f));
    TEST_ASSERT_EQUAL_UINT8(6, ZoneController::getOutdoorBand(15.0f));
    TEST_ASSERT_EQUAL_UINT8(6, ZoneController::getOutdoorBand(25.0f));
}

// FR-47: when (target - room) >= 0.4 C, duty = 100% (continuous heating, full 60 min cycle)
void test_fr47_deficit_rule_full_duty(void) {
    bool demand = zc.evaluateTpi(0, 21.59f, 22.0f, T0, 15.0f, true, 0.3f);
    TEST_ASSERT_TRUE(demand);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, zc.getDuty(0));
    TEST_ASSERT_EQUAL_UINT32(TPI_CYCLE_MS, zc.getOnMs(0));
}

// FR-47: duty = err / 1.5 + outdoorComp + baseDuty; outdoorComp = min(0.30, (15 - outdoor) * 0.015)
void test_fr47_proportional_plus_outdoor_comp(void) {
    // err = 0.3 C -> 0.3 / 1.5 = 0.20; outdoor = 5 C -> (15 - 5)*0.015 = 0.15; total = 0.35 (21 min)
    bool demand = zc.evaluateTpi(0, 21.7f, 22.0f, T0, 5.0f, true, 0.3f);
    TEST_ASSERT_TRUE(demand);
    TEST_ASSERT_FLOAT_WITHIN(0.005f, 0.35f, zc.getDuty(0));
    TEST_ASSERT_UINT32_WITHIN(5UL, (uint32_t)(0.35f * TPI_CYCLE_MS), zc.getOnMs(0));

    // Still ON before onMs, OFF once elapsed >= onMs within the 60 min cycle
    uint32_t onMs = zc.getOnMs(0);
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.7f, 22.0f, T0 + onMs - 1, 5.0f, true, 0.3f));
    TEST_ASSERT_FALSE(zc.evaluateTpi(0, 21.7f, 22.0f, T0 + onMs, 5.0f, true, 0.3f));
}

// FR-47: outdoor compensation clamped at 0.30 for very cold temperatures (< -5 C)
void test_fr47_outdoor_comp_clamped_and_missing_weather(void) {
    // outdoor = -15 C -> (15 - (-15))*0.015 = 0.45 -> clamped to 0.30; err = 0.0 -> duty = 0.30
    bool d1 = zc.evaluateTpi(0, 22.0f, 22.0f, T0, -15.0f, true, 0.3f);
    TEST_ASSERT_TRUE(d1);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.30f, zc.getDuty(0));

    // When weatherValid = false, outdoorComp = 0 -> err = 0.0 -> duty = 0.0
    bool d2 = zc.evaluateTpi(1, 22.0f, 22.0f, T0, -15.0f, false, 0.3f);
    TEST_ASSERT_FALSE(d2);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, zc.getDuty(1));
}

// FR-47: minimum valve ON time and OFF time 10 min each
void test_fr47_min_valve_on_and_off_clamps(void) {
    // duty = 0.15 / 1.5 = 0.10 (6 min < 10 min) -> clamped to onMs = 0
    bool dSmall = zc.evaluateTpi(0, 21.85f, 22.0f, T0, 15.0f, true, 0.3f);
    TEST_ASSERT_FALSE(dSmall);
    TEST_ASSERT_EQUAL_UINT32(0, zc.getOnMs(0));

    // Cycle 1 at 22.25 C (outdoor -15 C), then drop -0.64 C in 1 h to 21.61 C ->
    // err = 0.39 (0.26 P) + outdoor -15 C (0.30 Meteo) + D clamped (+0.30) = 0.86 (51.6 min, OFF < 10 min) -> 100% (60 min)
    zc.evaluateTpi(1, 22.25f, 22.0f, T0, -15.0f, true, 0.3f);
    bool dHigh = zc.evaluateTpi(1, 21.61f, 22.0f, T0 + TPI_CYCLE_MS, -15.0f, true, 0.3f);
    TEST_ASSERT_TRUE(dHigh);
    TEST_ASSERT_EQUAL_UINT32(TPI_CYCLE_MS, zc.getOnMs(1));
}

// FR-47: overshoot cut stops active heating when room >= target + hysteresis
void test_fr47_overshoot_cut_stops_valve(void) {
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.7f, 22.0f, T0, 5.0f, true, 0.3f));
    TEST_ASSERT_GREATER_OR_EQUAL_UINT32(MIN_VALVE_MS, zc.getOnMs(0));

    // Room reaches target + hysteresis (22.3 C) 5 minutes into cycle -> cut immediately
    bool afterCut = zc.evaluateTpi(0, 22.3f, 22.0f, T0 + 300000UL, 5.0f, true, 0.3f);
    TEST_ASSERT_FALSE(afterCut);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, zc.getDuty(0));
}

// FR-47: new cycle starts when target changes by > 0.4 C; small <= 0.4 C change keeps running cycle
void test_fr47_target_shift_restarts_cycle(void) {
    // Keep room = 22.2 C so err stays < 0.4 C (avoids deficit rule masking target-shift check)
    zc.evaluateTpi(0, 22.2f, 22.0f, T0, 5.0f, true, 0.3f);
    uint32_t t1 = T0 + 60000UL;
    // Target moves by 0.3 C (<= 0.4 C): keeps same cycleStartMs (elapsed = 60000 ms)
    zc.evaluateTpi(0, 22.2f, 22.3f, t1, 5.0f, true, 0.3f);
    TEST_ASSERT_EQUAL_UINT32(60000UL, zc.getCycleElapsedMs(0, t1));

    // Target moves by 0.5 C from cycle's target 22.0 (> 0.4 C): restarts cycle (elapsed = 0)
    uint32_t t2 = T0 + 120000UL;
    zc.evaluateTpi(0, 22.2f, 22.5f, t2, 5.0f, true, 0.3f);
    TEST_ASSERT_EQUAL_UINT32(0UL, zc.getCycleElapsedMs(0, t2));
}

// FR-47: D term brakes rising temperature near target, boosts falling temperature, and resets on stopCycle()
void test_fr47_d_term_slope_and_stop_reset(void) {
    // Cycle 0 at 21.7 C (target 22.0, outdoor 15.0 -> Meteo 0): P = 0.20, I = 0, D = 0 -> 20%
    zc.evaluateTpi(0, 21.7f, 22.0f, T0, 15.0f, true, 0.3f);
    TEST_ASSERT_FLOAT_WITHIN(0.005f, 0.20f, zc.getDuty(0));

    // Cycle 1: room rose +0.20 C in 1 h (21.7 -> 21.9, err = 0.10 < 0.15 -> negative D active):
    // P = 6.7%, I = +1.5%, D = -10% -> 0% < MIN_ON
    zc.evaluateTpi(0, 21.9f, 22.0f, T0 + TPI_CYCLE_MS, 15.0f, true, 0.3f);
    TEST_ASSERT_EQUAL_UINT32(0, zc.getOnMs(0));

    // Cycle 2: room dropped -0.20 C in 1 h (21.9 -> 21.7, err = 0.30):
    // P = 20%, I = 1.5% + 4.5% = 6%, D = +10% -> 36%
    zc.evaluateTpi(0, 21.7f, 22.0f, T0 + 2 * TPI_CYCLE_MS, 15.0f, true, 0.3f);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.36f, zc.getDuty(0));

    // stopCycle (e.g. open window pause) resets previous temperature memory so next cycle has D = 0
    // while retaining bounded I = 6% -> P(20%) + I(6%) = 26%
    zc.stopCycle(0, T0 + 2 * TPI_CYCLE_MS + 1000UL);
    zc.evaluateTpi(0, 21.7f, 22.0f, T0 + 2 * TPI_CYCLE_MS + 2000UL, 15.0f, true, 0.3f);
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.26f, zc.getDuty(0));
}

// FR-47: deficit rule enters at err >= 0.40 C and holds 100% duty until err <= 0.15 C (post-window recovery)
void test_fr47_deficit_hysteresis_recharges_after_window(void) {
    // Open window cooled room to 19.5 C (target 22.0 C, outdoor 6.0 C -> Meteo 13.5%)
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 19.5f, 22.0f, T0, 6.0f, true, 0.3f));
    TEST_ASSERT_TRUE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, zc.getDuty(0));

    // Room warms to 21.65 C (err = 0.35 C, previously exited too early): still 100% due to hysteresis
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.65f, 22.0f, T0 + 600000UL, 6.0f, true, 0.3f));
    TEST_ASSERT_TRUE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, zc.getDuty(0));

    // Room reaches 21.85 C (err = 0.15 C <= DEFICIT_EXIT_C): exits deficit into pulsed TPI (P 10% + Meteo 13.5% = 23.5% > MIN_ON)
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.85f, 22.0f, T0 + 1200000UL, 6.0f, true, 0.3f));
    TEST_ASSERT_FALSE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.235f, zc.getDuty(0));
    TEST_ASSERT_GREATER_OR_EQUAL_UINT32(MIN_VALVE_MS, zc.getOnMs(0));
}

// FR-47: negative D braking is gated OFF while err >= 0.15 C so slow warming never shuts the valve OFF
void test_fr47_negative_d_gated_during_recovery(void) {
    // Cycle 0 at 21.62 C (err = 0.38 C, outdoor 9.0 C -> Meteo 9%)
    zc.evaluateTpi(0, 21.62f, 22.0f, T0, 9.0f, true, 0.3f);

    // 1h later: room warmed +0.22 C/h to 21.84 C (err = 0.16 C >= 0.15 C).
    // Without gating, D = -11% would crush P(10.7%) + Meteo(9%) - 11% = 8.7% -> cut to 0%!
    // With gating: D = 0%, I = +2.4%, P = 10.7%, Meteo = 9% -> 22.1% (> 16.7% MIN_ON_MS -> valve stays ON)
    bool demand = zc.evaluateTpi(0, 21.84f, 22.0f, T0 + TPI_CYCLE_MS, 9.0f, true, 0.3f);
    TEST_ASSERT_TRUE(demand);
    TEST_ASSERT_GREATER_OR_EQUAL_UINT32(MIN_VALVE_MS, zc.getOnMs(0));
    TEST_ASSERT_FLOAT_WITHIN(0.015f, 0.221f, zc.getDuty(0));
}

// FR-47: bounded anti-windup I-term eliminates steady-state droop when T_eff > 3.9 C and fades to 0 above target
void test_fr47_bounded_i_eliminates_droop_and_fades_above_target(void) {
    // Mild outdoor 9.0 C -> Meteo = 9% (< 16.7% MIN_ON_MS). Steady err = 0.20 C (21.80 vs 22.00)
    zc.evaluateTpi(0, 21.80f, 22.0f, T0, 9.0f, true, 0.3f);
    for (uint32_t k = 1; k <= 12; k++) {
        zc.evaluateTpi(0, 21.80f, 22.0f, T0 + k * TPI_CYCLE_MS, 9.0f, true, 0.3f);
    }
    // Bounded at MAX_I_TERM = 0.25
    TEST_ASSERT_FLOAT_WITHIN(0.001f, ZoneController::MAX_I_TERM, zc.getITerm(0));
    // P(13.3%) + I(25%) + Meteo(9%) = 47.3% -> solidly heats instead of dropping to 0%
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.473f, zc.getDuty(0));

    // Once room crosses target + 0.15 C (22.15 C), fade = 0 -> BOTH Meteo and I fade to 0%, zero heating!
    bool above = zc.evaluateTpi(0, 22.15f, 22.0f, T0 + 13 * TPI_CYCLE_MS, 9.0f, true, 0.3f);
    TEST_ASSERT_FALSE(above);
    TEST_ASSERT_EQUAL_UINT32(0, zc.getOnMs(0));
    // And I-term winds down when above target
    TEST_ASSERT_LESS_THAN_FLOAT(ZoneController::MAX_I_TERM, zc.getITerm(0));
}

// FR-47: outdoor compensation fades linearly to 0 as room rises from target to target + 0.15 C
void test_fr47_meteo_attenuates_above_target(void) {
    // At target (23.0 vs 23.0, outdoor -5.0 -> rawMeteo 0.30): full 30% maintenance
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 23.0f, 23.0f, T0, -5.0f, true, 0.3f));
    TEST_ASSERT_FLOAT_WITHIN(0.005f, 0.30f, zc.getDuty(0));

    // At 23.15 C (err = -0.15 C): Meteo fades to 0% -> P = -10% + 0% -> 0% (no heating above target!)
    TEST_ASSERT_FALSE(zc.evaluateTpi(1, 23.15f, 23.0f, T0, -5.0f, true, 0.3f));
    TEST_ASSERT_EQUAL_UINT32(0, zc.getOnMs(1));
}

// FR-47: completed TPI cycles push an 18-byte AlgoCycleRecord with P, I, D, and Meteo breakdown
void test_algo_cycle_log_record_fields(void) {
    TEST_ASSERT_EQUAL_UINT32(18, sizeof(AlgoCycleRecord));

    // Start cycle in band 3 (outdoor 2.0 C -> weatherComp = (15 - 2) * 0.015 = 0.195 -> 20%)
    zc.evaluateTpi(0, 21.7f, 22.0f, T0, 2.0f, true, 0.3f);

    AlgoCycleRecord rec;
    TEST_ASSERT_FALSE(zc.popCycleLog(rec));  // nothing queued until a cycle completes

    // Cycle 1: +0.10 C rise (21.7 -> 21.8, err = 0.20 C >= 0.15 C -> negative D gated to 0, I = +3.0% = 30 pm):
    // P = +13%, I = +3%, D = 0%, Meteo = +20% -> total = 36%
    zc.evaluateTpi(0, 21.8f, 22.0f, T0 + TPI_CYCLE_MS, 2.0f, true, 0.3f);
    TEST_ASSERT_TRUE(zc.popCycleLog(rec));
    TEST_ASSERT_EQUAL_UINT8(0, rec.zoneIndex);
    TEST_ASSERT_EQUAL_UINT8(3, rec.band);
    TEST_ASSERT_EQUAL_INT16(20, rec.outdoorC10);
    TEST_ASSERT_INT16_WITHIN(1, 20, rec.errorC100);
    TEST_ASSERT_EQUAL_INT8(13, rec.pTermPct);
    TEST_ASSERT_EQUAL_UINT8(20, rec.weatherCompPct);
    TEST_ASSERT_EQUAL_INT16(0, rec.dTermPm);
    TEST_ASSERT_UINT16_WITHIN(2, 30, rec.iTermPm);
    TEST_ASSERT_TRUE((rec.flags & ALGO_FLAG_WEATHER_VALID) != 0);
    TEST_ASSERT_FALSE(zc.popCycleLog(rec));  // queue drained

    // Cycle 2: +0.10 C rise (21.8 -> 21.9, err = 0.10 C < 0.15 C -> negative D active = -50 pm):
    zc.evaluateTpi(0, 21.9f, 22.0f, T0 + 2 * TPI_CYCLE_MS, 2.0f, true, 0.3f);
    TEST_ASSERT_TRUE(zc.popCycleLog(rec));
    TEST_ASSERT_EQUAL_INT16(-50, rec.dTermPm);
}

// PB-146: DTC-202 20% fail-safe caps demand at 12 min ON / 48 min OFF even in deep deficit
void test_pb146_max_duty_cap_in_deficit_pulses_correctly(void) {
    // err = 0.8 C (deep deficit >= 0.40 C), capped at 0.20 (12 min = 720 000 ms)
    constexpr uint32_t CAP_20_ON_MS = 720000UL;
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.2f, 22.0f, T0, 5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_FALSE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.20f, zc.getDuty(0));
    TEST_ASSERT_EQUAL_UINT32(CAP_20_ON_MS, zc.getOnMs(0));

    // At 11m59s elapsed -> still ON and cycleElapsedMs advances (never reset to 0)
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.2f, 22.0f, T0 + CAP_20_ON_MS - 1000UL, 5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_EQUAL_UINT32(CAP_20_ON_MS - 1000UL, zc.getCycleElapsedMs(0, T0 + CAP_20_ON_MS - 1000UL));

    // At 12m00s elapsed -> OFF for remaining 48 min of the 60 min cycle
    TEST_ASSERT_FALSE(zc.evaluateTpi(0, 21.2f, 22.0f, T0 + CAP_20_ON_MS, 5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_FALSE(zc.evaluateTpi(0, 21.2f, 22.0f, T0 + TPI_CYCLE_MS - 1000UL, 5.0f, true, 0.3f, 0.20f));

    // At t = 60 min -> fresh 12 min pulse starts
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.2f, 22.0f, T0 + TPI_CYCLE_MS, 5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_EQUAL_UINT32(0UL, zc.getCycleElapsedMs(0, T0 + TPI_CYCLE_MS));
    TEST_ASSERT_EQUAL_UINT32(CAP_20_ON_MS, zc.getOnMs(0));
}

// PB-146: mid-cycle cap drop (deficit 100% or high TPI 80% -> 20% after 15 min) cuts demand immediately
void test_pb146_mid_cycle_cap_drop_cuts_demand(void) {
    // Zone 0 enters normal deficit (100%) at T0
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.0f, 22.0f, T0, 5.0f, true, 0.3f));
    TEST_ASSERT_TRUE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, zc.getDuty(0));

    // After 15 min, DTC-202 fail-safe drops cap to 0.20 -> restarts capped cycle? No: cuts demand immediately
    // NOTE: when transitioning out of deficit at 15 min elapsed (z.inDeficit == true), plan specifies starting a
    // clean cycle OR cutting demand immediately. We check immediate demand=false, duty=0.20, onMs=720000ms.
    TEST_ASSERT_FALSE(zc.evaluateTpi(0, 21.0f, 22.0f, T0 + 900000UL, 5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.20f, zc.getDuty(0));
    TEST_ASSERT_EQUAL_UINT32(720000UL, zc.getOnMs(0));

    // Zone 1 starts normal TPI cycle at ~50% duty (err=0.35->0.233, outdoor=-5->0.30 -> 0.533)
    TEST_ASSERT_TRUE(zc.evaluateTpi(1, 21.65f, 22.0f, T0, -5.0f, true, 0.3f));
    TEST_ASSERT_GREATER_THAN_FLOAT(0.45f, zc.getDuty(1));
    // After 15 min (900 000 ms), cap drops to 0.20 -> demand immediately false
    TEST_ASSERT_FALSE(zc.evaluateTpi(1, 21.65f, 22.0f, T0 + 900000UL, -5.0f, true, 0.3f, 0.20f));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.20f, zc.getDuty(1));
    TEST_ASSERT_EQUAL_UINT32(720000UL, zc.getOnMs(1));
}

// PB-146: SolarThrottle cap (0.50) limits demand to 30 min ON / 30 min OFF
void test_pb146_solar_throttle_cap_limits_demand(void) {
    constexpr uint32_t CAP_50_ON_MS = 1800000UL;
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.0f, 22.0f, T0, 5.0f, true, 0.3f, 0.50f));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.50f, zc.getDuty(0));
    TEST_ASSERT_EQUAL_UINT32(CAP_50_ON_MS, zc.getOnMs(0));
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.0f, 22.0f, T0 + CAP_50_ON_MS - 1000UL, 5.0f, true, 0.3f, 0.50f));
    TEST_ASSERT_FALSE(zc.evaluateTpi(0, 21.0f, 22.0f, T0 + CAP_50_ON_MS, 5.0f, true, 0.3f, 0.50f));
}

// PB-146: default maxDutyCap = 1.0 preserves continuous deficit behavior
void test_pb146_default_cap_preserves_continuous_deficit(void) {
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.0f, 22.0f, T0, 5.0f, true, 0.3f));
    TEST_ASSERT_TRUE(zc.isInDeficit(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, zc.getDuty(0));
    TEST_ASSERT_EQUAL_UINT32(TPI_CYCLE_MS, zc.getOnMs(0));
    TEST_ASSERT_TRUE(zc.evaluateTpi(0, 21.0f, 22.0f, T0 + 2 * TPI_CYCLE_MS, 5.0f, true, 0.3f));
    TEST_ASSERT_TRUE(zc.isInDeficit(0));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_outdoor_band_boundaries_ar12);
    RUN_TEST(test_fr47_deficit_rule_full_duty);
    RUN_TEST(test_fr47_proportional_plus_outdoor_comp);
    RUN_TEST(test_fr47_outdoor_comp_clamped_and_missing_weather);
    RUN_TEST(test_fr47_min_valve_on_and_off_clamps);
    RUN_TEST(test_fr47_overshoot_cut_stops_valve);
    RUN_TEST(test_fr47_target_shift_restarts_cycle);
    RUN_TEST(test_fr47_d_term_slope_and_stop_reset);
    RUN_TEST(test_fr47_deficit_hysteresis_recharges_after_window);
    RUN_TEST(test_fr47_negative_d_gated_during_recovery);
    RUN_TEST(test_fr47_bounded_i_eliminates_droop_and_fades_above_target);
    RUN_TEST(test_fr47_meteo_attenuates_above_target);
    RUN_TEST(test_algo_cycle_log_record_fields);
    RUN_TEST(test_pb146_max_duty_cap_in_deficit_pulses_correctly);
    RUN_TEST(test_pb146_mid_cycle_cap_drop_cuts_demand);
    RUN_TEST(test_pb146_solar_throttle_cap_limits_demand);
    RUN_TEST(test_pb146_default_cap_preserves_continuous_deficit);
    return UNITY_END();
}
