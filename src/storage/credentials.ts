import * as SecureStore from 'expo-secure-store';

/**
 * Encrypted credential vault (iOS Keychain / Android Keystore via expo-secure-store).
 *
 * Privacy contract:
 *  - secrets are stored under versioned keys and never logged;
 *  - UI code must call `getCredentialSummary()` (masked account only) and must
 *    never read raw passwords back for echo — password fields stay blank with
 *    a "已保存，留空则不修改" placeholder;
 *  - only service adapters call `loadCredentials()` to authenticate;
 *  - every stored secret is bound to a normalised `{ origin, account }` pair so
 *    changing the service URL / endpoint or the account never silently reuses
 *    a previously saved password / token;
 *  - SecureStore read/write/delete failures are surfaced (never swallowed) so
 *    callers only update identity, clear caches or show success after the
 *    native vault operation actually succeeded.
 */

export type CredentialDomain = 'academic' | 'electricity' | 'library' | 'campusnet';

export interface CredentialShapes {
  academic: {
    username: string;
    password: string;
    origin: string;
    authMode?: 'sso' | 'password';
    displayName?: string;
    sessionCookie?: string;
    sessionCapturedAt?: number;
  };
  library: { readerNo: string; password: string; origin: string };
  campusnet: { username: string; password: string; origin: string };
  electricity: { endpoint: string; token: string; roomBind: string; origin: string };
}

export interface CredentialSummary {
  saved: boolean;
  /** Masked account name, e.g. "202****05" or "138****8000". Never the raw value. */
  accountMasked: string | null;
  hasPassword: boolean;
  /** Academic auth mode ("sso" via CAS WebView or legacy "password"). */
  authMode?: 'sso' | 'password';
  /** Non-secret student display name captured from SSO (if any). */
  displayName?: string | null;
  /** Whether an academic SSO session has been established. */
  hasSession?: boolean;
  /** Timestamp when SSO session was last verified. */
  sessionCapturedAt?: number | null;
  /** Electricity channel-A endpoint is configured. */
  hasEndpoint?: boolean;
  hasToken?: boolean;
  /** Non-secret origin the saved secret is bound to. */
  boundOrigin?: string | null;
}

export type CredentialStorageErrorCode = 'read' | 'write' | 'delete';

export class CredentialStorageError extends Error {
  code: CredentialStorageErrorCode;
  domain: CredentialDomain;
  constructor(domain: CredentialDomain, code: CredentialStorageErrorCode, message: string) {
    super(message);
    this.name = 'CredentialStorageError';
    this.domain = domain;
    this.code = code;
  }
}

const KEY_PREFIX = 'caimao.secure.v2.';
const LEGACY_KEY_PREFIX = 'caimao.secure.v1.';

function storageKey(domain: CredentialDomain): string {
  return `${KEY_PREFIX}${domain}`;
}

function legacyStorageKey(domain: CredentialDomain): string {
  return `${LEGACY_KEY_PREFIX}${domain}`;
}

// ── Origin / account binding helpers ─────────────────────────────────────────

/** Normalise an http(s) URL (or bare host) to a lowercase `scheme://host[:port]` origin. */
export function normalizeCredentialOrigin(input: string | null | undefined): string {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  const candidate = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin.toLowerCase();
  } catch {
    return '';
  }
}

/** Normalise an account identifier / room binding for binding comparisons. */
export function normalizeCredentialAccount(input: string | null | undefined): string {
  return (input ?? '').trim().toLowerCase();
}

export function credentialMatchesBinding(
  value: { origin?: string | null; account?: string | null } | null | undefined,
  origin: string,
  account: string,
): boolean {
  if (!value) return false;
  const storedOrigin = (value.origin ?? '').trim().toLowerCase();
  const storedAccount = normalizeCredentialAccount(value.account ?? '');
  const targetOrigin = (origin ?? '').trim().toLowerCase();
  const targetAccount = normalizeCredentialAccount(account);
  return storedOrigin !== '' && storedAccount !== '' && storedOrigin === targetOrigin && storedAccount === targetAccount;
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'unknown error';
}

export async function saveCredentials<D extends CredentialDomain>(
  domain: D,
  value: CredentialShapes[D],
): Promise<void> {
  try {
    await SecureStore.setItemAsync(storageKey(domain), JSON.stringify(value));
  } catch (error) {
    throw new CredentialStorageError(
      domain,
      'write',
      `无法写入系统安全存储（${errorMessage(error)}），凭据未保存`,
    );
  }
}

/** Service-only: used by adapters to authenticate. Never call from screens. */
export async function loadCredentials<D extends CredentialDomain>(
  domain: D,
): Promise<CredentialShapes[D] | null> {
  let raw: string | null;
  try {
    raw = await SecureStore.getItemAsync(storageKey(domain));
  } catch (error) {
    throw new CredentialStorageError(
      domain,
      'read',
      `无法读取系统安全存储（${errorMessage(error)}），请稍后重试`,
    );
  }
  const current = safeParse<CredentialShapes[D]>(raw);
  if (current) return current;

  // One-time migration from the v1 key (old secrets had no origin binding).
  let legacyRaw: string | null = null;
  try {
    legacyRaw = await SecureStore.getItemAsync(legacyStorageKey(domain));
  } catch (error) {
    throw new CredentialStorageError(
      domain,
      'read',
      `无法读取系统安全存储（${errorMessage(error)}），请稍后重试`,
    );
  }
  const legacy = safeParse<CredentialShapes[D]>(legacyRaw);
  if (!legacy) return null;
  // Legacy entries have no origin/account binding; keep them loadable so the
  // adapters can require re-entry instead of silently reusing an unbound secret.
  return legacy;
}

export async function clearCredentials(domain: CredentialDomain): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(storageKey(domain));
    await SecureStore.deleteItemAsync(legacyStorageKey(domain));
  } catch (error) {
    throw new CredentialStorageError(
      domain,
      'delete',
      `无法删除系统安全存储中的凭据（${errorMessage(error)}），请稍后重试`,
    );
  }
}

/** Mask an account identifier for display. */
export function maskAccount(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (value.length <= 2) return `${value[0]}*`;
  if (value.length <= 4) return `${value[0]}${'*'.repeat(value.length - 2)}${value[value.length - 1]}`;
  const head = value.slice(0, Math.min(3, Math.floor(value.length / 3)));
  const tail = value.slice(-2);
  return `${head}${'*'.repeat(Math.max(3, value.length - head.length - tail.length))}${tail}`;
}

/** Non-reversible identity fingerprint used to tag cache snapshots & detect account switches. */
export function identityFingerprint(account: string | null | undefined): string {
  const normalized = (account ?? '').trim().toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 = ((h2 << 5) + h2 + code) | 0;
  }
  return `id_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Cache owner fingerprint bound to BOTH normalised origin and account. Changing
 * either the service URL origin or the account produces a different owner tag,
 * and applyIdentityChange wipes the domain cache on any change.
 */
export function bindingFingerprint(origin: string | null | undefined, account: string | null | undefined): string {
  const normalizedOrigin = normalizeCredentialOrigin(origin ?? '');
  const normalizedAccount = normalizeCredentialAccount(account ?? '');
  return identityFingerprint(`${normalizedOrigin}|${normalizedAccount}`);
}

/** Non-secret electricity channel-A fields for form prefill (token is never returned). */
export async function getSavedElectricityEndpoint(): Promise<{
  endpoint: string;
  roomBind: string;
  hasToken: boolean;
  origin: string;
}> {
  const value = await loadCredentials('electricity');
  return {
    endpoint: value?.endpoint ?? '',
    roomBind: value?.roomBind ?? '',
    hasToken: Boolean(value?.token),
    origin: value?.origin ?? '',
  };
}

/** Masked-only summary for UI. Never exposes raw secrets. */
export async function getCredentialSummary(domain: CredentialDomain): Promise<CredentialSummary> {
  const value = await loadCredentials(domain);
  if (!value) return { saved: false, accountMasked: null, hasPassword: false };

  switch (domain) {
    case 'academic': {
      const c = value as CredentialShapes['academic'];
      return {
        saved: Boolean(c.username),
        accountMasked: maskAccount(c.username),
        hasPassword: Boolean(c.password),
        authMode: c.authMode ?? (c.password ? 'password' : 'sso'),
        displayName: c.displayName || null,
        hasSession: Boolean(c.sessionCapturedAt || c.sessionCookie),
        sessionCapturedAt: typeof c.sessionCapturedAt === 'number' ? c.sessionCapturedAt : null,
        boundOrigin: c.origin || null,
      };
    }
    case 'library': {
      const c = value as CredentialShapes['library'];
      return {
        saved: Boolean(c.readerNo),
        accountMasked: maskAccount(c.readerNo),
        hasPassword: Boolean(c.password),
        boundOrigin: c.origin || null,
      };
    }
    case 'campusnet': {
      const c = value as CredentialShapes['campusnet'];
      return {
        saved: Boolean(c.username),
        accountMasked: maskAccount(c.username),
        hasPassword: Boolean(c.password),
        boundOrigin: c.origin || null,
      };
    }
    case 'electricity': {
      const c = value as CredentialShapes['electricity'];
      return {
        saved: Boolean(c.endpoint || c.token),
        accountMasked: null,
        hasPassword: false,
        hasEndpoint: Boolean(c.endpoint),
        hasToken: Boolean(c.token),
        boundOrigin: c.origin || null,
      };
    }
    default:
      return { saved: false, accountMasked: null, hasPassword: false };
  }
}
