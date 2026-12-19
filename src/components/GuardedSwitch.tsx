import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, motion, radius, space, text } from '@/theme/tokens';

interface GuardedSwitchProps {
  title: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  /** When ON, turning the switch OFF needs a second confirming tap. */
  guardOff?: boolean;
  guardHint?: string;
  disabled?: boolean;
  icon?: LucideIcon;
  style?: StyleProp<ViewStyle>;
}

/**
 * DawnUI-inspired guarded switch: an elastic ink pill with tactile feedback.
 * Guarded toggles (e.g. disabling the WiFi-only gate) arm on the first tap and
 * commit only on the second tap within the guard window, preventing mis-taps.
 */
export function GuardedSwitch({
  title,
  hint,
  value,
  onValueChange,
  guardOff = false,
  guardHint = '再点一次确认关闭',
  disabled = false,
  icon: Icon,
  style,
}: GuardedSwitchProps) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const progress = useSharedValue(value ? 1 : 0);
  const arm = useSharedValue(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const disarm = useCallback(() => {
    clearTimer();
    setArmed(false);
  }, [clearTimer]);

  useEffect(() => {
    disarm();
  }, [value, disarm]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = value ? 1 : 0;
      arm.value = armed ? 1 : 0;
      return;
    }
    progress.value = withSpring(value ? 1 : 0, motion.track);
    arm.value = withSpring(armed ? 1 : 0, motion.press);
  }, [value, armed, reduceMotion, progress, arm]);

  const handlePress = () => {
    if (disabled) return;
    if (guardOff && value && !armed) {
      setArmed(true);
      clearTimer();
      timerRef.current = setTimeout(() => {
        setArmed(false);
        timerRef.current = null;
      }, 2400);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      return;
    }
    disarm();
    Haptics.selectionAsync().catch(() => {});
    onValueChange(!value);
  };

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [colors.chip, colors.ink]),
    borderColor: armed ? colors.warning : colors.hairline,
  }));

  const knobStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.value * 20 * (1 - 0.5 * arm.value) },
      { scaleX: 1 + 0.18 * arm.value },
    ],
    backgroundColor: interpolateColor(arm.value, [0, 1], [colors.card, colors.warning]),
  }));

  const hintColor = armed ? colors.warning : colors.secondary;

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityState={{ checked: value, disabled }}
      style={({ pressed }) => [
        styles.row,
        { opacity: disabled ? 0.45 : pressed ? 0.9 : 1 },
        style,
      ]}
    >
      {Icon ? (
        <View style={[styles.iconBubble, { backgroundColor: colors.chip }]}>
          <Icon size={18} color={colors.secondary} strokeWidth={ICON_STROKE} />
        </View>
      ) : null}
      <View style={styles.textCol}>
        <Text style={[text.bodyStrong, { color: colors.ink }]} numberOfLines={2}>
          {title}
        </Text>
        {armed ? (
          <Text style={[text.meta, { color: hintColor }]} numberOfLines={2}>
            {guardHint}
          </Text>
        ) : hint ? (
          <Text style={[text.meta, { color: colors.secondary }]} numberOfLines={2}>
            {hint}
          </Text>
        ) : null}
      </View>
      <View style={styles.trackHit}>
        <Animated.View style={[styles.track, trackStyle]}>
          <Animated.View style={[styles.knob, { shadowColor: colors.shadow }, knobStyle]} />
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  iconBubble: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  trackHit: {
    minWidth: 50,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  track: {
    width: 50,
    height: 30,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
    justifyContent: 'center',
  },
  knob: {
    width: 24,
    height: 24,
    borderRadius: radius.full,
    shadowOpacity: 0.18,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
});

export default GuardedSwitch;
