import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Versioned display mirrors on AsyncStorage (cache-first rendering, zero
 * background services).
 *
 * Policy / isolation:
 *  - every snapshot is wrapped in an envelope carrying SNAPSHOT_VERSION, a
 *    savedAt timestamp and an owner fingerprint;
 *  - reading with a mismatched version discards the stale record;
 *  - reading with an owner that does not match the caller returns null, so one
 *    account can never see another account's data;
 *  - changing the academic identity wipes academic + quality + timetable
 *    caches; changing the library identity wipes library caches independently;
 *  - ONLY keys in CACHE_KEYS can be written. Classroom occupancy and library
 *    search results are deliberately absent and can never be persisted.
 */

export const SNAPSHOT_VERSION = 4;

const PREFIX = 'caimao.cache.';

export const DATA_CACHE_KEYS = [
  'academic:timetable',
  'academic:grades',
  'academic:quality',
  'library:loans',
  'library:shelves',
  'electricity:snapshot',
] as const;

export const META_CACHE_KEYS = ['electricity:alertState', 'prefs'] as const;

export const CACHE_KEYS = [...DATA_CACHE_KEYS, ...META_CACHE_KEYS] as const;

export type DataCacheKey = (typeof DATA_CACHE_KEYS)[number];
export type CacheKey = (typeof CACHE_KEYS)[number];
export type IdentityDomain = 'academic' | 'library';
export type SessionDomain = 'academic' | 'library' | 'electricity' | 'campusnet';

const DATA_KEY_SET: ReadonlySet<string> = new Set(DATA_CACHE_KEYS);
const KEY_SET: ReadonlySet<string> = new Set(CACHE_KEYS);

/** Keys like "library:search" or "academic:classrooms" are rejected by design. */
export function isCacheKeyAllowed(key: string): key is CacheKey {
  return KEY_SET.has(key);
}

export function isDataCacheKey(key: string): key is DataCacheKey {
  return DATA_KEY_SET.has(key);
}

export interface CacheEnvelope<T> {
  version: number;
  savedAt: number;
  owner: string | null;
  data: T;
}

export interface CachedValue<T> {
  data: T;
  savedAt: number;
  owner: string | null;
}

function fullKey(key: CacheKey): string {
  return `${PREFIX}${key}`;
}

function identityKey(domain: IdentityDomain): string {
  return `caimao.identity.${domain}`;
}

function assertAllowed(key: string): asserts key is CacheKey {
  if (!isCacheKeyAllowed(key)) {
    throw new Error(`Cache key "${key}" is not allowed (non-persistable result or unknown key).`);
  }
}

export async function writeCache<T>(key: CacheKey, data: T, owner: string | null = null): Promise<CachedValue<T>> {
  assertAllowed(key);
  const savedAt = Date.now();
  const envelope: CacheEnvelope<T> = { version: SNAPSHOT_VERSION, savedAt, owner, data };
  await AsyncStorage.setItem(fullKey(key), JSON.stringify(envelope));
  return { data, savedAt, owner };
}

export async function readCache<T>(key: CacheKey, owner?: string | null): Promise<CachedValue<T> | null> {
  if (!isCacheKeyAllowed(key)) return null;
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(fullKey(key));
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed: Partial<CacheEnvelope<T>> | null = null;
  try {
    parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
  } catch {
    await AsyncStorage.removeItem(fullKey(key)).catch(() => undefined);
    return null;
  }

  if (!parsed || parsed.version !== SNAPSHOT_VERSION || !('data' in parsed)) {
    await AsyncStorage.removeItem(fullKey(key)).catch(() => undefined);
    return null;
  }

  const envelopeOwner = parsed.owner ?? null;
  if (owner !== undefined && envelopeOwner !== owner) {
    return null;
  }

  return {
    data: parsed.data as T,
    savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    owner: envelopeOwner,
  };
}

// ── Scoped cache slots (electricity snapshots & alert state per mode/room) ────

export type ScopedCacheKey = 'electricity:snapshot' | 'electricity:alertState';

interface ScopedCacheData<T> {
  scopes: Record<string, T>;
}

async function readScopedMap<T>(key: ScopedCacheKey): Promise<Record<string, T>> {
  const cached = await readCache<Partial<ScopedCacheData<T>>>(key);
  const scopes = cached?.data?.scopes;
  if (scopes && typeof scopes === 'object' && !Array.isArray(scopes)) return { ...scopes };
  return {};
}

/** Read a value from a cache key scoped by an arbitrary isolation key (mode + room binding). */
export async function readScopedCache<T>(key: ScopedCacheKey, scope: string): Promise<T | null> {
  if (!isCacheKeyAllowed(key)) return null;
  const scopes = await readScopedMap<T>(key);
  return Object.prototype.hasOwnProperty.call(scopes, scope) ? (scopes[scope] as T) : null;
}

/** Write a value into a cache key scoped by an isolation key without clobbering other scopes. */
export async function writeScopedCache<T>(key: ScopedCacheKey, scope: string, data: T): Promise<void> {
  assertAllowed(key);
  const scopes = await readScopedMap<T>(key);
  scopes[scope] = data;
  await writeCache(key, { scopes } as ScopedCacheData<T>, null);
}

export async function removeCache(key: CacheKey): Promise<void> {
  await AsyncStorage.removeItem(fullKey(key));
}

export async function clearKeys(keys: readonly CacheKey[]): Promise<CacheKey[]> {
  const allowed = keys.filter(isCacheKeyAllowed);
  if (allowed.length === 0) return [];
  await AsyncStorage.multiRemove(allowed.map(fullKey));
  return [...allowed];
}

const DOMAIN_KEYS: Record<'academic' | 'library' | 'electricity', readonly CacheKey[]> = {
  academic: ['academic:timetable', 'academic:grades', 'academic:quality'],
  library: ['library:loans', 'library:shelves'],
  electricity: ['electricity:snapshot'],
};

/** Clears display mirrors of one domain (preferences & alert state untouched). */
export async function clearDomainCache(domain: 'academic' | 'library' | 'electricity'): Promise<CacheKey[]> {
  return clearKeys(DOMAIN_KEYS[domain]);
}

/** Clears all data mirrors; preferences and alert dedupe state survive. */
export async function clearDataCaches(): Promise<CacheKey[]> {
  return clearKeys(DATA_CACHE_KEYS);
}

/** Full wipe used from Settings → 清理缓存 (optionally removes preferences too). */
export async function clearAllCaches(options: { includePreferences?: boolean } = {}): Promise<CacheKey[]> {
  const keys: CacheKey[] = options.includePreferences
    ? [...CACHE_KEYS]
    : [...DATA_CACHE_KEYS, 'electricity:alertState'];
  return clearKeys(keys);
}

export interface CacheStats {
  count: number;
  bytes: number;
  keys: Array<{ key: DataCacheKey; savedAt: number | null; bytes: number }>;
}

/** Lightweight size overview for the Settings row. */
export async function getCacheStats(): Promise<CacheStats> {
  const pairs = await AsyncStorage.multiGet(DATA_CACHE_KEYS.map(fullKey)).catch(() => [] as ReadonlyArray<[string, string | null]>);
  let count = 0;
  let bytes = 0;
  const keys: CacheStats['keys'] = [];
  DATA_CACHE_KEYS.forEach((key, index) => {
    const raw = pairs[index]?.[1] ?? null;
    if (!raw) {
      keys.push({ key, savedAt: null, bytes: 0 });
      return;
    }
    let savedAt: number | null = null;
    try {
      const parsed = JSON.parse(raw) as Partial<CacheEnvelope<unknown>>;
      savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : null;
    } catch {
      savedAt = null;
    }
    count += 1;
    bytes += raw.length;
    keys.push({ key, savedAt, bytes: raw.length });
  });
  return { count, bytes, keys };
}

// ── Identity-change isolation ────────────────────────────────────────────────

export async function getStoredIdentity(domain: IdentityDomain): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(identityKey(domain));
  } catch {
    return null;
  }
}

export interface IdentityChangeResult {
  changed: boolean;
  clearedKeys: CacheKey[];
}

// ── Session epochs (discard in-flight results after account / mode switches) ──

const domainEpochs: Record<SessionDomain, number> = {
  academic: 0,
  library: 0,
  electricity: 0,
  campusnet: 0,
};

export class StaleSessionError extends Error {
  domain: SessionDomain;
  constructor(domain: SessionDomain) {
    super('账号或数据模式已切换，已丢弃过期的请求结果');
    this.name = 'StaleSessionError';
    this.domain = domain;
  }
}

/** Current generation counter for a session domain. */
export function getDomainEpoch(domain: SessionDomain): number {
  return domainEpochs[domain];
}

/** Invalidate every in-flight request that captured the previous epoch. */
export function bumpDomainEpoch(domain: SessionDomain): number {
  domainEpochs[domain] += 1;
  return domainEpochs[domain];
}

export function bumpAllDomainEpochs(): void {
  (Object.keys(domainEpochs) as SessionDomain[]).forEach((domain) => {
    domainEpochs[domain] += 1;
  });
}

/** Throw StaleSessionError when the domain epoch moved on while a request was in flight. */
export function assertDomainEpoch(domain: SessionDomain, expected: number): void {
  if (domainEpochs[domain] !== expected) throw new StaleSessionError(domain);
}

/**
 * Record the active identity of a domain. When the identity actually changes
 * (or is cleared), only that domain's caches are wiped:
 *  - academic → timetable + grades + quality
 *  - library  → loans + shelves
 */
export async function applyIdentityChange(
  domain: IdentityDomain,
  nextIdentity: string | null,
): Promise<IdentityChangeResult> {
  const previous = await getStoredIdentity(domain);
  bumpDomainEpoch(domain);

  // Logout / credentials removed: always wipe this domain's mirrors.
  if (nextIdentity === null) {
    await AsyncStorage.removeItem(identityKey(domain)).catch(() => undefined);
    const clearedKeys = await clearDomainCache(domain);
    return { changed: previous !== null || clearedKeys.length > 0, clearedKeys };
  }

  await AsyncStorage.setItem(identityKey(domain), nextIdentity).catch(() => undefined);

  // Account switch: wipe only this domain's mirrors.
  if (previous !== null && previous !== nextIdentity) {
    const clearedKeys = await clearDomainCache(domain);
    return { changed: true, clearedKeys };
  }

  // First bind (previous === null): owner-tagged reads already hide other data.
  return { changed: previous !== nextIdentity, clearedKeys: [] };
}

// ── Preferences envelope (generic; typed by src/storage/preferences.ts) ─────

export async function loadPreferencesEnvelope<T>(): Promise<{ data: T; savedAt: number } | null> {
  const cached = await readCache<T>('prefs');
  if (!cached) return null;
  return { data: cached.data, savedAt: cached.savedAt };
}

export async function savePreferencesEnvelope<T>(data: T): Promise<{ savedAt: number }> {
  const saved = await writeCache('prefs', data, null);
  return { savedAt: saved.savedAt };
}
