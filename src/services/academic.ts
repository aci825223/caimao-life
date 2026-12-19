import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import {
  applyIdentityChange,
  assertDomainEpoch,
  getDomainEpoch,
  readCache,
  writeCache,
} from '@/storage/cache';
import {
  bindingFingerprint,
  loadCredentials,
  normalizeCredentialOrigin,
  saveCredentials,
} from '@/storage/credentials';
import { getPreferences, normalizeAcademicBaseUrl, updatePreferences } from '@/storage/preferences';
import { diffInDays, parseDateKey, startOfWeekMonday, toDateKey } from '@/utils/date';
import {
  buildLianyiCsrf,
  buildQualityItemsFromGrades,
  decodeDisplayName,
  isLianyiAuthExpiredPayload,
  isLianyiBaseUrl,
  LIANYI_DEFAULT_BASE_URL,
  parseLianyiClassroomsPayload,
  parseLianyiCurrentWeek,
  parseLianyiGradesPayload,
  parseLianyiQualityPayload,
  parseLianyiSemesterNow,
  parseLianyiTimetablePayload,
} from '@/utils/lianyiProtocol';
import { parseWeeks, weekdayFromDate, type CourseSession, type Weekday } from '@/utils/timetableLayout';
import { buildWakeUpCsvFilename, serializeWakeUpCsv } from '@/utils/wakeupCsv';
import {
  buildDemoGrades,
  buildDemoQuality,
  buildDemoTimetable,
  queryDemoClassrooms,
} from './demoData';
import {
  decodeHtmlEntities,
  loggedFetch,
  loggedFetchSameOrigin,
  sleep,
  stripHtml,
  type LoggedResponse,
} from './http';
import { getAcademicOwner } from './identity';
import type {
  AcademicProbeResult,
  ClassroomQuery,
  ClassroomResult,
  ClassroomRoom,
  GradesSnapshot,
  QualityCredentialItem,
  QualitySnapshot,
  TimetableSnapshot,
} from './types';
import type { RawGradeRow } from '@/utils/gradesSummary';

export type AcademicErrorCode = 'session' | 'network' | 'config' | 'parse';

export class AcademicError extends Error {
  code: AcademicErrorCode;
  constructor(message: string, code: AcademicErrorCode = 'network') {
    super(message);
    this.name = 'AcademicError';
    this.code = code;
  }
}

export const ACADEMIC_DEFAULT_BASE_URL = LIANYI_DEFAULT_BASE_URL;

/**
 * Best-effort relative paths for the ASP.NET 教务 (jwxtjs) deployment.
 * Kept in one place so a school-side upgrade only needs one edit.
 */
const LIVE_PATHS = {
  login: 'login.aspx',
  timetable: ['xsxskb.aspx', 'xskb.aspx', 'kbcx.aspx'],
  grades: ['xsxmcj.aspx', 'xscj.aspx'],
  classrooms: ['jscx.aspx', 'kbcx.aspx'],
  quality: ['xssq.aspx', 'xsfz.aspx'],
} as const;

const isDemo = (): boolean => getPreferences().demoMode;
const baseUrl = (): string => normalizeAcademicBaseUrl(getPreferences().academicBaseUrl || ACADEMIC_DEFAULT_BASE_URL);

// ── Session-expiry detection (pure) ─────────────────────────────────────────

const SESSION_EXPIRED_MARKERS = [
  '请重新登录',
  '重新登录',
  '用户登录',
  '统一身份认证',
  '身份认证',
  'sessiontimeout',
  'session timeout',
  'login.aspx',
  'window.top.location',
  'top.location.href',
  'cas/login',
  'passport/login',
];

/** Detect login / session-timeout pages returned in place of data pages. */
export function isSessionExpiredHtml(html: string): boolean {
  if (!html) return false;
  const lower = html.toLowerCase();
  return SESSION_EXPIRED_MARKERS.some((marker) => lower.includes(marker));
}

// ── Cookie jar (per base URL) ────────────────────────────────────────────────

const cookieJars = new Map<string, Map<string, string>>();

function jarFor(url: string): Map<string, string> {
  let jar = cookieJars.get(url);
  if (!jar) {
    jar = new Map();
    cookieJars.set(url, jar);
  }
  return jar;
}

export function clearAcademicCookies(url?: string): void {
  if (url) cookieJars.delete(url);
  else cookieJars.clear();
}

function absorbCookies(url: string, response: LoggedResponse): void {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  let list: string[] = [];
  try {
    if (typeof headers.getSetCookie === 'function') list = headers.getSetCookie();
  } catch {
    list = [];
  }
  if (list.length === 0) {
    const single = response.headers.get('set-cookie');
    if (single) list = single.split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  }
  if (list.length === 0) return;
  const jar = jarFor(url);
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

function cookieHeader(url: string): string {
  const jar = cookieJars.get(url);
  if (!jar || jar.size === 0) return '';
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

// ── HTML parsing helpers ─────────────────────────────────────────────────────

export function extractTableRows(html: string): string[][] {
  const rows: string[][] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const cells: string[] = [];
    const cellRe = /<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) cells.push(cellMatch[1]);
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function cellLines(cellHtml: string): string[] {
  return stripHtml(cellHtml)
    .split('\n')
    .map((line) => line.replace(/^[\s◆◇★☆●•·]+/, '').trim())
    .filter(Boolean);
}

const WEEK_PATTERN = /\d+\s*(?:[-~—–至]\s*\d+)?\s*周|周\s*\(?[单双]\)?|全周|全学期/;
const ROOM_PATTERN = /(楼|室|机房|馆|场|校区|中心|实训)/;
const PERIOD_PATTERN = /第?\s*(\d{1,2})\s*(?:[-~—–,，、]\s*(\d{1,2}))?\s*节/;

function weekdayFromText(text: string): Weekday | null {
  const match = text.match(/(?:星期|周)([一二三四五六日天1-7])/);
  if (!match) return null;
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
  return map[match[1]] ?? null;
}

/**
 * Best-effort parser for 教务 timetable tables (ASP.NET grid with one row per
 * period and one column per weekday). Returns [] when nothing recognisable is
 * present so live mode never invents ungrounded data.
 */
export function parseTimetableHtml(html: string): CourseSession[] {
  const rows = extractTableRows(html);
  const sessions: CourseSession[] = [];
  let seq = 0;

  rows.forEach((cells, rowIndex) => {
    cells.forEach((cellHtml, colIndex) => {
      const lines = cellLines(cellHtml);
      const joined = lines.join(' ');
      if (!WEEK_PATTERN.test(joined)) return;

      const weekFragments = joined.match(
        /(?:第)?\d{1,2}(?:\s*[-~—–至]\s*\d{1,2})?\s*周(?:\s*\(?[单双]\)?)?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-~—–至]\s*\d{1,2})?\s*周?(?:\s*\(?[单双]\)?)?)*/g,
      );
      const weeks = parseWeeks(weekFragments ? weekFragments.join(',') : joined);
      if (weeks.length === 0) return;

      const meta = (line: string) =>
        WEEK_PATTERN.test(line) || PERIOD_PATTERN.test(line) || /学分|考核|学时|人数|教学班/.test(line);
      const name = lines.find((line) => !meta(line) && !ROOM_PATTERN.test(line) && !/(老师|教师)$/.test(line));
      if (!name) return;

      const teacherLine =
        lines.find((line) => /^(老师|教师|任课教师)[:：]?/.test(line)) ??
        lines.find(
          (line) =>
            line !== name &&
            !meta(line) &&
            !ROOM_PATTERN.test(line) &&
            line.length >= 2 &&
            line.length <= 6 &&
            !/\d/.test(line),
        );
      const roomLine =
        lines.find((line) => line !== name && ROOM_PATTERN.test(line) && !WEEK_PATTERN.test(line)) ??
        lines.find((line) => line !== name && /^[A-Za-z]?\d{2,4}(室|机房)?$/.test(line));

      const periodMatch = joined.match(PERIOD_PATTERN);
      const startPeriod = periodMatch ? Number(periodMatch[1]) : Math.min(10, Math.max(1, rowIndex || 1));
      const endPeriod = periodMatch && periodMatch[2] ? Number(periodMatch[2]) : startPeriod;

      const weekday = weekdayFromText(joined) ?? (Math.min(7, Math.max(1, colIndex)) as Weekday);

      seq += 1;
      sessions.push({
        id: `live-${seq}`,
        name: name.replace(/\s+/g, ' ').slice(0, 60),
        teacher: teacherLine ? teacherLine.replace(/^(老师|教师|任课教师)[:：]?/, '').trim() : '',
        room: roomLine ? roomLine.replace(/^(教室|地点)[:：]?/, '').trim() : '',
        weekday,
        startPeriod: Math.min(startPeriod, endPeriod),
        endPeriod: Math.max(startPeriod, endPeriod),
        weeks,
        rawWeeks: weekFragments ? weekFragments.join(',') : undefined,
      });
    });
  });

  return sessions;
}

// ── Term normalisation (separate 学年 / 学期 columns) ──────────────────────────

function normalizeSemesterDigit(raw: string | null | undefined): string | null {
  const text = (raw ?? '').normalize('NFKC').trim();
  if (!text) return null;
  if (/[1１一]|上学期|秋季/.test(text)) return '1';
  if (/[2２二]|下学期|春季/.test(text)) return '2';
  if (/[3３三]/.test(text)) return '3';
  if (/上|秋/.test(text)) return '1';
  if (/下|春/.test(text)) return '2';
  return null;
}

/** Normalise a combined term label ("2025-2026-1" / "2025-2026学年第一学期") → "2025-2026-1". */
export function normalizeTermId(raw: string | null | undefined): string | null {
  const text = (raw ?? '').normalize('NFKC').trim();
  if (!text) return null;
  const year = text.match(/(\d{4})\s*[-~—–至]\s*(\d{4})/);
  if (!year) return null;
  const rest = text.replace(year[0], ' ');
  const sem = normalizeSemesterDigit(rest);
  if (!sem) return null;
  return `${year[1]}-${year[2]}-${sem}`;
}

/** Combine separate 学年 + 学期 columns into a single full term ID. */
export function normalizeTermFromColumns(
  academicYearRaw: string | null | undefined,
  semesterRaw: string | null | undefined,
): string | null {
  const yearText = (academicYearRaw ?? '').normalize('NFKC').trim();
  if (!yearText) return null;
  const range = yearText.match(/(\d{4})\s*[-~—–至]\s*(\d{4})/);
  let y1: string;
  let y2: string;
  if (range) {
    y1 = range[1];
    y2 = range[2];
  } else {
    const single = yearText.match(/(\d{4})/);
    if (!single) return null;
    y1 = single[1];
    y2 = String(Number(y1) + 1);
  }
  const sem = normalizeSemesterDigit(semesterRaw);
  if (!sem) return null;
  return `${y1}-${y2}-${sem}`;
}

type GradeColumnKey = 'name' | 'credit' | 'score' | 'point' | 'term' | 'academicYear' | 'semester' | 'nature' | 'exam' | 'hours';

/** Best-effort parser for grade tables (header-driven, tolerant of column order). */
export function parseGradesHtml(html: string, fallbackTerm: string): RawGradeRow[] {
  const rows = extractTableRows(html);
  const result: RawGradeRow[] = [];
  let columns: Partial<Record<GradeColumnKey, number>> | null = null;

  for (const cells of rows) {
    const texts = cells.map((cell) => stripHtml(cell).replace(/\s+/g, ' ').trim());
    if (!columns) {
      const header = texts.join('|');
      if (/课程/.test(header) && /(成绩|学分)/.test(header)) {
        columns = {};
        texts.forEach((text, index) => {
          if (/课程名称|课程名|科目/.test(text)) columns!.name = index;
          else if (/绩点/.test(text)) columns!.point = index;
          else if (/成绩|分数/.test(text)) columns!.score = index;
          else if (/学分/.test(text)) columns!.credit = index;
          else if (/学年/.test(text) && /学期/.test(text)) columns!.term = index;
          else if (/学年/.test(text)) columns!.academicYear = index;
          else if (/学期/.test(text)) columns!.semester = index;
          else if (/性质|属性|类别/.test(text)) columns!.nature = index;
          else if (/考核|考试/.test(text)) columns!.exam = index;
          else if (/学时/.test(text)) columns!.hours = index;
        });
      }
      continue;
    }

    const name = columns.name !== undefined ? texts[columns.name] : texts[0];
    const creditText = columns.credit !== undefined ? texts[columns.credit] : texts[1];
    const scoreText = columns.score !== undefined ? texts[columns.score] : texts[2];
    const credit = Number((creditText ?? '').replace(/[^\d.]/g, ''));
    if (!name || !/[\u4e00-\u9fa5A-Za-z]/.test(name) || !Number.isFinite(credit) || credit <= 0 || credit > 30) continue;

    const legacyTermRaw = columns.term !== undefined ? texts[columns.term] : '';
    let termText = fallbackTerm;
    if (columns.academicYear !== undefined || columns.semester !== undefined) {
      const combined = normalizeTermFromColumns(
        columns.academicYear !== undefined ? texts[columns.academicYear] : '',
        columns.semester !== undefined ? texts[columns.semester] : '',
      );
      if (combined) termText = combined;
      else if (legacyTermRaw) termText = normalizeTermId(legacyTermRaw) ?? legacyTermRaw;
    } else if (legacyTermRaw) {
      termText = normalizeTermId(legacyTermRaw) ?? legacyTermRaw;
    }

    const unevaluated = /未评|待评|缓考|未考核|无成绩/.test(scoreText ?? '');
    const numericScore = /^-?\d+(\.\d+)?$/.test((scoreText ?? '').trim()) ? Number(scoreText) : null;
    const pointText = columns.point !== undefined ? texts[columns.point] : '';
    const point = /^-?\d+(\.\d+)?$/.test(pointText ?? '') ? Number(pointText) : null;
    const hoursText = columns.hours !== undefined ? texts[columns.hours] : '';

    result.push({
      id: `live-grade-${result.length + 1}`,
      term: termText,
      courseName: name,
      credit,
      score: unevaluated ? null : numericScore,
      gradeText: unevaluated || numericScore !== null ? null : scoreText || null,
      gradePoint: unevaluated ? null : point,
      kz: unevaluated ? 1 : 0,
      nature: columns.nature !== undefined ? texts[columns.nature] : undefined,
      examType: columns.exam !== undefined ? texts[columns.exam] : undefined,
      hours: hoursText && Number.isFinite(Number(hoursText)) ? Number(hoursText) : undefined,
    });
  }

  return result;
}

export function parseQualityHtml(html: string): QualityCredentialItem[] {
  const rows = extractTableRows(html);
  const items: QualityCredentialItem[] = [];
  for (const cells of rows) {
    const texts = cells.map((cell) => stripHtml(cell).replace(/\s+/g, ' ').trim());
    if (texts.length < 3) continue;
    const numbers = texts.map((t) => Number(t.replace(/[^\d.]/g, ''))).filter((n) => Number.isFinite(n));
    const name = texts.find((t) => /[\u4e00-\u9fa5]{2,}/.test(t) && !/^\d/.test(t));
    if (!name || numbers.length < 2) continue;
    const required = numbers[numbers.length - 2];
    const earned = numbers[numbers.length - 1];
    if (required <= 0 || required > 500) continue;
    items.push({
      id: `live-q-${items.length + 1}`,
      category: '综合素质',
      name,
      required,
      earned: Math.min(earned, required * 2),
      unit: '分',
    });
  }
  return items;
}

function parseClassroomCapacityCell(cell: string, dedicatedColumn: boolean): number | null {
  const text = (cell ?? '').trim();
  if (!text) return null;
  // Explicit capacity label / unit (容量:80 / 可容纳 80 人 / 80 座).
  const explicit = text.match(
    /(?:容量|容纳(?:人数)?|座位数?|可容纳)\s*[:：]?\s*(\d{1,4})(?:\s*(?:人|座|位))?/,
  );
  if (explicit) {
    const n = Number(explicit[1]);
    return n > 0 && n <= 2000 ? n : null;
  }
  const withUnit = text.match(/(\d{1,4})\s*(?:人|座|位)(?!\d)/);
  if (withUnit) {
    const n = Number(withUnit[1]);
    return n > 0 && n <= 2000 ? n : null;
  }
  // A dedicated 容量 column may contain a bare integer ("80"), but never a
  // room-like token such as "A101".
  if (dedicatedColumn) {
    const bare = text.match(/^(\d{1,4})$/);
    if (bare) {
      const n = Number(bare[1]);
      return n > 0 && n <= 2000 ? n : null;
    }
  }
  return null;
}

export function parseClassroomsHtml(html: string, query: ClassroomQuery): ClassroomRoom[] {
  const rows = extractTableRows(html);
  const rooms: ClassroomRoom[] = [];
  let capacityColumn: number | null = null;
  for (const cells of rows) {
    const texts = cells.map((cell) => stripHtml(cell).replace(/\s+/g, ' ').trim());
    if (texts.length < 2) continue;
    const joined = texts.join(' ');
    const looksHeader = /教室名称|房间|楼栋/.test(joined) && /容量|状态|课程/.test(joined);
    if (looksHeader) {
      const capIndex = texts.findIndex((t) => /容量|座位数|容纳/.test(t));
      capacityColumn = capIndex >= 0 ? capIndex : null;
      continue;
    }
    const roomName = texts.find((t) => t !== '教室' && /\d{3,4}|机房|教室|实验室/.test(t) && t.length <= 24);
    if (!roomName || /教室名称|房间/.test(roomName)) continue;
    const buildingSource =
      texts.find((t) => /教学楼|实训楼|实验楼|综合楼|培训楼|图书馆|体育馆|艺术楼|栋/.test(t)) ?? '';
    const buildingMatch = buildingSource.match(
      /([\u4e00-\u9fa5]{0,6}(?:教学楼|实训楼|实验楼|综合楼|培训楼|图书馆|体育馆|艺术楼)(?:[A-Za-z](?!\d))?|[A-Za-z0-9]{1,3}栋)/,
    );
    const building = buildingMatch
      ? buildingMatch[1]
      : query.building !== '全部'
        ? query.building
        : '未标注楼栋';
    // Negative phrases MUST win over positive substrings (不可用 ≠ 可用), while
    // explicit negations like 未占用 / 未排 / 无课 stay free.
    let occupied: boolean | null = null;
    const withoutExplicitFree = joined.replace(/未占用|未排课|未排|无课|空闲/g, ' ');
    if (/不可用|已占用|占用|有课|上课|已占|已排|排课|不可借/.test(withoutExplicitFree)) {
      occupied = true;
    } else if (/空闲|未排|无课|可用|未占用/.test(joined)) {
      occupied = false;
    }
    let capacity: number | null = null;
    if (capacityColumn !== null && capacityColumn < texts.length) {
      capacity = parseClassroomCapacityCell(texts[capacityColumn] ?? '', true);
    }
    if (capacity === null) {
      for (const text of texts) {
        if (text === roomName) continue;
        const parsed = parseClassroomCapacityCell(text, false);
        if (parsed !== null) {
          capacity = parsed;
          break;
        }
      }
    }
    const courseName =
      occupied === true
        ? texts.find(
            (t) =>
              t !== roomName &&
              t !== building &&
              /[\u4e00-\u9fa5]{3,}/.test(t) &&
              !/空闲|占用|可用|不可用|教室|教学楼|实训楼|实验楼|综合楼|容纳/.test(t),
          )
        : undefined;
    rooms.push({
      id: `live-room-${rooms.length + 1}`,
      building,
      room: roomName,
      capacity,
      occupied,
      courseName,
    });
  }
  return rooms;
}

/** Query parameters passed to the live classroom page (week / weekday / periods / building). */
export function buildClassroomQueryParams(query: ClassroomQuery): string {
  return new URLSearchParams({
    week: String(query.week),
    weekday: String(query.weekday),
    startPeriod: String(query.startPeriod),
    endPeriod: String(query.endPeriod),
    building: query.building,
  }).toString();
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function clampWeek(week: number, total: number): number {
  return Math.min(total, Math.max(1, week));
}

/** Guess the Monday of week 1 from today's date (autumn: Sep, spring: late Feb). */
export function guessTermStart(now: Date = new Date()): Date {
  const year = now.getFullYear();
  const month = now.getMonth();
  if (month >= 8) return startOfWeekMonday(new Date(year, 8, 1));
  if (month === 0) return startOfWeekMonday(new Date(year - 1, 8, 1));
  return startOfWeekMonday(new Date(year, 1, 22));
}

export function computeCurrentWeek(termStartKey: string, totalWeeks: number, now: Date = new Date()): number {
  const start = parseDateKey(termStartKey);
  const diff = diffInDays(start, now);
  return clampWeek(Math.floor(diff / 7) + 1, totalWeeks);
}

/** Compute the current teaching week from a cached snapshot's termStart + now (never frozen at sync time). */
export function resolveTimetableCurrentWeek(
  snapshot: Pick<TimetableSnapshot, 'termStart' | 'totalWeeks'>,
  now: Date = new Date(),
): number {
  return computeCurrentWeek(snapshot.termStart, snapshot.totalWeeks, now);
}

// ── Live session helpers ─────────────────────────────────────────────────────

async function fetchAcademicPage(url: string, path: string, epoch: number): Promise<string> {
  const target = `${url}${path}`;
  const expectedOrigin = normalizeCredentialOrigin(url);
  const response = await loggedFetchSameOrigin(
    target,
    {
      method: 'GET',
      service: 'academic',
      headers: { Accept: 'text/html,application/xhtml+xml', Cookie: cookieHeader(url) },
      timeoutMs: 9000,
      note: path,
      redirect: 'manual',
    },
    expectedOrigin,
    {
      onResponse: (res) => {
        if (epoch === getDomainEpoch('academic')) absorbCookies(url, res);
      },
    },
  );
  assertDomainEpoch('academic', epoch);
  if (response.status === 401 || response.status === 403) {
    throw new AcademicError('教务会话已失效，请重新登录', 'session');
  }
  if (!response.ok) throw new AcademicError(`教务系统返回 ${response.status}`, 'network');
  return response.text();
}

async function loginAcademic(url: string, username: string, password: string, epoch: number): Promise<void> {
  const expectedOrigin = normalizeCredentialOrigin(url);
  // Prime session cookies from the entry page (redirect: manual, same-origin only).
  try {
    const entry = await loggedFetchSameOrigin(
      url,
      {
        method: 'GET',
        service: 'academic',
        headers: { Accept: 'text/html' },
        timeoutMs: 9000,
        note: 'entry',
        redirect: 'manual',
      },
      expectedOrigin,
      {
        onResponse: (res) => {
          if (epoch === getDomainEpoch('academic')) absorbCookies(url, res);
        },
      },
    );
    assertDomainEpoch('academic', epoch);
    if (entry.status === 401 || entry.status === 403) {
      throw new AcademicError('教务会话已失效，请重新登录', 'session');
    }
  } catch (error) {
    if (error instanceof AcademicError) throw error;
    if (error instanceof Error && error.name === 'StaleSessionError') throw error;
    if (error instanceof Error && error.name === 'CrossOriginRedirectError') {
      throw new AcademicError('教务入口发生跨站重定向，已中止访问并拒绝发送凭据', 'session');
    }
    throw new AcademicError('无法连接教务系统，请检查是否在校园网内或入口地址是否正确', 'network');
  }

  const body = new URLSearchParams({
    username,
    password,
    user: username,
    pass: password,
    txtUserName: username,
    txtPassword: password,
  }).toString();

  let response: LoggedResponse;
  try {
    response = await loggedFetchSameOrigin(
      `${url}${LIVE_PATHS.login}`,
      {
        method: 'POST',
        service: 'academic',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'text/html',
          Cookie: cookieHeader(url),
        },
        body,
        timeoutMs: 9000,
        note: 'login',
        redirect: 'manual',
      },
      expectedOrigin,
      {
        onResponse: (res) => {
          if (epoch === getDomainEpoch('academic')) absorbCookies(url, res);
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'StaleSessionError') throw error;
    if (error instanceof Error && error.name === 'CrossOriginRedirectError') {
      throw new AcademicError('教务登录被跨站重定向，已中止并拒绝发送凭据', 'session');
    }
    throw new AcademicError('教务登录请求超时，请稍后重试', 'network');
  }
  assertDomainEpoch('academic', epoch);
  const text = await response.text();
  if (!response.ok || isSessionExpiredHtml(text)) {
    throw new AcademicError('教务登录失败，请检查学号与密码', 'session');
  }
}

async function requireAcademicCredentials(): Promise<{ username: string; password: string }> {
  const creds = await loadCredentials('academic');
  if (!creds?.username || !creds?.password) {
    throw new AcademicError('请先在「设置 → 教务系统」中填写学号与密码', 'config');
  }
  const storedOrigin = (creds.origin ?? '').trim().toLowerCase();
  const currentOrigin = normalizeCredentialOrigin(baseUrl());
  if (!storedOrigin || storedOrigin !== currentOrigin) {
    throw new AcademicError('教务入口地址与已保存凭据不匹配，请重新输入密码保存后再试', 'config');
  }
  return { username: creds.username, password: creds.password };
}

async function fetchFirstLivePage(
  paths: readonly string[],
  url: string,
  username: string,
  password: string,
  epoch: number,
  queryString?: string,
): Promise<string> {
  await loginAcademic(url, username, password, epoch);
  for (const path of paths) {
    try {
      const targetPath = queryString ? `${path}${path.includes('?') ? '&' : '?'}${queryString}` : path;
      const html = await fetchAcademicPage(url, targetPath, epoch);
      if (isSessionExpiredHtml(html)) continue;
      return html;
    } catch (error) {
      if (error instanceof Error && error.name === 'StaleSessionError') throw error;
      if (error instanceof AcademicError && error.code === 'session') continue;
      throw error;
    }
  }
  throw new AcademicError('教务会话已失效或页面无法访问，请重新登录后再试', 'session');
}

async function fetchLianyiJson(
  url: string,
  path: string,
  method: 'GET' | 'POST',
  epoch: number,
  options: {
    cookie: string;
    body?: Record<string, unknown>;
    extraHeaders?: Record<string, string>;
  },
): Promise<unknown> {
  const expectedOrigin = normalizeCredentialOrigin(url);
  if (!expectedOrigin) throw new AcademicError('教务入口地址格式不正确', 'config');
  const { timestamp, csrfToken } = buildLianyiCsrf();
  const sep = path.includes('?') ? '&' : '?';
  const target = `${expectedOrigin}${path}${sep}_t=${timestamp}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    csrfToken,
    Cookie: options.cookie,
    ...(options.extraHeaders ?? {}),
  };
  if (method === 'POST') headers['Content-Type'] = 'application/json;charset=utf-8';

  let response: LoggedResponse;
  try {
    response = await loggedFetchSameOrigin(
      target,
      {
        method,
        service: 'academic',
        headers,
        body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
        timeoutMs: 9000,
        note: `lianyi:${path}`,
        redirect: 'manual',
      },
      expectedOrigin,
      {
        onResponse: (res) => {
          if (epoch === getDomainEpoch('academic')) absorbCookies(url, res);
        },
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'StaleSessionError') throw error;
    if (error instanceof Error && error.name === 'CrossOriginRedirectError') {
      throw new AcademicError('统一身份认证会话已失效，请重新登录', 'session');
    }
    throw new AcademicError('无法连接教务系统，请检查网络连接后重试', 'network');
  }
  assertDomainEpoch('academic', epoch);
  if (response.status === 401 || response.status === 403 || response.status === 510) {
    throw new AcademicError('统一身份认证会话已失效，请通过「统一身份认证」重新同步', 'session');
  }
  if (!response.ok) {
    throw new AcademicError(`教务系统返回 HTTP ${response.status}`, 'network');
  }
  const rawText = await response.text();
  if (isSessionExpiredHtml(rawText)) {
    throw new AcademicError('统一身份认证会话已失效，请通过「统一身份认证」重新同步', 'session');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new AcademicError('教务接口返回格式异常，请尝试通过「统一身份认证」同步', 'parse');
  }
  if (isLianyiAuthExpiredPayload(parsed)) {
    throw new AcademicError('统一身份认证会话已失效，请通过「统一身份认证」重新同步', 'session');
  }
  return parsed;
}

async function requireLianyiSession(url: string): Promise<{ username: string; cookie: string }> {
  const creds = await loadCredentials('academic');
  const currentOrigin = normalizeCredentialOrigin(url);
  if (!creds?.username) {
    throw new AcademicError('请先通过「设置 → 教务系统 → 统一身份认证登录」完成验证', 'config');
  }
  const storedOrigin = (creds.origin ?? '').trim().toLowerCase();
  if (!storedOrigin || storedOrigin !== currentOrigin) {
    throw new AcademicError('教务入口地址已变更，请重新进行统一身份认证登录', 'config');
  }
  const cookie = (creds.sessionCookie || cookieHeader(url)).trim();
  if (!cookie) {
    throw new AcademicError(
      '当前教务会话采用安全 HttpOnly 凭据，请点「统一身份认证」一键刷新同步',
      'session',
    );
  }
  return { username: creds.username, cookie };
}

function buildFallbackTermCode(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth();
  const startYear = month < 8 ? year - 1 : year;
  const endYear = startYear + 1;
  const sem = month >= 8 || month === 0 ? 1 : 2;
  return `${startYear}-${endYear}-${sem}`;
}

function resolveTermStartFromLianyi(
  semesterInfo: unknown,
  weekInfo: unknown,
  now: Date = new Date(),
): { termLabel: string; termStartKey: string; currentWeek: number } {
  const { semester, startDate } = parseLianyiSemesterNow(semesterInfo);
  const apiWeek = parseLianyiCurrentWeek(weekInfo);
  let startKey: string;
  if (startDate) {
    startKey = toDateKey(startOfWeekMonday(parseDateKey(startDate)));
  } else if (apiWeek !== null) {
    const mondayThisWeek = startOfWeekMonday(now);
    const derived = new Date(mondayThisWeek);
    derived.setDate(mondayThisWeek.getDate() - (apiWeek - 1) * 7);
    startKey = toDateKey(derived);
  } else {
    startKey = toDateKey(guessTermStart(now));
  }
  const termLabel = semester ? `${semester} 学期` : `${buildFallbackTermCode(now)} 学期`;
  const currentWeek = apiWeek ?? computeCurrentWeek(startKey, 20, now);
  return { termLabel, termStartKey: startKey, currentWeek };
}

export interface AcademicSsoSyncPayload {
  origin: string;
  user: {
    userName: string;
    name?: string;
  };
  cookie?: string;
  semesterInfo?: unknown;
  weekInfo?: unknown;
  timetable?: unknown;
  grades?: unknown;
  quality?: unknown;
}

export interface AcademicSsoSyncResult {
  username: string;
  displayName: string;
  timetableCount: number;
  gradesCount: number;
  qualityCount: number;
  switchedToLive: boolean;
}

/**
 * Commit an authenticated CAS SSO session + student snapshots captured from the
 * in-app LianYi WebView bridge (works for both HttpOnly and JS-readable cookies).
 */
export async function completeAcademicSsoSync(
  payload: AcademicSsoSyncPayload,
  options: { switchToLive?: boolean; now?: Date } = {},
): Promise<AcademicSsoSyncResult> {
  const origin = normalizeCredentialOrigin(payload.origin);
  const username = (payload.user?.userName ?? '').trim();
  const displayName = decodeDisplayName(payload.user?.name);
  if (!origin || !username) {
    throw new AcademicError('统一身份认证未返回有效学号信息，请重试登录', 'session');
  }

  const normalizedBase = normalizeAcademicBaseUrl(`${origin}/`);
  const existing = await loadCredentials('academic');
  const keepPassword =
    existing &&
    (existing.origin ?? '').toLowerCase() === origin &&
    existing.username.trim().toLowerCase() === username.toLowerCase()
      ? existing.password
      : '';
  const now = options.now ?? new Date();
  const cookie = (payload.cookie ?? '').trim();

  await saveCredentials('academic', {
    username,
    password: keepPassword,
    origin,
    authMode: 'sso',
    displayName: displayName || undefined,
    sessionCookie: cookie || undefined,
    sessionCapturedAt: now.getTime(),
  });

  const owner = bindingFingerprint(origin, username);
  await applyIdentityChange('academic', owner);
  clearAcademicCookies();
  cleanupWakeUpCsvExports();

  const shouldSwitchToLive = options.switchToLive ?? true;
  const switchedToLive = shouldSwitchToLive && getPreferences().demoMode;
  await updatePreferences({
    academicBaseUrl: normalizedBase,
    ...(shouldSwitchToLive ? { demoMode: false } : {}),
  });

  let timetableCount = 0;
  if (payload.timetable) {
    const sessions = parseLianyiTimetablePayload(payload.timetable);
    if (sessions.length > 0) {
      const { termLabel, termStartKey, currentWeek } = resolveTermStartFromLianyi(
        payload.semesterInfo,
        payload.weekInfo,
        now,
      );
      const snapshot: TimetableSnapshot = {
        sessions,
        syncedAt: now.getTime(),
        term: termLabel,
        termStart: termStartKey,
        currentWeek,
        totalWeeks: 20,
        source: 'live',
      };
      await writeCache('academic:timetable', snapshot, owner);
      timetableCount = sessions.length;
    }
  }

  let gradesCount = 0;
  let parsedGradeRows: RawGradeRow[] = [];
  if (payload.grades) {
    parsedGradeRows = parseLianyiGradesPayload(payload.grades, buildFallbackTermCode(now));
    if (parsedGradeRows.length > 0) {
      const snapshot: GradesSnapshot = { rows: parsedGradeRows, syncedAt: now.getTime(), source: 'live' };
      await writeCache('academic:grades', snapshot, owner);
      gradesCount = parsedGradeRows.length;
    }
  }

  let qualityCount = 0;
  const parsedQuality = payload.quality ? parseLianyiQualityPayload(payload.quality) : [];
  const finalQuality = parsedQuality.length > 0 ? parsedQuality : buildQualityItemsFromGrades(parsedGradeRows);
  if (finalQuality.length > 0) {
    const snapshot: QualitySnapshot = { items: finalQuality, syncedAt: now.getTime(), source: 'live' };
    await writeCache('academic:quality', snapshot, owner);
    qualityCount = finalQuality.length;
  }

  return {
    username,
    displayName,
    timetableCount,
    gradesCount,
    qualityCount,
    switchedToLive,
  };
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Lightweight connectivity test used by 设置 → 测试联通. */
export async function probe(overrideBaseUrl?: string): Promise<AcademicProbeResult> {
  const url = normalizeAcademicBaseUrl(overrideBaseUrl ?? baseUrl());
  if (isDemo()) {
    await sleep(180);
    return {
      reachable: true,
      sessionExpired: false,
      latencyMs: 18,
      status: 200,
      message: '演示模式：教务入口格式有效（切换到实网模式或完成统一身份认证后发起真实请求）',
    };
  }
  const started = Date.now();
  const epoch = getDomainEpoch('academic');
  const expectedOrigin = normalizeCredentialOrigin(url);
  const lianyi = isLianyiBaseUrl(url);
  try {
    const response = await loggedFetchSameOrigin(
      url,
      {
        method: 'GET',
        service: 'academic',
        headers: { Accept: 'text/html' },
        timeoutMs: 7000,
        note: 'probe',
        redirect: 'manual',
      },
      expectedOrigin,
      {
        onResponse: (res) => {
          if (epoch === getDomainEpoch('academic')) absorbCookies(url, res);
        },
      },
    );
    assertDomainEpoch('academic', epoch);
    const latencyMs = Date.now() - started;
    const body = await response.text();
    const sessionExpired = lianyi ? false : isSessionExpiredHtml(body);
    if (!response.ok) {
      return {
        reachable: false,
        sessionExpired: false,
        latencyMs,
        status: response.status,
        message: `教务系统返回 HTTP ${response.status}`,
      };
    }
    return {
      reachable: true,
      sessionExpired,
      latencyMs,
      status: response.status,
      message: lianyi
        ? `已连通联奕教务系统（${latencyMs} ms），支持校外统一身份认证登录`
        : sessionExpired
          ? `已连通教务系统（${latencyMs} ms），当前未登录或会话已过期`
          : `已连通教务系统（${latencyMs} ms）`,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'StaleSessionError') {
      return {
        reachable: false,
        sessionExpired: false,
        latencyMs: Date.now() - started,
        message: '账号或数据模式已切换，已丢弃过期的测试结果',
      };
    }
    return {
      reachable: false,
      sessionExpired: false,
      latencyMs: Date.now() - started,
      message: '无法连接教务系统，请检查网络连接或入口地址是否正确',
    };
  }
}

/** Read the local timetable mirror for the active identity (cache-first, 0 requests). */
export async function getLocalTimetable(): Promise<TimetableSnapshot | null> {
  const owner = await getAcademicOwner();
  const cached = await readCache<TimetableSnapshot>('academic:timetable', owner);
  if (!cached) return null;
  return {
    ...cached.data,
    // Recompute from termStart so a cached snapshot does not freeze last week's number.
    currentWeek: resolveTimetableCurrentWeek(cached.data),
  };
}

export async function syncTimetable(): Promise<TimetableSnapshot> {
  const epoch = getDomainEpoch('academic');
  const demo = isDemo();
  const owner = await getAcademicOwner();
  assertDomainEpoch('academic', epoch);
  if (demo !== isDemo()) {
    throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
  }
  if (demo) {
    await sleep(240);
    assertDomainEpoch('academic', epoch);
    if (!isDemo()) throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
    const snapshot = buildDemoTimetable(new Date());
    await writeCache('academic:timetable', snapshot, owner);
    return snapshot;
  }

  const url = baseUrl();
  if (isLianyiBaseUrl(url)) {
    const { username, cookie } = await requireLianyiSession(url);
    const semesterInfo = await fetchLianyiJson(url, '/api/baseInfo/semester/selectCurrentXnXq', 'GET', epoch, {
      cookie,
    });
    const { semester } = parseLianyiSemesterNow(semesterInfo);
    const [weekInfo, schedulePayload] = await Promise.all([
      fetchLianyiJson(url, '/api/arrange/studentServer/queryWeek', 'GET', epoch, { cookie }).catch(() => null),
      fetchLianyiJson(url, '/api/arrange/CourseScheduleAllQuery/studentCourseSchedule', 'POST', epoch, {
        cookie,
        body: {
          semester: semester ?? '',
          weeks: [],
          studentId: username,
          querySource: 'single',
          oddOrDouble: 0,
        },
      }),
    ]);
    assertDomainEpoch('academic', epoch);
    const sessions = parseLianyiTimetablePayload(schedulePayload);
    if (sessions.length === 0) {
      throw new AcademicError('当前学期暂未查询到课表数据，可尝试通过「统一身份认证」同步', 'parse');
    }
    const now = new Date();
    const { termLabel, termStartKey, currentWeek } = resolveTermStartFromLianyi(semesterInfo, weekInfo, now);
    const snapshot: TimetableSnapshot = {
      sessions,
      syncedAt: now.getTime(),
      term: termLabel,
      termStart: termStartKey,
      currentWeek,
      totalWeeks: 20,
      source: 'live',
    };
    await writeCache('academic:timetable', snapshot, owner);
    return snapshot;
  }

  const { username, password } = await requireAcademicCredentials();
  const html = await fetchFirstLivePage(LIVE_PATHS.timetable, url, username, password, epoch);
  assertDomainEpoch('academic', epoch);
  const sessions = parseTimetableHtml(html);
  if (sessions.length === 0) {
    throw new AcademicError('未能从教务页面解析出课程，教务系统可能已改版或当前无课表数据', 'parse');
  }
  const now = new Date();
  const termStart = guessTermStart(now);
  const startKey = toDateKey(termStart);
  const totalWeeks = 20;
  const snapshot: TimetableSnapshot = {
    sessions,
    syncedAt: now.getTime(),
    term: `${now.getFullYear() - (now.getMonth() < 8 ? 1 : 0)}-${now.getFullYear() + (now.getMonth() < 8 ? 0 : 1)} 学年`,
    termStart: startKey,
    currentWeek: computeCurrentWeek(startKey, totalWeeks, now),
    totalWeeks,
    source: 'live',
  };
  await writeCache('academic:timetable', snapshot, owner);
  return snapshot;
}

export async function getLocalGrades(): Promise<GradesSnapshot | null> {
  const owner = await getAcademicOwner();
  const cached = await readCache<GradesSnapshot>('academic:grades', owner);
  return cached?.data ?? null;
}

export async function syncGrades(): Promise<GradesSnapshot> {
  const epoch = getDomainEpoch('academic');
  const demo = isDemo();
  const owner = await getAcademicOwner();
  assertDomainEpoch('academic', epoch);
  if (demo !== isDemo()) {
    throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
  }
  if (demo) {
    await sleep(240);
    assertDomainEpoch('academic', epoch);
    if (!isDemo()) throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
    const snapshot = buildDemoGrades(new Date());
    await writeCache('academic:grades', snapshot, owner);
    return snapshot;
  }

  const url = baseUrl();
  if (isLianyiBaseUrl(url)) {
    const { cookie } = await requireLianyiSession(url);
    const payload = await fetchLianyiJson(url, '/api/score/scorequerymanage/studentQuery', 'POST', epoch, {
      cookie,
      body: { pageNo: 1, pageSize: 200, total: 0, param: { scoreInvalid: '0' } },
      extraHeaders: { permission: 'myScore:query' },
    });
    assertDomainEpoch('academic', epoch);
    const now = new Date();
    const rows = parseLianyiGradesPayload(payload, buildFallbackTermCode(now));
    if (rows.length === 0) {
      throw new AcademicError('当前暂无已发布成绩，或请通过「统一身份认证」重新同步', 'parse');
    }
    const snapshot: GradesSnapshot = { rows, syncedAt: now.getTime(), source: 'live' };
    await writeCache('academic:grades', snapshot, owner);
    return snapshot;
  }

  const { username, password } = await requireAcademicCredentials();
  const html = await fetchFirstLivePage(LIVE_PATHS.grades, url, username, password, epoch);
  assertDomainEpoch('academic', epoch);
  const now = new Date();
  const fallbackTerm = `${now.getFullYear() - (now.getMonth() < 8 ? 1 : 0)}-${now.getFullYear() + (now.getMonth() < 8 ? 0 : 1)}-${now.getMonth() >= 8 || now.getMonth() === 0 ? 1 : 2}`;
  const rows = parseGradesHtml(html, fallbackTerm);
  if (rows.length === 0) {
    throw new AcademicError('未能从教务页面解析出成绩，教务系统可能已改版或暂无成绩', 'parse');
  }
  const snapshot: GradesSnapshot = { rows, syncedAt: now.getTime(), source: 'live' };
  await writeCache('academic:grades', snapshot, owner);
  return snapshot;
}

export async function getLocalQuality(): Promise<QualitySnapshot | null> {
  const owner = await getAcademicOwner();
  const cached = await readCache<QualitySnapshot>('academic:quality', owner);
  return cached?.data ?? null;
}

export async function syncQualityCredits(): Promise<QualitySnapshot> {
  const epoch = getDomainEpoch('academic');
  const demo = isDemo();
  const owner = await getAcademicOwner();
  assertDomainEpoch('academic', epoch);
  if (demo !== isDemo()) {
    throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
  }
  if (demo) {
    await sleep(240);
    assertDomainEpoch('academic', epoch);
    if (!isDemo()) throw new AcademicError('账号或数据模式已切换，已丢弃过期同步结果', 'network');
    const snapshot = buildDemoQuality(new Date());
    await writeCache('academic:quality', snapshot, owner);
    return snapshot;
  }

  const url = baseUrl();
  if (isLianyiBaseUrl(url)) {
    const { cookie } = await requireLianyiSession(url);
    const payload = await fetchLianyiJson(
      url,
      '/api/scheme/schemeCourseExamine/queryStudentSchoolworkSituation',
      'GET',
      epoch,
      { cookie, extraHeaders: { permission: 'creditSituation:query' } },
    );
    assertDomainEpoch('academic', epoch);
    const items = parseLianyiQualityPayload(payload);
    if (items.length === 0) {
      throw new AcademicError('暂未获取到学业/素质学分数据，请稍后再试', 'parse');
    }
    const snapshot: QualitySnapshot = { items, syncedAt: Date.now(), source: 'live' };
    await writeCache('academic:quality', snapshot, owner);
    return snapshot;
  }

  const { username, password } = await requireAcademicCredentials();
  const html = await fetchFirstLivePage(LIVE_PATHS.quality, url, username, password, epoch);
  assertDomainEpoch('academic', epoch);
  const items = parseQualityHtml(html);
  if (items.length === 0) {
    throw new AcademicError('未能解析素质学分页面，请稍后再试', 'parse');
  }
  const snapshot: QualitySnapshot = { items, syncedAt: Date.now(), source: 'live' };
  await writeCache('academic:quality', snapshot, owner);
  return snapshot;
}

/** Real-time classroom query. Results live in component state only — never cached. */
export async function queryClassrooms(query: ClassroomQuery): Promise<ClassroomResult> {
  const epoch = getDomainEpoch('academic');
  if (isDemo()) {
    await sleep(260);
    assertDomainEpoch('academic', epoch);
    const result = queryDemoClassrooms(query);
    return { ...result, rooms: result.rooms.map((r) => ({ ...r })) };
  }

  const url = baseUrl();
  if (isLianyiBaseUrl(url)) {
    const { cookie } = await requireLianyiSession(url);
    const payload = await fetchLianyiJson(
      url,
      '/api/arrange/teachAreaApplyManage/queryAbleUseClassRoom',
      'POST',
      epoch,
      {
        cookie,
        body: {
          week: query.week,
          dayOfWeek: query.weekday === 7 ? 1 : query.weekday + 1,
          startSection: query.startPeriod,
          endSection: query.endPeriod,
          buildingName: query.building === '全部' ? '' : query.building,
        },
      },
    );
    assertDomainEpoch('academic', epoch);
    const rooms = parseLianyiClassroomsPayload(payload, query);
    if (rooms.length === 0) {
      throw new AcademicError('当前筛选条件下未查询到可用空教室', 'parse');
    }
    return { query, rooms, queriedAt: Date.now(), source: 'live' };
  }

  const { username, password } = await requireAcademicCredentials();
  const html = await fetchFirstLivePage(
    LIVE_PATHS.classrooms,
    url,
    username,
    password,
    epoch,
    buildClassroomQueryParams(query),
  );
  assertDomainEpoch('academic', epoch);
  const rooms = parseClassroomsHtml(html, query);
  if (rooms.length === 0) {
    throw new AcademicError('未能解析空教室查询结果，请稍后重试', 'parse');
  }
  return { query, rooms, queriedAt: Date.now(), source: 'live' };
}

export interface WakeUpExportResult {
  filename: string;
  csv: string;
  rowCount: number;
  shared: boolean;
  uri?: string;
  message: string;
}

const WAKEUP_EXPORT_DIRECTORY = 'caimao-exports';
const exportedCsvUris = new Set<string>();

function wakeUpExportDirectory(): Directory {
  return new Directory(Paths.cache, WAKEUP_EXPORT_DIRECTORY);
}

/**
 * Delete ALL WakeUp CSV files in the dedicated exports directory (account
 * switch / unbind / logout / mode switch / app startup).  Scans the directory
 * on disk so files from previous app sessions are cleaned too.
 */
export function cleanupWakeUpCsvExports(): void {
  exportedCsvUris.clear();
  try {
    const directory = wakeUpExportDirectory();
    if (!directory.exists) return;
    for (const entry of directory.list()) {
      try {
        if (entry.exists) entry.delete();
      } catch {
        // best-effort cleanup of temp cache files
      }
    }
  } catch {
    // best-effort cleanup of temp cache files
  }
}

/**
 * Export the local timetable snapshot as a WakeUp CSV file (0 network calls).
 * Only writes the file and invokes system sharing when available; it NEVER
 * auto-copies the full timetable to the clipboard. Copying is a separate,
 * explicit user action.
 */
export async function exportWakeUpCsv(options: { now?: Date } = {}): Promise<WakeUpExportResult> {
  const snapshot = await getLocalTimetable();
  if (!snapshot || snapshot.sessions.length === 0) {
    throw new AcademicError('本机还没有课表快照，请先同步课表后再导出', 'config');
  }
  const csv = serializeWakeUpCsv(snapshot.sessions, {
    includeBom: true,
    lineEnding: '\r\n',
    totalWeeks: snapshot.totalWeeks,
  });
  const filename = buildWakeUpCsvFilename(options.now ?? new Date());
  const rowCount = snapshot.sessions.length;

  const directory = wakeUpExportDirectory();
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, filename);
  if (file.exists) file.delete();
  file.create({ intermediates: true, overwrite: true });
  await file.write(csv);
  exportedCsvUris.add(file.uri);

  const sharingAvailable = await Sharing.isAvailableAsync();
  if (!sharingAvailable) {
    return {
      filename,
      csv,
      rowCount,
      shared: false,
      uri: file.uri,
      message: '已生成 CSV 文件，但当前设备不支持系统分享；请使用「复制 CSV 文本」显式复制',
    };
  }
  try {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'text/csv',
      UTI: 'public.comma-separated-values-text',
      dialogTitle: '导出 WakeUp 课程表',
    });
    return { filename, csv, rowCount, shared: true, uri: file.uri, message: `已导出 ${filename}` };
  } catch {
    return {
      filename,
      csv,
      rowCount,
      shared: false,
      uri: file.uri,
      message: '无法调起系统分享；CSV 文件已生成，请使用「复制 CSV 文本」显式复制',
    };
  }
}

/** Human readable weekday label for timetable helpers. */
export function currentWeekdayLabel(now: Date = new Date()): string {
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${names[now.getDay()]} · 第 ${computeCurrentWeek(toDateKey(guessTermStart(now)), 20, now)} 教学周`;
}

// Re-export tiny helpers that screens share with the demo dataset.
export { buildDemoTimetable, weekdayFromDate };
export const stripAcademicHtml = (html: string): string => decodeHtmlEntities(stripHtml(html));
