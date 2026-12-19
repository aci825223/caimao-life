import * as Network from 'expo-network';

import { assertDomainEpoch, bumpDomainEpoch, getDomainEpoch } from '@/storage/cache';
import { logRequest } from '@/storage/requestLog';
import { loadCredentials } from '@/storage/credentials';
import { getPreferences, updatePreferences } from '@/storage/preferences';
import {
  buildPortalQueryString,
  classifyCaptiveProbe,
  isPortalOriginTrusted,
  normalizePortalOrigin,
  type CaptiveProbeInput,
  type NetStatus,
  type ParsedPortal,
} from '@/utils/campusNetParser';
import { sleep } from './http';
import { buildDemoPortal } from './demoData';
import type { CampusNetActionResult, CampusNetSession, ServiceProbeResult } from './types';

/**
 * 柠檬 WiFi (Lemon WiFi) campus network adapter.
 *
 * Live flow:
 *  1. WiFi-only gate via expo-network (default ON). Non-WiFi → immediately
 *     returns `offline` without sending a single HTTP request. The gate is
 *     re-checked before login / logout / relogin and again right before the
 *     credential POST.
 *  2. Probe http://5.5.5.5 and http://captive.apple.com/hotspot-detect.html
 *     strictly with redirect: 'manual' (never follows redirects), reading the
 *     302 Location header.
 *  3. Parse the dynamic portal URL (user IP / MAC / VLAN / BRAS) and classify
 *     into online / unauth / offline. Arbitrary 200 HTML never counts as online.
 *  4. Portal origin trust: saved credentials are NEVER auto-submitted to an
 *     arbitrary redirected origin. The portal origin must be explicitly trusted
 *     by the user (saved per host in preferences) or be a campus-verified host.
 *  5. Portal cookies are scoped strictly by normalized origin and cleared on
 *     network switch, logout/unbind or mode switch. A verified portal session
 *     is kept separately from probeStatus so logout/relogin still work online.
 *
 * Demo flow simulates the same state machine in memory (no network at all).
 */

export const CAPTIVE_PROBE_URLS = ['http://5.5.5.5', 'http://captive.apple.com/hotspot-detect.html'] as const;
export const CAMPUS_WIFI_SSID = 'GDCM-校园网';
export const CAMPUS_PORTAL_ENTRY_URL = 'http://5.5.5.5';

/** Check whether a reported SSID matches the campus WiFi name (GDCM-校园网). */
export function isTargetCampusSsid(ssid: string | null | undefined, target: string = CAMPUS_WIFI_SSID): boolean {
  const actual = (ssid ?? '').trim().toLowerCase();
  const expected = (target ?? CAMPUS_WIFI_SSID).trim().toLowerCase();
  if (!actual || !expected) return false;
  return actual === expected || actual.includes(expected);
}

/** Resolve the best URL to open the Lemon WiFi captive portal page directly. */
export function resolveCampusPortalLaunchUrl(session?: CampusNetSession | null): string {
  const detected = session?.portal?.portalUrl?.trim();
  if (detected && /^https?:\/\//i.test(detected)) return detected;
  return CAMPUS_PORTAL_ENTRY_URL;
}

interface RawProbe extends CaptiveProbeInput {
  probeUrl: string;
}

interface BufferedFetchResult {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  text: string;
}

let demoLoggedIn = false;
let lastSession: CampusNetSession | null = null;
/** Most recent portal that accepted a login (separate from probeStatus). */
let verifiedPortal: ParsedPortal | null = null;
/** Portal origin observed on the previous live probe (network-switch detector). */
let lastPortalOrigin: string | null = null;
/** Network signature (type + connectivity + IP) of the previous gate check. */
let lastNetworkSignature: string | null = null;
/** Set-Cookie jar keyed by normalized portal origin. */
const portalCookies = new Map<string, Map<string, string>>();

const isDemo = (): boolean => getPreferences().demoMode;

function session(
  status: NetStatus,
  message: string,
  portal: ParsedPortal | null,
  probeUrl?: string,
  checkedWifi?: boolean,
): CampusNetSession {
  return { status, portal, probedAt: Date.now(), message, probeUrl, checkedWifi };
}

function safeOrigin(origin: string): string {
  return normalizePortalOrigin(origin);
}

function cookieJarFor(origin: string): Map<string, string> {
  const key = safeOrigin(origin);
  let jar = portalCookies.get(key);
  if (!jar) {
    jar = new Map();
    portalCookies.set(key, jar);
  }
  return jar;
}

function absorbPortalCookies(origin: string, headers: Headers): void {
  const key = safeOrigin(origin);
  if (!key) return;
  let list: string[] = [];
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  try {
    if (typeof extended.getSetCookie === 'function') list = extended.getSetCookie();
  } catch {
    list = [];
  }
  if (list.length === 0) {
    const single = headers.get('set-cookie');
    if (single) list = single.split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  }
  if (list.length === 0) return;
  const jar = cookieJarFor(key);
  for (const raw of list) {
    const pair = raw.split(';')[0] ?? '';
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    if (/max-age=0|expires=thu,\s*01\s*jan\s*1970/i.test(raw)) jar.delete(name);
    else jar.set(name, value);
  }
}

function portalCookieHeader(origin: string): string {
  const jar = portalCookies.get(safeOrigin(origin));
  if (!jar || jar.size === 0) return '';
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function clearPortalCookies(origin?: string): void {
  if (origin) portalCookies.delete(safeOrigin(origin));
  else portalCookies.clear();
}

/**
 * Clear every in-memory campusNet session / cookie / verified portal.
 * Called on account switch, unbind, mode switch and detected network changes.
 */
export function clearCampusNetSession(): void {
  demoLoggedIn = false;
  lastSession = null;
  verifiedPortal = null;
  lastPortalOrigin = null;
  lastNetworkSignature = null;
  portalCookies.clear();
}

// ── Trusted portal origin allowlist ──────────────────────────────────────────

export function isPortalTrusted(origin: string | null | undefined): boolean {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) return false;
  return isPortalOriginTrusted(normalized, getPreferences().trustedPortalOrigins);
}

/** Currently detected / verified portal origin in memory (normalized), or "". */
export function getCurrentCampusPortalOrigin(): string {
  return safeOrigin(verifiedPortal?.origin ?? lastSession?.portal?.origin ?? lastPortalOrigin ?? '');
}

/** Explicit user confirmation: trust a discovered portal origin for saved credentials. */
export async function trustPortalOrigin(origin: string): Promise<string[]> {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) throw new Error('无效的门户主机地址');
  const current = getPreferences().trustedPortalOrigins;
  const next = [...current.filter((item) => item !== normalized), normalized].slice(-20);
  await updatePreferences({ trustedPortalOrigins: next });
  return next;
}

export async function untrustPortalOrigin(origin: string): Promise<string[]> {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) return getPreferences().trustedPortalOrigins;
  // Revoking trust invalidates every in-flight login/logout for this domain
  // before the POST can fire, and drops cookies bound to that host.
  bumpDomainEpoch('campusnet');
  const next = getPreferences().trustedPortalOrigins.filter((item) => item !== normalized);
  await updatePreferences({ trustedPortalOrigins: next });
  clearPortalCookies(normalized);
  if (verifiedPortal && safeOrigin(verifiedPortal.origin) === normalized) verifiedPortal = null;
  if (lastPortalOrigin === normalized) lastPortalOrigin = null;
  if (lastSession?.portal && safeOrigin(lastSession.portal.origin) === normalized) {
    lastSession = { ...lastSession, portal: null };
  }
  return next;
}

// ── Network gate & buffered fetch ────────────────────────────────────────────

interface NetworkGate {
  allowed: boolean;
  isWifi: boolean;
  readError: boolean;
  changed: boolean;
  /** Snapshot signature (`type:connected:ip`) observed during this gate check. */
  signature: string;
}

function invalidatePortalState(): void {
  verifiedPortal = null;
  lastPortalOrigin = null;
  clearPortalCookies();
  if (lastSession?.portal) lastSession = { ...lastSession, portal: null };
}

async function checkNetworkGate(wifiOnly: boolean): Promise<NetworkGate> {
  try {
    const state = await Network.getNetworkStateAsync();
    let ip = '';
    try {
      const networkWithIp = Network as unknown as { getIpAddressAsync?: () => Promise<string> };
      if (typeof networkWithIp.getIpAddressAsync === 'function') {
        ip = (await networkWithIp.getIpAddressAsync()) ?? '';
      }
    } catch {
      ip = '';
    }
    const connected = state.isConnected === true;
    const isWifi = state.type === Network.NetworkStateType.WIFI && connected;
    const signature = `${String(state.type)}:${connected}:${ip}`;
    const changed = lastNetworkSignature !== null && lastNetworkSignature !== signature;
    lastNetworkSignature = signature;
    // Network switch / disconnect / reconnect / WiFi change invalidates cached
    // portal sessions and cookies immediately.
    if (changed || !connected) invalidatePortalState();
    if (wifiOnly) return { allowed: isWifi, isWifi, readError: false, changed, signature };
    // Even with the WiFi-only gate off, never send credentials on an offline transport.
    return { allowed: connected, isWifi, readError: false, changed, signature };
  } catch {
    return { allowed: false, isWifi: false, readError: true, changed: false, signature: '' };
  }
}

function gateBlockedMessage(readError: boolean): string {
  return readError
    ? '无法读取网络状态，已跳过校园网请求'
    : '需连接校园网 WiFi（已开启「仅 WiFi 探测」，非 WiFi 下不会发送任何探测或认证请求）';
}

async function bufferedFetch(url: string, init: RequestInit, timeoutMs: number): Promise<BufferedFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-cache, no-store');
    const response = await fetch(url, {
      ...init,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    // Read the full body while the timeout is still armed.
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      url: response.url || url,
      headers: response.headers,
      text,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeEndpoint(url: string, timeoutMs: number): Promise<RawProbe> {
  const started = Date.now();
  try {
    // Strictly manual redirects: never follow a redirect while probing.
    const response = await bufferedFetch(
      url,
      {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'text/html,application/xhtml+xml' },
      },
      timeoutMs,
    );
    logRequest({
      service: 'campusnet',
      method: 'GET',
      url,
      status: response.status,
      ok: response.ok,
      durationMs: Date.now() - started,
      note: 'captive-probe(manual)',
    });
    const location = response.headers.get('location');
    const body = response.status >= 200 && response.status < 300 ? response.text : null;
    // Only record finalUrl when a real redirect changed the URL away from the probe URL.
    const finalUrl = response.url && response.url !== url ? response.url : null;
    return {
      status: response.status,
      location,
      finalUrl,
      body,
      probeUrl: url,
    };
  } catch {
    logRequest({
      service: 'campusnet',
      method: 'GET',
      url,
      status: 'error',
      ok: false,
      durationMs: Date.now() - started,
      note: 'captive-probe(manual)',
    });
    return { status: 0, failed: true, probeUrl: url };
  }
}

/** Logged variant for portal page / login / logout calls (never logs bodies or credentials). */
async function campusFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  note: string,
): Promise<BufferedFetchResult> {
  const started = Date.now();
  const method = (init.method ?? 'GET').toUpperCase();
  try {
    const response = await bufferedFetch(url, init, timeoutMs);
    logRequest({
      service: 'campusnet',
      method,
      url,
      status: response.status,
      ok: response.ok,
      durationMs: Date.now() - started,
      note,
    });
    return response;
  } catch (error) {
    logRequest({
      service: 'campusnet',
      method,
      url,
      status: 'error',
      ok: false,
      durationMs: Date.now() - started,
      note,
    });
    throw error;
  }
}

class UntrustedPortalAbortError extends Error {
  constructor() {
    super('认证门户主机信任已撤销');
    this.name = 'UntrustedPortalAbortError';
  }
}

/**
 * Portal page / login / logout requests ALWAYS use redirect: 'manual'. Any
 * redirect target is validated against the trusted portal origin before it is
 * followed or its cookies are absorbed; 301/302/303 switch to GET without
 * re-sending credential bodies.
 */
async function campusFetchSameOrigin(
  startUrl: string,
  expectedOrigin: string,
  init: RequestInit,
  timeoutMs: number,
  note: string,
  onResponse?: (response: BufferedFetchResult) => void,
  guard?: () => void,
): Promise<BufferedFetchResult> {
  const expected = safeOrigin(expectedOrigin);
  if (!expected) throw new Error('门户主机地址无效');
  let currentUrl = startUrl;
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;
  let headers = new Headers(init.headers);
  let redirects = 0;

  while (true) {
    guard?.();
    let currentOrigin = '';
    try {
      currentOrigin = safeOrigin(new URL(currentUrl).origin);
    } catch {
      currentOrigin = '';
    }
    if (!currentOrigin || currentOrigin !== expected) throw new Error('已阻止跨站门户请求');

    const response = await campusFetch(
      currentUrl,
      {
        ...init,
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        redirect: 'manual',
      },
      timeoutMs,
      note,
    );

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;
    const location = isRedirect ? response.headers.get('location') : null;
    if (!location) {
      onResponse?.(response);
      return response;
    }

    let target: URL;
    try {
      target = new URL(location, currentUrl);
    } catch {
      throw new Error('门户重定向地址无效');
    }
    if (
      (target.protocol !== 'http:' && target.protocol !== 'https:') ||
      safeOrigin(target.origin) !== expected
    ) {
      throw new Error('已阻止跨站门户重定向');
    }
    if (response.status === 307 || response.status === 308 || redirects >= 3) {
      onResponse?.(response);
      return response;
    }
    onResponse?.(response);
    // Re-check trust / epoch BEFORE following a same-origin redirect and refresh
    // the Cookie header from the current jar (never carry stale/revoked cookies).
    guard?.();
    currentUrl = target.toString();
    redirects += 1;
    method = 'GET';
    body = undefined;
    headers = new Headers(headers);
    headers.delete('Content-Type');
    headers.delete('Content-Length');
    const freshCookie = portalCookieHeader(expected);
    if (freshCookie) headers.set('Cookie', freshCookie);
    else headers.delete('Cookie');
  }
}

function parseEportalStructured(text: string): { structured: boolean; ok: boolean; message: string } {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return { structured: false, ok: false, message: '' };
    const raw = json.result ?? json.code ?? json.status;
    const message = String(json.message ?? json.msg ?? '');
    if (raw === undefined || raw === null) return { structured: false, ok: false, message };
    const result = String(raw).toLowerCase();
    return {
      structured: true,
      ok: result === 'success' || result === 'ok' || result === '1' || result === 'true',
      message,
    };
  } catch {
    return { structured: false, ok: false, message: '' };
  }
}

function demoSession(): CampusNetSession {
  if (demoLoggedIn) {
    return session('online', '校园网已联网，可正常访问互联网（演示模式）', null, 'http://5.5.5.5', true);
  }
  return session(
    'unauth',
    '已发现柠檬 WiFi 认证门户，完成认证后即可上网（演示模式：任意账号密码均可登录）',
    buildDemoPortal(),
    'http://5.5.5.5',
    true,
  );
}

// ── Probe status ─────────────────────────────────────────────────────────────

/**
 * Probe campus network status.
 * In live mode, when WiFi-only gating is ON, any non-WiFi state returns
 * `offline` immediately WITHOUT issuing network requests. Network switches
 * clear stale portal cookies / verified portal origins.
 */
export async function probeStatus(options: { force?: boolean; wifiOnly?: boolean } = {}): Promise<CampusNetSession> {
  if (isDemo()) {
    const epoch = getDomainEpoch('campusnet');
    await sleep(220);
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return lastSession ?? session('offline', '账号或数据模式已切换，已丢弃过期探测结果', null, undefined, false);
    }
    if (!isDemo()) {
      return lastSession ?? session('offline', '账号或数据模式已切换，已丢弃过期探测结果', null, undefined, false);
    }
    lastSession = demoSession();
    return lastSession;
  }

  const epoch = getDomainEpoch('campusnet');
  const wifiOnly = options.wifiOnly ?? getPreferences().campusNetWifiOnly;
  const gate = await checkNetworkGate(wifiOnly);
  if (epoch !== getDomainEpoch('campusnet')) {
    return lastSession ?? session('offline', '账号或数据模式已切换，已丢弃过期探测结果', null, undefined, false);
  }
  if (!gate.allowed) {
    // Leaving WiFi / losing transport is a network switch → drop portal session & cookies.
    invalidatePortalState();
    lastSession = session('offline', gateBlockedMessage(gate.readError), null, undefined, false);
    return lastSession;
  }

  let lastClassification: ReturnType<typeof classifyCaptiveProbe> | null = null;
  let lastUnparsedPortal: { url: string } | null = null;
  for (const url of CAPTIVE_PROBE_URLS) {
    const raw = await probeEndpoint(url, 4500);
    if (epoch !== getDomainEpoch('campusnet')) {
      return lastSession ?? session('offline', '账号或数据模式已切换，已丢弃过期探测结果', null, undefined, false);
    }
    const classified = classifyCaptiveProbe(raw);
    if (classified.status === 'online') {
      lastSession = session('online', '校园网已联网，可正常访问互联网', null, url, true);
      return lastSession;
    }
    if (classified.status === 'unauth') {
      if (classified.portal) {
        const incomingOrigin = safeOrigin(classified.portal.origin);
        // Portal origin changed → treat as network switch: clear old cookies & verified portal.
        if (
          (verifiedPortal && safeOrigin(verifiedPortal.origin) !== incomingOrigin) ||
          (lastPortalOrigin && lastPortalOrigin !== incomingOrigin)
        ) {
          verifiedPortal = null;
          clearPortalCookies();
        }
        lastPortalOrigin = incomingOrigin;
        lastSession = session('unauth', '已发现柠檬 WiFi 认证门户，登录后即可上网', classified.portal, url, true);
        return lastSession;
      }
      // Redirected to an unparsed page: try the remaining probe URL (which may
      // return an explicit 204 / Apple Success) before reporting unauth.
      lastUnparsedPortal = { url };
      lastClassification = classified;
      continue;
    }
    lastClassification = classified;
  }

  if (lastUnparsedPortal) {
    lastSession = session(
      'unauth',
      '网络被重定向到认证页面，但未能解析出接入参数',
      null,
      lastUnparsedPortal.url,
      true,
    );
    return lastSession;
  }

  // Confirmed offline → clear portal session state (network changed/unreachable).
  invalidatePortalState();
  lastSession = session(
    'offline',
    lastClassification?.reason === 'no-response'
      ? '未检测到认证网关响应，请确认已连接校园网 WiFi 后重试'
      : '当前网络不可用，请检查 WiFi 连接后重试',
    null,
    undefined,
    true,
  );
  return lastSession;
}

// ── Credential resolution (bound to portal origin) ───────────────────────────

type CredentialResolution =
  | { ok: true; username: string; password: string }
  | { ok: false; reason: 'missing' | 'requires-rebind' | 'requires-password'; message: string };

async function resolveCampusCredentials(
  portalOrigin: string,
  override?: { username?: string; password?: string },
): Promise<CredentialResolution> {
  const stored = await loadCredentials('campusnet');
  const storedUser = stored?.username?.trim() ?? '';
  const storedPass = stored?.password ?? '';
  const storedOrigin = (stored?.origin ?? '').trim().toLowerCase();
  const targetOrigin = normalizePortalOrigin(portalOrigin);
  const typedUser = override?.username?.trim() ?? '';
  const typedPass = override?.password ?? '';

  if (typedPass) {
    const username = typedUser || storedUser;
    if (!username) {
      return { ok: false, reason: 'missing', message: '请填写校园网账号与密码' };
    }
    return { ok: true, username, password: typedPass };
  }

  if (typedUser) {
    if (storedUser && storedPass && storedUser.toLowerCase() === typedUser.toLowerCase() && storedOrigin === targetOrigin) {
      return { ok: true, username: typedUser, password: storedPass };
    }
    return {
      ok: false,
      reason: 'requires-password',
      message: '账号已修改或门户主机已变化，请重新输入校园网密码',
    };
  }

  if (!storedUser || !storedPass) {
    return { ok: false, reason: 'missing', message: '请先填写并保存校园网账号与密码' };
  }
  if (!storedOrigin || storedOrigin !== targetOrigin) {
    return {
      ok: false,
      reason: 'requires-rebind',
      message: '已保存的校园网密码绑定到其他门户主机，请重新输入密码认证或在设置中重新保存账号',
    };
  }
  return { ok: true, username: storedUser, password: storedPass };
}

async function resolveDemoCredentials(
  override?: { username?: string; password?: string },
): Promise<{ username: string; password: string } | null> {
  const stored = await loadCredentials('campusnet');
  const username = override?.username?.trim() || stored?.username?.trim() || '';
  const password = override?.password || stored?.password || '';
  if (!username || !password) return null;
  return { username, password };
}

// ── Login / logout / relogin ─────────────────────────────────────────────────

export interface CampusLoginResult extends CampusNetActionResult {
  session: CampusNetSession;
}

/** Log in against the discovered eportal (or simulate in demo mode). */
export async function login(
  targetPortal?: ParsedPortal | null,
  overrideCredentials?: { username?: string; password?: string },
): Promise<CampusLoginResult> {
  if (isDemo()) {
    const epoch = getDomainEpoch('campusnet');
    const staleDemo = (): CampusLoginResult => ({
      ok: false,
      message: '账号或数据模式已切换，已取消认证',
      session: lastSession ?? session('offline', '会话已切换', null, undefined, false),
    });
    const creds = await resolveDemoCredentials(overrideCredentials);
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return staleDemo();
    }
    if (!isDemo()) return staleDemo();
    if (!creds) {
      return {
        ok: false,
        message: '请先填写并保存校园网账号与密码',
        session: lastSession ?? demoSession(),
      };
    }
    await sleep(320);
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return staleDemo();
    }
    if (!isDemo()) return staleDemo();
    if (creds.password.toLowerCase() === 'error') {
      return { ok: false, message: '认证失败：账号或密码错误（演示：输入 error 可模拟失败）', session: demoSession() };
    }
    demoLoggedIn = true;
    lastSession = demoSession();
    return { ok: true, message: '认证成功，已连接校园网（演示模式）', session: lastSession };
  }

  const epoch = getDomainEpoch('campusnet');
  const wifiOnly = getPreferences().campusNetWifiOnly;
  // WiFi gate before doing anything. Capture this login attempt's own network
  // signature so concurrent probes cannot mask an IP/network change mid-login.
  const gate = await checkNetworkGate(wifiOnly);
  if (!gate.allowed) {
    invalidatePortalState();
    lastSession = session('offline', gateBlockedMessage(gate.readError), null, undefined, false);
    return { ok: false, message: gateBlockedMessage(gate.readError), session: lastSession };
  }
  const loginNetworkSignature = gate.signature;

  const portal = targetPortal ?? lastSession?.portal ?? verifiedPortal ?? null;
  if (!portal) {
    return {
      ok: false,
      message: '尚未探测到柠檬 WiFi 认证门户，请先连接校园网 WiFi 并重新探测',
      session: lastSession ?? session('offline', '未发现认证门户', null, undefined, true),
    };
  }
  const origin = normalizePortalOrigin(portal.origin);
  if (!origin) {
    return { ok: false, message: '认证门户地址无效，已拒绝提交账号密码', session: lastSession ?? session('offline', '门户无效', null) };
  }
  // Never auto-submit credentials to an arbitrary redirected origin.
  if (!isPortalTrusted(origin)) {
    const blocked = lastSession ?? session('unauth', '发现未信任的认证门户', portal, undefined, true);
    return {
      ok: false,
      untrustedPortal: true,
      portalOrigin: origin,
      message: `发现未受信任的认证门户主机 ${origin.replace(/^https?:\/\//, '')}，请先确认信任该门户主机后再提交账号密码`,
      session: blocked,
    };
  }

  const resolved = await resolveCampusCredentials(origin, overrideCredentials);
  if (!resolved.ok) {
    return {
      ok: false,
      message: resolved.reason === 'missing' ? '请先填写并保存校园网账号与密码' : resolved.message,
      session: lastSession ?? session('unauth', '等待认证', portal, undefined, true),
    };
  }
  const creds = { username: resolved.username, password: resolved.password };
  if (epoch !== getDomainEpoch('campusnet')) {
    return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
  }

  try {
    const assertStillTrustedAndCurrent = () => {
      if (!isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)) {
        throw new UntrustedPortalAbortError();
      }
      assertDomainEpoch('campusnet', epoch);
    };

    // Prime cookies from the portal page: redirect: 'manual' + same-origin
    // redirect validation + live trust/epoch guard before every hop.
    try {
      await campusFetchSameOrigin(
        portal.portalUrl,
        origin,
        { method: 'GET', headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'manual' },
        6000,
        'portal-page',
        (page) => {
          if (
            epoch === getDomainEpoch('campusnet') &&
            isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)
          ) {
            absorbPortalCookies(origin, page.headers);
          }
        },
        assertStillTrustedAndCurrent,
      );
    } catch (error) {
      if (error instanceof UntrustedPortalAbortError) {
        const blocked = lastSession ?? session('unauth', '发现未信任的认证门户', portal, undefined, true);
        return {
          ok: false,
          untrustedPortal: true,
          portalOrigin: origin,
          message: `认证门户主机 ${origin.replace(/^https?:\/\//, '')} 的信任已被撤销，已取消提交账号密码`,
          session: blocked,
        };
      }
      if (error instanceof Error && error.name === 'StaleSessionError') {
        return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
      }
      // Portal page priming is best-effort; the login interface may still accept us.
    }

    // Re-check WiFi state & IP stability immediately before submitting credentials.
    // Compare against this login call's own initial signature so concurrent
    // probeStatus()/probeForTest() updates to shared state cannot hide an IP switch.
    const recheck = await checkNetworkGate(wifiOnly);
    const networkChangedSinceLoginStart =
      recheck.changed || (loginNetworkSignature !== '' && recheck.signature !== loginNetworkSignature);
    if (!recheck.allowed || networkChangedSinceLoginStart) {
      invalidatePortalState();
      const msg = networkChangedSinceLoginStart
        ? '检测到网络或 IP 已切换，已取消本次认证，请重新探测门户'
        : gateBlockedMessage(recheck.readError);
      lastSession = session(recheck.allowed ? 'unauth' : 'offline', msg, null, undefined, recheck.isWifi);
      return { ok: false, message: msg, session: lastSession };
    }
    // Trust revocation during the portal-page pre-request must abort before
    // anything else and surface the untrusted-portal state (no POST).
    if (!isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)) {
      const blocked = lastSession ?? session('unauth', '发现未信任的认证门户', portal, undefined, true);
      return {
        ok: false,
        untrustedPortal: true,
        portalOrigin: origin,
        message: `认证门户主机 ${origin.replace(/^https?:\/\//, '')} 的信任已被撤销，已取消提交账号密码`,
        session: blocked,
      };
    }
    if (epoch !== getDomainEpoch('campusnet')) {
      return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
    }

    const body = new URLSearchParams({
      userId: creds.username,
      password: creds.password,
      service: portal.ssid ?? '',
      queryString: buildPortalQueryString(portal),
      operatorPwd: '',
      operatorUserId: '',
      validcode: '',
      passwordEncrypt: 'false',
    }).toString();

    const cookie = portalCookieHeader(origin);
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'application/json, text/plain, */*',
    };
    if (cookie) headers.Cookie = cookie;

    // Final re-validation IMMEDIATELY before the credential POST: trust may have
    // been revoked and the epoch may have moved while priming the portal page.
    const trustedNow = isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins);
    if (!trustedNow) {
      const blocked = lastSession ?? session('unauth', '发现未信任的认证门户', portal, undefined, true);
      return {
        ok: false,
        untrustedPortal: true,
        portalOrigin: origin,
        message: `认证门户主机 ${origin.replace(/^https?:\/\//, '')} 的信任已被撤销，已取消提交账号密码`,
        session: blocked,
      };
    }
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
    }

    const response = await campusFetchSameOrigin(
      `${origin}/eportal/InterFace.do?method=login`,
      origin,
      {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
      },
      9000,
      'eportal-login',
      (res) => {
        if (
          epoch === getDomainEpoch('campusnet') &&
          isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)
        ) {
          absorbPortalCookies(origin, res.headers);
        }
      },
      assertStillTrustedAndCurrent,
    );
    if (epoch !== getDomainEpoch('campusnet')) {
      return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
    }
    const text = response.text;
    const parsed = parseEportalStructured(text);
    let ok: boolean;
    let message = parsed.message;
    if (parsed.structured) {
      ok = response.ok && parsed.ok;
    } else {
      ok = response.ok && /success|成功|wlanuserip|上网成功/i.test(text);
      message = text.slice(0, 120);
    }

    if (!ok) {
      return {
        ok: false,
        message: message ? `认证失败：${message}` : '认证失败，请检查账号密码或所选运营商',
        session: lastSession ?? demoSession(),
      };
    }

    // Keep the verified portal separately from probeStatus so logout/relogin works while online.
    verifiedPortal = portal;
    lastPortalOrigin = origin;

    // Confirm by re-probing; if still behind the portal, report failure honestly.
    const confirmed = await probeStatus({ force: true });
    if (confirmed.status === 'online') {
      return { ok: true, message: '认证成功，已连接校园网', session: confirmed };
    }
    return { ok: true, message: '认证请求已被门户接受，但尚未检测到联网，请稍候重新探测', session: confirmed };
  } catch (error) {
    if (error instanceof UntrustedPortalAbortError) {
      const blocked = lastSession ?? session('unauth', '发现未信任的认证门户', portal, undefined, true);
      return {
        ok: false,
        untrustedPortal: true,
        portalOrigin: origin,
        message: `认证门户主机 ${origin.replace(/^https?:\/\//, '')} 的信任已被撤销，已取消提交账号密码`,
        session: blocked,
      };
    }
    if (error instanceof Error && error.name === 'StaleSessionError') {
      return { ok: false, message: '账号或数据模式已切换，已取消认证', session: lastSession ?? demoSession() };
    }
    return { ok: false, message: '无法连接柠檬 WiFi 门户，请确认仍在校园网 WiFi 下', session: lastSession ?? demoSession() };
  }
}

/** Take the device offline from the campus network. */
export async function logout(): Promise<CampusLoginResult> {
  if (isDemo()) {
    const epoch = getDomainEpoch('campusnet');
    await sleep(220);
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return { ok: false, message: '账号或数据模式已切换，已丢弃过期下线结果', session: lastSession ?? session('offline', '会话已切换', null, undefined, false) };
    }
    if (!isDemo()) {
      return { ok: false, message: '账号或数据模式已切换，已丢弃过期下线结果', session: lastSession ?? session('offline', '会话已切换', null, undefined, false) };
    }
    demoLoggedIn = false;
    lastSession = demoSession();
    return { ok: true, message: '已下线（演示模式）', session: lastSession };
  }

  const wifiOnly = getPreferences().campusNetWifiOnly;
  const gate = await checkNetworkGate(wifiOnly);
  if (!gate.allowed) {
    invalidatePortalState();
    lastSession = session('offline', gateBlockedMessage(gate.readError), null, undefined, false);
    return { ok: false, message: gateBlockedMessage(gate.readError), session: lastSession };
  }

  let target = verifiedPortal ?? lastSession?.portal ?? null;
  if (!target) {
    const probed = await probeStatus({ force: true });
    target = verifiedPortal ?? probed.portal ?? lastSession?.portal ?? null;
    if (!target) {
      return { ok: false, message: '当前未发现校园网认证门户，无需下线', session: probed };
    }
  }
  const origin = normalizePortalOrigin(target.origin);
  if (!origin || !isPortalTrusted(origin)) {
    return {
      ok: false,
      message: '认证门户主机未受信任，已拒绝发送下线请求',
      session: lastSession ?? session('unauth', '未信任的门户', target, undefined, true),
    };
  }

  const epoch = getDomainEpoch('campusnet');
  try {
    const cookie = portalCookieHeader(origin);
    const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*' };
    if (cookie) headers.Cookie = cookie;
    // Re-validate trust + epoch immediately before the request.
    if (!isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)) {
      return {
        ok: false,
        message: '认证门户主机未受信任，已拒绝发送下线请求',
        session: lastSession ?? session('unauth', '未信任的门户', target, undefined, true),
      };
    }
    assertDomainEpoch('campusnet', epoch);
    const assertLogoutGuard = () => {
      if (!isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)) {
        throw new UntrustedPortalAbortError();
      }
      assertDomainEpoch('campusnet', epoch);
    };
    const response = await campusFetchSameOrigin(
      `${origin}/eportal/InterFace.do?method=logout`,
      origin,
      { method: 'GET', headers, redirect: 'manual' },
      7000,
      'eportal-logout',
      (res) => {
        if (
          epoch === getDomainEpoch('campusnet') &&
          isPortalOriginTrusted(origin, getPreferences().trustedPortalOrigins)
        ) {
          absorbPortalCookies(origin, res.headers);
        }
      },
      assertLogoutGuard,
    );
    if (epoch !== getDomainEpoch('campusnet')) {
      return { ok: false, message: '账号或数据模式已切换，已丢弃过期下线结果', session: lastSession ?? session('offline', '会话已切换', null) };
    }
    const parsed = parseEportalStructured(response.text);
    const businessOk = parsed.structured
      ? parsed.ok
      : !/失败|错误|error|fail/i.test(response.text);
    if (!response.ok || !businessOk) {
      // Keep the verified portal session + cookies so the user can retry logout.
      return {
        ok: false,
        message: parsed.message
          ? `下线失败：${parsed.message}`
          : `下线请求失败（HTTP ${response.status}），已保留当前认证会话，可稍后重试`,
        session: lastSession ?? session('online', '下线失败，认证会话仍保留', target, undefined, true),
      };
    }
    absorbPortalCookies(origin, response.headers);
    // Logout completed: drop verified portal + cookies for this origin.
    verifiedPortal = null;
    if (lastPortalOrigin === origin) lastPortalOrigin = null;
    clearPortalCookies(origin);
    const fresh = await probeStatus({ force: true });
    return {
      ok: true,
      message: fresh.status === 'online' ? '已发送下线请求，但网络仍显示在线' : '已下线，断开校园网连接',
      session: fresh,
    };
  } catch {
    return { ok: false, message: '下线请求失败，请稍后重试', session: lastSession ?? session('offline', '下线失败', null) };
  }
}

/** Logout then login again using stored credentials. */
export async function relogin(): Promise<CampusLoginResult> {
  if (isDemo()) {
    const epoch = getDomainEpoch('campusnet');
    const creds = await resolveDemoCredentials();
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return { ok: false, message: '账号或数据模式已切换，已取消重登', session: lastSession ?? session('offline', '会话已切换', null, undefined, false) };
    }
    if (!isDemo()) {
      return { ok: false, message: '账号或数据模式已切换，已取消重登', session: lastSession ?? session('offline', '会话已切换', null, undefined, false) };
    }
    if (!creds) return { ok: false, message: '请先在「设置 → 柠檬 WiFi」保存账号与密码', session: demoSession() };
    demoLoggedIn = false;
    return login(null, creds);
  }

  const wifiOnly = getPreferences().campusNetWifiOnly;
  const gate = await checkNetworkGate(wifiOnly);
  if (!gate.allowed) {
    invalidatePortalState();
    lastSession = session('offline', gateBlockedMessage(gate.readError), null, undefined, false);
    return { ok: false, message: gateBlockedMessage(gate.readError), session: lastSession };
  }

  let current = lastSession ?? (await probeStatus({ force: true }));
  if (current.status === 'offline') {
    return { ok: false, message: '当前未连接校园网 WiFi，无法重登', session: current };
  }
  let portal = verifiedPortal ?? current.portal ?? null;
  if (!portal) {
    const probed = await probeStatus({ force: true });
    portal = verifiedPortal ?? probed.portal ?? null;
    if (!portal) {
      return { ok: false, message: '未发现认证门户，请重新探测校园网状态', session: probed };
    }
  }
  const origin = normalizePortalOrigin(portal.origin);
  if (!origin || !isPortalTrusted(origin)) {
    return {
      ok: false,
      untrustedPortal: true,
      portalOrigin: origin || undefined,
      message: '认证门户主机未受信任，已拒绝提交已保存的校园网凭据',
      session: current,
    };
  }
  // Verify stored credentials are bound to THIS portal origin before logging out.
  const resolved = await resolveCampusCredentials(origin);
  if (!resolved.ok) {
    return {
      ok: false,
      message: resolved.reason === 'missing' ? '请先在「设置 → 柠檬 WiFi」保存账号与密码' : resolved.message,
      session: current,
    };
  }

  if (current.status === 'online') {
    const out = await logout();
    if (!out.ok) return out;
    current = out.session ?? lastSession ?? current;
  }
  return login(portal);
}

/** Settings → 测试联通: probes without mutating login state; honours the unsaved WiFi-only toggle. */
export async function probeForTest(options: { wifiOnly?: boolean } = {}): Promise<ServiceProbeResult> {
  const started = Date.now();
  if (isDemo()) {
    const epoch = getDomainEpoch('campusnet');
    await sleep(160);
    try {
      assertDomainEpoch('campusnet', epoch);
    } catch {
      return { ok: false, latencyMs: Date.now() - started, message: '账号或数据模式已切换，已丢弃过期探测结果' };
    }
    if (!isDemo()) {
      return { ok: false, latencyMs: Date.now() - started, message: '账号或数据模式已切换，已丢弃过期探测结果' };
    }
    return { ok: true, latencyMs: 17, message: '演示模式：柠檬 WiFi 探测流程可用（实网模式下才会发起 302 探测）' };
  }
  const wifiOnly = options.wifiOnly ?? getPreferences().campusNetWifiOnly;
  const gate = await checkNetworkGate(wifiOnly);
  if (!gate.allowed) {
    return { ok: false, latencyMs: Date.now() - started, message: gateBlockedMessage(gate.readError) };
  }
  const raw = await probeEndpoint(CAPTIVE_PROBE_URLS[0], 4500);
  const classified = classifyCaptiveProbe(raw);
  const latencyMs = Date.now() - started;
  if (classified.status === 'offline') {
    return { ok: false, latencyMs, message: '探测无响应：请确认已连接校园网 WiFi（5.5.5.5 未返回 302 门户地址）' };
  }
  if (classified.status === 'online') {
    return { ok: true, latencyMs, message: `探测成功（${latencyMs} ms）：当前校园网已联网` };
  }
  if (!classified.portal) {
    return {
      ok: true,
      latencyMs,
      message: `探测成功（${latencyMs} ms）：网络被重定向到未识别页面，未解析出门户参数`,
    };
  }
  const trusted = isPortalTrusted(classified.portal.origin);
  return {
    ok: true,
    latencyMs,
    message: `探测成功（${latencyMs} ms）：已捕获 302 认证门户${
      classified.portal.userIp ? `，本机 IP ${classified.portal.userIp}` : ''
    }${trusted ? '' : '（新门户主机，提交账号前需确认信任）'}`,
  };
}

/** Test helper / logout cleanup. */
export function resetCampusNetDemoState(): void {
  clearCampusNetSession();
}

export function getLastCampusSession(): CampusNetSession | null {
  return lastSession;
}

export function getVerifiedPortal(): ParsedPortal | null {
  return verifiedPortal;
}

/** Number of origins with cached portal cookies (test/debug helper). */
export function getPortalCookieOriginCount(): number {
  return portalCookies.size;
}
