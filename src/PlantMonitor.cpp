#include "PlantMonitor.h"
#include <string.h>

#ifdef ARDUINO
#include <Arduino.h>
#include "ThermalZoneManager.h"
#include "BoilerRadioTrigger.h"
#include "DiagnosticEngine.h"
#include "ParamStore.h"
#include "EventLog.h"
#endif

PlantMonitor plantMonitor;

PlantMonitor::PlantMonitor()
    : _boilerNotHeating(false), _misdirectionDetected(false), _boilerDemandingSinceMs(0), _boilerResendAttempted(false), _lastCheckMs(0) {
    memset(_zones, 0, sizeof(_zones));
}

void PlantMonitor::begin(uint32_t now) {
    memset(_zones, 0, sizeof(_zones));
    _boilerNotHeating = false;
    _misdirectionDetected = false;
    _boilerDemandingSinceMs = 0;
    _boilerResendAttempted = false;
    _lastCheckMs = now;
}

uint32_t PlantMonitor::effectiveNoEffectTimeMs(bool isFloor, uint32_t configuredNoEffectTimeMs) {
    // For underfloor heating, slab thermal inertia requires 6 h before concluding no effect (PB-159).
    return isFloor
        ? (configuredNoEffectTimeMs >= 21600000UL ? configuredNoEffectTimeMs : 21600000UL) // 6 hours for floor
        : (configuredNoEffectTimeMs >= 2700000UL ? configuredNoEffectTimeMs : 2700000UL);  // 45 min for radiators
}

PlantMonitor::ZoneEvalResult PlantMonitor::evaluateZone(
    size_t zoneIndex, uint32_t now, bool enabled, bool sensorValid,
    float curTemp, float target, bool valveOpen, float duty,
    bool isFloor, float overheatMargin, uint32_t overheatTimeMs,
    float noEffectDutyMin, uint32_t noEffectTimeMs, float noEffectRiseMin,
    bool boilerOn, bool windowActive) {
    ZoneEvalResult res;
    if (zoneIndex >= MAX_ZONES) return res;

    ZoneTracking& tr = _zones[zoneIndex];
    if (!enabled || !sensorValid) {
        tr.closedSinceMs = 0;
        tr.highDutySinceMs = 0;
        tr.highDutyMinTemp = 0.0f;
        return res;
    }

    // --- 1. FR-56: Zone Overheat Check (Boiler ON, valve closed, temp > target + margin, and rising >= 0.6 C to ignore passive transit-pipe drift) ---
    if (boilerOn && !valveOpen && curTemp > (target + overheatMargin)) {
        if (tr.closedSinceMs == 0) {
            tr.closedSinceMs = now;
            tr.closedStartTemp = curTemp;
        } else if (now - tr.closedSinceMs >= overheatTimeMs) {
            if (curTemp >= tr.closedStartTemp + 0.595f) {
                if (tr.overheatDetectedMs == 0) {
                    tr.overheatDetectedMs = now;
                    res.raiseOverheat = true;
                }
            }
        }
    } else {
        tr.closedSinceMs = 0;
        if (tr.overheatDetectedMs != 0 && curTemp <= target) {
            tr.overheatDetectedMs = 0;
            res.clearOverheat = true;
        }
    }

    // --- 2. FR-57: Zone No Effect Check (Duty >= noEffectDuty, time >= effectiveNoEffectTime, rise from trough < noEffectRise) ---
    // PB-159: Reset tracking during open-window airing and evaluate rise against the window trough
    // so rapid recovery after airing (e.g. 19.3 -> 22.0 C) never triggers a false DTC-202.
    uint32_t effTimeMs = effectiveNoEffectTimeMs(isFloor, noEffectTimeMs);
    if (windowActive) {
        tr.highDutySinceMs = 0;
        res.demandActive = false;
        res.zoneStagnant = false;
    } else if (duty >= noEffectDutyMin) {
        res.demandActive = true;

        if (tr.highDutySinceMs == 0) {
            tr.highDutySinceMs = now;
            tr.highDutyStartTemp = curTemp;
            tr.highDutyMinTemp = curTemp;
            res.zoneStagnant = false;
        } else {
            if (curTemp < tr.highDutyMinTemp) {
                tr.highDutyMinTemp = curTemp;
            }
            if (now - tr.highDutySinceMs >= effTimeMs) {
                float rise = curTemp - tr.highDutyMinTemp;
                if (rise < noEffectRiseMin) {
                    if (tr.noEffectDetectedMs == 0) {
                        tr.noEffectDetectedMs = now;
                        res.raiseNoEffect = true;
                    }
                    res.zoneStagnant = true;
                } else {
                    // Healthy rise confirmed: advance sliding window so later stagnation is still detected
                    tr.highDutySinceMs = now;
                    tr.highDutyStartTemp = curTemp;
                    tr.highDutyMinTemp = curTemp;
                    if (tr.noEffectDetectedMs != 0) {
                        tr.noEffectDetectedMs = 0;
                        res.clearNoEffect = true;
                    }
                    res.zoneStagnant = false;
                }
            } else {
                res.zoneStagnant = false;
            }
        }
    } else {
        tr.highDutySinceMs = 0;
        if (tr.noEffectDetectedMs != 0) {
            static constexpr uint32_t NO_EFFECT_RETRY_MS = 6UL * 3600UL * 1000UL; // 6h auto re-evaluation
            if (curTemp >= tr.highDutyMinTemp + noEffectRiseMin || (now - tr.noEffectDetectedMs >= NO_EFFECT_RETRY_MS)) {
                tr.noEffectDetectedMs = 0;
                res.clearNoEffect = true;
            }
        }
    }

    return res;
}

bool PlantMonitor::evaluateMisdirectionZone(
    size_t zoneIndex, uint32_t now, bool boilerOn, bool anyDemandingStagnant,
    bool enabled, bool sensorValid, bool valveOpen,
    float curTemp, float target, uint32_t holdMs, float riseMin) {
    if (zoneIndex >= MAX_ZONES) return false;

    ZoneTracking& tr = _zones[zoneIndex];
    if (!enabled || !sensorValid || valveOpen) {
        tr.misdirSinceMs = 0;
        if (tr.misdirActive && (!enabled || valveOpen || curTemp <= target)) {
            tr.misdirActive = false;
        }
        return tr.misdirActive;
    }

    if (boilerOn && anyDemandingStagnant && curTemp >= target + 1.5f) {
        if (tr.misdirSinceMs == 0) {
            tr.misdirSinceMs = now;
            tr.misdirStartTemp = curTemp;
        } else if (now - tr.misdirSinceMs >= holdMs && (curTemp - tr.misdirStartTemp) >= (riseMin - 0.005f)) {
            tr.misdirActive = true;
        }
    } else {
        tr.misdirSinceMs = 0;
        // Clear hysteresis: hold active state until boiler turns OFF or zone cools to target
        if (tr.misdirActive && (!boilerOn || curTemp <= target)) {
            tr.misdirActive = false;
        }
    }
    return tr.misdirActive;
}

void PlantMonitor::update(uint32_t now) {
    // Run evaluation every 5 seconds (lightweight observer, <= 2 ms)
    if (now - _lastCheckMs < 5000) return;
    _lastCheckMs = now;

#ifdef ARDUINO
    size_t zoneCount = thermalZones.getZoneCount();
    if (zoneCount > MAX_ZONES) zoneCount = MAX_ZONES;

    const bool boilerOn = boilerRadio.isLastCommandOn();
    float overheatMargin = paramStore.getf(Param::OverheatMargin);
    uint32_t overheatTimeMs = (uint32_t)paramStore.get(Param::OverheatTime) * 60UL * 1000UL;

    float noEffectDutyMin = (float)paramStore.get(Param::NoEffectDuty) / 100.0f;
    uint32_t noEffectTimeMs = (uint32_t)paramStore.get(Param::NoEffectTime) * 3600UL * 1000UL;
    float noEffectRiseMin = paramStore.getf(Param::NoEffectRise);

    ZoneEvalResult evs[MAX_ZONES];
    bool anyDemandActive = false;
    bool allDemandingZonesStagnant = true;
    bool anyZoneStagnant = false;
    size_t demandingCount = 0;

    for (size_t i = 0; i < zoneCount; i++) {
        const auto& cfg = thermalZones.getConfig(i);
        const auto& st = thermalZones.getStatus(i);

        // Passive monitor zones have no actuator or heating demand: clear any stale thermal DTCs
        if (cfg.controlMode == ZONE_CTRL_MONITOR) {
            diagEngine.clearDtc(Dtc::ERR_ZONE_OVERHEAT, i + 1);
            diagEngine.clearDtc(Dtc::ERR_ZONE_NO_EFFECT, i + 1);
            evs[i] = ZoneEvalResult{};
            continue;
        }

        const bool isBypass = (cfg.controlMode == ZONE_CTRL_BYPASS);
        const bool effectiveValveEngaged = isBypass ? st.demand : st.relayEngaged;

        evs[i] = evaluateZone(
            i, now, cfg.enabled, st.sensorValid,
            st.currentTemp, thermalZones.getEffectiveTargetTemp(i), effectiveValveEngaged, thermalZones.getDuty(i),
            cfg.heatingType == HEATING_TYPE_FLOOR, overheatMargin, overheatTimeMs,
            noEffectDutyMin, noEffectTimeMs, noEffectRiseMin, boilerOn,
            thermalZones.isWindowDetected(i) || thermalZones.isWindowPauseActive(i));

        // Suppress DTC-203 overheat-with-closed-valve on always-open bypass loops
        if (evs[i].raiseOverheat && !isBypass) {
            char ff[80];
            snprintf(ff, sizeof(ff), "%s: %.1f/%.1fC, duty %.0f%%, vana %s, centrala %s",
                     cfg.name, st.currentTemp, thermalZones.getEffectiveTargetTemp(i),
                     thermalZones.getDuty(i) * 100.0f,
                     st.relayEngaged ? "ON" : "OFF",
                     boilerOn ? "ON" : "OFF");
            diagEngine.raiseDtc(Dtc::ERR_ZONE_OVERHEAT, "Zone overheat with closed valve", SEV_ERROR, i + 1, ff);
        }
        if ((evs[i].clearOverheat || isBypass) && !_zones[i].misdirActive) {
            diagEngine.clearDtc(Dtc::ERR_ZONE_OVERHEAT, i + 1);
        }
        if (evs[i].clearNoEffect) diagEngine.clearDtc(Dtc::ERR_ZONE_NO_EFFECT, i + 1);
        if (evs[i].demandActive) {
            anyDemandActive = true;
            demandingCount++;
            if (evs[i].zoneStagnant) anyZoneStagnant = true;
            else allDemandingZonesStagnant = false;
        }
    }

    // --- 3. FR-57: Boiler Not Heating Check (global fault only when >= 2 demanding zones stagnate;
    // single stagnant zone stays DTC-202 on that specific zone so the user always sees which room failed) ---
    if (anyDemandActive && demandingCount >= 2 && boilerOn) {
        if (_boilerDemandingSinceMs == 0) {
            _boilerDemandingSinceMs = now;
            _boilerResendAttempted = false;
        } else {
            uint32_t elapsed = now - _boilerDemandingSinceMs;
            bool hasFloorDemand = false;
            for (size_t z = 0; z < zoneCount; z++) {
                if (thermalZones.getConfig(z).enabled && thermalZones.getDuty(z) >= noEffectDutyMin) {
                    if (thermalZones.getConfig(z).heatingType == HEATING_TYPE_FLOOR) {
                        hasFloorDemand = true;
                        break;
                    }
                }
            }
            uint32_t resendWaitMs = hasFloorDemand ? (5UL * 3600UL * 1000UL) : (20UL * 60UL * 1000UL);
            uint32_t dtcWaitMs = hasFloorDemand ? (21600000UL) : (45UL * 60UL * 1000UL);

            if (elapsed >= resendWaitMs && !_boilerResendAttempted) {
                if (allDemandingZonesStagnant) {
                    boilerRadio.sendBoilerOn(false, RS_DEMAND);
                    _boilerResendAttempted = true;
                }
            } else if (elapsed >= dtcWaitMs && _boilerResendAttempted) {
                if (allDemandingZonesStagnant && !_boilerNotHeating) {
                    _boilerNotHeating = true;
                    char ff[80];
                    snprintf(ff, sizeof(ff), "Zone active %u, centrala ON de %lus",
                             (unsigned)demandingCount, (unsigned long)(elapsed / 1000UL));
                    diagEngine.raiseDtc(Dtc::ERR_BOILER_NOT_HEATING, "Boiler not heating under demand", SEV_CRITICAL, 0, ff);
                    // Suppress redundant per-zone DTC-202 when global boiler/TX failure explains all stagnant zones
                    diagEngine.clearDtc(Dtc::ERR_ZONE_NO_EFFECT, 0);
                }
            }
        }
    } else {
        _boilerDemandingSinceMs = 0;
        _boilerResendAttempted = false;
        if (_boilerNotHeating) {
            _boilerNotHeating = false;
            diagEngine.clearDtc(Dtc::ERR_BOILER_NOT_HEATING, 0);
        }
    }

    // Raise per-zone DTC-202 only when global boiler fault is NOT active
    if (!_boilerNotHeating) {
        for (size_t i = 0; i < zoneCount; i++) {
            if (evs[i].raiseNoEffect) {
                const auto& cfg = thermalZones.getConfig(i);
                const auto& st = thermalZones.getStatus(i);
                char ff[80];
                snprintf(ff, sizeof(ff), "%s: %.1f/%.1fC, duty %.0f%%, vana %s, centrala %s",
                         cfg.name, st.currentTemp, thermalZones.getEffectiveTargetTemp(i),
                         thermalZones.getDuty(i) * 100.0f,
                         st.relayEngaged ? "ON" : "OFF",
                         boilerOn ? "ON" : "OFF");
                diagEngine.raiseDtc(Dtc::ERR_ZONE_NO_EFFECT, "Zone heating without effect", SEV_ERROR, i + 1, ff);
            }
        }
    }

    // --- 4. FR-56 / FR-57 (PB-125): Cross-Zone Heat Misdirection Check (per-zone with hysteresis & rise check) ---
    bool anyMisdirActive = false;
    for (size_t u = 0; u < zoneCount; u++) {
        const auto& cfgU = thermalZones.getConfig(u);
        const auto& stU = thermalZones.getStatus(u);
        float targetU = thermalZones.getEffectiveTargetTemp(u);
        bool wasMisdir = _zones[u].misdirActive;
        bool nowMisdir = evaluateMisdirectionZone(
            u, now, boilerOn, anyZoneStagnant,
            cfgU.enabled, stU.sensorValid, stU.relayEngaged,
            stU.currentTemp, targetU);
        if (nowMisdir) anyMisdirActive = true;

        if (!wasMisdir && nowMisdir) {
            char ff[80];
            snprintf(ff, sizeof(ff), "%s: %.1f/%.1fC, vana OFF, centrala ON",
                     cfgU.name, stU.currentTemp, targetU);
            diagEngine.raiseDtc(Dtc::ERR_ZONE_OVERHEAT, "Cross-zone misdirection / inverted circuit", SEV_ERROR, u + 1, ff);
        } else if (wasMisdir && !nowMisdir && !isZoneOverheating(u)) {
            diagEngine.clearDtc(Dtc::ERR_ZONE_OVERHEAT, u + 1);
        }
    }
    _misdirectionDetected = anyMisdirActive;
#endif
}

bool PlantMonitor::isZoneOverheating(size_t zoneIndex) const {
    if (zoneIndex >= MAX_ZONES) return false;
    return _zones[zoneIndex].overheatDetectedMs != 0;
}

bool PlantMonitor::isZoneNoEffect(size_t zoneIndex) const {
    if (zoneIndex >= MAX_ZONES) return false;
    return _zones[zoneIndex].noEffectDetectedMs != 0;
}
