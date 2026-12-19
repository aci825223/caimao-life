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
  LibraryError,
  addShelfBook,
  getBookCopies,
  getHotwords,
  getLocalShelves,
  mergeShelves,
  parseLoansHtml,
  parseOpacSearchHtml,
  removeShelfBook,
  renewLoan,
  resolveOpacUrl,
  searchBooks,
  syncShelves,
  updateShelfBook,
} from '@/services/library';
import { writeCache } from '@/storage/cache';
import { bindingFingerprint, saveCredentials } from '@/storage/credentials';
import { resetPreferencesInMemory, updatePreferences } from '@/storage/preferences';
import type { LibraryBook, LibraryLoan, ShelfBook } from '@/services/types';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;
const LIB_BASE = 'http://lib.gdcmxy.edu.cn:8080';

function makeResponse(status: number, body = '', headers: Record<string, string> = {}, url = '') {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers(headers),
    text: async () => body,
  };
}

async function useLiveLibrary() {
  await updatePreferences({ demoMode: false, libraryBaseUrl: LIB_BASE });
  await saveCredentials('library', {
    readerNo: '2024310205',
    password: 'libpw',
    origin: LIB_BASE,
  });
}

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  resetPreferencesInMemory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('library loans parsing', () => {
  it('parses distinct 借阅日期 / 应还日期 columns by header regardless of order', () => {
    const html = `<table>
      <tr><th>书名</th><th>应还日期</th><th>借阅日期</th><th>条码</th><th>续借次数</th><th>操作</th></tr>
      <tr><td>活着</td><td>2026-10-20</td><td>2026-09-20</td><td>12345678</td><td>1</td><td><a href="/reader/renew.php?barcode=12345678&amp;checksum=abc123">续借</a></td></tr>
      <tr><td>被讨厌的勇气</td><td>2026/11/05</td><td>2026/10/01</td><td>87654321</td><td>0</td><td>续借</td></tr>
      <tr><td>平凡的世界</td><td>2026-11-10</td><td>2026-10-01</td><td>55555555</td><td>0</td><td><a href="renew.php?barcode=55555555&amp;checksum=rel123">续借</a></td></tr>
    </table>`;
    const loans = parseLoansHtml(html, LIB_BASE);
    expect(loans).toHaveLength(3);
    expect(loans[0]).toMatchObject({
      id: 'loan-live-12345678',
      title: '活着',
      barcode: '12345678',
      loanDate: '2026-09-20',
      dueDate: '2026-10-20',
      renewCount: 1,
      renewChecksum: 'abc123',
    });
    expect(loans[0].renewUrl).toBe(`${LIB_BASE}/reader/renew.php?barcode=12345678&checksum=abc123`);
    expect(loans[0].renewable).toBe(true);
    expect(loans[1]).toMatchObject({ loanDate: '2026-10-01', dueDate: '2026-11-05', renewCount: 0 });
    // Relative renew links resolve against /reader/loan.php (not the site root).
    expect(loans[2].renewUrl).toBe(`${LIB_BASE}/reader/renew.php?barcode=55555555&checksum=rel123`);
    expect(loans[2].renewChecksum).toBe('rel123');
  });

  it('falls back to first/second distinct date cells without a header and never synthesizes loan dates', () => {
    const html = `<table>
      <tr><td>活着</td><td>2026-09-20</td><td>2026-10-20</td><td>12345678</td></tr>
      <tr><td>平凡的世界</td><td>2026-10-25</td><td>87654321</td></tr>
    </table>`;
    const loans = parseLoansHtml(html, LIB_BASE);
    expect(loans[0]).toMatchObject({ loanDate: '2026-09-20', dueDate: '2026-10-20' });
    // Only one date present → treated as due date, loan date stays empty (never today-30).
    expect(loans[1]).toMatchObject({ loanDate: '', dueDate: '2026-10-25' });
  });
});

describe('library live search & absolute URLs', () => {
  it('resolves relative detail links against the configured OPAC base', () => {
    expect(resolveOpacUrl('/opac/item.php?marc_no=9', LIB_BASE)).toBe(`${LIB_BASE}/opac/item.php?marc_no=9`);
    expect(resolveOpacUrl('item.php?marc_no=9', LIB_BASE)).toBe(`${LIB_BASE}/item.php?marc_no=9`);
    expect(resolveOpacUrl('javascript:alert(1)', LIB_BASE)).toBeUndefined();

    const html = `
      <a href="/opac/item.php?marc_no=999">活着</a> 作者：余华 出版社：作家出版社
      <a href="item.php?marc_no=1000">被讨厌的勇气</a> 作者：岸见一郎`;
    const parsed = parseOpacSearchHtml(html, 8, '清远校区图书馆', LIB_BASE);
    expect(parsed.books[0].detailUrl).toBe(`${LIB_BASE}/opac/item.php?marc_no=999`);
    // Relative item.php resolves against the search page (.../opac/openlink.php), preserving /opac/.
    expect(parsed.books[1].detailUrl).toBe(`${LIB_BASE}/opac/item.php?marc_no=1000`);
    // Unknown availability is null — never fabricated as 1.
    expect(parsed.books[0].available).toBeNull();
    expect(parsed.books[0].total).toBeNull();
    expect(parsed.books[0].branches).toEqual(['清远校区图书馆']);
  });

  it('passes real branch, aligned page size, no-store cache and parses null availability', async () => {
    await useLiveLibrary();
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.cache).toBe('no-store');
      const headers = init?.headers as Headers;
      expect(headers.get('Cache-Control')).toContain('no-cache, no-store');
      return makeResponse(
        200,
        `<html><body>共 12 条
          <a href="/opac/item.php?marc_no=999">活着</a> 作者：余华
        </body></html>`,
        {},
        String(input),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await searchBooks({ query: '活着', branch: '清远校区图书馆', page: 1 });
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    const url = new URL(calledUrl);
    expect(url.searchParams.get('location')).toBe('清远校区图书馆');
    expect(url.searchParams.get('displaypg')).toBe('8');
    expect(calledUrl).not.toContain('location=ALL');
    expect(result.pageSize).toBe(8);
    expect(result.total).toBe(12);
    expect(result.books).toHaveLength(1);
    expect(result.books[0]).toMatchObject({
      title: '活着',
      available: null,
      total: null,
      detailUrl: `${LIB_BASE}/opac/item.php?marc_no=999`,
      branches: ['清远校区图书馆'],
    });
  });

  it('shows no demo hotword fallback in live mode when hotwords fail', async () => {
    await updatePreferences({ demoMode: false });
    vi.stubGlobal('fetch', vi.fn(async () => makeResponse(500, 'error')));
    await expect(getHotwords()).resolves.toEqual([]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeResponse(200, '<a class="hotword">基础会计</a><a class="hotword">活着</a>')),
    );
    await expect(getHotwords()).resolves.toEqual(['基础会计', '活着']);
  });
});

describe('library copies never fall back to demo data in live mode', () => {
  const baseBook: LibraryBook = {
    id: 'opac-1',
    title: '活着',
    author: '余华',
    branches: [],
    available: null,
    total: null,
  };

  it('throws an explicit error for missing or cross-origin detail URLs', async () => {
    await updatePreferences({ demoMode: false });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(getBookCopies(baseBook)).rejects.toBeInstanceOf(LibraryError);
    await expect(
      getBookCopies({ ...baseBook, detailUrl: 'http://evil.example.com/opac/item.php?marc_no=1' }),
    ).rejects.toThrow(/不一致/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws on HTTP failure and returns empty (not GDCM demo copies) when no copies parse', async () => {
    await updatePreferences({ demoMode: false });
    const book: LibraryBook = { ...baseBook, detailUrl: `${LIB_BASE}/opac/item.php?marc_no=1` };

    vi.stubGlobal('fetch', vi.fn(async () => makeResponse(500, 'error')));
    await expect(getBookCopies(book)).rejects.toThrow(/返回 500/);

    vi.stubGlobal('fetch', vi.fn(async () => makeResponse(200, '<html><body>暂无复本</body></html>')));
    await expect(getBookCopies(book)).resolves.toEqual([]);
  });

  it('parses live copy rows when present', async () => {
    await updatePreferences({ demoMode: false });
    const html = `<table><tr><td>12345678</td><td>清远校区 3F</td><td>在馆可借</td></tr></table>`;
    vi.stubGlobal('fetch', vi.fn(async () => makeResponse(200, html)));
    const copies = await getBookCopies({ ...baseBook, location: '清远校区 3F', detailUrl: `${LIB_BASE}/opac/item.php?marc_no=1` });
    expect(copies).toEqual([{ barcode: '12345678', location: '清远校区 3F', status: 'available' }]);
  });

  it('matches 不可借/已借出 before 可借 and classifies unknown statuses explicitly as unknown', async () => {
    await updatePreferences({ demoMode: false });
    const html = `<table>
      <tr><td>11111111</td><td>不可借</td></tr>
      <tr><td>22222222</td><td>已借出</td></tr>
      <tr><td>33333333</td><td>在馆可借</td></tr>
      <tr><td>44444444</td><td>状态待确认</td></tr>
      <tr><td>55555555</td><td>阅览室查阅</td></tr>
    </table>`;
    vi.stubGlobal('fetch', vi.fn(async () => makeResponse(200, html)));
    const copies = await getBookCopies({ ...baseBook, location: '清远校区 3F', detailUrl: `${LIB_BASE}/opac/item.php?marc_no=1` });
    expect(copies.map((c) => [c.barcode, c.status])).toEqual([
      ['11111111', 'loaned'],
      ['22222222', 'loaned'],
      ['33333333', 'available'],
      ['44444444', 'unknown'],
      ['55555555', 'reading'],
    ]);
  });
});

describe('library shelves merge preserves local edits', () => {
  it('keeps local-only books and local edits for duplicate titles while appending remote books', () => {
    const local: ShelfBook[] = [
      { id: 'local-1', title: 'My Local Book', status: 'reading', note: 'my note', addedAt: 1, localOnly: true },
      { id: 'local-2', title: '活着', status: 'done', note: 'edited locally', addedAt: 2, localOnly: true },
    ];
    const remote: ShelfBook[] = [
      { id: 'shelf-live-1', title: '活着', status: 'want', addedAt: 3 },
      { id: 'shelf-live-2', title: 'Remote Only', status: 'want', addedAt: 4 },
    ];
    const merged = mergeShelves(local, remote);
    expect(merged).toHaveLength(3);
    expect(merged.find((b) => b.title === 'My Local Book')).toMatchObject({ note: 'my note', localOnly: true });
    expect(merged.find((b) => b.title === '活着')).toMatchObject({
      id: 'local-2',
      status: 'done',
      note: 'edited locally',
    });
    expect(merged.find((b) => b.title === 'Remote Only')).toBeTruthy();
  });

  it('syncShelves in live mode merges server books with local books instead of wiping them', async () => {
    await useLiveLibrary();
    await addShelfBook({ title: 'My Local Book', status: 'reading', note: 'keep me' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/reader/login.php')) return makeResponse(200, '<html>ok</html>', {}, url);
        if (url.includes('/reader/shelf.php')) {
          return makeResponse(
            200,
            '<table><tr><td>活着</td><td>余华</td><td>在读</td></tr></table>',
            {},
            url,
          );
        }
        return makeResponse(404, '', {}, url);
      }),
    );
    const synced = await syncShelves();
    expect(synced.books.map((b) => b.title)).toEqual(expect.arrayContaining(['My Local Book', '活着']));
    expect(synced.books.find((b) => b.title === 'My Local Book')).toMatchObject({ note: 'keep me', localOnly: true });
    const cached = await getLocalShelves();
    expect(cached?.books.map((b) => b.title)).toEqual(expect.arrayContaining(['My Local Book', '活着']));
  });

  it('sync after local rename keeps one stable ID (never duplicates) and deletions are not resurrected', async () => {
    await useLiveLibrary();
    const shelfHtml = `<table>
      <tr><td>活着</td><td>余华</td><td>在读</td></tr>
      <tr><td>平凡的世界</td><td>路遥</td><td>想读</td></tr>
    </table>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/reader/login.php')) return makeResponse(200, '<html>ok</html>', {}, url);
        if (url.includes('/reader/shelf.php')) return makeResponse(200, shelfHtml, {}, url);
        return makeResponse(404, '', {}, url);
      }),
    );
    const first = await syncShelves();
    expect(first.books).toHaveLength(2);
    expect(new Set(first.books.map((b) => b.id)).size).toBe(2);
    const huo = first.books.find((b) => b.title === '活着')!;

    await updateShelfBook(huo.id, { title: '活着（重读）', status: 'done' });
    const renamed = await syncShelves();
    expect(renamed.books).toHaveLength(2);
    expect(renamed.books.some((b) => b.title === '活着')).toBe(false);
    expect(renamed.books.some((b) => b.title === '活着（重读）' && b.id === huo.id)).toBe(true);
    expect(new Set(renamed.books.map((b) => b.id)).size).toBe(2);

    const pingfan = renamed.books.find((b) => b.title === '平凡的世界')!;
    await removeShelfBook(pingfan.id);
    const afterDelete = await syncShelves();
    expect(afterDelete.books.some((b) => b.title === '平凡的世界')).toBe(false);
    expect(afterDelete.books.some((b) => b.title === '活着（重读）')).toBe(true);
    expect(afterDelete.books).toHaveLength(1);
    expect(new Set(afterDelete.books.map((b) => b.id)).size).toBe(1);
  });

  it('mergeShelves matches by normalized isbn / id before title and never duplicates IDs', () => {
    const local: ShelfBook[] = [
      { id: 'id-1', title: 'Local Renamed Title', isbn: '978-7-111-11111-1', status: 'reading', addedAt: 1, localOnly: true },
    ];
    const remote: ShelfBook[] = [
      { id: 'shelf-live-1', title: 'Original Title', isbn: '9787111111111', status: 'want', addedAt: 2 },
      { id: 'id-1', title: 'Original Title 2', status: 'want', addedAt: 3 },
    ];
    const merged = mergeShelves(local, remote);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: 'id-1', title: 'Local Renamed Title' });
  });
});

describe('library renewal uses server-provided renew params and confirms via refresh', () => {
  const baseLoan: LibraryLoan = {
    id: 'loan-live-12345678',
    title: '活着',
    barcode: '12345678',
    library: '清远校区图书馆',
    loanDate: '2026-09-20',
    dueDate: '2026-10-20',
    renewCount: 0,
    maxRenew: 1,
    renewable: true,
    renewUrl: `${LIB_BASE}/reader/renew.php?barcode=12345678&checksum=server-checksum-1`,
    renewChecksum: 'server-checksum-1',
  };

  it('calls the server renew URL (never the local loan id as checksum) and reports the confirmed due date', async () => {
    await useLiveLibrary();
    const owner = bindingFingerprint(LIB_BASE, '2024310205');
    await writeCache('library:loans', { loans: [baseLoan], readerMasked: '202*****05', syncedAt: 1, source: 'live' }, owner);
    let renewCalledUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/reader/login.php')) return makeResponse(200, '<html>ok</html>', {}, url);
        if (url.includes('/reader/renew.php')) {
          renewCalledUrl = url;
          return makeResponse(200, '<html>续借成功</html>', {}, url);
        }
        if (url.includes('/reader/loan.php')) {
          return makeResponse(
            200,
            `<table>
              <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>条码</th><th>续借次数</th></tr>
              <tr><td>活着</td><td>2026-09-20</td><td>2026-11-19</td><td>12345678</td><td>1</td></tr>
            </table>`,
            {},
            url,
          );
        }
        return makeResponse(404, '', {}, url);
      }),
    );
    const result = await renewLoan(baseLoan.id);
    expect(renewCalledUrl).toBe(`${LIB_BASE}/reader/renew.php?barcode=12345678&checksum=server-checksum-1`);
    expect(renewCalledUrl).not.toContain(baseLoan.id);
    expect(result.loan.dueDate).toBe('2026-11-19');
    expect(result.message).toContain('2026-11-19');
  });

  it('handles refresh failure honestly instead of reporting renewal success', async () => {
    await useLiveLibrary();
    const owner = bindingFingerprint(LIB_BASE, '2024310205');
    await writeCache('library:loans', { loans: [baseLoan], readerMasked: '202*****05', syncedAt: 1, source: 'live' }, owner);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/reader/login.php')) return makeResponse(200, '<html>ok</html>', {}, url);
        if (url.includes('/reader/renew.php')) return makeResponse(200, '<html>续借成功</html>', {}, url);
        if (url.includes('/reader/loan.php')) return makeResponse(500, 'server error', {}, url);
        return makeResponse(404, '', {}, url);
      }),
    );
    await expect(renewLoan(baseLoan.id)).rejects.toThrow(/未能确认|手动同步/);
  });

  it('does not report renewal success when the refreshed due date moved backwards or a different book changed', async () => {
    await useLiveLibrary();
    const owner = bindingFingerprint(LIB_BASE, '2024310205');
    const seedLoan = async () => {
      await writeCache('library:loans', { loans: [baseLoan], readerMasked: '202*****05', syncedAt: 1, source: 'live' }, owner);
    };

    // Refreshed list shows the same book with an EARLIER due date and no new renewCount → not success.
    let loanHtml = `<table>
      <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>条码</th><th>续借次数</th><th>操作</th></tr>
      <tr><td>活着</td><td>2026-09-20</td><td>2026-10-19</td><td>12345678</td><td>0</td><td><a href="/reader/renew.php?barcode=12345678&checksum=c1">续借</a></td></tr>
    </table>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/reader/login.php')) return makeResponse(200, '<html>ok</html>', {}, url);
        if (url.includes('/reader/renew.php')) return makeResponse(200, '<html>续借成功</html>', {}, url);
        if (url.includes('/reader/loan.php')) return makeResponse(200, loanHtml, {}, url);
        return makeResponse(404, '', {}, url);
      }),
    );
    await seedLoan();
    await expect(renewLoan(baseLoan.id)).rejects.toThrow(/尚未.*确认/);

    // Another barcode changed its due date — must not confirm the original loan.
    loanHtml = `<table>
      <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>条码</th><th>续借次数</th></tr>
      <tr><td>活着</td><td>2026-09-20</td><td>2026-12-01</td><td>99999999</td><td>2</td></tr>
    </table>`;
    await seedLoan();
    await expect(renewLoan(baseLoan.id)).rejects.toThrow(/尚未.*确认/);

    // Same due date but renewCount strictly increased counts as confirmed success.
    loanHtml = `<table>
      <tr><th>书名</th><th>借阅日期</th><th>应还日期</th><th>条码</th><th>续借次数</th></tr>
      <tr><td>活着</td><td>2026-09-20</td><td>2026-10-20</td><td>12345678</td><td>1</td></tr>
    </table>`;
    await seedLoan();
    const ok = await renewLoan(baseLoan.id);
    expect(ok.loan.renewCount).toBe(1);
    expect(ok.loan.dueDate).toBe('2026-10-20');
  });

  it('refuses renewal when the server provided no renew checksum/link', async () => {
    await useLiveLibrary();
    const owner = bindingFingerprint(LIB_BASE, '2024310205');
    const noParams = { ...baseLoan, renewUrl: undefined, renewChecksum: undefined };
    await writeCache('library:loans', { loans: [noParams], readerMasked: '202*****05', syncedAt: 1, source: 'live' }, owner);
    vi.stubGlobal('fetch', vi.fn(async (input: string) => makeResponse(200, '<html>ok</html>', {}, String(input))));
    await expect(renewLoan(baseLoan.id)).rejects.toThrow(/续借校验参数/);
  });
});
