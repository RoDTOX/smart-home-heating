#ifndef SMART_WINDOW_H
#define SMART_WINDOW_H

#include <stddef.h>
#include <stdint.h>

static constexpr int16_t WINDOW_BUCKET_EMPTY = -32768;

struct WindowDetectionState {
    float baselineTemp;
    uint32_t baselineMs;
    uint32_t bucketStartMs;
    uint32_t pauseStartMs;
    float pauseMinTemp;
    uint32_t lastDetectionEpoch;
    uint32_t lastDetectionDurationSec;
    int16_t bucketMaxC100[15]; // PB-134: peak per 60 s bucket in 0.01 C (-32768 = empty; saves 1 KB DRAM)
    uint8_t bucketHead;
    bool pauseActive;
    bool dropInsightLogged;
};

enum class WindowEvalEvent : uint8_t {
    None = 0,
    DisabledCleared,
    DetectedFast,
    DetectedAdaptive,
    DropInsight,
    ClearedTimeout,
    ClearedRebound
};

struct WindowEvalInput {
    float currentTemp;
    float outdoorTemp;
    float dropThreshold;
    uint32_t nowMs;
    uint32_t nowEpoch;
    uint32_t floorPauseDelayMs;
    bool enabled;
    bool isFloor;
    bool suppressAdaptive; // PB-152: suppress gradual 15m adaptive trigger during Away/above-target passive cooldown
};

struct WindowEvalResult {
    WindowEvalEvent event;
    float peakTemp;
    float dropC;
    uint32_t peakAgeSec;
    uint32_t durationSec;
};

// FR-40.2: Smart Window Detection Advisor (Layer 4)
// Evaluates temperature slope, absolute humidity (via Magnus formula),
// and room-to-outdoor temperature difference (dT).
// When dT < 5.0 °C, detection is suspended.
// When outdoor/humidity data is missing or before trace tuning (Risk R-5),
// strictly falls back to the baseline simple drop rule (FR-40).
class SmartWindow {
public:
    static SmartWindow& instance() {
        static SmartWindow s_inst;
        return s_inst;
    }

    SmartWindow();

    void begin(uint32_t now = 0);
    void update(uint32_t now);

    // Magnus formula calculation of absolute humidity (g/m3) from T (deg C) and RH (%)
    // AH = (6.112 * exp((17.67 * T) / (T + 243.5)) * RH * 2.1674) / (273.15 + T)
    static float calculateAbsoluteHumidity(float tempC, float humidityRh);

    // FR-40.2: detection is suspended when weather is missing or (room - outdoor) < 5.0 C
    static bool isDetectionSuspended(bool weatherValid, float roomTempC, float outdoorTempC);

    // Pure open-window detection state machine (FR-40)
    static void resetState(WindowDetectionState& w);
    static WindowEvalResult evaluate(WindowDetectionState& w, const WindowEvalInput& in);
    static bool isPauseEnforced(const WindowDetectionState& w, bool isFloor, uint32_t floorPauseDelayMs, uint32_t nowMs);
    static uint32_t pauseRemainingSec(const WindowDetectionState& w, bool isFloor, uint32_t floorPauseDelayMs, uint32_t nowMs);
    static bool clearPause(WindowDetectionState& w, float currentTemp, uint32_t nowMs);

private:
    uint32_t _lastUpdateMs;
};

extern SmartWindow smartWindow;

#endif // SMART_WINDOW_H
