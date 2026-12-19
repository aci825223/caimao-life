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
import {
  getLocalElectricity,
  probeElectricityEndpoint,
  syncElectricityFromEndpoint,
} from '@/services/electricity';
import { saveCredentials } from '@/storage/credentials';
import { resetPreferencesInMemory, updatePreferences } from '@/storage/preferences';
import { sanitizeLogText } from '@/storage/requestLog';
import {
  buildCcbElectricityRequest,
  CCB_ELECTRICITY_ENDPOINT,
  decodeCcbSessionToken,
  isCcbElectricityEndpoint,
  parseCcbElectricityCurl,
  parseCcbElectricityResponse,
} from '@/utils/ccbElectricity';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  resetPreferencesInMemory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_WINDOWS_CURL = `curl -X POST 'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00' ^
-H 'host: app.xiaoyuan.ccb.com' ^
-H 'content-type: application/x-www-form-urlencoded' ^
-H 'referer: https://app.xiaoyuan.ccb.com/EMTSTATIC/DZK2026121101/index2026121101.html' ^
-H 'cookie: CCBIBS1=DUMMY_COOKIE_VAL; tgw_l7_route=0000111122223333' ^
--data-urlencode 'BRANCHID=555000000' ^
--data-urlencode 'SERVLET_NAME=B2CMainPlat_00' ^
--data-urlencode 'CCB_IBSVersion=V6' ^
--data-urlencode 'PT_STYLE=10' ^
--data-urlencode 'TXCODE=YJF004' ^
--data-urlencode 'areaid=0' ^
--data-urlencode 'areaname=清远校区2' ^
--data-urlencode 'buildingid=101' ^
--data-urlencode 'buildingname=6栋（梅苑）' ^
--data-urlencode 'floorid=102' ^
--data-urlencode 'floorname=5层' ^
--data-urlencode 'room=512' ^
--data-urlencode 'roomid=-101--102-512' ^
--data-urlencode 'PayType=elec' ^
--data-urlencode 'area=0' ^
--data-urlencode 'USERID=DUMMY_USER_001' ^
--data-urlencode 'SKEY=dummySkey'`;

describe('CCB 校园e码通 YJF004 parser & request builder', () => {
  it('recognizes only the exact CCB HTTPS endpoint and rejects host, scheme, userinfo, query and forged path variants', () => {
    expect(isCcbElectricityEndpoint(CCB_ELECTRICITY_ENDPOINT)).toBe(true);
    expect(isCcbElectricityEndpoint(`  ${CCB_ELECTRICITY_ENDPOINT}  `)).toBe(true);
    expect(isCcbElectricityEndpoint('https://example.edu.cn/api/electricity')).toBe(false);

    // Other hosts / lookalike domains.
    expect(isCcbElectricityEndpoint('https://example.edu.cn/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com.evil.example/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('https://sub.app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00')).toBe(false);

    // Non-HTTPS protocol / bare host.
    expect(isCcbElectricityEndpoint('http://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('ftp://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00')).toBe(false);

    // Embedded account / userinfo.
    expect(isCcbElectricityEndpoint('https://user:pass@app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com@evil.example/LHECISM/B2CMainPlat_00')).toBe(false);

    // Extra query / fragment / explicit non-default port.
    expect(isCcbElectricityEndpoint(`${CCB_ELECTRICITY_ENDPOINT}?room=512`)).toBe(false);
    expect(isCcbElectricityEndpoint(`${CCB_ELECTRICITY_ENDPOINT}?`)).toBe(false);
    expect(isCcbElectricityEndpoint(`${CCB_ELECTRICITY_ENDPOINT}#frag`)).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com:8443/LHECISM/B2CMainPlat_00')).toBe(false);

    // Forged paths / dot segments / case variants / junk fallback.
    expect(isCcbElectricityEndpoint(`${CCB_ELECTRICITY_ENDPOINT}/extra`)).toBe(false);
    expect(isCcbElectricityEndpoint(`${CCB_ELECTRICITY_ENDPOINT}/`)).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com/LHECISM/../LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com/LHECISM/b2cmainplat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('https://app.xiaoyuan.ccb.com/EMTSTATIC/LHECISM/B2CMainPlat_00')).toBe(false);
    expect(isCcbElectricityEndpoint('not a url B2CMainPlat_00')).toBe(false);
  });

  it('rejects cURL imports whose endpoint is not the exact CCB HTTPS endpoint', () => {
    const forgedEndpoints = [
      'http://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00',
      'https://example.edu.cn/LHECISM/B2CMainPlat_00',
      'https://user:pass@app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00',
      'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00?extra=1',
      'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00/forged',
    ];
    for (const endpoint of forgedEndpoints) {
      const curl = `curl -X POST '${endpoint}' -H 'cookie: CCBIBS1=DUMMY_COOKIE_VAL' --data-urlencode 'USERID=DUMMY_USER_001' --data-urlencode 'SKEY=dummySkey'`;
      expect(parseCcbElectricityCurl(curl)).toBeNull();
    }
  });

  it('refuses to build CCB requests for non-exact endpoints', () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL)!;
    expect(() =>
      buildCcbElectricityRequest('https://example.edu.cn/LHECISM/B2CMainPlat_00', parsed.token, parsed.roomBind),
    ).toThrow();
  });

  it('parses Reqable Windows cURL separating secrets into token and room fields into roomBind', () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL);
    expect(parsed).not.toBeNull();
    expect(parsed?.endpoint).toBe(CCB_ELECTRICITY_ENDPOINT);
    expect(parsed?.roomLabel).toBe('清远校区2 6栋（梅苑） 512');
    expect(parsed?.hasCookie).toBe(true);
    expect(parsed?.hasUserId).toBe(true);
    expect(parsed?.hasSkey).toBe(true);

    // Room bind MUST NOT contain USERID, SKEY, or Cookie secrets.
    expect(parsed?.roomBind).toContain('TXCODE=YJF004');
    expect(parsed?.roomBind).toContain('room=512');
    expect(parsed?.roomBind).not.toContain('DUMMY_USER_001');
    expect(parsed?.roomBind).not.toContain('dummySkey');
    expect(parsed?.roomBind).not.toContain('DUMMY_COOKIE_VAL');

    const decoded = decodeCcbSessionToken(parsed?.token);
    expect(decoded).toMatchObject({
      cookie: 'CCBIBS1=DUMMY_COOKIE_VAL; tgw_l7_route=0000111122223333',
      userId: 'DUMMY_USER_001',
      skey: 'dummySkey',
    });

    const req = buildCcbElectricityRequest(parsed!.endpoint, parsed!.token, parsed!.roomBind);
    expect(req.hasAuth).toBe(true);
    expect(req.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(req.headers.Cookie).toContain('CCBIBS1=DUMMY_COOKIE_VAL');
    expect(req.body).toContain('TXCODE=YJF004');
    expect(req.body).toContain('USERID=DUMMY_USER_001');
    expect(req.body).toContain('SKEY=dummySkey');
  });

  it('parses both flat YJF004 JSON and surplusList array responses, plus expired sessions', () => {
    const flat = parseCcbElectricityResponse({
      status: '00',
      data: { bal: '42.6', mainFare: '27.5', subsidy_bal: '5.0', mertUnit: '度' },
    });
    expect(flat).toEqual({
      ok: true,
      result: {
        balanceKwh: 42.6,
        balanceAmount: 27.5,
        subsidyKwh: 5,
        subsidyAmount: null,
        unitLabel: '度',
      },
    });

    const list = parseCcbElectricityResponse({
      status: '0',
      data: { surplusList: [{ typeName: '照明电', surplus: '38.4度', amount: '24.8元' }] },
    });
    expect(list.ok).toBe(true);
    if (list.ok) {
      expect(list.result.balanceKwh).toBe(38.4);
      expect(list.result.balanceAmount).toBe(24.8);
    }

    const expired = parseCcbElectricityResponse({
      status: '1',
      msg: '',
      ERRORCODE: '0130Z1108912',
      ERRORMSG: '您的操作已超时，请重新登录。',
    });
    expect(expired).toMatchObject({
      ok: false,
      sessionExpired: true,
      errorMessage: '您的操作已超时，请重新登录。',
    });

    const expiredCodeOnly = parseCcbElectricityResponse({
      status: '1',
      msg: '',
      ERRORCODE: '0130Z1108912',
    });
    expect(expiredCodeOnly).toMatchObject({ ok: false, sessionExpired: true });
  });

  it('keeps currency amounts separate from kWh values', () => {
    const amountOnly = parseCcbElectricityResponse({
      status: '00',
      data: { mainFare: '27.5', mertUnit: '元' },
    });
    expect(amountOnly).toEqual({
      ok: true,
      result: {
        balanceKwh: null,
        balanceAmount: 27.5,
        subsidyKwh: null,
        subsidyAmount: null,
        unitLabel: '元',
      },
    });

    const currencyInEnergyField = parseCcbElectricityResponse({
      status: '00',
      data: { bal: '27.5元' },
    });
    expect(currencyInEnergyField).toMatchObject({ ok: false });

    const energyInAmountField = parseCcbElectricityResponse({
      status: '00',
      data: { bal: '42.6', mainFare: '27.5度' },
    });
    expect(energyInAmountField).toEqual({
      ok: true,
      result: {
        balanceKwh: 42.6,
        balanceAmount: null,
        subsidyKwh: null,
        subsidyAmount: null,
        unitLabel: null,
      },
    });
  });

  it('scrubs USERID, SKEY, and CCBIBS1 in request logs', () => {
    const scrubbed = sanitizeLogText(
      'USERID=A9990001112223 SKEY=abcXYZ CCBIBS1=FakeCookieToken123 tgw_l7_route=0123456789abcdef0123456789abcdef',
    );
    expect(scrubbed).not.toContain('A9990001112223');
    expect(scrubbed).not.toContain('abcXYZ');
    expect(scrubbed).not.toContain('FakeCookieToken123');
    expect(scrubbed).not.toContain('0123456789abcdef0123456789abcdef');
  });
});

describe('CCB electricity live sync & probe', () => {
  it('syncs balance via form POST and infers daily delta idempotently', async () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL)!;
    await updatePreferences({ demoMode: false, electricityRoomLabel: parsed.roomLabel });
    await saveCredentials('electricity', {
      endpoint: parsed.endpoint,
      token: parsed.token,
      roomBind: parsed.roomBind,
      origin: 'https://app.xiaoyuan.ccb.com',
    });

    let currentBal = '48.5';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        expect(headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
        expect(headers.get('Cookie')).toContain('CCBIBS1=DUMMY_COOKIE_VAL');
        expect(String(init?.body)).toContain('TXCODE=YJF004');
        expect(String(init?.body)).toContain('USERID=DUMMY_USER_001');
        return {
          status: 200,
          ok: true,
          url: parsed.endpoint,
          headers: new Headers(),
          json: async () => ({ status: '00', data: { bal: currentBal, mertUnit: '度' } }),
          text: async () => JSON.stringify({ status: '00', data: { bal: currentBal, mertUnit: '度' } }),
        };
      }),
    );

    const probeRes = await probeElectricityEndpoint();
    expect(probeRes.ok).toBe(true);
    expect(probeRes.message).toContain('48.5');

    const first = await syncElectricityFromEndpoint();
    expect(first.snapshot.balanceKwh).toBe(48.5);

    // Repeating same balance is idempotent (0 delta).
    const repeat = await syncElectricityFromEndpoint();
    expect(repeat.snapshot.monthlyUsedKwh).toBe(0);

    // Balance drop infers today's usage delta cleanly.
    currentBal = '45.0';
    const second = await syncElectricityFromEndpoint();
    expect(second.snapshot.balanceKwh).toBe(45);
    expect(second.snapshot.monthlyUsedKwh).toBe(3.5);
  });

  it('never sends CCB-format credentials through the generic branch after endpoint edits', async () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL)!;
    await updatePreferences({ demoMode: false, electricityRoomLabel: parsed.roomLabel });
    const fetchSpy = vi.fn(async () => {
      throw new Error('fetch must not be called');
    });
    vi.stubGlobal('fetch', fetchSpy);

    // Saved credentials edited to a plain generic endpoint while keeping the CCB token.
    await saveCredentials('electricity', {
      endpoint: 'https://example.edu.cn/api/electricity',
      token: parsed.token,
      roomBind: parsed.roomBind,
      origin: 'https://example.edu.cn',
    });
    await expect(syncElectricityFromEndpoint()).rejects.toMatchObject({ code: 'config' });
    const savedProbe = await probeElectricityEndpoint();
    expect(savedProbe.ok).toBe(false);
    expect(savedProbe.message).toContain('建行');
    const typedProbe = await probeElectricityEndpoint({
      endpoint: 'https://example.edu.cn/api/electricity',
      token: parsed.token,
    });
    expect(typedProbe.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Saved CCB config + user editing the form endpoint to a generic URL must not leak either.
    await saveCredentials('electricity', {
      endpoint: parsed.endpoint,
      token: parsed.token,
      roomBind: parsed.roomBind,
      origin: 'https://app.xiaoyuan.ccb.com',
    });
    const editedProbe = await probeElectricityEndpoint({ endpoint: 'https://example.edu.cn/api/electricity' });
    expect(editedProbe.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('blocks CCB credentials when the stored endpoint is downgraded, userinfo-bearing, has extra params or a forged path', async () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL)!;
    await updatePreferences({ demoMode: false, electricityRoomLabel: parsed.roomLabel });
    const fetchSpy = vi.fn(async () => {
      throw new Error('fetch must not be called');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const forgedEndpoints = [
      'http://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00',
      'https://example.edu.cn/LHECISM/B2CMainPlat_00',
      'https://user:pass@app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00',
      'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00?extra=1',
      'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00/forged',
    ];
    for (const endpoint of forgedEndpoints) {
      await saveCredentials('electricity', {
        endpoint,
        token: parsed.token,
        roomBind: parsed.roomBind,
        origin: new URL(endpoint).origin,
      });
      await expect(syncElectricityFromEndpoint()).rejects.toMatchObject({ code: 'config' });
      const probe = await probeElectricityEndpoint();
      expect(probe.ok).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses to store an amount-only CCB response as kWh', async () => {
    const parsed = parseCcbElectricityCurl(SAMPLE_WINDOWS_CURL)!;
    await updatePreferences({ demoMode: false, electricityRoomLabel: parsed.roomLabel });
    await saveCredentials('electricity', {
      endpoint: parsed.endpoint,
      token: parsed.token,
      roomBind: parsed.roomBind,
      origin: 'https://app.xiaoyuan.ccb.com',
    });
    const body = { status: '00', data: { mainFare: '27.5', amount: '27.5', mertUnit: '元' } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 200,
        ok: true,
        url: parsed.endpoint,
        headers: new Headers(),
        json: async () => body,
        text: async () => JSON.stringify(body),
      })),
    );

    const probeRes = await probeElectricityEndpoint();
    expect(probeRes.ok).toBe(true);
    expect(probeRes.message).toContain('27.5 元');
    expect(probeRes.message).not.toContain('度');

    await expect(syncElectricityFromEndpoint()).rejects.toMatchObject({ code: 'parse' });
    await expect(getLocalElectricity()).resolves.toBeNull();
  });
});
