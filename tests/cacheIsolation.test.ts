import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DATA_CACHE_KEYS,
  SNAPSHOT_VERSION,
  applyIdentityChange,
  clearAllCaches,
  clearDataCaches,
  clearDomainCache,
  getCacheStats,
  getStoredIdentity,
  isCacheKeyAllowed,
  loadPreferencesEnvelope,
  readCache,
  savePreferencesEnvelope,
  writeCache,
  type CacheKey,
} from '@/storage/cache';

const memory = AsyncStorage as unknown as import('./mocks/asyncStorage').MemoryStorage;

beforeEach(async () => {
  await memory.clear();
});

describe('versioned cache envelope', () => {
  it('writes and reads a versioned envelope', async () => {
    const saved = await writeCache('academic:grades', { rows: [1, 2, 3] }, 'ownerA');
    expect(saved.savedAt).toBeGreaterThan(0);
    const raw = JSON.parse((await memory.getItem('caimao.cache.academic:grades')) as string);
    expect(raw.version).toBe(SNAPSHOT_VERSION);
    expect(raw.owner).toBe('ownerA');

    const read = await readCache<{ rows: number[] }>('academic:grades', 'ownerA');
    expect(read?.data.rows).toEqual([1, 2, 3]);
    expect(read?.owner).toBe('ownerA');
  });

  it('discards snapshots written by an older SNAPSHOT_VERSION', async () => {
    await memory.setItem(
      'caimao.cache.academic:timetable',
      JSON.stringify({ version: SNAPSHOT_VERSION - 1, savedAt: 1, owner: null, data: { sessions: [] } }),
    );
    await expect(readCache('academic:timetable')).resolves.toBeNull();
    await expect(memory.getItem('caimao.cache.academic:timetable')).resolves.toBeNull();
  });

  it('survives corrupt JSON without throwing', async () => {
    await memory.setItem('caimao.cache.library:shelves', '{not-json');
    await expect(readCache('library:shelves')).resolves.toBeNull();
    await expect(memory.getItem('caimao.cache.library:shelves')).resolves.toBeNull();
  });

  it('never returns another account’s snapshot', async () => {
    await writeCache('library:loans', { loans: ['book'] }, 'id_L1');
    await expect(readCache('library:loans', 'id_L1')).resolves.toMatchObject({ data: { loans: ['book'] } });
    await expect(readCache('library:loans', 'id_L2')).resolves.toBeNull();
    // stored snapshot stays intact for its rightful owner
    await expect(readCache('library:loans', 'id_L1')).resolves.not.toBeNull();
  });
});

describe('persistable key allowlist', () => {
  it('rejects classroom occupancy and library search results by design', async () => {
    expect(isCacheKeyAllowed('academic:classrooms')).toBe(false);
    expect(isCacheKeyAllowed('classrooms')).toBe(false);
    expect(isCacheKeyAllowed('library:search')).toBe(false);
    expect(isCacheKeyAllowed('library:hotwords')).toBe(false);
    expect(isCacheKeyAllowed('academic:grades')).toBe(true);
    expect(isCacheKeyAllowed('prefs')).toBe(true);

    await expect(writeCache('library:search' as CacheKey, { books: [] })).rejects.toThrow(/not allowed/);
    await expect(writeCache('academic:classrooms' as CacheKey, [])).rejects.toThrow(/not allowed/);
    await expect(readCache('library:search' as CacheKey)).resolves.toBeNull();
    expect(await memory.getAllKeys()).toEqual([]);
  });

  it('lists every data mirror allowed on disk', () => {
    expect([...DATA_CACHE_KEYS]).toEqual([
      'academic:timetable',
      'academic:grades',
      'academic:quality',
      'library:loans',
      'library:shelves',
      'electricity:snapshot',
    ]);
  });
});

describe('identity-switch cache isolation', () => {
  async function seed(idA: string, idL: string) {
    await writeCache('academic:timetable', { sessions: ['a'] }, idA);
    await writeCache('academic:grades', { rows: ['a'] }, idA);
    await writeCache('academic:quality', { items: ['a'] }, idA);
    await writeCache('library:loans', { loans: ['l'] }, idL);
    await writeCache('library:shelves', { books: ['l'] }, idL);
    await writeCache('electricity:snapshot', { balanceKwh: 42.8 }, null);
    await savePreferencesEnvelope({ theme: 'dark', demoMode: false });
  }

  it('wipes academic + quality caches when the academic identity changes, leaving library intact', async () => {
    await applyIdentityChange('academic', 'id_A');
    await applyIdentityChange('library', 'id_L1');
    await seed('id_A', 'id_L1');

    // same identity → no wipe
    const same = await applyIdentityChange('academic', 'id_A');
    expect(same.clearedKeys).toEqual([]);
    await expect(readCache('academic:grades', 'id_A')).resolves.not.toBeNull();

    const result = await applyIdentityChange('academic', 'id_B');
    expect(result.changed).toBe(true);
    expect([...result.clearedKeys].sort()).toEqual(['academic:grades', 'academic:quality', 'academic:timetable']);
    expect(await getStoredIdentity('academic')).toBe('id_B');

    await expect(readCache('academic:timetable', 'id_B')).resolves.toBeNull();
    await expect(readCache('academic:grades', 'id_A')).resolves.toBeNull();
    await expect(readCache('academic:quality', 'id_A')).resolves.toBeNull();

    // library caches are independent and remain readable
    await expect(readCache('library:loans', 'id_L1')).resolves.not.toBeNull();
    await expect(readCache('library:shelves', 'id_L1')).resolves.not.toBeNull();
    // electricity + preferences untouched
    await expect(readCache('electricity:snapshot')).resolves.not.toBeNull();
    await expect(loadPreferencesEnvelope<{ theme: string }>()).resolves.toMatchObject({ data: { theme: 'dark' } });
  });

  it('wipes library caches when the library identity changes, leaving academic intact', async () => {
    await applyIdentityChange('academic', 'id_A');
    await applyIdentityChange('library', 'id_L1');
    await seed('id_A', 'id_L1');
    await writeCache('academic:grades', { rows: ['new-A'] }, 'id_A');

    const result = await applyIdentityChange('library', 'id_L2');
    expect(result.changed).toBe(true);
    expect([...result.clearedKeys].sort()).toEqual(['library:loans', 'library:shelves']);
    expect(await getStoredIdentity('library')).toBe('id_L2');

    await expect(readCache('library:loans', 'id_L1')).resolves.toBeNull();
    await expect(readCache('library:shelves', 'id_L1')).resolves.toBeNull();
    await expect(readCache('academic:grades', 'id_A')).resolves.toMatchObject({ data: { rows: ['new-A'] } });
    await expect(readCache('academic:timetable', 'id_A')).resolves.not.toBeNull();
  });

  it('does not wipe anything on the very first identity bind, but clears domain caches on logout', async () => {
    await seed('id_A', 'id_L1');
    // caches are owner-tagged → id_B cannot read id_A data even before any wipe
    const first = await applyIdentityChange('academic', 'id_A');
    expect(first.clearedKeys).toEqual([]);

    const cleared = await applyIdentityChange('library', null);
    expect([...cleared.clearedKeys].sort()).toEqual(['library:loans', 'library:shelves']);
    expect(await getStoredIdentity('library')).toBeNull();
    await expect(readCache('library:loans', 'id_L1')).resolves.toBeNull();
    await expect(readCache('academic:grades', 'id_A')).resolves.not.toBeNull();
  });
});

describe('cache clearing scopes', () => {
  it('clearDomainCache only touches its own domain', async () => {
    await writeCache('academic:grades', 1, null);
    await writeCache('library:loans', 1, null);
    await writeCache('electricity:snapshot', 1, null);
    expect(await clearDomainCache('electricity')).toEqual(['electricity:snapshot']);
    await expect(readCache('electricity:snapshot')).resolves.toBeNull();
    await expect(readCache('academic:grades')).resolves.not.toBeNull();
    await expect(readCache('library:loans')).resolves.not.toBeNull();
  });

  it('clearDataCaches keeps preferences and alert dedupe state', async () => {
    await writeCache('academic:grades', 1, null);
    await writeCache('library:shelves', 1, null);
    await writeCache('electricity:alertState', { lastBand: 'warning' }, null);
    await savePreferencesEnvelope({ theme: 'light' });

    const cleared = await clearDataCaches();
    expect(cleared).toHaveLength(6);
    await expect(readCache('academic:grades')).resolves.toBeNull();
    await expect(readCache('electricity:alertState')).resolves.toMatchObject({ data: { lastBand: 'warning' } });
    await expect(loadPreferencesEnvelope<{ theme: string }>()).resolves.toMatchObject({ data: { theme: 'light' } });
  });

  it('clearAllCaches can wipe everything including preferences', async () => {
    await writeCache('academic:grades', 1, null);
    await writeCache('electricity:alertState', { lastBand: 'ok' }, null);
    await savePreferencesEnvelope({ theme: 'light' });

    await clearAllCaches({ includePreferences: true });
    expect(await memory.getAllKeys()).toEqual([]);
  });

  it('reports stats for data mirrors only', async () => {
    await writeCache('academic:timetable', { sessions: [] }, null);
    await writeCache('library:loans', { loans: [] }, null);
    await savePreferencesEnvelope({ theme: 'light' });
    const stats = await getCacheStats();
    expect(stats.count).toBe(2);
    expect(stats.bytes).toBeGreaterThan(0);
    expect(stats.keys.find((k) => k.key === 'academic:timetable')?.savedAt).toBeGreaterThan(0);
    expect(stats.keys.find((k) => k.key === 'academic:grades')?.savedAt).toBeNull();
  });
});
