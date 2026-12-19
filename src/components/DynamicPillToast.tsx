import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Check, Info, TriangleAlert, Zap, type LucideIcon } from 'lucide-react-native';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, motion, radius, text } from '@/theme/tokens';

export type ToastTone = 'success' | 'warning' | 'danger' | 'info' | 'ember';

export interface ToastOptions {
  title: string;
  detail?: string;
  tone?: ToastTone;
  /** Dwell time in ms (default 2800). */
  duration?: number;
}

interface ToastItem {
  id: number;
  title: string;
  detail?: string;
  tone: ToastTone;
  duration: number;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
  dismissToast: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const COLLAPSED_W = 96;
const COLLAPSED_H = 32;
const EXPANDED_H = 62;
const DEFAULT_DURATION = 2800;

function clamp01(value: number): number {
  'worklet';
  return Math.min(1, Math.max(0, value));
}

export interface DynamicPillToastProps {
  toast: ToastItem;
  onFinished: (id: number) => void;
}

/**
 * Dynamic-island style capsule notification: a compact ink pill springs open
 * into a banner with staggered content reveal and a quiet dwell meter.
 * Tap or flick upward to dismiss early.
 */
export function DynamicPillToast({ toast, onFinished }: DynamicPillToastProps) {
  const { colors, isDark } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const { width: windowWidth } = useWindowDimensions();
  const expandedW = Math.max(260, Math.min(windowWidth - 32, 430));

  const open = useSharedValue(0);
  const content = useSharedValue(0);
  const life = useSharedValue(1);
  const press = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragX = useSharedValue(0);

  const closingRef = useRef(false);
  const doneRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onFinished(toast.id);
  }, [onFinished, toast.id]);

  const dismiss = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    cancelAnimation(open);
    cancelAnimation(content);
    cancelAnimation(life);
    if (reduceMotion) {
      finish();
      return;
    }
    dragY.value = withTiming(-14, { duration: 160, easing: Easing.out(Easing.quad) });
    open.value = withSpring(0, motion.drop);
    content.value = withTiming(0, { duration: 110 });
    const timer = setTimeout(finish, 250);
    timersRef.current.push(timer);
  }, [content, dragY, finish, life, open, reduceMotion]);

  useEffect(() => {
    const dwell = Math.max(1200, toast.duration);
    if (reduceMotion) {
      open.value = 1;
      content.value = 1;
    } else {
      open.value = withSpring(1, motion.toast);
      content.value = withDelay(80, withSpring(1, motion.ui));
      life.value = withDelay(160, withTiming(0, { duration: dwell - 200, easing: Easing.linear }));
    }
    const auto = setTimeout(dismiss, dwell);
    const timers = timersRef.current;
    return () => {
      clearTimeout(auto);
      timers.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGestureEnd = useCallback(
    (translationX: number, translationY: number) => {
      const isTap = Math.hypot(translationX, translationY) < 8;
      if (isTap || translationY < -22) {
        // Reset drag offsets even under reduced motion before dismissing.
        dragX.value = 0;
        dragY.value = 0;
        press.value = 0;
        Haptics.selectionAsync().catch(() => {});
        dismiss();
      } else if (reduceMotion) {
        dragY.value = 0;
        dragX.value = 0;
        press.value = 0;
      } else {
        dragY.value = withSpring(0, motion.snap);
        dragX.value = withSpring(0, motion.snap);
        press.value = withSpring(0, motion.snap);
      }
    },
    [dismiss, dragX, dragY, press, reduceMotion],
  );

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .maxPointers(1)
        .onBegin(() => {
          'worklet';
          press.value = reduceMotion ? 1 : withSpring(1, motion.press);
        })
        .onUpdate((event) => {
          'worklet';
          dragX.value = (event.translationX / (1 + Math.abs(event.translationX) / 90)) * 0.4;
          const ty = event.translationY;
          dragY.value = ty < 0 ? ty / (1 + Math.abs(ty) / 110) : ty * 0.2;
        })
        .onFinalize((event) => {
          'worklet';
          press.value = reduceMotion ? 0 : withSpring(0, motion.press);
          runOnJS(handleGestureEnd)(event.translationX, event.translationY);
        }),
    [dragX, dragY, handleGestureEnd, press, reduceMotion],
  );

  const pillStyle = useAnimatedStyle(() => {
    const t = clamp01(open.value);
    const tSoft = Math.min(1.04, Math.max(0, open.value));
    const width = COLLAPSED_W + (expandedW - COLLAPSED_W) * tSoft;
    const height = COLLAPSED_H + (EXPANDED_H - COLLAPSED_H) * tSoft;
    return {
      width,
      height,
      borderRadius: height / 2,
      opacity: t,
      transform: [
        { translateX: dragX.value },
        { translateY: dragY.value - (1 - t) * 10 },
        { scale: 1 - 0.04 * press.value },
      ],
    };
  });

  const bannerStyle = useAnimatedStyle(() => ({
    opacity: clamp01(content.value),
    transform: [{ translateX: (1 - content.value) * 16 }, { scale: 0.94 + 0.06 * content.value }],
  }));

  const meterStyle = useAnimatedStyle(() => ({
    width: Math.max(4, (expandedW - 30) * clamp01(life.value)),
    opacity: clamp01(content.value) * 0.55,
  }));

  const toneColor =
    toast.tone === 'success'
      ? colors.success
      : toast.tone === 'warning'
        ? colors.warning
        : toast.tone === 'danger'
          ? colors.danger
          : toast.tone === 'ember'
            ? colors.ember
            : colors.onInk;

  const Glyph: LucideIcon =
    toast.tone === 'success' ? Check : toast.tone === 'ember' ? Zap : toast.tone === 'info' ? Info : TriangleAlert;

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        collapsable={false}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={toast.detail ? `${toast.title}，${toast.detail}` : toast.title}
        style={[
          styles.pill,
          {
            backgroundColor: colors.ink,
            shadowColor: colors.shadow,
            shadowOpacity: isDark ? 0.5 : 0.22,
          },
          pillStyle,
        ]}
      >
        <Animated.View style={[styles.banner, { width: expandedW }, bannerStyle]} pointerEvents="none">
          <View style={[styles.glyph, { backgroundColor: `${toneColor}26` }]}>
            <Glyph size={17} color={toneColor} strokeWidth={ICON_STROKE} />
          </View>
          <View style={styles.textCol}>
            <Text numberOfLines={1} style={[text.metaStrong, { color: colors.onInk, fontSize: 14.5, lineHeight: 19 }]}>
              {toast.title}
            </Text>
            {toast.detail ? (
              <Text numberOfLines={1} style={[text.meta, { color: colors.onInk, opacity: 0.7, fontSize: 12, lineHeight: 16 }]}>
                {toast.detail}
              </Text>
            ) : null}
          </View>
        </Animated.View>
        <View style={[styles.meterTrack, { backgroundColor: colors.chip }]} pointerEvents="none">
          <Animated.View style={[styles.meterFill, { backgroundColor: colors.ink }, meterStyle]} />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

/** Global toast host: place once near the root, above the navigator. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<ToastItem | null>(null);
  const currentRef = useRef<ToastItem | null>(null);
  const queueRef = useRef<ToastItem[]>([]);
  const idRef = useRef(1);

  const setCurrentBoth = useCallback((item: ToastItem | null) => {
    currentRef.current = item;
    setCurrent(item);
  }, []);

  const showToast = useCallback(
    (options: ToastOptions) => {
      const item: ToastItem = {
        id: idRef.current++,
        title: options.title,
        detail: options.detail,
        tone: options.tone ?? 'info',
        duration: options.duration ?? DEFAULT_DURATION,
      };
      if (currentRef.current) {
        queueRef.current = [...queueRef.current.slice(-2), item];
        return;
      }
      setCurrentBoth(item);
    },
    [setCurrentBoth],
  );

  const advance = useCallback(
    (finishedId: number) => {
      if (currentRef.current?.id !== finishedId) return;
      const next = queueRef.current.shift() ?? null;
      setCurrentBoth(next);
    },
    [setCurrentBoth],
  );

  const dismissToast = useCallback(() => {
    const active = currentRef.current;
    if (!active) return;
    const next = queueRef.current.shift() ?? null;
    setCurrentBoth(next);
  }, [setCurrentBoth]);

  const value = useMemo<ToastContextValue>(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      <View style={styles.providerRoot}>
        {children}
        {current ? (
          <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + 8 }]}>
            <DynamicPillToast key={current.id} toast={current} onFinished={advance} />
          </View>
        ) : null}
      </View>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

const styles = StyleSheet.create({
  providerRoot: {
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 300,
    elevation: 24,
  },
  pill: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  banner: {
    height: EXPANDED_H,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  glyph: {
    width: 34,
    height: 34,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    justifyContent: 'center',
    gap: 1,
  },
  meterTrack: {
    position: 'absolute',
    left: 15,
    right: 15,
    bottom: 6,
    height: 2,
    borderRadius: 1,
    overflow: 'hidden',
  },
  meterFill: {
    height: 2,
    borderRadius: 1,
  },
});

export default DynamicPillToast;
