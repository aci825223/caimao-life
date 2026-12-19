import { describe, expect, it } from 'vitest';
import {
  WAKEUP_CSV_HEADERS,
  WAKEUP_EMPTY_FIELD,
  buildWakeUpCsvFilename,
  escapeCsvField,
  formatWakeUpWeeks,
  serializeWakeUpCsv,
} from '@/utils/wakeupCsv';
import { parseWeeks, type CourseSession } from '@/utils/timetableLayout';

const sessions: CourseSession[] = [
  {
    id: '2',
    name: '高等数学（经管类）',
    teacher: '陈志明',
    room: '教学楼A201',
    weekday: 1,
    startPeriod: 3,
    endPeriod: 4,
    weeks: parseWeeks('1-16周'),
  },
  {
    id: '1',
    name: '商务礼仪, 含"实训"',
    teacher: '林晓彤',
    room: '实训楼302机房',
    weekday: 1,
    startPeriod: 1,
    endPeriod: 2,
    weeks: parseWeeks('1-8周,10-16周'),
  },
  {
    id: '3',
    name: '体育（羽毛球）',
    teacher: '黄老师',
    room: '体育馆',
    weekday: 3,
    startPeriod: 5,
    endPeriod: 6,
    weeks: parseWeeks('1-15周(单)'),
  },
  {
    id: '4',
    name: '跨境电商实务',
    teacher: '',
    room: '',
    weekday: 5,
    startPeriod: 5,
    endPeriod: 6,
    weeks: parseWeeks('2-16周(双)'),
  },
];

describe('wakeupCsv (official template)', () => {
  it('uses the official WakeUp header order', () => {
    expect([...WAKEUP_CSV_HEADERS]).toEqual([
      '课程名称',
      '星期',
      '开始节数',
      '结束节数',
      '老师',
      '地点',
      '周数',
    ]);
  });

  it('escapes RFC 4180 fields', () => {
    expect(escapeCsvField('基础会计')).toBe('基础会计');
    expect(escapeCsvField('商务礼仪, 含"实训"')).toBe('"商务礼仪, 含""实训"""');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(12)).toBe('12');
  });

  it('formats week lists with official syntax: 1-5单 / 2-10双 / 1-16 / 、 separate segments', () => {
    expect(formatWakeUpWeeks(parseWeeks('1-16周'))).toBe('1-16');
    expect(formatWakeUpWeeks(parseWeeks('1-5周(单)'))).toBe('1-5单');
    expect(formatWakeUpWeeks(parseWeeks('2-10周(双)'))).toBe('2-10双');
    expect(formatWakeUpWeeks(parseWeeks('1-15周(单)'))).toBe('1-15单');
    expect(formatWakeUpWeeks(parseWeeks('2-16周(双)'))).toBe('2-16双');
    expect(formatWakeUpWeeks(parseWeeks('1-5周(单),8-12周'))).toBe('1-5单、8-12');
    expect(formatWakeUpWeeks(parseWeeks('1-8周,10-16周'))).toBe('1-8、10-16');
    expect(formatWakeUpWeeks(parseWeeks('1-8周(单),10-12周'))).toBe('1-7单、10-12');
    expect(formatWakeUpWeeks([1, 3, 5, 8, 9, 10, 11, 12])).toBe('1-5单、8-12');
    expect(formatWakeUpWeeks([2, 4, 6, 8, 10])).toBe('2-10双');
    expect(formatWakeUpWeeks([1, 3])).toBe('1-3单');
    expect(formatWakeUpWeeks([1, 5])).toBe('1、5');
    expect(formatWakeUpWeeks([])).toBe('1-20');
    expect(formatWakeUpWeeks([], 18)).toBe('1-18');
  });

  it('serializes official header, 无 for empty teacher/room, BOM and rows sorted by weekday & period', () => {
    const csv = serializeWakeUpCsv(sessions, { includeBom: true });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('课程名称,星期,开始节数,结束节数,老师,地点,周数');
    // 4 data rows + header + trailing empty line after final CRLF
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe('"商务礼仪, 含""实训""",1,1,2,林晓彤,实训楼302机房,1-8、10-16');
    expect(lines[2]).toBe('高等数学（经管类）,1,3,4,陈志明,教学楼A201,1-16');
    expect(lines[3]).toBe('体育（羽毛球）,3,5,6,黄老师,体育馆,1-15单');
    expect(lines[4]).toBe(`跨境电商实务,5,5,6,${WAKEUP_EMPTY_FIELD},${WAKEUP_EMPTY_FIELD},2-16双`);
    expect(lines[5]).toBe('');
  });

  it('supports plain LF without BOM for clipboard friendly output', () => {
    const csv = serializeWakeUpCsv([sessions[1]], { includeBom: false, lineEnding: '\n' });
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    expect(csv).toBe('课程名称,星期,开始节数,结束节数,老师,地点,周数\n"商务礼仪, 含""实训""",1,1,2,林晓彤,实训楼302机房,1-8、10-16\n');
  });

  it('round-trips official week syntax through parseWeeks', () => {
    expect(parseWeeks('1-5单、8-12')).toEqual([1, 3, 5, 8, 9, 10, 11, 12]);
    expect(parseWeeks('2-10双、13')).toEqual([2, 4, 6, 8, 10, 13]);
  });

  it('handles empty timetables with header only', () => {
    const lines = serializeWakeUpCsv([], { includeBom: false, lineEnding: '\n' }).split('\n');
    expect(lines[0]).toBe(WAKEUP_CSV_HEADERS.join(','));
    expect(lines[1]).toBe('');
  });

  it('builds a timestamped filename', () => {
    expect(buildWakeUpCsvFilename(new Date(2026, 11, 18, 9, 5))).toBe('caimao-wakeup-timetable-20261218-0905.csv');
  });
});
