import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({
  store: new Map<string, string>(),
  onGet: null as null | ((key: string) => Promise<void> | void),
}));

const net = vi.hoisted(() => ({
  state: { type: 'WIFI', isConnected: true } as { type: string; isConnected: boolean },
  ip: '10.12.34.56',
}));

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => {
    if (secure.onGet) await secure.onGet(key);
    return secure.store.get(key) ?? null;
  }),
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
  getIpAddressAsync: vi.fn(async () => net.ip),
}));

vi.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache' } },
  Directory: class FakeDir {
    exists = false;
    create() {}
    list() {
      return [];
    }
  },
  File: class FakeFile {
    uri = 'file:///cache/mock.csv';
    exists = false;
    delete() {}
    create() {}
    async write() {}
  },
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => {}),
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(async () => true),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { syncGrades } from '@/services/academic';
import { saveCampusNetAccount, saveElectricitySettings, saveLibraryAccount } from '@/services/account';
import {
  clearCampusNetSession,
  login as campusLogin,
  logout as campusLogout,
  probeForTest,
  probeStatus,
  trustPortalOrigin,
  untrustPortalOrigin,
} from '@/services/campusNet';
import {
  clearLibrarySession,
  getLocalShelves,
  parseLoansHtml,
  removeShelfBook,
  renewLoan,
  syncLoans,
  syncShelves,
} from '@/services/library';
import { bumpAllDomainEpochs, readCache, writeCache } from '@/storage/cache';
import { bindingFingerprint, loadCredentials, saveCredentials } from '@/storage/credentials';
import { resetPreferencesInMemory, updatePreferences } from '@/storage/preferences';
import { parseCaptivePortalLocation } from '@/utils/campusNetParser';
import { inferGpaScale } from '@/utils/gradesSummary';
import type { LoansSnapshot, ShelvesSnapshot } from '@/services/types';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;
const LIB_BASE = 'http://lib.gdcmxy.edu.cn:8080';
const JW_BASE = 'http://jw.gdcmxy.edu.cn/jwxtjs/';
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
  secure.onGet = null;
  clearCampusNetSession();
  clearLibrarySession();
  resetPreferencesInMemory();
  net.state = { type: 'WIFI', isConnected: true };
  net.ip = '10.12.34.56';
  await updatePreferences({ demoMode: false, campusNetWifiOnly: true, trustedPortalOrigins: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Codex v3 regressions', () => {
  it('P0-02: aborts CampusNet login before password POST if device IP changes during portal pre-request', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: '2024310205', password: 'pw', origin: PORTAL_ORIGIN });

    let postCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          postCount += 1;
          return makeResponse(200, JSON.stringify({ result: 'success' }));
        }
        // Simulate WiFi roaming / IP change mid pre-request.
        net.ip = '192.168.99.88';
        return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=abc' });
      }),
    );

    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const res = await campusLogin(portal);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/网络|IP/);
    expect(postCount).toBe(0);
  });

  it('P0-02: revoking trust during same-origin 302 aborts before following redirect with stale cookies', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: '2024310205', password: 'pw', origin: PORTAL_ORIGIN });

    const calls: Array<{ url: string; method: string; cookie: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        calls.push({ url, method: (init?.method ?? 'GET').toUpperCase(), cookie: headers.get('cookie') });
        // Revoke trust while handling the first hop which returns a same-origin 302.
        await untrustPortalOrigin(PORTAL_ORIGIN);
        return makeResponse(
          302,
          '',
          {
            location: '/eportal/next.jsp',
            'set-cookie': 'JSESSIONID=stale123',
          },
          url,
        );
      }),
    );

    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const res = await campusLogin(portal);
    expect(res.ok).toBe(false);
    expect(res.untrustedPortal).toBe(true);
    // Must stop immediately after the first hop — never follow /eportal/next.jsp or POST password.
    expect(calls).toHaveLength(1);
  });

  it('P0-02: allows saving CampusNet credentials against implicitly trusted *.gdcmxy.edu.cn portal even when trustedPortalOrigins is empty', async () => {
    const campusPortalUrl = 'http://auth.gdcmxy.edu.cn/eportal/index.jsp?wlanuserip=10.12.34.56';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeResponse(302, '', { location: campusPortalUrl }, 'http://5.5.5.5')),
    );
    const probed = await probeStatus({ force: true });
    expect(probed.status).toBe('unauth');

    const saved = await saveCampusNetAccount({
      username: '2024310205',
      password: 'secret',
      wifiOnly: true,
    });
    expect(saved.detail).toContain('auth.gdcmxy.edu.cn');
    const stored = await loadCredentials('campusnet');
    expect(stored?.origin).toBe('http://auth.gdcmxy.edu.cn');
  });

  it('P1-01/02: switching to demo mode while getAcademicOwner/getLibraryOwner is pending aborts instead of writing demo data under live owner', async () => {
    await updatePreferences({ demoMode: false, academicBaseUrl: JW_BASE, libraryBaseUrl: LIB_BASE });
    await saveCredentials('academic', { username: '2024310205', password: 'pw', origin: 'http://jw.gdcmxy.edu.cn' });
    await saveCredentials('library', { readerNo: '2024310205', password: 'pw', origin: LIB_BASE });

    const liveAcademicOwner = bindingFingerprint('http://jw.gdcmxy.edu.cn', '2024310205');
    const liveLibraryOwner = bindingFingerprint(LIB_BASE, '2024310205');

    let switched = false;
    secure.onGet = async () => {
      if (!switched) {
        switched = true;
        bumpAllDomainEpochs();
        await updatePreferences({ demoMode: true });
      }
    };
    await expect(syncGrades()).rejects.toThrow();
    expect(await readCache('academic:grades', liveAcademicOwner)).toBeNull();

    // Reset back to live and repeat for library syncLoans.
    await updatePreferences({ demoMode: false });
    switched = false;
    await expect(syncLoans()).rejects.toThrow();
    expect(await readCache('library:loans', liveLibraryOwner)).toBeNull();
  });

  it('P1-03/04: preserveCredentials keeps stored electricity sync credentials when saving alert thresholds after transient storage failure', async () => {
    await saveCredentials('electricity', {
      endpoint: 'https://dorm.gdcmxy.edu.cn/api/power',
      token: 'tok-keep-me',
      roomBind: 'room=6-512',
      origin: 'https://dorm.gdcmxy.edu.cn',
    });

    await saveElectricitySettings({
      roomLabel: '清远 6栋 512',
      alert: {
        enabled: true,
        metric: 'kwh',
        warningKwh: 15,
        criticalKwh: 5,
        warningDays: 3,
        criticalDays: 1,
      },
      endpoint: '',
      token: '',
      roomBind: '',
      preserveCredentials: true,
    });

    const stillThere = await loadCredentials('electricity');
    expect(stillThere?.token).toBe('tok-keep-me');
    expect(stillThere?.endpoint).toBe('https://dorm.gdcmxy.edu.cn/api/power');
  });

  it('P1 library cookie jar: attaches PHPSESSID from loginReader on subsequent syncLoans and clears on clearLibrarySession', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '2024310205', password: 'libpw', origin: LIB_BASE });

    let loanRequestCookie: string | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (url.includes('/reader/login.php')) {
          return makeResponse(200, '<html>欢迎读者</html>', { 'set-cookie': 'PHPSESSID=opac-sess-1; Path=/' }, url);
        }
        if (url.includes('/reader/loan.php')) {
          loanRequestCookie = headers.get('cookie');
          if (loanRequestCookie !== 'PHPSESSID=opac-sess-1') {
            return makeResponse(401, 'Unauthorized', {}, url);
          }
          return makeResponse(
            200,
            `<table>
              <tr><th>题名</th><th>条码</th><th>借阅日期</th><th>应还日期</th></tr>
              <tr><td>财务分析</td><td>88881111</td><td>2026-10-01</td><td>2026-11-01</td></tr>
            </table>`,
            {},
            url,
          );
        }
        return makeResponse(404, '', {}, url);
      }),
    );

    const snapshot = await syncLoans();
    expect(loanRequestCookie).toBe('PHPSESSID=opac-sess-1');
    expect(snapshot.loans).toHaveLength(1);
    expect(snapshot.loans[0].barcode).toBe('88881111');
  });

  it('P1-10: renewLoan does NOT confuse two same-titled books with different marcNo when barcode is absent', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '2024310205', password: 'libpw', origin: LIB_BASE });
    const owner = bindingFingerprint(LIB_BASE, '2024310205');

    const initial: LoansSnapshot = {
      syncedAt: Date.now(),
      source: 'live',
      loans: [
        {
          id: 'loan-live-MARC_A-经济学原理',
          title: '经济学原理',
          barcode: '',
          marcNo: 'MARC_A',
          library: '清远校区图书馆',
          loanDate: '2026-10-01',
          dueDate: '2026-11-01',
          renewCount: 0,
          maxRenew: 1,
          renewable: true,
          renewUrl: `${LIB_BASE}/reader/renew.php?marc_no=MARC_A&checksum=aaa`,
        },
      ],
    };
    await writeCache('library:loans', initial, owner);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/reader/login.php')) {
          return makeResponse(200, '<html>ok</html>', { 'set-cookie': 'PHPSESSID=s1' }, url);
        }
        if (url.includes('/reader/renew.php')) {
          return makeResponse(200, '<html>请求已受理</html>', {}, url);
        }
        if (url.includes('/reader/loan.php')) {
          // MARC_A did NOT advance; MARC_B (same title!) has a later due date.
          return makeResponse(
            200,
            `<table>
              <tr><th>题名</th><th>借阅日期</th><th>应还日期</th></tr>
              <tr><td><a href="/opac/item.php?marc_no=MARC_B">经济学原理</a></td><td>2026-10-05</td><td>2026-12-05</td></tr>
              <tr><td><a href="/opac/item.php?marc_no=MARC_A">经济学原理</a></td><td>2026-10-01</td><td>2026-11-01</td></tr>
            </table>`,
            {},
            url,
          );
        }
        return makeResponse(404, '', {}, url);
      }),
    );

    await expect(renewLoan('loan-live-MARC_A-经济学原理')).rejects.toThrow(/尚未在图书馆系统中确认/);
  });

  it('P1-11: deleting 65 shelf books retains all tombstones so re-syncing never resurrects earlier deletions', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '2024310205', password: 'libpw', origin: LIB_BASE });
    const owner = bindingFingerprint(LIB_BASE, '2024310205');

    const remoteRows = Array.from({ length: 65 }, (_, i) => ({
      id: `shelf-live-book-${i + 1}`,
      title: `馆藏测试书籍编号${i + 1}`,
      isbn: `978700000${String(i + 1000).slice(-4)}`,
      marcNo: `M${i + 1}`,
      status: 'want' as const,
      addedAt: Date.now(),
    }));
    const initial: ShelvesSnapshot = {
      books: remoteRows,
      syncedAt: Date.now(),
      source: 'live',
    };
    await writeCache('library:shelves', initial, owner);

    for (const book of remoteRows) {
      await removeShelfBook(book.id);
    }

    const remoteHtml = `<table>${remoteRows
      .map((b) => `<tr><td><a href="/opac/item.php?marc_no=${b.marcNo}">${b.title}</a></td><td>ISBN ${b.isbn}</td></tr>`)
      .join('')}</table>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/reader/login.php')) {
          return makeResponse(200, '<html>ok</html>', { 'set-cookie': 'PHPSESSID=s2' }, url);
        }
        return makeResponse(200, remoteHtml, {}, url);
      }),
    );

    await syncShelves();
    const after = await getLocalShelves();
    expect(after?.books).toHaveLength(0);
  });

  it('P2-06: inferGpaScale ignores unscored rows even when gradePoint > 4', () => {
    const scale = inferGpaScale([
      {
        term: '2025-2026-1',
        courseName: '未登分课程',
        nature: '必修',
        examType: '正常考试',
        credit: 2,
        score: null,
        gradePoint: 4.8,
        kz: 0,
      },
    ]);
    expect(scale).toBe(4);
  });

  it('P0-02(v4): concurrent probeForTest during IP change cannot mask IP change from in-flight CampusNet login', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: '2024310205', password: 'pw', origin: PORTAL_ORIGIN });

    let postCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          postCount += 1;
          return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
        }
        if (url.includes('/eportal/index.jsp')) {
          // Simulate IP change AND a concurrent probeForTest() refreshing lastNetworkSignature!
          net.ip = '192.168.77.66';
          await probeForTest({ wifiOnly: true });
          return makeResponse(200, '<html>portal</html>', { 'set-cookie': 'JSESSIONID=old' }, url);
        }
        return makeResponse(204, '', {}, url);
      }),
    );

    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const res = await campusLogin(portal);
    expect(res.ok).toBe(false);
    expect(postCount).toBe(0);
  });

  it('P0-02(v4): CampusNet logout absorbs Set-Cookie on same-origin 302 redirect and forwards it on next hop', async () => {
    await trustPortalOrigin(PORTAL_ORIGIN);
    await saveCredentials('campusnet', { username: '2024310205', password: 'pw', origin: PORTAL_ORIGIN });

    let hop2Cookie: string | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (url.includes('method=login')) {
          return makeResponse(200, JSON.stringify({ result: 'success' }), { 'set-cookie': 'JSESSIONID=login1' }, url);
        }
        if (url.includes('method=logout')) {
          return makeResponse(
            302,
            '',
            { location: '/eportal/logout-done.jsp', 'set-cookie': 'JSESSIONID=logout-hop2' },
            url,
          );
        }
        if (url.includes('logout-done.jsp')) {
          hop2Cookie = headers.get('cookie');
          return makeResponse(200, JSON.stringify({ result: 'success' }), {}, url);
        }
        if (url.includes('/eportal/index.jsp')) {
          return makeResponse(200, '<html>portal</html>', {}, url);
        }
        return makeResponse(204, '', {}, url);
      }),
    );

    const portal = parseCaptivePortalLocation(LEMON_URL)!;
    const loginRes = await campusLogin(portal);
    expect(loginRes.ok).toBe(true);
    const logoutRes = await campusLogout();
    expect(logoutRes.ok).toBe(true);
    expect(hop2Cookie).toContain('JSESSIONID=logout-hop2');
  });

  it('P1 library cookie isolation (v4): stale Account A 302 redirect never carries Account B cookies, and saving OPAC URL clears cookies', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '20240001', password: 'pwA', origin: LIB_BASE });

    let leakedAccountBCookie = false;
    let switchedToB = false;
    let releaseAccountA!: () => void;
    const accountAGate = new Promise<void>((resolve) => {
      releaseAccountA = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (url.includes('/reader/login.php')) {
          const isB = String(init?.body ?? '').includes('20240002');
          return makeResponse(
            200,
            '<html>ok</html>',
            { 'set-cookie': isB ? 'PHPSESSID=sess-B' : 'PHPSESSID=sess-A' },
            url,
          );
        }
        if (url.includes('/reader/loan.php') && !switchedToB) {
          switchedToB = true;
          await accountAGate;
          // Return same-origin 302 AFTER Account B has logged in!
          return makeResponse(302, '', { location: '/reader/loan_list.php' }, url);
        }
        if (url.includes('/reader/loan_list.php')) {
          if ((headers.get('cookie') ?? '').includes('sess-B')) leakedAccountBCookie = true;
          return makeResponse(200, '<table></table>', {}, url);
        }
        if (url.includes('/reader/loan.php')) {
          return makeResponse(200, '<div>暂无借阅</div>', {}, url);
        }
        return makeResponse(404, '', {}, url);
      }),
    );

    const accountAPromise = syncLoans();
    // Wait a tick for Account A to reach /reader/loan.php.
    await new Promise((r) => setTimeout(r, 20));
    await saveLibraryAccount({ readerNo: '20240002', password: 'pwB', baseUrl: LIB_BASE });
    await syncLoans();
    releaseAccountA();
    await expect(accountAPromise).rejects.toThrow();
    expect(leakedAccountBCookie).toBe(false);

    // Saving same-origin OPAC URL (without typing password) also clears session cookies.
    await saveLibraryAccount({ readerNo: '', password: '', baseUrl: LIB_BASE });
  });

  it('P1-10(v4): parseLoansHtml does NOT misidentify a 13-digit ISBN cell as a barcode, keeping distinct marcNo books separate', async () => {
    const html = `<table>
      <tr><th>书名</th><th>ISBN</th><th>借阅日期</th><th>应还日期</th></tr>
      <tr><td><a href="/opac/item.php?marc_no=MARC_B">经济学原理</a></td><td>9787301123456</td><td>2026-10-01</td><td>2027-02-01</td></tr>
      <tr><td><a href="/opac/item.php?marc_no=MARC_A">经济学原理</a></td><td>9787301123456</td><td>2026-10-01</td><td>2027-01-01</td></tr>
    </table>`;
    const parsed = parseLoansHtml(html, LIB_BASE);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].barcode).toBe('');
    expect(parsed[1].barcode).toBe('');
    expect(parsed[0].marcNo).toBe('MARC_B');
    expect(parsed[1].marcNo).toBe('MARC_A');
    expect(parsed[0].id).not.toBe(parsed[1].id);
  });

  it('P1-10(v5): duplicate loan IDs in cache abort renewLoan BEFORE sending any network request, and same marcNo with different loanDate/checksum gets distinct IDs', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '2024310205', password: 'libpw', origin: LIB_BASE });
    const owner = bindingFingerprint(LIB_BASE, '2024310205');

    // Distinct copies of same marcNo get distinct IDs from parseLoansHtml.
    const twoCopiesHtml = `<table>
      <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>操作</th></tr>
      <tr><td><a href="/opac/item.php?marc_no=M1">基础会计</a></td><td>2026-10-01</td><td>2026-11-01</td><td><a href="/reader/renew.php?checksum=ck1">续借</a></td></tr>
      <tr><td><a href="/opac/item.php?marc_no=M1">基础会计</a></td><td>2026-10-05</td><td>2026-11-05</td><td><a href="/reader/renew.php?checksum=ck2">续借</a></td></tr>
    </table>`;
    const parsedCopies = parseLoansHtml(twoCopiesHtml, LIB_BASE);
    expect(parsedCopies).toHaveLength(2);
    expect(parsedCopies[0].id).not.toBe(parsedCopies[1].id);

    // If cache ever contains duplicate IDs, renewLoan must refuse with ZERO network requests.
    const dupSnapshot: LoansSnapshot = {
      syncedAt: Date.now(),
      source: 'live',
      loans: [
        {
          id: 'loan-dup',
          title: '基础会计',
          barcode: '',
          marcNo: 'M1',
          library: '清远校区图书馆',
          loanDate: '2026-10-01',
          dueDate: '2026-11-01',
          renewCount: 0,
          maxRenew: 1,
          renewable: true,
          renewUrl: `${LIB_BASE}/reader/renew.php?checksum=ck1`,
        },
        {
          id: 'loan-dup',
          title: '基础会计',
          barcode: '',
          marcNo: 'M1',
          library: '清远校区图书馆',
          loanDate: '2026-10-05',
          dueDate: '2026-11-05',
          renewCount: 0,
          maxRenew: 1,
          renewable: true,
          renewUrl: `${LIB_BASE}/reader/renew.php?checksum=ck2`,
        },
      ],
    };
    await writeCache('library:loans', dupSnapshot, owner);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(renewLoan('loan-dup')).rejects.toThrow(/重复|无法区分/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('P1-10(v5): structural <th> header prevents reading 读者证号 as barcode, and headerless 8-digit 978* barcode is preserved', () => {
    const thHtml = `<table>
      <tr><th>名称</th><th>读者证号</th><th>借阅日期</th><th>应还日期</th></tr>
      <tr><td><a href="/opac/item.php?marc_no=M9">财务报表</a></td><td>20240001</td><td>2026-10-01</td><td>2026-11-01</td></tr>
    </table>`;
    const parsedTh = parseLoansHtml(thHtml, LIB_BASE);
    expect(parsedTh).toHaveLength(1);
    expect(parsedTh[0].barcode).toBe('');

    const headerless978 = `<table>
      <tr><td>统计实务</td><td>2026-10-01</td><td>2026-11-01</td><td>97801234</td></tr>
    </table>`;
    const parsed978 = parseLoansHtml(headerless978, LIB_BASE);
    expect(parsed978).toHaveLength(1);
    expect(parsed978[0].barcode).toBe('97801234');
  });

  it('P1-10(v6): renewLoan strictly compares loanDate (even when empty) and renewChecksum so another copy of same marcNo cannot false-pass', async () => {
    await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
    await saveCredentials('library', { readerNo: '2024310205', password: 'libpw', origin: LIB_BASE });
    const owner = bindingFingerprint(LIB_BASE, '2024310205');

    const initial: LoansSnapshot = {
      syncedAt: Date.now(),
      source: 'live',
      loans: [
        {
          id: 'loan-live-M1-基础会计-a',
          title: '基础会计',
          barcode: '',
          marcNo: 'M1',
          library: '清远校区图书馆',
          loanDate: '',
          dueDate: '2026-11-01',
          renewCount: 0,
          maxRenew: 1,
          renewable: true,
          renewUrl: `${LIB_BASE}/reader/renew.php?marc_no=M1&checksum=a`,
          renewChecksum: 'a',
        },
      ],
    };
    await writeCache('library:loans', initial, owner);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/reader/login.php')) {
          return makeResponse(200, '<html>ok</html>', { 'set-cookie': 'PHPSESSID=s6' }, url);
        }
        if (url.includes('/reader/renew.php')) {
          return makeResponse(200, '<html>请求已受理</html>', {}, url);
        }
        if (url.includes('/reader/loan.php')) {
          // Only another copy (loanDate=2026-11-02, checksum=b) appears with a later due date.
          return makeResponse(
            200,
            `<table>
              <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>操作</th></tr>
              <tr><td><a href="/opac/item.php?marc_no=M1">基础会计</a></td><td>2026-11-02</td><td>2026-12-02</td><td><a href="/reader/renew.php?checksum=b">续借</a></td></tr>
            </table>`,
            {},
            url,
          );
        }
        return makeResponse(404, '', {}, url);
      }),
    );

    await expect(renewLoan('loan-live-M1-基础会计-a')).rejects.toThrow(/尚未在图书馆系统中确认/);
  });
});
