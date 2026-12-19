import { describe, expect, it } from 'vitest';
import {
  DEMO_CURRENT_WEEK,
  buildDemoElectricity,
  buildDemoGrades,
  buildDemoPortal,
  buildDemoQuality,
  buildDemoTimetable,
  buildDemoLoans,
  buildDemoShelves,
  queryDemoClassrooms,
  searchDemoBooks,
} from '@/services/demoData';
import { computeSummary, describeGrade, summarizeGrades } from '@/utils/gradesSummary';
import {
  TOTAL_PERIODS,
  buildDayBlocks,
  classifyDaySessions,
  findNextSession,
  layoutDaySessions,
  parseWeeks,
  sessionsForWeek,
  weekdayFromDate,
} from '@/utils/timetableLayout';
import { serializeWakeUpCsv } from '@/utils/wakeupCsv';
import { evaluateElectricityAlert, INITIAL_ELECTRICITY_ALERT_STATE } from '@/utils/electricityAlert';

describe('demo dataset (广东财贸示例数据)', () => {
  const now = new Date(2026, 11, 18, 10, 30, 0); // Friday 2026-12-18 10:30

  it('timetable lands on teaching week 14 with rich weekday coverage', () => {
    const snapshot = buildDemoTimetable(now);
    expect(snapshot.currentWeek).toBe(DEMO_CURRENT_WEEK);
    expect(snapshot.totalWeeks).toBe(20);
    const week14 = sessionsForWeek(snapshot.sessions, 14);
    const weekdays = new Set(week14.map((s) => s.weekday));
    expect([...weekdays].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(week14.length).toBeGreaterThanOrEqual(16);
    // 4-period practical block
    expect(week14.some((s) => s.endPeriod - s.startPeriod + 1 === 4)).toBe(true);
    // Partial collision on Tuesday (管理学原理 5–6 vs 商务礼仪 6–7) splits into 2 lanes
    const tuesday = layoutDaySessions(snapshot.sessions, 2, 14);
    expect(Math.max(...tuesday.map((p) => p.laneCount))).toBe(2);
    const colliding = tuesday.filter((p) => p.laneCount === 2).map((p) => p.session.name);
    expect(colliding).toContain('管理学原理');
    expect(colliding).toContain('商务礼仪');
    // Half-term courses rotate: 经济学基础 only weeks 1-8, 大数据财务分析 only 9-16
    expect(week14.some((s) => s.name === '经济学基础')).toBe(false);
    expect(sessionsForWeek(snapshot.sessions, 5).some((s) => s.name === '经济学基础')).toBe(true);
    expect(week14.some((s) => s.name === '大数据财务分析')).toBe(true);
    // blocks fit inside the period grid
    const blocks = buildDayBlocks(snapshot.sessions, 4, 14, 58, 3);
    for (const b of blocks) {
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.top + b.height).toBeLessThanOrEqual(TOTAL_PERIODS * 58 + 1);
    }
    // every session has a valid weekday & period span
    for (const s of snapshot.sessions) {
      expect(s.weeks.length).toBeGreaterThan(0);
      expect(s.startPeriod).toBeGreaterThanOrEqual(1);
      expect(s.endPeriod).toBeLessThanOrEqual(TOTAL_PERIODS);
      expect(s.startPeriod).toBeLessThanOrEqual(s.endPeriod);
    }
  });

  it('today (Friday, week 14) has classes and a next-session marker at 10:30', () => {
    const snapshot = buildDemoTimetable(now);
    const weekday = weekdayFromDate(now);
    expect(weekday).toBe(5);
    const timings = classifyDaySessions(snapshot.sessions, weekday, snapshot.currentWeek, 10 * 60 + 30);
    // 高数 (1-2), 习概 (3-4), 艺术与审美 (7-8, weeks 9-16). 创新创业基础 is odd weeks only.
    expect(timings.length).toBe(3);
    expect(timings[0].phase).toBe('ended'); // 高数 1-2节 ends 10:00
    expect(timings[1].phase).toBe('current'); // 习概 3-4节 10:20–12:00
    expect(findNextSession(timings)?.session.name).toBe('艺术与审美');
  });

  it('exports a valid WakeUp CSV from the demo timetable', () => {
    const snapshot = buildDemoTimetable(now);
    const csv = serializeWakeUpCsv(snapshot.sessions);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe('课程名称,星期,开始节数,结束节数,老师,地点,周数');
    expect(lines).toHaveLength(snapshot.sessions.length + 1);
    expect(csv).toContain('会计综合实训,4,5,8,周敏,实训楼B302,10-16');
    expect(csv).toContain('创新创业基础,5,5,6,刘洋,教学楼B105,1-15单');
    expect(csv).toContain('艺术与审美,5,7,8,何嘉欣,教学楼A305,9-16');
    expect(parseWeeks('1-16周(单)')).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
  });

  it('grades produce a realistic GPA and keep the un-evaluated course masked', () => {
    const snapshot = buildDemoGrades(now);
    const report = summarizeGrades(snapshot.rows);
    const overall = report.overall;
    expect(report.terms.map((t) => t.term)).toEqual(['2025-2026-1', '2024-2025-2', '2024-2025-1']);
    expect(overall.courseCount).toBe(28);
    expect(overall.maskedCount).toBe(1);
    expect(overall.failedCount).toBe(1);
    expect(overall.gpa).toBeGreaterThan(3.3);
    expect(overall.gpa).toBeLessThan(3.95);
    expect(overall.weightedAverage).toBeGreaterThan(80);
    expect(overall.earnedCredits).toBeGreaterThan(55);

    const maskedRow = snapshot.rows.find((r) => r.kz === 1)!;
    expect(maskedRow.courseName).toBe('岗位实习（一）');
    const display = describeGrade(maskedRow);
    expect(display.masked).toBe(true);
    expect(display.scoreText).toBe('未评');
    expect(JSON.stringify(display)).not.toContain('98');
    // raw demo score 98 must not affect the summary
    const withoutRaw = snapshot.rows.map((r) => (r.kz === 1 ? { ...r, score: 12 } : r));
    expect(computeSummary(withoutRaw).gpa).toBe(overall.gpa);
    // text grades are converted
    expect(describeGrade(snapshot.rows.find((r) => r.gradeText === '优秀')!).scoreText).toBe('95');
  });

  it('quality, library, classrooms and campus portal demos are complete', () => {
    const quality = buildDemoQuality(now);
    expect(quality.items.length).toBeGreaterThanOrEqual(8);
    expect(quality.items.some((i) => i.earned < i.required)).toBe(true);
    expect(quality.items.some((i) => i.earned >= i.required)).toBe(true);

    const loans = buildDemoLoans(now);
    expect(loans.loans).toHaveLength(4);
    const shelves = buildDemoShelves(now);
    expect(shelves.books.map((b) => b.status)).toEqual(expect.arrayContaining(['want', 'reading', 'done']));

    const search = searchDemoBooks('基础会计', '全部', 1);
    expect(search.books.length).toBeGreaterThan(0);
    expect(search.books[0].title).toContain('基础会计');
    expect(searchDemoBooks('python', '全部').books.length).toBe(1);
    expect(searchDemoBooks('', '全部').books.length).toBe(8);
    expect(searchDemoBooks('活着', '广州校区图书馆').books.length).toBeGreaterThan(0);

    const rooms = queryDemoClassrooms({ week: 14, weekday: 5, startPeriod: 1, endPeriod: 2, building: '全部' });
    expect(rooms.rooms.length).toBeGreaterThan(20);
    expect(rooms.rooms.some((r) => r.occupied)).toBe(true);
    expect(rooms.rooms.some((r) => !r.occupied)).toBe(true);
    // deterministic for identical query
    const roomsAgain = queryDemoClassrooms({ week: 14, weekday: 5, startPeriod: 1, endPeriod: 2, building: '全部' });
    expect(roomsAgain.rooms.map((r) => r.occupied)).toEqual(rooms.rooms.map((r) => r.occupied));
    const filtered = queryDemoClassrooms({ week: 14, weekday: 1, startPeriod: 1, endPeriod: 2, building: '实训楼' });
    expect(filtered.rooms.every((r) => r.building === '实训楼')).toBe(true);

    const portal = buildDemoPortal();
    expect(portal.userIp).toBe('10.12.34.56');
    expect(portal.mac).toBe('AA-BB-CC-DD-EE-FF');
    expect(portal.vlan).toBe('1234');
    expect(portal.brasName).toBe('BRAS-QY-01');
  });

  it('electricity demo has 14 days, consistent metrics and a healthy balance', () => {
    const el = buildDemoElectricity(now);
    expect(el.balanceKwh).toBe(42.8);
    expect(el.dailySeries).toHaveLength(14);
    expect(el.dailySeries[13].date).toBe('2026-12-18');
    expect(el.dailySeries[0].date).toBe('2026-12-05');
    const sum = el.dailySeries.reduce((s, d) => s + d.kwh, 0);
    expect(el.avgDailyKwh).toBeCloseTo(sum / 14, 2);
    expect(el.estimatedDays).toBeCloseTo(42.8 / (sum / 14), 1);
    const evaluation = evaluateElectricityAlert(
      { remainingKwh: el.balanceKwh, estimatedDays: el.estimatedDays },
      { enabled: true, metric: 'kwh', warningKwh: 12, criticalKwh: 6, warningDays: 3, criticalDays: 1 },
      INITIAL_ELECTRICITY_ALERT_STATE,
      now.getTime(),
    );
    expect(evaluation.band).toBe('ok');
    expect(evaluation.shouldNotify).toBe(false);
  });
});
