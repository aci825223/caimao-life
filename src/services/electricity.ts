import {
  StaleSessionError,
  assertDomainEpoch,
  getDomainEpoch,
  readScopedCache,
  writeScopedCache,
} from '@/storage/cache';
import {
  loadCredentials,
  normalizeCredentialAccount,
  normalizeCredentialOrigin,
} from '@/storage/credentials';
import {
  getElectricityScope,
  getPreferences,
  loadElectricityAlertState,
  normalizeEndpointUrl,
  saveElectricityAlertState,
} from '@/storage/preferences';
import {
  buildCcbElectricityRequest,
  isCcbElectricityEndpoint,
  isCcbSessionToken,
  parseCcbElectricityResponse,
} from '@/utils/ccbElectricity';
import { addDays, monthKey, toDateKey } from '@/utils/date';
import {
  INITIAL_ELECTRICITY_ALERT_STATE,
  evaluateElectricityAlert,
  type ElectricityAlertConfig,
  type ElectricityAlertEvaluation,
} from '@/utils/electricityAlert';
import { buildDemoElectricity, demoDailySeries } from './demoData';
import { loggedFetch, sleep } from './http';
import type { ElectricityDay, ElectricityMeterReading, ElectricitySnapshot, ServiceProbeResult } from './types';

export type ElectricityErrorCode = 'config' | 'network' | 'parse' | 'validation';

export class ElectricityError extends Error {
  code: ElectricityErrorCode;
  constructor(message: string, code: ElectricityErrorCode = 'network') {
    super(message);
    this.name = 'ElectricityError';
    this.code = code;
  }
}

const SERIES_DAYS = 14;

const isDemo = (): boolean => getPreferences().demoMode;
const roomLabelFromPrefs = (): string => getPreferences().electricityRoomLabel;

// ── Pure-ish builders ────────────────────────────────────────────────────────

function round(value: number, digits = 1): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

/**
 * Recompute average usage & estimated remaining days from the 14-day series.
 * Returns `estimatedDays: null` ("数据不足") when usage or balance is unknown
 * — never a fake 999 / "30+ days" sentinel.
 */
export function computeElectricityMetrics(
  dailySeries: readonly ElectricityDay[],
  balanceKwh: number | null,
): { avgDailyKwh: number; estimatedDays: number | null } {
  const recent = dailySeries.slice(-SERIES_DAYS);
  const total = recent.reduce((sum, day) => sum + (Number.isFinite(day.kwh) ? Math.max(0, day.kwh) : 0), 0);
  const avg = recent.length > 0 ? total / recent.length : 0;
  const avgDailyKwh = round(avg, 2);
  if (avg <= 0 || balanceKwh === null || !Number.isFinite(balanceKwh)) {
    return { avgDailyKwh, estimatedDays: null };
  }
  return { avgDailyKwh, estimatedDays: round(Math.max(0, balanceKwh) / avg, 1) };
}

/** Build a zeroed 14-day snapshot (live mode, first manual entry). */
export function buildEmptyElectricitySnapshot(roomLabel: string, now: Date = new Date()): ElectricitySnapshot {
  const dailySeries: ElectricityDay[] = Array.from({ length: SERIES_DAYS }, (_, i) => ({
    date: toDateKey(addDays(now, i - (SERIES_DAYS - 1))),
    kwh: 0,
  }));
  return {
    roomLabel,
    balanceKwh: null,
    balanceUpdatedAt: null,
    monthlyUsedKwh: 0,
    monthlyLabel: monthKey(now),
    dailySeries,
    readings: [],
    avgDailyKwh: 0,
    estimatedDays: null,
    updatedAt: now.getTime(),
    source: isDemo() ? 'demo' : 'manual',
  };
}

/**
 * Normalise any series to exactly 14 consecutive days ending today (zero-filled
 * gaps). Duplicate dates are overwritten (last value wins) — NEVER summed, so
 * re-applying the same server payload is idempotent.
 */
function normalizeSeries(series: readonly ElectricityDay[], now: Date): ElectricityDay[] {
  const map = new Map<string, number>();
  for (const day of series) {
    if (!day || typeof day.date !== 'string') continue;
    const kwh = Number.isFinite(day.kwh) ? Math.max(0, day.kwh) : 0;
    map.set(day.date, round(kwh, 2));
  }
  return Array.from({ length: SERIES_DAYS }, (_, i) => {
    const date = toDateKey(addDays(now, i - (SERIES_DAYS - 1)));
    return { date, kwh: map.get(date) ?? 0 };
  });
}

function withMetrics(snapshot: Omit<ElectricitySnapshot, 'avgDailyKwh' | 'estimatedDays'>): ElectricitySnapshot {
  const metrics = computeElectricityMetrics(snapshot.dailySeries, snapshot.balanceKwh);
  return { ...snapshot, ...metrics };
}

interface ElectricityGuard {
  epoch: number;
  demo: boolean;
  scope: string;
}

async function captureElectricityGuard(): Promise<ElectricityGuard> {
  const epoch = getDomainEpoch('electricity');
  const demo = isDemo();
  const scope = await getElectricityScope();
  assertDomainEpoch('electricity', epoch);
  if (isDemo() !== demo) throw new StaleSessionError('electricity');
  return { epoch, demo, scope };
}

async function assertElectricityGuard(guard: ElectricityGuard): Promise<void> {
  assertDomainEpoch('electricity', guard.epoch);
  if (isDemo() !== guard.demo) throw new StaleSessionError('electricity');
  const currentScope = await getElectricityScope();
  if (currentScope !== guard.scope) throw new StaleSessionError('electricity');
}

// ── Alert evaluation with persisted per-band dedupe (scoped by mode + room) ──

async function runElectricityAlertScoped(
  snapshot: Pick<ElectricitySnapshot, 'balanceKwh' | 'estimatedDays'>,
  config: ElectricityAlertConfig | undefined,
  now: number,
  scope: string,
  guard?: ElectricityGuard,
): Promise<ElectricityAlertEvaluation> {
  if (guard) await assertElectricityGuard(guard);
  const prefs = getPreferences();
  const state = await loadElectricityAlertState(scope);
  const evaluation = evaluateElectricityAlert(
    { remainingKwh: snapshot.balanceKwh, estimatedDays: snapshot.estimatedDays },
    config ?? prefs.electricityAlert,
    state,
    now,
  );
  const changed =
    evaluation.nextState.lastBand !== state.lastBand ||
    evaluation.nextState.lastNotifiedBand !== state.lastNotifiedBand ||
    evaluation.nextState.lastNotifiedAt !== state.lastNotifiedAt;
  if (changed) {
    if (guard) await assertElectricityGuard(guard);
    await saveElectricityAlertState(evaluation.nextState, scope);
  }
  return evaluation;
}

export async function runElectricityAlert(
  snapshot: Pick<ElectricitySnapshot, 'balanceKwh' | 'estimatedDays'>,
  config?: ElectricityAlertConfig,
  now: number = Date.now(),
  scopeOverride?: string,
): Promise<ElectricityAlertEvaluation> {
  const scope = scopeOverride ?? (await getElectricityScope());
  return runElectricityAlertScoped(snapshot, config, now, scope);
}

/** Re-evaluate the current snapshot without mutating it (used after config changes). */
export async function checkElectricityAlertNow(): Promise<ElectricityAlertEvaluation | null> {
  const snapshot = await getLocalElectricity();
  if (!snapshot) return null;
  return runElectricityAlert(snapshot);
}

// ── Cache-first read (scoped by mode + room binding) ─────────────────────────

/** Apply month rollover + rolling 14-day window normalisation on every read. */
function normalizeSnapshotOnRead(snapshot: ElectricitySnapshot, now: Date): ElectricitySnapshot {
  const monthNow = monthKey(now);
  const series = normalizeSeries(Array.isArray(snapshot.dailySeries) ? snapshot.dailySeries : [], now);
  const sameMonth = snapshot.monthlyLabel === monthNow;
  const monthlyUsedKwh = sameMonth
    ? Math.max(0, Number.isFinite(snapshot.monthlyUsedKwh) ? snapshot.monthlyUsedKwh : 0)
    : 0;
  return withMetrics({
    ...snapshot,
    dailySeries: series,
    monthlyLabel: monthNow,
    monthlyUsedKwh,
  });
}

async function readSnapshotForScope(scope: string, now: Date): Promise<ElectricitySnapshot | null> {
  const snapshot = await readScopedCache<ElectricitySnapshot>('electricity:snapshot', scope);
  return snapshot ? normalizeSnapshotOnRead(snapshot, now) : null;
}

export async function getLocalElectricity(): Promise<ElectricitySnapshot | null> {
  const owner = await getElectricityScope();
  const snapshot = await readScopedCache<ElectricitySnapshot>('electricity:snapshot', owner);
  if (!snapshot) return null;
  return normalizeSnapshotOnRead(snapshot, new Date());
}

/**
 * Cache-first read for the glance screen: in demo mode the first visit seeds
 * the mirror with the demo snapshot so manual edits start from real figures.
 */
export async function ensureLocalElectricity(): Promise<ElectricitySnapshot | null> {
  const guard = await captureElectricityGuard();
  const cached = await readSnapshotForScope(guard.scope, new Date());
  await assertElectricityGuard(guard);
  if (cached) return cached;
  if (guard.demo) {
    const snapshot = buildDemoElectricity(new Date());
    await assertElectricityGuard(guard);
    return saveElectricity(snapshot, guard.scope);
  }
  return null;
}

async function saveElectricity(snapshot: ElectricitySnapshot, scope?: string): Promise<ElectricitySnapshot> {
  const owner = scope ?? (await getElectricityScope());
  await writeScopedCache('electricity:snapshot', owner, snapshot);
  return snapshot;
}

async function baselineSnapshot(now: Date, scope: string, demo: boolean): Promise<ElectricitySnapshot> {
  const existing = await readSnapshotForScope(scope, now);
  if (existing) return existing;
  if (demo) return buildDemoElectricity(now);
  return buildEmptyElectricitySnapshot(roomLabelFromPrefs(), now);
}

// ── Channel B: quick manual entry ────────────────────────────────────────────

export interface ElectricityUpdateResult {
  snapshot: ElectricitySnapshot;
  alert: ElectricityAlertEvaluation;
}

export function validateElectricityNumber(raw: string, label: string, allowZero = true): number {
  const value = Number(raw.trim().replace(/[，,\s]/g, ''));
  if (!raw.trim() || !Number.isFinite(value)) throw new ElectricityError(`请输入有效的${label}`, 'validation');
  if (value < 0) throw new ElectricityError(`${label}不能为负数`, 'validation');
  if (!allowZero && value === 0) throw new ElectricityError(`${label}必须大于 0`, 'validation');
  if (value > 100000) throw new ElectricityError(`${label}数值过大，请检查是否输错`, 'validation');
  return round(value, 2);
}

/** Record current remaining balance (kWh) copied from the WeChat mini-program. */
export async function recordManualBalance(rawBalance: string | number, roomLabel?: string): Promise<ElectricityUpdateResult> {
  const balance = typeof rawBalance === 'number' ? round(Math.max(0, rawBalance), 2) : validateElectricityNumber(rawBalance, '电费余额');
  const now = new Date();
  const guard = await captureElectricityGuard();
  const base = await baselineSnapshot(now, guard.scope, guard.demo);
  const monthNow = monthKey(now);
  const series = normalizeSeries(base.dailySeries, now);
  let monthly = base.monthlyLabel === monthNow ? base.monthlyUsedKwh : 0;

  // Balance decreased with no meter readings to derive usage from → infer today's usage delta.
  if (base.balanceKwh !== null && base.readings.length === 0 && balance < base.balanceKwh) {
    const delta = round(base.balanceKwh - balance, 2);
    const todayIdx = series.length - 1;
    if (todayIdx >= 0) series[todayIdx] = { ...series[todayIdx], kwh: round(series[todayIdx].kwh + delta, 2) };
    monthly = round(monthly + delta, 2);
  }

  const snapshot = withMetrics({
    ...base,
    roomLabel: roomLabel?.trim() || base.roomLabel || roomLabelFromPrefs(),
    balanceKwh: balance,
    balanceUpdatedAt: now.getTime(),
    monthlyUsedKwh: monthly,
    monthlyLabel: monthNow,
    dailySeries: series,
    updatedAt: now.getTime(),
    source: guard.demo ? 'demo' : 'manual',
  });
  await assertElectricityGuard(guard);
  await saveElectricity(snapshot, guard.scope);
  const alert = await runElectricityAlertScoped(snapshot, undefined, now.getTime(), guard.scope, guard);
  return { snapshot, alert };
}

export interface MeterReadingResult extends ElectricityUpdateResult {
  delta: number;
}

/**
 * Record the cumulative meter reading; delta is added to today's usage.
 * First-ever reading only records the baseline — it never fabricates a zero
 * balance and never triggers a critical alert.
 */
export async function recordMeterReading(rawReading: string | number, roomLabel?: string): Promise<MeterReadingResult> {
  const reading = typeof rawReading === 'number' ? round(rawReading, 2) : validateElectricityNumber(rawReading, '电表读数');
  const now = new Date();
  const today = toDateKey(now);
  const guard = await captureElectricityGuard();
  const base = await baselineSnapshot(now, guard.scope, guard.demo);
  const series = normalizeSeries(base.dailySeries, now);
  const readings: ElectricityMeterReading[] = [...base.readings];
  const last = readings[readings.length - 1];

  let delta = 0;
  if (last) {
    delta = reading >= last.reading ? reading - last.reading : reading; // negative jump = new meter cycle
  }
  delta = round(Math.max(0, delta), 2);

  if (delta > 0) {
    const todayEntry = series[series.length - 1];
    series[series.length - 1] = { ...todayEntry, kwh: round(todayEntry.kwh + delta, 2) };
  }

  const sameDayLast = last && last.date === today;
  if (sameDayLast) {
    readings[readings.length - 1] = { date: today, reading };
  } else {
    readings.push({ date: today, reading });
  }

  // New calendar month → reset monthly usage to this delta only.
  const monthChanged = base.monthlyLabel !== monthKey(now);
  const monthlyUsedKwh = round(monthChanged ? delta : base.monthlyUsedKwh + delta, 2);

  const snapshot = withMetrics({
    ...base,
    roomLabel: roomLabel?.trim() || base.roomLabel || roomLabelFromPrefs(),
    // balanceKwh stays null when no balance was ever recorded (never fabricate 0).
    monthlyUsedKwh,
    monthlyLabel: monthKey(now),
    dailySeries: series,
    readings: readings.slice(-30),
    updatedAt: now.getTime(),
    source: guard.demo ? 'demo' : 'manual',
  });
  await assertElectricityGuard(guard);
  await saveElectricity(snapshot, guard.scope);
  const alert = await runElectricityAlertScoped(snapshot, undefined, now.getTime(), guard.scope, guard);
  return { snapshot, alert, delta };
}

// ── Channel A: mini-program endpoint sync ────────────────────────────────────

function numberFromAliases(source: Record<string, unknown>, aliases: readonly string[]): number | null {
  for (const key of aliases) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

/**
 * Flexible parser for mini-program endpoint payloads. Accepts flat JSON such as
 * { balanceKwh | balance | remaining, reading, monthUsed, daily: [{date,kwh}] }
 * or { data: { ... } } / { result: { ... } } wrappers.
 *
 * Idempotency guarantees:
 *  - daily usage records returned by the server REPLACE (never sum) base days
 *    with the same date;
 *  - a meter reading identical to the last recorded reading produces zero
 *    delta, so re-syncing the same payload never double counts usage.
 */
export function parseElectricityPayload(
  payload: unknown,
  base: ElectricitySnapshot,
  now: Date = new Date(),
): ElectricitySnapshot | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const nested = (root.data ?? root.result ?? root.payload) as Record<string, unknown> | undefined;
  const source = nested && typeof nested === 'object' ? { ...root, ...nested } : root;

  const balance = numberFromAliases(source, [
    'balanceKwh',
    'balance_kwh',
    'balance',
    'remainingKwh',
    'remaining_kwh',
    'remaining',
    'surplus',
    'residual',
    'leftKwh',
    'bal',
    'merterage',
  ]);
  const ccbSurplusFallback =
    balance === null && Array.isArray(source.surplusList) && source.surplusList.length > 0
      ? (() => {
          const parsed = parseCcbElectricityResponse(payload);
          // Never fall back to balanceAmount: currency is not kWh.
          if (parsed.ok) return parsed.result.balanceKwh;
          return null;
        })()
      : null;
  const resolvedBalance = balance ?? ccbSurplusFallback;
  const reading = numberFromAliases(source, ['reading', 'meterReading', 'meter_reading', 'meter', 'totalReading']);
  const monthlyUsed = numberFromAliases(source, ['monthlyUsedKwh', 'monthlyUsed', 'month_used', 'monthUsed', 'usedKwh']);
  const dailyRaw = Array.isArray(source.daily) ? source.daily : Array.isArray(source.dailySeries) ? source.dailySeries : null;

  if (resolvedBalance === null && reading === null && !dailyRaw) return null;

  const today = toDateKey(now);
  const parsedDaily: ElectricityDay[] = [];
  if (dailyRaw) {
    for (const item of dailyRaw) {
      if (typeof item === 'number') continue;
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const date = typeof rec.date === 'string' ? rec.date.slice(0, 10) : null;
        const kwh = numberFromAliases(rec, ['kwh', 'usage', 'used', 'value']);
        if (date && kwh !== null) parsedDaily.push({ date, kwh });
      }
    }
  }
  // Base days first, then server days overwrite matching dates (never summed).
  const series = normalizeSeries([...base.dailySeries, ...parsedDaily], now);
  const todayFromServer = parsedDaily.some((day) => day.date === today);

  let readings = [...base.readings];
  let delta = 0;
  if (reading !== null) {
    const last = readings[readings.length - 1];
    const isNewReading = !last || last.reading !== reading;
    if (isNewReading) {
      delta = last ? (reading >= last.reading ? reading - last.reading : reading) : 0;
      delta = round(Math.max(0, delta), 2);
      // Only add the explicit new-reading delta when the server did not already
      // provide today's authoritative daily usage record.
      if (delta > 0 && !todayFromServer) {
        const idx = series.findIndex((d) => d.date === today);
        if (idx >= 0) series[idx] = { ...series[idx], kwh: round(series[idx].kwh + delta, 2) };
      }
      readings =
        last && last.date === today
          ? [...readings.slice(0, -1), { date: last.date, reading }]
          : [...readings, { date: today, reading }];
    }
  }

  // If balance dropped since last snapshot and neither server daily data nor meter
  // readings were provided (e.g. CCB 校园e码通 YJF004 balance-only snapshots), infer
  // today's usage delta idempotently (identical balance produces 0 delta).
  let balanceDropDelta = 0;
  if (
    resolvedBalance !== null &&
    reading === null &&
    !todayFromServer &&
    base.balanceKwh !== null &&
    resolvedBalance < base.balanceKwh
  ) {
    balanceDropDelta = round(base.balanceKwh - resolvedBalance, 2);
    const idx = series.findIndex((d) => d.date === today);
    if (idx >= 0 && balanceDropDelta > 0) {
      series[idx] = { ...series[idx], kwh: round(series[idx].kwh + balanceDropDelta, 2) };
    }
  }

  const effectiveDelta = delta > 0 ? delta : balanceDropDelta;
  const monthNow = monthKey(now);
  const baseMonthly = base.monthlyLabel === monthNow ? base.monthlyUsedKwh : 0;
  let nextMonthly: number;
  if (monthlyUsed !== null) {
    nextMonthly = round(Math.max(0, monthlyUsed), 2);
  } else if (base.monthlyLabel !== monthNow) {
    // Crossed into a new month → reset monthly usage to this delta only.
    nextMonthly = round(Math.max(0, effectiveDelta), 2);
  } else {
    nextMonthly = round(baseMonthly + effectiveDelta, 2);
  }

  const nextBalance = resolvedBalance !== null ? round(Math.max(0, resolvedBalance), 2) : base.balanceKwh;
  const snapshot = withMetrics({
    ...base,
    balanceKwh: nextBalance,
    balanceUpdatedAt: resolvedBalance !== null ? now.getTime() : base.balanceUpdatedAt,
    monthlyUsedKwh: nextMonthly,
    monthlyLabel: monthNow,
    dailySeries: series,
    readings: readings.slice(-30),
    updatedAt: now.getTime(),
    source: 'endpoint',
  });
  return snapshot;
}

export async function syncElectricityFromEndpoint(): Promise<ElectricityUpdateResult> {
  const now = new Date();
  // Capture epoch + mode + scope BEFORE any async work (including demo sync).
  const guard = await captureElectricityGuard();
  if (guard.demo) {
    await sleep(300);
    await assertElectricityGuard(guard);
    const fresh = buildDemoElectricity(now);
    const base = (await readSnapshotForScope(guard.scope, now)) ?? fresh;
    const snapshot = withMetrics({
      ...fresh,
      roomLabel: base.roomLabel || fresh.roomLabel,
      dailySeries: demoDailySeries(now),
    });
    await assertElectricityGuard(guard);
    await saveElectricity(snapshot, guard.scope);
    const alert = await runElectricityAlertScoped(snapshot, undefined, now.getTime(), guard.scope, guard);
    return { snapshot, alert };
  }

  const creds = await loadCredentials('electricity');
  const rawEndpoint = (creds?.endpoint ?? '').trim();
  const endpoint = normalizeEndpointUrl(rawEndpoint);
  const token = creds?.token?.trim() ?? '';
  if (!endpoint || !token) {
    throw new ElectricityError('请先在「设置 → 宿舍电费」中配置小程序同步 Endpoint 与 Token，或使用快捷记录', 'config');
  }
  const isCcb = isCcbElectricityEndpoint(endpoint);
  // A CCB session token must only ever be sent to the exact CCB HTTPS endpoint,
  // even if the user edited/re-saved credentials to a generic endpoint.
  if (isCcbSessionToken(token) && !(isCcb && isCcbElectricityEndpoint(rawEndpoint))) {
    throw new ElectricityError(
      '建行校园e码通凭据仅允许发送到指定建行 HTTPS 端点，请重新粘贴 cURL 或改用快捷记录',
      'config',
    );
  }
  const origin = normalizeCredentialOrigin(endpoint);
  const storedOrigin = (creds?.origin ?? '').trim().toLowerCase();
  const storedEndpoint = normalizeEndpointUrl(creds?.endpoint ?? '');
  if (!origin || !storedOrigin || storedOrigin !== origin || !storedEndpoint || storedEndpoint !== endpoint) {
    throw new ElectricityError('电费同步凭据与当前 Endpoint 不匹配，请重新输入 Token 保存后再同步', 'config');
  }

  const base = await baselineSnapshot(now, guard.scope, guard.demo);
  let response;
  try {
    if (isCcb) {
      const ccbReq = buildCcbElectricityRequest(endpoint, token, creds?.roomBind ?? '');
      response = await loggedFetch(endpoint, {
        method: 'POST',
        service: 'electricity',
        headers: ccbReq.headers,
        body: ccbReq.body,
        timeoutMs: 9000,
        note: 'sync-ccb-yjf004',
        redirect: 'error',
      });
    } else {
      response = await loggedFetch(endpoint, {
        method: 'POST',
        service: 'electricity',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token, room: creds?.roomBind ?? '', roomLabel: base.roomLabel }),
        timeoutMs: 9000,
        note: 'sync-electricity',
        redirect: 'error',
      });
    }
  } catch {
    throw new ElectricityError('电费同步接口连接失败，请检查 Endpoint 或稍后重试', 'network');
  }
  if (!response.ok) throw new ElectricityError(`电费同步接口返回 HTTP ${response.status}`, 'network');

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ElectricityError('电费同步接口返回的不是有效 JSON', 'parse');
  }
  let normalizedPayload: unknown = payload;
  if (isCcb) {
    const parsedCcb = parseCcbElectricityResponse(payload);
    if (!parsedCcb.ok) {
      throw new ElectricityError(
        parsedCcb.sessionExpired
          ? `${parsedCcb.errorMessage}（建行校园e码通会话已过期，请重新粘贴 cURL 或改用快捷记录）`
          : parsedCcb.errorMessage,
        'parse',
      );
    }
    const primaryValue = parsedCcb.result.balanceKwh;
    if (primaryValue === null) {
      throw new ElectricityError(
        parsedCcb.result.balanceAmount !== null
          ? '校园e码通仅返回余额金额（元），未返回剩余电量数值，请改用快捷记录'
          : '校园e码通未返回剩余电量数值，请改用快捷记录',
        'parse',
      );
    }
    normalizedPayload = { balanceKwh: primaryValue };
  }
  const snapshot = parseElectricityPayload(normalizedPayload, base, now);
  if (!snapshot) {
    throw new ElectricityError('同步返回的数据格式无法识别，请改用快捷记录', 'parse');
  }
  await assertElectricityGuard(guard);
  await saveElectricity(snapshot, guard.scope);
  const alert = await runElectricityAlertScoped(snapshot, undefined, now.getTime(), guard.scope, guard);
  return { snapshot, alert };
}

export interface ElectricityProbeInput {
  endpoint?: string;
  token?: string;
  roomBind?: string;
}

/**
 * Probe the electricity endpoint. NEVER attaches a stored token to an unsaved
 * URL / changed room binding: the stored token is only used when the exact
 * normalized endpoint matches the saved bound origin and room binding, or when
 * the user explicitly typed a token for this test.
 */
export async function probeElectricityEndpoint(
  input?: string | ElectricityProbeInput,
): Promise<ServiceProbeResult> {
  if (isDemo()) {
    await sleep(150);
    return { ok: true, latencyMs: 16, message: '演示模式：电费同步接口在演示模式下返回示例读数' };
  }
  const creds = await loadCredentials('electricity');
  const override: ElectricityProbeInput = typeof input === 'string' ? { endpoint: input } : input ?? {};
  const rawEndpoint = (override.endpoint ?? creds?.endpoint ?? '').trim();
  if (!rawEndpoint) {
    return { ok: false, message: '尚未配置 Endpoint 或 Token，无法测试自动同步通道' };
  }
  const endpoint = normalizeEndpointUrl(rawEndpoint);
  if (!endpoint) {
    return { ok: false, message: '同步 Endpoint 地址格式不正确' };
  }
  const origin = normalizeCredentialOrigin(endpoint);
  if (!origin) {
    return { ok: false, message: '同步 Endpoint 地址格式不正确' };
  }
  // Compare the FULL normalised endpoint (origin + pathname + search), the
  // stored bound origin AND roomBind. Legacy credentials without an explicit
  // bound endpoint never reuse the stored token.
  const savedEndpoint = normalizeEndpointUrl(creds?.endpoint ?? '');
  const savedOrigin = savedEndpoint ? normalizeCredentialOrigin(savedEndpoint) : '';
  const storedBoundOrigin = (creds?.origin ?? '').trim().toLowerCase();
  const probeRoomBind = override.roomBind !== undefined ? override.roomBind.trim() : (creds?.roomBind ?? '');
  const sameBinding =
    Boolean(creds?.token) &&
    savedEndpoint !== '' &&
    savedOrigin !== '' &&
    storedBoundOrigin === savedOrigin &&
    savedEndpoint === endpoint &&
    savedOrigin === origin &&
    normalizeCredentialAccount(creds?.roomBind ?? '') === normalizeCredentialAccount(probeRoomBind);
  const typedToken = (override.token ?? '').trim();
  const token = typedToken || (sameBinding ? (creds?.token ?? '') : '');
  const isCcb = isCcbElectricityEndpoint(endpoint);
  const endpointIsExactCcb = isCcb && isCcbElectricityEndpoint(rawEndpoint);
  const hasCcbCredential = isCcbSessionToken(token) || isCcbSessionToken(creds?.token);
  if (hasCcbCredential && !endpointIsExactCcb) {
    return {
      ok: false,
      message: '建行校园e码通凭据仅允许发送到指定建行 HTTPS 端点，已阻止向当前 Endpoint 发送',
    };
  }
  const started = Date.now();
  try {
    let response;
    if (isCcb) {
      const ccbReq = buildCcbElectricityRequest(endpoint, token, probeRoomBind);
      response = await loggedFetch(endpoint, {
        method: 'POST',
        service: 'electricity',
        headers: ccbReq.headers,
        body: ccbReq.body,
        timeoutMs: 7000,
        note: 'probe-ccb-yjf004',
        redirect: 'error',
      });
    } else {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      response = await loggedFetch(endpoint, {
        method: 'POST',
        service: 'electricity',
        headers,
        body: JSON.stringify(token ? { token, ping: true, room: probeRoomBind } : { ping: true, room: probeRoomBind }),
        timeoutMs: 6000,
        note: 'probe',
        redirect: 'error',
      });
    }
    const latencyMs = Date.now() - started;
    if (!token) {
      return {
        ok: false,
        latencyMs,
        status: response.status,
        message: response.ok
          ? `Endpoint 可访问（${latencyMs} ms），但本次未附带 Token；如需鉴权测试请输入 Token`
          : `Endpoint 返回 HTTP ${response.status}（未附带已保存 Token，未向未保存地址发送凭据）`,
      };
    }
    if (isCcb && response.ok) {
      try {
        const json = await response.json();
        const parsed = parseCcbElectricityResponse(json);
        if (!parsed.ok) {
          return {
            ok: false,
            latencyMs,
            status: response.status,
            message: parsed.sessionExpired
              ? `校园e码通会话已失效（${parsed.errorMessage}），请重新抓包粘贴 cURL`
              : parsed.errorMessage,
          };
        }
        const val = parsed.result.balanceKwh;
        const amt = parsed.result.balanceAmount;
        const summary =
          val !== null
            ? `当前剩余 ${val} ${parsed.result.unitLabel || '度'}`
            : amt !== null
              ? `当前余额 ${amt} 元`
              : '返回结构正常';
        return {
          ok: true,
          latencyMs,
          status: response.status,
          message: `已连通建行校园e码通（${latencyMs} ms）· ${summary}`,
        };
      } catch {
        return {
          ok: false,
          latencyMs,
          status: response.status,
          message: '校园e码通响应不是有效 JSON，会话可能已过期',
        };
      }
    }
    return {
      ok: response.ok,
      latencyMs,
      status: response.status,
      message: response.ok ? `电费同步接口可访问（${latencyMs} ms）` : `电费同步接口返回 HTTP ${response.status}`,
    };
  } catch {
    return { ok: false, latencyMs: Date.now() - started, message: '电费同步接口不可访问，请检查 Endpoint 与网络' };
  }
}

/** Reset dedupe state (Settings → 清除预警记录). Scoped to the current mode + room. */
export async function resetElectricityAlertDedupe(): Promise<void> {
  const scope = await getElectricityScope();
  await saveElectricityAlertState({ ...INITIAL_ELECTRICITY_ALERT_STATE }, scope);
}
