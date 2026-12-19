/**
 * Low-electricity alert engine (kemaolife-style):
 *  - evaluate by remaining kWh OR estimated remaining days;
 *  - two bands: warning & critical;
 *  - dedupe reminders per band (same band never re-notifies);
 *  - automatically reset when the balance recovers to "ok", so a later drop
 *    notifies again.
 */

export type ElectricityAlertMetric = 'kwh' | 'days';
export type ElectricityAlertBand = 'ok' | 'warning' | 'critical';

export interface ElectricityAlertConfig {
  enabled: boolean;
  metric: ElectricityAlertMetric;
  warningKwh: number;
  criticalKwh: number;
  warningDays: number;
  criticalDays: number;
}

export const DEFAULT_ELECTRICITY_ALERT_CONFIG: ElectricityAlertConfig = {
  enabled: true,
  metric: 'kwh',
  warningKwh: 12,
  criticalKwh: 6,
  warningDays: 3,
  criticalDays: 1,
};

export interface ElectricityAlertState {
  lastBand: ElectricityAlertBand;
  lastNotifiedBand: ElectricityAlertBand | null;
  lastNotifiedAt: number | null;
}

export const INITIAL_ELECTRICITY_ALERT_STATE: ElectricityAlertState = {
  lastBand: 'ok',
  lastNotifiedBand: null,
  lastNotifiedAt: null,
};

export interface ElectricityReadingInput {
  remainingKwh?: number | null;
  estimatedDays?: number | null;
}

export interface ElectricityAlertEvaluation {
  band: ElectricityAlertBand;
  /** False when the chosen metric has no known reading (null/undefined/NaN). */
  known: boolean;
  metric: ElectricityAlertMetric;
  value: number | null;
  warningThreshold: number;
  criticalThreshold: number;
  shouldNotify: boolean;
  /** True when a previous reminder state returned to "ok". */
  recovered: boolean;
  title: string | null;
  message: string | null;
  nextState: ElectricityAlertState;
}

export function getAlertThresholds(config: ElectricityAlertConfig): {
  warning: number;
  critical: number;
  unit: string;
} {
  const raw =
    config.metric === 'days'
      ? { warning: config.warningDays, critical: config.criticalDays }
      : { warning: config.warningKwh, critical: config.criticalKwh };
  const warning = Math.max(0, Math.max(raw.warning, raw.critical));
  const critical = Math.max(0, Math.min(raw.warning, raw.critical));
  return { warning, critical, unit: config.metric === 'days' ? '天' : '度' };
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function evaluateElectricityAlert(
  reading: ElectricityReadingInput,
  config: ElectricityAlertConfig,
  prevState: ElectricityAlertState = INITIAL_ELECTRICITY_ALERT_STATE,
  now: number = Date.now(),
): ElectricityAlertEvaluation {
  const { warning, critical, unit } = getAlertThresholds(config);
  const rawValue = config.metric === 'days' ? reading.estimatedDays : reading.remainingKwh;
  const value = typeof rawValue === 'number' && Number.isFinite(rawValue) ? rawValue : null;

  const base = {
    metric: config.metric,
    value,
    warningThreshold: warning,
    criticalThreshold: critical,
  };

  // Unknown reading: stay quiet and keep the dedupe state untouched.
  if (value === null) {
    return {
      ...base,
      band: 'ok',
      known: false,
      shouldNotify: false,
      recovered: false,
      title: null,
      message: null,
      nextState: prevState,
    };
  }

  const band: ElectricityAlertBand =
    value <= critical ? 'critical' : value <= warning ? 'warning' : 'ok';

  if (band === 'ok') {
    return {
      ...base,
      band,
      known: true,
      shouldNotify: false,
      recovered: prevState.lastBand !== 'ok' || prevState.lastNotifiedBand !== null,
      title: null,
      message: null,
      nextState: {
        lastBand: 'ok',
        lastNotifiedBand: null,
        lastNotifiedAt: prevState.lastNotifiedAt,
      },
    };
  }

  // Alerts switched off: never notify, and forget the notified band so that
  // re-enabling the switch while still low notifies once.
  if (!config.enabled) {
    return {
      ...base,
      band,
      known: true,
      shouldNotify: false,
      recovered: false,
      title: null,
      message: null,
      nextState: { lastBand: band, lastNotifiedBand: null, lastNotifiedAt: prevState.lastNotifiedAt },
    };
  }

  const shouldNotify = prevState.lastNotifiedBand !== band;
  const title = band === 'critical' ? '电费即将用尽' : '电费余额偏低';
  const message =
    config.metric === 'days'
      ? `预计仅可用 ${formatNumber(value)} 天（${critical} 天以下为紧急）`
      : `剩余 ${formatNumber(value)} ${unit}，${band === 'critical' ? '已低于紧急线' : '低于预警线'} ${band === 'critical' ? critical : warning} ${unit}`;

  return {
    ...base,
    band,
    known: true,
    shouldNotify,
    recovered: false,
    title,
    message,
    nextState: {
      lastBand: band,
      lastNotifiedBand: band,
      lastNotifiedAt: shouldNotify ? now : prevState.lastNotifiedAt,
    },
  };
}

export function alertBandTone(band: ElectricityAlertBand): 'success' | 'warning' | 'danger' {
  return band === 'critical' ? 'danger' : band === 'warning' ? 'warning' : 'success';
}

export function alertBandLabel(band: ElectricityAlertBand): string {
  return band === 'critical' ? '紧急' : band === 'warning' ? '偏低' : '充足';
}
