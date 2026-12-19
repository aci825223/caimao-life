import Constants from 'expo-constants';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Activity,
  AlertTriangle,
  Bug,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GraduationCap,
  Info,
  KeyRound,
  Library,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react-native';
import { DawnHaze } from '@/components/DawnHaze';
import { useToast } from '@/components/DynamicPillToast';
import { GuardedSwitch } from '@/components/GuardedSwitch';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import {
  Badge,
  Card,
  Divider,
  EmptyState,
  InfoNote,
  ListRow,
  PageHeader,
  PillButton,
  SegmentedControl,
  TextField,
  useToneColors,
  type Tone,
} from '@/components/ui';
import {
  ACADEMIC_DEFAULT_BASE_URL,
  probe as probeAcademic,
} from '@/services/academic';
import {
  clearAcademicAccount,
  clearCampusNetAccount,
  clearElectricityData,
  clearElectricityEndpoint,
  clearLibraryAccount,
  evaluateAfterElectricitySettingsChange,
  saveAcademicAccount,
  saveCampusNetAccount,
  saveElectricitySettings,
  saveLibraryAccount,
} from '@/services/account';
import {
  getCurrentCampusPortalOrigin,
  isPortalTrusted,
  probeForTest as probeCampusForTest,
  untrustPortalOrigin,
} from '@/services/campusNet';
import {
  probeElectricityEndpoint,
  resetElectricityAlertDedupe,
} from '@/services/electricity';
import {
  LIBRARY_DEFAULT_BASE_URL,
  probe as probeLibrary,
} from '@/services/library';
import {
  clearRequestLogs,
  getRequestLogSnapshot,
  isRequestLogEnabled,
  setRequestLogEnabled,
  subscribeRequestLog,
  type RequestLogEntry,
} from '@/storage/requestLog';
import {
  getCredentialSummary,
  getSavedElectricityEndpoint,
  type CredentialSummary,
} from '@/storage/credentials';
import { DEFAULT_LIBRARY_BASE_URL } from '@/storage/preferences';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import {
  alertBandLabel,
  getAlertThresholds,
  type ElectricityAlertMetric,
} from '@/utils/electricityAlert';
import { CCB_ELECTRICITY_ENDPOINT, parseCcbElectricityCurl } from '@/utils/ccbElectricity';
import { formatHMS, trimNumber } from '@/utils/date';

type DomainKey = 'academic' | 'electricity' | 'library' | 'campusnet' | 'logs' | 'about';

interface ProbeInfo {
  tone: Tone;
  message: string;
}

function isValidHttpUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  const candidate = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  try {
    const url = new URL(candidate);
    return Boolean(url.hostname) && (url.hostname.includes('.') || url.hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname));
  } catch {
    return false;
  }
}

function ProbeBanner({ info }: { info: ProbeInfo }) {
  const { colors } = useTheme();
  const tone = useToneColors(info.tone);
  const Icon = info.tone === 'success' ? CheckCircle2 : AlertTriangle;
  return (
    <View style={[styles.banner, { backgroundColor: info.tone === 'neutral' ? colors.chip : tone.bg }]}>
      <Icon size={16} color={tone.fg} strokeWidth={ICON_STROKE} style={{ marginTop: 1 }} />
      <Text style={[text.meta, { color: colors.text, flex: 1 }]}>{info.message}</Text>
    </View>
  );
}

function ProbeCircle({ probing, onPress }: { probing: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (probing) return;
        Keyboard.dismiss();
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      disabled={probing}
      accessibilityRole="button"
      accessibilityLabel="测试联通"
      accessibilityState={{ busy: probing }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.probeBtn,
        { backgroundColor: colors.card, borderColor: colors.hairline, opacity: probing ? 0.7 : pressed ? 0.7 : 1 },
      ]}
    >
      {probing ? (
        <ActivityIndicator size="small" color={colors.ink} />
      ) : (
        <Activity size={19} color={colors.ink} strokeWidth={ICON_STROKE} />
      )}
    </Pressable>
  );
}

function FormLayout({
  title,
  subtitle,
  probing,
  onProbe,
  probeInfo,
  saving,
  onSave,
  saveLabel = '保存设置',
  children,
}: {
  title: string;
  subtitle: string;
  probing: boolean;
  onProbe: () => void;
  probeInfo: ProbeInfo | null;
  saving: boolean;
  onSave: () => void;
  saveLabel?: string;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      enabled={Platform.OS === 'ios'}
      keyboardVerticalOffset={0}
      style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}
    >
      <PageHeader title={title} subtitle={subtitle} right={<ProbeCircle probing={probing} onPress={onProbe} />} />
      {probeInfo ? (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
          <ProbeBanner info={probeInfo} />
        </View>
      ) : (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.xs }}>
          <Text style={[text.micro, { color: colors.tertiary }]}>右上角可测试联通性</Text>
        </View>
      )}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xl, gap: space.md }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
      <View
        style={[
          styles.footer,
          { borderTopColor: colors.hairline, backgroundColor: colors.canvas, paddingBottom: Math.max(insets.bottom, 10) + 6 },
        ]}
      >
        <PillButton label={saveLabel} onPress={onSave} loading={saving} />
      </View>
    </KeyboardAvoidingView>
  );
}

function PasswordToggle({ visible, onToggle }: { visible: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={2}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
      accessibilityRole="button"
      accessibilityLabel={visible ? '隐藏密码' : '显示密码'}
    >
      {visible ? (
        <EyeOff size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
      ) : (
        <Eye size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
      )}
    </Pressable>
  );
}

// ── Academic ─────────────────────────────────────────────────────────────────

function AcademicSettings() {
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [baseUrl, setBaseUrl] = useState(prefs.academicBaseUrl || ACADEMIC_DEFAULT_BASE_URL);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [summary, setSummary] = useState<CredentialSummary | null>(null);
  const [probeInfo, setProbeInfo] = useState<ProbeInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getCredentialSummary('academic'));
    } catch {
      setSummary(null);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadSummary();
      setBaseUrl(prefs.academicBaseUrl || ACADEMIC_DEFAULT_BASE_URL);
    }, [loadSummary, prefs.academicBaseUrl]),
  );

  const onProbe = async () => {
    if (!isValidHttpUrl(baseUrl)) {
      setProbeInfo({ tone: 'danger', message: '教务入口地址格式不正确，请填写 http(s):// 开头的完整地址' });
      return;
    }
    setProbing(true);
    setProbeInfo(null);
    try {
      const result = await probeAcademic(baseUrl);
      setProbeInfo({
        tone: result.reachable ? (result.sessionExpired ? 'warning' : 'success') : 'danger',
        message: result.latencyMs ? `${result.message}（${result.latencyMs} ms）` : result.message,
      });
    } catch {
      setProbeInfo({ tone: 'danger', message: '测试联通失败，请稍后重试' });
    } finally {
      setProbing(false);
    }
  };

  const onSave = async () => {
    if (saving) return;
    if (!isValidHttpUrl(baseUrl)) {
      showToast({ title: '入口地址格式不正确', detail: '请填写 http(s):// 开头的教务入口地址', tone: 'danger' });
      return;
    }
    setSaving(true);
    try {
      const result = await saveAcademicAccount({ username, password, baseUrl });
      await loadSummary();
      setUsername('');
      setPassword('');
      setShowPass(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3200 });
    } catch (error) {
      showToast({
        title: '保存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const onClear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const result = await clearAcademicAccount();
      await loadSummary();
      setClearOpen(false);
      setUsername('');
      setPassword('');
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3200 });
    } catch {
      setClearOpen(false);
      showToast({ title: '解除绑定失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <FormLayout
        title="教务系统"
        subtitle="联奕教务（jwxt.gdcmxy.edu.cn:1004）· 统一身份认证"
        probing={probing}
        onProbe={onProbe}
        probeInfo={probeInfo}
        saving={saving}
        onSave={onSave}
      >
        {summary?.saved ? (
          <InfoNote
            icon={ShieldCheck}
            tone="success"
            text={
              summary.authMode === 'sso'
                ? `已绑定 ${summary.displayName ? `${summary.displayName} · ` : ''}${summary.accountMasked ?? '学号'}（统一身份认证），换号仅清教务缓存。`
                : `已绑定 ${summary.accountMasked ?? '学号'}，换号仅清教务缓存。`
            }
          />
        ) : (
          <InfoNote
            icon={Info}
            text={`尚未绑定教务账号。${prefs.demoMode ? '当前为演示模式，登录可同步真实数据。' : '请通过下方统一身份认证登录。'}`}
          />
        )}

        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <KeyRound size={18} color={colors.ember} strokeWidth={ICON_STROKE} />
            <Text style={[text.cardTitle, { color: colors.ink, flex: 1 }]}>统一身份认证登录（推荐）</Text>
            <Badge label="支持验证码" tone="ember" />
          </View>
          <Text style={[text.meta, { color: colors.secondary, marginTop: space.xs }]}>
            在学校页面完成验证，登录后自动同步。
          </Text>
          <View style={{ gap: space.sm, marginTop: space.md }}>
            <PillButton
              label={summary?.saved && summary.authMode === 'sso' ? '一键同步课表与成绩' : '打开统一身份认证登录'}
              icon={RefreshCw}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                router.push({
                  pathname: '/academic-sso',
                  params: {
                    mode: summary?.saved && summary.authMode === 'sso' ? 'sync' : 'login',
                    baseUrl,
                  },
                });
              }}
            />
            {summary?.saved && summary.authMode === 'sso' ? (
              <PillButton
                label="切换账号 / 重新认证"
                variant="soft"
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  router.push({
                    pathname: '/academic-sso',
                    params: { mode: 'login', baseUrl },
                  });
                }}
              />
            ) : null}
          </View>
        </Card>

        <Card>
          <TextField
            label="教务系统入口地址"
            value={baseUrl}
            onChangeText={setBaseUrl}
            placeholder={ACADEMIC_DEFAULT_BASE_URL}
            keyboardType="url"
            autoCapitalize="none"
            hint="默认 https://jwxt.gdcmxy.edu.cn:1004/"
          />
          <View style={{ alignItems: 'flex-end', marginTop: 6 }}>
            <Pressable
              onPress={() => setBaseUrl(ACADEMIC_DEFAULT_BASE_URL)}
              hitSlop={4}
              style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}
              accessibilityRole="button"
              accessibilityLabel="恢复默认教务入口地址"
            >
              <Text style={[text.micro, { color: colors.ink, fontWeight: '700', textDecorationLine: 'underline' }]}>
                恢复默认地址
              </Text>
            </Pressable>
          </View>

          <Divider style={{ marginVertical: space.lg }} />

          <Text style={[text.microCaps, { color: colors.secondary, marginBottom: space.sm }]}>
            旧版直连账号（仅自定义旧版教务时使用）
          </Text>
          <TextField
            label="学号 / 账号"
            value={username}
            onChangeText={setUsername}
            placeholder={summary?.saved ? `已保存 ${summary.accountMasked ?? ''}，留空不修改` : '请输入教务系统学号'}
            autoCapitalize="none"
          />
          <View style={{ height: space.md }} />
          <TextField
            label="密码"
            value={password}
            onChangeText={setPassword}
            placeholder={summary?.hasPassword ? '已保存 · 留空不修改' : '使用统一身份认证时可留空'}
            secureTextEntry={!showPass}
            autoCapitalize="none"
            right={<PasswordToggle visible={showPass} onToggle={() => setShowPass((v) => !v)} />}
            hint="本机钥匙串加密保存，不回显；改地址或学号需重输"
          />
        </Card>

        <InfoNote
          icon={CalendarDays}
          text="课表、成绩与素质学分缓存在本机；空教室查询不落盘。"
        />

        {summary?.saved ? (
          <PillButton
            label="解除绑定并清空教务缓存"
            icon={Trash2}
            variant="danger"
            onPress={() => setClearOpen(true)}
          />
        ) : null}
      </FormLayout>

      <SpringBottomSheet
        visible={clearOpen}
        onClose={() => (clearing ? undefined : setClearOpen(false))}
        title="解除教务账号绑定？"
        subtitle="清除本机保存的凭据与教务缓存"
        detents={[0.5, 0.84]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认解除绑定" variant="danger" loading={clearing} onPress={() => void onClear()} />
            <PillButton label="取消" variant="soft" disabled={clearing} onPress={() => setClearOpen(false)} />
          </View>
        }
      >
        <Text style={[text.body, { color: colors.text }]}>
          将删除本机加密保存的教务凭据，并清空课表、成绩与素质学分缓存，不影响其他服务。
        </Text>
      </SpringBottomSheet>
    </>
  );
}

// ── Library ──────────────────────────────────────────────────────────────────

function LibrarySettings() {
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [baseUrl, setBaseUrl] = useState(prefs.libraryBaseUrl || DEFAULT_LIBRARY_BASE_URL);
  const [readerNo, setReaderNo] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [summary, setSummary] = useState<CredentialSummary | null>(null);
  const [probeInfo, setProbeInfo] = useState<ProbeInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getCredentialSummary('library'));
    } catch {
      setSummary(null);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const onProbe = async () => {
    if (!isValidHttpUrl(baseUrl)) {
      setProbeInfo({ tone: 'danger', message: '图书馆 OPAC 地址格式不正确，请填写 http(s):// 开头的完整地址' });
      return;
    }
    setProbing(true);
    setProbeInfo(null);
    try {
      const result = await probeLibrary(baseUrl);
      setProbeInfo({
        tone: result.ok ? 'success' : 'danger',
        message: result.latencyMs ? `${result.message}（${result.latencyMs} ms）` : result.message,
      });
    } catch {
      setProbeInfo({ tone: 'danger', message: '测试联通失败，请稍后重试' });
    } finally {
      setProbing(false);
    }
  };

  const onSave = async () => {
    if (saving) return;
    if (!isValidHttpUrl(baseUrl)) {
      showToast({ title: 'OPAC 地址格式不正确', detail: '请填写 http(s):// 开头的图书馆地址', tone: 'danger' });
      return;
    }
    setSaving(true);
    try {
      const result = await saveLibraryAccount({ readerNo, password, baseUrl });
      await loadSummary();
      setReaderNo('');
      setPassword('');
      setShowPass(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3200 });
    } catch (error) {
      showToast({
        title: '保存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const onClear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const result = await clearLibraryAccount();
      await loadSummary();
      setClearOpen(false);
      setReaderNo('');
      setPassword('');
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3200 });
    } catch {
      setClearOpen(false);
      showToast({ title: '解除绑定失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <FormLayout
        title="图书馆"
        subtitle="汇文 OPAC · 找书免登录 · 借阅需读者证"
        probing={probing}
        onProbe={onProbe}
        probeInfo={probeInfo}
        saving={saving}
        onSave={onSave}
      >
        {summary?.saved ? (
          <InfoNote
            icon={ShieldCheck}
            tone="success"
            text={`已绑定 ${summary.accountMasked ?? '读者证'}，换号仅清图书馆缓存。`}
          />
        ) : (
          <InfoNote
            icon={Info}
            text={`未绑定读者证。找书免登录，借阅与书架需读者证。${prefs.demoMode ? '演示模式可直接体验。' : ''}`}
          />
        )}

        <Card>
          <TextField
            label="图书馆 OPAC 地址"
            value={baseUrl}
            onChangeText={setBaseUrl}
            placeholder={LIBRARY_DEFAULT_BASE_URL}
            keyboardType="url"
            autoCapitalize="none"
            hint="默认 http://lib.gdcmxy.edu.cn:8080"
          />
          <View style={{ alignItems: 'flex-end', marginTop: 6 }}>
            <Pressable
              onPress={() => setBaseUrl(DEFAULT_LIBRARY_BASE_URL)}
              hitSlop={4}
              style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}
              accessibilityRole="button"
              accessibilityLabel="恢复默认图书馆地址"
            >
              <Text style={[text.micro, { color: colors.ink, fontWeight: '700', textDecorationLine: 'underline' }]}>
                恢复默认地址
              </Text>
            </Pressable>
          </View>

          <Divider style={{ marginVertical: space.lg }} />

          <TextField
            label="读者证号 / 学号"
            value={readerNo}
            onChangeText={setReaderNo}
            placeholder={summary?.saved ? `已保存 ${summary.accountMasked ?? ''}，留空不修改` : '请输入读者证号（通常为学号）'}
            autoCapitalize="none"
          />
          <View style={{ height: space.md }} />
          <TextField
            label="读者密码"
            value={password}
            onChangeText={setPassword}
            placeholder={summary?.hasPassword ? '已保存 · 留空不修改' : '请输入图书馆读者密码'}
            secureTextEntry={!showPass}
            autoCapitalize="none"
            right={<PasswordToggle visible={showPass} onToggle={() => setShowPass((v) => !v)} />}
            hint="本机钥匙串加密保存，不回显；改地址或读者证需重输"
          />
        </Card>

        <InfoNote
          icon={Library}
          text="公开检索不落盘；续借需二次确认，逾期或满次不可续借。"
        />

        {summary?.saved ? (
          <PillButton
            label="解除绑定并清空图书馆缓存"
            icon={Trash2}
            variant="danger"
            onPress={() => setClearOpen(true)}
          />
        ) : null}
      </FormLayout>

      <SpringBottomSheet
        visible={clearOpen}
        onClose={() => (clearing ? undefined : setClearOpen(false))}
        title="解除图书馆账号绑定？"
        subtitle="仅影响图书馆相关数据"
        detents={[0.5, 0.84]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认解除绑定" variant="danger" loading={clearing} onPress={() => void onClear()} />
            <PillButton label="取消" variant="soft" disabled={clearing} onPress={() => setClearOpen(false)} />
          </View>
        }
      >
        <Text style={[text.body, { color: colors.text }]}>
          将删除本机加密保存的读者证凭据，并清空借阅与书架缓存，不影响其他服务。
        </Text>
      </SpringBottomSheet>
    </>
  );
}

// ── Campus network ───────────────────────────────────────────────────────────

function CampusNetSettings() {
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [wifiOnly, setWifiOnly] = useState(prefs.campusNetWifiOnly);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [summary, setSummary] = useState<CredentialSummary | null>(null);
  const [selectedPortalOrigin, setSelectedPortalOrigin] = useState<string>('');
  const [probeInfo, setProbeInfo] = useState<ProbeInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const detectedPortalOrigin = getCurrentCampusPortalOrigin();
  const bindablePortalOrigins = useMemo(() => {
    const list: string[] = [];
    const pushIfTrusted = (candidate: string | undefined) => {
      if (!candidate) return;
      if (!isPortalTrusted(candidate)) return;
      if (!list.includes(candidate)) list.push(candidate);
    };
    pushIfTrusted(detectedPortalOrigin);
    pushIfTrusted(summary?.boundOrigin ?? undefined);
    for (const origin of prefs.trustedPortalOrigins) pushIfTrusted(origin);
    return list;
  }, [detectedPortalOrigin, summary?.boundOrigin, prefs.trustedPortalOrigins]);

  useEffect(() => {
    if (selectedPortalOrigin && bindablePortalOrigins.includes(selectedPortalOrigin)) return;
    setSelectedPortalOrigin(bindablePortalOrigins[0] ?? '');
  }, [bindablePortalOrigins, selectedPortalOrigin]);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getCredentialSummary('campusnet'));
    } catch {
      setSummary(null);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    setWifiOnly(prefs.campusNetWifiOnly);
  }, [prefs.campusNetWifiOnly]);

  const onProbe = async () => {
    setProbing(true);
    setProbeInfo(null);
    try {
      const result = await probeCampusForTest({ wifiOnly });
      setProbeInfo({
        tone: result.ok ? 'success' : 'warning',
        message: result.latencyMs ? `${result.message}（${result.latencyMs} ms）` : result.message,
      });
    } catch {
      setProbeInfo({ tone: 'danger', message: '测试联通失败，请稍后重试' });
    } finally {
      setProbing(false);
    }
  };

  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      // Bind strictly to the user-selected / actively detected trusted portal origin
      // (supports implicitly trusted *.gdcmxy.edu.cn hosts even when the manual trust list is empty).
      const result = await saveCampusNetAccount({
        username,
        password,
        wifiOnly,
        portalOrigin: selectedPortalOrigin || undefined,
      });
      await loadSummary();
      setUsername('');
      setPassword('');
      setShowPass(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3000 });
    } catch (error) {
      showToast({
        title: '保存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const onClear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const result = await clearCampusNetAccount();
      await loadSummary();
      setClearOpen(false);
      setUsername('');
      setPassword('');
      showToast({ title: result.message, detail: result.detail, tone: 'success' });
    } catch {
      setClearOpen(false);
      showToast({ title: '解除绑定失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <FormLayout
        title="柠檬 WiFi 校园网"
        subtitle="请连接 GDCM-校园网"
        probing={probing}
        onProbe={onProbe}
        probeInfo={probeInfo}
        saving={saving}
        onSave={onSave}
      >
        <Card>
          <GuardedSwitch
            icon={wifiOnly ? Wifi : WifiOff}
            title="仅 WiFi 下探测"
            hint="蜂窝网络下不发起探测（推荐）"
            guardOff
            guardHint="关闭后蜂窝网络也会探测，再点一次确认"
            value={wifiOnly}
            onValueChange={setWifiOnly}
          />
        </Card>

        <InfoNote
          icon={Server}
          text="无需手填门户地址，探测时会自动解析柠檬 WiFi 门户与接入参数。"
        />

        <Card>
          <TextField
            label="校园网账号（学号 / 手机号）"
            value={username}
            onChangeText={setUsername}
            placeholder={summary?.saved ? `已保存 ${summary.accountMasked ?? ''}，留空不修改` : '请输入校园网登录账号'}
            autoCapitalize="none"
          />
          <View style={{ height: space.md }} />
          <TextField
            label="校园网密码"
            value={password}
            onChangeText={setPassword}
            placeholder={summary?.hasPassword ? '已保存 · 留空不修改' : '请输入校园网登录密码'}
            secureTextEntry={!showPass}
            autoCapitalize="none"
            right={<PasswordToggle visible={showPass} onToggle={() => setShowPass((v) => !v)} />}
            hint="本机加密保存并绑定受信任门户，换号或换门户需重输"
          />
        </Card>

        <InfoNote
          icon={Info}
          text="安全提示：仅向已信任门户或 *.gdcmxy.edu.cn 提交凭据，新门户须先在「速览」确认信任；认证前会校验 WiFi 状态。"
        />

        <Card>
          <Text style={[text.metaStrong, { color: colors.secondary }]}>已信任的认证门户主机</Text>
          {bindablePortalOrigins.length === 0 ? (
            <Text style={[text.meta, { color: colors.secondary, marginTop: 6 }]}>
              暂无已发现门户。在「速览」探测后，官方域名自动可绑定，其他门户需先确认信任。
            </Text>
          ) : (
            bindablePortalOrigins.map((origin) => {
              const isSelected = selectedPortalOrigin === origin;
              const isExplicit = prefs.trustedPortalOrigins.includes(origin);
              return (
                <View key={origin} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm }}>
                  <Pressable
                    onPress={() => setSelectedPortalOrigin(origin)}
                    style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}
                  >
                    <Text style={[text.meta, { color: isSelected ? colors.ember : colors.ink }]} numberOfLines={2}>
                      {isSelected ? '当前绑定 · ' : ''}
                      {origin.replace(/^https?:\/\//, '')}
                      {!isExplicit ? '（官方域名）' : ''}
                    </Text>
                  </Pressable>
                  {isExplicit ? (
                    <PillButton
                      small
                      label="移除信任"
                      variant="soft"
                      onPress={() => {
                        void untrustPortalOrigin(origin)
                          .then(() => {
                            showToast({ title: '已移除门户信任', detail: origin.replace(/^https?:\/\//, ''), tone: 'success' });
                          })
                          .catch(() => {
                            showToast({ title: '操作失败', detail: '请稍后重试', tone: 'danger' });
                          });
                      }}
                    />
                  ) : null}
                </View>
              );
            })
          )}
        </Card>

        {summary?.saved ? (
          <PillButton
            label="解除校园网账号绑定"
            icon={Trash2}
            variant="danger"
            onPress={() => setClearOpen(true)}
          />
        ) : null}
      </FormLayout>

      <SpringBottomSheet
        visible={clearOpen}
        onClose={() => (clearing ? undefined : setClearOpen(false))}
        title="解除校园网账号绑定？"
        subtitle="仅删除保存的校园网凭据"
        detents={[0.48, 0.82]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认解除绑定" variant="danger" loading={clearing} onPress={() => void onClear()} />
            <PillButton label="取消" variant="soft" disabled={clearing} onPress={() => setClearOpen(false)} />
          </View>
        }
      >
        <Text style={[text.body, { color: colors.text }]}>
          仅删除本机保存的校园网账号与密码，不影响「仅 WiFi 探测」与其他服务。
        </Text>
      </SpringBottomSheet>
    </>
  );
}

// ── Electricity ──────────────────────────────────────────────────────────────

function ElectricitySettings() {
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const initialAlert = prefs.electricityAlert;
  const [roomLabel, setRoomLabel] = useState(prefs.electricityRoomLabel);
  const [alertEnabled, setAlertEnabled] = useState(initialAlert.enabled);
  const [metric, setMetric] = useState<ElectricityAlertMetric>(initialAlert.metric);
  const [warningKwh, setWarningKwh] = useState(String(initialAlert.warningKwh));
  const [criticalKwh, setCriticalKwh] = useState(String(initialAlert.criticalKwh));
  const [warningDays, setWarningDays] = useState(String(initialAlert.warningDays));
  const [criticalDays, setCriticalDays] = useState(String(initialAlert.criticalDays));

  const [endpoint, setEndpoint] = useState('');
  const [token, setToken] = useState('');
  const [roomBind, setRoomBind] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [autoInfo, setAutoInfo] = useState<{ endpoint: string; roomBind: string; hasToken: boolean; origin: string } | null>(null);
  const [autoLoadState, setAutoLoadState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [endpointTouched, setEndpointTouched] = useState(false);

  const [probeInfo, setProbeInfo] = useState<ProbeInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearKind, setClearKind] = useState<'endpoint' | 'data' | null>(null);
  const [clearing, setClearing] = useState(false);
  const [curlSheetOpen, setCurlSheetOpen] = useState(false);
  const [curlInput, setCurlInput] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const applyParsedCurl = useCallback(
    (raw: string): boolean => {
      const parsed = parseCcbElectricityCurl(raw);
      if (!parsed) {
        showToast({
          title: '未识别到「校园e码通」cURL',
          detail: '请在 Reqable 右键 YJF004 请求选「复制为 cURL」后完整粘贴',
          tone: 'danger',
        });
        return false;
      }
      setEndpointTouched(true);
      setEndpoint(parsed.endpoint);
      setToken(parsed.token);
      setRoomBind(parsed.roomBind);
      if (parsed.roomLabel && parsed.roomLabel !== '我的宿舍') {
        setRoomLabel(parsed.roomLabel);
      }
      setCurlSheetOpen(false);
      setCurlInput('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: `已导入：${parsed.roomLabel}`,
        detail: 'Endpoint、房间参数与建行会话已填入，点底部「保存设置」生效',
        tone: 'success',
        duration: 3600,
      });
      return true;
    },
    [showToast],
  );

  const importCurlFromClipboard = useCallback(async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip && /xiaoyuan\.ccb\.com|B2CMainPlat/i.test(clip)) {
        if (applyParsedCurl(clip)) return;
      }
    } catch {
      // fall through to manual paste sheet
    }
    setCurlSheetOpen(true);
  }, [applyParsedCurl]);

  const loadAutoInfo = useCallback(async () => {
    setAutoLoadState('loading');
    try {
      const info = await getSavedElectricityEndpoint();
      setAutoLoadState('loaded');
      setEndpointTouched(false);
      setAutoInfo(info);
      setEndpoint(info.endpoint);
      setRoomBind(info.roomBind);
      if (info.endpoint || info.hasToken) setAdvancedOpen(true);
    } catch {
      setAutoLoadState('failed');
      setAutoInfo(null);
    }
  }, []);

  useEffect(() => {
    void loadAutoInfo();
  }, [loadAutoInfo]);

  useEffect(() => {
    setRoomLabel(prefs.electricityRoomLabel);
  }, [prefs.electricityRoomLabel]);

  const effectiveThresholds = useMemo(() => {
    const parse = (v: string) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
    return getAlertThresholds({
      enabled: alertEnabled,
      metric,
      warningKwh: parse(warningKwh),
      criticalKwh: parse(criticalKwh),
      warningDays: parse(warningDays),
      criticalDays: parse(criticalDays),
    });
  }, [alertEnabled, criticalDays, criticalKwh, metric, warningDays, warningKwh]);

  const unit = metric === 'days' ? '天' : '度';

  const onProbe = async () => {
    if (!endpoint.trim()) {
      setProbeInfo({ tone: 'warning', message: '尚未填写通道 A 的同步 Endpoint，无法测试自动同步；快捷记录（通道 B）无需配置即可使用。' });
      return;
    }
    if (!isValidHttpUrl(endpoint)) {
      setProbeInfo({ tone: 'danger', message: '同步 Endpoint 地址格式不正确，请填写 http(s):// 开头的完整地址' });
      return;
    }
    setProbing(true);
    setProbeInfo(null);
    try {
      const result = await probeElectricityEndpoint({ endpoint, token, roomBind });
      setProbeInfo({
        tone: result.ok ? 'success' : 'warning',
        message: result.latencyMs ? `${result.message}（${result.latencyMs} ms）` : result.message,
      });
    } catch {
      setProbeInfo({ tone: 'danger', message: '测试联通失败，请稍后重试' });
    } finally {
      setProbing(false);
    }
  };

  const onSave = async () => {
    if (saving) return;
    const parseThreshold = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw));
    if (endpoint.trim() && !isValidHttpUrl(endpoint)) {
      showToast({ title: 'Endpoint 格式不正确', detail: '请填写 http(s):// 开头的完整地址，或留空不使用自动同步', tone: 'danger' });
      return;
    }
    setSaving(true);
    try {
      const result = await saveElectricitySettings({
        roomLabel,
        alert: {
          enabled: alertEnabled,
          metric,
          warningKwh: parseThreshold(warningKwh),
          criticalKwh: parseThreshold(criticalKwh),
          warningDays: parseThreshold(warningDays),
          criticalDays: parseThreshold(criticalDays),
        },
        endpoint,
        token,
        roomBind,
        preserveCredentials: autoLoadState !== 'loaded' && !endpointTouched,
      });
      await loadAutoInfo();
      setToken('');
      setShowToken(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const evaluation = await evaluateAfterElectricitySettingsChange();
      if (evaluation.shouldNotify && evaluation.title) {
        showToast({
          title: evaluation.title,
          detail: evaluation.message ?? result.detail,
          tone: evaluation.band === 'critical' ? 'danger' : 'warning',
          duration: 3600,
        });
      } else {
        showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3000 });
      }
    } catch (error) {
      showToast({
        title: '保存失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const resetDedupe = async () => {
    await resetElectricityAlertDedupe();
    Haptics.selectionAsync().catch(() => {});
    showToast({
      title: '预警去重记录已清除',
      detail: '若当前余额仍低于阈值，下次评估会重新提醒一次',
      tone: 'success',
    });
  };

  const confirmClear = async () => {
    if (!clearKind || clearing) return;
    setClearing(true);
    try {
      const result = clearKind === 'endpoint' ? await clearElectricityEndpoint() : await clearElectricityData();
      if (clearKind === 'endpoint') {
        await loadAutoInfo();
        setToken('');
      }
      setClearKind(null);
      showToast({ title: result.message, detail: result.detail, tone: 'success', duration: 3000 });
    } catch {
      setClearKind(null);
      showToast({ title: '操作失败', detail: '请稍后重试', tone: 'danger' });
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <FormLayout
        title="宿舍电费"
        subtitle="宿舍标识 · 低电费预警 · 快捷记录"
        probing={probing}
        onProbe={onProbe}
        probeInfo={probeInfo}
        saving={saving}
        onSave={onSave}
      >
        <Card>
          <TextField
            label="宿舍名称"
            value={roomLabel}
            onChangeText={setRoomLabel}
            placeholder="例如：清远校区 6栋 512"
            maxLength={30}
            hint="显示在电费卡片中"
          />
        </Card>

        <Card>
          <GuardedSwitch
            icon={AlertTriangle}
            title="低电费预警"
            hint="低电量时胶囊提醒，同区间不重复"
            value={alertEnabled}
            onValueChange={setAlertEnabled}
          />
          <Divider style={{ marginVertical: space.sm }} />
          <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: space.sm }]}>判定方式</Text>
          <SegmentedControl
            options={[
              { value: 'kwh', label: '按剩余电量' },
              { value: 'days', label: '按预计天数' },
            ]}
            value={metric}
            onChange={(next) => setMetric(next)}
          />
          <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.lg }}>
            <TextField
              label="预警阈值"
              value={metric === 'days' ? warningDays : warningKwh}
              onChangeText={metric === 'days' ? setWarningDays : setWarningKwh}
              keyboardType="decimal-pad"
              style={{ flex: 1 }}
              right={<Text style={[text.meta, { color: colors.secondary }]}>{unit}</Text>}
            />
            <TextField
              label="紧急阈值"
              value={metric === 'days' ? criticalDays : criticalKwh}
              onChangeText={metric === 'days' ? setCriticalDays : setCriticalKwh}
              keyboardType="decimal-pad"
              style={{ flex: 1 }}
              right={<Text style={[text.meta, { color: colors.secondary }]}>{unit}</Text>}
            />
          </View>
          <InfoNote
            icon={Info}
            style={{ marginTop: space.md }}
            text={`≤ ${trimNumber(effectiveThresholds.warning, 1)} ${unit} 触发「${alertBandLabel('warning')}」，≤ ${trimNumber(effectiveThresholds.critical, 1)} ${unit} 升级「${alertBandLabel('critical')}」，回升后自动重置。`}
          />
          <View style={{ marginTop: space.md }}>
            <PillButton
              small
              label="清除预警去重记录"
              icon={RefreshCw}
              variant="soft"
              onPress={() => void resetDedupe()}
            />
          </View>
        </Card>

        <InfoNote
          icon={Zap}
          text="推荐在「速览 → 记一笔」填入「校园e码通」剩余电量，免配置即可推算日均与可用天数。"
        />

        <Card>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setAdvancedOpen((v) => !v);
            }}
            accessibilityRole="button"
            accessibilityLabel={advancedOpen ? '收起高级自动同步配置' : '展开高级自动同步配置'}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 }}
          >
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                <Text style={[text.cardTitle, { color: colors.ink }]}>高级 · 校园e码通自动同步</Text>
                <Badge
                  label={autoInfo?.endpoint && autoInfo?.hasToken ? '已启用' : '可选'}
                  tone={autoInfo?.endpoint && autoInfo?.hasToken ? 'success' : 'neutral'}
                />
              </View>
              <Text style={[text.micro, { color: colors.secondary, marginTop: 2 }]}>
                可选 · 粘贴抓包 cURL 启用自动拉取
              </Text>
            </View>
            {advancedOpen ? (
              <ChevronUp size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
            ) : (
              <ChevronDown size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
            )}
          </Pressable>

          {advancedOpen ? (
            <>
              <Divider style={{ marginVertical: space.md }} />
              <Text style={[text.meta, { color: colors.secondary, marginBottom: space.md }]}>
                兼容建行「校园e码通」（YJF004），粘贴 Reqable cURL 可一键填入。
              </Text>
              <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.md }}>
                <PillButton
                  small
                  label="粘贴 cURL 一键导入"
                  icon={Zap}
                  style={{ flex: 1 }}
                  onPress={() => void importCurlFromClipboard()}
                />
                <PillButton
                  small
                  label="手动粘贴"
                  variant="soft"
                  onPress={() => setCurlSheetOpen(true)}
                />
              </View>
              {autoLoadState === 'failed' ? (
                <View style={{ marginBottom: space.md, gap: space.sm }}>
                  <InfoNote
                    icon={AlertTriangle}
                    text="读取已保存的同步配置失败；仅修改预警保存不会覆盖原凭据，也可点击重试。"
                  />
                  <PillButton small label="重试读取同步配置" icon={RefreshCw} variant="soft" onPress={() => void loadAutoInfo()} />
                </View>
              ) : null}
              <TextField
                label="查询 Endpoint"
                value={endpoint}
                onChangeText={(v) => {
                  setEndpointTouched(true);
                  setEndpoint(v);
                }}
                placeholder={CCB_ELECTRICITY_ENDPOINT}
                keyboardType="url"
                autoCapitalize="none"
                hint="兼容建行校园e码通与通用 JSON 接口，留空停用"
              />
              <View style={{ height: space.md }} />
              <TextField
                label="Token"
                value={token}
                onChangeText={(v) => {
                  setEndpointTouched(true);
                  setToken(v);
                }}
                placeholder={autoInfo?.hasToken ? '已保存 · 改地址或房间需重输' : '抓取到的访问令牌'}
                secureTextEntry={!showToken}
                autoCapitalize="none"
                right={<PasswordToggle visible={showToken} onToggle={() => setShowToken((v) => !v)} />}
                hint="本机加密保存并绑定地址与房间，日志自动脱敏"
              />
              <View style={{ height: space.md }} />
              <TextField
                label="房间绑定参数"
                value={roomBind}
                onChangeText={(v) => {
                  setEndpointTouched(true);
                  setRoomBind(v);
                }}
                placeholder="例如：room=6-512&building=6"
                autoCapitalize="none"
                hint="随同步请求提交，不写入请求日志"
              />
            </>
          ) : null}
        </Card>

        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <PillButton
            small
            label="清除同步配置"
            variant="outline"
            style={{ flex: 1 }}
            onPress={() => setClearKind('endpoint')}
          />
          <PillButton
            small
            label="清空电费数据"
            variant="danger"
            style={{ flex: 1 }}
            onPress={() => setClearKind('data')}
          />
        </View>
      </FormLayout>

      <SpringBottomSheet
        visible={curlSheetOpen}
        onClose={() => setCurlSheetOpen(false)}
        title="粘贴「校园e码通」cURL"
        subtitle="自动解析 Endpoint、房间参数与加密凭据"
        detents={[0.62, 0.88]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="解析并填入" onPress={() => void applyParsedCurl(curlInput)} />
            <PillButton label="取消" variant="soft" onPress={() => setCurlSheetOpen(false)} />
          </View>
        }
      >
        <TextField
          label="完整 cURL 文本"
          value={curlInput}
          onChangeText={setCurlInput}
          placeholder="粘贴以 curl -X POST 'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00' 开头的完整文本"
          autoCapitalize="none"
          multiline
          hint="仅导入自己的会话，切勿分享原文。"
        />
      </SpringBottomSheet>

      <SpringBottomSheet
        visible={clearKind !== null}
        onClose={() => (clearing ? undefined : setClearKind(null))}
        title={clearKind === 'data' ? '清空电费数据？' : '清除自动同步配置？'}
        subtitle={clearKind === 'data' ? '删除电费快照、走势与预警记录' : '删除同步凭据与房间参数'}
        detents={[0.48, 0.82]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton
              label={clearKind === 'data' ? '确认清空电费数据' : '确认清除同步配置'}
              variant="danger"
              loading={clearing}
              onPress={() => void confirmClear()}
            />
            <PillButton label="取消" variant="soft" disabled={clearing} onPress={() => setClearKind(null)} />
          </View>
        }
      >
        <Text style={[text.body, { color: colors.text }]}>
          {clearKind === 'data'
            ? '将清空电费快照、读数、14 天走势与预警去重记录，保留宿舍名称与阈值。'
            : '将删除加密保存的同步凭据与房间参数，保留宿舍名称、阈值与手动记录。'}
        </Text>
      </SpringBottomSheet>
    </>
  );
}

// ── Request logs ─────────────────────────────────────────────────────────────

const SERVICE_LABEL: Record<RequestLogEntry['service'], string> = {
  academic: '教务',
  library: '图书馆',
  electricity: '电费',
  campusnet: '校园网',
};

function LogsScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const enabled = useSyncExternalStore(subscribeRequestLog, isRequestLogEnabled, isRequestLogEnabled);
  const entries = useSyncExternalStore(subscribeRequestLog, getRequestLogSnapshot, getRequestLogSnapshot);

  const ordered = useMemo(() => [...entries].reverse(), [entries]);

  const copyLogs = async () => {
    if (ordered.length === 0) return;
    const textBody = ordered
      .map(
        (e) =>
          `[${formatHMS(new Date(e.at))}] ${SERVICE_LABEL[e.service]} ${e.method} ${e.url} → ${
            typeof e.status === 'number' ? e.status : e.status === 'error' ? 'ERR' : 'SKIP'
          } (${e.durationMs}ms)${e.note ? ` · ${e.note}` : ''}`,
      )
      .join('\n');
    try {
      const copied = await Clipboard.setStringAsync(textBody);
      if (copied === false) throw new Error('clipboard unavailable');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: '已复制脱敏日志', detail: `${ordered.length} 条记录`, tone: 'success' });
    } catch {
      showToast({ title: '复制失败', detail: '剪贴板不可用，请重试', tone: 'danger' });
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title="请求日志"
        subtitle="仅内存保存 · 最多 80 条 · 默认关闭"
        right={
          ordered.length > 0 ? (
            <PillButton small label="复制" variant="soft" onPress={() => void copyLogs()} />
          ) : null
        }
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: insets.bottom + 28, gap: space.md }}
        showsVerticalScrollIndicator={false}
      >
        <Card>
          <GuardedSwitch
            icon={Bug}
            title="启用请求日志"
            hint="仅记录服务、脱敏 URL、状态码与耗时，不落盘，退出清空"
            value={enabled}
            onValueChange={(next) => {
              setRequestLogEnabled(next);
              Haptics.selectionAsync().catch(() => {});
            }}
          />
        </Card>

        <InfoNote
          icon={ShieldCheck}
          tone="success"
          text="脱敏保护：自动打码密码、Token、Cookie、搜索词、IP/MAC 及长数字 ID，仅保留必要非敏感参数。"
        />

        {ordered.length === 0 ? (
          <Card>
            <EmptyState
              icon={Bug}
              title="暂无日志"
              description={
                enabled
                  ? '在课表、教务或校园网发起请求后，这里会显示脱敏记录。'
                  : '开启上方开关后，仅在内存中记录脱敏请求元数据。'
              }
            />
          </Card>
        ) : (
          <Card padded={false} style={{ paddingHorizontal: space.card }}>
            <View style={styles.logHead}>
              <Text style={[text.meta, { color: colors.secondary, flex: 1 }]}>
                最近 {ordered.length} 条 · 最新在前
              </Text>
              <Pressable
                onPress={() => {
                  clearRequestLogs();
                  Haptics.selectionAsync().catch(() => {});
                }}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel="清空请求日志"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, minWidth: 44, justifyContent: 'flex-end' }}
              >
                <Trash2 size={14} color={colors.secondary} strokeWidth={ICON_STROKE} />
                <Text style={[text.micro, { color: colors.secondary, fontWeight: '700' }]}>清空日志</Text>
              </Pressable>
            </View>
            <Divider />
            {ordered.map((entry, index) => {
              const statusText =
                typeof entry.status === 'number' ? String(entry.status) : entry.status === 'error' ? 'ERR' : 'SKIP';
              return (
                <View key={entry.id}>
                  {index > 0 ? <Divider /> : null}
                  <View style={styles.logRow}>
                    <View style={styles.logTop}>
                      <Badge label={SERVICE_LABEL[entry.service]} tone="neutral" />
                      <Text style={[text.micro, { color: colors.ink, fontWeight: '700' }]}>{entry.method}</Text>
                      <Text
                        style={[
                          text.micro,
                          { color: entry.ok ? colors.success : colors.danger, fontWeight: '700', fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {statusText}
                      </Text>
                      <View style={{ flex: 1 }} />
                      <Text style={[text.micro, { color: colors.tertiary, fontVariant: ['tabular-nums'] }]}>
                        {formatHMS(new Date(entry.at))} · {entry.durationMs} ms
                      </Text>
                    </View>
                    <Text style={[text.meta, { color: colors.text, marginTop: 5 }]} numberOfLines={3}>
                      {entry.url}
                    </Text>
                    {entry.note ? (
                      <Text style={[text.micro, { color: colors.secondary, marginTop: 3 }]} numberOfLines={2}>
                        备注：{entry.note}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

// ── About ────────────────────────────────────────────────────────────────────

function AboutScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const features: Array<{ icon: typeof CalendarDays; title: string; text: string }> = [
    { icon: CalendarDays, title: '课表', text: '20 周课表、撞课分栏、课室精简与 WakeUp CSV 本地导出。' },
    { icon: Zap, title: '宿舍电费', text: '支持快捷记录与自动同步，提供 14 天走势与低电费预警。' },
    { icon: Wifi, title: '柠檬 WiFi', text: '自动解析认证门户与接入参数，支持仅 WiFi 探测门控。' },
    { icon: GraduationCap, title: '教务', text: '课程成绩 GPA、教室查询与素质学分进度。' },
    { icon: Library, title: '图书馆', text: '馆藏检索、借阅续借与本地个人书架。' },
  ];

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader title="关于财贸生活" subtitle="广东财贸职业技术学院" />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.aboutHero}>
          <DawnHaze height={220} style={{ top: -30 }} intensity={0.9} />
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
              <View style={[styles.logoMark, { backgroundColor: colors.ink }]}>
                <Text style={{ color: colors.onInk, fontSize: 28, lineHeight: 34, fontWeight: '700' }}>财</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[text.pageTitle, { color: colors.ink }]}>财贸生活</Text>
                <Text style={[text.meta, { color: colors.secondary, marginTop: 4 }]}>
                  版本 {Constants.expoConfig?.version ?? '—'} · iOS / Android
                </Text>
              </View>
            </View>
            <Text style={[text.body, { color: colors.text, marginTop: space.lg }]}>
              面向广东财贸职业技术学院的本机优先校园生活助手，一站查看课表、电费、校园网与教务信息。
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
              <Badge label="Dawn Chapter 设计系统" tone="neutral" />
              <Badge label="演示 / 实网双模式" tone="success" />
              <Badge label="本机优先" tone="neutral" />
            </View>
          </Card>
        </View>

        <View style={{ paddingHorizontal: space.lg, gap: space.lg, marginTop: space.lg }}>
          <View>
            <Text style={[text.section, { color: colors.ink, marginBottom: space.md }]}>能做什么</Text>
            <Card padded={false} style={{ paddingHorizontal: space.card }}>
              {features.map((feature, index) => (
                <View key={feature.title}>
                  {index > 0 ? <Divider /> : null}
                  <View style={{ paddingVertical: space.md, flexDirection: 'row', gap: space.md }}>
                    <View style={[styles.featureIcon, { backgroundColor: colors.chip }]}>
                      <feature.icon size={18} color={colors.text} strokeWidth={ICON_STROKE} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[text.bodyStrong, { color: colors.ink }]}>{feature.title}</Text>
                      <Text style={[text.meta, { color: colors.secondary, marginTop: 2, lineHeight: 19 }]}>
                        {feature.text}
                      </Text>
                    </View>
                  </View>
                </View>
              ))}
            </Card>
          </View>

          <View>
            <Text style={[text.section, { color: colors.ink, marginBottom: space.md }]}>隐私承诺</Text>
            <Card padded={false} style={{ paddingHorizontal: space.card }}>
              <ListRow
                icon={ShieldCheck}
                iconTone="success"
                title="凭据只进系统钥匙串"
                subtitle="账号、密码与 Token 经系统钥匙串加密保存，界面仅打码显示"
                showChevron={false}
              />
              <Divider />
              <ListRow
                icon={WifiOff}
                iconTone="success"
                title="仅 WiFi 下探测校园网"
                subtitle="开启后蜂窝网络不发起探测，可随时手动关闭"
                showChevron={false}
              />
              <Divider />
              <ListRow
                icon={Server}
                iconTone="success"
                title="零第三方统计与广告 SDK"
                subtitle="演示模式零外部请求；实网仅直连学校系统（书封按 ISBN 匿名加载）"
                showChevron={false}
              />
              <Divider />
              <ListRow
                icon={Bug}
                iconTone="success"
                title="日志默认关闭且脱敏"
                subtitle="开启后也仅在内存中脱敏记录元数据，不写入磁盘"
                showChevron={false}
              />
            </Card>
          </View>

          <InfoNote
            icon={Info}
            tone="warning"
            text="免责声明：演示模式为内置虚构示例；实网模式直连学校系统。本应用为非官方辅助工具，各项结果请以学校官方为准。"
          />

          <Text style={[text.micro, { color: colors.tertiary, textAlign: 'center', lineHeight: 18 }]}>
            财贸生活 · 用克制与温度记录校园日常
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function UnknownDomain() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader title="设置" />
      <EmptyState
        icon={Info}
        title="没有找到这个设置页"
        description="该设置项不存在或已移动。"
        action={<PillButton label="返回设置" variant="soft" onPress={() => router.replace('/settings')} />}
      />
    </View>
  );
}

export default function SettingsDomainScreen() {
  const { domain } = useLocalSearchParams<{ domain?: string }>();
  const key = typeof domain === 'string' ? domain : '';
  switch (key as DomainKey) {
    case 'academic':
      return <AcademicSettings />;
    case 'library':
      return <LibrarySettings />;
    case 'campusnet':
      return <CampusNetSettings />;
    case 'electricity':
      return <ElectricitySettings />;
    case 'logs':
      return <LogsScreen />;
    case 'about':
      return <AboutScreen />;
    default:
      return <UnknownDomain />;
  }
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  probeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  logHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: space.md,
    gap: space.md,
  },
  logRow: {
    paddingVertical: space.md,
  },
  logTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  aboutHero: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
  },
  logoMark: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
