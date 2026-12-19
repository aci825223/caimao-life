import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
  isAvailableAsync: vi.fn(async () => true),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ElectricityError,
  computeElectricityMetrics,
  ensureLocalElectricity,
  getLocalElectricity,
  parseElectricityPayload,
  recordManualBalance,
  recordMeterReading,
  runElectricityAlert,
} from '@/services/electricity';
import { buildDemoElectricity } from '@/services/demoData';
import {
  DEFAULT_PREFERENCES,
  getPreferences,
  initPreferences,
  resetPreferencesInMemory,
  updatePreferences,
} from '@/storage/preferences';
import { DEFAULT_ELECTRICITY_ALERT_CONFIG } from '@/utils/electricityAlert';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;

beforeEach(async () => {
  await memory.clear();
  resetPreferencesInMemory();
  await updatePreferences({
    demoMode: true,
    electricityAlert: { ...DEFAULT_ELECTRICITY_ALERT_CONFIG, enabled: true, metric: 'kwh', warningKwh: 12, criticalKwh: 6 },
  });
});

describe('electricity metrics', () => {
  it('sums only the last 14 days and guards against zero usage', () => {
    const days = Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, kwh: i < 6 ? 100 : 4 }));
    const metrics = computeElectricityMetrics(days, 40);
    expect(metrics.avgDailyKwh).toBe(4);
    expect(metrics.estimatedDays).toBe(10);
    expect(computeElectricityMetrics([], 40)).toEqual({ avgDailyKwh: 0, estimatedDays: null });
  });
});

describe('cache-first electricity mirror', () => {
  it('seeds the demo snapshot on first visit and returns null in live mode', async () => {
    const seeded = await ensureLocalElectricity();
    expect(seeded?.balanceKwh).toBe(42.8);
    expect(seeded?.dailySeries).toHaveLength(14);
    const again = await getLocalElectricity();
    expect(again?.balanceKwh).toBe(42.8);

    await memory.clear();
    await updatePreferences({ demoMode: false });
    await expect(ensureLocalElectricity()).resolves.toBeNull();
  });
});

describe('manual balance entry + alert dedupe', () => {
  it('updates balance, recalculates metrics and dedupes per band with recovery reset', async () => {
    const first = await recordManualBalance('4.2');
    expect(first.snapshot.balanceKwh).toBe(4.2);
    expect(first.snapshot.estimatedDays).toBeLessThan(first.alert.value ?? Number.MAX_VALUE);
    expect(first.alert.band).toBe('critical');
    expect(first.alert.shouldNotify).toBe(true);
    expect(first.alert.title).toBe('电费即将用尽');

    // same band again → no duplicate reminder
    const second = await recordManualBalance('5');
    expect(second.alert.band).toBe('critical');
    expect(second.alert.shouldNotify).toBe(false);

    // escalating warning → critical above? now balance recovers to ok → reset
    const recovered = await recordManualBalance('30');
    expect(recovered.alert.band).toBe('ok');
    expect(recovered.alert.recovered).toBe(true);
    expect(recovered.snapshot.balanceKwh).toBe(30);

    // drop into warning → notifies again
    const warning = await recordManualBalance('10');
    expect(warning.alert.band).toBe('warning');
    expect(warning.alert.shouldNotify).toBe(true);
    expect(warning.alert.title).toBe('电费余额偏低');

    // persisted dedupe: repeating the same warning with the stored state stays silent
    const repeat = await runElectricityAlert((await getLocalElectricity())!);
    expect(repeat.band).toBe('warning');
    expect(repeat.shouldNotify).toBe(false);
  });

  it('rejects invalid input without touching the stored snapshot', async () => {
    await ensureLocalElectricity();
    await expect(recordManualBalance('abc')).rejects.toBeInstanceOf(ElectricityError);
    await expect(recordManualBalance('-3')).rejects.toBeInstanceOf(ElectricityError);
    await expect(recordManualBalance('')).rejects.toBeInstanceOf(ElectricityError);
    await expect(recordManualBalance('999999')).rejects.toBeInstanceOf(ElectricityError);
    const stored = await getLocalElectricity();
    expect(stored?.balanceKwh).toBe(42.8);
  });

  it('uses the days metric when configured', async () => {
    await ensureLocalElectricity();
    await updatePreferences({ electricityAlert: { metric: 'days', warningDays: 10, criticalDays: 5 } });
    const result = await recordManualBalance('42.8');
    expect(result.alert.band).toBe('warning'); // ~9.8 days remaining ≤ 10 days
    expect(result.alert.shouldNotify).toBe(true);
    expect(result.alert.message).toContain('天');
  });
});

describe('meter reading entry', () => {
  it('adds the delta to today, updates monthly usage and keeps readings sorted', async () => {
    const base = await ensureLocalElectricity(); // seeded demo: today's reading 1289.9, today usage 4.2
    expect(base?.readings[base.readings.length - 1].reading).toBe(1289.9);

    const result = await recordMeterReading('1294.1');
    expect(result.delta).toBeCloseTo(4.2, 5);
    const today = result.snapshot.dailySeries[result.snapshot.dailySeries.length - 1];
    expect(today.kwh).toBeCloseTo(8.4, 5);
    expect(result.snapshot.monthlyUsedKwh).toBeCloseTo(90.6, 5);
    expect(result.snapshot.readings[result.snapshot.readings.length - 1].reading).toBe(1294.1);
    expect(result.snapshot.readings[result.snapshot.readings.length - 1].date).toBe(today.date);
    expect(result.snapshot.balanceKwh).toBe(42.8);

    // next reading same day → only the difference is added again
    const second = await recordMeterReading('1296.1');
    expect(second.delta).toBeCloseTo(2, 5);
    expect(second.snapshot.dailySeries[second.snapshot.dailySeries.length - 1].kwh).toBeCloseTo(10.4, 5);
    expect(second.snapshot.readings[second.snapshot.readings.length - 1].reading).toBe(1296.1);

    // meter reset (lower reading) → treated as new cycle, reading counted as usage
    const reset = await recordMeterReading('3.5');
    expect(reset.delta).toBeCloseTo(3.5, 5);
    expect(reset.snapshot.readings[reset.snapshot.readings.length - 1].reading).toBe(3.5);
  });

  it('starts from a clean manual snapshot in live mode', async () => {
    await updatePreferences({ demoMode: false });
    const first = await recordManualBalance('20');
    expect(first.snapshot.source).toBe('manual');
    expect(first.snapshot.balanceKwh).toBe(20);
    expect(first.snapshot.estimatedDays).toBeNull();
    expect(first.snapshot.dailySeries).toHaveLength(14);
    expect(first.snapshot.readings).toEqual([]);

    await recordMeterReading('100'); // baseline only
    const second = await recordMeterReading('105.5');
    expect(second.delta).toBeCloseTo(5.5, 5);
    // same-day readings are collapsed into one entry holding the latest value
    expect(second.snapshot.readings).toHaveLength(1);
    expect(second.snapshot.readings[0].reading).toBe(105.5);
    expect(second.snapshot.dailySeries[second.snapshot.dailySeries.length - 1].kwh).toBeCloseTo(5.5, 5);
  });
});

describe('channel-A payload parsing', () => {
  it('accepts flat and nested payloads with aliases', () => {
    const base = buildDemoElectricity(new Date(2026, 11, 18, 12, 0, 0));
    const now = new Date(2026, 11, 18, 12, 0, 0);
    const parsed = parseElectricityPayload(
      { data: { balance: '18.6', monthUsed: 88.2, reading: 1300.5 } },
      base,
      now,
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.balanceKwh).toBe(18.6);
    expect(parsed!.monthlyUsedKwh).toBe(88.2);
    expect(parsed!.source).toBe('endpoint');
    // reading delta 1300.5 - 1289.9 = 10.6 added to today
    expect(parsed!.dailySeries[13].kwh).toBeCloseTo(14.8, 5);
    expect(parsed!.estimatedDays).toBeGreaterThan(0);

    expect(parseElectricityPayload({ hello: 'world' }, base, now)).toBeNull();
    expect(parseElectricityPayload(null, base, now)).toBeNull();
  });

  it('never maps a CCB amount-only surplus entry to kWh', () => {
    const base = buildDemoElectricity(new Date(2026, 11, 18, 12, 0, 0));
    const now = new Date(2026, 11, 18, 12, 0, 0);
    expect(
      parseElectricityPayload(
        { status: '00', data: { surplusList: [{ typeName: '照明电', amount: '24.8元' }] } },
        base,
        now,
      ),
    ).toBeNull();
    expect(
      parseElectricityPayload(
        { status: '00', surplusList: [{ typeName: '照明电', amount: '24.8元' }] },
        base,
        now,
      ),
    ).toBeNull();

    const withKwh = parseElectricityPayload(
      { status: '00', data: { surplusList: [{ typeName: '照明电', surplus: '38.4度', amount: '24.8元' }] } },
      base,
      now,
    );
    expect(withKwh).not.toBeNull();
    expect(withKwh!.balanceKwh).toBe(38.4);
  });
});

describe('preferences persistence', () => {
  it('round-trips sanitized preferences through the versioned envelope', async () => {
    await updatePreferences({ theme: 'dark', demoMode: false, roomDisplay: { compact: false } });
    await expect(
      updatePreferences({ academicBaseUrl: 'jw.gdcmxy.edu.cn/jwxtjs' }).then((p) => p.academicBaseUrl),
    ).resolves.toBe('http://jw.gdcmxy.edu.cn/jwxtjs/');
    expect(getPreferences().roomDisplay).toEqual({ ...DEFAULT_PREFERENCES.roomDisplay, compact: false });

    resetPreferencesInMemory();
    const loaded = await initPreferences();
    expect(loaded.theme).toBe('dark');
    expect(loaded.demoMode).toBe(false);
    expect(loaded.roomDisplay.compact).toBe(false);
    expect(loaded.academicBaseUrl).toBe('http://jw.gdcmxy.edu.cn/jwxtjs/');
  });
});
