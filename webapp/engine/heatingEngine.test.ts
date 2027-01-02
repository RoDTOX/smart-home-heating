import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAirQuality,
  computeBillingCycleM3,
  effectiveChartDuty,
  findBestAiringWindow,
  formatEtaRo,
  formatZoneStatusText,
} from './tpiMath';
import {
  addZone,
  applyConfigImport,
  buildAlgoResearchCsv,
  buildConfigExport,
  computeHeatUpEta,
  computeHumidityCompReduction,
  computePreHeatLeadMinutes,
  computeTpiBreakdown,
  computeTpiDuty,
  createInitialSystemState,
  evaluateFrostProtection,
  executeConsoleCommand,
  getOutdoorBand,
  recordGasMeterReading,
  removeZone,
  resolveScheduleTargetForZone,
  runZoneTpiLearningCycle,
  setBoardRelayCount,
  setZoneTarget,
  tickSystemState,
  toggleAwayMode,
  updateZoneConfig,
  validateNumericParam,
} from './heatingEngine';

test('TPI deficit rule (FR-47) demands 100% duty when error >= 0.4 C', () => {
  const res = computeTpiDuty(22.0, 22.5, 5.0, true, 12, 0.3);
  assert.equal(res.duty, 1.0);
  assert.equal(res.onMinutesPerHour, 60);
  assert.equal(res.demand, true);
});

test('TPI overshoot cut shuts off heating above target + hysteresis', () => {
  const res = computeTpiDuty(23.4, 23.0, 5.0, true, 15, 0.3);
  assert.equal(res.duty, 0);
  assert.equal(res.demand, false);
});

test('Frost protection (FR-16.1) activates below frostTemp and requires +1.5 C hysteresis to release', () => {
  assert.equal(evaluateFrostProtection(false, true, 11.9, 12.0), true);
  assert.equal(evaluateFrostProtection(true, true, 12.8, 12.0), true);
  assert.equal(evaluateFrostProtection(true, true, 13.5, 12.0), false);
});

test('HeatUpModel pre-heat lead time matches FR-48 bounds and weather-lost fallback', () => {
  assert.equal(computePreHeatLeadMinutes(5.0, true), 120);
  assert.equal(computePreHeatLeadMinutes(-5.0, true), 210);
  assert.equal(computePreHeatLeadMinutes(-20.0, true), 240);
  assert.equal(computePreHeatLeadMinutes(20.0, true), 45);
  assert.equal(computePreHeatLeadMinutes(0.0, false), 90);
});

test('HeatUpModel ETA returns La temperatură when at target', () => {
  const eta = computeHeatUpEta(
    { currentTemp: 23.1, targetTemp: 23.0, heatRateDegPerHour: 0.6, heatRateLearned: true },
    5.0,
  );
  assert.equal(eta.needed, false);
  assert.equal(eta.label, 'La temperatură');
});

test('ParamStore §6 range validation rejects out-of-range safety parameters', () => {
  assert.equal(validateNumericParam('interlockDelay', 180).ok, true);
  assert.equal(validateNumericParam('interlockDelay', 60).ok, false);
  assert.equal(validateNumericParam('overrun', 120).ok, false);
  assert.equal(validateNumericParam('frostTemp', 7.5).ok, false);
  assert.equal(validateNumericParam('frostTemp', 12.0).ok, true);
  assert.equal(validateNumericParam('windowThreshold', 0.1).ok, false);
  assert.equal(validateNumericParam('windowThreshold', 0.2).ok, true);
  assert.equal(validateNumericParam('windowThreshold', 0.3).ok, true);
  assert.equal(validateNumericParam('windowThreshold', 2.5).ok, false);
});

test('Away mode lowers all zone targets and can be reversed', () => {
  const s0 = createInitialSystemState();
  const noon = new Date('2026-11-25T12:00:00');
  const sAway = toggleAwayMode(s0, true, noon);
  assert.equal(sAway.schedule.away, true);
  assert.ok(sAway.zones.every((z) => z.targetTemp === 16.0));

  const sBack = toggleAwayMode(sAway, false, noon);
  assert.equal(sBack.schedule.away, false);
  assert.equal(sBack.zones[0].targetTemp, 23.0);
});

test('SafetySupervisor holds overrun valve open after boiler turns OFF', () => {
  let s = createInitialSystemState();
  // Boiler is currently ON with zone 3 open and burnSec = 420 (>= burnerMinRun 180)
  // Drop zone 3 target well below current temp so demand disappears
  s = setZoneTarget(s, 3, 20.0);
  s = tickSystemState(s, 5);
  assert.equal(s.boiler.on, false);
  assert.ok(s.boiler.overrunRemainingSec > 0);
  // Zone 3 valve must stay open during overrun heat dissipation (FR-3)
  assert.equal(s.zones[2].valveOpen, true);
});

test('Gas meter reading validates range and updates estimated index', () => {
  const s0 = createInitialSystemState();
  const bad = recordGasMeterReading(s0, -5);
  assert.equal(bad.ok, false);

  const ok = recordGasMeterReading(s0, 4820.125);
  assert.equal(ok.ok, true);
  assert.equal(ok.state.gas.lastReadingIndex, 4820.125);
  assert.equal(ok.state.gas.estimatedIndex, 4820.125);
  assert.equal(ok.state.gas.readings.length, s0.gas.readings.length + 1);
});

test('Config export/import round-trip applies valid fields and skips unknown/invalid', () => {
  const s0 = createInitialSystemState();
  const exported = buildConfigExport(s0);
  const modified = {
    ...exported,
    params: {
      ...exported.params,
      actuatorDelaySec: 240,
      freezeProtectionTemp: 4.0, // invalid (< 8.0)
      mysteryKey: 42, // unknown
    },
  };
  const res = applyConfigImport(s0, JSON.stringify(modified));
  assert.equal(res.ok, true);
  assert.equal(res.state.params.interlockDelay, 240);
  assert.equal(res.state.params.frostTemp, 12.0); // unchanged
  assert.ok(res.applied.includes('params.actuatorDelaySec'));
  assert.ok(res.skipped.some((x) => x.name === 'params.freezeProtectionTemp' && x.reason === 'invalid'));
  assert.ok(res.skipped.some((x) => x.name === 'params.mysteryKey' && x.reason === 'unknown'));
});

test('Virtual console CLI responds to HELP, STATUS, and AWAY commands', () => {
  const s0 = createInitialSystemState();
  const help = executeConsoleCommand(s0, 'HELP');
  assert.ok(help.lines.some((l) => l.includes('STATUS')));

  const away = executeConsoleCommand(s0, 'AWAY ON');
  assert.equal(away.state.schedule.away, true);
});

test('Multi-mode schedule resolves targets for 5+2, daily, 7days, constant, and away', () => {
  const s0 = createInitialSystemState();
  const wedEvening = new Date('2026-11-25T19:30:00'); // Wednesday
  const sunMorning = new Date('2026-11-29T09:00:00'); // Sunday

  // 5+2 mode: edit weekend P1 temp for zone 1
  const sched52 = {
    ...s0.schedule,
    mode: '5+2' as const,
    weekendMoments: s0.schedule.weekendMoments.map((m) =>
      m.id === 'P1' ? { ...m, temps: { ...m.temps, 1: 24.2 } } : m,
    ),
  };
  assert.equal(resolveScheduleTargetForZone(sched52, 1, sunMorning), 24.2);

  // daily mode
  const schedDaily = {
    ...s0.schedule,
    mode: 'daily' as const,
    dailyMoments: s0.schedule.dailyMoments.map((m) =>
      m.id === 'P3' ? { ...m, temps: { ...m.temps, 1: 23.7 } } : m,
    ),
  };
  assert.equal(resolveScheduleTargetForZone(schedDaily, 1, wedEvening), 23.7);

  // 7days mode (Wednesday = index 2)
  const sched7d = {
    ...s0.schedule,
    mode: '7days' as const,
    daysMoments: {
      ...s0.schedule.daysMoments,
      2: s0.schedule.daysMoments[2].map((m) =>
        m.id === 'P3' ? { ...m, temps: { ...m.temps, 1: 21.8 } } : m,
      ),
    },
  };
  assert.equal(resolveScheduleTargetForZone(sched7d, 1, wedEvening), 21.8);

  // constant 24/7 mode
  const schedConst = {
    ...s0.schedule,
    mode: 'constant' as const,
    constantTemps: { ...s0.schedule.constantTemps, 1: 22.4 },
  };
  assert.equal(resolveScheduleTargetForZone(schedConst, 1, wedEvening), 22.4);

  // away overrides any mode
  const schedAway = {
    ...schedConst,
    away: true,
    awayTemps: { ...schedConst.awayTemps, 1: 18.4 },
  };
  assert.equal(resolveScheduleTargetForZone(schedAway, 1, wedEvening), 18.4);
});

test('Dynamic zone configuration supports 2/4/6/8 relay boards and synchronizes schedule maps', () => {
  let s = createInitialSystemState();
  assert.equal(s.boardRelayCount, 4);
  assert.equal(s.zones.length, 3);

  // Add 4th zone (allowed on 4-relay board)
  const add4 = addZone(s);
  assert.equal(add4.ok, true);
  s = add4.state;
  assert.equal(s.zones.length, 4);
  assert.equal(s.schedule.constantTemps[4], 22.5);
  assert.equal(s.schedule.awayTemps[4], 16.0);

  // 5th zone rejected on 4-relay board
  const add5Blocked = addZone(s);
  assert.equal(add5Blocked.ok, false);

  // Switch to 8-relay board and add zones up to 6
  s = setBoardRelayCount(s, 8);
  assert.equal(s.boardRelayCount, 8);
  const add5 = addZone(s);
  assert.equal(add5.ok, true);
  s = add5.state;
  assert.equal(s.zones.length, 5);

  // Rename and calibrate 5th zone
  s = updateZoneConfig(s, 5, { name: 'Birou Etaj', tempOffset: 0.4, enabled: false });
  const z5 = s.zones.find((z) => z.id === 5);
  assert.ok(z5);
  assert.equal(z5.name, 'Birou Etaj');
  assert.equal(z5.tempOffset, 0.4);
  assert.equal(z5.enabled, false);

  // Remove 5th zone cleanly
  const rem = removeZone(s, 5);
  assert.equal(rem.ok, true);
  assert.equal(rem.state.zones.length, 4);
  assert.equal(rem.state.schedule.constantTemps[5], undefined);
  assert.equal(rem.state.algoHistory[5], undefined);
});

test('PB-158: relay-less monitor and bypass zones work on full 4-relay board and survive relay count changes', () => {
  let s = createInitialSystemState();
  // Occupy 4th relay
  const add4 = addZone(s);
  assert.equal(add4.ok, true);
  s = add4.state;
  assert.equal(s.zones.length, 4);

  // Add 5th zone as relay-less monitor zone
  const add5 = addZone(s, { allowRelayless: true });
  assert.equal(add5.ok, true);
  s = add5.state;
  const z5 = s.zones.find((z) => z.id === 5);
  assert.ok(z5);
  assert.equal(z5.relayPin, 0);
  assert.equal(z5.controlMode, 'monitor');
  assert.equal(z5.relayLabel, 'Monitorizare');

  // Switch 5th zone to bypass with pump enabled
  s = updateZoneConfig(s, 5, { name: 'Baie', controlMode: 'bypass', bypassNeedsPump: true, relayPin: 0 });
  const z5b = s.zones.find((z) => z.id === 5);
  assert.ok(z5b);
  assert.equal(z5b.controlMode, 'bypass');
  assert.equal(z5b.bypassNeedsPump, true);
  assert.equal(z5b.relayPin, 0);
  assert.equal(z5b.relayLabel, 'Bypass');

  // Changing board relay count preserves relay-less zone intact
  s = setBoardRelayCount(s, 2);
  const z5After = s.zones.find((z) => z.id === 5);
  assert.ok(z5After);
  assert.equal(z5After.relayPin, 0);
  assert.equal(z5After.controlMode, 'bypass');
  assert.equal(z5After.bypassNeedsPump, true);
});

test('TPI breakdown, humidity compensation, and 60-min learning cycle match ZoneController.cpp math', () => {
  const s0 = createInitialSystemState();
  // Humidity compensation (FR-71): 0 at <=60%, 0.25 at 70%, 0.5 at >=80%
  assert.equal(computeHumidityCompReduction(58), 0);
  assert.equal(computeHumidityCompReduction(70), 0.25);
  assert.equal(computeHumidityCompReduction(85), 0.5);

  // Breakdown checks P + I_eff + Meteo + gated D (negative D gated OFF when err >= 0.15 C)
  const bdGated = computeTpiBreakdown(22.8, 23.0, 5.0, true, -5.0, 0.3, 6.0);
  assert.equal(bdGated.errorC, 0.2);
  assert.equal(bdGated.pTermPct, 13.3);
  assert.equal(bdGated.weatherCompPct, 15.0);
  assert.equal(bdGated.iTermPct, 6.0);
  assert.equal(bdGated.baseDutyPct, 0);
  assert.equal(bdGated.deficitRule, false);
  assert.equal(bdGated.overshootCut, false);

  // Near target (err = 0.10 C < 0.15 C): negative D braking engages
  const bdNear = computeTpiBreakdown(22.9, 23.0, 5.0, true, -5.0, 0.3, 6.0);
  assert.equal(bdNear.baseDutyPct, -5.0);

  // Deficit hysteresis: holds 100% duty at err = 0.25 C when already in deficit
  const bdHyst = computeTpiBreakdown(22.75, 23.0, 5.0, true, -10.0, 0.3, 0, true);
  assert.equal(bdHyst.deficitRule, true);
  assert.equal(bdHyst.totalDutyPct, 100);

  // Above target + 0.15 C: BOTH Meteo and I fade to 0%
  const bdAbove = computeTpiBreakdown(23.15, 23.0, -5.0, true, 0, 0.3, 18.0);
  assert.equal(bdAbove.weatherCompPct, 0);
  assert.equal(bdAbove.iTermPct, 0);
  assert.equal(bdAbove.totalDutyPct, 0);

  // Run one 60-min learning cycle for zone 3 (22.8 C -> target 23.5 C, error = +0.7 C, outdoor = 5.2 C -> band 4)
  const band = getOutdoorBand(s0.weather.temp);
  const prevHist = s0.algoHistory[3];
  assert.ok(prevHist);
  const prevLearned = prevHist.learnedBands[band];
  const prevSamples = prevHist.bandSamples[band];

  const res = runZoneTpiLearningCycle(s0, 3);
  assert.ok(res.point);
  // KI = 0.05 -> delta = +0.7 * 5% = +3.5%
  assert.equal(res.point.errorC, 0.7);
  assert.equal(res.point.deltaLearnedPct, 3.5);
  assert.equal(res.point.learnedAfterPct, Math.round((prevLearned + 3.5) * 10) / 10);
  assert.equal(res.state.algoHistory[3].bandSamples[band], prevSamples + 1);
  assert.equal(res.state.zones.find((z) => z.id === 3)?.learnedDuty, res.point.learnedAfterPct);

  // CSV export includes header + all cycles
  const csv = buildAlgoResearchCsv(res.state, 3);
  const lines = csv.split('\n');
  assert.equal(lines.length, res.state.algoHistory[3].cycles.length + 1);
  assert.ok(lines[0].startsWith('cycle_id,label,zone,band_idx'));
});

test('computeHeatUpEta uses observed 24h heating slope and detects stagnation when heatRateDegPerHour is 0', () => {
  // Real winter floor-heating curve: rose +0.15 C/h over 4h at 100% duty, then flat for 2h
  const history24h = [
    { temp: 21.5, valve: 1 },
    { temp: 21.65, valve: 1 },
    { temp: 21.8, valve: 1 },
    { temp: 21.95, valve: 1 },
    { temp: 22.1, valve: 1 },
    { temp: 22.1, valve: 1 },
    { temp: 22.1, valve: 1 },
  ];
  const eta = computeHeatUpEta(
    { currentTemp: 22.1, targetTemp: 22.5, heatRateDegPerHour: 0, heatRateLearned: false, history24h },
    3.7,
  );
  assert.equal(eta.needed, true);
  assert.equal(eta.hasRate, true);
  assert.equal(eta.stagnating, true);
  // 0.4 C / 0.15 C/h = 160 min (~2 h 40 min), NOT stuck at 96 min (0.25 C/h floor)
  assert.equal(eta.minutes, 160);
  assert.equal(eta.label, '~2 h 40 min până la țintă');
});

test('PB-154: ETA ignores trailing partial hour, resists midday recovery outliers, adapts to recalibration, and rounds cleanly', () => {
  // Real Olari16 Z1 24h curve: midday recovery outlier (18.28 -> 20.05 = +1.77 C/h), flat stall 18->19, slow evening climb
  const completedHistory = [
    { temp: 18.28, valve: 1 },
    { temp: 20.05, valve: 1 },
    { temp: 20.51, valve: 1 },
    { temp: 20.94, valve: 1 },
    { temp: 21.21, valve: 1 },
    { temp: 21.52, valve: 1 },
    { temp: 21.52, valve: 1 }, // stalled hour at 100% duty
    { temp: 21.78, valve: 1 }, // +0.26
    { temp: 21.97, valve: 1 }, // +0.19
    { temp: 22.12, valve: 1 }, // +0.15
  ];

  const base = computeHeatUpEta(
    { currentTemp: 22.2, targetTemp: 22.5, heatRateDegPerHour: 0, heatRateLearned: false, history24h: completedHistory },
    0.4,
  );
  // Weighted median over last 6 completed transitions [0, 0.15, 0.19, 0.26, 0.27, 0.31] is 0.19 C/h -> ~95 min (NOT ~43 min!)
  assert.equal(base.needed, true);
  assert.equal(base.hasRate, true);
  assert.ok(base.minutes >= 80 && base.minutes <= 120, `Expected realistic 80..120 min, got ${base.minutes}`);

  // Appending incomplete current hour (15 min or 25 min elapsed) must produce IDENTICAL ETA (zero jump at top of hour)
  const partial15 = [...completedHistory, { temp: 22.2, valve: 0.25, isPartialHour: true, elapsedMinutes: 15 }];
  const partial25 = [...completedHistory, { temp: 22.2, valve: 0.42, isPartialHour: true, elapsedMinutes: 25 }];
  assert.equal(
    computeHeatUpEta({ currentTemp: 22.2, targetTemp: 22.5, heatRateDegPerHour: 0, heatRateLearned: false, history24h: partial15 }, 0.4).minutes,
    base.minutes,
  );
  assert.equal(
    computeHeatUpEta({ currentTemp: 22.2, targetTemp: 22.5, heatRateDegPerHour: 0, heatRateLearned: false, history24h: partial25 }, 0.4).minutes,
    base.minutes,
  );

  // Fast adaptation after manifold/boiler recalibration (3 faster completed hours: +0.32, +0.35, +0.34 C/h)
  const recalibrated = [
    ...completedHistory,
    { temp: 22.44, valve: 1 },
    { temp: 22.79, valve: 1 },
    { temp: 23.13, valve: 1 },
  ];
  const adapted = computeHeatUpEta(
    { currentTemp: 23.13, targetTemp: 23.43, heatRateDegPerHour: 0, heatRateLearned: false, history24h: recalibrated },
    0.4,
  );
  assert.ok(adapted.minutes >= 45 && adapted.minutes <= 60, `Expected ~50-55 min after recalibration, got ${adapted.minutes}`);

  // formatEtaRo rounds to 5-min steps >= 20 min, exact below 20 min
  assert.equal(formatEtaRo(12), '~12 min');
  assert.equal(formatEtaRo(43), '~45 min');
  assert.equal(formatEtaRo(94), '~1 h 35 min');
  assert.equal(formatEtaRo(160), '~2 h 40 min');
});

test('effectiveChartDuty normalizes partial-hour duty to elapsed time without artificial cliff (PB-155)', () => {
  // Partial hour: rate is minutesOn / elapsedMinutes
  assert.equal(effectiveChartDuty(0.25, true, 15, 15), 1.0);
  assert.ok(Math.abs(effectiveChartDuty(5 / 60, true, 5, 15) - 1 / 3) < 1e-9);
  assert.equal(effectiveChartDuty(0, true, 0, 15), 0);
  // Clamps out-of-range values
  assert.equal(effectiveChartDuty(0.25, true, 20, 15), 1.0);
  assert.equal(effectiveChartDuty(0.25, true, -2, 15), 0);
  // Completed hour preserves raw duty
  assert.equal(effectiveChartDuty(0.42, false, 25, 60), 0.42);
  assert.equal(effectiveChartDuty(1.5, false), 1.0);
  assert.equal(effectiveChartDuty(-0.2, false), 0);
  // Missing or zero elapsedMinutes falls back to clamped raw duty
  assert.equal(effectiveChartDuty(0.25, true, 15, 0), 0.25);
  assert.equal(effectiveChartDuty(0.25, true, 15, undefined), 0.25);
  assert.equal(effectiveChartDuty(0.25, true, undefined, 15), 0.25);
});

test('formatZoneStatusText produces non-redundant target-aware Romanian labels (PB-156)', () => {
  const base = {
    stale: false,
    enabled: true,
    frostActive: false,
    sensorOnline: true,
    sensorAcquiring: false,
    windowOpen: false,
    windowDetected: false,
    windowRemainingLabel: '12:34',
    isActivelyHeating: true,
    isWaitingBoiler: false,
    isPassiveTpi: false,
    noEffectActive: false,
    dutyPct: 100,
    delta: 0.3,
    targetTemp: 22.5,
    eta: { needed: true, minutes: 180, label: '~3 h până la țintă', stagnating: false },
    remOnMin: 15,
    waitMin: null,
  };

  assert.equal(formatZoneStatusText(base), 'Încălzește → 22.5° · în ~3 h');
  assert.equal(
    formatZoneStatusText({ ...base, dutyPct: 60, eta: { ...base.eta, minutes: 50 } }),
    'Încălzește → 22.5° · în ~50 min',
  );
  assert.equal(
    formatZoneStatusText({ ...base, eta: { ...base.eta, stagnating: true } }),
    'Încălzește lent → 22.5° (în ~3 h)',
  );
  assert.equal(
    formatZoneStatusText({ ...base, enabled: false, isBypass: true, boilerOn: true }),
    'Circuit direct · primește căldură',
  );
  assert.equal(
    formatZoneStatusText({ ...base, enabled: false, isBypass: true, boilerOn: false }),
    'Circuit direct · pasiv',
  );
  assert.equal(
    formatZoneStatusText({ ...base, enabled: false, isBypass: false, boilerOn: true }),
    'Dezactivată',
  );
  assert.equal(
    formatZoneStatusText({ ...base, dutyPct: 27, delta: 0.0, eta: { ...base.eta, needed: false } }),
    'Menținere 22.5° · 27%',
  );
  assert.equal(
    formatZoneStatusText({ ...base, isActivelyHeating: false, isPassiveTpi: true, dutyPct: 31, waitMin: 12 }),
    'Țintă 22.5° · pauză inerție (31%)',
  );
  assert.equal(
    formatZoneStatusText({ ...base, isWaitingBoiler: true, dutyPct: 31 }),
    'Țintă 22.5° · cerere 31%',
  );
  assert.equal(
    formatZoneStatusText({ ...base, isWaitingBoiler: true, noEffectActive: true, dutyPct: 20 }),
    'Fail-safe 20% · → 22.5°',
  );
  assert.equal(
    formatZoneStatusText({ ...base, windowOpen: true }),
    'Geam deschis · 12:34',
  );
  assert.equal(
    formatZoneStatusText({ ...base, isActivelyHeating: false, delta: 0, windowDetected: true }),
    'Alertă geam · pauză în 12:34',
  );
  assert.equal(
    formatZoneStatusText({ ...base, isActivelyHeating: false, delta: 0 }),
    'La țintă · 22.5°',
  );
  assert.equal(
    formatZoneStatusText({ ...base, sensorOnline: false, sensorAcquiring: true }),
    'Caută senzor…',
  );
});

test('classifyAirQuality uses official US EPA AQI breakpoints with PM2.5 escalation', () => {
  assert.deepEqual(
    {
      level: classifyAirQuality({ usAqi: 32, pm25: 7.5 }).level,
      avoidAiring: classifyAirQuality({ usAqi: 32, pm25: 7.5 }).avoidAiring,
    },
    { level: 'good', avoidAiring: false },
  );
  assert.equal(classifyAirQuality({ usAqi: 78, pm25: 22 }).level, 'moderate');
  assert.equal(classifyAirQuality({ usAqi: 78, pm25: 22 }).avoidAiring, false);
  const smokeSpike = classifyAirQuality({ usAqi: 130, pm25: 56.0 });
  assert.equal(smokeSpike.level, 'unhealthy');
  assert.equal(smokeSpike.avoidAiring, true);
  assert.equal(classifyAirQuality({ usAqi: 130, pm25: 43.5 }).level, 'sensitive');
  assert.equal(classifyAirQuality({ usAqi: 130, pm25: 43.5 }).avoidAiring, true);
  assert.equal(classifyAirQuality({ usAqi: 320, pm25: 260 }).level, 'hazardous');
});

test('findBestAiringWindow picks cleanest upcoming future hour using US AQI only when polluted', () => {
  const hourly = [
    { label: '06:00', dayTag: 'Azi' as const, isNow: false, isFuture: false, aqi: 40, pm25: 10 },
    { label: '09:00', dayTag: 'Azi' as const, isNow: true, isFuture: false, aqi: 130, pm25: 55 },
    { label: '11:00', dayTag: 'Azi' as const, isNow: false, isFuture: true, aqi: 105, pm25: 38 },
    { label: '15:00', dayTag: 'Azi' as const, isNow: false, isFuture: true, aqi: 68, pm25: 21 },
    { label: '22:00', dayTag: 'Azi' as const, isNow: false, isFuture: true, aqi: 140, pm25: 60 },
  ];
  assert.deepEqual(findBestAiringWindow(hourly, 130, 55), { label: '15:00', aqi: 68 });
  assert.equal(findBestAiringWindow(hourly, 38, 9), undefined);
  assert.equal(
    findBestAiringWindow(
      [
        { label: '08:00', isNow: false, isFuture: false, aqi: 40 },
        { label: '09:00', isNow: true, isFuture: false, aqi: 130 },
        { label: '10:00', isNow: false, isFuture: true, aqi: 122 },
      ],
      130,
      55,
    ),
    undefined,
  );
});

test('computeBillingCycleM3 interpolates across billingDay even with no reading after reset (PB-156)', () => {
  const nowMs = new Date(2027, 0, 25, 12, 0, 0).getTime(); // 25 Jan 2027 12:00
  const jan1 = Math.floor(new Date(2027, 0, 1, 0, 0, 0).getTime() / 1000);
  const jan20 = Math.floor(new Date(2027, 0, 20, 0, 0, 0).getTime() / 1000);

  // billingDay=1 returns monthM3 directly
  assert.equal(
    computeBillingCycleM3({ monthM3: 42.5, readings: [], estimatedIndex: 100, dailyHistory: [] }, 1, nowMs),
    42.5,
  );

  // Straddling readings (Jan 1 = 100, Jan 20 = 119 -> 1 m³/day, startEpoch Jan 15 = 114, est 124 -> 10.0 m³)
  const straddle = computeBillingCycleM3(
    {
      monthM3: 24,
      readings: [
        { time: jan1, index: 100, runtimeSec: 0 },
        { time: jan20, index: 119, runtimeSec: 0 },
      ],
      estimatedIndex: 124,
      dailyHistory: [],
    },
    15,
    nowMs,
  );
  assert.equal(straddle, 10);

  // ONLY reading BEFORE startEpoch (Jan 1 = 100, est Jan 25 12:00 = 124.5 -> 1 m³/day, start Jan 15 = 114 -> 10.5 m³)
  const beforeOnly = computeBillingCycleM3(
    {
      monthM3: 24.5,
      readings: [{ time: jan1, index: 100, runtimeSec: 0 }],
      estimatedIndex: 124.5,
      dailyHistory: [{ dayLabel: 'Azi', m3: 1.0, outdoorAvg: 2 }],
    },
    15,
    nowMs,
  );
  assert.equal(beforeOnly, 10.5);

  // Fallback to dailyHistory sum when no readings exist
  const fallback = computeBillingCycleM3(
    {
      monthM3: 0,
      readings: [],
      estimatedIndex: null,
      dailyHistory: [
        { dayLabel: 'Ieri', m3: 1.5, outdoorAvg: 2 },
        { dayLabel: 'Azi', m3: 2.25, outdoorAvg: 2 },
      ],
    },
    15,
    nowMs,
  );
  assert.equal(fallback, 3.75);
});
