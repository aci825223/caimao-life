import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  Award,
  BookMarked,
  BookOpen,
  DoorOpen,
  GraduationCap,
  Info,
  Library,
  Package,
  ShoppingBag,
} from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import {
  Badge,
  Card,
  Divider,
  InfoNote,
  ListRow,
  Masthead,
  SectionTitle,
  TabPage,
} from '@/components/ui';
import { getLocalGrades, getLocalQuality } from '@/services/academic';
import { getLocalLoans, getLocalShelves } from '@/services/library';
import { openPickup, pickupPrivacyNote, type PickupProvider } from '@/services/pickup';
import type {
  GradesSnapshot,
  LoansSnapshot,
  QualitySnapshot,
  ShelvesSnapshot,
} from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { space, text } from '@/theme/tokens';
import { describeDueDate, formatMonthDay, parseDateKey, toDateKey, trimNumber } from '@/utils/date';
import { summarizeGrades } from '@/utils/gradesSummary';

export default function ServicesScreen() {
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [grades, setGrades] = useState<GradesSnapshot | null>(null);
  const [quality, setQuality] = useState<QualitySnapshot | null>(null);
  const [loans, setLoans] = useState<LoansSnapshot | null>(null);
  const [shelves, setShelves] = useState<ShelvesSnapshot | null>(null);
  const [opening, setOpening] = useState<PickupProvider | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        try {
          const [g, q, l, s] = await Promise.all([
            getLocalGrades(),
            getLocalQuality(),
            getLocalLoans(),
            getLocalShelves(),
          ]);
          if (!alive) return;
          setGrades(g);
          setQuality(q);
          setLoans(l);
          setShelves(s);
        } catch (error) {
          if (!alive) return;
          setGrades(null);
          setQuality(null);
          setLoans(null);
          setShelves(null);
          showToast({
            title: '读取本地缓存失败',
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

  const gradeSummary = grades ? summarizeGrades(grades.rows).overall : null;
  const qualityEstimated = quality
    ? quality.items.length > 0 && quality.items.some((item) => item.id.startsWith('ly-gq-'))
    : false;
  const qualityTotals = quality
    ? quality.items.reduce(
        (acc, item) => {
          acc.earned += item.earned;
          acc.required += item.required;
          if (item.earned >= item.required) acc.done += 1;
          return acc;
        },
        { earned: 0, required: 0, done: 0 },
      )
    : null;

  const today = new Date();
  const loanStats = (() => {
    if (!loans) return null;
    let overdue = 0;
    let dueSoon = 0;
    let nearest: { key: string; days: number } | null = null;
    for (const loan of loans.loans) {
      const due = describeDueDate(loan.dueDate, today);
      if (due.overdue) overdue += 1;
      else if (due.days <= 3) dueSoon += 1;
      if (loan.dueDate >= toDateKey(today)) {
        if (!nearest || loan.dueDate < nearest.key) nearest = { key: loan.dueDate, days: due.days };
      }
    }
    return { count: loans.loans.length, overdue, dueSoon, nearest };
  })();

  const shelfStats = shelves
    ? {
        total: shelves.books.length,
        want: shelves.books.filter((b) => b.status === 'want').length,
        reading: shelves.books.filter((b) => b.status === 'reading').length,
        done: shelves.books.filter((b) => b.status === 'done').length,
      }
    : null;

  const handlePickup = async (provider: PickupProvider) => {
    if (opening) return;
    setOpening(provider);
    Haptics.selectionAsync().catch(() => {});
    try {
      const result = await openPickup(provider);
      showToast({
        title: provider === 'taobao' ? '淘宝取件' : '拼多多取件',
        detail: result.message,
        tone: result.opened ? 'success' : 'warning',
      });
    } finally {
      setOpening(null);
    }
  };

  const gradesSubtitle = gradeSummary
    ? `GPA ${gradeSummary.gpa.toFixed(2)} · 已修 ${trimNumber(gradeSummary.earnedCredits, 1)} 学分 · ${gradeSummary.courseCount} 门课程`
    : '同步后查看 GPA 与学分';

  const qualitySubtitle = qualityTotals
    ? qualityEstimated
      ? `通过 ${trimNumber(qualityTotals.earned, 1)} / 共 ${trimNumber(qualityTotals.required, 1)} 学分 · 仅供参考`
      : `已获 ${trimNumber(qualityTotals.earned, 1)} / ${trimNumber(qualityTotals.required, 1)} 分 · ${qualityTotals.done}/${quality?.items.length ?? 0} 项达标`
    : '查看素质与学业学分记录';

  let loansSubtitle = '登录读者证后同步在借列表，支持二次确认续借';
  if (loans && loanStats) {
    if (loanStats.count === 0) loansSubtitle = '当前没有在借图书，去馆藏找书看看吧';
    else if (loanStats.nearest) {
      const dueText = describeDueDate(loanStats.nearest.key, today).text;
      loansSubtitle = `${loanStats.count} 本在借 · 最近应还 ${formatMonthDay(parseDateKey(loanStats.nearest.key))}（${dueText}）`;
    } else {
      loansSubtitle = `${loanStats.count} 本在借 · 其中 ${loanStats.overdue} 本已逾期`;
    }
  }

  const shelvesSubtitle = shelfStats
    ? shelfStats.total === 0
      ? '书架还是空的，去添加第一本书吧'
      : `${shelfStats.total} 本 · 想读 ${shelfStats.want} · 在读 ${shelfStats.reading} · 已读 ${shelfStats.done}`
    : '记录想读、在读与已读图书';

  return (
    <TabPage>
      <Masthead
        eyebrow="GDCMXY · 财贸生活"
        title="服务"
        right={<Badge label={prefs.demoMode ? '演示模式' : '实网模式'} tone={prefs.demoMode ? 'warning' : 'success'} dot />}
        style={{ marginBottom: space.lg }}
      />

      <View style={styles.stack}>
        <View>
          <SectionTitle title="教务" caption="联奕教务 · jwxt.gdcmxy.edu.cn:1004" />
          <Card padded={false} style={styles.cardPad}>
            <ListRow
              icon={GraduationCap}
              iconTone="neutral"
              title="课程成绩"
              subtitle={gradesSubtitle}
              onPress={() => router.push('/services/grades')}
            />
            <Divider />
            <ListRow
              icon={DoorOpen}
              iconTone="neutral"
              title="教室借用与空教室"
              subtitle="查看可用场地 · 跳转教务教室借用页"
              onPress={() => router.push('/services/classrooms')}
            />
            <Divider />
            <ListRow
              icon={Award}
              iconTone="neutral"
              title={qualityEstimated ? '学业学分估算' : '素质与学业学分'}
              subtitle={qualitySubtitle}
              onPress={() => router.push('/services/quality')}
            />
          </Card>
        </View>

        <View>
          <SectionTitle title="图书馆" />
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Library size={18} color={colors.secondary} strokeWidth={1.75} />
              <Text style={[text.cardTitle, { color: colors.ink, flex: 1 }]}>图书馆服务暂缓开放</Text>
              <Badge label="暂缓接入" tone="neutral" />
            </View>
            <Text style={[text.meta, { color: colors.secondary, marginTop: space.xs }]}>
              学校图书馆官网暂不可用，馆藏检索与借阅续借暂缓开放。
            </Text>
            <Divider style={{ marginVertical: space.md }} />
            <ListRow
              icon={BookMarked}
              iconTone="neutral"
              title="个人书架（本机离线）"
              subtitle={shelvesSubtitle}
              onPress={() => router.push('/services/library-shelves')}
            />
          </Card>
        </View>

        <View>
          <SectionTitle title="校园生活" />
          <Card>
            <ListRow
              icon={Package}
              iconTone="neutral"
              title="淘宝取件"
              subtitle={opening === 'taobao' ? '正在打开 App…' : '跳转菜鸟 / 淘宝出示取件码'}
              onPress={() => void handlePickup('taobao')}
              disabled={opening !== null}
            />
            <Divider />
            <ListRow
              icon={ShoppingBag}
              iconTone="neutral"
              title="拼多多取件"
              subtitle={opening === 'pinduoduo' ? '正在打开 App…' : '跳转拼多多出示取件码'}
              onPress={() => void handlePickup('pinduoduo')}
              disabled={opening !== null}
            />
            <InfoNote
              icon={Info}
              style={{ marginTop: space.md }}
              text={`${pickupPrivacyNote()}未安装时将回退网页版。`}
            />
          </Card>
        </View>

        <Text style={[text.micro, { color: colors.tertiary, textAlign: 'center', paddingHorizontal: space.lg }]}>
          非官方校园辅助工具 · 直连学校公开系统
        </Text>
      </View>
    </TabPage>
  );
}

const styles = StyleSheet.create({
  stack: {
    paddingHorizontal: space.lg,
    gap: space.section,
  },
  cardPad: {
    paddingHorizontal: space.card,
  },
});
