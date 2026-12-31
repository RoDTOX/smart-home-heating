import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASSISTANT_TOOL_DECLARATIONS,
  buildSystemSnapshot,
  computeTpiDiagnostic,
  executeAssistantTool,
  resolveZone,
  type AssistantToolContext,
} from './assistantTools';
import { createInitialSystemState, executeConsoleCommand } from './heatingEngine';
import type { HeatingSystemState, SystemParams } from './types';

function makeContext(initial?: HeatingSystemState, liveMode = false) {
  let state = initial ?? createInitialSystemState();
  const calls: Array<{ fn: string; args: unknown[] }> = [];

  const ctx: AssistantToolContext = {
    getState: () => state,
    liveMode,
    liveFw: liveMode ? '1.12.0 (abc123)' : null,
    onSetZoneTarget: (zoneId, targetC) => {
      calls.push({ fn: 'setZoneTarget', args: [zoneId, targetC] });
      state = {
        ...state,
        zones: state.zones.map((z) => (z.id === zoneId ? { ...z, targetTemp: targetC } : z)),
      };
    },
    onClearZoneBoost: (zoneId) => {
      calls.push({ fn: 'clearZoneBoost', args: [zoneId] });
    },
    onSetAwayMode: (enabled, tempC, hoursUntilReturn) => {
      calls.push({ fn: 'setAwayMode', args: [enabled, tempC, hoursUntilReturn] });
    },
    onResumeWindow: (zoneId) => {
      calls.push({ fn: 'resumeWindow', args: [zoneId] });
    },
    onSetScheduleFlag: (flag, value) => {
      calls.push({ fn: 'setScheduleFlag', args: [flag, value] });
    },
    onUpdateParam: (key: keyof SystemParams, value: number | boolean) => {
      calls.push({ fn: 'updateParam', args: [key, value] });
      state = { ...state, params: { ...state.params, [key]: value } };
      return { ok: true };
    },
    onRunConsoleCommand: (cmd) => {
      calls.push({ fn: 'runConsoleCommand', args: [cmd] });
      const res = executeConsoleCommand(state, cmd);
      state = res.state;
      return res.lines;
    },
    onNavigateView: (view, expandZoneId) => {
      calls.push({ fn: 'navigateView', args: [view, expandZoneId] });
    },
    onInjectWindow: (zoneId, open) => {
      calls.push({ fn: 'injectWindow', args: [zoneId, open] });
    },
    onInjectSensorFault: (zoneId, online) => {
      calls.push({ fn: 'injectSensorFault', args: [zoneId, online] });
    },
    onInjectFrostTest: (zoneId) => {
      calls.push({ fn: 'injectFrostTest', args: [zoneId] });
    },
  };

  return { ctx, calls, getState: () => state };
}

test('ASSISTANT_TOOL_DECLARATIONS defines unique valid tool schemas', () => {
  const names = new Set<string>();
  for (const decl of ASSISTANT_TOOL_DECLARATIONS) {
    assert.ok(decl.name.length > 0);
    assert.ok(!names.has(decl.name), `Duplicate tool name: ${decl.name}`);
    names.add(decl.name);
    assert.equal(decl.parameters.type, 'OBJECT');
  }
  assert.ok(names.has('get_system_status'));
  assert.ok(names.has('get_tpi_diagnostics'));
  assert.ok(names.has('set_zone_target'));
  assert.ok(names.has('update_system_param'));
});

test('resolveZone matches numeric IDs, short names, full names, and Romanian/English aliases', () => {
  const state = createInitialSystemState();
  assert.equal(resolveZone(state.zones, 1)?.id, 1);
  assert.equal(resolveZone(state.zones, 'Z3')?.id, 3);
  assert.equal(resolveZone(state.zones, 'living')?.id, 1);
  assert.equal(resolveZone(state.zones, 'copii')?.id, 2);
  assert.equal(resolveZone(state.zones, 'Kids')?.id, 2);
  assert.equal(resolveZone(state.zones, 'Adults')?.id, 3);
  assert.equal(resolveZone(state.zones, 'dormitor matrimonial')?.id, 3);
  assert.equal(resolveZone(state.zones, 'inexistent'), null);
});

test('computeTpiDiagnostic flags MIN_ON_MS 16.7% cliff and steady-state droop when T_eff > 3.9°C', () => {
  const state = createInitialSystemState();
  const z3 = {
    ...state.zones[2],
    currentTemp: 21.8,
    targetTemp: 22.0,
    duty: 0.08,
    tpiOnTimeSec: 0,
    valveOpen: false,
    windowOpen: false,
    sensorOnline: true,
  };
  const mildWeather = { ...state.weather, temp: 8.5, effectiveTemp: 8.5 };
  const diag = computeTpiDiagnostic(z3, mildWeather, state.algoHistory[z3.id]);
  assert.equal(diag.errorC, 0.2);
  assert.equal(diag.deficitRuleActive, false);
  assert.ok(
    diag.riskFlags.some((f) => f.includes('MIN_ON_MS')),
    'Should warn about MIN_ON_MS 10-min cutoff below 16.7%',
  );
  assert.ok(
    diag.riskFlags.some((f) => f.includes('staționară')),
    'Should warn about steady-state compensation when T_eff > 3.9°C and I is still low',
  );
});

test('set_zone_target rounds to 0.1°C, enforces 5..28°C bounds, and calls handler', async () => {
  const { ctx, calls } = makeContext();
  const okRes = await executeAssistantTool('set_zone_target', { zone: 'dormitor matrimonial', targetC: 22.34 }, ctx);
  assert.equal(okRes.ok, true);
  assert.deepEqual(calls[0], { fn: 'setZoneTarget', args: [3, 22.3] });

  const badRes = await executeAssistantTool('set_zone_target', { zone: '3', targetC: 35 }, ctx);
  assert.equal(badRes.ok, false);
  assert.equal(calls.length, 1);
});

test('update_system_param validates §6 safety bounds and rejects unsafe values', async () => {
  const { ctx, calls } = makeContext();
  const unsafeRes = await executeAssistantTool(
    'update_system_param',
    { key: 'interlockDelay', value: '30' },
    ctx,
  );
  assert.equal(unsafeRes.ok, false);
  assert.equal(calls.length, 0);

  const safeRes = await executeAssistantTool(
    'update_system_param',
    { key: 'interlockDelay', value: '240' },
    ctx,
  );
  assert.equal(safeRes.ok, true);
  assert.deepEqual(calls[0], { fn: 'updateParam', args: ['interlockDelay', 240] });
});

test('simulate_fault refuses execution in liveMode for hardware safety', async () => {
  const { ctx, calls } = makeContext(undefined, true);
  const res = await executeAssistantTool(
    'simulate_fault',
    { fault: 'frost', zone: '1', active: true },
    ctx,
  );
  assert.equal(res.ok, false);
  assert.equal(calls.length, 0);
});

test('buildSystemSnapshot and run_console_command return structured telemetry', async () => {
  const { ctx } = makeContext();
  const snap = buildSystemSnapshot(ctx.getState(), false, null);
  assert.equal(Array.isArray(snap.zones), true);

  const cliRes = await executeAssistantTool('run_console_command', { command: 'STATUS' }, ctx);
  assert.equal(cliRes.ok, true);
  assert.ok(Array.isArray(cliRes.data?.output));
});

test('linkOffline blocks all mutating assistant tools while allowing read-only tools (PB-141)', async () => {
  const { ctx, calls } = makeContext(undefined, true);
  const offlineCtx: AssistantToolContext = { ...ctx, linkOffline: true };

  // Write tools must be blocked with zero callback invocations
  const writeCalls: Array<[string, Record<string, unknown>]> = [
    ['set_zone_target', { zone: '1', targetC: 23.0 }],
    ['clear_zone_boost', { zone: '1' }],
    ['set_away_mode', { enabled: true, tempC: 17 }],
    ['resume_window_pause', { zone: '1' }],
    ['set_schedule_flag', { flag: 'preheat', enabled: false }],
    ['update_system_param', { key: 'interlockDelay', value: '240' }],
    ['run_console_command', { command: 'STATUS' }],
    ['simulate_fault', { fault: 'frost', zone: '1', active: true }],
  ];
  for (const [name, args] of writeCalls) {
    const res = await executeAssistantTool(name, args, offlineCtx);
    assert.equal(res.ok, false, `Expected ${name} to be blocked while linkOffline`);
  }
  assert.equal(calls.length, 0);

  // Read-only tools and navigation must still succeed
  const statusRes = await executeAssistantTool('get_system_status', {}, offlineCtx);
  assert.equal(statusRes.ok, true);
  const diagRes = await executeAssistantTool('get_tpi_diagnostics', {}, offlineCtx);
  assert.equal(diagRes.ok, true);
  const navRes = await executeAssistantTool('navigate_view', { view: 'schedule' }, offlineCtx);
  assert.equal(navRes.ok, true);
  assert.deepEqual(calls, [{ fn: 'navigateView', args: ['schedule', undefined] }]);
});
