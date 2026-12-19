import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  WebView as RawWebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';

interface WebViewHandle {
  injectJavaScript: (script: string) => void;
  reload: () => void;
}

interface NativeWebViewProps {
  ref?: React.Ref<WebViewHandle>;
  source: { uri: string };
  style?: StyleProp<ViewStyle>;
  javaScriptEnabled?: boolean;
  domStorageEnabled?: boolean;
  sharedCookiesEnabled?: boolean;
  thirdPartyCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  startInLoadingState?: boolean;
  injectedJavaScript?: string;
  onLoadStart?: (e: { nativeEvent?: { url?: string } }) => void;
  onLoadEnd?: (e: { nativeEvent?: { url?: string } }) => void;
  onNavigationStateChange?: (navState: WebViewNavigation) => void;
  onShouldStartLoadWithRequest?: (req: { url?: string }) => boolean;
  onError?: (e: { nativeEvent?: { url?: string; description?: string } }) => void;
  onMessage?: (e: WebViewMessageEvent) => void;
  renderLoading?: () => React.ReactElement;
}

const WebView = RawWebView as unknown as React.ComponentType<NativeWebViewProps>;
import { RefreshCw, ShieldCheck } from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import { PageHeader, PillButton } from '@/components/ui';
import { completeAcademicSsoSync, type AcademicSsoSyncPayload } from '@/services/academic';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import {
  buildLianyiCasLoginUrl,
  buildLianyiClassroomBorrowUrl,
  buildLianyiStudentHomeUrl,
  buildLianyiWebViewBridgeScript,
  formatLianyiWebViewError,
  getLianyiAcademicOrigin,
  isAllowedLianyiWebViewUrl,
  LIANYI_ACADEMIC_ORIGIN,
  LIANYI_DEFAULT_BASE_URL,
  parseLianyiBridgeMessage,
  resolveLianyiAcademicBaseUrl,
} from '@/utils/lianyiProtocol';

type SyncPhase = 'browsing' | 'syncing' | 'done' | 'error';

export default function AcademicSsoScreen() {
  const params = useLocalSearchParams<{ mode?: string; baseUrl?: string }>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const webViewRef = useRef<WebViewHandle>(null);
  const completedRef = useRef(false);
  const onAcademicOriginRef = useRef(false);

  // Sync/navigation is pinned to the fixed school academic origin; untrusted
  // params or stored preferences can never redirect the bridge to another host.
  const targetBaseUrl = useMemo(
    () =>
      resolveLianyiAcademicBaseUrl(params.baseUrl) ??
      resolveLianyiAcademicBaseUrl(prefs.academicBaseUrl) ??
      LIANYI_DEFAULT_BASE_URL,
    [params.baseUrl, prefs.academicBaseUrl],
  );

  const isClassroomBrowseMode = params.mode === 'classrooms';
  const academicOrigin = LIANYI_ACADEMIC_ORIGIN;
  const initialUrl = useMemo(() => {
    if (params.mode === 'classrooms') return buildLianyiClassroomBorrowUrl(targetBaseUrl);
    if (params.mode === 'sync') return buildLianyiStudentHomeUrl(targetBaseUrl);
    return buildLianyiCasLoginUrl(targetBaseUrl);
  }, [params.mode, targetBaseUrl]);
  const bridgeScript = useMemo(() => buildLianyiWebViewBridgeScript(academicOrigin), [academicOrigin]);

  const [currentHost, setCurrentHost] = useState<string>(() => {
    try {
      return new URL(initialUrl).host;
    } catch {
      return 'sso.gdcmxy.edu.cn';
    }
  });
  const [loading, setLoading] = useState(true);
  const [onAcademicOrigin, setOnAcademicOrigin] = useState(false);
  const [phase, setPhase] = useState<SyncPhase>('browsing');
  const [statusMessage, setStatusMessage] = useState<string>('请在学校官方页面完成统一身份认证');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const injectBridgeIfOnAcademicOrigin = useCallback(
    (url: string | undefined) => {
      if (!url) return;
      const trimmed = url.trim();
      if (!isAllowedLianyiWebViewUrl(trimmed) || trimmed.toLowerCase() === 'about:blank') {
        onAcademicOriginRef.current = false;
        setOnAcademicOrigin(false);
        return;
      }
      if (completedRef.current) return;
      try {
        const parsed = new URL(trimmed);
        setCurrentHost(parsed.host);
        const matched = getLianyiAcademicOrigin(trimmed) === academicOrigin;
        onAcademicOriginRef.current = matched;
        setOnAcademicOrigin(matched);
        if (matched && !isClassroomBrowseMode) {
          webViewRef.current?.injectJavaScript(bridgeScript);
        }
      } catch {
        onAcademicOriginRef.current = false;
        setOnAcademicOrigin(false);
      }
    },
    [academicOrigin, bridgeScript, isClassroomBrowseMode],
  );

  const handleManualSync = useCallback(() => {
    if (isClassroomBrowseMode || completedRef.current || !onAcademicOriginRef.current) return;
    Haptics.selectionAsync().catch(() => {});
    setErrorMessage(null);
    setPhase('syncing');
    setStatusMessage('正在读取登录会话并同步课表与成绩…');
    webViewRef.current?.injectJavaScript(
      `${bridgeScript};try{if(window.__caimaoTriggerSync)window.__caimaoTriggerSync();}catch(e){};true;`,
    );
  }, [bridgeScript, isClassroomBrowseMode]);

  const handleNavigationChange = useCallback(
    (navState: WebViewNavigation) => {
      injectBridgeIfOnAcademicOrigin(navState.url);
    },
    [injectBridgeIfOnAcademicOrigin],
  );

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      if (completedRef.current || isClassroomBrowseMode) return;
      const nativeEvent = event?.nativeEvent;
      // Validate the native source URL (not a self-reported payload origin) and
      // cross-check the bridge message before touching sync state.
      const msg = parseLianyiBridgeMessage(nativeEvent?.data, nativeEvent?.url);
      if (!msg) return;
      if (getLianyiAcademicOrigin(nativeEvent?.url) !== academicOrigin) return;
      if (msg.origin && msg.origin !== academicOrigin) return;

      if (msg.type === 'SSO_DETECTED_USER') {
        setPhase('syncing');
        const userName = msg.userName ?? '';
        const displayName = msg.displayName ?? '';
        const label = displayName && userName ? `${displayName}（${userName}）` : displayName || userName;
        setStatusMessage(
          label ? `已通过认证：${label}，正在同步课表与成绩…` : '已通过认证，正在同步课表与成绩…',
        );
        return;
      }

      if (msg.type === 'SSO_SYNC_PROGRESS') {
        setPhase('syncing');
        if (msg.message) setStatusMessage(msg.message);
        return;
      }

      if (msg.type === 'SSO_SYNC_ERROR') {
        setPhase('error');
        setErrorMessage(msg.message || '同步教务数据失败，请点击右上角重试');
        return;
      }

      if (msg.type === 'SSO_SYNC_COMPLETE') {
        if (!msg.user?.userName) {
          setPhase('error');
          setErrorMessage('未能识别登录学号，请重新登录');
          return;
        }
        completedRef.current = true;
        setPhase('syncing');
        setStatusMessage('正在保存本机加密会话与课表快照…');
        try {
          const payload: AcademicSsoSyncPayload = {
            origin: academicOrigin,
            user: {
              userName: msg.user.userName,
              name: msg.user.name || undefined,
            },
            cookie: msg.cookie,
            semesterInfo: msg.semesterInfo,
            weekInfo: msg.weekInfo,
            timetable: msg.timetable,
            grades: msg.grades,
            quality: msg.quality,
          };
          const result = await completeAcademicSsoSync(payload, { switchToLive: true });
          setPhase('done');
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          const parts: string[] = [];
          if (result.timetableCount > 0) parts.push(`${result.timetableCount} 条课程`);
          if (result.gradesCount > 0) parts.push(`${result.gradesCount} 门成绩`);
          if (result.qualityCount > 0) parts.push(`${result.qualityCount} 项学分`);
          const detail =
            parts.length > 0
              ? `已自动同步 ${parts.join(' · ')}${result.switchedToLive ? '，并已切换为实网模式' : ''}`
              : '已绑定统一身份认证会话，可返回课表或成绩页查看';
          showToast({
            title: result.displayName ? `欢迎，${result.displayName}` : '统一身份认证成功',
            detail,
            tone: 'success',
            duration: 3800,
          });
          router.back();
        } catch (error) {
          completedRef.current = false;
          setPhase('error');
          setErrorMessage(error instanceof Error ? error.message : '保存同步结果失败，请重试');
        }
      }
    },
    [academicOrigin, isClassroomBrowseMode, showToast],
  );

  const handleReload = useCallback(() => {
    completedRef.current = false;
    setErrorMessage(null);
    setPhase('browsing');
    setStatusMessage(
      isClassroomBrowseMode ? '正在重新加载教务页面…' : '正在重新加载统一身份认证页面…',
    );
    Haptics.selectionAsync().catch(() => {});
    webViewRef.current?.reload();
  }, [isClassroomBrowseMode]);

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title={isClassroomBrowseMode ? '教室借用与场地查询' : '统一身份认证'}
        subtitle={
          phase === 'syncing'
            ? statusMessage
            : `${isClassroomBrowseMode ? '联奕教务学生端' : '官方认证'} · ${currentHost}`
        }
        right={
          <Pressable
            onPress={handleReload}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="刷新认证页面"
            style={({ pressed }) => [
              styles.reloadBtn,
              { backgroundColor: colors.card, borderColor: colors.hairline, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <RefreshCw size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
          </Pressable>
        }
      />

      <View style={[styles.webContainer, { borderTopColor: colors.hairline, backgroundColor: colors.card }]}>
        <WebView
          ref={webViewRef}
          source={{ uri: initialUrl }}
          style={{ flex: 1, backgroundColor: colors.card }}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          setSupportMultipleWindows={false}
          startInLoadingState
          injectedJavaScript={isClassroomBrowseMode ? undefined : bridgeScript}
          onLoadStart={(e) => {
            const url = e?.nativeEvent?.url;
            if (url && !isAllowedLianyiWebViewUrl(url)) {
              onAcademicOriginRef.current = false;
              setOnAcademicOrigin(false);
              return;
            }
            setLoading(true);
          }}
          onLoadEnd={(e) => {
            const url = e?.nativeEvent?.url;
            setLoading(false);
            if (url && !isAllowedLianyiWebViewUrl(url)) {
              onAcademicOriginRef.current = false;
              setOnAcademicOrigin(false);
              return;
            }
            injectBridgeIfOnAcademicOrigin(url);
          }}
          onNavigationStateChange={handleNavigationChange}
          onShouldStartLoadWithRequest={(req) => isAllowedLianyiWebViewUrl(req?.url)}
          onError={(e) => {
            const url = e?.nativeEvent?.url;
            if (url && !isAllowedLianyiWebViewUrl(url)) return;
            setLoading(false);
            setPhase('error');
            setErrorMessage(formatLianyiWebViewError(e?.nativeEvent?.description));
          }}
          onMessage={(e) => {
            void handleMessage(e);
          }}
          renderLoading={() => (
            <View style={[styles.centerOverlay, { backgroundColor: colors.canvas }]}>
              <ActivityIndicator size="small" color={colors.ink} />
              <Text style={[text.meta, { color: colors.secondary, marginTop: space.sm }]}>
                {isClassroomBrowseMode ? '正在连接联奕教务…' : '正在连接学校统一身份认证…'}
              </Text>
            </View>
          )}
        />

        {loading && phase === 'browsing' ? (
          <View style={[styles.loadingBar, { backgroundColor: colors.ember }]} pointerEvents="none" />
        ) : null}

        {phase === 'syncing' ? (
          <View style={[styles.syncOverlay, { backgroundColor: colors.canvas }]} pointerEvents="auto">
            <View style={[styles.syncCard, { backgroundColor: colors.card, borderColor: colors.hairline }]}>
              <ActivityIndicator size="small" color={colors.ember} />
              <Text style={[text.cardTitle, { color: colors.ink, marginTop: space.md }]}>
                正在同步教务数据
              </Text>
              <Text style={[text.meta, { color: colors.secondary, textAlign: 'center', marginTop: space.xs }]}>
                {statusMessage}
              </Text>
            </View>
          </View>
        ) : null}

        {phase === 'error' && errorMessage ? (
          <View style={[styles.syncOverlay, { backgroundColor: colors.canvas }]} pointerEvents="auto">
            <View style={[styles.syncCard, { backgroundColor: colors.card, borderColor: colors.hairline }]}>
              <Text style={[text.cardTitle, { color: colors.ink }]}>认证或同步未完成</Text>
              <Text style={[text.meta, { color: colors.secondary, textAlign: 'center', marginTop: space.xs }]}>
                {errorMessage}
              </Text>
              <View style={{ width: '100%', gap: space.sm, marginTop: space.lg }}>
                <PillButton label="重新加载页面" onPress={handleReload} />
                <PillButton label="返回" variant="soft" onPress={() => router.back()} />
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <View
        style={[
          styles.footerWrap,
          {
            backgroundColor: colors.canvas,
            borderTopColor: colors.hairline,
            paddingBottom: Math.max(insets.bottom, 10) + 4,
          },
        ]}
      >
        {onAcademicOrigin && phase === 'browsing' && !isClassroomBrowseMode ? (
          <PillButton label="一键同步课表与成绩" icon={RefreshCw} onPress={handleManualSync} />
        ) : null}
        <View style={styles.footer}>
          <ShieldCheck size={15} color={colors.success} strokeWidth={ICON_STROKE} />
          <Text style={[text.micro, { color: colors.secondary, flex: 1 }]}>
            仅访问学校官方 HTTPS 页面 · 密码不经过本应用
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  reloadBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webContainer: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    position: 'relative',
  },
  loadingBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    opacity: 0.85,
  },
  centerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  syncCard: {
    width: '100%',
    maxWidth: 320,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.xl,
    alignItems: 'center',
  },
  footerWrap: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
});
