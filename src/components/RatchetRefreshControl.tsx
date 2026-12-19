import React, { useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { RefreshCw } from 'lucide-react-native';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, motion, radius, space, text } from '@/theme/tokens';

interface RatchetRefreshControlProps {
  refreshing: boolean;
  onRefresh: () => void | Promise<void>;
  /** Label for the full pill variant (default "刷新"). */
  label?: string;
  /** Icon-only 44pt circle (header action). */
  compact?: boolean;
  disabled?: boolean;
  tone?: 'ink' | 'soft';
  style?: StyleProp<ViewStyle>;
}

/**
 * DawnUI "Ratchet Refresh": every pull advances one click of the ratchet with a
 * crisp medium impact, light press feedback while held, and a steady spin while
 * the refresh promise is running. Reduced-motion users get an instant state swap.
 */
export function RatchetRefreshControl({
  refreshing,
  onRefresh,
  label = '刷新',
  compact = false,
  disabled = false,
  tone = 'soft',
  style,
}: RatchetRefreshControlProps) {
  const { colors, isDark } = useTheme();
  const reduceMotion = useReducedMotionSafe();

  const spin = useSharedValue(0);
  const ratchet = useSharedValue(0);
  const press = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(spin);
    if (refreshing && !reduceMotion) {
      spin.value = 0;
      spin.value = withRepeat(withTiming(1, { duration: 860, easing: Easing.linear }), -1, false);
    } else {
      spin.value = 0;
    }
    return () => {
      cancelAnimation(spin);
    };
  }, [refreshing, reduceMotion, spin]);

  const trigger = useCallback(() => {
    if (disabled || refreshing) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (!reduceMotion) {
      ratchet.value = withSpring(ratchet.value + 45, motion.track);
    }
    try {
      const result = onRefresh();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Callers surface errors through toasts.
    }
  }, [disabled, onRefresh, ratchet, reduceMotion, refreshing]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${spin.value * 360 + ratchet.value}deg` },
      { scale: 1 - 0.1 * press.value },
    ],
  }));

  const onPressIn = () => {
    press.value = reduceMotion ? 1 : withSpring(1, motion.press);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };
  const onPressOut = () => {
    press.value = reduceMotion ? 0 : withSpring(0, motion.snap);
  };

  const iconColor = tone === 'ink' ? colors.onInk : colors.ink;
  const labelText = refreshing ? (compact ? label : '同步中…') : label;
  const a11yLabel = refreshing ? `${labelText}，正在刷新` : labelText;

  if (compact) {
    return (
      <Pressable
        onPress={trigger}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ busy: refreshing, disabled }}
        style={[
          styles.circle,
          {
            backgroundColor: tone === 'ink' ? colors.ink : colors.card,
            borderColor: colors.hairline,
            shadowColor: colors.shadow,
            shadowOpacity: isDark ? 0.35 : 0.08,
          },
          { opacity: disabled ? 0.45 : 1 },
          style,
        ]}
      >
        <Animated.View style={iconStyle}>
          <RefreshCw size={19} color={iconColor} strokeWidth={ICON_STROKE} />
        </Animated.View>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={trigger}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityState={{ busy: refreshing, disabled }}
      style={[
        styles.pill,
        {
          backgroundColor: tone === 'ink' ? colors.ink : colors.card,
          borderColor: colors.hairline,
          shadowColor: colors.shadow,
          shadowOpacity: isDark ? 0.35 : 0.08,
        },
        { opacity: disabled ? 0.45 : refreshing ? 0.82 : 1 },
        style,
      ]}
    >
      <Animated.View style={iconStyle}>
        <RefreshCw size={17} color={iconColor} strokeWidth={ICON_STROKE} />
      </Animated.View>
      <Text style={[text.label, { color: iconColor }]} numberOfLines={1}>
        {labelText}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  circle: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  pill: {
    height: 46,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
});

export default RatchetRefreshControl;
