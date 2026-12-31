#ifndef BOILER_RUNTIME_TRACKER_H
#define BOILER_RUNTIME_TRACKER_H

#include <stdint.h>

// Pure FR-18 boiler runtime & continuous burn-session tracker.
// Separates _burnSessionStartMs (continuous ON duration shown to the user)
// from _runtimeCheckpointMs (periodic NVS flush / rollover cursor).
// No Arduino.h and no millis() calls (R-A9 pure module).
class BoilerRuntimeTracker {
public:
    static constexpr uint32_t MAX_DELTA_SEC = 86400UL;

    void load(uint32_t totalSec,
              uint32_t todaySec,
              uint32_t yesterdaySec,
              uint32_t thisMonthSec,
              uint32_t lastMonthSec,
              uint8_t lastDay,
              uint8_t lastMonth) {
        _totalSec = totalSec;
        _todaySec = todaySec;
        _yesterdaySec = yesterdaySec;
        _thisMonthSec = thisMonthSec;
        _lastMonthSec = lastMonthSec;
        _lastDay = lastDay;
        _lastMonth = lastMonth;
    }

    // Start a burn session only on OFF -> ON transition.
    // Redundant calls while already burning preserve both start and cursor.
    void onBoilerOn(uint32_t nowMs) {
        if (!_burning) {
            _burning = true;
            _burnSessionStartMs = nowMs;
            _runtimeCheckpointMs = nowMs;
        }
    }

    // End the active burn session and flush remaining runtime seconds.
    // Returns true if a burning session was closed.
    bool onBoilerOff(uint32_t nowMs, uint32_t* outSessionSec = nullptr, bool* outCorrupt = nullptr) {
        if (outSessionSec) *outSessionSec = 0;
        if (outCorrupt) *outCorrupt = false;
        if (!_burning) return false;

        const uint32_t sessionSec = (uint32_t)(nowMs - _burnSessionStartMs) / 1000UL;
        if (outSessionSec) *outSessionSec = sessionSec;

        const uint32_t addSec = (uint32_t)(nowMs - _runtimeCheckpointMs) / 1000UL;
        if (addSec < MAX_DELTA_SEC) {
            _totalSec += addSec;
            _todaySec += addSec;
            _thisMonthSec += addSec;
        } else {
            if (outCorrupt) *outCorrupt = true;
        }

        _burning = false;
        _burnSessionStartMs = 0;
        _runtimeCheckpointMs = 0;
        return true;
    }

    // Periodic NVS flush cursor update while burning.
    // Preserves sub-second remainder and NEVER touches _burnSessionStartMs.
    bool checkpoint(uint32_t nowMs) {
        if (!_burning) return false;

        const uint32_t addSec = (uint32_t)(nowMs - _runtimeCheckpointMs) / 1000UL;
        if (addSec < MAX_DELTA_SEC) {
            _totalSec += addSec;
            _todaySec += addSec;
            _thisMonthSec += addSec;
            _runtimeCheckpointMs += addSec * 1000UL;
        } else {
            _runtimeCheckpointMs = nowMs;
        }
        return true;
    }

    // Daily/monthly counter rollover. Flushes active runtime into the ending
    // day/month without resetting _burnSessionStartMs.
    bool updateDayMonth(uint8_t day,
                        uint8_t month,
                        uint32_t nowMs,
                        bool* outDayRolled = nullptr,
                        bool* outMonthRolled = nullptr) {
        if (outDayRolled) *outDayRolled = false;
        if (outMonthRolled) *outMonthRolled = false;
        if (day == 0 || month == 0) return false;

        if (_lastDay == 0) {
            _lastDay = day;
            _lastMonth = month;
            return false;
        }

        bool changed = false;
        if (day != _lastDay || month != _lastMonth) {
            checkpoint(nowMs);
        }
        if (day != _lastDay) {
            _yesterdaySec = _todaySec;
            _todaySec = 0;
            _lastDay = day;
            changed = true;
            if (outDayRolled) *outDayRolled = true;
        }
        if (month != _lastMonth) {
            _lastMonthSec = _thisMonthSec;
            _thisMonthSec = 0;
            _lastMonth = month;
            changed = true;
            if (outMonthRolled) *outMonthRolled = true;
        }
        return changed;
    }

    // Reset accumulated runtime counters. Leaves _burnSessionStartMs untouched
    // so an ongoing flame still shows its true continuous duration.
    void reset(uint32_t nowMs) {
        _totalSec = 0;
        _todaySec = 0;
        _yesterdaySec = 0;
        _thisMonthSec = 0;
        _lastMonthSec = 0;
        _runtimeCheckpointMs = _burning ? nowMs : 0;
    }

    bool isBurning() const { return _burning; }

    uint32_t getCurrentBurnSec(uint32_t nowMs) const {
        if (!_burning) return 0;
        return (uint32_t)(nowMs - _burnSessionStartMs) / 1000UL;
    }

    uint32_t getUnflushedSec(uint32_t nowMs) const {
        if (!_burning) return 0;
        const uint32_t sec = (uint32_t)(nowMs - _runtimeCheckpointMs) / 1000UL;
        return (sec < MAX_DELTA_SEC) ? sec : 0UL;
    }

    uint32_t getTotalSec(uint32_t nowMs) const { return _totalSec + getUnflushedSec(nowMs); }
    uint32_t getTodaySec(uint32_t nowMs) const { return _todaySec + getUnflushedSec(nowMs); }
    uint32_t getThisMonthSec(uint32_t nowMs) const { return _thisMonthSec + getUnflushedSec(nowMs); }

    uint32_t storedTotalSec() const { return _totalSec; }
    uint32_t storedTodaySec() const { return _todaySec; }
    uint32_t yesterdaySec() const { return _yesterdaySec; }
    uint32_t storedThisMonthSec() const { return _thisMonthSec; }
    uint32_t lastMonthSec() const { return _lastMonthSec; }
    uint8_t lastDay() const { return _lastDay; }
    uint8_t lastMonth() const { return _lastMonth; }

private:
    bool _burning = false;
    uint32_t _burnSessionStartMs = 0;
    uint32_t _runtimeCheckpointMs = 0;
    uint32_t _totalSec = 0;
    uint32_t _todaySec = 0;
    uint32_t _yesterdaySec = 0;
    uint32_t _thisMonthSec = 0;
    uint32_t _lastMonthSec = 0;
    uint8_t _lastDay = 0;
    uint8_t _lastMonth = 0;
};

#endif // BOILER_RUNTIME_TRACKER_H
