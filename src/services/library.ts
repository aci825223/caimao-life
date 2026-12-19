import { assertDomainEpoch, getDomainEpoch, readCache, writeCache } from '@/storage/cache';
import {
  identityFingerprint,
  loadCredentials,
  maskAccount,
  normalizeCredentialOrigin,
} from '@/storage/credentials';
import { getPreferences, normalizeLibraryBaseUrl } from '@/storage/preferences';
import { addDays, startOfDay, toDateKey } from '@/utils/date';
import {
  DEMO_BRANCHES,
  DEMO_HOTWORDS,
  buildDemoLoans,
  buildDemoShelves,
  getDemoBookCopies,
  searchDemoBooks,
} from './demoData';
import {
  decodeHtmlEntities,
  loggedFetch,
  loggedFetchSameOrigin,
  sleep,
  stripHtml,
  type LoggedResponse,
} from './http';
import { getLibraryOwner } from './identity';
import type {
  LibraryBook,
  LibraryCopy,
  LibraryLoan,
  LibrarySearchResult,
  LoansSnapshot,
  ServiceProbeResult,
  ShelfBook,
  ShelfStatus,
  ShelvesSnapshot,
} from './types';

export type LibraryErrorCode = 'auth' | 'network' | 'config' | 'parse' | 'rule';

export class LibraryError extends Error {
  code: LibraryErrorCode;
  constructor(message: string, code: LibraryErrorCode = 'network') {
    super(message);
    this.name = 'LibraryError';
    this.code = code;
  }
}

export const LIBRARY_DEFAULT_BASE_URL = 'http://lib.gdcmxy.edu.cn:8080';
export const LIBRARY_BRANCHES = DEMO_BRANCHES;

const isDemo = (): boolean => getPreferences().demoMode;
const base = (): string => normalizeLibraryBaseUrl(getPreferences().libraryBaseUrl || LIBRARY_DEFAULT_BASE_URL);

// ── URL helpers ──────────────────────────────────────────────────────────────

/**
 * Resolve a possibly-relative OPAC link against a base URL. When the base is a
 * document/script URL (e.g. .../opac/openlink.php) relative links resolve
 * against its directory, preserving /opac/.
 */
export function resolveOpacUrl(href: string | null | undefined, baseUrl: string): string | undefined {
  const raw = (href ?? '').trim();
  if (!raw) return undefined;
  const trimmedBase = baseUrl.trim();
  const documentBase = /\.(?:php|html?|aspx?|jsp)$/i.test(trimmedBase);
  const resolvedBase = documentBase
    ? trimmedBase
    : trimmedBase.endsWith('/')
      ? trimmedBase
      : `${trimmedBase}/`;
  try {
    const resolved = new URL(raw, resolvedBase);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

// ── OPAC HTML parsing (best effort, 汇文 Libsys layout) ─────────────────────

export function parseOpacSearchHtml(
  html: string,
  pageSize: number,
  branch: string,
  baseUrl: string = base(),
): { books: LibraryBook[]; total: number } {
  const books: LibraryBook[] = [];
  const anchorRe = /<a[^>]+href=["']([^"']*(?:item\.php|bookinfo|marc_no=)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  const searchPageUrl = `${baseUrl.replace(/\/+$/, '')}/opac/openlink.php`;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = anchorRe.exec(html)) !== null) {
    index += 1;
    const href = decodeHtmlEntities(match[1]);
    const title = stripHtml(match[2]).replace(/\s+/g, ' ').trim();
    if (!title || title.length < 2 || seen.has(title)) continue;
    seen.add(title);

    // Look at the surrounding block for author / publisher / holdings hints.
    const start = Math.max(0, match.index - 100);
    const end = Math.min(html.length, anchorRe.lastIndex + 600);
    const block = stripHtml(html.slice(start, end)).replace(/\s+/g, ' ');
    const author = block.match(/作者[:：]?\s*([^\s/|]{2,24})/)?.[1] ?? '';
    const publisher = block.match(/(?:出版社|出版发行)[:：]?\s*([^\s/|]{2,24})/)?.[1] ?? '';
    const availableMatch = block.match(/可借\s*(\d+)/);
    const totalMatch = block.match(/(?:馆藏|复本)\s*(\d+)/);
    // Never fabricate availability / totals when the page does not state them.
    const available: number | null = availableMatch ? Number(availableMatch[1]) : null;
    const total: number | null = totalMatch ? Number(totalMatch[1]) : available;
    const marcNo = href.match(/marc_no=([^&"']+)/)?.[1];
    // Resolve relative item.php links against the actual search page URL
    // (.../opac/openlink.php) so /opac/ is preserved.
    const detailUrl =
      resolveOpacUrl(href, searchPageUrl) ??
      (marcNo ? resolveOpacUrl(`/opac/item.php?marc_no=${encodeURIComponent(marcNo)}`, baseUrl) : undefined);

    books.push({
      id: `opac-${marcNo ?? index}`,
      title: title.slice(0, 120),
      author,
      publisher,
      branches: branch === '全部' ? [] : [branch],
      available,
      total,
      summary: block.slice(0, 140),
      detailUrl,
    });
  }

  const totalFromPage = html.match(/共\s*(\d+)\s*(?:条|种|册)/);
  return { books: books.slice(0, pageSize), total: totalFromPage ? Number(totalFromPage[1]) : books.length };
}

// ── Public search (no login required, never persisted) ─────────────────────

/** Public hotwords. Demo returns sample words; live mode returns [] on failure (never demo fallback). */
export async function getHotwords(): Promise<string[]> {
  if (isDemo()) {
    await sleep(80);
    return [...DEMO_HOTWORDS];
  }
  try {
    const response = await loggedFetch(`${base()}/opac/openlink.php`, {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 7000,
      note: 'hotwords',
    });
    if (!response.ok) return [];
    const html = await response.text();
    const words: string[] = [];
    const re = /hotword[^>]*>([^<]{2,12})</gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null && words.length < 10) {
      const word = stripHtml(m[1]).trim();
      if (word && !words.includes(word)) words.push(word);
    }
    return words;
  } catch {
    return [];
  }
}

export interface SearchBooksParams {
  query: string;
  page?: number;
  branch?: string;
}

/** Public OPAC search. Never writes to disk (privacy: search history is not stored). */
export async function searchBooks(params: SearchBooksParams): Promise<LibrarySearchResult> {
  const query = params.query.trim();
  const page = Math.max(1, params.page ?? 1);
  const branch = params.branch ?? '全部';
  const pageSize = 8;

  if (isDemo()) {
    await sleep(220);
    if (!query) {
      return { books: [], total: 0, page, pageSize, query, branch, searchedAt: Date.now(), source: 'demo' };
    }
    return searchDemoBooks(query, branch, page, pageSize);
  }

  const locationParam = branch === '全部' ? 'ALL' : branch;
  const url =
    `${base()}/opac/openlink.php?title=${encodeURIComponent(query)}&doctype=ALL&with_ebook=on` +
    `&displaypg=${pageSize}&showmode=list&sort=CATA_DATE&orderby=desc` +
    `&location=${encodeURIComponent(locationParam)}&page=${page}`;
  let response: LoggedResponse;
  try {
    response = await loggedFetch(url, {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 9000,
      note: 'opac-search',
    });
  } catch {
    throw new LibraryError('无法连接图书馆 OPAC，请检查网络或图书馆地址', 'network');
  }
  if (!response.ok) throw new LibraryError(`图书馆 OPAC 返回 ${response.status}`, 'network');
  const html = await response.text();
  const parsed = parseOpacSearchHtml(html, pageSize, branch, base());
  return {
    books: parsed.books,
    total: parsed.total,
    page,
    pageSize,
    query,
    branch,
    searchedAt: Date.now(),
    source: 'live',
  };
}

/**
 * Copy details for the holdings sheet.
 * Demo generates deterministic copies; live mode parses the OPAC item page and
 * NEVER falls back to demo barcodes. Failures throw explicit LibraryErrors.
 */
export async function getBookCopies(book: LibraryBook): Promise<LibraryCopy[]> {
  if (isDemo()) {
    return getDemoBookCopies(book);
  }
  if (!book.detailUrl) {
    throw new LibraryError('该馆藏缺少 OPAC 详情链接，无法读取复本明细', 'parse');
  }
  const baseOrigin = normalizeCredentialOrigin(base());
  const detailOrigin = normalizeCredentialOrigin(book.detailUrl);
  if (!detailOrigin || detailOrigin !== baseOrigin) {
    throw new LibraryError('馆藏详情地址与配置的 OPAC 地址不一致，已拒绝访问', 'config');
  }
  let response: LoggedResponse;
  try {
    response = await loggedFetch(book.detailUrl, {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 8000,
      note: 'opac-item',
    });
  } catch {
    throw new LibraryError('无法连接图书馆 OPAC 读取复本信息，请稍后重试', 'network');
  }
  if (!response.ok) {
    throw new LibraryError(`图书馆 OPAC 返回 ${response.status}，无法读取复本明细`, 'network');
  }
  const html = await response.text();
  const copies: LibraryCopy[] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(html)) !== null) {
    const text = stripHtml(row[1]).replace(/\s+/g, ' ').trim();
    const barcode = text.match(/\b\d{8,14}\b/)?.[0];
    if (!barcode || copies.some((c) => c.barcode === barcode)) continue;
    // Negative phrases MUST be checked before positive substrings (不可借 ≠ 可借).
    let status: LibraryCopy['status'];
    if (/不可借|已借出|借出|借阅中/.test(text)) status = 'loaned';
    else if (/在馆|可借/.test(text)) status = 'available';
    else if (/阅览/.test(text)) status = 'reading';
    else status = 'unknown';
    copies.push({ barcode, location: book.location ?? '馆藏地见 OPAC', status });
    if (copies.length >= 12) break;
  }
  // Explicit empty result (UI shows an empty state) — never demo fallback in live mode.
  return copies;
}

// ── Reader login & origin-scoped cookie jar ──────────────────────────────────

const libraryCookies = new Map<string, Map<string, string>>();

function absorbLibraryCookies(origin: string, headers: Headers, epoch: number): void {
  if (epoch !== getDomainEpoch('library')) return;
  const key = origin.trim().toLowerCase();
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
  let jar = libraryCookies.get(key);
  if (!jar) {
    jar = new Map();
    libraryCookies.set(key, jar);
  }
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

function libraryCookieHeader(origin: string): string {
  const jar = libraryCookies.get(origin.trim().toLowerCase());
  if (!jar || jar.size === 0) return '';
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** Clear all in-memory OPAC reader cookies (called on account switch / unbind / mode switch). */
export function clearLibrarySession(): void {
  libraryCookies.clear();
}

async function requireReaderCredentials(): Promise<{ readerNo: string; password: string }> {
  const creds = await loadCredentials('library');
  if (!creds?.readerNo || !creds?.password) {
    throw new LibraryError('请先在「设置 → 图书馆」中填写读者证号（学号）与密码', 'config');
  }
  const storedOrigin = (creds.origin ?? '').trim().toLowerCase();
  const currentOrigin = normalizeCredentialOrigin(base());
  if (!storedOrigin || storedOrigin !== currentOrigin) {
    throw new LibraryError('图书馆 OPAC 地址与已保存凭据不匹配，请重新输入密码保存后再试', 'config');
  }
  return creds;
}

async function loginReader(epoch: number): Promise<void> {
  const { readerNo, password } = await requireReaderCredentials();
  assertDomainEpoch('library', epoch);
  const url = `${base()}/reader/login.php`;
  const origin = normalizeCredentialOrigin(url);
  const body = new URLSearchParams({
    number: readerNo,
    passwd: password,
    password,
    submit: '登录',
  }).toString();
  let response: LoggedResponse;
  try {
    response = await loggedFetchSameOrigin(
      url,
      {
        method: 'POST',
        service: 'library',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' },
        body,
        timeoutMs: 9000,
        note: 'reader-login',
        redirect: 'manual',
      },
      origin,
      {
        guard: () => assertDomainEpoch('library', epoch),
        onResponse: (res) => absorbLibraryCookies(origin, res.headers, epoch),
        getCookieHeader: () => {
          assertDomainEpoch('library', epoch);
          return libraryCookieHeader(origin);
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'StaleSessionError') throw error;
    if (error instanceof Error && error.name === 'CrossOriginRedirectError') {
      throw new LibraryError('读者登录发生跨站重定向，已中止并拒绝发送凭据', 'auth');
    }
    throw new LibraryError('无法连接图书馆读者服务，请稍后重试', 'network');
  }
  assertDomainEpoch('library', epoch);
  const html = await response.text();
  if (!response.ok || /密码错误|登录失败|请输入/.test(html)) {
    throw new LibraryError('读者证登录失败，请检查证号与密码', 'auth');
  }
}

// ── Loans parsing (header-driven, distinct borrow/due date columns) ──────────

function normalizeDateString(raw: string | null | undefined): string | null {
  const match = (raw ?? '').match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!match) return null;
  const y = match[1];
  const m = match[2].padStart(2, '0');
  const d = match[3].padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extractDates(text: string): string[] {
  const out: string[] = [];
  const re = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const key = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Parse the reader loan table. Header-driven when a header row is present so
 * distinct 借阅日期 / 应还日期 columns are never conflated regardless of order;
 * falls back to the first/second distinct date-bearing cells.
 */
export function parseLoansHtml(html: string, baseUrl: string = base()): LibraryLoan[] {
  const today = toDateKey(startOfDay(new Date()));
  const loans: LibraryLoan[] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row: RegExpExecArray | null;
  let header: Partial<Record<'title' | 'barcode' | 'loanDate' | 'dueDate' | 'renewCount', number>> | null = null;
  let rowIndex = 0;

  while ((row = rowRe.exec(html)) !== null) {
    rowIndex += 1;
    const rowHtml = row[1];
    const cells = [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      stripHtml(m[1]).replace(/\s+/g, ' ').trim(),
    );
    if (cells.length < 2) continue;
    const joined = cells.join(' ');

    if (!header) {
      const hasThCells = /<th\b/i.test(rowHtml);
      const looksHeader =
        hasThCells || (/题名|书名|标题|文献名|名称/.test(joined) && /借|应还|到期/.test(joined));
      if (looksHeader) {
        header = {};
        cells.forEach((text, index) => {
          if (/题名|书名|标题|文献名|名称/.test(text)) header!.title = index;
          else if (/条码|条形码/.test(text)) header!.barcode = index;
          else if (/应还|到期|归还日期/.test(text)) header!.dueDate = index;
          else if (/借阅日期|借出日期|借书日期|借期/.test(text)) header!.loanDate = index;
          else if (/续借次数|已续借/.test(text)) header!.renewCount = index;
        });
        continue;
      }
    }

    const title =
      (header?.title !== undefined ? cells[header.title] : undefined) ??
      cells.find((c) => /[\u4e00-\u9fa5]{2,}/.test(c) && !/续借|借阅|操作|应还|借出|归还/.test(c));
    if (!title) continue;

    let loanDate: string | null = null;
    let dueDate: string | null = null;
    if (header && (header.loanDate !== undefined || header.dueDate !== undefined)) {
      loanDate = header.loanDate !== undefined ? normalizeDateString(cells[header.loanDate]) : null;
      dueDate = header.dueDate !== undefined ? normalizeDateString(cells[header.dueDate]) : null;
      // Some tables put both dates in one cell — fall back to remaining dates.
      if (!dueDate) {
        const allDates = extractDates(joined);
        if (allDates.length >= 2) {
          loanDate = loanDate ?? allDates[0];
          dueDate = allDates[allDates.length - 1];
        } else if (allDates.length === 1) {
          dueDate = allDates[0];
        }
      }
    } else {
      const dateCells = cells
        .map((cell) => extractDates(cell))
        .filter((dates) => dates.length > 0);
      if (dateCells.length >= 2) {
        loanDate = dateCells[0][0];
        dueDate = dateCells[1][dateCells[1].length - 1];
      } else if (dateCells.length === 1 && dateCells[0].length >= 2) {
        loanDate = dateCells[0][0];
        dueDate = dateCells[0][dateCells[0].length - 1];
      } else if (dateCells.length === 1) {
        dueDate = dateCells[0][0];
      }
    }
    if (!dueDate) continue;

    // Extract barcode ONLY from an explicit barcode column when headers are present
    // (or later from renewUrl ?barcode=); in headerless tables, allow 6–12 digit
    // barcode cells while excluding 13-digit ISBNs (978/979 + 10 digits) — never
    // exclude valid 8-digit barcodes that happen to start with 978/979.
    let barcode = '';
    if (header) {
      const cell = header.barcode !== undefined ? (cells[header.barcode] ?? '').trim() : '';
      if (/^\d{6,16}$/.test(cell)) barcode = cell;
    } else {
      const candidate = cells.find((c) => {
        const trimmed = c.trim();
        return /^\d{6,16}$/.test(trimmed) && !/^97[89]\d{10}$/.test(trimmed);
      });
      if (candidate) barcode = candidate.trim();
    }

    // Server-provided renew link / checksum (never substitute the local ID).
    const hrefMatch = rowHtml.match(/href=["']([^"']*(?:renew|续借)[^"']*)["']/i);
    const onclickMatch = rowHtml.match(/["']([^"']*(?:renew\.php|续借)[^"']*)["']/i);
    const rawRenew = hrefMatch?.[1] ?? onclickMatch?.[1] ?? null;
    let renewUrl: string | undefined;
    if (rawRenew) {
      // Resolve relative renew links against the loan page URL (/reader/loan.php), not the site root.
      const decodedRenew = decodeHtmlEntities(rawRenew);
      try {
        const resolved = new URL(decodedRenew, `${baseUrl}/reader/loan.php`);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') renewUrl = resolved.toString();
      } catch {
        renewUrl = resolveOpacUrl(decodedRenew, baseUrl);
      }
    }
    const checksumFromLink = renewUrl?.match(/[?&](?:checksum|verify|code)=([^&"']+)/i)?.[1];
    const checksumFromCell = joined.match(/(?:checksum|校验码)[=:：]\s*([A-Za-z0-9_-]+)/i)?.[1];
    const renewChecksum = checksumFromLink ?? checksumFromCell ?? undefined;
    if (!barcode && renewUrl) {
      const fromUrl = renewUrl.match(/[?&]barcode=([^&"']+)/i)?.[1];
      if (fromUrl) barcode = decodeURIComponent(fromUrl);
    }

    const renewCountRaw =
      header?.renewCount !== undefined ? cells[header.renewCount] : joined.match(/已续借\s*(\d+)/)?.[1];
    const renewCount = renewCountRaw && Number.isFinite(Number(renewCountRaw)) ? Math.max(0, Number(renewCountRaw)) : 0;
    const maxRenewMatch = joined.match(/可续借\s*(\d+)/);
    const maxRenew = maxRenewMatch ? Number(maxRenewMatch[1]) : 1;
    const blocked = /不可续借|已满|超期/.test(joined) && !/未超期/.test(joined);
    const renewable = !blocked && (Boolean(renewUrl || renewChecksum) || dueDate >= today);

    // Require a stable identifier (barcode and/or marcNo); include loanDate/checksum
    // discriminator when barcode is absent so two copies with the same marcNo
    // and title get distinct IDs.
    const marcNo = rowHtml.match(/(?:marc_no|marcno|bookid)=([^&"'<>]+)/i)?.[1];
    const copyDisc = [loanDate ?? '', renewChecksum ?? ''].filter(Boolean).join('-');
    const stableId =
      barcode && marcNo
        ? `loan-live-${barcode}-${marcNo}`
        : barcode
          ? `loan-live-${barcode}`
          : marcNo
            ? `loan-live-${marcNo}-${title}${copyDisc ? `-${copyDisc}` : ''}`
            : '';
    if (!stableId) continue;

    loans.push({
      id: stableId,
      title,
      barcode,
      ...(marcNo ? { marcNo } : {}),
      library: '清远校区图书馆',
      loanDate: loanDate ?? '',
      dueDate,
      renewCount,
      maxRenew,
      renewable,
      renewUrl,
      renewChecksum,
    });
  }
  return loans;
}

// ── Loans ────────────────────────────────────────────────────────────────────

export async function getLocalLoans(): Promise<LoansSnapshot | null> {
  const owner = await getLibraryOwner();
  const cached = await readCache<LoansSnapshot>('library:loans', owner);
  return cached?.data ?? null;
}

export async function syncLoans(): Promise<LoansSnapshot> {
  const epoch = getDomainEpoch('library');
  const demo = isDemo();
  const owner = await getLibraryOwner();
  assertDomainEpoch('library', epoch);
  if (demo !== isDemo()) {
    throw new LibraryError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
  }
  if (demo) {
    await sleep(260);
    assertDomainEpoch('library', epoch);
    if (!isDemo()) throw new LibraryError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
    const snapshot = buildDemoLoans(new Date());
    await writeCache('library:loans', snapshot, owner);
    return snapshot;
  }

  const { readerNo } = await requireReaderCredentials();
  await loginReader(epoch);
  const loansUrl = `${base()}/reader/loan.php?curpage=1`;
  const origin = normalizeCredentialOrigin(loansUrl);
  const response = await loggedFetchSameOrigin(
    loansUrl,
    {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 9000,
      note: 'loans',
      redirect: 'manual',
    },
    origin,
    {
      guard: () => assertDomainEpoch('library', epoch),
      onResponse: (res) => absorbLibraryCookies(origin, res.headers, epoch),
      getCookieHeader: () => {
        assertDomainEpoch('library', epoch);
        return libraryCookieHeader(origin);
      },
    },
  );
  assertDomainEpoch('library', epoch);
  if (!response.ok) throw new LibraryError(`图书馆读者服务返回 HTTP ${response.status}`, 'network');
  const html = await response.text();
  const loans = parseLoansHtml(html, base());
  if (loans.length === 0 && !/没有|无借阅|0\s*条/.test(html)) {
    throw new LibraryError('未能解析在借列表，图书馆系统可能已更新', 'parse');
  }
  const snapshot: LoansSnapshot = { loans, readerMasked: maskAccount(readerNo), syncedAt: Date.now(), source: 'live' };
  await writeCache('library:loans', snapshot, owner);
  return snapshot;
}

export interface RenewResult {
  loan: LibraryLoan;
  snapshot: LoansSnapshot;
  message: string;
}

/** Renew a loan (UI always asks for confirmation first). */
export async function renewLoan(loanId: string): Promise<RenewResult> {
  const epoch = getDomainEpoch('library');
  const demo = isDemo();
  const owner = await getLibraryOwner();
  assertDomainEpoch('library', epoch);
  if (demo !== isDemo()) {
    throw new LibraryError('账号或数据模式已切换，已取消续借', 'network');
  }
  const snapshot = await getLocalLoans();
  if (!snapshot) throw new LibraryError('未找到该借阅记录，请先同步在借列表', 'config');
  const matchingLocal = snapshot.loans.filter((l) => l.id === loanId);
  if (matchingLocal.length === 0) throw new LibraryError('未找到该借阅记录，请先同步在借列表', 'config');
  if (matchingLocal.length > 1) {
    throw new LibraryError('存在多条无法区分的重复借阅记录，为避免续借错书已取消操作，请前往图书馆 OPAC 手动续借', 'rule');
  }
  const loan = matchingLocal[0];
  if (
    !loan.barcode &&
    loan.marcNo &&
    snapshot.loans.filter(
      (l) =>
        l.marcNo === loan.marcNo &&
        l.title.trim() === loan.title.trim() &&
        l.loanDate === loan.loanDate &&
        (l.renewChecksum ?? '') === (loan.renewChecksum ?? ''),
    ).length > 1
  ) {
    throw new LibraryError('存在多条无法区分的同名同书目借阅记录，为避免续借错书已取消操作', 'rule');
  }

  if (demo) {
    await sleep(280);
    if (!loan.renewable || loan.renewCount >= loan.maxRenew) {
      throw new LibraryError('该图书已续借满次数或已逾期，无法续借', 'rule');
    }
    assertDomainEpoch('library', epoch);
    if (!isDemo()) throw new LibraryError('账号或数据模式已切换，已取消续借', 'network');
    const renewed: LibraryLoan = {
      ...loan,
      renewCount: loan.renewCount + 1,
      dueDate: toDateKey(addDays(startOfDay(new Date()), 30)),
      renewable: false,
    };
    const next: LoansSnapshot = {
      ...snapshot,
      loans: snapshot.loans.map((l) => (l.id === loanId ? renewed : l)),
      syncedAt: Date.now(),
      source: 'demo',
    };
    await writeCache('library:loans', next, owner);
    return { loan: renewed, snapshot: next, message: `续借成功，应还日期顺延至 ${renewed.dueDate}` };
  }

  await loginReader(epoch);
  let renewUrl: string;
  const baseOrigin = normalizeCredentialOrigin(base());
  if (loan.renewUrl) {
    const renewOrigin = normalizeCredentialOrigin(loan.renewUrl);
    if (!renewOrigin || renewOrigin !== baseOrigin) {
      throw new LibraryError('续借链接与配置的 OPAC 地址不一致，已拒绝请求', 'rule');
    }
    renewUrl = loan.renewUrl;
  } else if (loan.renewChecksum) {
    renewUrl = `${base()}/reader/renew.php?barcode=${encodeURIComponent(loan.barcode)}&checksum=${encodeURIComponent(loan.renewChecksum)}`;
  } else {
    throw new LibraryError('图书馆页面未提供续借校验参数，请刷新在借列表后重试', 'rule');
  }

  let response: LoggedResponse;
  const renewOrigin = normalizeCredentialOrigin(renewUrl);
  try {
    response = await loggedFetchSameOrigin(
      renewUrl,
      {
        method: 'GET',
        service: 'library',
        headers: { Accept: 'text/html' },
        timeoutMs: 9000,
        note: 'renew',
        redirect: 'manual',
      },
      renewOrigin,
      {
        guard: () => assertDomainEpoch('library', epoch),
        onResponse: (res) => absorbLibraryCookies(renewOrigin, res.headers, epoch),
        getCookieHeader: () => {
          assertDomainEpoch('library', epoch);
          return libraryCookieHeader(renewOrigin);
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'StaleSessionError') throw error;
    if (error instanceof Error && error.name === 'CrossOriginRedirectError') {
      throw new LibraryError('续借链接发生跨站重定向，已拒绝访问', 'rule');
    }
    throw new LibraryError('续借请求失败，请检查网络后重试', 'network');
  }
  const html = await response.text();
  if (!response.ok || /失败|错误|不能续借|已超期|续借次数/.test(html)) {
    throw new LibraryError('续借失败：该图书可能已逾期、已续借满或系统繁忙', 'rule');
  }

  // Only report success after the refreshed loan list confirms the new due date.
  let fresh: LoansSnapshot;
  try {
    fresh = await syncLoans();
  } catch {
    throw new LibraryError('续借请求已提交，但刷新在借列表失败，未能确认新的应还日期，请稍后手动同步查看', 'network');
  }
  assertDomainEpoch('library', epoch);
  // Strict loan matching: never conflate duplicate barcodes or conflicting marcNo records.
  let updated: LibraryLoan | undefined;
  if (loan.barcode) {
    const byBarcode = fresh.loans.filter(
      (c) => c.barcode === loan.barcode && (!loan.marcNo || !c.marcNo || c.marcNo === loan.marcNo),
    );
    updated = byBarcode.length === 1 ? byBarcode[0] : undefined;
  } else if (loan.marcNo) {
    const byMarc = fresh.loans.filter(
      (c) =>
        c.marcNo === loan.marcNo &&
        c.title.trim() === loan.title.trim() &&
        c.loanDate === loan.loanDate &&
        (!loan.renewChecksum || !c.renewChecksum || c.renewChecksum === loan.renewChecksum),
    );
    if (byMarc.length === 1) {
      updated = byMarc[0];
    } else {
      const byExactId = byMarc.filter((c) => c.id === loanId);
      updated = byExactId.length === 1 ? byExactId[0] : undefined;
    }
  } else if (loan.id && !loan.id.startsWith('loan-row-')) {
    const byId = fresh.loans.filter((c) => c.id === loanId);
    updated = byId.length === 1 ? byId[0] : undefined;
  } else {
    const byTitleAndLoanDate = fresh.loans.filter(
      (c) => c.title.trim() === loan.title.trim() && c.loanDate === loan.loanDate,
    );
    updated = byTitleAndLoanDate.length === 1 ? byTitleAndLoanDate[0] : undefined;
  }
  // Confirm ONLY when the matching book's due date strictly moved forward OR
  // its renewCount strictly increased — any other change is not proof of success.
  const dueAdvanced = Boolean(updated && updated.dueDate > loan.dueDate);
  const renewCountIncreased = Boolean(updated && updated.renewCount > loan.renewCount);
  if (!updated || (!dueAdvanced && !renewCountIncreased)) {
    throw new LibraryError('续借结果尚未在图书馆系统中确认，请稍后刷新在借列表查看应还日期', 'rule');
  }
  return {
    loan: updated,
    snapshot: fresh,
    message: dueAdvanced
      ? `续借成功，应还日期更新为 ${updated.dueDate}`
      : `续借成功，已续借 ${updated.renewCount} 次`,
  };
}

// ── Personal shelves (local CRUD mirror + edit-preserving merge sync) ───────

export async function getLocalShelves(): Promise<ShelvesSnapshot | null> {
  const owner = await getLibraryOwner();
  const cached = await readCache<ShelvesSnapshot>('library:shelves', owner);
  return cached?.data ?? null;
}

function normalizeIsbn(raw: string | null | undefined): string {
  return (raw ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function shelfIdentityKeys(book: Pick<ShelfBook, 'id' | 'title' | 'isbn' | 'marcNo'>): string[] {
  const keys = [`id:${book.id}`, `title:${normalizeTitleKey(book.title)}`];
  const isbn = normalizeIsbn(book.isbn);
  if (isbn) keys.push(`isbn:${isbn}`);
  const marc = (book.marcNo ?? '').trim().toLowerCase();
  if (marc) keys.push(`marc:${marc}`);
  return keys;
}

function uniqueStrings(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    if (item && !out.includes(item)) out.push(item);
  }
  return out;
}

/**
 * Merge server/demo shelves with local books by STABLE identity:
 *  - local books are the source of truth (local edits & additions always win);
 *  - duplicates are matched by id, normalised isbn, marcNo or normalised title;
 *  - locally deleted books (deletedKeys tombstones) are never resurrected;
 *  - result IDs are always unique (never duplicate an ID after a rename).
 */
export function mergeShelves(
  local: readonly ShelfBook[],
  remote: readonly ShelfBook[],
  deletedKeys: readonly string[] = [],
): ShelfBook[] {
  const tombstones = new Set(deletedKeys);
  const seenKeys = new Set<string>();
  const usedIds = new Set<string>();
  const merged: ShelfBook[] = [];

  for (const book of local) {
    if (usedIds.has(book.id)) continue;
    const copy = { ...book };
    merged.push(copy);
    usedIds.add(copy.id);
    for (const key of shelfIdentityKeys(copy)) seenKeys.add(key);
  }

  for (const book of remote) {
    const keys = shelfIdentityKeys(book);
    const blocked = keys.some((key) => tombstones.has(key) || seenKeys.has(key));
    if (blocked) continue;

    let id = book.id;
    if (!id || usedIds.has(id)) {
      const seed = `${book.isbn ?? ''}|${book.marcNo ?? ''}|${normalizeTitleKey(book.title)}`;
      const base = `shelf-merged-${identityFingerprint(seed)}`;
      id = base;
      let suffix = 1;
      while (usedIds.has(id)) {
        suffix += 1;
        id = `${base}-${suffix}`;
      }
    }
    const copy: ShelfBook = { ...book, id };
    merged.push(copy);
    usedIds.add(id);
    for (const key of shelfIdentityKeys(copy)) seenKeys.add(key);
  }
  return merged;
}

async function saveShelves(
  books: ShelfBook[],
  owner: string,
  deletedKeys: readonly string[] = [],
): Promise<ShelvesSnapshot> {
  // Keep every unique deletion tombstone so deleting >60 books never resurrects earlier removals.
  const uniqueDeleted = uniqueStrings(deletedKeys);
  const snapshot: ShelvesSnapshot = {
    books,
    syncedAt: Date.now(),
    source: isDemo() ? 'demo' : 'live',
    ...(uniqueDeleted.length > 0 ? { deletedKeys: uniqueDeleted } : {}),
  };
  await writeCache('library:shelves', snapshot, owner);
  return snapshot;
}

function parseShelfHtml(html: string): ShelfBook[] {
  const books: ShelfBook[] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(html)) !== null) {
    const rowHtml = row[1];
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      stripHtml(m[1]).replace(/\s+/g, ' ').trim(),
    );
    const title = cells.find((c) => /[\u4e00-\u9fa5A-Za-z]{2,}/.test(c));
    const joined = cells.join(' ');
    if (!title || books.some((b) => normalizeTitleKey(b.title) === normalizeTitleKey(title))) continue;
    const isbnMatch = rowHtml.match(/(?:isbn[^0-9Xx]{0,12})([\dXx-]{10,17})/i) ?? joined.match(/\b(97[89][\d-]{10,16})\b/);
    const isbn = isbnMatch ? normalizeIsbn(isbnMatch[1]) : '';
    const marcNo = rowHtml.match(/marc_no=([^&"'<>]+)/i)?.[1];
    const stableSeed = isbn || marcNo || normalizeTitleKey(title);
    books.push({
      id: `shelf-live-${identityFingerprint(stableSeed)}`,
      title,
      author: cells.find((c) => c !== title && /^[\u4e00-\u9fa5·.\s]{2,20}$/.test(c)),
      ...(isbn ? { isbn } : {}),
      ...(marcNo ? { marcNo } : {}),
      status: /已读|读完/.test(joined) ? 'done' : /在读|阅读中/.test(joined) ? 'reading' : 'want',
      addedAt: Date.now(),
    });
  }
  return books;
}

export async function syncShelves(): Promise<ShelvesSnapshot> {
  const epoch = getDomainEpoch('library');
  const demo = isDemo();
  const owner = await getLibraryOwner();
  assertDomainEpoch('library', epoch);
  if (demo !== isDemo()) {
    throw new LibraryError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
  }
  const localSnapshot = await getLocalShelves();
  const local = localSnapshot?.books ?? [];
  const deletedKeys = localSnapshot?.deletedKeys ?? [];
  if (demo) {
    await sleep(220);
    assertDomainEpoch('library', epoch);
    if (!isDemo()) throw new LibraryError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
    const remote = buildDemoShelves(new Date()).books;
    const merged = mergeShelves(local, remote, deletedKeys);
    return saveShelves(merged, owner, deletedKeys);
  }

  await loginReader(epoch);
  const shelfUrl = `${base()}/reader/shelf.php`;
  const origin = normalizeCredentialOrigin(shelfUrl);
  const response = await loggedFetchSameOrigin(
    shelfUrl,
    {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 9000,
      note: 'shelves',
      redirect: 'manual',
    },
    origin,
    {
      guard: () => assertDomainEpoch('library', epoch),
      onResponse: (res) => absorbLibraryCookies(origin, res.headers, epoch),
      getCookieHeader: () => {
        assertDomainEpoch('library', epoch);
        return libraryCookieHeader(origin);
      },
    },
  );
  assertDomainEpoch('library', epoch);
  if (!response.ok) throw new LibraryError(`图书馆读者服务返回 HTTP ${response.status}`, 'network');
  const html = await response.text();
  const remote = parseShelfHtml(html);
  if (remote.length === 0 && !/暂无|空/.test(html)) {
    throw new LibraryError('未能解析个人书架页面，请稍后再试', 'parse');
  }
  const merged = mergeShelves(local, remote, deletedKeys);
  return saveShelves(merged, owner, deletedKeys);
}

export interface ShelfBookInput {
  title: string;
  author?: string;
  isbn?: string;
  status: ShelfStatus;
  note?: string;
}

export async function addShelfBook(input: ShelfBookInput): Promise<ShelvesSnapshot> {
  const title = input.title.trim();
  if (!title) throw new LibraryError('请填写书名', 'config');
  const owner = await getLibraryOwner();
  const snapshot = await getLocalShelves();
  const current = snapshot?.books ?? [];
  const deletedKeys = snapshot?.deletedKeys ?? [];
  if (current.some((b) => normalizeTitleKey(b.title) === normalizeTitleKey(title))) {
    throw new LibraryError('书架里已经有这本书了', 'rule');
  }
  if (isDemo()) await sleep(120);
  const book: ShelfBook = {
    id: `shelf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    author: input.author?.trim() || undefined,
    isbn: normalizeIsbn(input.isbn) || input.isbn?.trim() || undefined,
    status: input.status,
    note: input.note?.trim() || undefined,
    addedAt: Date.now(),
    localOnly: true,
  };
  // Re-adding a previously deleted book clears matching tombstones.
  const revivedKeys = new Set(shelfIdentityKeys(book));
  const remainingDeleted = deletedKeys.filter((key) => !revivedKeys.has(key));
  return saveShelves([book, ...current], owner, remainingDeleted);
}

export async function updateShelfBook(id: string, patch: Partial<ShelfBookInput>): Promise<ShelvesSnapshot> {
  const owner = await getLibraryOwner();
  const snapshot = await getLocalShelves();
  const current = snapshot?.books ?? [];
  const deletedKeys = [...(snapshot?.deletedKeys ?? [])];
  const existing = current.find((b) => b.id === id);
  if (!existing) throw new LibraryError('未找到这本书，可能已被移除', 'config');
  const title = patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!title) throw new LibraryError('请填写书名', 'config');
  if (isDemo()) await sleep(100);
  const updated: ShelfBook = {
    ...existing,
    title,
    author: patch.author !== undefined ? patch.author.trim() || undefined : existing.author,
    isbn:
      patch.isbn !== undefined
        ? normalizeIsbn(patch.isbn) || patch.isbn.trim() || undefined
        : existing.isbn,
    status: patch.status ?? existing.status,
    note: patch.note !== undefined ? patch.note.trim() || undefined : existing.note,
    localOnly: true,
  };
  // A locally edited remote book keeps its stable id; also tombstone its old
  // title/isbn keys so an older server row cannot be re-added as a duplicate.
  if (!existing.localOnly) {
    for (const key of shelfIdentityKeys(existing)) {
      if (!key.startsWith('id:') && !deletedKeys.includes(key)) deletedKeys.push(key);
    }
    // The current identity must not be blocked by our own tombstones.
    for (const key of shelfIdentityKeys(updated)) {
      const idx = deletedKeys.indexOf(key);
      if (idx >= 0) deletedKeys.splice(idx, 1);
    }
  }
  return saveShelves(
    current.map((b) => (b.id === id ? updated : b)),
    owner,
    deletedKeys,
  );
}

export async function removeShelfBook(id: string): Promise<ShelvesSnapshot> {
  const owner = await getLibraryOwner();
  const snapshot = await getLocalShelves();
  const current = snapshot?.books ?? [];
  const deletedKeys = [...(snapshot?.deletedKeys ?? [])];
  const existing = current.find((b) => b.id === id);
  if (existing) {
    for (const key of shelfIdentityKeys(existing)) {
      if (!deletedKeys.includes(key)) deletedKeys.push(key);
    }
  }
  if (isDemo()) await sleep(80);
  return saveShelves(
    current.filter((b) => b.id !== id),
    owner,
    deletedKeys,
  );
}

/**
 * In live mode the Libsys shelf endpoints vary by deployment, so local shelf
 * CRUD is the source of truth and stays owner-tagged in the cache mirror.
 */
export async function pushShelfBestEffort(): Promise<void> {
  if (isDemo()) return;
  // Reserved hook for deployment-specific shelf sync; intentionally a no-op.
}

// ── Connectivity test ────────────────────────────────────────────────────────

export async function probe(overrideBaseUrl?: string): Promise<ServiceProbeResult> {
  const url = normalizeLibraryBaseUrl(overrideBaseUrl ?? base());
  if (isDemo()) {
    await sleep(180);
    return { ok: true, latencyMs: 21, status: 200, message: '演示模式：图书馆地址格式有效（切换到实网模式后才会发起真实请求）' };
  }
  const started = Date.now();
  try {
    const response = await loggedFetch(`${url}/opac/openlink.php`, {
      method: 'GET',
      service: 'library',
      headers: { Accept: 'text/html' },
      timeoutMs: 7000,
      note: 'probe',
    });
    const latencyMs = Date.now() - started;
    return {
      ok: response.ok,
      latencyMs,
      status: response.status,
      message: response.ok ? `已连通图书馆 OPAC（${latencyMs} ms）` : `OPAC 返回 HTTP ${response.status}`,
    };
  } catch {
    return { ok: false, latencyMs: Date.now() - started, message: '无法连接图书馆 OPAC，请检查网络或地址配置' };
  }
}
