import type { ThemePreference } from '@/theme/tokens';
import {
  DEFAULT_ELECTRICITY_ALERT_CONFIG,
  INITIAL_ELECTRICITY_ALERT_STATE,
  type ElectricityAlertConfig,
  type ElectricityAlertState,
} from '@/utils/electricityAlert';
import { DEFAULT_ROOM_DISPLAY, MAX_WEEKS, type RoomDisplayPreference } from '@/utils/timetableLayout';
import { loadCredentials, identityFingerprint, normalizeCredentialAccount } from './credentials';
import {
  loadPreferencesEnvelope,
  readScopedCache,
  savePreferencesEnvelope,
  writeScopedCache,
} from './cache';

export const DEFAULT_ACADEMIC_BASE_URL = 'https://jwxt.gdcmxy.edu.cn:1004/';
export const DEFAULT_LIBRARY_BASE_URL = 'http://lib.gdcmxy.edu.cn:8080';

export interface StoredPreferences {
  theme: ThemePreference;
  /** Demo mode ships rich 广东财贸 sample data and works offline. Default ON. */
  demoMode: boolean;
  roomDisplay: RoomDisplayPreference;
  /** Lemon WiFi gate: never probe on cellular when true. Default ON. */
  campusNetWifiOnly: boolean;
  electricityAlert: ElectricityAlertConfig;
  academicBaseUrl: string;
  libraryBaseUrl: string;
  electricityRoomLabel: string;
  lastSelectedWeek: number | null;
  /** Explicit user-trusted captive-portal origins (scheme://host[:port]); credentials are never auto-submitted to other hosts. */
  trustedPortalOrigins: string[];
}

export const DEFAULT_PREFERENCES: StoredPreferences = {
  theme: 'system',
  demoMode: true,
  roomDisplay: { ...DEFAULT_ROOM_DISPLAY },
  campusNetWifiOnly: true,
  electricityAlert: { ...DEFAULT_ELECTRICITY_ALERT_CONFIG },
  academicBaseUrl: DEFAULT_ACADEMIC_BASE_URL,
  libraryBaseUrl: DEFAULT_LIBRARY_BASE_URL,
  electricityRoomLabel: '清远校区 6栋 512',
  lastSelectedWeek: null,
  trustedPortalOrigins: [],
};

// ── URL helpers ──────────────────────────────────────────────────────────────

export function normalizeBaseUrl(input: string, fallback: string): string {
  let value = (input ?? '').trim();
  if (!value) return fallback;
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fallback;
    // keep path, drop trailing slashes / query / hash noise
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path}`;
  } catch {
    return fallback;
  }
}

export function normalizeAcademicBaseUrl(input: string): string {
  const normalized = normalizeBaseUrl(input, DEFAULT_ACADEMIC_BASE_URL);
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

export function normalizeLibraryBaseUrl(input: string): string {
  return normalizeBaseUrl(input, DEFAULT_LIBRARY_BASE_URL).replace(/\/+$/, '');
}

export function normalizeEndpointUrl(input: string): string {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  const candidate = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (!url.hostname) return '';
    url.hash = '';
    // Canonicalise search params so equivalent orderings compare equal.
    const params = [...url.searchParams.entries()].sort(([ak, av], [bk, bv]) =>
      ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk),
    );
    const search = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
    const pathname = url.pathname || '/';
    return `${url.origin}${pathname}${search}`;
  } catch {
    return '';
  }
}

// ── Sanitising & merging ─────────────────────────────────────────────────────

function toFiniteNumber(value: unknown, fallback: number, min = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, num);
}

function sanitizeTheme(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : DEFAULT_PREFERENCES.theme;
}

export function sanitizeAlertConfig(raw: Partial<ElectricityAlertConfig> | undefined): ElectricityAlertConfig {
  const base = DEFAULT_ELECTRICITY_ALERT_CONFIG;
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : base.enabled,
    metric: raw?.metric === 'days' ? 'days' : 'kwh',
    warningKwh: toFiniteNumber(raw?.warningKwh, base.warningKwh),
    criticalKwh: toFiniteNumber(raw?.criticalKwh, base.criticalKwh),
    warningDays: toFiniteNumber(raw?.warningDays, base.warningDays),
    criticalDays: toFiniteNumber(raw?.criticalDays, base.criticalDays),
  };
}

export function sanitizeTrustedOrigins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    try {
      const url = new URL(item.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      const origin = url.origin.toLowerCase();
      if (!out.includes(origin)) out.push(origin);
    } catch {
      // ignore malformed entries
    }
  }
  return out.slice(0, 20);
}

export function sanitizePreferences(raw: Partial<StoredPreferences> | null | undefined): StoredPreferences {
  const source = raw ?? {};
  const room: Partial<RoomDisplayPreference> = source.roomDisplay ?? {};
  const week = source.lastSelectedWeek;
  return {
    theme: sanitizeTheme(source.theme),
    demoMode: typeof source.demoMode === 'boolean' ? source.demoMode : DEFAULT_PREFERENCES.demoMode,
    roomDisplay: {
      compact: typeof room.compact === 'boolean' ? room.compact : DEFAULT_ROOM_DISPLAY.compact,
      atPrefix: typeof room.atPrefix === 'boolean' ? room.atPrefix : DEFAULT_ROOM_DISPLAY.atPrefix,
      show: typeof room.show === 'boolean' ? room.show : DEFAULT_ROOM_DISPLAY.show,
    },
    campusNetWifiOnly:
      typeof source.campusNetWifiOnly === 'boolean'
        ? source.campusNetWifiOnly
        : DEFAULT_PREFERENCES.campusNetWifiOnly,
    electricityAlert: sanitizeAlertConfig(source.electricityAlert),
    academicBaseUrl: normalizeAcademicBaseUrl(source.academicBaseUrl ?? DEFAULT_ACADEMIC_BASE_URL),
    libraryBaseUrl: normalizeLibraryBaseUrl(source.libraryBaseUrl ?? DEFAULT_LIBRARY_BASE_URL),
    electricityRoomLabel: (source.electricityRoomLabel ?? DEFAULT_PREFERENCES.electricityRoomLabel).trim() || DEFAULT_PREFERENCES.electricityRoomLabel,
    lastSelectedWeek:
      typeof week === 'number' && Number.isInteger(week) && week >= 1 && week <= MAX_WEEKS ? week : null,
    trustedPortalOrigins: sanitizeTrustedOrigins(source.trustedPortalOrigins),
  };
}

// ── In-memory store (source of truth for non-React services) ─────────────────

let current: StoredPreferences = { ...DEFAULT_PREFERENCES };
let initialized = false;
let initPromise: Promise<StoredPreferences> | null = null;
const listeners = new Set<(prefs: StoredPreferences) => void>();

function emit() {
  listeners.forEach((listener) => listener(current));
}

export function getPreferences(): StoredPreferences {
  return current;
}

export function subscribePreferences(listener: (prefs: StoredPreferences) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Load persisted preferences once at app start. Safe to call repeatedly. */
export function initPreferences(): Promise<StoredPreferences> {
  if (initialized) return Promise.resolve(current);
  if (!initPromise) {
    initPromise = loadPreferencesEnvelope<Partial<StoredPreferences>>()
      .then((envelope) => {
        current = sanitizePreferences(envelope?.data);
        initialized = true;
        emit();
        return current;
      })
      .catch(() => {
        current = { ...DEFAULT_PREFERENCES };
        initialized = true;
        return current;
      });
  }
  return initPromise;
}

export type PreferencesPatch = Omit<Partial<StoredPreferences>, 'roomDisplay' | 'electricityAlert'> & {
  roomDisplay?: Partial<RoomDisplayPreference>;
  electricityAlert?: Partial<ElectricityAlertConfig>;
};

export async function updatePreferences(patch: PreferencesPatch): Promise<StoredPreferences> {
  const merged = sanitizePreferences({
    ...current,
    ...patch,
    roomDisplay: { ...current.roomDisplay, ...(patch.roomDisplay ?? {}) },
    electricityAlert: { ...current.electricityAlert, ...(patch.electricityAlert ?? {}) },
  });
  current = merged;
  initialized = true;
  emit();
  try {
    await savePreferencesEnvelope(merged);
  } catch {
    // Persisting failed (storage full / unavailable) — keep in-memory state.
  }
  return merged;
}

/** Test helper: reset the in-memory preference store. */
export function resetPreferencesInMemory(): void {
  current = { ...DEFAULT_PREFERENCES };
  initialized = false;
  initPromise = null;
  emit();
}

// ── Electricity alert dedupe state (versioned mirror, survives restarts) ────

/**
 * Scope key for electricity snapshots & alert dedupe: demo/live mode plus a
 * non-reversible fingerprint of the bound room parameter. Changing either the
 * data mode or the room binding produces a different scope, so alerts and
 * snapshots never leak across rooms or modes.
 */
export async function getElectricityScope(): Promise<string> {
  if (getPreferences().demoMode) return 'demo';
  // SecureStore read failures propagate as CredentialStorageError: callers must
  // never silently fall back to a shared "live:default" scope.
  const creds = await loadCredentials('electricity');
  const roomBind = normalizeCredentialAccount(creds?.roomBind ?? '');
  return roomBind ? `live:${identityFingerprint(`room:${roomBind}`)}` : 'live:default';
}

export async function loadElectricityAlertState(scope?: string): Promise<ElectricityAlertState> {
  const owner = scope ?? (await getElectricityScope());
  const data = await readScopedCache<ElectricityAlertState>('electricity:alertState', owner);
  if (!data) return { ...INITIAL_ELECTRICITY_ALERT_STATE };
  return {
    lastBand: data.lastBand === 'warning' || data.lastBand === 'critical' ? data.lastBand : 'ok',
    lastNotifiedBand:
      data.lastNotifiedBand === 'warning' || data.lastNotifiedBand === 'critical' ? data.lastNotifiedBand : null,
    lastNotifiedAt: typeof data.lastNotifiedAt === 'number' ? data.lastNotifiedAt : null,
  };
}

export async function saveElectricityAlertState(state: ElectricityAlertState, scope?: string): Promise<void> {
  const owner = scope ?? (await getElectricityScope());
  await writeScopedCache('electricity:alertState', owner, state);
}

export async function resetElectricityAlertState(scope?: string): Promise<void> {
  await saveElectricityAlertState({ ...INITIAL_ELECTRICITY_ALERT_STATE, lastNotifiedAt: null }, scope);
}
