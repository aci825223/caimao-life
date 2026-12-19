import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Award } from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import { RatchetRefreshControl } from '@/components/RatchetRefreshControl';
import { RollingFigure } from '@/components/RollingFigure';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import { TickRulerProgress } from '@/components/TickRulerProgress';
import {
  Badge,
  Card,
  Divider,
  EmptyState,
  InfoNote,
  LoadingBlock,
  PageHeader,
  PillButton,
} from '@/components/ui';
import { AcademicError, getLocalQuality, syncQualityCredits } from '@/services/academic';
import { isLianyiBaseUrl } from '@/utils/lianyiProtocol';
import type { QualityCredentialItem, QualitySnapshot } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space, text } from '@/theme/tokens';
import { formatSyncTime, trimNumber } from '@/utils/date';

const isEstimatedItem = (item: QualityCredentialItem) => item.id.startsWith('ly-gq-');
const estimatedItemStatus = (item: QualityCredentialItem) =>
  item.earned >= item.required ? '全部通过' : item.earned > 0 ? '部分通过' : '未通过';

export default function QualityScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [snapshot, setSnapshot] = useState<QualitySnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [detailItem, setDetailItem] = useState<QualityCredentialItem | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        try {
          const cached = await getLocalQuality();
          if (!alive) return;
          setSnapshot(cached);
          setLoaded(true);
        } catch (error) {
          if (!alive) return;
          setSnapshot(null);
          setLoaded(true);
          showToast({
            title: '读取素质学分缓存失败',
            detail: error instanceof Error ? error.message : '请稍后重试',
            tone: 'danger',
          });
        }
      })();
      return () => {
        alive = false;
      };
    }, [showToast]),
  );

  const doRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const fresh = await syncQualityCredits();
      setSnapshot(fresh);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: '素质学分已同步',
        detail: `${prefs.demoMode ? '演示数据' : '实网数据'} · ${fresh.items.length} 个模块`,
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
        title: '素质学分同步失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setRefreshing(false);
    }
  }, [prefs.academicBaseUrl, prefs.demoMode, refreshing, showToast]);

  const totals = useMemo(() => {
    const items = snapshot?.items ?? [];
    const earned = items.reduce((sum, item) => sum + item.earned, 0);
    const required = items.reduce((sum, item) => sum + item.required, 0);
    const done = items.filter((item) => item.earned >= item.required).length;
    return { earned, required, done, count: items.length, ratio: required > 0 ? Math.min(1, earned / required) : 0 };
  }, [snapshot]);

  const estimated = useMemo(() => {
    const items = snapshot?.items ?? [];
    return items.length > 0 && items.some(isEstimatedItem);
  }, [snapshot]);

  const detailEstimated = detailItem !== null && isEstimatedItem(detailItem);
  const detailStatus = detailItem
    ? detailEstimated
      ? estimatedItemStatus(detailItem)
      : detailItem.earned >= detailItem.required
        ? '已达标'
        : '未达标'
    : '';
  const detailNote = detailItem
    ? detailEstimated
      ? `按成绩记录汇总，补考或重修可能重复计入。${detailItem.note ? `${detailItem.note}。` : ''}`
      : detailItem.note
    : undefined;

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title={estimated ? '学业学分估算' : '素质学分'}
        subtitle={
          snapshot
            ? estimated
              ? `同步于 ${formatSyncTime(snapshot.syncedAt)}`
              : `${snapshot.source === 'demo' ? '演示数据' : '实网数据'} · 同步于 ${formatSyncTime(snapshot.syncedAt)}`
            : '素质与学业学分记录'
        }
        right={
          <RatchetRefreshControl
            compact
            refreshing={refreshing}
            onRefresh={doRefresh}
            label="同步素质学分"
          />
        }
      />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28, paddingHorizontal: space.lg, paddingTop: space.sm }}
        showsVerticalScrollIndicator={false}
      >
        {!loaded ? (
          <Card>
            <LoadingBlock label="正在读取素质学分缓存…" />
          </Card>
        ) : !snapshot ? (
          <Card>
            <EmptyState
              icon={Award}
              title="还没有素质学分报告"
              description={
                prefs.demoMode
                  ? '点下方按钮载入内置示例报告。'
                  : isLianyiBaseUrl(prefs.academicBaseUrl)
                    ? '通过学校统一身份认证同步素质学分。'
                    : '先在「设置 → 教务系统」配置账号，再同步。'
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
        ) : (
          <>
            <Card>
              <Text style={[text.microCaps, { color: colors.secondary }]}>
                {estimated ? '通过学分占比' : 'QUALITY CREDITS · 综合素质'}
              </Text>
              <View style={styles.heroRow}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 4 }}>
                    <RollingFigure
                      text={String(Math.round(totals.ratio * 100))}
                      style={[text.figure, { color: colors.ink, fontSize: 42, lineHeight: 46 }]}
                    />
                    <Text style={[text.metaStrong, { color: colors.secondary }]}>
                      {estimated ? '% 已通过' : '% 达标'}
                    </Text>
                  </View>
                  <Text style={[text.meta, { color: colors.secondary, marginTop: 4 }]}>
                    {estimated
                      ? `通过 ${trimNumber(totals.earned, 1)} / 共 ${trimNumber(totals.required, 1)} 学分`
                      : `已获 ${trimNumber(totals.earned, 1)} / ${trimNumber(totals.required, 1)} 分 · ${totals.done}/${totals.count} 项达标`}
                  </Text>
                </View>
                <Badge
                  label={
                    estimated
                      ? totals.done === totals.count
                        ? '全部通过'
                        : '未全部通过'
                      : totals.done === totals.count
                        ? '全部达标'
                        : '进行中'
                  }
                  tone={totals.done === totals.count ? 'success' : 'warning'}
                  dot
                />
              </View>

              <TickRulerProgress
                progress={totals.ratio}
                ticks={48}
                tickHeight={24}
                label={estimated ? '通过学分占比' : '综合素质达标进度'}
                valueText={
                  estimated
                    ? `${trimNumber(totals.earned, 1)} / ${trimNumber(totals.required, 1)} 学分`
                    : `${trimNumber(totals.earned, 1)} / ${trimNumber(totals.required, 1)} 分`
                }
                style={{ marginTop: space.lg }}
              />
            </Card>

            <View style={{ marginTop: space.lg }}>
              <Card padded={false} style={{ paddingHorizontal: space.card }}>
                <View style={styles.listHead}>
                  <Text style={[text.cardTitle, { color: colors.ink }]}>
                    {estimated ? '课程分类' : '达标模块'}
                  </Text>
                  <Text style={[text.micro, { color: colors.secondary, marginTop: 2 }]}>
                    {estimated ? '点按查看估算说明' : '点按查看得分说明'}
                  </Text>
                </View>
                <Divider />
                {snapshot.items.map((item, index) => {
                  const itemEstimated = isEstimatedItem(item);
                  const done = item.earned >= item.required;
                  const ratio = item.required > 0 ? Math.min(1, item.earned / item.required) : 0;
                  const estimatedStatus = estimatedItemStatus(item);
                  return (
                    <View key={item.id}>
                      {index > 0 ? <Divider /> : null}
                      <Pressable
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setDetailItem(item);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={
                          itemEstimated
                            ? `${item.name}，成绩估算，已通过 ${trimNumber(item.earned, 1)} / 记录总学分 ${trimNumber(item.required, 1)} ${item.unit}，${estimatedStatus}，查看估算说明`
                            : `${item.name}，${done ? '已达标' : '未达标'}，查看得分说明`
                        }
                        style={({ pressed }) => [styles.itemWrap, { opacity: pressed ? 0.65 : 1 }]}
                      >
                        <View style={styles.itemRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={[text.bodyStrong, { color: colors.ink }]} numberOfLines={2}>
                              {item.name}
                            </Text>
                            <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={2}>
                              {itemEstimated
                                ? `${item.category}`
                                : `${item.category}${item.note ? ` · ${item.note}` : ''}`}
                            </Text>
                          </View>
                          <View style={styles.itemScore}>
                            <Text
                              style={[
                                text.figureSm,
                                { color: done ? colors.ink : colors.warning, fontSize: 19, lineHeight: 23 },
                              ]}
                            >
                              {trimNumber(item.earned, 1)}
                              <Text style={[text.meta, { color: colors.tertiary }]}>
                                /{trimNumber(item.required, 1)} {item.unit}
                              </Text>
                            </Text>
                            <Badge
                              label={itemEstimated ? estimatedStatus : done ? '已达标' : '未达标'}
                              tone={done ? 'success' : 'warning'}
                            />
                          </View>
                        </View>
                        <TickRulerProgress
                          progress={ratio}
                          ticks={34}
                          tickHeight={10}
                          caretTone="ember"
                          style={{ marginTop: space.sm, marginBottom: space.md }}
                        />
                      </Pressable>
                    </View>
                  );
                })}
              </Card>
            </View>
          </>
        )}

        <InfoNote
          icon={Award}
          style={{ marginTop: space.lg }}
          text={
            prefs.demoMode
              ? '演示模式：当前为内置示例数据。'
              : estimated
                ? '根据成绩估算，不代表学校认定的毕业进度。'
                : '数据来自教务系统，具体以学校官方为准。'
          }
        />
      </ScrollView>

      <SpringBottomSheet
        visible={detailItem !== null}
        onClose={() => setDetailItem(null)}
        title={detailEstimated ? '成绩估算说明' : '模块得分说明'}
        detents={[0.5, 0.84]}
        initialDetent={0}
        footer={<PillButton label="关闭" variant="soft" onPress={() => setDetailItem(null)} />}
      >
        {detailItem ? (
          <>
            <View style={[styles.detailBanner, { backgroundColor: colors.chip }]}>
              <Text style={[text.cardTitle, { color: colors.ink }]} numberOfLines={2}>
                {detailItem.name}
              </Text>
              <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
                {detailEstimated ? `成绩估算 · ${detailItem.category}` : detailItem.category}
              </Text>
            </View>
            <View style={{ marginTop: space.md }}>
              <View style={styles.factRow}>
                <Text style={[text.meta, { color: colors.secondary }]}>
                  {detailEstimated ? '课程性质' : '模块名称'}
                </Text>
                <Text
                  style={[text.metaStrong, { color: colors.ink, flex: 1, textAlign: 'right', marginLeft: space.md }]}
                >
                  {detailItem.name}
                </Text>
              </View>
              <View style={styles.factRow}>
                <Text style={[text.meta, { color: colors.secondary }]}>
                  {detailEstimated ? '已通过' : '已获得分'}
                </Text>
                <Text style={[text.figureSm, { color: colors.ink }]}>
                  {trimNumber(detailItem.earned, 1)} {detailItem.unit}
                </Text>
              </View>
              <View style={styles.factRow}>
                <Text style={[text.meta, { color: colors.secondary }]}>
                  {detailEstimated ? '记录总学分' : '达标要求'}
                </Text>
                <Text style={[text.figureSm, { color: colors.ink }]}>
                  {trimNumber(detailItem.required, 1)} {detailItem.unit}
                </Text>
              </View>
              <View style={styles.factRow}>
                <Text style={[text.meta, { color: colors.secondary }]}>状态</Text>
                <Badge
                  label={detailStatus}
                  tone={detailItem.earned >= detailItem.required ? 'success' : 'warning'}
                />
              </View>
            </View>
            {detailNote ? (
              <InfoNote icon={Award} style={{ marginTop: space.md }} text={detailNote} />
            ) : null}
          </>
        ) : null}
      </SpringBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    marginTop: 2,
  },
  listHead: {
    paddingTop: space.lg,
    paddingBottom: space.md,
  },
  itemWrap: {
    paddingTop: space.md,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  itemScore: {
    alignItems: 'flex-end',
    gap: 5,
  },
  detailBanner: {
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
  },
  factRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
  },
});
