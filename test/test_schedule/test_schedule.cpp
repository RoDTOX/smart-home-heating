#include <unity.h>
#include "Schedule.h"

void setUp(void) {}
void tearDown(void) {}

// FR-29: factory comfort levels, bounds, slot parsing & sorting
void test_fr29_factory_levels_and_slots_parsing(void) {
    Schedule sch;
    TEST_ASSERT_TRUE(sch.isEnabled());
    TEST_ASSERT_TRUE(sch.isPreHeatEnabled());
    TEST_ASSERT_FALSE(sch.isAway());
    TEST_ASSERT_EQUAL_UINT8(SCHED_MODE_5_2, sch.getScheduleMode());

    const ScheduleConfig& cfg = sch.getConfig();
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, cfg.levelTemps[LEVEL_DAY][0]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.0f, cfg.levelTemps[LEVEL_NIGHT][0]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 18.0f, cfg.levelTemps[LEVEL_AWAY][0]);

    // C-36 cap at TARGET_MAX_C (28.0 C) and floor at 5.0 C
    TEST_ASSERT_FALSE(sch.setLevelTemp(0, 3, LEVEL_DAY, 28.5f));
    TEST_ASSERT_FALSE(sch.setLevelTemp(0, 3, LEVEL_DAY, 4.5f));
    TEST_ASSERT_TRUE(sch.setLevelTemp(0, 3, LEVEL_DAY, 24.5f));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 24.5f, sch.getConfig().levelTemps[LEVEL_DAY][0]);

    // Unsorted slots are sorted chronologically
    TEST_ASSERT_TRUE(sch.setSlots(false, "22:30=night,06:30=day,12:00=away"));
    char buf[96];
    sch.formatSlots(false, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("06:30=day,12:00=away,22:30=night", buf);

    // Invalid slot specs rejected
    TEST_ASSERT_FALSE(sch.setSlots(false, "25:00=day"));
    TEST_ASSERT_FALSE(sch.setSlots(false, "06:00=bogus"));
}

// FR-30: slot evaluation across midnight wrap and slotChanged transition
void test_fr30_slot_evaluation_midnight_wrap_and_transition(void) {
    Schedule sch;
    // Before 06:30 on weekday -> carries over night (22:30 -> 06:30)
    ScheduleEvalInput in1{true, false, 5, 30, 1, 90};
    ScheduleEvalResult r1 = sch.evaluate(in1);
    TEST_ASSERT_TRUE(r1.evaluated);
    TEST_ASSERT_TRUE(r1.slotChanged);
    TEST_ASSERT_EQUAL_UINT8(LEVEL_NIGHT, sch.getActiveLevel());
    TEST_ASSERT_EQUAL_UINT8(LEVEL_DAY, sch.getNextLevel());
    TEST_ASSERT_EQUAL_UINT32(60, sch.getMinutesToNextSlot());

    // Same slot again -> no transition
    ScheduleEvalInput in2{true, false, 6, 0, 1, 90};
    ScheduleEvalResult r2 = sch.evaluate(in2);
    TEST_ASSERT_FALSE(r2.slotChanged);
    TEST_ASSERT_EQUAL_UINT32(30, sch.getMinutesToNextSlot());

    // At 06:30 -> transitions to DAY
    ScheduleEvalInput in3{true, false, 6, 30, 1, 90};
    ScheduleEvalResult r3 = sch.evaluate(in3);
    TEST_ASSERT_TRUE(r3.slotChanged);
    TEST_ASSERT_EQUAL_UINT8(6, r3.activeHour);
    TEST_ASSERT_EQUAL_UINT8(30, r3.activeMinute);
    TEST_ASSERT_EQUAL_UINT8(LEVEL_DAY, sch.getActiveLevel());
    TEST_ASSERT_EQUAL_UINT8(LEVEL_NIGHT, sch.getNextLevel());
    TEST_ASSERT_EQUAL_UINT32(16 * 60, sch.getMinutesToNextSlot());
}

// FR-31: 4-moment matrix (5+2, unified, 7day, constant) and setMoment / setMomentForGroup
void test_fr31_moment_matrix_and_modes(void) {
    Schedule sch;
    float temps[3] = {22.5f, 21.0f, 20.0f};
    TEST_ASSERT_TRUE(sch.setMomentForGroup("weekday", 1, 9, 0, temps, 3));

    // At 10:00 on Wednesday (dayOfWeek = 3), active moment is 1 (09:00)
    sch.setScheduleMode(SCHED_MODE_5_2);
    sch.evaluate({true, false, 10, 0, 3, 60});
    TEST_ASSERT_EQUAL_UINT8(1, sch.getActiveMomentIdx());
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.5f, sch.getTargetTemp(0, true, 3, 19.0f));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.0f, sch.getTargetTemp(1, true, 3, 19.0f));

    // Constant mode always uses moment 0
    sch.setScheduleMode(SCHED_MODE_CONSTANT);
    sch.evaluate({true, false, 10, 0, 3, 60});
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, sch.getTargetTemp(0, true, 3, 19.0f));

    // 7day mode distinguishes Sunday (0) vs Saturday (6)
    float satTemps[3] = {24.0f, 24.0f, 24.0f};
    TEST_ASSERT_TRUE(sch.setMoment(6, 1, 11, 0, satTemps, 3));
    sch.setScheduleMode(SCHED_MODE_7DAY);
    sch.evaluate({true, true, 12, 0, 6, 60});
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 24.0f, sch.getTargetTemp(0, true, 6, 19.0f));
}

// FR-48: predictive pre-heat activates inside lead window when next level is warmer
void test_fr48_preheat_activation_and_target(void) {
    Schedule sch;
    sch.setScheduleMode(SCHED_MODE_5_2);
    // Weekday 05:15 -> 75 min before 06:30 DAY (23.0 C > 21.0 C NIGHT)
    // With lead = 90 min, preHeat must activate and target the next moment/level (23.0 C)
    sch.evaluate({true, false, 5, 15, 2, 90});
    TEST_ASSERT_TRUE(sch.isPreHeatActive());
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, sch.getTargetTemp(0, true, 2, 19.0f));

    // With lead = 60 min (75 > 60), preHeat stays OFF and target stays NIGHT (21.0 C)
    sch.evaluate({true, false, 5, 15, 2, 60});
    TEST_ASSERT_FALSE(sch.isPreHeatActive());
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.0f, sch.getTargetTemp(0, true, 2, 19.0f));
}

// FR-61: without synced time or when disabled, fallback to staticTarget; away overrides slots
void test_fr61_fallback_without_time_and_away_override(void) {
    Schedule sch;
    ScheduleEvalResult rNoTime = sch.evaluate({false, false, 10, 0, 1, 90});
    TEST_ASSERT_FALSE(rNoTime.evaluated);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 20.5f, sch.getTargetTemp(0, false, 1, 20.5f));

    // Schedule disabled -> staticTarget even with synced time
    sch.setEnabled(false);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 19.5f, sch.getTargetTemp(0, true, 1, 19.5f));

    // Away override -> awayTemp (18.0 C) regardless of enabled/time
    sch.setAway(true);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 18.0f, sch.getTargetTemp(0, false, 1, 19.5f));
}

// FR-29, FR-31: compact v5 serialization roundtrip (276 B for 3 zones), decoupled constantTemps, and CRC-16 guard
void test_schedule_compact_roundtrip(void) {
    Schedule sch;
    const ScheduleConfig defaults = Schedule::getFactoryDefaultSchedule();
    sch.setScheduleMode(SCHED_MODE_5_2);
    sch.setPreHeatEnabled(false);
    sch.setWindowDetectionEnabled(true);
    sch.setEnabled(true);
    float p1Temps[3] = {22.5f, 22.0f, 21.5f};
    TEST_ASSERT_TRUE(sch.setMomentForGroup("weekday", 0, 6, 30, p1Temps, 3));
    TEST_ASSERT_TRUE(sch.setConstantTemp(0, 3, 23.4f));
    TEST_ASSERT_TRUE(sch.setConstantTemp(1, 3, 22.8f));
    TEST_ASSERT_TRUE(sch.setConstantTemp(2, 3, 23.0f));
    TEST_ASSERT_FALSE(sch.setConstantTemp(0, 3, 28.5f));
    TEST_ASSERT_FALSE(sch.setConstantTemp(0, 3, 4.5f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(0, 3, 16.5f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(1, 3, 17.0f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(2, 3, 16.0f));
    TEST_ASSERT_TRUE(sch.setLevelTemp(0, 3, LEVEL_DAY, 23.0f));
    TEST_ASSERT_TRUE(sch.setLevelTemp(1, 3, LEVEL_NIGHT, 21.5f));
    TEST_ASSERT_TRUE(sch.setMomentName(0, "Zi"));
    TEST_ASSERT_TRUE(sch.setSlots(false, "07:00=day,22:00=night"));

    // Switching 5+2 -> constant -> 5+2 keeps both constantTemps and P1 intact
    sch.setScheduleMode(SCHED_MODE_CONSTANT);
    sch.evaluate({true, false, 10, 0, 1, 60});
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.4f, sch.getTargetTemp(0, true, 1, 19.0f));
    TEST_ASSERT_EQUAL_UINT8(6, sch.getConfig().days[1][0].hour);
    TEST_ASSERT_EQUAL_UINT8(30, sch.getConfig().days[1][0].minute);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.5f, decodeTempByte(sch.getConfig().days[1][0].temps[0]));
    sch.setScheduleMode(SCHED_MODE_5_2);

    uint8_t buf[Schedule::MAX_COMPACT_BYTES];
    size_t packed = Schedule::packCompact(sch.getConfig(), 3, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_UINT32(276, (uint32_t)packed);

    ScheduleConfig out;
    TEST_ASSERT_TRUE(Schedule::unpackCompact(buf, packed, out));
    TEST_ASSERT_EQUAL_UINT8(SCHED_MODE_5_2, out.scheduleMode);
    TEST_ASSERT_TRUE(out.enabled);
    TEST_ASSERT_FALSE(out.preHeatEnabled);
    TEST_ASSERT_TRUE(out.windowDetectionEnabled);
    TEST_ASSERT_FALSE(out.away);
    TEST_ASSERT_EQUAL_STRING("Zi", out.momentNames[0]);
    TEST_ASSERT_EQUAL_UINT8(2, out.weekdayCount);
    TEST_ASSERT_EQUAL_UINT8(7, out.weekday[0].hour);
    TEST_ASSERT_EQUAL_UINT8(22, out.weekday[1].hour);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, out.levelTemps[LEVEL_DAY][0]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.5f, out.levelTemps[LEVEL_NIGHT][1]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 16.5f, decodeTempByte(out.awayTemps[0]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 17.0f, decodeTempByte(out.awayTemps[1]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 16.0f, decodeTempByte(out.awayTemps[2]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.4f, decodeTempByte(out.constantTemps[0]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.8f, decodeTempByte(out.constantTemps[1]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, decodeTempByte(out.constantTemps[2]));
    TEST_ASSERT_EQUAL_UINT8(6, out.days[1][0].hour);
    TEST_ASSERT_EQUAL_UINT8(30, out.days[1][0].minute);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.5f, decodeTempByte(out.days[1][0].temps[0]));
    // Zones >= numZones fall back to factory defaults
    TEST_ASSERT_FLOAT_WITHIN(0.05f, defaults.levelTemps[LEVEL_DAY][3], out.levelTemps[LEVEL_DAY][3]);

    // Flip 1 byte -> CRC must reject
    buf[10] ^= 0x40;
    TEST_ASSERT_FALSE(Schedule::unpackCompact(buf, packed, out));
}

// Frozen golden Schedule v4 binary fixture (magic 0x5334, 3 zones, 273 B) for OTA anti-regression
void test_schedule_v4_golden_migration(void) {
    static const uint8_t GOLDEN_V4[273] = {
        0x34, 0x53, 0x05, 0x00, 0x03, 0x02, 0x06, 0x0F, 0x00, 0x16, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x08,
        0x0F, 0x00, 0x17, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x54, 0x72, 0x65, 0x7A, 0x69, 0x72, 0x65, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x50, 0x6C, 0x65, 0x63, 0x61, 0x74, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x53, 0x65, 0x61, 0x72, 0xC4, 0x83, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x4E, 0x6F, 0x61, 0x70, 0x74, 0x65, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x08, 0x00, 0x0C, 0x00, 0x12, 0x00, 0x17, 0x00, 0x06,
        0x1E, 0x08, 0x1E, 0x11, 0x00, 0x16, 0x1E, 0x06, 0x1E, 0x08, 0x1E, 0x11, 0x00, 0x16, 0x1E, 0x06,
        0x1E, 0x08, 0x1E, 0x11, 0x00, 0x16, 0x1E, 0x06, 0x1E, 0x08, 0x1E, 0x11, 0x00, 0x16, 0x1E, 0x06,
        0x1E, 0x08, 0x1E, 0x11, 0x00, 0x16, 0x1E, 0x08, 0x00, 0x0C, 0x00, 0x12, 0x00, 0x17, 0x00, 0xB8,
        0xA4, 0x6E, 0x6E, 0xB4, 0xB4, 0xB4, 0xA0, 0xB2, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4,
        0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0xB4, 0xB4, 0xA0, 0xB9,
        0xA4, 0x6E, 0x6E, 0xB4, 0xB4, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4,
        0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0xB4, 0xB4, 0xA0, 0xBA,
        0xA4, 0x6E, 0x6E, 0xB4, 0xB4, 0xB4, 0xA0, 0xB6, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4,
        0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0x96, 0xB4, 0xA0, 0xB4, 0xB4, 0xB4, 0xA0, 0x7A,
        0x95,
    };

    ScheduleConfig out;
    TEST_ASSERT_TRUE(Schedule::unpackCompact(GOLDEN_V4, sizeof(GOLDEN_V4), out));
    TEST_ASSERT_TRUE(out.enabled);
    TEST_ASSERT_FALSE(out.preHeatEnabled);
    TEST_ASSERT_TRUE(out.windowDetectionEnabled);
    TEST_ASSERT_EQUAL_UINT8(SCHED_MODE_5_2, out.scheduleMode);
    TEST_ASSERT_EQUAL_UINT8(6, out.weekday[0].hour);
    TEST_ASSERT_EQUAL_UINT8(15, out.weekday[0].minute);
    TEST_ASSERT_EQUAL_UINT8(8, out.weekend[0].hour);
    TEST_ASSERT_EQUAL_UINT8(15, out.weekend[0].minute);
    TEST_ASSERT_EQUAL_STRING("Trezire", out.momentNames[0]);
    TEST_ASSERT_EQUAL_STRING("Sear\xC4\x83", out.momentNames[2]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.4f, out.levelTemps[LEVEL_DAY][0]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.5f, out.levelTemps[LEVEL_DAY][1]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.6f, out.levelTemps[LEVEL_DAY][2]);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 16.0f, decodeTempByte(out.awayTemps[0]));
    // v4 -> v5 derives constantTemps from days[1][0].temps[z]
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.8f, decodeTempByte(out.constantTemps[0]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, decodeTempByte(out.constantTemps[1]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.2f, decodeTempByte(out.constantTemps[2]));
    TEST_ASSERT_EQUAL_UINT8(6, out.days[1][0].hour);
    TEST_ASSERT_EQUAL_UINT8(30, out.days[1][0].minute);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 20.0f, decodeTempByte(out.days[1][1].temps[0]));
}

// FR-74: removing a zone shifts constantTemps, awayTemps, levelTemps, and days[][].temps left
void test_schedule_zone_removal_shifts_constant_and_moments(void) {
    Schedule sch;
    TEST_ASSERT_TRUE(sch.setConstantTemp(0, 3, 21.0f));
    TEST_ASSERT_TRUE(sch.setConstantTemp(1, 3, 22.0f));
    TEST_ASSERT_TRUE(sch.setConstantTemp(2, 3, 24.5f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(0, 3, 15.0f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(1, 3, 16.0f));
    TEST_ASSERT_TRUE(sch.setAwayTemp(2, 3, 17.5f));
    float t[3] = {20.1f, 21.2f, 22.3f};
    TEST_ASSERT_TRUE(sch.setMoment(3, 2, 18, 15, t, 3));

    sch.onZoneRemoved(1, 3);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.0f, sch.getConstantTemp(0));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 24.5f, sch.getConstantTemp(1));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, sch.getConstantTemp(2)); // reset to factory
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 15.0f, sch.getAwayTemp(0));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 17.5f, sch.getAwayTemp(1));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 18.0f, sch.getAwayTemp(2)); // reset to factory
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 20.1f, decodeTempByte(sch.getConfig().days[3][2].temps[0]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.3f, decodeTempByte(sch.getConfig().days[3][2].temps[1]));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, decodeTempByte(sch.getConfig().days[3][2].temps[2]));
}

// PB-160: the target the schedule will ask at the return time, ignoring the Away override
void test_pb160_return_target_at_ignores_away(void) {
    Schedule sch;
    sch.setScheduleMode(SCHED_MODE_5_2);
    float temps[3] = {22.5f, 21.0f, 20.0f};
    TEST_ASSERT_TRUE(sch.setMomentForGroup("weekday", 1, 9, 0, temps, 3));
    sch.setAway(true);

    // Away is active now: current target is the away level, the return target is the schedule moment
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 18.0f, sch.getTargetTemp(0, true, 3, 19.0f));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 22.5f, sch.returnTargetAt(0, 3, 10, 0, 19.0f));
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 21.0f, sch.returnTargetAt(1, 3, 10, 0, 19.0f));

    // Constant mode -> constant target (factory 23.0 C)
    sch.setScheduleMode(SCHED_MODE_CONSTANT);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 23.0f, sch.returnTargetAt(0, 3, 10, 0, 19.0f));

    // Schedule disabled -> static target
    sch.setEnabled(false);
    TEST_ASSERT_FLOAT_WITHIN(0.05f, 19.0f, sch.returnTargetAt(0, 3, 10, 0, 19.0f));
}

int main(int argc, char** argv) {
    UNITY_BEGIN();
    RUN_TEST(test_pb160_return_target_at_ignores_away);
    RUN_TEST(test_fr29_factory_levels_and_slots_parsing);
    RUN_TEST(test_fr30_slot_evaluation_midnight_wrap_and_transition);
    RUN_TEST(test_fr31_moment_matrix_and_modes);
    RUN_TEST(test_fr48_preheat_activation_and_target);
    RUN_TEST(test_fr61_fallback_without_time_and_away_override);
    RUN_TEST(test_schedule_compact_roundtrip);
    RUN_TEST(test_schedule_v4_golden_migration);
    RUN_TEST(test_schedule_zone_removal_shifts_constant_and_moments);
    return UNITY_END();
}
