import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, motion, radius, space, text } from '@/theme/tokens';
import { GlassBackdrop } from './GlassBackdrop';

export interface SpringBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  /** Fractions of the available height, ascending, e.g. [0.55, 0.92]. */
  detents?: number[];
  initialDetent?: number;
  scrollable?: boolean;
  footer?: React.ReactNode;
}

/**
 * Damped multi-detent bottom sheet (Modal based so it always floats above the
 * floating tab dock). The sheet's actual layout height follows the active
 * detent (rubber-banded during drag, velocity-projected spring snap between
 * detents; pull down to dismiss), so header, content and footer buttons are
 * always visible inside the sheet at every detent.
 *
 * Wrapped in GestureHandlerRootView because RN Modals render in a separate
 * native window outside the app-root gesture handler view.
 */
export function SpringBottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  detents = [0.55, 0.92],
  initialDetent = 0,
  scrollable = true,
  footer,
}: SpringBottomSheetProps) {
  const { colors, shadows, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotionSafe();

  const [mounted, setMounted] = useState(visible);
  const [androidKbHeight, setAndroidKbHeight] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setAndroidKbHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const maxHeight = Math.max(320, Math.round(windowHeight - insets.top - 12));
  const detentKey = detents.join(',');
  const detentHeights = useMemo(() => {
    const list = detentKey
      .split(',')
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0 && value <= 1)
      .map((fraction) => Math.round(fraction * maxHeight));
    const sorted = [...new Set(list.length ? list : [0.55, 0.92])].sort((a, b) => a - b);
    return sorted.length ? sorted : [Math.round(0.55 * maxHeight)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detentKey, maxHeight]);

  const minHeight = detentHeights[0];
  const topHeight = detentHeights[detentHeights.length - 1];
  const liftSpan = Math.max(1, topHeight - minHeight);

  const height = useSharedValue(0);
  const startHeight = useSharedValue(0);
  const grab = useSharedValue(0);
  const detentIndex = useRef(0);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const clampDetent = useCallback(
    (index: number) => Math.min(detentHeights.length - 1, Math.max(0, index)),
    [detentHeights.length],
  );

  const requestClose = useCallback(() => {
    onCloseRef.current();
  }, []);

  const settleHaptic = useCallback((index: number) => {
    detentIndex.current = index;
    Haptics.selectionAsync().catch(() => {});
  }, []);

  const cycleDetent = useCallback(() => {
    if (detentHeights.length < 2) return;
    const next = (detentIndex.current + 1) % detentHeights.length;
    detentIndex.current = next;
    const target = detentHeights[next];
    height.value = reduceMotion ? target : withSpring(target, motion.snap);
    Haptics.selectionAsync().catch(() => {});
  }, [detentHeights, height, reduceMotion]);

  // Mount / unmount choreography
  useEffect(() => {
    if (visible) {
      detentIndex.current = clampDetent(initialDetent);
      setMounted(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      const target = detentHeights[clampDetent(initialDetent)];
      cancelAnimation(height);
      if (reduceMotion) height.value = target;
      else height.value = withSpring(target, motion.snap);
    } else {
      cancelAnimation(height);
      if (reduceMotion) {
        height.value = 0;
        setMounted(false);
      } else {
        height.value = withTiming(0, { duration: 190 }, (finished) => {
          'worklet';
          if (finished) runOnJS(setMounted)(false);
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, visible, detentKey, maxHeight, reduceMotion]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(4)
        .onStart(() => {
          'worklet';
          cancelAnimation(height);
          startHeight.value = height.value;
          grab.value = reduceMotion ? 1 : withSpring(1, motion.press);
        })
        .onUpdate((event) => {
          'worklet';
          const raw = startHeight.value - event.translationY;
          const topLimit = detentHeights[detentHeights.length - 1];
          let value = raw;
          if (raw > topLimit) value = topLimit + (raw - topLimit) * 0.2;
          if (raw < 0) value = raw * 0.25;
          height.value = Math.min(topLimit + 36, value);
        })
        .onEnd((event) => {
          'worklet';
          const projected = startHeight.value - (event.translationY + 0.2 * event.velocityY);
          const bottom = detentHeights[0];
          if (projected < bottom * 0.55 || (event.velocityY > 1100 && startHeight.value <= bottom + 28)) {
            height.value = reduceMotion ? 0 : withSpring(0, motion.drop);
            grab.value = reduceMotion ? 0 : withSpring(0, motion.drop);
            runOnJS(requestClose)();
            return;
          }
          let index = 0;
          let best = Number.MAX_VALUE;
          for (let i = 0; i < detentHeights.length; i += 1) {
            const distance = Math.abs(detentHeights[i] - projected);
            if (distance < best) {
              best = distance;
              index = i;
            }
          }
          height.value = reduceMotion ? detentHeights[index] : withSpring(detentHeights[index], motion.snap);
          grab.value = reduceMotion ? 0 : withSpring(0, motion.snap);
          runOnJS(settleHaptic)(index);
        })
        .onFinalize(() => {
          'worklet';
          grab.value = reduceMotion ? 0 : withSpring(0, motion.snap);
        }),
    [detentHeights, grab, height, reduceMotion, requestClose, settleHaptic, startHeight],
  );

  const progress = useDerivedValue(() => {
    'worklet';
    return Math.min(1, Math.max(0, height.value / Math.max(1, topHeight)));
  });

  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  // The sheet's own height IS the active detent — anchored to the bottom, so
  // the footer is never translated off-screen at lower detents.
  const sheetStyle = useAnimatedStyle(() => ({
    height: Math.max(0, height.value),
  }));

  const wrapStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: 1 + 0.14 * grab.value }] }));
  const leftBarStyle = useAnimatedStyle(() => {
    const lift = Math.min(1, Math.max(0, (height.value - minHeight) / liftSpan));
    const bend = 3.2 * lift;
    return {
      backgroundColor: interpolateColor(Math.min(1, Math.max(0, grab.value)), [0, 1], [colors.tertiary, colors.secondary]),
      transform: [{ rotate: `${Math.atan2(bend, 15.5)}rad` }],
    };
  });
  const rightBarStyle = useAnimatedStyle(() => {
    const lift = Math.min(1, Math.max(0, (height.value - minHeight) / liftSpan));
    const bend = 3.2 * lift;
    return {
      backgroundColor: interpolateColor(Math.min(1, Math.max(0, grab.value)), [0, 1], [colors.tertiary, colors.secondary]),
      transform: [{ rotate: `${-Math.atan2(bend, 15.5)}rad` }],
    };
  });

  if (!mounted) return null;

  const bottomPad = Math.max(insets.bottom, space.md) + 4;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={requestClose}>
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.root}>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrimStyle]} />
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel="关闭弹层"
          />
          <KeyboardAvoidingView
            pointerEvents="box-none"
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            enabled={Platform.OS === 'ios'}
            keyboardVerticalOffset={0}
            style={[styles.kav, Platform.OS === 'android' && androidKbHeight > 0 ? { paddingBottom: androidKbHeight } : null]}
          >
            <Animated.View
              style={[
                styles.sheetOuter,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.hairline,
                  shadowColor: colors.shadow,
                  maxHeight:
                    Platform.OS === 'android' && androidKbHeight > 0
                      ? Math.max(220, windowHeight - insets.top - androidKbHeight - 16)
                      : undefined,
                },
                shadows.sheet,
                sheetStyle,
              ]}
            >
              <View style={[styles.sheetInner, { backgroundColor: colors.card, borderColor: colors.hairline }]}>
                <GestureDetector gesture={pan}>
                  <View collapsable={false}>
                    <Pressable
                      onPress={cycleDetent}
                      style={styles.handleZone}
                      accessibilityRole="adjustable"
                      accessibilityLabel="拖动调整抽屉高度"
                    >
                      <GlassBackdrop
                        intensity={isDark ? 24 : 32}
                        style={[styles.handleGlass, { backgroundColor: colors.chip, borderColor: colors.glassEdge }]}
                      />
                      <Animated.View style={[styles.grabber, wrapStyle]} pointerEvents="none">
                        <Animated.View style={[styles.grabBar, styles.grabLeft, leftBarStyle]} />
                        <Animated.View style={[styles.grabBar, styles.grabRight, rightBarStyle]} />
                      </Animated.View>
                    </Pressable>

                    {title ? (
                      <View style={styles.header}>
                        <View style={styles.headerText}>
                          <Text style={[text.section, { color: colors.ink }]} numberOfLines={2}>
                            {title}
                          </Text>
                          {subtitle ? (
                            <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={2}>
                              {subtitle}
                            </Text>
                          ) : null}
                        </View>
                        <Pressable
                          onPress={requestClose}
                          hitSlop={2}
                          style={[styles.closeBtn, { backgroundColor: colors.chip }]}
                          accessibilityRole="button"
                          accessibilityLabel="关闭"
                        >
                          <X size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </GestureDetector>

                {scrollable ? (
                  <ScrollView
                    style={styles.flex}
                    contentContainerStyle={{
                      paddingHorizontal: space.gutter,
                      paddingTop: space.xs,
                      paddingBottom: footer ? space.lg : bottomPad + space.md,
                    }}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                  >
                    {children}
                  </ScrollView>
                ) : (
                  <View
                    style={[
                      styles.flex,
                      {
                        paddingHorizontal: space.gutter,
                        paddingTop: space.xs,
                        paddingBottom: footer ? space.lg : bottomPad + space.md,
                      },
                    ]}
                  >
                    {children}
                  </View>
                )}

                {footer ? (
                  <View
                    style={[
                      styles.footer,
                      { borderTopColor: colors.hairline, paddingBottom: bottomPad, backgroundColor: colors.card },
                    ]}
                  >
                    {footer}
                  </View>
                ) : null}
              </View>
            </Animated.View>
          </KeyboardAvoidingView>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  kav: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetOuter: {
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sheetInner: {
    flex: 1,
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    overflow: 'hidden',
  },
  flex: {
    flex: 1,
  },
  handleZone: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleGlass: {
    position: 'absolute',
    width: 78,
    height: 26,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  grabber: {
    width: 36,
    height: 8,
  },
  grabBar: {
    position: 'absolute',
    top: 1.5,
    width: 20.5,
    height: 5,
    borderRadius: 2.5,
  },
  grabLeft: {
    left: 0,
  },
  grabRight: {
    left: 15.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.gutter,
    paddingTop: 2,
    paddingBottom: space.sm,
  },
  headerText: {
    flex: 1,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.gutter,
    paddingTop: space.md,
  },
});

export default SpringBottomSheet;
