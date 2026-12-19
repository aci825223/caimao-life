import type { CourseSession } from './timetableLayout';

/**
 * WakeUp-compatible timetable CSV serializer (official template:
 * https://wakeup.fun/doc/import_from_csv.html).
 * Pure local snapshot → string; performs zero network calls.
 *
 * Columns: 课程名称,星期,开始节数,结束节数,老师,地点,周数
 *  - 星期: 1 (周一) … 7 (周日)
 *  - 老师 / 地点: empty values serialize as "无"
 *  - 周数: "1-16" / "1-5单" / "2-10双" / disjoint segments joined by "、"
 *    e.g. "1-5单、8-12"
 */

export const WAKEUP_CSV_HEADERS = [
  '课程名称',
  '星期',
  '开始节数',
  '结束节数',
  '老师',
  '地点',
  '周数',
] as const;

export const WAKEUP_EMPTY_FIELD = '无';

export interface WakeUpCsvOptions {
  /** UTF-8 BOM so Excel opens Chinese columns correctly. Default true. */
  includeBom?: boolean;
  /** Default CRLF (RFC 4180). */
  lineEnding?: '\r\n' | '\n';
  /** Used when a session has an empty week list. Default 20. */
  totalWeeks?: number;
}

/** RFC 4180 field escaping. */
export function escapeCsvField(value: string | number | null | undefined): string {
  const text = value == null ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function wakeUpTextField(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  return text ? text : WAKEUP_EMPTY_FIELD;
}

/**
 * Format weeks using the official WakeUp syntax:
 *  - consecutive runs: "1-16" (or single week "3")
 *  - complete odd / even runs (step 2): "1-5单" / "2-10双"
 *  - disjoint segments separated by Chinese ideographic comma "、":
 *    e.g. [1,3,5,8,9,10,11,12] → "1-5单、8-12"
 */
export function formatWakeUpWeeks(weeks: number[], totalWeeks: number = 20): string {
  const sorted = [...new Set(weeks)].filter((w) => Number.isInteger(w) && w > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return `1-${totalWeeks}`;

  const segments: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    const start = sorted[i];
    if (i + 1 >= sorted.length) {
      segments.push(String(start));
      break;
    }
    const second = sorted[i + 1];
    const step = second - start;
    if (step === 1) {
      let end = second;
      let j = i + 2;
      while (j < sorted.length && sorted[j] === end + 1) {
        end = sorted[j];
        j += 1;
      }
      segments.push(end === start ? String(start) : `${start}-${end}`);
      i = j;
      continue;
    }
    if (step === 2) {
      let end = second;
      let j = i + 2;
      while (j < sorted.length && sorted[j] === end + 2) {
        end = sorted[j];
        j += 1;
      }
      const parity = start % 2 === 1 ? '单' : '双';
      segments.push(`${start}-${end}${parity}`);
      i = j;
      continue;
    }
    segments.push(String(start));
    i += 1;
  }

  return segments.join('、');
}

export function serializeWakeUpCsv(
  sessions: readonly CourseSession[],
  options: WakeUpCsvOptions = {},
): string {
  const { includeBom = true, lineEnding = '\r\n', totalWeeks = 20 } = options;
  const sorted = [...sessions].sort(
    (a, b) =>
      a.weekday - b.weekday ||
      a.startPeriod - b.startPeriod ||
      a.endPeriod - b.endPeriod ||
      a.name.localeCompare(b.name, 'zh-Hans-CN') ||
      a.id.localeCompare(b.id),
  );

  const lines: string[] = [WAKEUP_CSV_HEADERS.map(escapeCsvField).join(',')];
  for (const s of sorted) {
    lines.push(
      [
        escapeCsvField(s.name),
        escapeCsvField(s.weekday),
        escapeCsvField(s.startPeriod),
        escapeCsvField(s.endPeriod),
        escapeCsvField(wakeUpTextField(s.teacher)),
        escapeCsvField(wakeUpTextField(s.room)),
        escapeCsvField(formatWakeUpWeeks(s.weeks, totalWeeks)),
      ].join(','),
    );
  }

  const body = lines.join(lineEnding) + lineEnding;
  return includeBom ? `\uFEFF${body}` : body;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function buildWakeUpCsvFilename(date: Date = new Date()): string {
  const stamp = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(
    date.getHours(),
  )}${pad2(date.getMinutes())}`;
  return `caimao-wakeup-timetable-${stamp}.csv`;
}
