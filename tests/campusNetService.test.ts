import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }));
const net = vi.hoisted(() => ({
  state: { type: 'WIFI', isConnected: true } as { type: string; isConnected: boolean },
}));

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

vi.mock('expo-network', () => ({
  NetworkStateType: { WIFI: 'WIFI', CELLULAR: 'CELLULAR', NONE: 'NONE', UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: vi.fn(async () => net.state),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearCampusNetSession,
  getLastCampusSession,
  getPortalCookieOriginCount,
  getVerifiedPortal,
  login,
  logout,
  probeForTest,
  probeStatus,
  relogin,
  trustPortalOrigin,
  untrustPortalOrigin,
} from '@/services/campusNet';
import { bumpDomainEpoch } from '@/storage/cache';
import { saveCredentials } from '@/storage/credentials';
import { getPreferences, resetPreferencesInMemory, updatePreferences } from '@/storage/preferences';
import { parseCaptivePortalLocation } from '@/utils/campusNetParser';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;
const PORTAL_ORIGIN = 'http://10.200.1.2:8080';
const LEMON_URL =
  'http://10.200.1.2:8080/eportal/index.jsp?wlanuserip=10.12.34.56&wlanacname=BRAS-QY-01&wlanacip=10.200.0.1&usermac=AA-BB-CC-DD-EE-FF&vlan=1234&ssid=CMCC-EDU';

function makeResponse(status: number, body = '', headers: Record<string, string> = {}, url = '') {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers(headers),
    text: async () => body,
  };
}

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  clearCampusNetSession();
  resetPreferencesInMemory();
  net.state = { type: 'WIFI', isConnected: true };
  await updatePreferences({ demoMode: false, campusNetWifiOnly: true, trustedPortalOrigins: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('campusNet trusted portal security', () => {
  it('rejects login to an untrusted redirected portal origin without sending any request', async () => {
    await saveCredentials('campusnet', { username: '2024310205', password: 'pw', origin: PORTAL_ORIGIN });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const portal = parseCaptivePortalLocation(LEMON_URL)!;

    const result = await login(portal);
    expect(result.ok).toBe(false);
    expect(result.untrustedPortal).toBe(true);
    expect(result.portalOrigin).toBe(PORTAL_ORIGIN);
    expect(result.message).toMatch(/未受信任|未信任/);
    expect(fetchMock).not.toHaveBeenCalled();

    // Even explicitly typed credentials are not submitted before the host is trusted.
    const typed = await login(portal, { username: 'u', password: 'p' });
    expect(typed.ok).toBe(false);
    expect(typed.untrustedPortal).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows trusting / untrusting portal origins explicitly', async () => {
    expect(getPreferences().trustedPortalOrigins).toEqual([]);
    await trustPortalOrigin(PORTAL_ORIGIN);
    expect(getPreferences().trustedPortalOrigins).toEqual([PORTAL_ORIGIN]);
    await untrustPortalOrigin(PORTAL_ORIGIN);
    expect(getPreferences().trustedPortalOrigins).toEqual([]);
  });

  it('keeps a verified portal separate from probeStatus so logout works while online, scoping cookies by origin', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    let phase: 'before-logout' | 'after-logout' = 'before-logout';
    let loginInit: RequestInit | undefined;
    let logoutInit: RequestInit | undefined;
    let logoutUrl = '';

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`)) {
        return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=abc123; Path=/' }, url);
      }
      if (method === 'POST' && url === `${PORTAL_ORIGIN}/eportal/InterFace.do?method=login`) {
        loginInit = init;
        return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
      }
      if (url === 'http://5.5.5.5') {
        if (phase === 'before-logout') return makeResponse(204, '', {}, url);
        return makeResponse(302, '', { location: LEMON_URL }, url);
      }
      if (url === `${PORTAL_ORIGIN}/eportal/InterFace.do?method=logout`) {
        logoutUrl = url;
        logoutInit = init;
        phase = 'after-logout';
        return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
      }
      return makeResponse(404, '', {}, url);
    });
    vi.stubGlobal('fetch', fetchMock);

    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const loginResult = await login(portal);
    expect(loginResult.ok).toBe(true);
    expect(loginResult.session.status).toBe('online');
    // probeStatus is online with portal = null, yet verifiedPortal is preserved separately.
    expect(getLastCampusSession()?.portal).toBeNull();
    expect(getVerifiedPortal()?.origin).toBe(PORTAL_ORIGIN);
    expect(getPortalCookieOriginCount()).toBe(1);
    const loginHeaders = loginInit?.headers as Headers;
    expect(loginHeaders.get('Cookie')).toContain('JSESSIONID=abc123');
    expect(loginInit?.redirect).toBe('manual');
    expect(loginInit?.credentials).toBe('omit');
    // Every request (portal page / probes / login / logout) uses manual redirects + omitted native cookies.
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit | undefined;
      expect(init?.redirect).toBe('manual');
      expect(init?.credentials).toBe('omit');
    }

    const logoutResult = await logout();
    expect(logoutResult.ok).toBe(true);
    expect(logoutUrl).toBe(`${PORTAL_ORIGIN}/eportal/InterFace.do?method=logout`);
    const logoutHeaders = logoutInit?.headers as Headers;
    expect(logoutHeaders.get('Cookie')).toContain('JSESSIONID=abc123');
    expect(logoutInit?.redirect).toBe('manual');
    expect(logoutInit?.credentials).toBe('omit');
    expect(getVerifiedPortal()).toBeNull();
    expect(getPortalCookieOriginCount()).toBe(0);
    expect(logoutResult.session.status).toBe('unauth');
    expect(logoutResult.session.portal?.origin).toBe(PORTAL_ORIGIN);
  });

  it('aborts the credential POST when portal trust is revoked while the portal page is loading', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`)) {
        await untrustPortalOrigin(PORTAL_ORIGIN);
        return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=shouldnotkeep; Path=/' }, url);
      }
      return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
    });
    vi.stubGlobal('fetch', fetchMock);
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const result = await login(portal);
    expect(result.ok).toBe(false);
    expect(result.untrustedPortal).toBe(true);
    const postCalls = fetchMock.mock.calls.filter(
      ([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase() === 'POST',
    );
    expect(postCalls).toHaveLength(0);
    expect(getVerifiedPortal()).toBeNull();
    expect(getPortalCookieOriginCount()).toBe(0);
  });

  it('does not follow cross-origin portal redirects and never leaks cookies to the redirect target', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    let loginInit: RequestInit | undefined;
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`)) {
        return makeResponse(
          302,
          '',
          { location: 'http://evil.example.com/steal', 'set-cookie': 'LEAKED=1; Path=/' },
          url,
        );
      }
      if (method === 'POST' && url === `${PORTAL_ORIGIN}/eportal/InterFace.do?method=login`) {
        loginInit = init;
        return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
      }
      if (url === 'http://5.5.5.5' || url.startsWith('http://captive.apple.com')) {
        return makeResponse(204, '', {}, url);
      }
      return makeResponse(404, '', {}, url);
    });
    vi.stubGlobal('fetch', fetchMock);
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const result = await login(portal);
    expect(result.ok).toBe(true);
    expect(calls.some((c) => c.url.includes('evil.example.com'))).toBe(false);
    const pageCall = calls.find((c) => c.url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`));
    expect(pageCall?.init?.redirect).toBe('manual');
    expect(pageCall?.init?.credentials).toBe('omit');
    expect(loginInit?.redirect).toBe('manual');
    expect(loginInit?.credentials).toBe('omit');
    const loginHeaders = loginInit?.headers as Headers;
    expect(loginHeaders.get('Cookie') ?? '').not.toContain('LEAKED');
    // Cookies from the cross-origin redirect target were never absorbed.
    expect(getPortalCookieOriginCount()).toBe(0);
  });

  it('keeps the verified session and returns ok:false when logout returns HTTP 500', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'GET' && url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`)) {
          return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=keep; Path=/' }, url);
        }
        if (method === 'POST' && url.includes('method=login')) {
          return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
        }
        if (url === 'http://5.5.5.5' || url.startsWith('http://captive.apple.com')) {
          return makeResponse(204, '', {}, url);
        }
        if (url.includes('method=logout')) {
          return makeResponse(500, JSON.stringify({ result: 'fail', message: 'server error' }), {}, url);
        }
        return makeResponse(404, '', {}, url);
      }),
    );
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const loginResult = await login(portal);
    expect(loginResult.ok).toBe(true);
    expect(getVerifiedPortal()?.origin).toBe(PORTAL_ORIGIN);
    expect(getPortalCookieOriginCount()).toBe(1);

    const out = await logout();
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/下线.*失败|HTTP 500/);
    expect(getVerifiedPortal()?.origin).toBe(PORTAL_ORIGIN);
    expect(getPortalCookieOriginCount()).toBe(1);
    expect(out.session.status).not.toBe('offline');
  });
});

describe('campusNet probe classification & WiFi gate', () => {
  it('never classifies arbitrary 200 HTML as online', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) =>
        makeResponse(200, '<html><body>captive gateway placeholder</body></html>', {}, String(input)),
      ),
    );
    const session = await probeStatus({ force: true });
    expect(session.status).toBe('unauth');
    expect(session.status).not.toBe('online');
  });

  it('falls through to the next probe URL when the first redirects to an unparsed page, accepting only 204 / Apple Success', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url === 'http://5.5.5.5') {
        return makeResponse(302, '', { location: 'http://captive.apple.com/hotspot-detect.html' }, url);
      }
      return makeResponse(
        200,
        '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>',
        {},
        url,
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const session = await probeStatus({ force: true });
    expect(session.status).toBe('online');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('enforces the WiFi-only gate before probe / login / logout / relogin', async () => {
    net.state = { type: 'CELLULAR', isConnected: true };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    await trustPortalOrigin(PORTAL_ORIGIN);

    expect((await probeStatus({ force: true })).status).toBe('offline');
    expect((await login(portal)).ok).toBe(false);
    expect((await logout()).ok).toBe(false);
    expect((await relogin()).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Settings probeForTest honours the passed unsaved WiFi-only toggle', async () => {
    net.state = { type: 'CELLULAR', isConnected: true };
    const fetchMock = vi.fn(async (input: string) => makeResponse(204, '', {}, String(input)));
    vi.stubGlobal('fetch', fetchMock);

    const blocked = await probeForTest({ wifiOnly: true });
    expect(blocked.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const allowed = await probeForTest({ wifiOnly: false });
    expect(allowed.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats WIFI with isConnected:false as offline, blocks POSTs and clears stale portal state', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    net.state = { type: 'WIFI', isConnected: false };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect((await probeStatus({ force: true })).status).toBe('offline');
    const loginResult = await login(portal);
    expect(loginResult.ok).toBe(false);
    expect((await logout()).ok).toBe(false);
    expect((await relogin()).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getVerifiedPortal()).toBeNull();
    expect(getPortalCookieOriginCount()).toBe(0);
  });

  it('invalidates cached portal cookies on network change / WiFi switch', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: 'u', password: 'pw', origin: PORTAL_ORIGIN });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'GET' && url.startsWith(`${PORTAL_ORIGIN}/eportal/index.jsp`)) {
          return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=abc; Path=/' }, url);
        }
        if (method === 'POST' && url.includes('method=login')) {
          return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
        }
        if (url === 'http://5.5.5.5' || url.startsWith('http://captive.apple.com')) {
          return makeResponse(204, '', {}, url);
        }
        return makeResponse(404, '', {}, url);
      }),
    );
    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    expect((await login(portal)).ok).toBe(true);
    expect(getPortalCookieOriginCount()).toBe(1);
    expect(getVerifiedPortal()?.origin).toBe(PORTAL_ORIGIN);

    net.state = { type: 'CELLULAR', isConnected: true };
    const session = await probeStatus({ force: true });
    expect(session.status).toBe('offline');
    expect(getVerifiedPortal()).toBeNull();
    expect(getPortalCookieOriginCount()).toBe(0);
  });

  it('never manufactures a portal object on 5.5.5.5 from arbitrary 200 HTML, and continues to the next probe URL', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url === 'http://5.5.5.5') {
        return makeResponse(200, '<html><body>router status page</body></html>', {}, url);
      }
      return makeResponse(
        200,
        '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>',
        {},
        url,
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const session = await probeStatus({ force: true });
    expect(session.status).toBe('online');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // When both probes return arbitrary 200 HTML, no fake portal is reported.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => makeResponse(200, '<html><body>hello</body></html>', {}, String(input))),
    );
    const unauth = await probeStatus({ force: true });
    expect(unauth.status).toBe('unauth');
    expect(unauth.portal).toBeNull();
  });

  it('discards a stale demo probe result when the campusnet epoch changes mid-sleep', async () => {
    vi.useFakeTimers();
    try {
      await updatePreferences({ demoMode: true });
      const pending = probeStatus({ force: true });
      await vi.advanceTimersByTimeAsync(50);
      bumpDomainEpoch('campusnet');
      await vi.advanceTimersByTimeAsync(300);
      const session = await pending;
      expect(session.status).toBe('offline');
    } finally {
      vi.useRealTimers();
    }
  });
});
