import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, DoorOpen, Info, Minus, Plus, Search } from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import {
  Badge,
  Card,
  ChipGroup,
  Divider,
  EmptyState,
  InfoNote,
  LoadingBlock,
  PageHeader,
  PillButton,
} from '@/components/ui';
import { computeCurrentWeek, getLocalTimetable, guessTermStart, queryClassrooms } from '@/services/academic';
import { DEMO_BUILDINGS } from '@/services/demoData';
import type { ClassroomQuery, ClassroomResult } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import { formatHMS, toDateKey } from '@/utils/date';
import { isLianyiBaseUrl } from '@/utils/lianyiProtocol';
import { MAX_WEEKS, WEEKDAY_FULL, type Weekday } from '@/utils/timetableLayout';

const PERIOD_RANGES = [
  { value: '1-2', label: '1-2 节', start: 1, end: 2 },
  { value: '3-4', label: '3-4 节', start: 3, end: 4 },
  { value: '5-6', label: '5-6 节', start: 5, end: 6 },
  { value: '7-8', label: '7-8 节', start: 7, end: 8 },
  { value: '9-10', label: '9-10 节', start: 9, end: 10 },
] as const;

type RangeValue = (typeof PERIOD_RANGES)[number]['value'];

const WEEKDAY_OPTIONS: Array<{ value: string; label: string }> = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
  value: String(d),
  label: WEEKDAY_FULL[d - 1],
}));

const BUILDING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '全部', label: '全部楼栋' },
  ...DEMO_BUILDINGS.map((b) => ({ value: b as string, label: b })),
];

/**
 * Real-time empty-classroom query. Results stay in component state only and
 * are never written to disk (leaving the screen forgets them).
 */
export default function ClassroomsScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [week, setWeek] = useState<number>(() =>
    computeCurrentWeek(toDateKey(guessTermStart(new Date())), MAX_WEEKS, new Date()),
  );
  const [weekday, setWeekday] = useState<Weekday>(1);
  const [range, setRange] = useState<RangeValue>('1-2');
  const [building, setBuilding] = useState('全部');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClassroomResult | null>(null);
  const autoRan = useRef(false);

  const runQuery = useCallback(
    async (override?: Partial<ClassroomQuery>) => {
      const selectedRange = PERIOD_RANGES.find((r) => r.value === range) ?? PERIOD_RANGES[0];
      const query: ClassroomQuery = {
        week: override?.week ?? week,
        weekday: override?.weekday ?? weekday,
        startPeriod: override?.startPeriod ?? selectedRange.start,
        endPeriod: override?.endPeriod ?? selectedRange.end,
        building: override?.building ?? building,
      };
      if (!prefs.demoMode && isLianyiBaseUrl(prefs.academicBaseUrl)) {
        setResult(null);
        setError(
          '请进入教务「教室借用」查看可用场地。',
        );
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const fresh = await queryClassrooms(query);
        setResult(fresh);
        Haptics.selectionAsync().catch(() => {});
      } catch (err) {
        setError(err instanceof Error ? err.message : '查询失败，请稍后重试');
        setResult(null);
        showToast({
          title: '空教室查询失败',
          detail: err instanceof Error ? err.message : '请稍后重试',
          tone: 'danger',
        });
      } finally {
        setLoading(false);
      }
    },
    [building, prefs.academicBaseUrl, prefs.demoMode, range, showToast, week, weekday],
  );

  // Resolve the current teaching week on first mount, then auto-query once.
  useEffect(() => {
    let alive = true;
    (async () => {
      const timetable = await getLocalTimetable();
      if (!alive) return;
      // Sensible default: computed current teaching week from the cached termStart (or term guess).
      const now = new Date();
      const current = timetable
        ? computeCurrentWeek(timetable.termStart, timetable.totalWeeks, now)
        : computeCurrentWeek(toDateKey(guessTermStart(now)), MAX_WEEKS, now);
      const today = new Date().getDay();
      const todayWeekday = (today === 0 ? 7 : today) as Weekday;
      const initialWeekday = todayWeekday <= 5 ? todayWeekday : 1;
      setWeek(current);
      setWeekday(initialWeekday);
      if (!autoRan.current) {
        autoRan.current = true;
        void runQuery({ week: current, weekday: initialWeekday });
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const freeRooms = result?.rooms.filter((r) => r.occupied === false) ?? [];
  const busyRooms = result?.rooms.filter((r) => r.occupied === true) ?? [];
  const unknownRooms = result?.rooms.filter((r) => r.occupied === null) ?? [];
  const orderedRooms = [...freeRooms, ...busyRooms, ...unknownRooms];

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader title="空教室查询" subtitle="实时查询 · 不写入本地缓存" />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28, paddingHorizontal: space.lg, paddingTop: space.sm }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Card>
          {/* Week stepper */}
          <View style={styles.stepperRow}>
            <View style={{ flex: 1 }}>
              <Text style={[text.metaStrong, { color: colors.secondary }]}>教学周</Text>
              <Text style={[text.figureSm, { color: colors.ink, marginTop: 2 }]}>第 {week} 周</Text>
            </View>
            <Pressable
              onPress={() => {
                if (week <= 1) return;
                const next = week - 1;
                setWeek(next);
                Haptics.selectionAsync().catch(() => {});
              }}
              disabled={week <= 1}
              accessibilityRole="button"
              accessibilityLabel="上一周"
              hitSlop={4}
              style={({ pressed }) => [
                styles.stepBtn,
                { backgroundColor: colors.chip, opacity: week <= 1 ? 0.35 : pressed ? 0.7 : 1 },
              ]}
            >
              <Minus size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
            <Pressable
              onPress={() => {
                if (week >= MAX_WEEKS) return;
                const next = week + 1;
                setWeek(next);
                Haptics.selectionAsync().catch(() => {});
              }}
              disabled={week >= MAX_WEEKS}
              accessibilityRole="button"
              accessibilityLabel="下一周"
              hitSlop={4}
              style={({ pressed }) => [
                styles.stepBtn,
                { backgroundColor: colors.chip, opacity: week >= MAX_WEEKS ? 0.35 : pressed ? 0.7 : 1 },
              ]}
            >
              <Plus size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
            </Pressable>
          </View>

          <Divider style={{ marginVertical: space.md }} />

          <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: space.sm }]}>星期</Text>
          <ChipGroup
            scrollable
            options={WEEKDAY_OPTIONS}
            value={String(weekday)}
            onChange={(next) => setWeekday(Number(next) as Weekday)}
          />

          <Text style={[text.metaStrong, { color: colors.secondary, marginTop: space.lg, marginBottom: space.sm }]}>
            节次
          </Text>
          <ChipGroup
            scrollable
            options={PERIOD_RANGES.map((r) => ({ value: r.value, label: r.label }))}
            value={range}
            onChange={setRange}
          />

          <Text style={[text.metaStrong, { color: colors.secondary, marginTop: space.lg, marginBottom: space.sm }]}>
            楼栋
          </Text>
          <ChipGroup
            scrollable
            options={BUILDING_OPTIONS}
            value={building}
            onChange={setBuilding}
          />

          <PillButton
            label={loading ? '查询中…' : '查询空教室'}
            icon={Search}
            onPress={() => void runQuery()}
            loading={loading}
            style={{ marginTop: space.lg }}
          />
        </Card>

        <View style={{ marginTop: space.lg }}>
          {error ? (
            <Card>
              <EmptyState
                icon={DoorOpen}
                title={!prefs.demoMode && isLianyiBaseUrl(prefs.academicBaseUrl) ? '请通过教务页面查看' : '查询没有成功'}
                description={error}
                action={
                  !prefs.demoMode && isLianyiBaseUrl(prefs.academicBaseUrl) ? (
                    <PillButton
                      label="打开教务「教室借用」"
                      onPress={() => router.push({ pathname: '/academic-sso', params: { mode: 'classrooms' } })}
                    />
                  ) : (
                    <PillButton label="重试" variant="soft" onPress={() => void runQuery()} />
                  )
                }
              />
            </Card>
          ) : loading && !result ? (
            <Card>
              <LoadingBlock label={`正在查询第 ${week} 周 ${WEEKDAY_FULL[weekday - 1]} 的空教室…`} />
            </Card>
          ) : result ? (
            <>
              <Card style={{ marginBottom: space.md }}>
                <View style={styles.resultHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={[text.cardTitle, { color: colors.ink }]}>
                      第 {result.query.week} 周 · {WEEKDAY_FULL[result.query.weekday - 1]} · 第 {result.query.startPeriod}-
                      {result.query.endPeriod} 节
                    </Text>
                    <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
                      {result.query.building === '全部' ? '全部楼栋' : result.query.building} · 查询于{' '}
                      {formatHMS(new Date(result.queriedAt))}
                    </Text>
                  </View>
                  <Badge label={`${freeRooms.length} 间空闲`} tone={freeRooms.length > 0 ? 'success' : 'neutral'} dot />
                </View>
                <Divider style={{ marginVertical: space.md }} />
                <Text style={[text.meta, { color: colors.secondary }]}>
                  共 {result.rooms.length} 间教室 · 空闲 {freeRooms.length} 间 · 有课 {busyRooms.length} 间
                  {unknownRooms.length > 0 ? ` · 状态未知 ${unknownRooms.length} 间` : ''}
                </Text>
              </Card>

              {orderedRooms.length === 0 ? (
                <Card>
                  <EmptyState icon={DoorOpen} title="没有匹配的教室" description="换一个楼栋或节次再试试。" />
                </Card>
              ) : (
                <Card padded={false} style={{ paddingHorizontal: space.card }}>
                  {orderedRooms.map((room, index) => (
                    <View key={room.id}>
                      {index > 0 ? <Divider /> : null}
                      <View style={styles.roomRow}>
                        <View
                          style={[
                            styles.roomIcon,
                            {
                              backgroundColor:
                                room.occupied === false ? colors.successSoft : colors.chip,
                            },
                          ]}
                        >
                          {room.occupied === true ? (
                            <Text style={[text.micro, { color: colors.secondary, fontWeight: '700' }]}>占</Text>
                          ) : room.occupied === false ? (
                            <Check size={17} color={colors.success} strokeWidth={ICON_STROKE} />
                          ) : (
                            <Text style={[text.micro, { color: colors.secondary, fontWeight: '700' }]}>?</Text>
                          )}
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[text.bodyStrong, { color: colors.ink, fontVariant: ['tabular-nums'] }]} numberOfLines={2}>
                            {room.room}
                          </Text>
                          <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                            {room.building} ·{' '}
                            {room.occupied === true
                              ? `有课${room.courseName ? ` · ${room.courseName}` : ''}`
                              : room.occupied === false
                                ? `空闲${room.capacity !== null ? ` · 可容纳 ${room.capacity} 人` : ''}`
                                : `状态未知${room.capacity !== null ? ` · 容量 ${room.capacity} 人` : ''}`}
                          </Text>
                        </View>
                        <Badge
                          label={room.occupied === true ? '有课' : room.occupied === false ? '空闲' : '未知'}
                          tone={room.occupied === false ? 'success' : 'neutral'}
                        />
                      </View>
                    </View>
                  ))}
                </Card>
              )}
            </>
          ) : null}
        </View>

        <InfoNote
          icon={Info}
          style={{ marginTop: space.lg }}
          text={`${prefs.demoMode ? '演示模式：当前为内置示例数据。' : '场地以教务页面为准。'}结果不落盘，离开即清。`}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  roomRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 10,
  },
  roomIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
