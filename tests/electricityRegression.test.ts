import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => secure.store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secure.store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secure.store.delete(key);
  }),
  isAvailableAsync: vi.fn(async () => true),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildDemoElectricity } from '@/services/demoData';
import {
  getLocalElectricity,
  parseElectricityPayload,
  recordManualBalance,
  recordMeterReading,
  runElectricityAlert,
  syncElectricityFromEndpoint,
} from '@/services/electricity';
import { saveCredentials } from '@/storage/credentials';
import {
  getElectricityScope,
  resetPreferencesInMemory,
  updatePreferences,
} from '@/storage/preferences';
import { DEFAULT_ELECTRICITY_ALERT_CONFIG } from '@/utils/electricityAlert';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;
const NOW = new Date(2026, 11, 18, 12, 0, 0);
const TODAY = '2026-12-18';

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  await memory.clear();
  secure.store.clear();
  resetPreferencesInMemory();
  await updatePreferences({
    demoMode: true,
    electricityAlert: { ...DEFAULT_ELECTRICITY_ALERT_CONFIG, enabled: true, metric: 'kwh', warningKwh: 12, criticalKwh: 6 },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('electricity sync idempotency (P1-19)', () => {
  it('overwrites server daily records by date and repeated identical syncs are 100% idempotent', () => {
    const base = buildDemoElectricity(NOW);
    const payload = {
      data: {
        balance: '18.6',
        monthUsed: 88.2,
        reading: 1300.5,
        daily: [
          { date: TODAY, kwh: 6.4 },
          { date: '2026-12-17', kwh: 5.5 },
        ],
      },
    };
    const first = parseElectricityPayload(payload, base, NOW)!;
    const today = first.dailySeries[first.dailySeries.length - 1];
    const yesterday = first.dailySeries[first.dailySeries.length - 2];
    // Server value overwrites (never sums with base 4.2 / never adds reading delta on top).
    expect(today).toEqual({ date: TODAY, kwh: 6.4 });
    expect(yesterday).toEqual({ date: '2026-12-17', kwh: 5.5 });
    expect(first.readings[first.readings.length - 1]).toEqual({ date: TODAY, reading: 1300.5 });
    expect(first.monthlyUsedKwh).toBe(88.2);
    expect(first.balanceKwh).toBe(18.6);

    const second = parseElectricityPayload(payload, first, NOW)!;
    expect(second.balanceKwh).toBe(first.balanceKwh);
    expect(second.monthlyUsedKwh).toBe(first.monthlyUsedKwh);
    expect(second.dailySeries).toEqual(first.dailySeries);
    expect(second.readings).toEqual(first.readings);
    expect(second.estimatedDays).toBe(first.estimatedDays);
  });

  it('computes meter delta only for a new reading, so re-syncing the same reading never double counts', () => {
    const base = buildDemoElectricity(NOW);
    const payload = { balance: 18.6, reading: 1300.5 };
    const first = parseElectricityPayload(payload, base, NOW)!;
    // 4.2 (today base) + (1300.5 - 1289.9 = 10.6)
    expect(first.dailySeries[first.dailySeries.length - 1].kwh).toBeCloseTo(14.8, 5);
    expect(first.monthlyUsedKwh).toBeCloseTo(86.4 + 10.6, 5);

    const second = parseElectricityPayload(payload, first, NOW)!;
    expect(second.dailySeries[second.dailySeries.length - 1].kwh).toBeCloseTo(14.8, 5);
    expect(second.monthlyUsedKwh).toBeCloseTo(97, 5);
    expect(second.readings.filter((r) => r.date === TODAY)).toHaveLength(1);
  });

  it('resets monthly usage across a month boundary instead of carrying last month forward', () => {
    const base = buildDemoElectricity(NOW);
    const first = parseElectricityPayload(
      { balance: 45, reading: 95 },
      {
        ...base,
        monthlyLabel: '2026-11',
        monthlyUsedKwh: 80,
        balanceKwh: 50,
        readings: [{ date: '2026-11-30', reading: 90 }],
      },
      new Date(2026, 11, 1, 12, 0, 0),
    )!;
    expect(first.monthlyLabel).toBe('2026-12');
    expect(first.monthlyUsedKwh).toBeCloseTo(5, 5); // only the new-month delta
    expect(first.dailySeries[first.dailySeries.length - 1].date).toBe('2026-12-01');
    expect(first.dailySeries[first.dailySeries.length - 1].kwh).toBeCloseTo(5, 5);
  });
});

describe('electricity unknown vs zero & first meter-only entry (P1-20)', () => {
  it('first-ever meter-reading-only entry never fabricates balance 0 or triggers a critical alert', async () => {
    await updatePreferences({ demoMode: false });
    const result = await recordMeterReading('100');
    expect(result.snapshot.balanceKwh).toBeNull();
    expect(result.snapshot.balanceUpdatedAt).toBeNull();
    expect(result.snapshot.estimatedDays).toBeNull();
    expect(result.snapshot.avgDailyKwh).toBe(0);
    expect(result.snapshot.readings).toEqual([{ date: TODAY, reading: 100 }]);
    expect(result.alert.known).toBe(false);
    expect(result.alert.band).toBe('ok');
    expect(result.alert.shouldNotify).toBe(false);
    expect(result.alert.title).toBeNull();
    // balance 0 (known) is still distinct from null and would be critical:
    const zeroBalance = await recordManualBalance('0');
    expect(zeroBalance.snapshot.balanceKwh).toBe(0);
    expect(zeroBalance.alert.known).toBe(true);
    expect(zeroBalance.alert.band).toBe('critical');
    expect(zeroBalance.alert.shouldNotify).toBe(true);
  });

  it('manual balance decrease without prior meter readings computes a reasonable usage delta', async () => {
    await updatePreferences({ demoMode: false });
    const first = await recordManualBalance('30');
    expect(first.snapshot.readings).toEqual([]);
    expect(first.snapshot.estimatedDays).toBeNull();
    expect(first.snapshot.monthlyUsedKwh).toBe(0);

    const second = await recordManualBalance('25');
    expect(second.snapshot.balanceKwh).toBe(25);
    expect(second.snapshot.monthlyUsedKwh).toBe(5);
    expect(second.snapshot.dailySeries[second.snapshot.dailySeries.length - 1].kwh).toBe(5);
  });

  it('does not infer manual balance deltas once meter readings exist', async () => {
    await updatePreferences({ demoMode: false });
    await recordMeterReading('100');
    await recordManualBalance('30');
    const drop = await recordManualBalance('25');
    expect(drop.snapshot.monthlyUsedKwh).toBe(0);
    expect(drop.snapshot.dailySeries[drop.snapshot.dailySeries.length - 1].kwh).toBe(0);
  });
});

describe('electricity scoping by (mode, roomBinding) (P1-21 / P1-22)', () => {
  it('isolates snapshots and alert dedupe state per mode and room binding', async () => {
    // Demo scope notifies once.
    const demoFirst = await recordManualBalance('4.2');
    expect(demoFirst.alert.band).toBe('critical');
    expect(demoFirst.alert.shouldNotify).toBe(true);
    const demoRepeat = await recordManualBalance('5');
    expect(demoRepeat.alert.shouldNotify).toBe(false);

    // Switch to live mode, room A → separate scope, fresh alert state.
    await updatePreferences({ demoMode: false });
    await saveCredentials('electricity', {
      endpoint: 'https://elec.example.edu/api',
      token: 'tok',
      roomBind: 'room=A',
      origin: 'https://elec.example.edu',
    });
    const scopeA = await getElectricityScope();
    const roomA = await recordManualBalance('4.2');
    expect(roomA.alert.band).toBe('critical');
    expect(roomA.alert.shouldNotify).toBe(true);
    const roomARepeat = await recordManualBalance('5');
    expect(roomARepeat.alert.shouldNotify).toBe(false);

    // Room B → different scope & snapshot cache slot.
    await saveCredentials('electricity', {
      endpoint: 'https://elec.example.edu/api',
      token: 'tok',
      roomBind: 'room=B',
      origin: 'https://elec.example.edu',
    });
    const scopeB = await getElectricityScope();
    expect(scopeB).not.toBe(scopeA);
    expect(await getLocalElectricity()).toBeNull(); // room A snapshot is not visible in room B
    const roomB = await recordManualBalance('4.2');
    expect(roomB.alert.band).toBe('critical');
    expect(roomB.alert.shouldNotify).toBe(true);

    // Back to room A: its own snapshot + dedupe state are intact (same band stays quiet).
    await saveCredentials('electricity', {
      endpoint: 'https://elec.example.edu/api',
      token: 'tok',
      roomBind: 'room=A',
      origin: 'https://elec.example.edu',
    });
    expect(await getElectricityScope()).toBe(scopeA);
    const storedA = await getLocalElectricity();
    expect(storedA?.balanceKwh).toBe(5);
    const evaluateA = await runElectricityAlert(storedA!);
    expect(evaluateA.band).toBe('critical');
    expect(evaluateA.shouldNotify).toBe(false);
  });
});

describe('electricity async race + month rollover on read (P1-01 / P1-12)', () => {
  it('a slow demo sync racing with a switch to live never writes to the live scope', async () => {
    // Demo mode is ON from beforeEach; credentials absent so live scope is live:default.
    const pending = syncElectricityFromEndpoint();
    const outcome = pending.then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(50); // demo sleep(300) has started but not finished
    await updatePreferences({ demoMode: false });
    await vi.advanceTimersByTimeAsync(400);
    expect(await outcome).toMatchObject({ name: 'StaleSessionError' });
    // Live scope must stay empty — the stale demo result was discarded.
    expect(await getLocalElectricity()).toBeNull();
  });

  it('cached snapshot read in a new month resets monthlyUsedKwh to 0 and rolls the 14-day window', async () => {
    await updatePreferences({ demoMode: false });
    await recordManualBalance('30');
    const dec = await recordManualBalance('25');
    expect(dec.snapshot.monthlyUsedKwh).toBe(5);
    expect(dec.snapshot.monthlyLabel).toBe('2026-12');

    // Advance into a new month without writing a new snapshot; read must roll over.
    vi.setSystemTime(new Date(2027, 0, 3, 12, 0, 0));
    const read = await getLocalElectricity();
    expect(read).not.toBeNull();
    expect(read!.monthlyUsedKwh).toBe(0);
    expect(read!.monthlyLabel).toBe('2027-01');
    expect(read!.dailySeries).toHaveLength(14);
    expect(read!.dailySeries[read!.dailySeries.length - 1].date).toBe('2027-01-03');
    expect(read!.dailySeries[0].date).toBe('2026-12-21');
  });
});
