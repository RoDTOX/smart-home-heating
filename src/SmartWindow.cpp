#include "SmartWindow.h"
#include <math.h>

#ifdef ARDUINO
#include <Arduino.h>
#include "ThermalZoneManager.h"
#include "BleSensorScanner.h"
#include "TimeAndWeatherService.h"
#include <ArduinoJson.h>

extern ThermalZoneManager thermalZones;
extern BleSensorScanner bleScanner;
extern TimeAndWeatherService timeAndWeather;
#endif

SmartWindow smartWindow;

SmartWindow::SmartWindow()
    : _lastUpdateMs(0) {
}

void SmartWindow::begin(uint32_t now) {
    _lastUpdateMs = now;
}

void SmartWindow::update(uint32_t now) {
    if (now - _lastUpdateMs < 10000UL) {
        return;
    }
    _lastUpdateMs = now;
}

float SmartWindow::calculateAbsoluteHumidity(float tempC, float humidityRh) {
    if (humidityRh <= 0.0f || isnan(tempC) || isnan(humidityRh)) {
        return 0.0f;
    }
    // Magnus-Tetens formula for saturation vapor pressure P_sat (hPa):
    // P_sat = 6.112 * exp((17.67 * T) / (T + 243.5))
    // Vapor pressure P_v = P_sat * (RH / 100)
    // Absolute humidity AH (g/m3) = (P_v * 100 * 2.1674) / (273.15 + T) / 100
    // => AH = (6.112 * exp((17.67 * tempC) / (tempC + 243.5)) * humidityRh * 2.1674) / (273.15 + tempC)
    float satVapor = 6.112f * expf((17.67f * tempC) / (tempC + 243.5f));
    float ah = (satVapor * (humidityRh / 100.0f) * 216.74f) / (273.15f + tempC);
    return (ah > 0.0f) ? ah : 0.0f;
}

bool SmartWindow::isDetectionSuspended(bool weatherValid, float roomTempC, float outdoorTempC) {
    if (!weatherValid) return true;
    return (roomTempC - outdoorTempC) < 5.0f;
}

void SmartWindow::resetState(WindowDetectionState& w) {
    w.baselineTemp = -999.0f;
    w.baselineMs = 0;
    w.bucketStartMs = 0;
    w.pauseStartMs = 0;
    w.pauseMinTemp = 999.0f;
    w.lastDetectionEpoch = 0;
    w.lastDetectionDurationSec = 0;
    for (uint8_t k = 0; k < 15; k++) {
        w.bucketMaxC100[k] = WINDOW_BUCKET_EMPTY;
    }
    w.bucketHead = 0;
    w.pauseActive = false;
    w.dropInsightLogged = false;
}

WindowEvalResult SmartWindow::evaluate(WindowDetectionState& w, const WindowEvalInput& in) {
    WindowEvalResult res = {WindowEvalEvent::None, 0.0f, 0.0f, 0, 0};
    if (!in.enabled) {
        w.pauseActive = false;
        w.bucketStartMs = 0;
        for (uint8_t k = 0; k < 15; k++) {
            w.bucketMaxC100[k] = WINDOW_BUCKET_EMPTY;
        }
        res.event = WindowEvalEvent::DisabledCleared;
        return res;
    }

    if (!w.pauseActive) {
        // Baseline = highest reading of the last 15 min (adaptive) in fifteen 60 s buckets.
        if (w.bucketStartMs == 0 || in.nowMs - w.bucketStartMs >= 900000UL) {
            for (uint8_t k = 0; k < 15; k++) w.bucketMaxC100[k] = WINDOW_BUCKET_EMPTY;
            w.bucketHead = 0;
            w.bucketStartMs = in.nowMs;
            w.dropInsightLogged = false;
        } else {
            while (in.nowMs - w.bucketStartMs >= 60000UL) {
                w.bucketHead = (w.bucketHead + 1) % 15;
                w.bucketMaxC100[w.bucketHead] = WINDOW_BUCKET_EMPTY;
                w.bucketStartMs += 60000UL;
            }
        }
        float clampedTemp = (in.currentTemp < -300.0f) ? -300.0f : ((in.currentTemp > 300.0f) ? 300.0f : in.currentTemp);
        int16_t curC100 = (int16_t)lroundf(clampedTemp * 100.0f);
        if (w.bucketMaxC100[w.bucketHead] == WINDOW_BUCKET_EMPTY || curC100 > w.bucketMaxC100[w.bucketHead]) {
            w.bucketMaxC100[w.bucketHead] = curC100;
        }

        // 1. Fast 5-minute peak (last 5 buckets)
        float peak5m = -999.0f;
        uint8_t peakAge5m = 0;
        for (uint8_t k = 0; k < 5; k++) {
            uint8_t idx = (w.bucketHead + 15 - k) % 15;
            if (w.bucketMaxC100[idx] != WINDOW_BUCKET_EMPTY) {
                float v = (float)w.bucketMaxC100[idx] / 100.0f;
                if (v > peak5m) {
                    peak5m = v;
                    peakAge5m = k;
                }
            }
        }

        // 2. Adaptive 15-minute peak (all 15 buckets)
        float peak15m = -999.0f;
        uint8_t peakAge15m = 0;
        for (uint8_t k = 0; k < 15; k++) {
            uint8_t idx = (w.bucketHead + 15 - k) % 15;
            if (w.bucketMaxC100[idx] != WINDOW_BUCKET_EMPTY) {
                float v = (float)w.bucketMaxC100[idx] / 100.0f;
                if (v > peak15m) {
                    peak15m = v;
                    peakAge15m = k;
                }
            }
        }

        if (peak15m > w.baselineTemp || w.baselineMs == 0) w.dropInsightLogged = false;
        w.baselineTemp = peak15m;
        w.baselineMs = in.nowMs - (uint32_t)peakAge15m * 60000UL;

        float drop5m = peak5m - in.currentTemp;
        float drop15m = peak15m - in.currentTemp;

        float outdoor = in.outdoorTemp;
        bool outdoorCold = (outdoor > -50.0f) ? (in.currentTemp - outdoor >= 5.0f) : true;

        bool fastDrop = (drop5m >= in.dropThreshold);
        float adaptiveThreshold = in.dropThreshold * 0.75f;
        if (adaptiveThreshold < 0.80f) adaptiveThreshold = 0.80f;
        bool adaptiveDrop = (in.isFloor && !in.suppressAdaptive && drop15m >= adaptiveThreshold && outdoorCold);

        if (fastDrop || adaptiveDrop) {
            w.pauseActive = true;
            w.pauseStartMs = in.nowMs;
            w.pauseMinTemp = in.currentTemp;
            w.lastDetectionEpoch = (in.nowEpoch >= 1700000000UL) ? in.nowEpoch : (in.nowMs / 1000UL);
            res.event = adaptiveDrop ? WindowEvalEvent::DetectedAdaptive : WindowEvalEvent::DetectedFast;
            res.peakTemp = fastDrop ? peak5m : peak15m;
            res.dropC = fastDrop ? drop5m : drop15m;
            res.peakAgeSec = (uint32_t)(fastDrop ? peakAge5m : peakAge15m) * 60UL;
        } else if (drop15m >= 0.30f && !w.dropInsightLogged) {
            w.dropInsightLogged = true;
            res.event = WindowEvalEvent::DropInsight;
            res.peakTemp = peak15m;
            res.dropC = drop15m;
            res.peakAgeSec = (in.nowMs - w.baselineMs) / 1000UL;
        }
    } else {
        if (in.currentTemp < w.pauseMinTemp) {
            w.pauseMinTemp = in.currentTemp;
        }
        uint32_t elapsed = in.nowMs - w.pauseStartMs;
        uint32_t pauseDelayMs = in.isFloor ? in.floorPauseDelayMs : 0UL;
        uint32_t maxDurationMs = pauseDelayMs + 1800000UL; // 30 min pause window (after floor alert-only delay)
        bool timeoutExpired = (elapsed >= maxDurationMs);
        float reboundTarget = in.isFloor ? 0.30f : 0.60f;
        bool rebounded = (in.currentTemp >= w.pauseMinTemp + reboundTarget);
        if (timeoutExpired || rebounded) {
            w.lastDetectionDurationSec = elapsed / 1000UL;
            w.pauseActive = false;
            w.baselineTemp = in.currentTemp;
            w.baselineMs = in.nowMs;
            w.bucketStartMs = 0;
            res.event = timeoutExpired ? WindowEvalEvent::ClearedTimeout : WindowEvalEvent::ClearedRebound;
            res.durationSec = w.lastDetectionDurationSec;
        }
    }
    return res;
}

bool SmartWindow::isPauseEnforced(const WindowDetectionState& w, bool isFloor, uint32_t floorPauseDelayMs, uint32_t nowMs) {
    if (!w.pauseActive) return false;
    if (!isFloor) return true;
    return (nowMs - w.pauseStartMs) >= floorPauseDelayMs;
}

uint32_t SmartWindow::pauseRemainingSec(const WindowDetectionState& w, bool isFloor, uint32_t floorPauseDelayMs, uint32_t nowMs) {
    if (!w.pauseActive) return 0;
    uint32_t elapsed = nowMs - w.pauseStartMs;
    if (isFloor) {
        if (elapsed < floorPauseDelayMs) return (floorPauseDelayMs - elapsed) / 1000UL;
        uint32_t maxMs = floorPauseDelayMs + 1800000UL;
        if (elapsed >= maxMs) return 0;
        return (maxMs - elapsed) / 1000UL;
    }
    if (elapsed >= 1800000UL) return 0;
    return (1800000UL - elapsed) / 1000UL;
}

bool SmartWindow::clearPause(WindowDetectionState& w, float currentTemp, uint32_t nowMs) {
    if (!w.pauseActive) return false;
    w.lastDetectionDurationSec = (nowMs - w.pauseStartMs) / 1000UL;
    w.pauseActive = false;
    w.baselineTemp = currentTemp;
    w.baselineMs = nowMs;
    w.bucketStartMs = 0;
    return true;
}

#ifdef ARDUINO
String getSmartWindowStatusJson() {
    JsonDocument doc;
    float outdoor = timeAndWeather.getOutdoorTemperature();
    bool wxValid = timeAndWeather.isWeatherValid();
    if (wxValid) {
        doc["outdoorTemp"] = serialized(String(outdoor, 1));
    } else {
        doc["outdoorTemp"] = nullptr;
    }
    doc["fallbackRule"] = "FR-40";

    JsonArray zones = doc["zones"].to<JsonArray>();
    size_t count = thermalZones.getZoneCount();

    for (size_t i = 0; i < count; ++i) {
        JsonObject z = zones.add<JsonObject>();
        z["index"] = i;
        const ThermalZoneConfig& cfg = thermalZones.getConfig(i);
        const ThermalZoneStatus& st = thermalZones.getStatus(i);

        float roomTemp = st.currentTemp;
        z["temp"] = serialized(String(roomTemp, 1));

        const BleSensorData* sens = (cfg.sensorMac[0] != '\0') ? bleScanner.findSensorByMac(cfg.sensorMac) : nullptr;
        float rh = (sens && sens->valid) ? sens->humidity : 0.0f;
        z["humidity"] = serialized(String(rh, 1));

        float ah = SmartWindow::calculateAbsoluteHumidity(roomTemp, rh);
        z["absoluteHumidity"] = serialized(String(ah, 1));

        // Temperature slope (°C/min) - currently 0.0 before trace-based model tuning
        z["tempSlope"] = 0.0;

        float deltaOutdoor = wxValid ? (roomTemp - outdoor) : 0.0f;
        z["deltaOutdoor"] = serialized(String(deltaOutdoor, 1));

        // Window open detection state from ThermalZoneManager
        bool isOpen = thermalZones.isWindowDetected(i) || thermalZones.isWindowPauseActive(i);
        z["windowOpen"] = isOpen;

        // dT < 5.0 C suspension rule (FR-40.2)
        z["suspended"] = SmartWindow::isDetectionSuspended(wxValid, roomTemp, outdoor);
    }

    String out;
    serializeJson(doc, out);
    return out;
}
#endif
