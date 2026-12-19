import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({
  store: new Map<string, string>(),
  fail: { get: false, set: false, delete: false },
}));

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => {
    if (secure.fail.get) throw new Error('keychain read failed');
    return secure.store.get(key) ?? null;
  }),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    if (secure.fail.set) throw new Error('keychain write failed');
    secure.store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    if (secure.fail.delete) throw new Error('keychain delete failed');
    secure.store.delete(key);
  }),
  isAvailableAsync: vi.fn(async () => true),
}));

vi.mock('expo-file-system', () => ({
  File: class FakeFile {
    uri = 'file:///tmp/fake.csv';
    exists = false;
    delete() {}
    create() {}
    async write() {}
  },
  Paths: { cache: {} },
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-network', () => ({
  NetworkStateType: { WIFI: 'WIFI', CELLULAR: 'CELLULAR', NONE: 'NONE', UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: vi.fn(async () => ({ type: 'WIFI', isConnected: true })),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearAcademicAccount,
  clearLibraryAccount,
  saveAcademicAccount,
  saveCampusNetAccount,
  saveElectricitySettings,
  saveLibraryAccount,
} from '@/services/account';
import { probeElectricityEndpoint } from '@/services/electricity';
import {
  bindingFingerprint,
  clearCredentials,
  loadCredentials,
  normalizeCredentialOrigin,
  saveCredentials,
} from '@/storage/credentials';
import {
  getStoredIdentity,
  readCache,
  writeCache,
} from '@/storage/cache';
import { getAcademicOwner, getLibraryOwner } from '@/services/identity';
import { DEFAULT_ELECTRICITY_ALERT_CONFIG } from '@/utils/electricityAlert';
import {
  getElectricityScope,
  resetPreferencesInMemory,
  updatePreferences,
} from '@/storage/preferences';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;
const ACADEMIC_URL = 'http://jw.gdcmxy.edu.cn/jwxtjs/';
const LIBRARY_URL = 'http://lib.gdcmxy.edu.cn:8080';

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  secure.fail.get = false;
  secure.fail.set = false;
  secure.fail.delete = false;
  resetPreferencesInMemory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SecureStore error propagation', () => {
  it('distinguishes not-found from read errors', async () => {
    await expect(loadCredentials('academic')).resolves.toBeNull();
    secure.fail.get = true;
    await expect(loadCredentials('academic')).rejects.toThrow(/无法读取系统安全存储/);
  });

  it('propagates delete failure: identity, caches and credentials stay intact', async () => {
    await saveAcademicAccount({ username: '2024310205', password: 'pw', baseUrl: ACADEMIC_URL });
    const id = bindingFingerprint(ACADEMIC_URL, '2024310205');
    expect(await getStoredIdentity('academic')).toBe(id);
    await writeCache('academic:grades', { rows: [1] }, id);

    secure.fail.delete = true;
    await expect(clearAcademicAccount()).rejects.toThrow(/无法删除系统安全存储/);
    expect(await getStoredIdentity('academic')).toBe(id);
    expect(await readCache('academic:grades', id)).not.toBeNull();
    expect((await loadCredentials('academic'))?.password).toBe('pw');

    secure.fail.delete = false;
    await clearAcademicAccount();
    expect(await getStoredIdentity('academic')).toBeNull();
    expect(await readCache('academic:grades', id)).toBeNull();
    expect(await loadCredentials('academic')).toBeNull();
  });

  it('propagates write failure: old secret, identity and caches are untouched', async () => {
    await saveAcademicAccount({ username: '2024310205', password: 'oldpw', baseUrl: ACADEMIC_URL });
    const id = bindingFingerprint(ACADEMIC_URL, '2024310205');
    await writeCache('academic:grades', { rows: [1] }, id);
    const before = await loadCredentials('academic');

    secure.fail.set = true;
    await expect(
      saveAcademicAccount({ username: '2024310205', password: 'newpw', baseUrl: ACADEMIC_URL }),
    ).rejects.toThrow(/无法写入系统安全存储/);
    expect(await loadCredentials('academic')).toEqual(before);
    expect(await getStoredIdentity('academic')).toBe(id);
    expect(await readCache('academic:grades', id)).not.toBeNull();
  });
});

describe('credential binding to { origin, account }', () => {
  it('requires re-entering the academic password when base URL origin or account changes', async () => {
    await saveAcademicAccount({ username: '2024310205', password: 'pw', baseUrl: ACADEMIC_URL });
    const saved = await loadCredentials('academic');
    expect(saved?.origin).toBe('http://jw.gdcmxy.edu.cn');

    // Only the URL changed (new origin) with stored creds → re-entry required.
    await expect(
      saveAcademicAccount({ username: '', password: '', baseUrl: 'http://evil.example.com/jwxtjs/' }),
    ).rejects.toThrow(/重新输入/);
    // New account without password → re-entry required.
    await expect(
      saveAcademicAccount({ username: '2024310206', password: '', baseUrl: ACADEMIC_URL }),
    ).rejects.toThrow(/重新输入密码/);
    // Same origin + same account + blank password is allowed to reuse the bound secret.
    await expect(
      saveAcademicAccount({ username: '2024310205', password: '', baseUrl: 'http://jw.gdcmxy.edu.cn/jwxtjs' }),
    ).resolves.toMatchObject({ accountMasked: '202*****05' });
    expect((await loadCredentials('academic'))?.password).toBe('pw');

    // Explicit new password for a new origin is accepted and re-bound.
    await expect(
      saveAcademicAccount({ username: '2024310205', password: 'pw2', baseUrl: 'http://jw2.example.com/jwxtjs/' }),
    ).resolves.toMatchObject({ message: '教务设置已保存' });
    expect((await loadCredentials('academic'))?.origin).toBe('http://jw2.example.com');
  });

  it('requires re-entering the library password when OPAC origin or reader changes', async () => {
    await saveLibraryAccount({ readerNo: '2024310205', password: 'libpw', baseUrl: LIBRARY_URL });
    expect((await loadCredentials('library'))?.origin).toBe('http://lib.gdcmxy.edu.cn:8080');

    await expect(
      saveLibraryAccount({ readerNo: '', password: '', baseUrl: 'http://other.example.com:8080' }),
    ).rejects.toThrow(/重新输入/);
    await expect(
      saveLibraryAccount({ readerNo: '2024310206', password: '', baseUrl: LIBRARY_URL }),
    ).rejects.toThrow(/重新输入密码/);
    await expect(
      saveLibraryAccount({ readerNo: '2024310206', password: 'libpw2', baseUrl: 'http://other.example.com:8080' }),
    ).resolves.toMatchObject({ message: '图书馆设置已保存' });
    expect(await loadCredentials('library')).toMatchObject({
      readerNo: '2024310206',
      origin: 'http://other.example.com:8080',
    });

    await clearLibraryAccount();
    await expect(loadCredentials('library')).resolves.toBeNull();
  });

  it('binds electricity token to endpoint origin + roomBind and rejects silent reuse on change', async () => {
    await updatePreferences({ demoMode: false });
    const alert = { ...DEFAULT_ELECTRICITY_ALERT_CONFIG };
    await saveElectricitySettings({
      roomLabel: '6栋 512',
      alert,
      endpoint: 'https://elec.example.edu/api',
      token: 'secret-token-123',
      roomBind: 'room=6-512',
    });
    const saved = await loadCredentials('electricity');
    expect(saved).toMatchObject({
      endpoint: 'https://elec.example.edu/api',
      token: 'secret-token-123',
      roomBind: 'room=6-512',
      origin: 'https://elec.example.edu',
    });

    await expect(
      saveElectricitySettings({
        roomLabel: '6栋 512',
        alert,
        endpoint: 'https://other.example.cn/api',
        token: '',
        roomBind: 'room=6-512',
      }),
    ).rejects.toThrow(/重新输入 Token/);

    await expect(
      saveElectricitySettings({
        roomLabel: '6栋 512',
        alert,
        endpoint: 'https://elec.example.edu/api',
        token: '',
        roomBind: 'room=6-513',
      }),
    ).rejects.toThrow(/重新输入 Token/);
    // Same origin but a different Endpoint path also requires re-entering the Token.
    await expect(
      saveElectricitySettings({
        roomLabel: '6栋 512',
        alert,
        endpoint: 'https://elec.example.edu/changed',
        token: '',
        roomBind: 'room=6-512',
      }),
    ).rejects.toThrow(/重新输入 Token/);
    // Saved binding untouched after rejected saves.
    expect(await loadCredentials('electricity')).toMatchObject({ origin: 'https://elec.example.edu' });
  });

  it('campusNet credentials always bind to a confirmed portal origin and require re-entry on change', async () => {
    // No confirmed portal → reject; never persist an empty origin.
    await expect(
      saveCampusNetAccount({ username: '2024310205', password: 'campw', wifiOnly: true }),
    ).rejects.toThrow(/信任认证门户/);
    expect(await loadCredentials('campusnet')).toBeNull();

    // Implicitly trusted *.gdcmxy.edu.cn portal passed explicitly from the form/context binds that origin.
    await saveCampusNetAccount({
      username: '2024310205',
      password: 'campw',
      wifiOnly: true,
      portalOrigin: 'https://portal.gdcmxy.edu.cn',
    });
    expect(await loadCredentials('campusnet')).toMatchObject({
      username: '2024310205',
      origin: 'https://portal.gdcmxy.edu.cn',
    });

    // Explicit untrusted portal origin is rejected.
    await expect(
      saveCampusNetAccount({
        username: '2024310205',
        password: 'x',
        wifiOnly: true,
        portalOrigin: 'http://evil.example.com',
      }),
    ).rejects.toThrow(/未受信任/);

    await updatePreferences({ trustedPortalOrigins: ['http://10.200.1.2:8080'] });
    await saveCampusNetAccount({
      username: '2024310205',
      password: 'campw2',
      wifiOnly: true,
      portalOrigin: 'http://10.200.1.2:8080',
    });
    expect(await loadCredentials('campusnet')).toMatchObject({
      username: '2024310205',
      origin: 'http://10.200.1.2:8080',
    });
    // Same account + still-trusted bound origin + blank password reuses the stored secret.
    await expect(
      saveCampusNetAccount({ username: '2024310205', password: '', wifiOnly: true }),
    ).resolves.toMatchObject({ message: '校园网设置已保存' });

    // Once the previously bound origin is no longer trusted, the portal binding changes →
    // reusing the old password silently is rejected until the user re-enters it.
    await updatePreferences({ trustedPortalOrigins: ['http://10.200.1.9:8080'] });
    await expect(
      saveCampusNetAccount({ username: '2024310205', password: '', wifiOnly: true }),
    ).rejects.toThrow(/重新输入密码/);
    await expect(
      saveCampusNetAccount({ username: '2024310205', password: 'campw3', wifiOnly: true }),
    ).resolves.toMatchObject({ message: '校园网设置已保存' });
    expect(await loadCredentials('campusnet')).toMatchObject({
      username: '2024310205',
      origin: 'http://10.200.1.9:8080',
    });

    // New password after trusting a new portal binds explicitly to the confirmed portalOrigin.
    await updatePreferences({
      trustedPortalOrigins: ['http://10.200.1.9:8080', 'http://10.200.1.10:8080'],
    });
    await saveCampusNetAccount({
      username: '2024310205',
      password: 'campw4',
      wifiOnly: true,
      portalOrigin: 'http://10.200.1.10:8080',
    });
    expect(await loadCredentials('campusnet')).toMatchObject({
      username: '2024310205',
      origin: 'http://10.200.1.10:8080',
    });
  });

  it('binds cache owners to { origin, account } and wipes academic/library caches on origin change with same account', async () => {
    await updatePreferences({ demoMode: false });
    await saveAcademicAccount({ username: '2024310205', password: 'pw', baseUrl: ACADEMIC_URL });
    const oldAcademicOwner = bindingFingerprint(ACADEMIC_URL, '2024310205');
    expect(await getAcademicOwner()).toBe(oldAcademicOwner);
    await writeCache('academic:grades', { rows: [{ name: 'A' }] }, oldAcademicOwner);

    const academicChange = await saveAcademicAccount({
      username: '2024310205',
      password: 'pw2',
      baseUrl: 'http://jw2.example.com/jwxtjs/',
    });
    expect(academicChange.wipedKeys).toContain('academic:grades');
    expect(await readCache('academic:grades', oldAcademicOwner)).toBeNull();
    const newAcademicOwner = bindingFingerprint('http://jw2.example.com', '2024310205');
    expect(newAcademicOwner).not.toBe(oldAcademicOwner);
    expect(await getAcademicOwner()).toBe(newAcademicOwner);
    // Same account under a different origin is a different cache owner.
    expect(bindingFingerprint(ACADEMIC_URL, '2024310205')).toBe(oldAcademicOwner);

    await saveLibraryAccount({ readerNo: '2024310205', password: 'lpw', baseUrl: LIBRARY_URL });
    const oldLibraryOwner = bindingFingerprint(LIBRARY_URL, '2024310205');
    expect(await getLibraryOwner()).toBe(oldLibraryOwner);
    await writeCache('library:loans', { loans: [] }, oldLibraryOwner);
    const libraryChange = await saveLibraryAccount({
      readerNo: '2024310205',
      password: 'lpw2',
      baseUrl: 'http://lib2.example.com:8080',
    });
    expect(libraryChange.wipedKeys).toContain('library:loans');
    expect(await readCache('library:loans', oldLibraryOwner)).toBeNull();
    expect(await getLibraryOwner()).toBe(bindingFingerprint('http://lib2.example.com:8080', '2024310205'));
  });

  it('propagates SecureStore read errors from getElectricityScope instead of falling back to live:default', async () => {
    await updatePreferences({ demoMode: false });
    secure.fail.get = true;
    await expect(getElectricityScope()).rejects.toMatchObject({ name: 'CredentialStorageError', code: 'read' });
  });
});

describe('electricity probe never leaks a stored token to an unsaved endpoint', () => {
  function mockFetch() {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({
      status: 401,
      ok: false,
      url: String(_url),
      headers: new Headers(),
      text: async () => 'unauthorized',
    }));
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  beforeEach(async () => {
    await updatePreferences({ demoMode: false });
    await saveElectricitySettings({
      roomLabel: '6栋 512',
      alert: { ...DEFAULT_ELECTRICITY_ALERT_CONFIG },
      endpoint: 'https://elec.example.edu/api',
      token: 'secret-token-123',
      roomBind: 'room=6-512',
    });
  });

  it('omits the stored token for a different endpoint origin even if a token is saved', async () => {
    const fetchMock = mockFetch();
    await probeElectricityEndpoint({
      endpoint: 'https://evil.example.cn/api',
      token: '',
      roomBind: 'room=6-512',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBeNull();
    expect(String(init.body)).not.toContain('secret-token-123');
    expect(String(init.body)).not.toContain('token');
  });

  it('omits the stored token when the room binding is modified even on the same origin', async () => {
    const fetchMock = mockFetch();
    await probeElectricityEndpoint({
      endpoint: 'https://elec.example.edu/api',
      token: '',
      roomBind: 'room=6-999',
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Headers).get('Authorization')).toBeNull();
    expect(String(init.body)).not.toContain('secret-token-123');
  });

  it('omits the stored token for a changed path on the SAME origin', async () => {
    const fetchMock = mockFetch();
    await probeElectricityEndpoint({
      endpoint: 'https://elec.example.edu/changed',
      token: '',
      roomBind: 'room=6-512',
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Headers).get('Authorization')).toBeNull();
    expect(String(init.body)).not.toContain('secret-token-123');
    expect(String(init.body)).not.toContain('token');
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
  });

  it('requires re-entering the token for legacy credentials lacking an explicit bound endpoint', async () => {
    await saveCredentials('electricity', {
      token: 'legacy-token',
      roomBind: 'room=6-512',
      origin: 'https://elec.example.edu',
    } as unknown as { endpoint: string; token: string; roomBind: string; origin: string });
    const fetchMock = mockFetch();
    await probeElectricityEndpoint({
      endpoint: 'https://elec.example.edu/api',
      token: '',
      roomBind: 'room=6-512',
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Headers).get('Authorization')).toBeNull();
    expect(String(init.body)).not.toContain('legacy-token');
  });

  it('uses the stored token only for the exact saved binding, or an explicitly typed token', async () => {
    const fetchMock = mockFetch();
    await probeElectricityEndpoint({
      endpoint: 'https://elec.example.edu/api',
      token: '',
      roomBind: 'room=6-512',
    });
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toBeInstanceOf(Headers);
    expect(((fetchMock.mock.calls[0][1] as RequestInit).headers as Headers).get('Authorization')).toBe(
      'Bearer secret-token-123',
    );
    expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('omit');
    expect((fetchMock.mock.calls[0][1] as RequestInit).redirect).toBe('error');

    await probeElectricityEndpoint({
      endpoint: 'https://new.example.cn/api',
      token: 'typed-token-456',
      roomBind: 'room=1-101',
    });
    const second = fetchMock.mock.calls[1][1] as RequestInit;
    expect((second.headers as Headers).get('Authorization')).toBe('Bearer typed-token-456');
    expect(String(second.body)).toContain('typed-token-456');
  });
});

describe('normalizeCredentialOrigin / low-level vault', () => {
  it('normalises origins and handles not-found cleanly', async () => {
    expect(normalizeCredentialOrigin('HTTP://Example.COM:8080/path?x=1')).toBe('http://example.com:8080');
    expect(normalizeCredentialOrigin('not a url')).toBe('');
    await saveCredentials('academic', { username: 'u', password: 'p', origin: 'http://a.example' });
    expect((await loadCredentials('academic'))?.origin).toBe('http://a.example');
    await clearCredentials('academic');
    expect(await loadCredentials('academic')).toBeNull();
  });
});
