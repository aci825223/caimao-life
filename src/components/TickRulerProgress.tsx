import React, { useEffect, useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { motion, space, text } from '@/theme/tokens';

interface TickRulerProgressProps {
  /** 0..1 progress. */
  progress: number;
  /** Number of 1pt ruler ticks. */
  ticks?: number;
  /** Height of the tick field (default 24). */
  tickHeight?: number;
  label?: string;
  valueText?: string;
  startLabel?: string;
  endLabel?: string;
  caretTone?: 'ember' | 'ink';
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
}

/**
 * Dawn Chapter page ruler: fine 1pt ticks, read ticks tinted Tick-Read and an
 * Ember caret marking "where you are". Replaces decorative progress rings.
 */
export function TickRulerProgress({
  progress,
  ticks = 44,
  tickHeight = 24,
  label,
  valueText,
  startLabel,
  endLabel,
  caretTone = 'ember',
  style,
  labelStyle,
}: TickRulerProgressProps) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const [width, setWidth] = useState(0);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const animated = useSharedValue(clamped);
  const caretOpacity = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      animated.value = clamped;
      caretOpacity.value = 1;
      return;
    }
    animated.value = withSpring(clamped, motion.ui);
    caretOpacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) });
  }, [clamped, reduceMotion, animated, caretOpacity]);

  const count = Math.max(2, Math.floor(ticks));
  const safeWidth = Math.max(1, width);

  const tickLines = useMemo(() => {
    const spacing = safeWidth / (count - 1);
    return Array.from({ length: count }, (_, i) => {
      const x = Math.min(safeWidth - 0.75, Math.max(0.75, i * spacing));
      const major = i % 5 === 0 || i === count - 1;
      const height = major ? tickHeight : tickHeight * 0.46;
      return { x, y1: tickHeight - height, y2: tickHeight, major, key: i };
    });
  }, [count, safeWidth, tickHeight]);

  const readMaskStyle = useAnimatedStyle(() => ({
    width: Math.max(0, animated.value * safeWidth),
  }));

  const caretStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: animated.value * Math.max(0, safeWidth - 2) }],
    opacity: caretOpacity.value,
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - width) > 0.5) setWidth(next);
  };

  const caretColor = caretTone === 'ink' ? colors.ink : colors.ember;

  const renderTicks = (stroke: string) => (
    <Svg width={safeWidth} height={tickHeight}>
      {tickLines.map((t) => (
        <Line
          key={t.key}
          x1={t.x}
          x2={t.x}
          y1={t.y1}
          y2={t.y2}
          stroke={stroke}
          strokeWidth={t.major ? 1.4 : 1}
          strokeLinecap="round"
        />
      ))}
    </Svg>
  );

  return (
    <View
      style={style}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? '进度'}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
    >
      <View style={{ height: tickHeight + 4 }} onLayout={onLayout}>
        {width > 0 ? (
          <>
            <View style={StyleSheet.absoluteFill}>{renderTicks(colors.tick)}</View>
            <Animated.View style={[styles.readClip, { height: tickHeight + 4 }, readMaskStyle]}>
              {renderTicks(colors.tickRead)}
            </Animated.View>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.caret,
                { height: tickHeight + 6, backgroundColor: caretColor },
                caretStyle,
              ]}
            />
          </>
        ) : null}
      </View>

      {label || valueText ? (
        <View style={styles.labelRow}>
          {label ? <Text style={[text.meta, { color: colors.secondary }, labelStyle]}>{label}</Text> : <View />}
          {valueText ? (
            <Text style={[text.metaStrong, { color: colors.ink, fontVariant: ['tabular-nums'] }, labelStyle]}>
              {valueText}
            </Text>
          ) : null}
        </View>
      ) : null}

      {startLabel || endLabel ? (
        <View style={styles.edgeRow}>
          <Text style={[text.micro, { color: colors.tertiary }]}>{startLabel ?? ''}</Text>
          <Text style={[text.micro, { color: colors.tertiary }]}>{endLabel ?? ''}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  readClip: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
  },
  caret: {
    position: 'absolute',
    left: 0,
    top: -3,
    width: 2,
    borderRadius: 1,
  },
  labelRow: {
    marginTop: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  edgeRow: {
    marginTop: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});

export default TickRulerProgress;
