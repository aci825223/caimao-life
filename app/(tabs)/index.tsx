import React, { useCallback, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CalendarRange,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileSpreadsheet,
  Share2,
} from 'lucide-react-native';
import { CourseDetailSheet } from '@/components/CourseDetailSheet';
import { GlassBackdrop } from '@/components/GlassBackdrop';
import { RatchetRefreshControl } from '@/components/RatchetRefreshControl';
import { RollingFigure } from '@/components/RollingFigure';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import { useToast } from '@/components/DynamicPillToast';
import { WeekSwitcherSheet } from '@/components/WeekSwitcherSheet';
import {
  Divider,
  EmptyState,
  IconButton,
  InfoNote,
  PillButton,
  TabPage,
} from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import {
  AcademicError,
  computeCurrentWeek,
  exportWakeUpCsv,
  getLocalTimetable,
  syncTimetable,
} from '@/services/academic';
import { isLianyiBaseUrl } from '@/utils/lianyiProtocol';
import type { TimetableSnapshot } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import {
  ICON_STROKE,
  layout,
  motion,
  radius,
  space,
  text,
} from '@/theme/tokens';
import { getCourseColor } from '@/utils/courseColors';
import {
  PERIODS,
  TOTAL_PERIODS,
  WEEKDAY_FULL,
  WEEKDAY_SHORT,
  buildDayBlocks,
  collidingSessionsFor,
  formatRoomForDisplay,
  periodEndMinutes,
  periodStartMinutes,
  sessionPeriodLabel,
  sessionTimeLabel,
  sessionsForWeek,
  weekdayFromDate,
  type CourseSession,
  type TimetableBlock,
  type Weekday,
} from '@/utils/timetableLayout';
import {
  addDays,
  formatDateFull,
  formatMonthDay,
  formatSyncTime,
  minutesOfDay,
  parseDateKey,
} from '@/utils/date';
import { serializeWakeUpCsv, WAKEUP_CSV_HEADERS } from '@/utils/wakeupCsv';

const ROW_HEIGHT = layout.periodRowHeight;
const TIME_GUTTER = 36;

/** Group overlapping multi-column blocks into one collision slot cell. */
function groupCollidingBlocks(blocks: readonly TimetableBlock[]): TimetableBlock[][] {
  const colliding = blocks
    .filter((block) => block.laneCount > 1)
    .sort((a, b) => a.top - b.top || a.lane - b.lane);
  const groups: TimetableBlock[][] = [];
  let current: TimetableBlock[] = [];
  let currentBottom = -Infinity;
  for (const block of colliding) {
    if (current.length > 0 && block.top < currentBottom - 0.01) {
      current.push(block);
      currentBottom = Math.max(currentBottom, block.top + block.height);
    } else {
      if (current.length > 0) groups.push(current);
      current = [block];
      currentBottom = block.top + block.height;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/** Map minutes-since-midnight to a y coordinate inside the period grid. */
function minutesToGridY(minutes: number): number | null {
  for (const slot of PERIODS) {
    if (minutes < slot.startMinutes) {
      return slot.period === 1 ? null : (slot.period - 1.5) * ROW_HEIGHT;
    }
    if (minutes <= slot.endMinutes) {
      const span = Math.max(1, slot.endMinutes - slot.startMinutes);
      return (slot.period - 1 + (minutes - slot.startMinutes) / span) * ROW_HEIGHT;
    }
  }
  return null;
}

export default function TimetableScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { colors, isDark, mode } = useTheme();
  const { prefs, update } = usePreferences();
  const { showToast } = useToast();
  const reduceMotion = useReducedMotionSafe();
  const now = useNow(30000);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const [snapshot, setSnapshot] = useState<TimetableSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [weekSheetOpen, setWeekSheetOpen] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [detailSession, setDetailSession] = useState<CourseSession | null>(null);
  const [slotChoices, setSlotChoices] = useState<CourseSession[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const refreshingRef = useRef(false);

  const shift = useSharedValue(0);
  const slideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shift.value }],
    opacity: 1 - Math.min(0.45, Math.abs(shift.value) / 44),
  }));

  const todayWeekday = weekdayFromDate(now);
  // Recompute from termStart + now so a cached snapshot never freezes the week number.
  const currentWeek = snapshot ? computeCurrentWeek(snapshot.termStart, snapshot.totalWeeks, now) : 1;
  const totalWeeks = snapshot?.totalWeeks ?? 20;
  const week = Math.min(totalWeeks, Math.max(1, selectedWeek ?? currentWeek));
  const isCurrentWeek = week === currentWeek;
  const nowMinutes = minutesOfDay(now);

  const applySnapshot = useCallback((snap: TimetableSnapshot, keepWeek: boolean) => {
    setSnapshot(snap);
    setSelectedWeek((prev) => {
      if (keepWeek && prev !== null) return Math.min(Math.max(1, prev), snap.totalWeeks);
      const stored = prefsRef.current.lastSelectedWeek;
      const liveWeek = computeCurrentWeek(snap.termStart, snap.totalWeeks, new Date());
      return stored && stored >= 1 && stored <= snap.totalWeeks ? stored : liveWeek;
    });
  }, []);

  const doRefresh = useCallback(
    async (silent: boolean) => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      setRefreshing(true);
      try {
        const snap = await syncTimetable();
        applySnapshot(snap, true);
        if (!silent) {
          showToast({
            title: '课表已同步',
            detail: `${prefsRef.current.demoMode ? '演示数据' : '实网数据'} · 当前第 ${computeCurrentWeek(snap.termStart, snap.totalWeeks, new Date())} 周 · ${snap.sessions.length} 条课程`,
            tone: 'success',
          });
        }
      } catch (error) {
        if (
          !silent &&
          !prefsRef.current.demoMode &&
          isLianyiBaseUrl(prefsRef.current.academicBaseUrl) &&
          error instanceof AcademicError &&
          (error.code === 'session' || error.code === 'config')
        ) {
          router.push({ pathname: '/academic-sso', params: { mode: 'sync' } });
          return;
        }
        showToast({
          title: '课表同步失败',
          detail: error instanceof Error ? error.message : '请稍后重试',
          tone: 'danger',
        });
      } finally {
        refreshingRef.current = false;
        setRefreshing(false);
      }
    },
    [applySnapshot, showToast],
  );

  // Cache-first: on every focus render the local mirror instantly; sync only
  // when the mirror for the active identity is missing (first run / account
  // switch / data-mode switch). Re-runs automatically when returning from a
  // settings page that wiped the academic caches.
  const reloadFromCache = useCallback(async () => {
    try {
      const cached = await getLocalTimetable();
      if (cached) {
        applySnapshot(cached, true);
        setLoaded(true);
        return;
      }
      setSnapshot(null);
      setSelectedWeek(null);
      await doRefresh(true);
      setLoaded(true);
    } catch (error) {
      // Credential / storage read failure: clear stale state, stop the spinner
      // and surface a clean retryable error (pull-to-refresh or 立即同步).
      setSnapshot(null);
      setSelectedWeek(null);
      setLoaded(true);
      showToast({
        title: '读取课表缓存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    }
  }, [applySnapshot, doRefresh, showToast]);

  useFocusEffect(
    useCallback(() => {
      void reloadFromCache();
    }, [reloadFromCache, prefs.demoMode]),
  );

  const stepWeek = useCallback(
    (delta: number) => {
      setSelectedWeek((prev) => {
        const from = prev ?? currentWeek;
        const next = Math.min(totalWeeks, Math.max(1, from + delta));
        if (next === from) return prev;
        Haptics.selectionAsync().catch(() => {});
        void update({ lastSelectedWeek: next });
        if (!reduceMotion) {
          shift.value = delta * 18;
          shift.value = withSpring(0, motion.ui);
        }
        return next;
      });
    },
    [currentWeek, reduceMotion, shift, totalWeeks, update],
  );

  const stepWeekRef = useRef(stepWeek);
  stepWeekRef.current = stepWeek;
  const handlePanStep = useCallback((delta: number) => {
    stepWeekRef.current(delta);
  }, []);

  // Horizontal swipe switches weeks (reads local cache only, zero requests).
  const swipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-22, 22])
        .failOffsetY([-14, 14])
        .onEnd((event) => {
          'worklet';
          if (event.translationX < -44) runOnJS(handlePanStep)(1);
          else if (event.translationX > 44) runOnJS(handlePanStep)(-1);
        }),
    [handlePanStep],
  );

  const weekSessions = useMemo(
    () => (snapshot ? sessionsForWeek(snapshot.sessions, week) : []),
    [snapshot, week],
  );

  const weekDates = useMemo(() => {
    if (!snapshot) return [];
    const start = addDays(parseDateKey(snapshot.termStart), (week - 1) * 7);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [snapshot, week]);

  const gridWidth = windowWidth - 28;
  const colWidth = (gridWidth - TIME_GUTTER) / 7;
  const innerColWidth = colWidth - 2;
  const gridHeight = TOTAL_PERIODS * ROW_HEIGHT;

  const blocksByDay = useMemo(() => {
    const map = new Map<Weekday, TimetableBlock[]>();
    if (!snapshot) return map;
    for (let day = 1; day <= 7; day += 1) {
      map.set(day as Weekday, buildDayBlocks(snapshot.sessions, day as Weekday, week, ROW_HEIGHT, 3));
    }
    return map;
  }, [snapshot, week]);

  const nowY = isCurrentWeek ? minutesToGridY(nowMinutes) : null;

  const openWeekSheet = () => {
    Haptics.selectionAsync().catch(() => {});
    setWeekSheetOpen(true);
  };

  const pickWeek = (next: number) => {
    if (next === week) return;
    setSelectedWeek(next);
    void update({ lastSelectedWeek: next });
  };

  const goCurrentWeek = () => {
    if (isCurrentWeek) return;
    Haptics.selectionAsync().catch(() => {});
    setSelectedWeek(currentWeek);
    void update({ lastSelectedWeek: currentWeek });
  };

  const openExportSheet = () => {
    setExportSheetOpen(true);
  };

  const handleShareExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await exportWakeUpCsv();
      setExportSheetOpen(false);
      if (result.shared) {
        showToast({
          title: '已生成 WakeUp CSV 并调起分享',
          detail: `${result.filename} · ${result.rowCount} 条课程`,
          tone: 'success',
        });
      } else {
        // Never auto-copy the full timetable: tell the user to use the explicit copy button.
        showToast({
          title: 'CSV 文件已生成，未调起系统分享',
          detail: result.message,
          tone: 'warning',
          duration: 3600,
        });
      }
    } catch (error) {
      showToast({
        title: '导出失败',
        detail: error instanceof Error ? error.message : '请先同步课表',
        tone: 'danger',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyCsv = async () => {
    if (!snapshot) return;
    const csv = serializeWakeUpCsv(snapshot.sessions, {
      includeBom: true,
      lineEnding: '\r\n',
      totalWeeks: snapshot.totalWeeks,
    });
    try {
      const copied = await Clipboard.setStringAsync(csv);
      if (copied === false) throw new Error('clipboard unavailable');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setExportSheetOpen(false);
      showToast({
        title: '已复制 CSV 文本',
        detail: `UTF-8 BOM · ${snapshot.sessions.length} 条课程 · 可粘贴保存为 .csv`,
        tone: 'success',
      });
    } catch {
      showToast({ title: '复制失败', detail: '剪贴板不可用，请重试', tone: 'danger' });
    }
  };

  const syncCaption = snapshot
    ? `${snapshot.source === 'demo' ? '演示数据' : '实网数据'} · 更新于 ${formatSyncTime(snapshot.syncedAt, now)} · 第 ${snapshot.currentWeek}/${snapshot.totalWeeks} 周`
    : loaded
      ? '尚未同步课表'
      : '正在读取本地课表…';

  const sourceDotColor = snapshot?.source === 'live' ? colors.success : colors.secondary;

  return (
    <TabPage scroll={false}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[text.microCaps, { color: colors.secondary }]} numberOfLines={1}>
            {formatDateFull(now)}
          </Text>
          <View style={styles.titleRow}>
            <RollingFigure text={`第 ${week} 周`} style={[text.display, { color: colors.ink }]} dy={10} />
            {/* Week-switcher glass pill */}
            <Pressable
              onPress={openWeekSheet}
              accessibilityRole="button"
              accessibilityLabel={`切换教学周，当前第 ${week} 周`}
              hitSlop={4}
              style={styles.weekPill}
            >
              <GlassBackdrop intensity={isDark ? 30 : 36} style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, styles.weekPillTint, { backgroundColor: colors.glass, borderColor: colors.glassEdge }]} />
              <CalendarRange size={14} color={colors.text} strokeWidth={ICON_STROKE} />
              <Text style={[text.label, { color: colors.ink, fontVariant: ['tabular-nums'] }]}>{week}</Text>
              <ChevronDown size={15} color={colors.secondary} strokeWidth={ICON_STROKE} />
            </Pressable>
          </View>
          <View style={styles.subRow}>
            <View style={[styles.sourceDot, { backgroundColor: sourceDotColor }]} />
            <Text style={[text.micro, { color: colors.secondary, flex: 1 }]} numberOfLines={1}>
              {syncCaption}
            </Text>
            {!isCurrentWeek ? (
              <Pressable
                onPress={goCurrentWeek}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="回到当前周"
                style={styles.backToNow}
              >
                <View style={[styles.emberDot, { backgroundColor: colors.ember }]} />
                <Text style={[text.micro, { color: colors.ember, fontWeight: '700' }]}>回到本周</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.headerActions}>
          <RatchetRefreshControl
            compact
            refreshing={refreshing}
            onRefresh={() => doRefresh(false)}
            label="刷新课表"
          />
          <IconButton icon={Download} label="导出 WakeUp CSV" onPress={openExportSheet} />
        </View>
      </View>

      {/* Timetable grid */}
      <View
        style={[
          styles.gridCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.hairline,
            shadowColor: colors.shadow,
            marginBottom: insets.bottom + layout.dockHeight + layout.dockBottomGap + 14,
          },
        ]}
      >
        {/* Weekday / date header */}
        <View style={styles.dayHeaderRow}>
          <View style={{ width: TIME_GUTTER }} />
          {weekDates.map((date, index) => {
            const day = (index + 1) as Weekday;
            const isToday = isCurrentWeek && day === todayWeekday;
            const isWeekend = day >= 6;
            return (
              <View key={day} style={[styles.dayHeaderCell, { width: colWidth }]}>
                <Text
                  style={[
                    text.micro,
                    {
                      color: isToday ? colors.ink : isWeekend ? colors.tertiary : colors.secondary,
                      fontWeight: isToday ? '700' : '500',
                    },
                  ]}
                >
                  {WEEKDAY_SHORT[index]}
                </Text>
                <Text
                  style={[
                    text.numeral,
                    {
                      fontSize: 16,
                      lineHeight: 21,
                      color: isToday ? colors.ink : isWeekend ? colors.tertiary : colors.text,
                      fontWeight: isToday ? '700' : '400',
                    },
                  ]}
                >
                  {date.getDate()}
                </Text>
                <View
                  style={[
                    styles.todayDot,
                    { backgroundColor: isToday ? colors.ember : 'transparent' },
                  ]}
                />
              </View>
            );
          })}
        </View>
        <Divider />

        <ScrollView
          style={styles.flex}
          contentContainerStyle={{ paddingBottom: 12 }}
          showsVerticalScrollIndicator={false}
          bounces
        >
          <View style={{ width: gridWidth, height: gridHeight }}>
            {/* Period hairlines */}
            {Array.from({ length: TOTAL_PERIODS - 1 }, (_, i) => (
              <View
                key={`line-${i}`}
                pointerEvents="none"
                style={[
                  styles.hairlineRow,
                  { top: (i + 1) * ROW_HEIGHT, left: TIME_GUTTER, right: 0, backgroundColor: colors.hairline },
                ]}
              />
            ))}

            {/* Time gutter */}
            <View style={styles.timeGutter} pointerEvents="none">
              {PERIODS.map((slot) => (
                <View key={slot.period} style={[styles.periodCell, { height: ROW_HEIGHT }]}>
                  <Text style={[text.numeral, { color: colors.secondary, fontSize: 13, lineHeight: 17 }]}>
                    {slot.period}
                  </Text>
                  <Text style={[text.micro, { color: colors.tertiary, fontSize: 8.5, lineHeight: 11, letterSpacing: 0 }]}>
                    {slot.start}
                  </Text>
                </View>
              ))}
            </View>

            {/* Day columns + course blocks (horizontal swipe switches weeks) */}
            <GestureDetector gesture={swipeGesture}>
              <Animated.View style={[StyleSheet.absoluteFill, { left: TIME_GUTTER }, slideStyle]}>
                {([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((day) => {
                  const isToday = isCurrentWeek && day === todayWeekday;
                  const blocks = blocksByDay.get(day) ?? [];
                  return (
                    <View
                      key={`col-${day}`}
                      pointerEvents="box-none"
                      style={[styles.dayColumn, { left: (day - 1) * colWidth, width: colWidth, height: gridHeight }]}
                    >
                      {blocks
                        .filter((block) => block.laneCount <= 1)
                        .map((block) => {
                          const { session } = block;
                          const pair = getCourseColor(session.name, mode);
                          const span = session.endPeriod - session.startPeriod + 1;
                          const inProgress =
                            isToday &&
                            nowMinutes >= periodStartMinutes(session.startPeriod) &&
                            nowMinutes < periodEndMinutes(session.endPeriod);
                          const blockWidth = innerColWidth;
                          const narrow = blockWidth < colWidth * 0.72;
                          const roomLabel = formatRoomForDisplay(session.room, prefs.roomDisplay);
                          return (
                            <Pressable
                              key={session.id + session.weekday + session.startPeriod}
                              onPress={() => {
                                Haptics.selectionAsync().catch(() => {});
                                setDetailSession(session);
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={`${session.name}，${session.teacher}，${roomLabel || session.room}`}
                              style={({ pressed }) => [
                                styles.block,
                                {
                                  top: block.top,
                                  height: block.height,
                                  left: 1,
                                  width: Math.max(44, blockWidth),
                                  backgroundColor: pair.bg,
                                  borderColor: inProgress ? colors.ember : 'transparent',
                                  borderWidth: inProgress ? 1.5 : 0,
                                  opacity: pressed ? 0.82 : 1,
                                },
                              ]}
                            >
                              {inProgress ? (
                                <View style={[styles.nowBadge, { backgroundColor: colors.ember, borderColor: colors.card }]} />
                              ) : null}
                              <Text
                                numberOfLines={2}
                                style={[
                                  styles.blockTitle,
                                  { color: pair.text, fontSize: narrow ? 10.5 : 11.5, lineHeight: narrow ? 13.5 : 14.5 },
                                ]}
                              >
                                {session.name}
                              </Text>
                              {roomLabel && span >= 2 ? (
                                <Text
                                  numberOfLines={1}
                                  style={[styles.blockMeta, { color: pair.text, fontSize: narrow ? 8.5 : 9.5 }]}
                                >
                                  {roomLabel}
                                </Text>
                              ) : null}
                            </Pressable>
                          );
                        })}
                      {groupCollidingBlocks(blocks).map((group) => {
                        const groupTop = Math.min(...group.map((b) => b.top));
                        const groupBottom = Math.max(...group.map((b) => b.top + b.height));
                        const groupHeight = groupBottom - groupTop;
                        const groupWidth = Math.max(44, innerColWidth);
                        const laneWidth = innerColWidth / (group[0]?.laneCount ?? 1);
                        const names = group.map((b) => b.session.name);
                        return (
                          <Pressable
                            key={`collision-${day}-${group[0]?.session.id}-${groupTop}`}
                            onPress={() => {
                              Haptics.selectionAsync().catch(() => {});
                              if (snapshot) {
                                const seen = new Map<string, CourseSession>();
                                for (const block of group) {
                                  for (const item of collidingSessionsFor(snapshot.sessions, day, week, block.session)) {
                                    seen.set(`${item.id}-${item.startPeriod}-${item.endPeriod}-${item.weekday}`, item);
                                  }
                                }
                                const colliding = [...seen.values()];
                                if (colliding.length > 1) {
                                  setSlotChoices(colliding);
                                  return;
                                }
                              }
                              if (group[0]) setDetailSession(group[0].session);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`该时段有多门课程：${names.join('、')}，点按选择`}
                            style={({ pressed }) => [
                              styles.collisionCell,
                              {
                                top: groupTop,
                                left: 1,
                                width: groupWidth,
                                height: groupHeight,
                                opacity: pressed ? 0.85 : 1,
                              },
                            ]}
                          >
                            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                              {group.map((block) => {
                                const { session } = block;
                                const pair = getCourseColor(session.name, mode);
                                const span = session.endPeriod - session.startPeriod + 1;
                                const inProgress =
                                  isToday &&
                                  nowMinutes >= periodStartMinutes(session.startPeriod) &&
                                  nowMinutes < periodEndMinutes(session.endPeriod);
                                const blockWidth = laneWidth - 2;
                                const narrow = blockWidth < colWidth * 0.72;
                                const roomLabel = formatRoomForDisplay(session.room, prefs.roomDisplay);
                                return (
                                  <View
                                    key={session.id + session.weekday + session.startPeriod}
                                    style={[
                                      styles.block,
                                      {
                                        top: block.top - groupTop,
                                        height: block.height,
                                        left: block.lane * laneWidth,
                                        width: blockWidth,
                                        backgroundColor: pair.bg,
                                        borderColor: inProgress ? colors.ember : 'transparent',
                                        borderWidth: inProgress ? 1.5 : 0,
                                      },
                                    ]}
                                  >
                                    {inProgress ? (
                                      <View style={[styles.nowBadge, { backgroundColor: colors.ember, borderColor: colors.card }]} />
                                    ) : null}
                                    <Text
                                      numberOfLines={2}
                                      style={[
                                        styles.blockTitle,
                                        { color: pair.text, fontSize: narrow ? 10.5 : 11.5, lineHeight: narrow ? 13.5 : 14.5 },
                                      ]}
                                    >
                                      {session.name}
                                    </Text>
                                    {roomLabel && span >= 2 ? (
                                      <Text
                                        numberOfLines={1}
                                        style={[styles.blockMeta, { color: pair.text, fontSize: narrow ? 8.5 : 9.5 }]}
                                      >
                                        {roomLabel}
                                      </Text>
                                    ) : null}
                                  </View>
                                );
                              })}
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  );
                })}

                {/* "Now" line — Ember marks where you are */}
                {nowY !== null ? (
                  <>
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        top: nowY,
                        left: (todayWeekday - 1) * colWidth + 1,
                        width: Math.max(8, colWidth - 2),
                        height: 1.5,
                        backgroundColor: colors.ember,
                        borderRadius: 1,
                      }}
                    />
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        top: nowY - 3.25,
                        left: (todayWeekday - 1) * colWidth - 8,
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: colors.ember,
                      }}
                    />
                  </>
                ) : null}
              </Animated.View>
            </GestureDetector>

            {!snapshot && loaded ? (
              <View style={[styles.emptyOverlay, { left: TIME_GUTTER, backgroundColor: colors.card }]}>
                <EmptyState
                  icon={CalendarRange}
                  title="还没有课表快照"
                  description={
                    prefs.demoMode
                      ? '点下方按钮载入内置示例课表。'
                      : isLianyiBaseUrl(prefs.academicBaseUrl)
                        ? '通过学校统一身份认证同步真实课表。'
                        : '先在「设置 → 教务系统」保存账号，再同步课表。'
                  }
                  action={
                    !prefs.demoMode && isLianyiBaseUrl(prefs.academicBaseUrl) ? (
                      <PillButton
                        label="统一身份认证同步"
                        onPress={() => router.push({ pathname: '/academic-sso', params: { mode: 'sync' } })}
                      />
                    ) : (
                      <PillButton label="立即同步" onPress={() => void doRefresh(false)} loading={refreshing} />
                    )
                  }
                />
              </View>
            ) : snapshot && weekSessions.length === 0 ? (
              <View style={[styles.emptyOverlay, { left: TIME_GUTTER, backgroundColor: colors.card }]} pointerEvents="none">
                <EmptyState
                  icon={CalendarRange}
                  title="本周暂无课程"
                  description="左右滑动切换周次，或点上方周次跳转。"
                />
              </View>
            ) : null}
          </View>
        </ScrollView>

        {!snapshot && !loaded ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.card }]}>
            <EmptyState icon={CalendarRange} title="正在准备课表" description="正在读取本地课表…" />
          </View>
        ) : null}
      </View>

      <WeekSwitcherSheet
        visible={weekSheetOpen}
        onClose={() => setWeekSheetOpen(false)}
        currentWeek={currentWeek}
        selectedWeek={week}
        totalWeeks={totalWeeks}
        onSelect={pickWeek}
      />

      <CourseDetailSheet
        visible={detailSession !== null}
        onClose={() => setDetailSession(null)}
        session={detailSession}
      />

      {/* Colliding courses selection sheet (same weekday / overlapping periods) */}
      <SpringBottomSheet
        visible={slotChoices !== null}
        onClose={() => setSlotChoices(null)}
        title="同一时段有多门课程"
        subtitle={
          slotChoices && slotChoices[0]
            ? `${WEEKDAY_FULL[slotChoices[0].weekday - 1]} · ${sessionPeriodLabel(slotChoices[0])} · 第 ${week} 周`
            : undefined
        }
        detents={[0.56, 0.88]}
        initialDetent={0}
        footer={<PillButton label="关闭" variant="soft" onPress={() => setSlotChoices(null)} />}
      >
        <View style={{ gap: space.sm }}>
          {slotChoices?.map((item) => {
            const pair = getCourseColor(item.name, mode);
            const room = formatRoomForDisplay(item.room, prefs.roomDisplay);
            return (
              <Pressable
                key={`${item.id}-${item.startPeriod}`}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setSlotChoices(null);
                  setDetailSession(item);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${item.name}，${sessionTimeLabel(item) || sessionPeriodLabel(item)}`}
                style={({ pressed }) => [
                  styles.choiceRow,
                  {
                    backgroundColor: pair.bg,
                    borderColor: colors.hairline,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[text.bodyStrong, { color: pair.text }]} numberOfLines={2}>
                    {item.name}
                  </Text>
                  <Text style={[text.micro, { color: pair.text, opacity: 0.82, marginTop: 3 }]} numberOfLines={1}>
                    {sessionTimeLabel(item) || sessionPeriodLabel(item)} · {item.teacher || '教师待定'}
                    {room ? ` · ${room}` : ''}
                  </Text>
                </View>
                <ChevronDown size={16} color={pair.text} strokeWidth={ICON_STROKE} style={{ transform: [{ rotate: '-90deg' }] }} />
              </Pressable>
            );
          })}
        </View>
      </SpringBottomSheet>

      {/* WakeUp CSV export confirmation */}
      <SpringBottomSheet
        visible={exportSheetOpen}
        onClose={() => setExportSheetOpen(false)}
        title="导出 WakeUp 课程表"
        subtitle="从本机缓存生成 · 无需联网"
        detents={[0.6, 0.9]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton
              label="导出并分享 .csv"
              icon={Share2}
              onPress={handleShareExport}
              loading={exporting}
              disabled={!snapshot}
            />
            <PillButton
              label="复制 CSV 文本"
              icon={Copy}
              variant="soft"
              onPress={handleCopyCsv}
              disabled={!snapshot}
            />
          </View>
        }
      >
        <View style={styles.exportSummary}>
          <View style={[styles.exportIcon, { backgroundColor: colors.chip }]}>
            <FileSpreadsheet size={22} color={colors.text} strokeWidth={ICON_STROKE} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[text.cardTitle, { color: colors.ink }]}>标准 WakeUp CSV</Text>
            <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
              {snapshot
                ? `${snapshot.sessions.length} 条课程记录 · 当前快照 ${formatMonthDay(new Date(snapshot.syncedAt))} ${formatSyncTime(snapshot.syncedAt, now)}`
                : '暂无可导出的课表快照'}
            </Text>
          </View>
        </View>

        <View style={{ marginTop: space.lg, gap: space.sm }}>
          <Text style={[text.metaStrong, { color: colors.secondary }]}>CSV 列（UTF-8 BOM · CRLF）</Text>
          <View style={styles.csvCols}>
            {WAKEUP_CSV_HEADERS.map((header) => (
              <View key={header} style={[styles.csvChip, { backgroundColor: colors.chip }]}>
                <Text style={[text.micro, { color: colors.text }]}>{header}</Text>
              </View>
            ))}
          </View>
        </View>

        <InfoNote
          icon={Check}
          style={{ marginTop: space.lg }}
          text="本机生成标准 WakeUp CSV 并调起分享；若分享失败，可点下方「复制 CSV 文本」。"
        />
      </SpringBottomSheet>
    </TabPage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: space.gutter,
    gap: space.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  weekPill: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: radius.full,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    overflow: 'hidden',
  },
  weekPillTint: {
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  subRow: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 18,
  },
  sourceDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  emberDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  backToNow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingLeft: 6,
    minHeight: 44,
    minWidth: 44,
  },
  headerActions: {
    flexDirection: 'row',
    gap: space.sm,
    paddingTop: 6,
  },
  gridCard: {
    flex: 1,
    marginTop: 12,
    marginHorizontal: 14,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowOpacity: 0.06,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 2,
  },
  dayHeaderRow: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dayHeaderCell: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  todayDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    marginTop: 1,
  },
  hairlineRow: {
    position: 'absolute',
    height: StyleSheet.hairlineWidth,
  },
  timeGutter: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: TIME_GUTTER,
  },
  periodCell: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 0,
  },
  dayColumn: {
    position: 'absolute',
    top: 0,
  },
  block: {
    position: 'absolute',
    borderRadius: 11,
    paddingHorizontal: 5,
    paddingTop: 4,
    paddingBottom: 3,
    overflow: 'hidden',
  },
  collisionCell: {
    position: 'absolute',
    minWidth: 44,
    borderRadius: 11,
    overflow: 'hidden',
  },
  blockTitle: {
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  blockMeta: {
    marginTop: 2,
    fontWeight: '600',
    opacity: 0.8,
  },
  nowBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.5,
  },
  emptyOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  exportSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.xs,
  },
  exportIcon: {
    width: 46,
    height: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  csvCols: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  csvChip: {
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  choiceRow: {
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
