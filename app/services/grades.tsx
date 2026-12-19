import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ChevronRight, GraduationCap, Lock } from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import { RatchetRefreshControl } from '@/components/RatchetRefreshControl';
import { RollingFigure } from '@/components/RollingFigure';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import { TickRulerProgress } from '@/components/TickRulerProgress';
import {
  Badge,
  Card,
  ChipGroup,
  Divider,
  EmptyState,
  InfoNote,
  KeyValueRow,
  LoadingBlock,
  PageHeader,
  PillButton,
} from '@/components/ui';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AcademicError, getLocalGrades, syncGrades } from '@/services/academic';
import { isLianyiBaseUrl } from '@/utils/lianyiProtocol';
import type { GradesSnapshot } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { getCourseColor } from '@/utils/courseColors';
import { formatSyncTime, trimNumber } from '@/utils/date';
import {
  describeGrade,
  formatTermLabel,
  summarizeGrades,
  type RawGradeRow,
} from '@/utils/gradesSummary';

export default function GradesScreen() {
  const insets = useSafeAreaInsets();
  const { colors, mode } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [snapshot, setSnapshot] = useState<GradesSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTerm, setSelectedTerm] = useState<string>('ALL');
  const [detailRow, setDetailRow] = useState<RawGradeRow | null>(null);

  const loadCache = useCallback(async () => {
    try {
      const cached = await getLocalGrades();
      setSnapshot(cached);
    } catch (error) {
      setSnapshot(null);
      showToast({
        title: '读取成绩缓存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setLoaded(true);
    }
  }, [showToast]);

  useFocusEffect(
    useCallback(() => {
      void loadCache();
    }, [loadCache]),
  );

  const doRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const fresh = await syncGrades();
      setSnapshot(fresh);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: '成绩已同步',
        detail: `${prefs.demoMode ? '演示数据' : '实网数据'} · ${fresh.rows.length} 门课程`,
        tone: 'success',
      });
    } catch (error) {
      if (
        !prefs.demoMode &&
        isLianyiBaseUrl(prefs.academicBaseUrl) &&
        error instanceof AcademicError &&
        (error.code === 'session' || error.code === 'config')
      ) {
        router.push({ pathname: '/academic-sso', params: { mode: 'sync' } });
        return;
      }
      showToast({
        title: '成绩同步失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setRefreshing(false);
    }
  }, [prefs.academicBaseUrl, prefs.demoMode, refreshing, showToast]);

  const rows = snapshot?.rows ?? [];
  const report = useMemo(() => summarizeGrades(rows), [rows]);
  const overall = report.overall;

  const termOptions = useMemo(
    () => [
      { value: 'ALL', label: '全部学期' },
      ...report.terms.map((t) => ({
        value: t.term,
        label: t.term.replace(/^\d{2}(\d{2})-\d{2}(\d{2})-(\d+)$/, '$1-$2·$3'),
      })),
    ],
    [report.terms],
  );

  const activeTerm = selectedTerm === 'ALL' ? null : report.terms.find((t) => t.term === selectedTerm) ?? null;
  const displayedRows = activeTerm ? activeTerm.rows : rows;
  const displayedSummary = activeTerm ? activeTerm.summary : overall;
  const detailDisplay = detailRow ? describeGrade(detailRow) : null;

  const contentBottom = insets.bottom + 28;

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title="课程成绩"
        subtitle={
          snapshot
            ? `${snapshot.source === 'demo' ? '演示数据' : '实网数据'} · 同步于 ${formatSyncTime(snapshot.syncedAt)}`
            : '教务系统 · 缓存优先'
        }
        right={
          <RatchetRefreshControl
            compact
            refreshing={refreshing}
            onRefresh={doRefresh}
            label="同步成绩"
          />
        }
      />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: contentBottom }}
        showsVerticalScrollIndicator={false}
      >
        {!loaded ? (
          <LoadingBlock label="正在读取成绩缓存…" />
        ) : !snapshot ? (
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.lg }}>
            <Card>
              <EmptyState
                icon={GraduationCap}
                title="还没有成绩快照"
                description={
                  prefs.demoMode
                    ? '点下方按钮载入内置示例成绩。'
                    : isLianyiBaseUrl(prefs.academicBaseUrl)
                      ? '通过学校统一身份认证同步真实成绩。'
                      : '先在「设置 → 教务系统」配置账号，再同步成绩。'
                }
                action={
                  !prefs.demoMode && isLianyiBaseUrl(prefs.academicBaseUrl) ? (
                    <PillButton
                      label="统一身份认证同步"
                      onPress={() => router.push({ pathname: '/academic-sso', params: { mode: 'sync' } })}
                    />
                  ) : (
                    <PillButton label="立即同步" onPress={doRefresh} loading={refreshing} />
                  )
                }
              />
            </Card>
          </View>
        ) : (
          <>
            {/* GPA hero */}
            <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm }}>
              <Card>
                <View style={styles.heroTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[text.microCaps, { color: colors.secondary }]}>GRADE POINT AVERAGE</Text>
                    <View style={styles.gpaRow}>
                      <RollingFigure
                        text={overall.gpa.toFixed(2)}
                        style={[text.figure, { color: colors.ink, fontSize: 42, lineHeight: 46 }]}
                      />
                      <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: 6 }]}>
                        / {overall.gpaScale.toFixed(1)}
                      </Text>
                    </View>
                    <Text style={[text.micro, { color: colors.tertiary, marginTop: 2 }]}>
                      学分加权绩点 · 不含未评
                    </Text>
                  </View>
                  <Badge label={`已修 ${trimNumber(overall.earnedCredits, 1)} 学分`} tone="success" />
                </View>

                <TickRulerProgress
                  progress={Math.min(1, overall.gpa / overall.gpaScale)}
                  ticks={44}
                  tickHeight={22}
                  label="GPA 刻度"
                  valueText={`${Math.round(Math.min(1, overall.gpa / overall.gpaScale) * 100)}%`}
                  style={{ marginTop: space.lg }}
                />

                <Divider style={{ marginVertical: space.lg }} />

                <View style={styles.statRow}>
                  <View style={styles.statCol}>
                    <Text style={[text.micro, { color: colors.secondary }]}>加权平均分</Text>
                    <Text style={[text.figureSm, { color: colors.ink, fontSize: 21, lineHeight: 26 }]}>
                      {overall.weightedAverage > 0 ? overall.weightedAverage.toFixed(1) : '—'}
                    </Text>
                  </View>
                  <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                  <View style={styles.statCol}>
                    <Text style={[text.micro, { color: colors.secondary }]}>已评课程</Text>
                    <Text style={[text.figureSm, { color: colors.ink, fontSize: 21, lineHeight: 26 }]}>
                      {overall.evaluatedCount} 门
                    </Text>
                  </View>
                  <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                  <View style={styles.statCol}>
                    <Text style={[text.micro, { color: colors.secondary }]}>未评隐藏</Text>
                    <Text style={[text.figureSm, { color: colors.ink, fontSize: 21, lineHeight: 26 }]}>
                      {overall.maskedCount} 门
                    </Text>
                  </View>
                </View>
              </Card>
            </View>

            {/* Term chips */}
            <ChipGroup
              scrollable
              options={termOptions}
              value={selectedTerm}
              onChange={setSelectedTerm}
              style={{ paddingHorizontal: space.lg, paddingVertical: space.lg }}
            />

            {/* Course rows */}
            <View style={{ paddingHorizontal: space.lg }}>
              <Card padded={false} style={{ paddingHorizontal: space.card }}>
                <View style={styles.listHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={[text.cardTitle, { color: colors.ink }]}>
                      {activeTerm ? formatTermLabel(activeTerm.term) : '全部课程'}
                    </Text>
                    <Text style={[text.micro, { color: colors.secondary, marginTop: 2 }]}>
                      {displayedRows.length} 门课程 · 学期 GPA {displayedSummary.gpa.toFixed(2)} · 已修{' '}
                      {trimNumber(displayedSummary.earnedCredits, 1)} 学分
                    </Text>
                  </View>
                </View>
                <Divider />

                {displayedRows.map((row, index) => {
                  const display = describeGrade(row);
                  const pair = getCourseColor(row.courseName, mode);
                  return (
                    <View key={`${row.id ?? `${row.term}-${row.courseName}`}-${index}`}>
                      {index > 0 ? <Divider /> : null}
                      <Pressable
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setDetailRow(row);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`${row.courseName}，${display.masked ? '未评' : `${display.scoreText} 分`}`}
                        style={({ pressed }) => [styles.courseRow, { opacity: pressed ? 0.62 : 1 }]}
                      >
                        <View style={[styles.colorBar, { backgroundColor: pair.text }]} />
                        <View style={{ flex: 1 }}>
                          <Text style={[text.bodyStrong, { color: colors.ink }]} numberOfLines={2}>
                            {row.courseName}
                          </Text>
                          <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                            {trimNumber(row.credit, 1)} 学分
                            {row.nature ? ` · ${row.nature}` : ''}
                            {row.examType ? ` · ${row.examType}` : ''}
                          </Text>
                        </View>
                        <View style={styles.scoreCol}>
                          {display.masked ? (
                            <Badge label="未评" tone="neutral" icon={Lock} />
                          ) : display.evaluated ? (
                            <>
                              <Text
                                style={[
                                  text.figureSm,
                                  {
                                    color: display.passed ? colors.ink : colors.danger,
                                    fontSize: 21,
                                    lineHeight: 25,
                                    fontWeight: '600',
                                  },
                                ]}
                              >
                                {display.scoreText}
                              </Text>
                              <Text style={[text.micro, { color: colors.secondary, fontVariant: ['tabular-nums'] }]}>
                                绩点 {display.gradePointText}
                              </Text>
                            </>
                          ) : (
                            <Text style={[text.meta, { color: colors.tertiary }]}>—</Text>
                          )}
                        </View>
                        <ChevronRight size={17} color={colors.tertiary} strokeWidth={ICON_STROKE} />
                      </Pressable>
                    </View>
                  );
                })}

                {overall.maskedCount > 0 ? (
                  <InfoNote
                    icon={Lock}
                    style={{ marginVertical: space.md }}
                    text={`${overall.maskedCount} 门未评课程已隐藏，不计入 GPA 与已修学分。`}
                  />
                ) : null}
              </Card>
            </View>
          </>
        )}
      </ScrollView>

      {/* Single course detail */}
      <SpringBottomSheet
        visible={detailRow !== null}
        onClose={() => setDetailRow(null)}
        title="单科成绩详情"
        detents={[0.58, 0.9]}
        initialDetent={0}
        footer={<PillButton label="关闭" variant="soft" onPress={() => setDetailRow(null)} />}
      >
        {detailRow && detailDisplay ? (
          <>
            <View
              style={[
                styles.detailBanner,
                { backgroundColor: getCourseColor(detailRow.courseName, mode).bg },
              ]}
            >
              <Text
                style={[
                  styles.detailTitle,
                  { color: getCourseColor(detailRow.courseName, mode).text },
                ]}
                numberOfLines={2}
              >
                {detailRow.courseName}
              </Text>
              <Text
                style={[
                  text.meta,
                  { color: getCourseColor(detailRow.courseName, mode).text, opacity: 0.82, marginTop: 4 },
                ]}
              >
                {formatTermLabel(detailRow.term)} · {trimNumber(detailRow.credit, 1)} 学分
                {detailRow.nature ? ` · ${detailRow.nature}` : ''}
              </Text>
            </View>

            {detailDisplay.masked ? (
              <InfoNote
                icon={Lock}
                tone="neutral"
                style={{ marginTop: space.md }}
                text="该课程尚未出分，成绩与绩点已隐藏，不计入 GPA。"
              />
            ) : null}

            <View style={{ marginTop: space.md }}>
              <KeyValueRow label="课程名称" value={detailRow.courseName} />
              <KeyValueRow label="学期" value={formatTermLabel(detailRow.term)} />
              <KeyValueRow label="成绩" value={detailDisplay.evaluated ? detailDisplay.scoreText : '未评 / 暂无'} />
              <KeyValueRow
                label="绩点"
                value={
                  detailDisplay.evaluated
                    ? `${detailDisplay.gradePointText} / ${displayedSummary.gpaScale.toFixed(1)}`
                    : '不计入 GPA'
                }
              />
              <KeyValueRow
                label="是否通过"
                value={detailDisplay.evaluated ? (detailDisplay.passed ? '通过' : '未通过') : '—'}
                valueColor={
                  detailDisplay.evaluated
                    ? detailDisplay.passed
                      ? colors.success
                      : colors.danger
                    : colors.secondary
                }
              />
              <KeyValueRow label="学分" value={`${trimNumber(detailRow.credit, 1)} 学分`} />
              <KeyValueRow label="课程性质" value={detailRow.nature ?? '—'} />
              <KeyValueRow label="考核方式" value={detailRow.examType ?? '—'} />
              <KeyValueRow label="学时" value={detailRow.hours ? `${detailRow.hours} 学时` : '—'} />
              <KeyValueRow label="课程代码" value={detailRow.courseCode ?? '—'} />
            </View>

            <Text style={[text.micro, { color: colors.tertiary, marginTop: space.md, lineHeight: 17 }]}>
              默认按 4.0 制换算（教务返回 5.0 制时自动对齐），五级制按 95/85/75/65/50 折算；以学校教务正式成绩为准。
            </Text>
          </>
        ) : null}
      </SpringBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  gpaRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    marginTop: 6,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statCol: {
    flex: 1,
    gap: 2,
  },
  statRule: {
    width: StyleSheet.hairlineWidth,
    height: 30,
    marginHorizontal: space.md,
  },
  listHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: space.lg,
    paddingBottom: space.md,
  },
  courseRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 11,
  },
  colorBar: {
    width: 4,
    height: 34,
    borderRadius: 2,
    opacity: 0.75,
  },
  scoreCol: {
    alignItems: 'flex-end',
    gap: 1,
    minWidth: 54,
  },
  detailBanner: {
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    marginTop: space.xs,
  },
  detailTitle: {
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
});
