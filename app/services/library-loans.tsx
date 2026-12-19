import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpen, RefreshCw } from 'lucide-react-native';
import { BookCoverCard } from '@/components/BookCoverCard';
import { useToast } from '@/components/DynamicPillToast';
import { RatchetRefreshControl } from '@/components/RatchetRefreshControl';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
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
import { getLocalLoans, renewLoan, syncLoans } from '@/services/library';
import type { LibraryLoan, LoansSnapshot } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space, text } from '@/theme/tokens';
import { addDays, describeDueDate, formatMonthDay, formatSyncTime, parseDateKey, toDateKey } from '@/utils/date';

export default function LibraryLoansScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [snapshot, setSnapshot] = useState<LoansSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmLoan, setConfirmLoan] = useState<LibraryLoan | null>(null);
  const [renewing, setRenewing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        try {
          const cached = await getLocalLoans();
          if (!alive) return;
          setSnapshot(cached);
          setLoaded(true);
        } catch (error) {
          if (!alive) return;
          setSnapshot(null);
          setLoaded(true);
          showToast({
            title: '读取借阅缓存失败',
            detail: error instanceof Error ? error.message : '请稍后重试',
            tone: 'danger',
          });
        }
      })();
      return () => {
        alive = false;
      };
    }, [prefs.demoMode, showToast]),
  );

  const doSync = useCallback(
    async (silent: boolean = false) => {
      if (refreshing) return;
      setRefreshing(true);
      try {
        const fresh = await syncLoans();
        setSnapshot(fresh);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        if (!silent) {
          showToast({
            title: '在借列表已同步',
            detail: `${prefs.demoMode ? '演示数据' : '实网数据'} · 在借 ${fresh.loans.length} 本`,
            tone: 'success',
          });
        }
      } catch (error) {
        showToast({
          title: '同步在借列表失败',
          detail: error instanceof Error ? error.message : '请稍后重试',
          tone: 'danger',
          duration: 3400,
        });
      } finally {
        setRefreshing(false);
      }
    },
    [prefs.demoMode, refreshing, showToast],
  );

  const today = new Date();
  const loans = snapshot?.loans ?? [];
  const stats = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    for (const loan of loans) {
      const due = describeDueDate(loan.dueDate, today);
      if (due.overdue) overdue += 1;
      else if (due.days <= 3) dueSoon += 1;
    }
    return { count: loans.length, overdue, dueSoon };
  }, [loans, today]);

  const confirmRenew = async () => {
    if (!confirmLoan || renewing) return;
    setRenewing(true);
    try {
      const result = await renewLoan(confirmLoan.id);
      setSnapshot(result.snapshot);
      setConfirmLoan(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: '续借成功', detail: result.message, tone: 'success' });
    } catch (error) {
      setConfirmLoan(null);
      showToast({
        title: '续借未成功',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setRenewing(false);
    }
  };

  const previewNewDue = confirmLoan ? toDateKey(addDays(today, 30)) : '';

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title="馆藏借阅"
        subtitle={
          snapshot
            ? `${snapshot.source === 'demo' ? '演示数据' : '实网数据'}${snapshot.readerMasked ? ` · 读者 ${snapshot.readerMasked}` : ''} · 同步于 ${formatSyncTime(snapshot.syncedAt)}`
            : '读者证登录 · 在借列表与续借'
        }
        right={<RatchetRefreshControl compact refreshing={refreshing} onRefresh={() => doSync(false)} label="同步在借列表" />}
      />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28, paddingHorizontal: space.lg, paddingTop: space.sm }}
        showsVerticalScrollIndicator={false}
      >
        {!loaded ? (
          <Card>
            <LoadingBlock label="正在读取借阅缓存…" />
          </Card>
        ) : !snapshot ? (
          <Card>
            <EmptyState
              icon={BookOpen}
              title="还没有在借记录"
              description={
                prefs.demoMode
                  ? '点下方按钮同步内置示例借阅数据。'
                  : '请先在「设置 → 图书馆」绑定读者证。'
              }
              action={
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <PillButton
                    label={prefs.demoMode ? '同步示例数据' : '立即同步'}
                    icon={RefreshCw}
                    onPress={() => doSync(false)}
                    loading={refreshing}
                  />
                  {!prefs.demoMode ? (
                    <PillButton label="去配置" variant="soft" onPress={() => router.push('/settings/library')} />
                  ) : null}
                </View>
              }
            />
          </Card>
        ) : (
          <>
            {/* Summary */}
            <Card>
              <View style={styles.statRow}>
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>在借图书</Text>
                  <Text style={[text.figureMd, { color: colors.ink }]}>{stats.count} 本</Text>
                </View>
                <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>即将到期</Text>
                  <Text style={[text.figureMd, { color: stats.dueSoon > 0 ? colors.warning : colors.ink }]}>
                    {stats.dueSoon} 本
                  </Text>
                </View>
                <View style={[styles.statRule, { backgroundColor: colors.hairline }]} />
                <View style={styles.statCol}>
                  <Text style={[text.micro, { color: colors.secondary }]}>已逾期</Text>
                  <Text style={[text.figureMd, { color: stats.overdue > 0 ? colors.danger : colors.ink }]}>
                    {stats.overdue} 本
                  </Text>
                </View>
              </View>
            </Card>

            {/* Loan rows */}
            <View style={{ marginTop: space.lg }}>
              {loans.length === 0 ? (
                <Card>
                  <EmptyState icon={BookOpen} title="当前没有在借图书" description="去馆藏找书看看有没有想读的新书吧。" />
                </Card>
              ) : (
                <Card padded={false} style={{ paddingHorizontal: space.card }}>
                  {loans.map((loan, index) => {
                    const due = describeDueDate(loan.dueDate, today);
                    const dueTone = due.overdue ? 'danger' : due.days <= 3 ? 'warning' : 'neutral';
                    const dueColor = due.overdue ? colors.danger : due.days <= 3 ? colors.warning : colors.secondary;
                    const maxedOut = loan.renewCount >= loan.maxRenew;
                    const canRenew = loan.renewable && !maxedOut && !due.overdue;
                    const reason = due.overdue
                      ? '已逾期，归还后方可继续借阅'
                      : maxedOut
                        ? `已续借 ${loan.renewCount}/${loan.maxRenew} 次，不可再续`
                        : !loan.renewable
                          ? '该图书不支持续借'
                          : null;
                    return (
                      <View key={loan.id}>
                        {index > 0 ? <Divider /> : null}
                        <View style={styles.loanRow}>
                          <BookCoverCard title={loan.title} author={loan.author} width={44} allowRemoteCover={!prefs.demoMode} />
                          <View style={{ flex: 1 }}>
                            <Text style={[text.bodyStrong, { color: colors.ink }]} numberOfLines={2}>
                              {loan.title}
                            </Text>
                            <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                              {loan.author ? `${loan.author} · ` : ''}
                              {loan.callNumber ?? loan.barcode}
                            </Text>
                            <View style={styles.dueLine}>
                              <Text style={[text.metaStrong, { color: dueColor, fontVariant: ['tabular-nums'] }]}>
                                应还 {formatMonthDay(parseDateKey(loan.dueDate))}
                              </Text>
                              <Badge label={due.text} tone={dueTone} />
                            </View>
                            <Text style={[text.micro, { color: colors.tertiary, marginTop: 4 }]}>
                              借于 {loan.loanDate ? formatMonthDay(parseDateKey(loan.loanDate)) : '—'} · 已续借{' '}
                              {loan.renewCount}/{loan.maxRenew} 次
                              {reason ? ` · ${reason}` : ''}
                            </Text>
                          </View>
                          <View style={styles.renewCol}>
                            <PillButton
                              small
                              label={canRenew ? '续借' : '不可续借'}
                              variant={canRenew ? 'ink' : 'soft'}
                              disabled={!canRenew}
                              accessibilityLabel={`续借《${loan.title}》`}
                              onPress={() => {
                                Haptics.selectionAsync().catch(() => {});
                                setConfirmLoan(loan);
                              }}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </Card>
              )}
            </View>
          </>
        )}

        <InfoNote
          icon={BookOpen}
          style={{ marginTop: space.lg }}
          text="续借需二次确认，逾期或满次不可续借；结果以图书馆系统为准（演示模式顺延 30 天）。"
        />
      </ScrollView>

      {/* Renew confirmation sheet */}
      <SpringBottomSheet
        visible={confirmLoan !== null}
        onClose={() => (renewing ? undefined : setConfirmLoan(null))}
        title="确认续借这本书？"
        subtitle="请确认图书未逾期且未满续借次数"
        detents={[0.56, 0.88]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认续借" loading={renewing} onPress={() => void confirmRenew()} />
            <PillButton label="取消" variant="soft" disabled={renewing} onPress={() => setConfirmLoan(null)} />
          </View>
        }
      >
        {confirmLoan ? (
          <>
            <View style={[styles.confirmBook, { backgroundColor: colors.chip }]}>
              <BookCoverCard title={confirmLoan.title} author={confirmLoan.author} width={48} allowRemoteCover={!prefs.demoMode} />
              <View style={{ flex: 1 }}>
                <Text style={[text.cardTitle, { color: colors.ink }]} numberOfLines={2}>
                  {confirmLoan.title}
                </Text>
                <Text style={[text.meta, { color: colors.secondary, marginTop: 3 }]} numberOfLines={1}>
                  {confirmLoan.library} · 条码 {confirmLoan.barcode}
                </Text>
              </View>
            </View>

            <View style={[styles.dateChange, { backgroundColor: colors.card, borderColor: colors.hairline }]}>
              <View style={{ flex: 1 }}>
                <Text style={[text.micro, { color: colors.secondary }]}>当前应还日期</Text>
                <Text style={[text.figureSm, { color: colors.ink, marginTop: 2 }]}>
                  {formatMonthDay(parseDateKey(confirmLoan.dueDate))}
                </Text>
              </View>
              <Text style={[text.meta, { color: colors.tertiary }]}>顺延 →</Text>
              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text style={[text.micro, { color: colors.secondary }]}>续借后应还（预计）</Text>
                <Text style={[text.figureSm, { color: colors.ink, marginTop: 2 }]}>
                  {formatMonthDay(parseDateKey(previewNewDue))}
                </Text>
              </View>
            </View>

            <InfoNote
              icon={BookOpen}
              style={{ marginTop: space.md }}
              text={`最多续借 ${confirmLoan.maxRenew} 次，本次为第 ${confirmLoan.renewCount + 1} 次。${prefs.demoMode ? '演示模式按顺延 30 天模拟。' : '顺延天数以馆规为准。'}`}
            />
          </>
        ) : null}
      </SpringBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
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
    height: 34,
    marginHorizontal: space.md,
  },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
  },
  dueLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  renewCol: {
    paddingTop: 2,
  },
  confirmBook: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderRadius: radius.lg,
    padding: space.md,
    marginTop: space.xs,
  },
  dateChange: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    marginTop: space.md,
  },
});
