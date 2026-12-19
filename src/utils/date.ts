/** Local-time date helpers (no external date library). */

export const WEEKDAY_CN = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60000);
}

/** Monday-based start of the ISO week. */
export function startOfWeekMonday(date: Date): Date {
  const d = startOfDay(date);
  const day = d.getDay(); // 0 = Sunday
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(d, diff);
}

/** Local calendar key YYYY-MM-DD. */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Whole-day difference (b - a) in local calendar days. */
export function diffInDays(a: Date, b: Date): number {
  const ms = startOfDay(b).getTime() - startOfDay(a).getTime();
  return Math.round(ms / 86400000);
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function minutesOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

export function formatHM(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatHMS(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** "12月18日" */
export function formatMonthDay(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** "12月18日 星期五" */
export function formatDateFull(date: Date): string {
  return `${formatMonthDay(date)} ${WEEKDAY_CN[date.getDay()]}`;
}

/** "2025-2026 学年 第 2 学期" style academic year label for a date. */
export function academicYearLabel(date: Date): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  // Sep–Jan belongs to the autumn term of year y; Feb–Aug to spring of y-1/y.
  if (m >= 9) return `${y}-${y + 1} 学年 第 1 学期`;
  if (m === 1) return `${y - 1}-${y} 学年 第 1 学期`;
  return `${y - 1}-${y} 学年 第 2 学期`;
}

/** Friendly relative day label for due dates. */
export function describeDueDate(dueKey: string, now: Date): { text: string; days: number; overdue: boolean } {
  const due = parseDateKey(dueKey);
  const days = diffInDays(startOfDay(now), due);
  if (days < 0) return { text: `已逾期 ${Math.abs(days)} 天`, days, overdue: true };
  if (days === 0) return { text: '今天到期', days, overdue: false };
  if (days === 1) return { text: '明天到期', days, overdue: false };
  return { text: `还剩 ${days} 天`, days, overdue: false };
}

/** Short relative timestamp for sync captions: "刚刚 / 5 分钟前 / 今天 08:12 / 12月17日 21:04". */
export function formatSyncTime(timestamp: number, now: Date = new Date()): string {
  const then = new Date(timestamp);
  const diffMs = now.getTime() - timestamp;
  if (diffMs < 0 || diffMs < 45 * 1000) return '刚刚';
  if (diffMs < 60 * 60 * 1000) return `${Math.max(1, Math.round(diffMs / 60000))} 分钟前`;
  if (isSameDay(then, now)) return `今天 ${formatHM(then)}`;
  const yesterday = addDays(now, -1);
  if (isSameDay(then, yesterday)) return `昨天 ${formatHM(then)}`;
  return `${formatMonthDay(then)} ${formatHM(then)}`;
}

/** "2026-12" label for the current month. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function formatNumber(value: number, digits: number = 1): string {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

/** Trim trailing ".0" for clean integer-ish display: 42.0 → "42", 42.8 → "42.8". */
export function trimNumber(value: number, digits: number = 1): string {
  if (!Number.isFinite(value)) return '—';
  const fixed = value.toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}
