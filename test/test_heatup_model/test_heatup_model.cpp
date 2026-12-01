#include <unity.h>
#include "HeatUpModel.h"

namespace {

HeatUpModel model;
constexpr uint32_t T0 = 100000UL;
constexpr uint32_t ONE_HOUR_MS = 3600000UL;

}  // namespace

void setUp(void) {
    model = HeatUpModel();
    model.begin(T0);
}

void tearDown(void) {}

// FR-48 & FR-67 fallback: 120 + 9 * (5 - Tout), clamped [45..240] min; 90 min on weather lost
void test_fr48_preheat_lead_formula_and_fallback(void) {
    TEST_ASSERT_EQUAL_UINT32(120, HeatUpModel::computePreHeatLeadMinutes(5.0f, true));
    TEST_ASSERT_EQUAL_UINT32(210, HeatUpModel::computePreHeatLeadMinutes(-5.0f, true));
    TEST_ASSERT_EQUAL_UINT32(240, HeatUpModel::computePreHeatLeadMinutes(-15.0f, true));
    TEST_ASSERT_EQUAL_UINT32(45, HeatUpModel::computePreHeatLeadMinutes(20.0f, true));
    TEST_ASSERT_EQUAL_UINT32(90, HeatUpModel::computePreHeatLeadMinutes(-5.0f, false));
}

// FR-67: default rate 0.5 C/h; learns only after >= 60 min with rise > 0.2 C, clamped [0.1..2.0], EMA 80/20
void test_fr67_learned_rate_and_ema_update(void) {
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.5f, model.getZoneRateDegPerHour(0));
    TEST_ASSERT_FALSE(model.isZoneLearned(0));

    // Short run (30 min < 60 min) must not learn
    model.evaluateZone(0, true, true, true, 20.0f, T0);
    model.evaluateZone(0, true, true, false, 20.8f, T0 + 1800000UL);
    TEST_ASSERT_FALSE(model.isZoneLearned(0));
    TEST_ASSERT_EQUAL_UINT16(0, model.getZoneSamples(0));

    // First valid 2h run: +1.0 C in 2h -> 0.5 C/h... use +1.6 C in 2h -> 0.8 C/h
    uint32_t t1 = T0 + 2000000UL;
    model.evaluateZone(0, true, true, true, 20.0f, t1);
    model.evaluateZone(0, true, true, false, 21.6f, t1 + 2 * ONE_HOUR_MS);
    TEST_ASSERT_TRUE(model.isZoneLearned(0));
    TEST_ASSERT_EQUAL_UINT16(1, model.getZoneSamples(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.8f, model.getZoneRateDegPerHour(0));

    // Second valid 1h run: +3.0 C in 1h -> clamped to 2.0 C/h -> EMA = 0.8*0.8 + 0.2*2.0 = 1.04 C/h
    uint32_t t2 = t1 + 3 * ONE_HOUR_MS;
    model.evaluateZone(0, true, true, true, 19.0f, t2);
    model.evaluateZone(0, true, true, false, 22.0f, t2 + ONE_HOUR_MS);
    TEST_ASSERT_EQUAL_UINT16(2, model.getZoneSamples(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.04f, model.getZoneRateDegPerHour(0));
}

class FakeHeatUpStore final : public IHeatUpStore {
public:
    bool stored[32] = {false};
    int16_t rateC100[32] = {0};
    uint16_t samples[32] = {0};
    bool learned[32] = {false};
    int saveCount = 0;

    bool loadHeatUp(size_t index, int16_t& r, uint16_t& s, bool& l) const override {
        if (index >= 32 || !stored[index]) return false;
        r = rateC100[index];
        s = samples[index];
        l = learned[index];
        return true;
    }

    void saveHeatUp(size_t index, int16_t r, uint16_t s, bool l) override {
        if (index >= 32) return;
        stored[index] = true;
        rateC100[index] = r;
        samples[index] = s;
        learned[index] = l;
        saveCount++;
    }
};

// FR-67: HeatUpModel persists EMA rate/samples via IHeatUpStore and queues HeatUpSampleRecord
void test_fr67_heatup_persistence_and_sample_log(void) {
    TEST_ASSERT_EQUAL_UINT32(16, sizeof(HeatUpSampleRecord));

    FakeHeatUpStore store;
    HeatUpModel m;
    m.begin(T0, &store);

    // 2h run with +1.6 C rise -> measured = 0.80 C/h, EMA = 0.80 C/h
    m.evaluateZone(0, true, true, true, 20.0f, T0);
    m.evaluateZone(0, true, true, false, 21.6f, T0 + 2 * ONE_HOUR_MS);
    TEST_ASSERT_EQUAL_INT(1, store.saveCount);
    TEST_ASSERT_EQUAL_INT16(80, store.rateC100[0]);
    TEST_ASSERT_EQUAL_UINT16(1, store.samples[0]);
    TEST_ASSERT_TRUE(store.learned[0]);

    HeatUpSampleRecord rec;
    TEST_ASSERT_TRUE(m.popHeatUpSample(rec));
    TEST_ASSERT_EQUAL_UINT8(0, rec.zoneIndex);
    TEST_ASSERT_EQUAL_UINT16(120, rec.durationMin);
    TEST_ASSERT_INT16_WITHIN(1, 160, rec.riseC100);
    TEST_ASSERT_EQUAL_UINT16(80, rec.measuredC100);
    TEST_ASSERT_EQUAL_UINT16(80, rec.emaC100);
    TEST_ASSERT_FALSE(m.popHeatUpSample(rec));

    // Fresh instance reloads persisted EMA state
    HeatUpModel reloaded;
    reloaded.begin(T0 + 3 * ONE_HOUR_MS, &store);
    TEST_ASSERT_TRUE(reloaded.isZoneLearned(0));
    TEST_ASSERT_EQUAL_UINT16(1, reloaded.getZoneSamples(0));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.80f, reloaded.getZoneRateDegPerHour(0));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_fr48_preheat_lead_formula_and_fallback);
    RUN_TEST(test_fr67_learned_rate_and_ema_update);
    RUN_TEST(test_fr67_heatup_persistence_and_sample_log);
    return UNITY_END();
}
