import type { ClassroomQuery, ClassroomRoom, QualityCredentialItem } from '@/services/types';
import type { RawGradeRow } from '@/utils/gradesSummary';
import { parseWeeks, type CourseSession, type Weekday } from '@/utils/timetableLayout';

export const LIANYI_DEFAULT_BASE_URL = 'https://jwxt.gdcmxy.edu.cn:1004/';
export const LIANYI_ACADEMIC_ORIGIN = 'https://jwxt.gdcmxy.edu.cn:1004';
export const LIANYI_TOKEN_KEY = 'lyedu';

// Official school HTTPS origins allowed inside the SSO WebView (plus about:blank).
// Ports are part of each origin: LianYi academic runs on :1004, SSO on :443 and secondary auth on :8443.
const ALLOWED_LIANYI_WEBVIEW_ORIGINS = new Set<string>([
  LIANYI_ACADEMIC_ORIGIN,
  'https://sso.gdcmxy.edu.cn',
  'https://i.gdcmxy.edu.cn:8443',
]);

// ── Pure JS RFC 1321 MD5 (matches LianYi module 815 byte-for-byte) ───────────

function utf8ToBytes(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
        i += 1;
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

function add32(a: number, b: number): number {
  return (a + b) | 0;
}

function rotl32(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function cmn(q: number, a: number, b: number, x: number, s: number, t: number): number {
  return add32(rotl32(add32(add32(a, q), add32(x, t)), s), b);
}

function ff(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn((b & c) | (~b & d), a, b, x, s, t);
}

function gg(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn((b & d) | (c & ~d), a, b, x, s, t);
}

function hh(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn(b ^ c ^ d, a, b, x, s, t);
}

function ii(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn(c ^ (b | ~d), a, b, x, s, t);
}

/** Lowercase 32-char hex MD5 digest (UTF-8 input). */
export function md5Hex(input: string): string {
  const bytes = utf8ToBytes(input);
  const bitLen = bytes.length * 8;
  const wordCount = (((bytes.length + 8) >> 6) + 1) * 16;
  const words = new Array<number>(wordCount).fill(0);
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  }
  words[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
  words[wordCount - 2] = bitLen & 0xffffffff;
  words[wordCount - 1] = Math.floor(bitLen / 0x100000000);

  let a = 1732584193;
  let b = -271733879;
  let c = -1732584194;
  let d = 271733878;

  for (let i = 0; i < words.length; i += 16) {
    const oa = a;
    const ob = b;
    const oc = c;
    const od = d;

    a = ff(a, b, c, d, words[i + 0], 7, -680876936);
    d = ff(d, a, b, c, words[i + 1], 12, -389564586);
    c = ff(c, d, a, b, words[i + 2], 17, 606105819);
    b = ff(b, c, d, a, words[i + 3], 22, -1044525330);
    a = ff(a, b, c, d, words[i + 4], 7, -176418897);
    d = ff(d, a, b, c, words[i + 5], 12, 1200080426);
    c = ff(c, d, a, b, words[i + 6], 17, -1473231341);
    b = ff(b, c, d, a, words[i + 7], 22, -45705983);
    a = ff(a, b, c, d, words[i + 8], 7, 1770035416);
    d = ff(d, a, b, c, words[i + 9], 12, -1958414417);
    c = ff(c, d, a, b, words[i + 10], 17, -42063);
    b = ff(b, c, d, a, words[i + 11], 22, -1990404162);
    a = ff(a, b, c, d, words[i + 12], 7, 1804603682);
    d = ff(d, a, b, c, words[i + 13], 12, -40341101);
    c = ff(c, d, a, b, words[i + 14], 17, -1502002290);
    b = ff(b, c, d, a, words[i + 15], 22, 1236535329);

    a = gg(a, b, c, d, words[i + 1], 5, -165796510);
    d = gg(d, a, b, c, words[i + 6], 9, -1069501632);
    c = gg(c, d, a, b, words[i + 11], 14, 643717713);
    b = gg(b, c, d, a, words[i + 0], 20, -373897302);
    a = gg(a, b, c, d, words[i + 5], 5, -701558691);
    d = gg(d, a, b, c, words[i + 10], 9, 38016083);
    c = gg(c, d, a, b, words[i + 15], 14, -660478335);
    b = gg(b, c, d, a, words[i + 4], 20, -405537848);
    a = gg(a, b, c, d, words[i + 9], 5, 568446438);
    d = gg(d, a, b, c, words[i + 14], 9, -1019803690);
    c = gg(c, d, a, b, words[i + 3], 14, -187363961);
    b = gg(b, c, d, a, words[i + 8], 20, 1163531501);
    a = gg(a, b, c, d, words[i + 13], 5, -1444681467);
    d = gg(d, a, b, c, words[i + 2], 9, -51403784);
    c = gg(c, d, a, b, words[i + 7], 14, 1735328473);
    b = gg(b, c, d, a, words[i + 12], 20, -1926607734);

    a = hh(a, b, c, d, words[i + 5], 4, -378558);
    d = hh(d, a, b, c, words[i + 8], 11, -2022574463);
    c = hh(c, d, a, b, words[i + 11], 16, 1839030562);
    b = hh(b, c, d, a, words[i + 14], 23, -35309556);
    a = hh(a, b, c, d, words[i + 1], 4, -1530992060);
    d = hh(d, a, b, c, words[i + 4], 11, 1272893353);
    c = hh(c, d, a, b, words[i + 7], 16, -155497632);
    b = hh(b, c, d, a, words[i + 10], 23, -1094730640);
    a = hh(a, b, c, d, words[i + 13], 4, 681279174);
    d = hh(d, a, b, c, words[i + 0], 11, -358537222);
    c = hh(c, d, a, b, words[i + 3], 16, -722521979);
    b = hh(b, c, d, a, words[i + 6], 23, 76029189);
    a = hh(a, b, c, d, words[i + 9], 4, -640364487);
    d = hh(d, a, b, c, words[i + 12], 11, -421815835);
    c = hh(c, d, a, b, words[i + 15], 16, 530742520);
    b = hh(b, c, d, a, words[i + 2], 23, -995338651);

    a = ii(a, b, c, d, words[i + 0], 6, -198630844);
    d = ii(d, a, b, c, words[i + 7], 10, 1126891415);
    c = ii(c, d, a, b, words[i + 14], 15, -1416354905);
    b = ii(b, c, d, a, words[i + 5], 21, -57434055);
    a = ii(a, b, c, d, words[i + 12], 6, 1700485571);
    d = ii(d, a, b, c, words[i + 3], 10, -1894986606);
    c = ii(c, d, a, b, words[i + 10], 15, -1051523);
    b = ii(b, c, d, a, words[i + 1], 21, -2054922799);
    a = ii(a, b, c, d, words[i + 8], 6, 1873313359);
    d = ii(d, a, b, c, words[i + 15], 10, -30611744);
    c = ii(c, d, a, b, words[i + 6], 15, -1560198380);
    b = ii(b, c, d, a, words[i + 13], 21, 1309151649);
    a = ii(a, b, c, d, words[i + 4], 6, -145523070);
    d = ii(d, a, b, c, words[i + 11], 10, -1120210379);
    c = ii(c, d, a, b, words[i + 2], 15, 718787259);
    b = ii(b, c, d, a, words[i + 9], 21, -343485551);

    a = add32(a, oa);
    b = add32(b, ob);
    c = add32(c, oc);
    d = add32(d, od);
  }

  const hex = '0123456789abcdef';
  let out = '';
  for (const w of [a, b, c, d]) {
    for (let j = 0; j < 4; j += 1) {
      const byte = (w >>> (j * 8)) & 0xff;
      out += hex[(byte >>> 4) & 0xf] + hex[byte & 0xf];
    }
  }
  return out;
}

/** Build LianYi's required `_t` unix-seconds param and `csrfToken` header. */
export function buildLianyiCsrf(nowMs: number = Date.now()): { timestamp: number; csrfToken: string } {
  const timestamp = Math.floor(nowMs / 1000);
  return {
    timestamp,
    csrfToken: md5Hex(`${timestamp}${LIANYI_TOKEN_KEY}`),
  };
}

// ── URL detection & CAS SSO routing ──────────────────────────────────────────

export function extractOriginSafe(rawUrl: string): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return new URL(LIANYI_DEFAULT_BASE_URL).origin;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return new URL(LIANYI_DEFAULT_BASE_URL).origin;
    return url.origin;
  } catch {
    return new URL(LIANYI_DEFAULT_BASE_URL).origin;
  }
}

/**
 * Determine whether the configured academic URL points to the LianYi SPA
 * (https://jwxt.gdcmxy.edu.cn:1004/) rather than the legacy ASP.NET jwxtjs path.
 */
export function isLianyiBaseUrl(rawUrl: string): boolean {
  const value = (rawUrl ?? '').trim().toLowerCase();
  if (!value) return true;
  if (value.includes('/jwxtjs')) return false;
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (parsed.hostname === 'jwxt.gdcmxy.edu.cn' || parsed.port === '1004') return true;
    return !parsed.pathname.includes('jwxtjs');
  } catch {
    return true;
  }
}

function parseSchoolHttpsUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Strictly resolve the fixed official LianYi academic origin.
 * Returns null for any other scheme, host, or port (including SSO and secondary-auth hosts).
 */
export function getLianyiAcademicOrigin(rawUrl: unknown): string | null {
  const url = parseSchoolHttpsUrl(rawUrl);
  if (!url) return null;
  return url.origin === LIANYI_ACADEMIC_ORIGIN ? LIANYI_ACADEMIC_ORIGIN : null;
}

/**
 * Resolve a configurable base URL only when it points at the fixed official academic origin.
 * Bare hosts without a scheme are treated as HTTPS; any other origin returns null.
 */
export function resolveLianyiAcademicBaseUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const origin = getLianyiAcademicOrigin(candidate);
  return origin ? `${origin}/` : null;
}

function trustedLianyiAcademicOrigin(academicBaseUrl: unknown): string {
  const base = resolveLianyiAcademicBaseUrl(academicBaseUrl);
  return base ? base.slice(0, -1) : LIANYI_ACADEMIC_ORIGIN;
}

/**
 * Navigation allowlist for the SSO WebView: official school HTTPS hosts with their
 * applicable ports, plus bare about:blank. Everything else (HTTP, custom schemes,
 * credentials in URL, lookalike hosts, wrong ports) is rejected.
 */
export function isAllowedLianyiWebViewUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === 'about:blank') return true;
  const url = parseSchoolHttpsUrl(trimmed);
  if (!url) return false;
  // URL.origin omits default :443 and keeps non-default ports such as :1004,
  // so exact membership enforces both hostname and applicable port.
  return ALLOWED_LIANYI_WEBVIEW_ORIGINS.has(url.origin);
}

/** Translate WebView load errors into concise, actionable Chinese where useful. */
export function formatLianyiWebViewError(rawDescription: unknown): string {
  const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';
  if (!description) return '无法加载学校页面，请检查网络连接后重试';
  if (/ERR_PROXY_CONNECTION_FAILED/i.test(description)) {
    return '代理连接失败：请检查当前网络的代理设置，或切换网络重试';
  }
  if (/ERR_INTERNET_DISCONNECTED/i.test(description)) {
    return '网络未连接：请连接 Wi‑Fi 或移动网络后重试';
  }
  if (/ERR_NAME_NOT_RESOLVED/i.test(description)) {
    return '无法解析学校网站域名：请检查网络或 DNS 后重试';
  }
  if (/ERR_(?:CONNECTION_)?TIMED_OUT/i.test(description)) {
    return '连接学校网站超时：请检查网络后重试';
  }
  if (/ERR_CONNECTION_REFUSED/i.test(description)) {
    return '学校网站拒绝连接：请稍后重试或切换网络';
  }
  return description.length > 200 ? `${description.slice(0, 200)}…` : description;
}

export function buildLianyiStudentHomeUrl(academicBaseUrl: string): string {
  const origin = trustedLianyiAcademicOrigin(academicBaseUrl);
  return `${origin}/#/jwxt/js/student/index`;
}

export function buildLianyiClassroomBorrowUrl(academicBaseUrl: string): string {
  const origin = trustedLianyiAcademicOrigin(academicBaseUrl);
  return `${origin}/#/jwxt/js/student/childServiceQuery/teachingSiteApply_update`;
}

/** Safely decode single- or double-URL-encoded Chinese names from LianYi cookies. */
export function decodeDisplayName(raw: string | null | undefined): string {
  let value = (raw ?? '').trim();
  if (!value) return '';
  for (let i = 0; i < 3; i += 1) {
    if (!/%[0-9A-Fa-f]{2}/.test(value)) break;
    try {
      const next = decodeURIComponent(value);
      if (next === value) break;
      value = next;
    } catch {
      break;
    }
  }
  return value.trim();
}

export function buildLianyiCasLoginUrl(academicBaseUrl: string): string {
  const origin = trustedLianyiAcademicOrigin(academicBaseUrl);
  const returnUrl = buildLianyiStudentHomeUrl(origin);
  return `${origin}/api/cas/login?pattern=teacher-login&returnUrl=${encodeURIComponent(returnUrl)}`;
}

// ── LianYi JSON payload parsers (pure) ───────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function isLianyiAuthExpiredPayload(payload: unknown): boolean {
  const rec = asRecord(payload);
  if (!rec) return false;
  const code = asString(rec.code);
  const msg = asString(rec.message || rec.msg);
  if (code === '53000010' || code === '51000010' || code === '401' || code === '510') return true;
  return /会话已过期|请重新登录|未登录|登录已失效/.test(msg);
}

/**
 * LianYi uses Java Calendar.DAY_OF_WEEK codes:
 *  "2" => Monday (1) ... "7" => Saturday (6), "1" => Sunday (7).
 * Prefer explicit Chinese weekday names when present.
 */
export function parseLianyiWeekday(
  weekCode?: string | number | null,
  weekName?: string | null,
): Weekday | null {
  const name = asString(weekName);
  const nameMatch = name.match(/(?:星期|周)([一二三四五六日天1-7])/);
  if (nameMatch) {
    const map: Record<string, Weekday> = {
      一: 1,
      二: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      日: 7,
      天: 7,
      '1': 1,
      '2': 2,
      '3': 3,
      '4': 4,
      '5': 5,
      '6': 6,
      '7': 7,
    };
    if (map[nameMatch[1]]) return map[nameMatch[1]];
  }
  const code = asString(weekCode);
  const javaMap: Record<string, Weekday> = {
    '2': 1,
    '3': 2,
    '4': 3,
    '5': 4,
    '6': 5,
    '7': 6,
    '1': 7,
  };
  return javaMap[code] ?? null;
}

export function parseLianyiPeriods(
  timeName?: string | null,
  fallbackSort?: number | string | null,
): { startPeriod: number; endPeriod: number } {
  const text = asString(timeName);
  const range = text.match(/(\d{1,2})\s*[-~—–,，、到至]\s*(\d{1,2})/);
  if (range) {
    const a = Math.min(12, Math.max(1, Number(range[1])));
    const b = Math.min(12, Math.max(1, Number(range[2])));
    return { startPeriod: Math.min(a, b), endPeriod: Math.max(a, b) };
  }
  const single = text.match(/(\d{1,2})/);
  if (single) {
    const n = Math.min(12, Math.max(1, Number(single[1])));
    return { startPeriod: n, endPeriod: n };
  }
  const sortNum = asNumber(fallbackSort);
  if (sortNum !== null && sortNum >= 1 && sortNum <= 12) {
    const n = Math.round(sortNum);
    return { startPeriod: n, endPeriod: n };
  }
  return { startPeriod: 1, endPeriod: 2 };
}

function normalizeLianyiTermId(raw: string): string | null {
  const text = raw.normalize('NFKC').trim();
  if (!text) return null;
  const year = text.match(/(\d{4})\s*[-~—–至]\s*(\d{4})/);
  if (!year) return null;
  const rest = text.replace(year[0], ' ');
  if (/[1１一]|上|秋/.test(rest)) return `${year[1]}-${year[2]}-1`;
  if (/[2２二]|下|春/.test(rest)) return `${year[1]}-${year[2]}-2`;
  if (/[3３三]/.test(rest)) return `${year[1]}-${year[2]}-3`;
  return null;
}

/**
 * Parse LianYi `/api/arrange/CourseScheduleAllQuery/studentCourseSchedule`
 * response into deduplicated, merged CourseSession entries.
 */
export function parseLianyiTimetablePayload(payload: unknown): CourseSession[] {
  const rec = asRecord(payload);
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(rec?.data)
      ? (rec.data as unknown[])
      : Array.isArray(asRecord(rec?.data)?.list)
        ? (asRecord(rec?.data)?.list as unknown[])
        : [];

  const extracted: CourseSession[] = [];
  const seen = new Set<string>();
  let seq = 0;

  const pushCourse = (
    item: Record<string, unknown>,
    cellWeek: Record<string, unknown> | null,
    cellTime: Record<string, unknown> | null,
  ) => {
    const baseName = asString(item.courseName || item.kcmc || item.name);
    if (!baseName) return;
    const groupName = asString(item.groupName);
    const name = groupName && !baseName.includes(groupName) ? `${baseName}(${groupName})` : baseName;

    const weekday = parseLianyiWeekday(
      asString(item.dayOfWeek || item.weekCode || cellWeek?.weekCode || cellWeek?.sort),
      asString(item.dayOfWeekName || item.weekName || cellWeek?.weekName),
    );
    if (!weekday) return;

    const { startPeriod, endPeriod } = parseLianyiPeriods(
      asString(item.timeName || cellTime?.timeName || item.sectionName),
      asString(item.sectionName || cellTime?.sort || cellTime?.timeCode),
    );

    const rawWeeksStr = asString(item.weeks || item.weekStr || item.zc || '1-16周');
    const weeks = parseWeeks(rawWeeksStr);
    const finalWeeks = weeks.length > 0 ? weeks : parseWeeks('1-16周');

    const teacher = asString(item.teacherName || item.jsxm || item.teacher);
    const roomName = asString(item.classroomName || item.jsmc || item.room);
    const roomCode = asString(item.classroomCode);
    const room = roomName || roomCode || '待定';

    const dedupeKey = `${name}|${teacher}|${room}|${weekday}|${startPeriod}-${endPeriod}|${finalWeeks.join(',')}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    seq += 1;
    extracted.push({
      id: `ly-${seq}`,
      name: name.slice(0, 80),
      teacher,
      room,
      weekday,
      startPeriod,
      endPeriod,
      weeks: finalWeeks,
      rawWeeks: rawWeeksStr || undefined,
      note: asString(item.teachingClassName) || undefined,
    });
  };

  for (const entry of rawList) {
    const cell = asRecord(entry);
    if (!cell) continue;
    const courseList = Array.isArray(cell.courseList) ? cell.courseList : null;
    if (courseList) {
      const cellWeek = asRecord(cell.week);
      const cellTime = asRecord(cell.time);
      for (const courseEntry of courseList) {
        const courseRec = asRecord(courseEntry);
        if (courseRec) pushCourse(courseRec, cellWeek, cellTime);
      }
    } else if (cell.courseName || cell.kcmc) {
      pushCourse(cell, null, null);
    }
  }

  // Merge contiguous single-period slices of the exact same course on the same day.
  extracted.sort(
    (a, b) =>
      a.weekday - b.weekday ||
      a.name.localeCompare(b.name) ||
      a.startPeriod - b.startPeriod,
  );
  const merged: CourseSession[] = [];
  for (const session of extracted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.weekday === session.weekday &&
      prev.name === session.name &&
      prev.teacher === session.teacher &&
      prev.room === session.room &&
      prev.weeks.join(',') === session.weeks.join(',') &&
      session.startPeriod <= prev.endPeriod + 1
    ) {
      prev.endPeriod = Math.max(prev.endPeriod, session.endPeriod);
    } else {
      merged.push({ ...session });
    }
  }
  return merged;
}

const SCORE_TYPE_LABELS: Record<string, string> = {
  '1': '正考',
  '2': '补考',
  '3': '缓考',
  '4': '重修',
};

/** Parse LianYi `/api/score/scorequerymanage/studentQuery` JSON response. */
export function parseLianyiGradesPayload(payload: unknown, fallbackTerm: string): RawGradeRow[] {
  const rec = asRecord(payload);
  const dataRec = asRecord(rec?.data);
  const rowsRaw = Array.isArray(dataRec?.rows)
    ? (dataRec.rows as unknown[])
    : Array.isArray(rec?.rows)
      ? (rec.rows as unknown[])
      : Array.isArray(rec?.data)
        ? (rec.data as unknown[])
        : Array.isArray(payload)
          ? payload
          : [];

  const rows: RawGradeRow[] = [];
  for (const entry of rowsRaw) {
    const item = asRecord(entry);
    if (!item) continue;
    const courseName = asString(item.courseName || item.kcmc);
    const credit = asNumber(item.courseCredit ?? item.credit ?? item.xf);
    if (!courseName || credit === null || credit <= 0 || credit > 30) continue;

    const rawTerm = asString(item.semesterId || item.semester || item.xnxq);
    const term = normalizeLianyiTermId(rawTerm) ?? (rawTerm || fallbackTerm);

    const scoreRaw = asString(item.scoreValue) || asString(item.studentScoreFinalValue) || asString(item.score);
    const remark = asString(item.scoreRemarkName);
    const unevaluated =
      !scoreRaw || /未评|待评|缓考|未考核|无成绩/.test(scoreRaw) || /未评|缓考|缺考/.test(remark);
    const numericScore = !unevaluated && /^-?\d+(\.\d+)?$/.test(scoreRaw) ? Number(scoreRaw) : null;
    const gradePoint = unevaluated ? null : asNumber(item.gradePoint ?? item.jd);

    const scoreTypeCode = asString(item.scoreType);
    const examType = SCORE_TYPE_LABELS[scoreTypeCode] || asString(item.examTypeName) || undefined;
    const nature = asString(item.courseTypeName || item.studyTypeName) || undefined;

    const baseSummaryId = asString(item.studentScoreSummaryId);
    const uniqueId = baseSummaryId
      ? `${baseSummaryId}-${scoreTypeCode || 'x'}-${rows.length + 1}`
      : `ly-grade-${rows.length + 1}`;

    rows.push({
      id: uniqueId,
      term,
      courseName,
      credit,
      score: unevaluated ? null : numericScore,
      gradeText: unevaluated || numericScore !== null ? null : scoreRaw,
      gradePoint,
      kz: unevaluated ? 1 : 0,
      nature,
      examType,
    });
  }
  return rows;
}

/** Parse LianYi schoolwork credit modules / classification summary JSON into QualityCredentialItem[]. */
export function parseLianyiQualityPayload(payload: unknown): QualityCredentialItem[] {
  const rec = asRecord(payload);
  const data = rec?.data ?? payload;
  const list: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(asRecord(data)?.list)
      ? (asRecord(data)?.list as unknown[])
      : Array.isArray(asRecord(data)?.rows)
        ? (asRecord(data)?.rows as unknown[])
        : Array.isArray(asRecord(data)?.classifyList)
          ? (asRecord(data)?.classifyList as unknown[])
          : asRecord(data)
            ? [data]
            : [];

  const items: QualityCredentialItem[] = [];
  for (const entry of list) {
    const item = asRecord(entry);
    if (!item) continue;
    const moduleName = asString(item.schemeModuleName || item.parentName || item.category);
    const classifyName = asString(
      item.schemeClassifyName ||
        item.classifyName ||
        item.moduleName ||
        item.courseTypeName ||
        item.itemName ||
        item.categoryName ||
        item.name,
    );
    const name = classifyName || moduleName;
    if (!name || /^(合计|总计|小计)/.test(name) || /^(合计|总计|小计)/.test(moduleName)) continue;

    const requiredRaw = asNumber(
      item.schemeCourseApplyCredit ??
        item.needCredit ??
        item.requiredCredit ??
        item.requireCredit ??
        item.planCredit ??
        item.creditRequire ??
        item.required,
    );

    const earned = Math.max(
      0,
      asNumber(
        item.completedCredit ??
          item.alreadyCredit ??
          item.earnedCredit ??
          item.obtainCredit ??
          item.passCredit ??
          item.getCredit ??
          item.earned ??
          0,
      ) ?? 0,
    );
    const required = requiredRaw;
    if (required === null || required <= 0) continue;
    const parentSub = asString(item.schemeClassifyParentName);
    const category =
      moduleName && moduleName !== name
        ? parentSub && parentSub !== name
          ? `${moduleName} · ${parentSub}`
          : moduleName
        : '培养方案学分';
    items.push({
      id: `ly-q-${items.length + 1}`,
      category,
      name,
      required,
      earned: Math.max(0, earned ?? 0),
      unit: '学分',
      note:
        asNumber(item.totalCredit) !== null && asNumber(item.schemeCourseApplyCredit) !== null
          ? `统计课程学分 ${asNumber(item.totalCredit)} · 最低要求 ${required} 学分`
          : undefined,
    });
  }
  return items;
}

/**
 * Fallback when the school's LianYi portal has not configured graduation credit
 * targets ("0 总毕业学分"): summarize real earned vs attempted credits grouped
 * by course nature (公共必修课 / 专业选修课 / etc.) directly from real grades.
 */
export function buildQualityItemsFromGrades(rows: readonly RawGradeRow[]): QualityCredentialItem[] {
  const groups = new Map<string, { earned: number; total: number; passedCount: number; totalCount: number }>();
  for (const row of rows) {
    if (!Number.isFinite(row.credit) || row.credit <= 0) continue;
    const key = (row.nature ?? '').trim() || '其他课程';
    const entry = groups.get(key) ?? { earned: 0, total: 0, passedCount: 0, totalCount: 0 };
    entry.total += row.credit;
    entry.totalCount += 1;
    const passed = (row.kz ?? 0) === 0 && (
      typeof row.score === 'number' ? row.score >= 60
        : row.gradeText ? /^(优(秀)?|良(好)?|中(等)?|及格|合格|通过)$/.test(row.gradeText.trim())
        : (row.gradePoint ?? 0) > 0
    );
    if (passed) {
      entry.earned += row.credit;
      entry.passedCount += 1;
    }
    groups.set(key, entry);
  }
  const items: QualityCredentialItem[] = [];
  for (const [name, stat] of [...groups.entries()].sort((a, b) => b[1].earned - a[1].earned)) {
    const required = Math.round(stat.total * 10) / 10;
    const earned = Math.round(stat.earned * 10) / 10;
    if (required <= 0) continue;
    items.push({
      id: `ly-gq-${items.length + 1}`,
      category: '按课程性质统计',
      name,
      required,
      earned,
      unit: '学分',
      note: `共 ${stat.totalCount} 条成绩 · 通过 ${stat.passedCount} 条`,
    });
  }
  return items;
}

/** Parse LianYi classroom query JSON into ClassroomRoom[]. */
export function parseLianyiClassroomsPayload(payload: unknown, query: ClassroomQuery): ClassroomRoom[] {
  const rec = asRecord(payload);
  const data = rec?.data ?? payload;
  const list: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(asRecord(data)?.list)
      ? (asRecord(data)?.list as unknown[])
      : Array.isArray(asRecord(data)?.rows)
        ? (asRecord(data)?.rows as unknown[])
        : [];

  const rooms: ClassroomRoom[] = [];
  for (const entry of list) {
    const item = asRecord(entry);
    if (!item) continue;
    const room = asString(item.classroomName || item.roomName || item.jsmc || item.classroomCode);
    if (!room) continue;
    const building =
      asString(item.teachBuildingName || item.buildingName || item.jxlmc) ||
      (query.building !== '全部' ? query.building : '教学楼');
    const capacity = asNumber(item.seatNum ?? item.capacity ?? item.zws);
    const occupiedRaw = item.occupied ?? item.isUsed;
    const occupied = typeof occupiedRaw === 'boolean' ? occupiedRaw : false;
    rooms.push({
      id: asString(item.classroomId || item.id) || `ly-room-${rooms.length + 1}`,
      building,
      room,
      capacity: capacity !== null && capacity > 0 ? Math.round(capacity) : null,
      occupied,
    });
  }
  return rooms;
}

/** Extract current semester string (e.g. "2025-2026-2") from `/api/system/semester/now`. */
export function parseLianyiSemesterNow(payload: unknown): { semester: string | null; startDate: string | null } {
  const rec = asRecord(payload);
  const data = asRecord(rec?.data) ?? rec;
  if (!data) return { semester: null, startDate: null };
  const semester = asString(data.semester || data.semesterId || data.xnxq) || null;
  const rawStart = asString(data.startDate || data.beginDate || data.termStart || data.kxrq);
  const dateMatch = rawStart.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  const startDate = dateMatch
    ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`
    : null;
  return { semester, startDate };
}

/** Extract current week number from `/api/arrange/studentServer/queryWeek`. */
export function parseLianyiCurrentWeek(payload: unknown): number | null {
  const rec = asRecord(payload);
  const data = asRecord(rec?.data) ?? rec;
  if (!data) return null;
  const week = asNumber(data.week ?? data.currentWeek ?? data.weekNum ?? data.zc ?? rec?.data);
  if (week !== null && week >= 1 && week <= 30) return Math.round(week);
  return null;
}

// ── WebView bridge message validation ───────────────────────────────────────

export type LianyiBridgeMessageType =
  | 'SSO_DETECTED_USER'
  | 'SSO_SYNC_PROGRESS'
  | 'SSO_SYNC_ERROR'
  | 'SSO_SYNC_COMPLETE';

export interface LianyiBridgeMessage {
  type: LianyiBridgeMessageType;
  origin?: string;
  step?: string;
  message?: string;
  userName?: string;
  displayName?: string;
  user?: { userName: string; name?: string };
  cookie?: string;
  semesterInfo?: unknown;
  weekInfo?: unknown;
  timetable?: unknown;
  grades?: unknown;
  quality?: unknown;
}

const LIANYI_BRIDGE_TYPES = new Set<string>([
  'SSO_DETECTED_USER',
  'SSO_SYNC_PROGRESS',
  'SSO_SYNC_ERROR',
  'SSO_SYNC_COMPLETE',
]);
const LIANYI_BRIDGE_ORIGIN_OPTIONAL_TYPES = new Set<string>(['SSO_SYNC_PROGRESS', 'SSO_SYNC_ERROR']);

function asBridgeRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function sanitizeBridgeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength)}…` : cleaned;
}

function sanitizeBridgeIdentifier(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > 128 ? trimmed.slice(0, 128) : trimmed;
}

/**
 * Validate a ReactNativeWebView bridge message.
 *
 * Source of truth is the native WebView event URL (`nativeEvent.url`), never a
 * self-reported `origin` inside the JSON payload. Only messages emitted from the
 * fixed school academic origin are accepted; when `origin` is present it must match
 * as well. Bridge progress/error messages may omit `origin` for compatibility with
 * previously injected scripts, but a present origin is still strictly checked.
 */
export function parseLianyiBridgeMessage(rawData: unknown, nativeEventUrl: unknown): LianyiBridgeMessage | null {
  if (typeof rawData !== 'string' || typeof nativeEventUrl !== 'string') return null;
  if (getLianyiAcademicOrigin(nativeEventUrl) !== LIANYI_ACADEMIC_ORIGIN) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawData);
  } catch {
    return null;
  }
  const record = asBridgeRecord(decoded);
  if (!record) return null;

  const type = record.type;
  if (typeof type !== 'string' || !LIANYI_BRIDGE_TYPES.has(type)) return null;
  const bridgeType = type as LianyiBridgeMessageType;

  const rawOrigin = record.origin;
  let verifiedOrigin: string | undefined;
  if (rawOrigin !== undefined) {
    if (typeof rawOrigin !== 'string') return null;
    const origin = getLianyiAcademicOrigin(rawOrigin.trim());
    if (origin !== LIANYI_ACADEMIC_ORIGIN) return null;
    verifiedOrigin = origin;
  } else if (!LIANYI_BRIDGE_ORIGIN_OPTIONAL_TYPES.has(bridgeType)) {
    return null;
  }

  if (bridgeType === 'SSO_DETECTED_USER') {
    const userName = sanitizeBridgeIdentifier(record.userName);
    const displayName = sanitizeBridgeText(record.displayName, 80);
    if (!userName && !displayName) return null;
    return {
      type: bridgeType,
      origin: verifiedOrigin,
      userName: userName ?? '',
      displayName: displayName ?? '',
    };
  }

  if (bridgeType === 'SSO_SYNC_PROGRESS') {
    const message = sanitizeBridgeText(record.message, 160);
    if (!message) return null;
    return {
      type: bridgeType,
      origin: verifiedOrigin,
      step: sanitizeBridgeText(record.step, 48),
      message,
    };
  }

  if (bridgeType === 'SSO_SYNC_ERROR') {
    return {
      type: bridgeType,
      origin: verifiedOrigin,
      message: sanitizeBridgeText(record.message, 240) ?? '同步教务数据失败，请点击右上角重试',
    };
  }

  const rawUser = asBridgeRecord(record.user);
  const userName = rawUser ? sanitizeBridgeIdentifier(rawUser.userName) : undefined;
  const displayName = rawUser ? sanitizeBridgeText(rawUser.name, 80) : undefined;
  return {
    type: bridgeType,
    origin: verifiedOrigin,
    user: userName ? { userName, name: displayName } : undefined,
    cookie: typeof record.cookie === 'string' ? record.cookie : undefined,
    semesterInfo: record.semesterInfo ?? null,
    weekInfo: record.weekInfo ?? null,
    timetable: record.timetable ?? null,
    grades: record.grades ?? null,
    quality: record.quality ?? null,
  };
}

// ── WebView injected bridge (runs ONLY on the fixed LianYi academic origin) ─

/**
 * Generates an ES5-compatible injected script for react-native-webview.
 *
 * Security guarantees:
 *  - Always targets the fixed official academic origin; invalid arguments fall back to it.
 *  - Immediately exits if `window.location.origin` does NOT strictly match that origin
 *    (so it NEVER runs on sso.gdcmxy.edu.cn or any third-party host).
 *  - Every posted message carries `origin: window.location.origin` so the native side
 *    can cross-check it against `nativeEvent.url` (including progress/error messages).
 *  - Waits until LianYi SPA finishes CAS ticket validation and populates `sessionStorage.getItem("user")`.
 *  - Executes authenticated same-origin fetches inside the WebView (automatically using HttpOnly
 *    session cookies) and posts the resulting student JSON payloads back via ReactNativeWebView.postMessage.
 */
export function buildLianyiWebViewBridgeScript(academicOrigin: string): string {
  const safeOrigin = trustedLianyiAcademicOrigin(academicOrigin);
  return `(function(){
  try {
    if (!window.ReactNativeWebView || typeof window.ReactNativeWebView.postMessage !== 'function') return;
    if (String(window.location.origin || '').toLowerCase() !== ${JSON.stringify(safeOrigin)}) return;

    function post(obj) {
      try {
        obj.origin = String(window.location.origin || '');
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      } catch (e) {}
    }

    function add32(a,b){return (a+b)|0;}
    function rotl(x,n){return (x<<n)|(x>>>(32-n));}
    function cmn(q,a,b,x,s,t){return add32(rotl(add32(add32(a,q),add32(x,t)),s),b);}
    function ff(a,b,c,d,x,s,t){return cmn((b&c)|(~b&d),a,b,x,s,t);}
    function gg(a,b,c,d,x,s,t){return cmn((b&d)|(c&~d),a,b,x,s,t);}
    function hh(a,b,c,d,x,s,t){return cmn(b^c^d,a,b,x,s,t);}
    function ii(a,b,c,d,x,s,t){return cmn(c^(b|~d),a,b,x,s,t);}
    function md5(str){
      var bytes=[], i, ch;
      for(i=0;i<str.length;i++){ch=str.charCodeAt(i); if(ch<128) bytes.push(ch); else if(ch<2048) bytes.push(192|(ch>>6),128|(ch&63)); else bytes.push(224|(ch>>12),128|((ch>>6)&63),128|(ch&63));}
      var bitLen=bytes.length*8, wc=(((bytes.length+8)>>6)+1)*16, w=[];
      for(i=0;i<wc;i++) w[i]=0;
      for(i=0;i<bytes.length;i++) w[i>>2]|=bytes[i]<<((i%4)*8);
      w[bytes.length>>2]|=128<<((bytes.length%4)*8);
      w[wc-2]=bitLen&0xffffffff; w[wc-1]=Math.floor(bitLen/4294967296);
      var a=1732584193,b=-271733879,c=-1732584194,d=271733878;
      for(i=0;i<w.length;i+=16){
        var oa=a,ob=b,oc=c,od=d;
        a=ff(a,b,c,d,w[i+0],7,-680876936);d=ff(d,a,b,c,w[i+1],12,-389564586);c=ff(c,d,a,b,w[i+2],17,606105819);b=ff(b,c,d,a,w[i+3],22,-1044525330);
        a=ff(a,b,c,d,w[i+4],7,-176418897);d=ff(d,a,b,c,w[i+5],12,1200080426);c=ff(c,d,a,b,w[i+6],17,-1473231341);b=ff(b,c,d,a,w[i+7],22,-45705983);
        a=ff(a,b,c,d,w[i+8],7,1770035416);d=ff(d,a,b,c,w[i+9],12,-1958414417);c=ff(c,d,a,b,w[i+10],17,-42063);b=ff(b,c,d,a,w[i+11],22,-1990404162);
        a=ff(a,b,c,d,w[i+12],7,1804603682);d=ff(d,a,b,c,w[i+13],12,-40341101);c=ff(c,d,a,b,w[i+14],17,-1502002290);b=ff(b,c,d,a,w[i+15],22,1236535329);
        a=gg(a,b,c,d,w[i+1],5,-165796510);d=gg(d,a,b,c,w[i+6],9,-1069501632);c=gg(c,d,a,b,w[i+11],14,643717713);b=gg(b,c,d,a,w[i+0],20,-373897302);
        a=gg(a,b,c,d,w[i+5],5,-701558691);d=gg(d,a,b,c,w[i+10],9,38016083);c=gg(c,d,a,b,w[i+15],14,-660478335);b=gg(b,c,d,a,w[i+4],20,-405537848);
        a=gg(a,b,c,d,w[i+9],5,568446438);d=gg(d,a,b,c,w[i+14],9,-1019803690);c=gg(c,d,a,b,w[i+3],14,-187363961);b=gg(b,c,d,a,w[i+8],20,1163531501);
        a=gg(a,b,c,d,w[i+13],5,-1444681467);d=gg(d,a,b,c,w[i+2],9,-51403784);c=gg(c,d,a,b,w[i+7],14,1735328473);b=gg(b,c,d,a,w[i+12],20,-1926607734);
        a=hh(a,b,c,d,w[i+5],4,-378558);d=hh(d,a,b,c,w[i+8],11,-2022574463);c=hh(c,d,a,b,w[i+11],16,1839030562);b=hh(b,c,d,a,w[i+14],23,-35309556);
        a=hh(a,b,c,d,w[i+1],4,-1530992060);d=hh(d,a,b,c,w[i+4],11,1272893353);c=hh(c,d,a,b,w[i+7],16,-155497632);b=hh(b,c,d,a,w[i+10],23,-1094730640);
        a=hh(a,b,c,d,w[i+13],4,681279174);d=hh(d,a,b,c,w[i+0],11,-358537222);c=hh(c,d,a,b,w[i+3],16,-722521979);b=hh(b,c,d,a,w[i+6],23,76029189);
        a=hh(a,b,c,d,w[i+9],4,-640364487);d=hh(d,a,b,c,w[i+12],11,-421815835);c=hh(c,d,a,b,w[i+15],16,530742520);b=hh(b,c,d,a,w[i+2],23,-995338651);
        a=ii(a,b,c,d,w[i+0],6,-198630844);d=ii(d,a,b,c,w[i+7],10,1126891415);c=ii(c,d,a,b,w[i+14],15,-1416354905);b=ii(b,c,d,a,w[i+5],21,-57434055);
        a=ii(a,b,c,d,w[i+12],6,1700485571);d=ii(d,a,b,c,w[i+3],10,-1894986606);c=ii(c,d,a,b,w[i+10],15,-1051523);b=ii(b,c,d,a,w[i+1],21,-2054922799);
        a=ii(a,b,c,d,w[i+8],6,1873313359);d=ii(d,a,b,c,w[i+15],10,-30611744);c=ii(c,d,a,b,w[i+6],15,-1560198380);b=ii(b,c,d,a,w[i+13],21,1309151649);
        a=ii(a,b,c,d,w[i+4],6,-145523070);d=ii(d,a,b,c,w[i+11],10,-1120210379);c=ii(c,d,a,b,w[i+2],15,718787259);b=ii(b,c,d,a,w[i+9],21,-343485551);
        a=add32(a,oa);b=add32(b,ob);c=add32(c,oc);d=add32(d,od);
      }
      var hex='0123456789abcdef', out='', arr=[a,b,c,d], j, byte;
      for(i=0;i<4;i++){for(j=0;j<4;j++){byte=(arr[i]>>>(j*8))&255; out+=hex[(byte>>>4)&15]+hex[byte&15];}}
      return out;
    }

    function lyFetch(path, method, body, extraHeaders) {
      var ts = Math.floor(Date.now() / 1000);
      var sep = path.indexOf('?') >= 0 ? '&' : '?';
      var url = path + sep + '_t=' + ts;
      var headers = {
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json',
        'csrfToken': md5(String(ts) + ${JSON.stringify(LIANYI_TOKEN_KEY)})
      };
      if (method === 'POST') headers['Content-Type'] = 'application/json;charset=utf-8';
      if (extraHeaders) {
        for (var k in extraHeaders) {
          if (Object.prototype.hasOwnProperty.call(extraHeaders, k)) headers[k] = extraHeaders[k];
        }
      }
      return fetch(url, {
        method: method,
        credentials: 'include',
        headers: headers,
        body: method === 'POST' ? JSON.stringify(body || {}) : undefined
      }).then(function(res){
        return res.text().then(function(txt){
          try { return { ok: res.ok, status: res.status, json: JSON.parse(txt) }; }
          catch (e) { return { ok: res.ok, status: res.status, json: null }; }
        });
      }).catch(function(err){
        return { ok: false, status: 0, json: null, error: String(err && err.message || err) };
      });
    }

    function decodeName(raw) {
      var val = String(raw || '').trim();
      for (var d = 0; d < 3; d++) {
        if (!/%[0-9A-Fa-f]{2}/.test(val)) break;
        try {
          var next = decodeURIComponent(val);
          if (next === val) break;
          val = next;
        } catch (e) { break; }
      }
      return val;
    }

    function parseUserJson(raw) {
      if (!raw) return null;
      var candidates = [raw];
      try { candidates.push(decodeURIComponent(raw)); } catch (e) {}
      for (var i = 0; i < candidates.length; i++) {
        var s = String(candidates[i] || '').trim();
        if (s.charAt(0) === '"' && s.charAt(s.length - 1) === '"') s = s.slice(1, -1);
        try {
          var parsed = JSON.parse(s);
          if (parsed && (parsed.userName || parsed.username || parsed.xh)) {
            return {
              userName: String(parsed.userName || parsed.username || parsed.xh),
              name: decodeName(parsed.name || parsed.realName || parsed.xm || '')
            };
          }
        } catch (e) {}
      }
      return null;
    }

    function readCookie(name) {
      try {
        var parts = document.cookie ? document.cookie.split('; ') : [];
        for (var i = 0; i < parts.length; i++) {
          var eq = parts[i].indexOf('=');
          if (eq <= 0) continue;
          var k = parts[i].slice(0, eq).trim();
          if (k === name) return parts[i].slice(eq + 1);
        }
      } catch (e) {}
      return null;
    }

    function readUser() {
      var u = parseUserJson(readCookie('user'));
      if (u) return u;
      try { u = parseUserJson(window.sessionStorage.getItem('user')); if (u) return u; } catch (e) {}
      try { u = parseUserJson(window.localStorage.getItem('user')); if (u) return u; } catch (e) {}
      return null;
    }

    function runSync(user, force) {
      if (window.__caimaoSyncing && !force) return;
      window.__caimaoSyncing = true;
      post({ type: 'SSO_DETECTED_USER', origin: window.location.origin, userName: String(user.userName), displayName: String(user.name || '') });

      var semesterInfo = null;
      var weekInfo = null;
      var timetable = null;
      var grades = null;
      var quality = null;
      var activeSem = '';

      lyFetch('/api/baseInfo/semester/selectCurrentXnXq', 'GET')
        .then(function(r){
          if (r && r.json && r.json.data) return r;
          return lyFetch('/api/baseInfo/semester/now', 'GET');
        })
        .then(function(r){
          semesterInfo = r && r.json;
          var d = semesterInfo && semesterInfo.data;
          activeSem = (d && (d.semester || d.semesterId || d.xnxq)) || (typeof d === 'string' ? d : '');
          post({ type: 'SSO_SYNC_PROGRESS', origin: window.location.origin, step: 'timetable', message: '正在同步当前学期课表…' });
          return Promise.all([
            lyFetch('/api/arrange/studentServer/queryWeek', 'GET'),
            lyFetch('/api/baseInfo/teacherServer/getCurrentWeek', 'GET'),
            lyFetch('/api/arrange/CourseScheduleAllQuery/studentCourseSchedule', 'POST', {
              semester: activeSem,
              weeks: [],
              studentId: String(user.userName),
              querySource: 'single',
              oddOrDouble: 0
            })
          ]);
        })
        .then(function(res){
          weekInfo = (res[0] && res[0].json && res[0].json.data) ? res[0].json : (res[1] && res[1].json);
          timetable = res[2] && res[2].json;
          var hasCourses = timetable && Array.isArray(timetable.data) && timetable.data.length > 0;
          if (!hasCourses) {
            return lyFetch('/api/arrange/CourseScheduleAllQuery/studentCourseSchedule', 'POST', {
              semester: activeSem,
              weeks: [],
              studentId: String(user.userName),
              querySource: 'single',
              oddOrDouble: 1
            }).then(function(retry){
              if (retry && retry.json && Array.isArray(retry.json.data) && retry.json.data.length > 0) {
                timetable = retry.json;
              }
            });
          }
        })
        .then(function(){
          post({ type: 'SSO_SYNC_PROGRESS', origin: window.location.origin, step: 'grades', message: '正在同步课程成绩与学分…' });
          return Promise.all([
            lyFetch('/api/score/scorequerymanage/studentQuery', 'POST', {
              pageNo: 1,
              pageSize: 200,
              total: 0,
              param: { scoreInvalid: '0' }
            }, { permission: 'myScore:query' }),
            lyFetch('/api/scheme/schemeCourseExamine/queryStudentSchoolworkSituation', 'GET', undefined, {
              permission: 'creditSituation:query'
            }),
            lyFetch('/api/score/universityScore/queryschemeClassifyCreditInfo', 'POST', {}, {
              permission: 'creditSituation:query'
            }),
            lyFetch('/api/fiveEducation/fiveEducationStudent/queryStatic', 'POST', {})
          ]);
        })
        .then(function(res){
          grades = res[0] && res[0].json;
          var schoolwork = res[1] && res[1].json;
          var classify = res[2] && res[2].json;
          var fiveEdu = res[3] && res[3].json;
          quality = (schoolwork && Array.isArray(schoolwork.data) && schoolwork.data.length > 0)
            ? schoolwork
            : (classify && classify.data ? classify : (fiveEdu && fiveEdu.data ? fiveEdu : schoolwork));
          post({
            type: 'SSO_SYNC_COMPLETE',
            origin: window.location.origin,
            user: {
              userName: String(user.userName),
              name: String(user.name || '')
            },
            cookie: String(document.cookie || ''),
            semesterInfo: semesterInfo,
            weekInfo: weekInfo,
            timetable: timetable,
            grades: grades,
            quality: quality
          });
        })
        .catch(function(err){
          window.__caimaoSyncing = false;
          post({ type: 'SSO_SYNC_ERROR', origin: window.location.origin, message: String(err && err.message || err || '同步失败') });
        });
    }

    window.__caimaoTriggerSync = function() {
      var u = readUser();
      if (u) {
        runSync(u, true);
      } else {
        post({ type: 'SSO_SYNC_ERROR', origin: window.location.origin, message: '未检测到登录会话，请先完成登录再同步' });
      }
    };

    if (window.__caimaoBridgeStarted) {
      var existing = readUser();
      if (existing && !window.__caimaoSyncing) runSync(existing, false);
      return;
    }
    window.__caimaoBridgeStarted = true;

    var attempts = 0;
    var timer = setInterval(function(){
      attempts += 1;
      var u = readUser();
      if (u) {
        clearInterval(timer);
        runSync(u, false);
      } else if (attempts >= 120) {
        clearInterval(timer);
      }
    }, 400);

    var immediate = readUser();
    if (immediate) {
      clearInterval(timer);
      runSync(immediate, false);
    }
  } catch (e) {}
})();true;`;
}
