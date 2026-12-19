/**
 * Pure timetable domain logic: week parsing, period-span layout, collision
 * column splitting and classroom-name optimisation. Zero React Native imports.
 */

export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CourseSession {
  id: string;
  name: string;
  teacher: string;
  room: string;
  weekday: Weekday;
  /** 1-based inclusive period span, e.g. 3–4. */
  startPeriod: number;
  endPeriod: number;
  /** Teaching weeks (1-based). Empty array means "every week". */
  weeks: number[];
  rawWeeks?: string;
  credit?: number;
  nature?: string;
  courseCode?: string;
  note?: string;
}

export interface PeriodSlot {
  period: number;
  start: string;
  end: string;
  startMinutes: number;
  endMinutes: number;
}

function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

function slot(period: number, start: string, end: string): PeriodSlot {
  return { period, start, end, startMinutes: hhmmToMinutes(start), endMinutes: hhmmToMinutes(end) };
}

/** Standard campus bell schedule (10 periods). */
export const PERIODS: readonly PeriodSlot[] = [
  slot(1, '08:20', '09:05'),
  slot(2, '09:15', '10:00'),
  slot(3, '10:20', '11:05'),
  slot(4, '11:15', '12:00'),
  slot(5, '14:00', '14:45'),
  slot(6, '14:55', '15:40'),
  slot(7, '16:00', '16:45'),
  slot(8, '16:55', '17:40'),
  slot(9, '19:00', '19:45'),
  slot(10, '19:55', '20:40'),
];

export const TOTAL_PERIODS = PERIODS.length;
export const MAX_WEEKS = 20;

export const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'] as const;
export const WEEKDAY_FULL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export function getPeriod(period: number): PeriodSlot | undefined {
  return PERIODS.find((p) => p.period === period);
}

export function periodStartMinutes(period: number): number {
  return getPeriod(period)?.startMinutes ?? PERIODS[0].startMinutes;
}

export function periodEndMinutes(period: number): number {
  return getPeriod(period)?.endMinutes ?? PERIODS[PERIODS.length - 1].endMinutes;
}

export function sessionTimeLabel(session: Pick<CourseSession, 'startPeriod' | 'endPeriod'>): string {
  const first = getPeriod(session.startPeriod);
  const last = getPeriod(session.endPeriod);
  if (!first || !last) return '';
  return `${first.start}–${last.end}`;
}

export function sessionPeriodLabel(session: Pick<CourseSession, 'startPeriod' | 'endPeriod'>): string {
  return session.startPeriod === session.endPeriod
    ? `第 ${session.startPeriod} 节`
    : `第 ${session.startPeriod}–${session.endPeriod} 节`;
}

/** JS Date#getDay() (0 = Sunday) → campus Weekday (1 = Monday … 7 = Sunday). */
export function weekdayFromDate(date: Date): Weekday {
  const day = date.getDay();
  return (day === 0 ? 7 : day) as Weekday;
}

// ── Week parsing / formatting ────────────────────────────────────────────────

/**
 * Parse WakeUp-style week expressions into a sorted unique week list.
 * Supports: "1-16周", "1-8,10-16周", "1-16周(单)", "2-14双周", "第3周", "1~4,6".
 */
export function parseWeeks(text: string | null | undefined, maxWeek: number = MAX_WEEKS): number[] {
  if (!text) return [];
  const result = new Set<number>();
  const normalized = text
    .normalize('NFKC')
    .replace(/第/g, '')
    .replace(/周/g, '');
  const tokens = normalized.split(/[,，、;；/]/);

  const add = (n: number, parity: 'odd' | 'even' | null) => {
    if (!Number.isFinite(n) || n < 1 || n > maxWeek) return;
    if (parity === 'odd' && n % 2 === 0) return;
    if (parity === 'even' && n % 2 === 1) return;
    result.add(n);
  };

  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) continue;
    const parity: 'odd' | 'even' | null = /单/.test(token) ? 'odd' : /双/.test(token) ? 'even' : null;
    const cleaned = token.replace(/[单双()\[\]【】\s]/g, '');
    const rangeMatch = cleaned.match(/^(\d+)\s*[-~—–至到]\s*(\d+)$/);
    const singleMatch = cleaned.match(/^(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const lo = Math.min(a, b);
      const hi = Math.min(Math.max(a, b), maxWeek);
      for (let n = lo; n <= hi; n += 1) add(n, parity);
    } else if (singleMatch) {
      add(Number(singleMatch[1]), parity);
    }
  }
  return [...result].sort((a, b) => a - b);
}

/** Compress [1,2,3,5,7,8] → "1-3, 5, 7-8". */
export function formatWeekRanges(weeks: number[]): string {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i += 1) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = cur;
    prev = cur;
  }
  return parts.join(', ');
}

/** Human-friendly summary: "1-8, 10-16周 · 单周" when every week shares parity. */
export function summarizeWeeks(weeks: number[]): string {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length === 0) return '全学期';
  if (sorted.length === 1) return `第 ${sorted[0]} 周`;
  const ranges = formatWeekRanges(sorted).replace(/, /g, '、');
  const allOdd = sorted.length >= 2 && sorted.every((w) => w % 2 === 1);
  const allEven = sorted.length >= 2 && sorted.every((w) => w % 2 === 0);
  const suffix = allOdd ? ' · 单周' : allEven ? ' · 双周' : '';
  return `${ranges}周${suffix}`;
}

export function isSessionInWeek(session: Pick<CourseSession, 'weeks'>, week: number): boolean {
  return session.weeks.length === 0 || session.weeks.includes(week);
}

export interface TimetableWeekSummary {
  week: number;
  sessions: CourseSession[];
  totalPeriods: number;
  busyDays: number;
}

// ── Day filtering & collision layout ─────────────────────────────────────────

export function sessionsForDay(
  sessions: readonly CourseSession[],
  weekday: Weekday,
  week: number,
): CourseSession[] {
  return sessions
    .filter((s) => s.weekday === weekday && isSessionInWeek(s, week))
    .sort(
      (a, b) =>
        a.startPeriod - b.startPeriod ||
        b.endPeriod - a.endPeriod ||
        a.name.localeCompare(b.name, 'zh-Hans-CN') ||
        a.id.localeCompare(b.id),
    );
}

/**
 * All courses in the same weekday/week that collide with `target` (inclusive
 * period overlap). Always contains `target` first when present; used by the
 * timetable to present a clean selection sheet when lanes are narrow.
 */
export function collidingSessionsFor(
  sessions: readonly CourseSession[],
  weekday: Weekday,
  week: number,
  target: Pick<CourseSession, 'id' | 'startPeriod' | 'endPeriod'>,
): CourseSession[] {
  const list = sessionsForDay(sessions, weekday, week).filter(
    (s) => s.startPeriod <= target.endPeriod && s.endPeriod >= target.startPeriod,
  );
  const targetIndex = list.findIndex((s) => s.id === target.id);
  if (targetIndex > 0) {
    const copy = [...list];
    const [picked] = copy.splice(targetIndex, 1);
    return [picked, ...copy];
  }
  return list;
}

export function sessionsForWeek(sessions: readonly CourseSession[], week: number): CourseSession[] {
  return sessions
    .filter((s) => isSessionInWeek(s, week))
    .sort(
      (a, b) =>
        a.weekday - b.weekday ||
        a.startPeriod - b.startPeriod ||
        a.id.localeCompare(b.id),
    );
}

export interface PositionedSession {
  session: CourseSession;
  /** 0-based column inside its collision cluster. */
  lane: number;
  /** Number of columns the collision cluster was split into. */
  laneCount: number;
  /** How many sessions overlap (transitively) in this cluster. */
  clusterSize: number;
}

/**
 * Lay out one day's sessions:
 *  - sessions are grouped into collision clusters (interval overlap, inclusive);
 *  - lanes are assigned greedily so colliding sessions sit side-by-side;
 *  - non-colliding sessions keep laneCount = 1 (full column width).
 */
export function layoutDaySessions(
  sessions: readonly CourseSession[],
  weekday: Weekday,
  week: number,
): PositionedSession[] {
  const sorted = sessionsForDay(sessions, weekday, week);
  const out: PositionedSession[] = [];
  let i = 0;

  while (i < sorted.length) {
    let clusterEnd = sorted[i].endPeriod;
    let j = i + 1;
    while (j < sorted.length && sorted[j].startPeriod <= clusterEnd) {
      clusterEnd = Math.max(clusterEnd, sorted[j].endPeriod);
      j += 1;
    }
    const cluster = sorted.slice(i, j);
    const laneEnds: number[] = [];
    const assigned: Array<{ session: CourseSession; lane: number }> = [];

    for (const session of cluster) {
      let lane = laneEnds.findIndex((end) => end < session.startPeriod);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(session.endPeriod);
      } else {
        laneEnds[lane] = session.endPeriod;
      }
      assigned.push({ session, lane });
    }

    const laneCount = laneEnds.length;
    for (const item of assigned) {
      out.push({
        session: item.session,
        lane: item.lane,
        laneCount,
        clusterSize: cluster.length,
      });
    }
    i = j;
  }

  return out;
}

export interface TimetableBlock {
  session: CourseSession;
  lane: number;
  laneCount: number;
  /** Absolute geometry inside the day column, in points. */
  top: number;
  height: number;
  widthRatio: number;
  leftRatio: number;
}

/** Convert positioned sessions into pixel geometry for the weekly grid. */
export function buildDayBlocks(
  sessions: readonly CourseSession[],
  weekday: Weekday,
  week: number,
  rowHeight: number,
  gap: number = 3,
): TimetableBlock[] {
  return layoutDaySessions(sessions, weekday, week).map((p) => ({
    session: p.session,
    lane: p.lane,
    laneCount: p.laneCount,
    top: (p.session.startPeriod - 1) * rowHeight + gap / 2,
    height: Math.max(1, p.session.endPeriod - p.session.startPeriod + 1) * rowHeight - gap,
    widthRatio: 1 / p.laneCount,
    leftRatio: p.lane / p.laneCount,
  }));
}

// ── Classroom name optimisation ──────────────────────────────────────────────

export interface RoomDisplayPreference {
  /** Shorten building words: 教学楼 → 教, 实训楼 → 实 … */
  compact: boolean;
  /** Prefix with "@" (e.g. @教A201). */
  atPrefix: boolean;
  /** Hide rooms entirely on timetable blocks. */
  show: boolean;
}

export const DEFAULT_ROOM_DISPLAY: RoomDisplayPreference = {
  compact: true,
  atPrefix: true,
  show: true,
};

const SCHOOL_PREFIX = /^(广东财贸职业学院|广东财贸职业技术学院|财贸学院)/;

const BUILDING_ABBREVIATIONS: ReadonlyArray<[RegExp, string]> = [
  [/实训楼/g, '实'],
  [/实验楼/g, '实'],
  [/教学楼/g, '教'],
  [/综合楼/g, '综'],
  [/行政楼/g, '行'],
  [/培训楼/g, '培'],
  [/图书馆/g, '图'],
  [/体育馆/g, '体'],
  [/艺术楼/g, '艺'],
  [/宿舍楼/g, '宿'],
];

/**
 * Optimise a raw classroom name for compact display:
 *  "广东财贸职业学院 实训楼302机房" → compact "实302" / full "广东财贸职业学院 实训楼302机房".
 */
export function optimizeRoomName(raw: string, compact: boolean = true): string {
  let name = (raw ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!name) return '';
  if (!compact) return name;

  name = name.replace(SCHOOL_PREFIX, '').trim();
  name = name.replace(/^(清远校区|广州校区)\s*/, '');
  name = name.replace(/\s*[（(](清远校区|广州校区)[)）]\s*/g, '');
  for (const [pattern, abbr] of BUILDING_ABBREVIATIONS) {
    name = name.replace(pattern, abbr);
  }
  name = name.replace(/\s+/g, '');
  // "实302机房" → "实302"; "教A201教室" → "教A201"
  name = name.replace(/(\d+(?:室|号)?)(?:教室|课室|机房|实验室|实训室)$/g, '$1');
  return name;
}

/** Full display pipeline for timetable blocks honouring user preferences. */
export function formatRoomForDisplay(raw: string, pref: RoomDisplayPreference): string {
  if (!pref.show) return '';
  const name = optimizeRoomName(raw, pref.compact);
  if (!name) return '';
  return pref.atPrefix ? `@${name}` : name;
}

// ── Time helpers ─────────────────────────────────────────────────────────────

export type SessionPhase = 'ended' | 'current' | 'upcoming';

export interface DaySessionTiming {
  session: CourseSession;
  phase: SessionPhase;
  startMinutes: number;
  endMinutes: number;
}

/** Classify today's sessions against minutes-since-midnight. */
export function classifyDaySessions(
  sessions: readonly CourseSession[],
  weekday: Weekday,
  week: number,
  nowMinutes: number,
): DaySessionTiming[] {
  return sessionsForDay(sessions, weekday, week).map((session) => {
    const startMinutes = periodStartMinutes(session.startPeriod);
    const endMinutes = periodEndMinutes(session.endPeriod);
    const phase: SessionPhase =
      nowMinutes >= endMinutes ? 'ended' : nowMinutes >= startMinutes ? 'current' : 'upcoming';
    return { session, phase, startMinutes, endMinutes };
  });
}

export function findNextSession(timings: readonly DaySessionTiming[]): DaySessionTiming | undefined {
  return timings.find((t) => t.phase === 'upcoming');
}
