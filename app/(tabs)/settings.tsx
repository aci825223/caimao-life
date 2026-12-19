import Constants from 'expo-constants';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  AtSign,
  BookOpen,
  Bug,
  GraduationCap,
  Info,
  MapPin,
  Palette,
  ShieldCheck,
  Trash2,
  Wifi,
  Zap,
} from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import { GuardedSwitch } from '@/components/GuardedSwitch';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import {
  Badge,
  Card,
  Divider,
  InfoNote,
  ListRow,
  Masthead,
  PillButton,
  SectionTitle,
  SegmentedControl,
  TabPage,
} from '@/components/ui';
import {
  isRequestLogEnabled,
  subscribeRequestLog,
} from '@/storage/requestLog';
import {
  bumpAllDomainEpochs,
  clearDataCaches,
  getCacheStats,
  type CacheStats,
} from '@/storage/cache';
import {
  getCredentialSummary,
  type CredentialSummary,
} from '@/storage/credentials';
import { usePreferences } from '@/state/PreferencesProvider';
import { clearAcademicCookies, cleanupWakeUpCsvExports } from '@/services/academic';
import { clearCampusNetSession } from '@/services/campusNet';
import { clearLibrarySession } from '@/services/library';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text, type ThemePreference } from '@/theme/tokens';
import { getAlertThresholds } from '@/utils/electricityAlert';
import { trimNumber } from '@/utils/date';

type DomainSummaries = {
  academic: CredentialSummary | null;
  library: CredentialSummary | null;
  campusnet: CredentialSummary | null;
};

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

export default function SettingsScreen() {
  const { colors } = useTheme();
  const { prefs, update } = usePreferences();
  const { showToast } = useToast();
  const logEnabled = useSyncExternalStore(subscribeRequestLog, isRequestLogEnabled, isRequestLogEnabled);

  const [creds, setCreds] = useState<DomainSummaries>({ academic: null, library: null, campusnet: null });
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [pendingMode, setPendingMode] = useState<'demo' | 'live' | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refreshMeta = useCallback(async () => {
    const [academic, library, campusnet, cacheStats] = await Promise.all([
      getCredentialSummary('academic').catch(() => null),
      getCredentialSummary('library').catch(() => null),
      getCredentialSummary('campusnet').catch(() => null),
      getCacheStats(),
    ]);
    setCreds({ academic, library, campusnet });
    setStats(cacheStats);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshMeta();
    }, [refreshMeta]),
  );

  useEffect(() => {
    void refreshMeta();
  }, [prefs, refreshMeta]);

  const academicSubtitle = useMemo(() => {
    const host = hostOf(prefs.academicBaseUrl);
    return creds.academic?.saved
      ? `${host} · 已保存 ${creds.academic.accountMasked ?? '学号'}`
      : prefs.demoMode
        ? `${host} · 演示模式免绑定`
        : `${host} · 未绑定学号`;
  }, [creds.academic, prefs.academicBaseUrl, prefs.demoMode]);

  const librarySubtitle = useMemo(() => {
    const host = hostOf(prefs.libraryBaseUrl);
    return creds.library?.saved
      ? `${host} · 已保存 ${creds.library.accountMasked ?? '读者证'}`
      : `${host} · 未绑定读者证`;
  }, [creds.library, prefs.libraryBaseUrl]);

  const electricitySubtitle = useMemo(() => {
    const alert = prefs.electricityAlert;
    if (!alert.enabled) return `${prefs.electricityRoomLabel} · 预警已关闭`;
    const t = getAlertThresholds(alert);
    return `${prefs.electricityRoomLabel} · ≤ ${trimNumber(t.warning, 1)} ${t.unit} 预警`;
  }, [prefs.electricityAlert, prefs.electricityRoomLabel]);

  const campusSubtitle = useMemo(() => {
    const gate = prefs.campusNetWifiOnly ? '仅 WiFi 探测' : '不限网络探测';
    return creds.campusnet?.saved
      ? `${gate} · ${creds.campusnet.accountMasked ?? '已保存账号'}`
      : `${gate} · 未保存账号`;
  }, [creds.campusnet, prefs.campusNetWifiOnly]);

  const cacheSubtitle = stats
    ? stats.count === 0
      ? '暂无本地缓存'
      : `${stats.count} 项缓存 · ${(stats.bytes / 1024).toFixed(1)} KB`
    : '正在统计本地缓存…';

  const applyModeSwitch = async () => {
    if (!pendingMode || modeBusy) return;
    setModeBusy(true);
    const nextDemo = pendingMode === 'demo';
    try {
      // Invalidate in-flight requests and wipe in-memory sessions BEFORE switching mode.
      bumpAllDomainEpochs();
      clearAcademicCookies();
      clearLibrarySession();
      clearCampusNetSession();
      cleanupWakeUpCsvExports();
      await update({ demoMode: nextDemo });
      await clearDataCaches();
      await refreshMeta();
      setPendingMode(null);
      showToast({
        title: nextDemo ? '已切换到演示模式' : '已切换到实网模式',
        detail: nextDemo
          ? '已清空实网缓存，将使用内置的广东财贸示例数据'
          : '已清空演示缓存；请在各服务配置页填写账号并测试联通',
        tone: 'success',
        duration: 3200,
      });
    } catch {
      setPendingMode(null);
      showToast({ title: '切换失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setModeBusy(false);
    }
  };

  const confirmClearCache = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const cleared = await clearDataCaches();
      await refreshMeta();
      setClearOpen(false);
      showToast({
        title: `已清理 ${cleared.length} 项缓存`,
        detail: '外观偏好、预警阈值与加密保存的凭据均已保留',
        tone: 'success',
      });
    } catch {
      showToast({ title: '清理失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setClearing(false);
    }
  };

  return (
    <TabPage>
      <Masthead
        eyebrow="PREFERENCES · 本机设置"
        title="设置"
        style={{ marginBottom: space.lg }}
      />

      <View style={styles.stack}>
        {/* Data mode */}
        <View>
          <SectionTitle title="数据模式" />
          <Card>
            <View style={styles.modeHead}>
              <View style={[styles.modeIcon, { backgroundColor: prefs.demoMode ? colors.chip : colors.successSoft }]}>
                <ShieldCheck size={20} color={prefs.demoMode ? colors.text : colors.success} strokeWidth={ICON_STROKE} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[text.bodyStrong, { color: colors.ink }]}>
                  {prefs.demoMode ? '演示模式' : '实网模式'}
                </Text>
                <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]}>
                  {prefs.demoMode
                    ? '显示内置示例，登录教务后切换到实网。'
                    : '使用本人账号同步学校数据。'}
                </Text>
              </View>
            </View>
            <SegmentedControl
              style={{ marginTop: space.lg }}
              options={[
                { value: 'demo', label: '演示模式' },
                { value: 'live', label: '实网模式' },
              ]}
              value={prefs.demoMode ? 'demo' : 'live'}
              onChange={(next) => {
                const nextDemo = next === 'demo';
                if (nextDemo === prefs.demoMode) return;
                setPendingMode(next);
              }}
            />
          </Card>
        </View>

        {/* Accounts & services */}
        <View>
          <SectionTitle title="账号与服务" caption="独立配置与缓存 · 凭据本机加密保存" />
          <Card padded={false} style={styles.cardPad}>
            <ListRow
              icon={GraduationCap}
              iconTone="neutral"
              title="教务系统"
              subtitle={academicSubtitle}
              trailing={creds.academic?.saved ? <Badge label="已绑定" tone="success" /> : null}
              onPress={() => router.push('/settings/academic')}
            />
            <Divider />
            <ListRow
              icon={Zap}
              iconTone="warning"
              title="宿舍电费"
              subtitle={electricitySubtitle}
              onPress={() => router.push('/settings/electricity')}
            />
            <Divider />
            <ListRow
              icon={BookOpen}
              iconTone="success"
              title="图书馆"
              subtitle={librarySubtitle}
              trailing={creds.library?.saved ? <Badge label="已绑定" tone="success" /> : null}
              onPress={() => router.push('/settings/library')}
            />
            <Divider />
            <ListRow
              icon={Wifi}
              iconTone="warning"
              title="柠檬 WiFi 校园网"
              subtitle={campusSubtitle}
              onPress={() => router.push('/settings/campusnet')}
            />
          </Card>
        </View>

        {/* Personalisation */}
        <View>
          <SectionTitle title="个性化" />
          <Card>
            <View style={styles.prefHead}>
              <Palette size={17} color={colors.secondary} strokeWidth={ICON_STROKE} />
              <Text style={[text.bodyStrong, { color: colors.ink, flex: 1 }]}>外观</Text>
            </View>
            <SegmentedControl
              compact
              style={{ marginTop: space.sm }}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
              value={prefs.theme}
              onChange={(next: ThemePreference) => {
                void update({ theme: next });
              }}
            />
            <Divider style={{ marginVertical: space.sm }} />
            <GuardedSwitch
              icon={MapPin}
              title="精简课室名称"
              hint="教学楼A201 → 教A201"
              value={prefs.roomDisplay.compact}
              onValueChange={(next) => void update({ roomDisplay: { compact: next } })}
            />
            <Divider />
            <GuardedSwitch
              icon={AtSign}
              title="课室前显示 @ 前缀"
              hint="显示为 @教A201"
              value={prefs.roomDisplay.atPrefix}
              disabled={!prefs.roomDisplay.show}
              onValueChange={(next) => void update({ roomDisplay: { atPrefix: next } })}
            />
            <Divider />
            <GuardedSwitch
              icon={Info}
              title="在课表中隐藏课室"
              hint="详情抽屉仍显示完整教室"
              value={!prefs.roomDisplay.show}
              onValueChange={(hide) => void update({ roomDisplay: { show: !hide } })}
            />
          </Card>
        </View>

        {/* About & support */}
        <View>
          <SectionTitle title="关于与支持" />
          <Card padded={false} style={styles.cardPad}>
            <ListRow
              icon={Bug}
              iconTone="neutral"
              title="请求日志"
              subtitle="仅内存脱敏记录，默认关闭"
              trailing={<Badge label={logEnabled ? '已开启' : '已关闭'} tone={logEnabled ? 'warning' : 'neutral'} />}
              onPress={() => router.push('/settings/logs')}
            />
            <Divider />
            <ListRow
              icon={Trash2}
              iconTone="neutral"
              title="清理本地缓存"
              subtitle={cacheSubtitle}
              onPress={() => {
                void refreshMeta();
                setClearOpen(true);
              }}
            />
            <Divider />
            <ListRow
              icon={ShieldCheck}
              iconTone="neutral"
              title="关于财贸生活"
              subtitle="广东财贸校园生活助手"
              value={`v${Constants.expoConfig?.version ?? '—'}`}
              onPress={() => router.push('/settings/about')}
            />
          </Card>
        </View>

        <Text style={[text.micro, { color: colors.tertiary, textAlign: 'center', paddingHorizontal: space.lg }]}>
          非官方校园工具
        </Text>
      </View>

      {/* Mode switch confirmation */}
      <SpringBottomSheet
        visible={pendingMode !== null}
        onClose={() => (modeBusy ? undefined : setPendingMode(null))}
        title={pendingMode === 'demo' ? '切换到演示模式？' : '切换到实网模式？'}
        subtitle="将清空本地展示缓存，保留账号与偏好"
        detents={[0.52, 0.86]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton
              label={pendingMode === 'demo' ? '确认切换到演示模式' : '确认切换到实网模式'}
              loading={modeBusy}
              onPress={() => void applyModeSwitch()}
            />
            <PillButton label="取消" variant="soft" disabled={modeBusy} onPress={() => setPendingMode(null)} />
          </View>
        }
      >
        <InfoNote
          icon={Info}
          tone={pendingMode === 'live' ? 'warning' : 'neutral'}
          text={
            pendingMode === 'demo'
              ? '切换后清空实网缓存并载入内置示例数据，不发起真实请求。'
              : '切换后清空演示缓存；可使用学校服务。'
          }
        />
      </SpringBottomSheet>

      {/* Clear cache confirmation */}
      <SpringBottomSheet
        visible={clearOpen}
        onClose={() => (clearing ? undefined : setClearOpen(false))}
        title="清理本地缓存？"
        subtitle="仅清展示缓存，保留账号与设置"
        detents={[0.5, 0.84]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认清理" variant="danger" loading={clearing} onPress={() => void confirmClearCache()} />
            <PillButton label="取消" variant="soft" disabled={clearing} onPress={() => setClearOpen(false)} />
          </View>
        }
      >
        <Text style={[text.body, { color: colors.text }]}>
          将清空课表、成绩、素质学分、借阅、书架与电费缓存。
        </Text>
        <InfoNote
          icon={ShieldCheck}
          tone="success"
          style={{ marginTop: space.md }}
          text="加密保存的账号凭据、外观与预警设置均会保留。"
        />
      </SpringBottomSheet>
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
  modeHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  modeIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prefHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
