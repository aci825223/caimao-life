import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import {
  ArrowRight,
  BookOpen,
  Copy,
  Info,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react-native';
import { CourseDetailSheet } from '@/components/CourseDetailSheet';
import { DawnHaze } from '@/components/DawnHaze';
import { useToast } from '@/components/DynamicPillToast';
import { EnergyRulerChart } from '@/components/EnergyRulerChart';
import { RatchetRefreshControl } from '@/components/RatchetRefreshControl';
import { RollingFigure } from '@/components/RollingFigure';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import {
  Badge,
  Card,
  Divider,
  EmptyState,
  InfoNote,
  KeyValueRow,
  Masthead,
  PillButton,
  SegmentedControl,
  TabPage,
  TextField,
} from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { computeCurrentWeek, getLocalTimetable } from '@/services/academic';
import {
  CAMPUS_WIFI_SSID,
  isPortalTrusted,
  isTargetCampusSsid,
  login as campusLogin,
  logout as campusLogout,
  probeStatus,
  relogin as campusRelogin,
  resolveCampusPortalLaunchUrl,
  trustPortalOrigin,
} from '@/services/campusNet';
import {
  ElectricityError,
  ensureLocalElectricity,
  recordManualBalance,
  recordMeterReading,
  syncElectricityFromEndpoint,
  type ElectricityUpdateResult,
} from '@/services/electricity';
import type {
  CampusNetSession,
  ElectricitySnapshot,
  TimetableSnapshot,
} from '@/services/types';
import { getCredentialSummary, type CredentialSummary } from '@/storage/credentials';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import { getCourseColor } from '@/utils/courseColors';
import {
  formatDateFull,
  formatHM,
  formatHMS,
  formatMonthDay,
  formatSyncTime,
  minutesOfDay,
  parseDateKey,
  trimNumber,
} from '@/utils/date';
import {
  alertBandLabel,
  alertBandTone,
  evaluateElectricityAlert,
  getAlertThresholds,
  INITIAL_ELECTRICITY_ALERT_STATE,
} from '@/utils/electricityAlert';
import {
  WEEKDAY_FULL,
  classifyDaySessions,
  findNextSession,
  formatRoomForDisplay,
  periodStartMinutes,
  sessionTimeLabel,
  sessionsForDay,
  weekdayFromDate,
  type CourseSession,
  type Weekday,
} from '@/utils/timetableLayout';
import type { ParsedPortal } from '@/utils/campusNetParser';

function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function portalCopyText(portal: ParsedPortal): string {
  return [
    `门户地址：${portal.portalUrl}`,
    `本机 IP：${portal.userIp ?? '—'}`,
    `MAC：${portal.mac ?? '—'}`,
    `VLAN：${portal.vlan ?? '—'}`,
    `BRAS IP：${portal.brasIp ?? '—'}`,
    `BRAS 名称：${portal.brasName ?? '—'}`,
    `SSID：${portal.ssid ?? '—'}`,
  ].join('\n');
}

type WifiBusy = 'probe' | 'login' | 'logout' | 'relogin' | null;

export default function GlanceScreen() {
  const { colors, mode } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const now = useNow(20000);

  // ── Data state (cache-first; live probes/actions update in place) ─────────
  const [timetable, setTimetable] = useState<TimetableSnapshot | null>(null);
  const [electricity, setElectricity] = useState<ElectricitySnapshot | null>(null);
  const [wifi, setWifi] = useState<CampusNetSession | null>(null);
  const [campusCred, setCampusCred] = useState<CredentialSummary | null>(null);

  const [selectedDay, setSelectedDay] = useState(13);
  const [detailSession, setDetailSession] = useState<CourseSession | null>(null);

  // Electricity quick record sheet
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordMode, setRecordMode] = useState<'balance' | 'reading'>('balance');
  const [recordValue, setRecordValue] = useState('');
  const [recordError, setRecordError] = useState<string | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);
  const [syncingElectricity, setSyncingElectricity] = useState(false);
  const [hasElectricityAutoSync, setHasElectricityAutoSync] = useState(false);

  // Campus network
  const [wifiBusy, setWifiBusy] = useState<WifiBusy>(null);
  const [portalOpen, setPortalOpen] = useState(false);
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const wifiBusyRef = useRef<WifiBusy>(null);
  wifiBusyRef.current = wifiBusy;

  // ── Load cached mirrors on focus + auto probe ─────────────────────────────
  const probeCampus = useCallback(
    async (announce: boolean) => {
      if (wifiBusyRef.current) return;
      setWifiBusy('probe');
      wifiBusyRef.current = 'probe';
      try {
        const session = await probeStatus();
        setWifi(session);
        if (announce) {
          showToast({
            title:
              session.status === 'online'
                ? '校园网已联网'
                : session.status === 'unauth'
                  ? '已发现认证门户'
                  : '未检测到校园网',
            detail: session.message,
            tone: session.status === 'online' ? 'success' : session.status === 'unauth' ? 'warning' : 'danger',
          });
        }
      } catch {
        if (announce) showToast({ title: '探测失败', detail: '请稍后重试', tone: 'danger' });
      } finally {
        setWifiBusy(null);
        wifiBusyRef.current = null;
      }
    },
    [showToast],
  );

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        try {
          const [tt, el, cred, elecCred] = await Promise.all([
            getLocalTimetable(),
            ensureLocalElectricity(),
            getCredentialSummary('campusnet'),
            getCredentialSummary('electricity'),
          ]);
          if (!alive) return;
          setTimetable(tt);
          // Always sync UI state with the cache: a null result (mode / room switch) clears stale data.
          setElectricity(el);
          setSelectedDay(el ? Math.max(0, el.dailySeries.length - 1) : 0);
          setCampusCred(cred);
          setHasElectricityAutoSync(Boolean(elecCred.hasEndpoint && elecCred.hasToken));
        } catch (error) {
          if (!alive) return;
          setTimetable(null);
          setElectricity(null);
          setCampusCred(null);
          setSelectedDay(0);
          showToast({
            title: '读取本地缓存失败',
            detail: error instanceof Error ? error.message : '请稍后重试',
            tone: 'danger',
          });
        }
      })();
      void probeCampus(false);
      return () => {
        alive = false;
      };
    }, [prefs.demoMode, probeCampus, showToast]),
  );

  // ── Today's classes ────────────────────────────────────────────────────────
  const todayWeekday = weekdayFromDate(now);
  const nowMinutes = minutesOfDay(now);
  // Recompute the teaching week from termStart + now so cached snapshots never freeze last week.
  const currentWeek = timetable ? computeCurrentWeek(timetable.termStart, timetable.totalWeeks, now) : 1;

  const timings = useMemo(
    () => (timetable ? classifyDaySessions(timetable.sessions, todayWeekday, currentWeek, nowMinutes) : []),
    [currentWeek, nowMinutes, timetable, todayWeekday],
  );
  const nextSession = useMemo(() => findNextSession(timings), [timings]);
  const hasCurrent = timings.some((t) => t.phase === 'current');

  const nextTeachingPreview = useMemo(() => {
    if (!timetable || timings.length > 0) return null;
    // Search across the week boundary (up to 14 days) using the computed week numbers.
    for (let offset = 1; offset <= 14; offset += 1) {
      const totalIndex = todayWeekday - 1 + offset;
      const weekOffset = Math.floor(totalIndex / 7);
      const week = currentWeek + weekOffset;
      if (week > timetable.totalWeeks) break;
      const weekday = ((totalIndex % 7) + 1) as Weekday;
      const list = sessionsForDay(timetable.sessions, weekday, week);
      if (list.length > 0) return { offset, weekday, week, session: list[0] };
    }
    return null;
  }, [currentWeek, timetable, timings.length, todayWeekday]);

  // ── Electricity derived ────────────────────────────────────────────────────
  const series = electricity?.dailySeries ?? [];
  const safeSelected = Math.min(Math.max(0, selectedDay), Math.max(0, series.length - 1));
  const selectedUsage = series[safeSelected];
  const alertEvaluation = useMemo(
    () =>
      evaluateElectricityAlert(
        {
          remainingKwh: electricity?.balanceKwh ?? null,
          estimatedDays: electricity?.estimatedDays ?? null,
        },
        prefs.electricityAlert,
        INITIAL_ELECTRICITY_ALERT_STATE,
        now.getTime(),
      ),
    [electricity?.balanceKwh, electricity?.estimatedDays, now, prefs.electricityAlert],
  );
  const thresholds = getAlertThresholds(prefs.electricityAlert);
  const lastReading = electricity?.readings[electricity.readings.length - 1];
  const electricitySourceLabel =
    electricity?.source === 'demo' ? '演示数据' : electricity?.source === 'endpoint' ? '自动同步' : '手动记录';
  const balanceKnown = electricity?.balanceKwh !== null && electricity?.balanceKwh !== undefined;
  const electricityTone: 'success' | 'warning' | 'danger' | 'neutral' = !electricity
    ? 'neutral'
    : !alertEvaluation.known
      ? 'neutral'
      : alertBandTone(alertEvaluation.band);
  const electricityBadgeLabel = !electricity
    ? '暂无记录'
    : !alertEvaluation.known
      ? '数据不足'
      : alertBandLabel(alertEvaluation.band);

  const notifyIfAlert = useCallback(
    (evaluation: ElectricityUpdateResult['alert']) => {
      if (evaluation.shouldNotify && evaluation.title) {
        showToast({
          title: evaluation.title,
          detail: evaluation.message ?? undefined,
          tone: evaluation.band === 'critical' ? 'danger' : 'warning',
          duration: 3600,
        });
        return true;
      }
      return false;
    },
    [showToast],
  );

  const openRecordSheet = (initialMode: 'balance' | 'reading' = 'balance') => {
    setRecordMode(initialMode);
    setRecordValue('');
    setRecordError(null);
    setRecordOpen(true);
  };

  const openWeChatMiniProgram = async () => {
    Haptics.selectionAsync().catch(() => {});
    try {
      const supported = await Linking.canOpenURL('weixin://');
      if (supported) {
        await Linking.openURL('weixin://');
        return;
      }
    } catch {
      // fall through to gentle guidance toast
    }
    showToast({
      title: '请打开微信「校园e码通」',
      detail: '在微信小程序查完剩余电量后，回到这里点「记一笔」即可记录',
      tone: 'warning',
      duration: 3400,
    });
  };

  const pasteNumberFromClipboard = async () => {
    try {
      const raw = (await Clipboard.getStringAsync()).trim();
      const match = raw.match(/(\d+(?:\.\d{1,2})?)/);
      if (!match) {
        showToast({
          title: '剪贴板里没有识别到电量数字',
          detail: '复制「校园e码通」里的剩余电量后再点一次，或直接手输数字',
          tone: 'warning',
        });
        return;
      }
      setRecordValue(match[1]);
      setRecordError(null);
      Haptics.selectionAsync().catch(() => {});
    } catch {
      showToast({ title: '无法读取剪贴板', detail: '请直接输入数字', tone: 'danger' });
    }
  };

  const submitRecord = async () => {
    if (savingRecord) return;
    setSavingRecord(true);
    setRecordError(null);
    try {
      let delta = 0;
      let result: ElectricityUpdateResult;
      if (recordMode === 'balance') {
        result = await recordManualBalance(recordValue);
      } else {
        const readingResult = await recordMeterReading(recordValue);
        result = readingResult;
        delta = readingResult.delta;
      }
      setElectricity(result.snapshot);
      const lastIndex = Math.max(0, result.snapshot.dailySeries.length - 1);
      setSelectedDay(lastIndex);
      setRecordOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (!notifyIfAlert(result.alert)) {
        if (recordMode === 'balance') {
          showToast({
            title: '电费余额已更新',
            detail: `${trimNumber(result.snapshot.balanceKwh ?? 0, 1)} kWh · 预计可用 ${
              result.snapshot.estimatedDays === null ? '数据不足' : `${trimNumber(result.snapshot.estimatedDays, 1)} 天`
            }`,
            tone: 'success',
          });
        } else {
          showToast({
            title: delta > 0 ? `今日用电 +${trimNumber(delta, 1)} 度` : '电表读数已记录',
            detail: `日均 ${trimNumber(result.snapshot.avgDailyKwh, 2)} 度 · 余额 ${
              result.snapshot.balanceKwh === null ? '未记录' : `${trimNumber(result.snapshot.balanceKwh, 1)} kWh`
            }`,
            tone: 'success',
          });
        }
      }
    } catch (error) {
      const message = error instanceof ElectricityError ? error.message : '保存失败，请稍后重试';
      setRecordError(message);
    } finally {
      setSavingRecord(false);
    }
  };

  const syncElectricity = async () => {
    setSyncingElectricity(true);
    try {
      const result = await syncElectricityFromEndpoint();
      setElectricity(result.snapshot);
      setSelectedDay(Math.max(0, result.snapshot.dailySeries.length - 1));
      if (!notifyIfAlert(result.alert)) {
        showToast({
          title: prefs.demoMode ? '已刷新示例电费数据' : '电费自动同步成功',
          detail: `余额 ${
            result.snapshot.balanceKwh === null ? '未知' : `${trimNumber(result.snapshot.balanceKwh, 1)} kWh`
          } · 日均 ${trimNumber(result.snapshot.avgDailyKwh, 2)} 度`,
          tone: 'success',
        });
      }
    } catch (error) {
      if (error instanceof ElectricityError && error.code === 'config') {
        openRecordSheet('balance');
        return;
      }
      showToast({
        title: '电费同步失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSyncingElectricity(false);
    }
  };

  // ── Campus network actions ────────────────────────────────────────────────
  const openPortalSheet = () => {
    Haptics.selectionAsync().catch(() => {});
    setLoginPass('');
    setLoginError(null);
    setPortalOpen(true);
  };

  const handleLogin = async () => {
    if (wifiBusy) return;
    setWifiBusy('login');
    setLoginError(null);
    try {
      const override = loginUser.trim() || loginPass ? { username: loginUser, password: loginPass } : undefined;
      const result = await campusLogin(wifi?.portal ?? null, override);
      if (result.session) setWifi(result.session);
      if (result.ok) {
        setPortalOpen(false);
        setLoginPass('');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        showToast({ title: '校园网认证成功', detail: result.message, tone: 'success' });
      } else {
        // Keep the sheet open so the user can correct the credentials; errors stay inline.
        setLoginError(result.message);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      }
    } catch {
      setLoginError('认证请求失败，请稍后重试');
    } finally {
      setWifiBusy(null);
      void getCredentialSummary('campusnet').then(setCampusCred).catch(() => undefined);
    }
  };

  const handleLogout = async () => {
    if (wifiBusy) return;
    setWifiBusy('logout');
    try {
      const result = await campusLogout();
      if (result.session) setWifi(result.session);
      showToast({ title: result.ok ? '已下线' : '下线失败', detail: result.message, tone: result.ok ? 'success' : 'danger' });
    } catch {
      showToast({ title: '下线失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setWifiBusy(null);
    }
  };

  const handleRelogin = async () => {
    if (wifiBusy) return;
    setWifiBusy('relogin');
    try {
      const result = await campusRelogin();
      if (result.session) setWifi(result.session);
      showToast({ title: result.ok ? '已重新认证' : '重新认证失败', detail: result.message, tone: result.ok ? 'success' : 'danger' });
    } catch {
      showToast({ title: '重新认证失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setWifiBusy(null);
    }
  };

  const openCampusAuthPage = async () => {
    Haptics.selectionAsync().catch(() => {});
    if (wifi?.status === 'offline' && prefs.campusNetWifiOnly) {
      showToast({
        title: `请先连接「${CAMPUS_WIFI_SSID}」`,
        detail: '当前未连接校园 WiFi，请在系统 WiFi 中连接「GDCM-校园网」后再点认证',
        tone: 'warning',
        duration: 3400,
      });
      return;
    }
    if (wifi?.portal?.ssid && !isTargetCampusSsid(wifi.portal.ssid)) {
      showToast({
        title: `当前网络不是「${CAMPUS_WIFI_SSID}」`,
        detail: `检测到 WiFi 为 ${wifi.portal.ssid}，请切换到「${CAMPUS_WIFI_SSID}」后再认证`,
        tone: 'warning',
        duration: 3400,
      });
      return;
    }
    const targetUrl = resolveCampusPortalLaunchUrl(wifi);
    try {
      await Linking.openURL(targetUrl);
    } catch {
      showToast({
        title: '无法打开认证页',
        detail: `请确认已连接「${CAMPUS_WIFI_SSID}」，或在浏览器访问 5.5.5.5`,
        tone: 'danger',
      });
    }
  };

  const portalTrusted = wifi?.portal ? isPortalTrusted(wifi.portal.origin) : false;
  const canLoginToPortal = prefs.demoMode || Boolean(wifi?.portal && portalTrusted);

  const handleTrustPortal = async () => {
    const portal = wifi?.portal;
    if (!portal) return;
    try {
      await trustPortalOrigin(portal.origin);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: '已信任该认证门户主机',
        detail: `仅向 ${portal.origin.replace(/^https?:\/\//, '')} 提交认证信息；如更换账号或主机需重新输入密码保存`,
        tone: 'success',
      });
    } catch (error) {
      showToast({
        title: '信任失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    }
  };

  const copyPortal = async () => {
    if (!wifi?.portal) return;
    try {
      const copied = await Clipboard.setStringAsync(portalCopyText(wifi.portal));
      if (copied === false) throw new Error('clipboard unavailable');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: '已复制接入详情', detail: '门户地址、IP、MAC、VLAN 与 BRAS 参数', tone: 'success' });
    } catch {
      showToast({ title: '复制失败', detail: '剪贴板不可用', tone: 'danger' });
    }
  };

  const wifiTone: 'success' | 'warning' | 'danger' | 'neutral' =
    wifiBusy === 'probe'
      ? 'neutral'
      : wifi?.status === 'online'
        ? 'success'
        : wifi?.status === 'unauth'
          ? 'warning'
          : wifi?.status === 'offline'
            ? 'danger'
            : 'neutral';
  const wifiLabel =
    wifiBusy === 'probe'
      ? '探测中'
      : wifi?.status === 'online'
        ? '已联网'
        : wifi?.status === 'unauth'
          ? '待认证'
          : wifi?.status === 'offline'
            ? '未连接'
            : '未探测';

  const todayIsClassDay = timings.length > 0;
  const selectedDayLabel = selectedUsage
    ? `${formatMonthDay(parseDateKey(selectedUsage.date))} · ${selectedUsage.kwh.toFixed(1)} kWh`
    : '';

  return (
    <TabPage>
      <DawnHaze height={300} style={{ top: -40 }} />

      <Masthead
        eyebrow={`${formatDateFull(now)} · 第 ${currentWeek} 教学周`}
        title={`${greetingFor(now)}，财贸同学`}
        subtitle={timetable ? `今天 ${timings.length} 节课` : '正在读取本地缓存…'}
        right={<Badge label={prefs.demoMode ? '演示模式' : '实网模式'} tone={prefs.demoMode ? 'warning' : 'success'} dot />}
        style={{ marginBottom: space.lg }}
      />

      <View style={styles.stack}>
        {/* ── Today's classes ─────────────────────────────────────────── */}
        <Card>
          <View style={styles.cardHead}>
            <View style={styles.flex}>
              <Text style={[text.cardTitle, { color: colors.ink }]}>今日课程</Text>
              <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
                {WEEKDAY_FULL[todayWeekday - 1]} · 共 {timings.length} 节
              </Text>
            </View>
            <Pressable
              onPress={() => router.navigate('/')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="打开完整课表"
              style={styles.linkBtn}
            >
              <Text style={[text.metaStrong, { color: colors.ink }]}>完整课表</Text>
              <ArrowRight size={14} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
          </View>

          <Divider style={{ marginTop: space.md }} />

          {!timetable ? (
            <Text style={[text.meta, { color: colors.secondary, paddingVertical: space.lg }]}>正在读取课表缓存…</Text>
          ) : todayIsClassDay ? (
            <View>
              {timings.map((item, index) => {
                const { session, phase } = item;
                const pair = getCourseColor(session.name, mode);
                const ended = phase === 'ended';
                const isCurrent = phase === 'current';
                const isNext = !hasCurrent && nextSession?.session.id === session.id && nextSession?.session.startPeriod === session.startPeriod;
                const room = formatRoomForDisplay(session.room, prefs.roomDisplay);
                const startsIn = periodStartMinutes(session.startPeriod) - nowMinutes;
                return (
                  <View key={`${session.id}-${session.startPeriod}`}>
                    {index > 0 ? <Divider /> : null}
                    <Pressable
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setDetailSession(session);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${session.name}，${ended ? '已结束' : isCurrent ? '上课中' : '未开始'}`}
                      style={({ pressed }) => [styles.courseRow, { opacity: ended ? 0.42 : pressed ? 0.7 : 1 }]}
                    >
                      <View style={styles.timeCol}>
                        <Text style={[text.numeral, { color: colors.ink, fontSize: 15, lineHeight: 19 }]}>
                          {formatHM(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, item.startMinutes))}
                        </Text>
                        <Text style={[text.micro, { color: colors.secondary, fontVariant: ['tabular-nums'] }]}>
                          {formatHM(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, item.endMinutes))}
                        </Text>
                      </View>
                      <View style={[styles.courseGlyph, { backgroundColor: pair.bg }]}>
                        <Text style={[styles.courseGlyphText, { color: pair.text }]}>{session.name.slice(0, 1)}</Text>
                      </View>
                      <View style={styles.flex}>
                        <Text style={[text.bodyStrong, { color: colors.ink }]} numberOfLines={2}>
                          {session.name}
                        </Text>
                        <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                          {room || '课室已隐藏'} · {session.teacher}
                        </Text>
                      </View>
                      <View style={styles.courseTrailing}>
                        {isCurrent ? (
                          <Badge label="上课中" tone="ember" dot />
                        ) : isNext ? (
                          <Badge label="下一节" tone="ember" dot />
                        ) : ended ? (
                          <Text style={[text.micro, { color: colors.tertiary }]}>已结束</Text>
                        ) : phase === 'upcoming' && startsIn > 0 ? (
                          <Text style={[text.micro, { color: colors.secondary, fontVariant: ['tabular-nums'] }]}>
                            {startsIn >= 60 ? `${Math.floor(startsIn / 60)} 小时后` : `${startsIn} 分钟后`}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.todayEmpty}>
              <Text style={[text.bodyStrong, { color: colors.ink }]}>今天没有课程</Text>
              <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
                好好休息，或者去图书馆坐坐。
              </Text>
              {nextTeachingPreview ? (
                <View style={[styles.nextPreview, { backgroundColor: colors.chip }]}>
                  <BookOpen size={15} color={colors.secondary} strokeWidth={ICON_STROKE} />
                  <Text style={[text.meta, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                    {nextTeachingPreview.offset === 1
                      ? '明天'
                      : nextTeachingPreview.week > currentWeek
                        ? `下${WEEKDAY_FULL[nextTeachingPreview.weekday - 1]}`
                        : WEEKDAY_FULL[nextTeachingPreview.weekday - 1]}
                    首节：{nextTeachingPreview.session.name}（{sessionTimeLabel(nextTeachingPreview.session)}）
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </Card>

        {/* ── Dorm electricity ────────────────────────────────────────── */}
        <Card>
          <View style={styles.cardHead}>
            <View style={styles.flex}>
              <Text style={[text.cardTitle, { color: colors.ink }]}>宿舍电费</Text>
              <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                {electricity?.roomLabel ?? prefs.electricityRoomLabel}
                {electricity ? ` · ${electricitySourceLabel}` : ''}
              </Text>
            </View>
            <Badge label={electricityBadgeLabel} tone={electricityTone} dot />
          </View>

          {electricity ? (
            <>
              <View style={styles.balanceRow}>
                <View style={styles.flex}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <RollingFigure
                      text={balanceKnown ? trimNumber(electricity.balanceKwh ?? 0, 1) : '—'}
                      style={[text.figure, { color: colors.ink }]}
                    />
                    <Text style={[text.metaStrong, { color: colors.secondary }]}>kWh</Text>
                  </View>
                  <Text style={[text.micro, { color: colors.tertiary, marginTop: 2 }]}>
                    {electricity.balanceUpdatedAt
                      ? `更新于 ${formatSyncTime(electricity.balanceUpdatedAt, now)}`
                      : '尚未记录余额'}
                  </Text>
                </View>
                <View style={[styles.alertHint, { backgroundColor: colors.chip }]}>
                  <Zap size={15} color={colors.secondary} strokeWidth={ICON_STROKE} />
                  <View>
                    <Text style={[text.micro, { color: colors.secondary }]}>预计可用</Text>
                    <Text style={[text.figureSm, { color: colors.ink, fontSize: 19, lineHeight: 23 }]}>
                      {electricity.estimatedDays === null ? '数据不足' : `${trimNumber(electricity.estimatedDays, 1)} 天`}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.statRow}>
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>日均用电</Text>
                  <Text style={[text.numeral, { color: colors.ink, fontSize: 17, lineHeight: 22 }]}>
                    {trimNumber(electricity.avgDailyKwh, 2)} 度
                  </Text>
                </View>
                <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>本月已用</Text>
                  <Text style={[text.numeral, { color: colors.ink, fontSize: 17, lineHeight: 22 }]}>
                    {trimNumber(electricity.monthlyUsedKwh, 1)} 度
                  </Text>
                </View>
                <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>
                    {prefs.electricityAlert.metric === 'kwh' ? '预警线' : '预警天'}
                  </Text>
                  <Text style={[text.numeral, { color: colors.ink, fontSize: 17, lineHeight: 22 }]}>
                    {metricThresholdLabel(thresholds, prefs.electricityAlert.metric)}
                  </Text>
                </View>
              </View>

              <View style={styles.chartHead}>
                <Text style={[text.metaStrong, { color: colors.text }]}>近 14 天每日用电</Text>
                <Text style={[text.meta, { color: colors.ink, fontVariant: ['tabular-nums'], fontWeight: '600' }]}>
                  {selectedDayLabel}
                </Text>
              </View>
              <EnergyRulerChart
                data={electricity.dailySeries}
                selectedIndex={safeSelected}
                onSelect={setSelectedDay}
                plotHeight={82}
                style={{ marginTop: space.sm }}
              />
              <Text style={[text.micro, { color: colors.tertiary, marginTop: 2 }]}>
                点按或滑动查看单日用量
              </Text>
            </>
          ) : (
            <EmptyState
              icon={Zap}
              title="还没有电费记录"
              description="点「记一笔」填入余额或电表读数，即可推算日均与可用天数。"
            />
          )}

          <View style={styles.actionRow}>
            <PillButton
              label="记一笔"
              icon={Plus}
              onPress={() => openRecordSheet('balance')}
              style={styles.flex}
            />
            {prefs.demoMode || hasElectricityAutoSync ? (
              <RatchetRefreshControl
                refreshing={syncingElectricity}
                onRefresh={syncElectricity}
                label="同步"
                style={styles.flex}
              />
            ) : (
              <PillButton
                label="去微信查电费"
                icon={Zap}
                variant="soft"
                onPress={() => void openWeChatMiniProgram()}
                style={styles.flex}
              />
            )}
          </View>
        </Card>

        {/* ── Lemon WiFi campus network ──────────────────────────────── */}
        <Card>
          <View style={styles.cardHead}>
            <View style={styles.flex}>
              <Text style={[text.cardTitle, { color: colors.ink }]}>柠檬 WiFi 校园网</Text>
              <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                目标 WiFi：{CAMPUS_WIFI_SSID}
                {wifi?.portal?.ssid ? ` · 当前 ${wifi.portal.ssid}` : ''}
              </Text>
            </View>
            <Badge label={wifiLabel} tone={wifiTone} dot />
          </View>

          <Text style={[text.meta, { color: colors.text, marginTop: space.md, lineHeight: 20 }]}>
            {wifi?.status === 'offline'
              ? `请先连接「${CAMPUS_WIFI_SSID}」，再点击下方按钮认证。`
              : (wifi?.message ?? `正在探测「${CAMPUS_WIFI_SSID}」网络状态…`)}
          </Text>

          {wifi?.portal ? (
            <View style={[styles.portalMini, { backgroundColor: colors.chip }]}>
              <View style={styles.portalMiniRow}>
                <MiniFact label="本机 IP" value={wifi.portal.userIp ?? '—'} />
                <MiniFact label="MAC" value={wifi.portal.mac ?? '—'} />
              </View>
              <View style={[styles.statRule, { backgroundColor: colors.hairline, marginVertical: 8 }]} />
              <View style={styles.portalMiniRow}>
                <MiniFact label="VLAN" value={wifi.portal.vlan ?? '—'} />
                <MiniFact label="BRAS" value={wifi.portal.brasName ?? wifi.portal.brasIp ?? '—'} />
              </View>
            </View>
          ) : null}

          {wifi?.status === 'offline' && prefs.campusNetWifiOnly ? (
            <InfoNote
              icon={WifiOff}
              tone="warning"
              style={{ marginTop: space.md }}
              text="已开启「仅 WiFi 探测」，蜂窝网络下不发起探测。"
            />
          ) : null}

          <View style={styles.actionRow}>
            {wifi?.status === 'online' ? (
              <>
                <PillButton
                  label="打开认证页"
                  icon={Wifi}
                  onPress={() => void openCampusAuthPage()}
                  style={styles.flex}
                />
                <PillButton
                  label="下线"
                  icon={LogOut}
                  variant="soft"
                  onPress={handleLogout}
                  loading={wifiBusy === 'logout'}
                  disabled={wifiBusy !== null && wifiBusy !== 'logout'}
                  style={styles.flex}
                />
              </>
            ) : wifi?.status === 'unauth' ? (
              <>
                <PillButton
                  label="跳转认证页"
                  icon={Wifi}
                  onPress={() => void openCampusAuthPage()}
                  style={styles.flex}
                />
                <PillButton label="接入详情" icon={Info} variant="soft" onPress={openPortalSheet} style={styles.flex} />
              </>
            ) : (
              <>
                <PillButton
                  label="跳转认证页"
                  icon={Wifi}
                  onPress={() => void openCampusAuthPage()}
                  style={styles.flex}
                />
                <PillButton
                  label="重新探测"
                  icon={RefreshCw}
                  variant="soft"
                  onPress={() => void probeCampus(true)}
                  loading={wifiBusy === 'probe'}
                  style={styles.flex}
                />
              </>
            )}
          </View>

          <View style={styles.wifiFooter}>
            <Text style={[text.micro, { color: colors.tertiary, flex: 1, fontVariant: ['tabular-nums'] }]}>
              {wifi ? `探测于 ${formatHMS(new Date(wifi.probedAt))}` : '尚未探测'}
            </Text>
            {wifi?.status !== 'offline' ? (
              <Pressable
                onPress={() => void probeCampus(true)}
                hitSlop={10}
                disabled={wifiBusy !== null}
                accessibilityRole="button"
                accessibilityLabel="重新探测校园网"
                style={styles.textAction}
              >
                <RefreshCw size={12} color={colors.secondary} strokeWidth={ICON_STROKE} />
                <Text style={[text.micro, { color: colors.secondary }]}>重新探测</Text>
              </Pressable>
            ) : null}
          </View>
        </Card>

        <Text style={[text.micro, { color: colors.tertiary, textAlign: 'center', paddingHorizontal: space.lg }]}>
          数据仅存本机 · 凭据系统钥匙串加密
        </Text>
      </View>

      {/* ── Quick electricity record sheet ─────────────────────────────── */}
      <SpringBottomSheet
        visible={recordOpen}
        onClose={() => setRecordOpen(false)}
        title="记一笔电费"
        subtitle={`${electricity?.roomLabel ?? prefs.electricityRoomLabel} · 仅存本机`}
        detents={[0.62, 0.9]}
        initialDetent={0}
        footer={
          <PillButton
            label={recordMode === 'balance' ? '保存余额' : '保存读数'}
            icon={Zap}
            onPress={submitRecord}
            loading={savingRecord}
          />
        }
      >
        <SegmentedControl
          options={[
            { value: 'balance', label: '记录余额' },
            { value: 'reading', label: '录入电表读数' },
          ]}
          value={recordMode}
          onChange={(next) => {
            setRecordMode(next);
            setRecordValue('');
            setRecordError(null);
          }}
        />
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <PillButton
            small
            label="去微信查「校园e码通」"
            icon={Zap}
            variant="soft"
            style={{ flex: 1 }}
            onPress={() => void openWeChatMiniProgram()}
          />
          <PillButton
            small
            label="剪贴板识别"
            icon={Copy}
            variant="outline"
            onPress={() => void pasteNumberFromClipboard()}
          />
        </View>
        <View style={{ marginTop: space.md }}>
          <TextField
            label={recordMode === 'balance' ? '当前剩余电量' : '电表当前读数'}
            value={recordValue}
            onChangeText={(next) => {
              setRecordValue(next);
              if (recordError) setRecordError(null);
            }}
            placeholder={recordMode === 'balance' ? '例如 42.8' : lastReading ? `上次 ${trimNumber(lastReading.reading, 2)}` : '例如 1289.9'}
            keyboardType="decimal-pad"
            error={recordError}
            hint={
              recordMode === 'balance'
                ? '填入「校园e码通」剩余电量（kWh）'
                : lastReading
                  ? `上次 ${trimNumber(lastReading.reading, 2)}（${formatMonthDay(parseDateKey(lastReading.date))}），差值计入今日`
                  : '首次录入作为基准，下次起计算用量'
            }
            right={<Text style={[text.meta, { color: colors.secondary }]}>{recordMode === 'balance' ? 'kWh' : '度'}</Text>}
          />
        </View>
        <InfoNote
          icon={Info}
          style={{ marginTop: space.md }}
          text={
            recordMode === 'balance'
              ? '保存后自动重算可用天数，并按阈值触发低电费提醒。'
              : '若读数小于上次（如换表），本次将作为新起点计入今日用量。'
          }
        />
      </SpringBottomSheet>

      {/* ── Campus network portal sheet ────────────────────────────────── */}
      <SpringBottomSheet
        visible={portalOpen}
        onClose={() => setPortalOpen(false)}
        title="校园网接入与认证"
        subtitle="柠檬 WiFi 动态门户参数"
        detents={[0.66, 0.93]}
        initialDetent={0}
        footer={
          <PillButton
            label={wifiBusy === 'login' ? '认证中…' : '认证登录'}
            icon={LogIn}
            onPress={handleLogin}
            loading={wifiBusy === 'login'}
            disabled={!canLoginToPortal || (wifiBusy !== null && wifiBusy !== 'login')}
          />
        }
      >
        {wifi?.portal ? (
          <>
            <View style={[styles.portalBlock, { backgroundColor: colors.chip }]}>
              <Text style={[text.micro, { color: colors.secondary }]}>认证门户地址</Text>
              <Text style={[text.meta, { color: colors.ink, marginTop: 4 }]} selectable numberOfLines={3}>
                {wifi.portal.portalUrl}
              </Text>
            </View>
            {!prefs.demoMode && !portalTrusted ? (
              <InfoNote
                icon={Info}
                tone="warning"
                style={{ marginTop: space.sm }}
                text={`门户主机 ${wifi.portal.origin.replace(/^https?:\/\//, '')} 尚未信任。为防凭据泄露，请先确认信任后再登录。`}
              />
            ) : null}
            {!prefs.demoMode && !portalTrusted ? (
              <PillButton
                label="信任此门户主机"
                icon={ShieldCheck}
                onPress={() => void handleTrustPortal()}
                style={{ marginTop: space.sm }}
              />
            ) : null}
            <View style={{ marginTop: space.sm }}>
              <KeyValueRow label="门户主机" value={wifi.portal.origin.replace(/^https?:\/\//, '')} />
              <KeyValueRow label="主机信任" value={prefs.demoMode || portalTrusted ? '已信任' : '未信任 · 需先确认'} />
              <KeyValueRow label="本机 IP" value={wifi.portal.userIp ?? '—'} />
              <KeyValueRow label="MAC 地址" value={wifi.portal.mac ?? '—'} />
              <KeyValueRow label="VLAN" value={wifi.portal.vlan ?? '—'} />
              <KeyValueRow label="BRAS / AC IP" value={wifi.portal.brasIp ?? '—'} />
              <KeyValueRow label="BRAS / AC 名称" value={wifi.portal.brasName ?? '—'} />
              <KeyValueRow label="无线 SSID" value={wifi.portal.ssid ?? '—'} />
            </View>
            <PillButton
              label="复制接入详情"
              icon={Copy}
              variant="soft"
              onPress={copyPortal}
              style={{ marginTop: space.sm }}
            />
          </>
        ) : wifi?.status === 'online' ? (
          <InfoNote icon={ShieldCheck} tone="success" text="校园网已联网；切换账号请先在卡片点「下线」。" />
        ) : (
          <InfoNote
            icon={Info}
            text="尚未解析到门户，请连接校园网 WiFi 后重新探测（演示模式提供示例参数）。"
          />
        )}

        <Divider style={{ marginVertical: space.lg }} />

        <View style={styles.loginHead}>
          <KeyRound size={16} color={colors.secondary} strokeWidth={ICON_STROKE} />
          <Text style={[text.metaStrong, { color: colors.text }]}>校园网账号认证</Text>
        </View>

        {campusCred?.saved ? (
          <InfoNote
            icon={ShieldCheck}
            tone="success"
            style={{ marginTop: space.sm }}
            text={`已保存 ${campusCred.accountMasked ?? ''}（加密存储），留空即沿用。`}
          />
        ) : null}

        <View style={{ marginTop: space.md, gap: space.md }}>
          <TextField
            label="校园网账号"
            value={loginUser}
            onChangeText={(next) => {
              setLoginUser(next);
              if (loginError) setLoginError(null);
            }}
            placeholder={campusCred?.saved ? `已保存 ${campusCred.accountMasked ?? ''}，留空沿用` : '学号 / 手机号'}
            autoCapitalize="none"
            keyboardType="default"
          />
          <TextField
            label="密码"
            value={loginPass}
            onChangeText={(next) => {
              setLoginPass(next);
              if (loginError) setLoginError(null);
            }}
            placeholder={campusCred?.hasPassword ? '已保存 · 留空则不修改' : '校园网登录密码'}
            secureTextEntry
            autoCapitalize="none"
          />
        </View>

        {loginError ? (
          <InfoNote icon={Info} tone="danger" style={{ marginTop: space.md }} text={loginError} />
        ) : null}

        {prefs.demoMode ? (
          <InfoNote
            icon={Info}
            style={{ marginTop: space.md }}
            text="演示模式：任意账密可登录，密码填 error 可模拟失败。"
          />
        ) : (
          <InfoNote
            icon={Info}
            style={{ marginTop: space.md }}
            text="认证请求直发上述门户，不经过第三方服务器。"
          />
        )}
      </SpringBottomSheet>

      <CourseDetailSheet
        visible={detailSession !== null}
        onClose={() => setDetailSession(null)}
        session={detailSession}
      />
    </TabPage>
  );
}

function metricThresholdLabel(
  thresholds: { warning: number; critical: number; unit: string },
  metric: 'kwh' | 'days',
): string {
  if (metric === 'days') return `${trimNumber(thresholds.critical, 1)}/${trimNumber(thresholds.warning, 1)} 天`;
  return `${trimNumber(thresholds.critical, 1)}/${trimNumber(thresholds.warning, 1)} 度`;
}

function MiniFact({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.flex}>
      <Text style={[text.micro, { color: colors.secondary }]}>{label}</Text>
      <Text style={[text.metaStrong, { color: colors.ink, fontVariant: ['tabular-nums'], marginTop: 1 }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stack: {
    paddingHorizontal: space.lg,
    gap: space.lg,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    minWidth: 44,
    paddingLeft: 6,
    justifyContent: 'flex-end',
  },
  courseRow: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 10,
  },
  timeCol: {
    width: 44,
    gap: 1,
  },
  courseGlyph: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  courseGlyphText: {
    fontFamily: text.cardTitle.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  courseTrailing: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 48,
  },
  todayEmpty: {
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  nextPreview: {
    marginTop: space.md,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  balanceRow: {
    marginTop: space.lg,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.md,
  },
  alertHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  statRow: {
    marginTop: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
  },
  statCol: {
    flex: 1,
    gap: 2,
  },
  statRule: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    marginHorizontal: space.md,
  },
  chartHead: {
    marginTop: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  actionRow: {
    marginTop: space.lg,
    flexDirection: 'row',
    gap: space.sm,
  },
  portalMini: {
    marginTop: space.md,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  portalMiniRow: {
    flexDirection: 'row',
    gap: space.md,
  },
  portalBlock: {
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  loginHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  wifiFooter: {
    marginTop: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  textAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    minWidth: 44,
    paddingLeft: space.sm,
    justifyContent: 'flex-end',
  },
});
