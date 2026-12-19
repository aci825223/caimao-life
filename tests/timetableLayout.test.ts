import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROOM_DISPLAY,
  PERIODS,
  buildDayBlocks,
  classifyDaySessions,
  collidingSessionsFor,
  findNextSession,
  formatRoomForDisplay,
  formatWeekRanges,
  layoutDaySessions,
  optimizeRoomName,
  parseWeeks,
  periodEndMinutes,
  periodStartMinutes,
  sessionsForDay,
  sessionsForWeek,
  summarizeWeeks,
  type CourseSession,
} from '@/utils/timetableLayout';

function session(partial: Partial<CourseSession> & Pick<CourseSession, 'id' | 'name' | 'weekday' | 'startPeriod' | 'endPeriod'>): CourseSession {
  return {
    teacher: '林老师',
    room: '实训楼302机房',
    weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    ...partial,
  };
}

describe('parseWeeks', () => {
  it('parses ranges, single weeks and lists', () => {
    expect(parseWeeks('1-4周')).toEqual([1, 2, 3, 4]);
    expect(parseWeeks('第3周')).toEqual([3]);
    expect(parseWeeks('1-3,6,8-9周')).toEqual([1, 2, 3, 6, 8, 9]);
  });

  it('handles odd / even parity markers per token', () => {
    expect(parseWeeks('1-8周(单)')).toEqual([1, 3, 5, 7]);
    expect(parseWeeks('2-8双周')).toEqual([2, 4, 6, 8]);
    expect(parseWeeks('1-4周,6-8周(双)')).toEqual([1, 2, 3, 4, 6, 8]);
    expect(parseWeeks('1-6（单）,9周')).toEqual([1, 3, 5, 9]);
  });

  it('clamps to maxWeek, dedupes and sorts', () => {
    expect(parseWeeks('18-25周', 20)).toEqual([18, 19, 20]);
    expect(parseWeeks('5,5,1,3-4')).toEqual([1, 3, 4, 5]);
    expect(parseWeeks('')).toEqual([]);
    expect(parseWeeks(null)).toEqual([]);
    expect(parseWeeks('实践周')).toEqual([]);
    expect(parseWeeks('0-2周')).toEqual([1, 2]);
  });
});

describe('week formatting', () => {
  it('compresses consecutive ranges', () => {
    expect(formatWeekRanges([1, 2, 3, 5, 7, 8])).toBe('1-3, 5, 7-8');
    expect(formatWeekRanges([])).toBe('');
  });

  it('summarises weeks in human-friendly Chinese', () => {
    expect(summarizeWeeks([1, 3, 5, 7])).toBe('1、3、5、7周 · 单周');
    expect(summarizeWeeks([1, 2, 3, 4, 6, 7])).toBe('1-4、6-7周');
    expect(summarizeWeeks([6])).toBe('第 6 周');
    expect(summarizeWeeks([])).toBe('全学期');
  });
});

describe('sessionsForDay / sessionsForWeek', () => {
  const sessions = [
    session({ id: 'a', name: '基础会计', weekday: 1, startPeriod: 3, endPeriod: 4, weeks: [1, 2, 3] }),
    session({ id: 'b', name: '大学英语', weekday: 1, startPeriod: 1, endPeriod: 2, weeks: [2, 3] }),
    session({ id: 'c', name: '体育', weekday: 2, startPeriod: 5, endPeriod: 6, weeks: [] }),
  ];

  it('filters by weekday and week, sorted by start period', () => {
    expect(sessionsForDay(sessions, 1, 1).map((s) => s.id)).toEqual(['a']);
    expect(sessionsForDay(sessions, 1, 2).map((s) => s.id)).toEqual(['b', 'a']);
    expect(sessionsForDay(sessions, 2, 19).map((s) => s.id)).toEqual(['c']);
    expect(sessionsForWeek(sessions, 1).map((s) => s.id)).toEqual(['a', 'c']);
  });
});

describe('layoutDaySessions (collision splitting)', () => {
  it('gives non-overlapping sessions the full column', () => {
    const sessions = [
      session({ id: 'a', name: 'A', weekday: 1, startPeriod: 1, endPeriod: 2 }),
      session({ id: 'b', name: 'B', weekday: 1, startPeriod: 3, endPeriod: 4 }),
    ];
    const laid = layoutDaySessions(sessions, 1, 1);
    expect(laid.map((p) => [p.session.id, p.lane, p.laneCount])).toEqual([
      ['a', 0, 1],
      ['b', 0, 1],
    ]);
  });

  it('splits two colliding sessions into two lanes', () => {
    const sessions = [
      session({ id: 'a', name: 'A', weekday: 2, startPeriod: 1, endPeriod: 2 }),
      session({ id: 'b', name: 'B', weekday: 2, startPeriod: 2, endPeriod: 3 }),
    ];
    const laid = layoutDaySessions(sessions, 2, 1);
    expect(laid.map((p) => [p.session.id, p.lane, p.laneCount])).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
    ]);
  });

  it('reuses lanes when intervals do not overlap and computes cluster lane count', () => {
    const sessions = [
      session({ id: 'a', name: 'A', weekday: 3, startPeriod: 1, endPeriod: 4 }),
      session({ id: 'b', name: 'B', weekday: 3, startPeriod: 2, endPeriod: 2 }),
      session({ id: 'c', name: 'C', weekday: 3, startPeriod: 3, endPeriod: 3 }),
      session({ id: 'd', name: 'D', weekday: 3, startPeriod: 5, endPeriod: 6 }),
    ];
    const laid = layoutDaySessions(sessions, 3, 1);
    expect(laid.map((p) => [p.session.id, p.lane, p.laneCount, p.clusterSize])).toEqual([
      ['a', 0, 2, 3],
      ['b', 1, 2, 3],
      ['c', 1, 2, 3],
      ['d', 0, 1, 1],
    ]);
  });

  it('handles a three-way collision and keeps only current-week sessions', () => {
    const sessions = [
      session({ id: 'a', name: 'A', weekday: 4, startPeriod: 1, endPeriod: 2 }),
      session({ id: 'b', name: 'B', weekday: 4, startPeriod: 1, endPeriod: 2 }),
      session({ id: 'c', name: 'C', weekday: 4, startPeriod: 2, endPeriod: 3 }),
      session({ id: 'old', name: '旧课', weekday: 4, startPeriod: 1, endPeriod: 2, weeks: [1] }),
    ];
    const laid = layoutDaySessions(sessions, 4, 2);
    expect(laid).toHaveLength(3);
    expect(new Set(laid.map((p) => p.laneCount))).toEqual(new Set([3]));
    expect(laid.map((p) => p.lane).sort()).toEqual([0, 1, 2]);
    expect(laid.some((p) => p.session.id === 'old')).toBe(false);
  });

  it('returns all colliding courses for a slot so narrow lanes can open a selection sheet', () => {
    const sessions = [
      session({ id: 'a', name: '管理学原理', weekday: 2, startPeriod: 5, endPeriod: 6, weeks: [] }),
      session({ id: 'b', name: '商务礼仪', weekday: 2, startPeriod: 6, endPeriod: 7, weeks: [] }),
      session({ id: 'c', name: '晚课', weekday: 2, startPeriod: 9, endPeriod: 10, weeks: [] }),
    ];
    const colliding = collidingSessionsFor(sessions, 2, 14, sessions[1]);
    expect(colliding.map((s) => s.id)).toEqual(['b', 'a']);
    expect(collidingSessionsFor(sessions, 2, 14, sessions[2]).map((s) => s.id)).toEqual(['c']);
  });

  it('builds pixel blocks with proportional width & left offset', () => {
    const sessions = [
      session({ id: 'a', name: 'A', weekday: 5, startPeriod: 1, endPeriod: 2 }),
      session({ id: 'b', name: 'B', weekday: 5, startPeriod: 1, endPeriod: 2 }),
    ];
    const blocks = buildDayBlocks(sessions, 5, 1, 60, 4);
    expect(blocks).toHaveLength(2);
    for (const b of blocks) {
      expect(b.top).toBe(2);
      expect(b.height).toBe(116);
      expect(b.widthRatio).toBeCloseTo(0.5);
    }
    expect(blocks.map((b) => b.leftRatio)).toEqual([0, 0.5]);
  });
});

describe('classroom name optimisation', () => {
  it('compacts school & building words', () => {
    expect(optimizeRoomName('广东财贸职业学院 实训楼302机房', true)).toBe('实302');
    expect(optimizeRoomName('教学楼A201', true)).toBe('教A201');
    expect(optimizeRoomName('清远校区笃学楼 301', true)).toBe('笃学楼301');
    expect(optimizeRoomName('图书馆研讨室', true)).toBe('图研讨室');
    expect(optimizeRoomName('  体育馆  ', false)).toBe('体育馆');
    expect(optimizeRoomName('', true)).toBe('');
  });

  it('applies the @ prefix and hidden preference', () => {
    expect(formatRoomForDisplay('实训楼302机房', DEFAULT_ROOM_DISPLAY)).toBe('@实302');
    expect(formatRoomForDisplay('实训楼302机房', { compact: true, atPrefix: false, show: true })).toBe('实302');
    expect(formatRoomForDisplay('实训楼302机房', { compact: false, atPrefix: true, show: true })).toBe('@实训楼302机房');
    expect(formatRoomForDisplay('实训楼302机房', { compact: true, atPrefix: true, show: false })).toBe('');
  });
});

describe('period timing & day phases', () => {
  const sessions = [
    session({ id: 'a', name: '早课', weekday: 1, startPeriod: 1, endPeriod: 2, weeks: [1] }),
    session({ id: 'b', name: '午课', weekday: 1, startPeriod: 5, endPeriod: 6, weeks: [1] }),
    session({ id: 'c', name: '晚课', weekday: 1, startPeriod: 9, endPeriod: 10, weeks: [1] }),
  ];

  it('exposes the bell schedule', () => {
    expect(PERIODS).toHaveLength(10);
    expect(periodStartMinutes(1)).toBe(8 * 60 + 20);
    expect(periodEndMinutes(10)).toBe(20 * 60 + 40);
  });

  it('classifies ended / current / upcoming sessions', () => {
    // 14:20 → first session ended, second (14:00–15:40) in progress, evening upcoming
    const timings = classifyDaySessions(sessions, 1, 1, 14 * 60 + 20);
    expect(timings.map((t) => [t.session.id, t.phase])).toEqual([
      ['a', 'ended'],
      ['b', 'current'],
      ['c', 'upcoming'],
    ]);
    expect(findNextSession(timings)?.session.id).toBe('c');

    const beforeSchool = classifyDaySessions(sessions, 1, 1, 7 * 60);
    expect(findNextSession(beforeSchool)?.session.id).toBe('a');

    const wrongWeek = classifyDaySessions(sessions, 1, 2, 9 * 60);
    expect(wrongWeek).toHaveLength(0);
  });
});
