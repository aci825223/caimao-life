import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ELECTRICITY_ALERT_CONFIG,
  INITIAL_ELECTRICITY_ALERT_STATE,
  evaluateElectricityAlert,
  getAlertThresholds,
  type ElectricityAlertConfig,
  type ElectricityAlertState,
} from '@/utils/electricityAlert';

const config: ElectricityAlertConfig = {
  ...DEFAULT_ELECTRICITY_ALERT_CONFIG,
  enabled: true,
  metric: 'kwh',
  warningKwh: 12,
  criticalKwh: 6,
  warningDays: 3,
  criticalDays: 1,
};

function run(
  readings: Array<{ remainingKwh?: number | null; estimatedDays?: number | null }>,
  cfg: ElectricityAlertConfig = config,
  start: ElectricityAlertState = INITIAL_ELECTRICITY_ALERT_STATE,
) {
  let state = start;
  return readings.map((reading, index) => {
    const result = evaluateElectricityAlert(reading, cfg, state, 1000 + index);
    state = result.nextState;
    return result;
  });
}

describe('electricityAlert (kWh mode)', () => {
  it('stays quiet and "ok" above the warning threshold', () => {
    const [r] = run([{ remainingKwh: 42.8 }]);
    expect(r.band).toBe('ok');
    expect(r.shouldNotify).toBe(false);
    expect(r.title).toBeNull();
    expect(r.nextState).toEqual(INITIAL_ELECTRICITY_ALERT_STATE);
  });

  it('notifies once per band and dedupes repeated evaluations', () => {
    const results = run([
      { remainingKwh: 10 }, // warning
      { remainingKwh: 9.4 }, // warning again → dedupe
      { remainingKwh: 8 }, // warning again → dedupe
    ]);
    expect(results.map((r) => r.band)).toEqual(['warning', 'warning', 'warning']);
    expect(results.map((r) => r.shouldNotify)).toEqual([true, false, false]);
    expect(results[0].title).toBe('电费余额偏低');
    expect(results[0].message).toContain('10');
    expect(results[1].nextState.lastNotifiedAt).toBe(1000);
    expect(results[2].nextState.lastNotifiedAt).toBe(1000);
  });

  it('notifies again when the band escalates to critical', () => {
    const results = run([{ remainingKwh: 10 }, { remainingKwh: 5.5 }, { remainingKwh: 4 }]);
    expect(results.map((r) => r.band)).toEqual(['warning', 'critical', 'critical']);
    expect(results.map((r) => r.shouldNotify)).toEqual([true, true, false]);
    expect(results[1].title).toBe('电费即将用尽');
    expect(results[1].nextState.lastNotifiedAt).toBe(1001);
  });

  it('automatically resets after recovery and notifies on the next drop', () => {
    const results = run([
      { remainingKwh: 20 }, // ok
      { remainingKwh: 8 }, // warning → notify
      { remainingKwh: 25 }, // recovered → reset, no notify
      { remainingKwh: 25 }, // still ok
      { remainingKwh: 9 }, // warning again → notify
    ]);
    expect(results.map((r) => r.shouldNotify)).toEqual([false, true, false, false, true]);
    expect(results[2].recovered).toBe(true);
    expect(results[2].nextState.lastNotifiedBand).toBeNull();
    expect(results[2].nextState.lastBand).toBe('ok');
    expect(results[3].recovered).toBe(false);
    expect(results[4].band).toBe('warning');
    expect(results[4].nextState.lastNotifiedAt).toBe(1004);
  });

  it('treats negative / zero balance as critical (never crashes)', () => {
    const [r] = run([{ remainingKwh: -1.2 }]);
    expect(r.band).toBe('critical');
    expect(r.shouldNotify).toBe(true);
  });
});

describe('electricityAlert (days mode & config edges)', () => {
  const daysConfig: ElectricityAlertConfig = { ...config, metric: 'days' };

  it('evaluates by estimated remaining days', () => {
    const results = run(
      [
        { remainingKwh: 2, estimatedDays: 4.2 }, // kWh is low, but days mode ignores it
        { remainingKwh: 50, estimatedDays: 2.3 }, // warning by days
        { remainingKwh: 50, estimatedDays: 0.6 }, // critical by days
      ],
      daysConfig,
    );
    expect(results.map((r) => r.band)).toEqual(['ok', 'warning', 'critical']);
    expect(results.map((r) => r.shouldNotify)).toEqual([false, true, true]);
    expect(results[1].message).toContain('2.3 天');
    expect(results[1].warningThreshold).toBe(3);
    expect(results[1].criticalThreshold).toBe(1);
  });

  it('never notifies when alerts are disabled and re-notifies after re-enabling', () => {
    const disabled = { ...config, enabled: false };
    const off = run([{ remainingKwh: 3 }, { remainingKwh: 2 }], disabled);
    expect(off.every((r) => !r.shouldNotify)).toBe(true);
    expect(off[1].nextState.lastNotifiedBand).toBeNull();

    const enabledAfter = evaluateElectricityAlert({ remainingKwh: 2 }, config, off[1].nextState, 2000);
    expect(enabledAfter.shouldNotify).toBe(true);
    expect(enabledAfter.band).toBe('critical');
  });

  it('keeps state untouched for unknown readings', () => {
    const prev: ElectricityAlertState = { lastBand: 'warning', lastNotifiedBand: 'warning', lastNotifiedAt: 555 };
    const [unknown, inf] = [
      evaluateElectricityAlert({ remainingKwh: null, estimatedDays: undefined }, config, prev, 900),
      evaluateElectricityAlert({ remainingKwh: 5, estimatedDays: Infinity }, daysConfig, prev, 901),
    ];
    expect(unknown.band).toBe('ok');
    expect(unknown.shouldNotify).toBe(false);
    expect(unknown.nextState).toBe(prev);
    expect(inf.value).toBeNull();
    expect(inf.nextState).toBe(prev);
  });

  it('normalises thresholds regardless of input order', () => {
    expect(getAlertThresholds({ ...config, warningKwh: 4, criticalKwh: 10 })).toEqual({
      warning: 10,
      critical: 4,
      unit: '度',
    });
    expect(getAlertThresholds(daysConfig).unit).toBe('天');
  });
});
