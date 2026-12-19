import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { motion, radius, text } from '@/theme/tokens';
import { parseDateKey } from '@/utils/date';
import type { ElectricityDay } from '@/services/types';

interface EnergyRulerChartProps {
  /** Oldest → newest days (the last entry is today). */
  data: ElectricityDay[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  plotHeight?: number;
  style?: StyleProp<ViewStyle>;
}

const BUBBLE_ZONE = 30;
const AXIS_ZONE = 20;
const BUBBLE_WIDTH = 124;

interface BarProps {
  ratio: number;
  selected: boolean;
  delay: number;
  width: number;
  slot: number;
  plotHeight: number;
  reduceMotion: boolean;
}

function RulerBar({ ratio, selected, delay, width, slot, plotHeight, reduceMotion }: BarProps) {
  const { colors } = useTheme();
  const grow = useSharedValue(reduceMotion ? 1 : 0);
  const on = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      grow.value = 1;
      return;
    }
    grow.value = 0;
    grow.value = withDelay(delay, withSpring(1, motion.bar));
  }, [delay, grow, ratio, reduceMotion]);

  useEffect(() => {
    on.value = reduceMotion ? (selected ? 1 : 0) : withSpring(selected ? 1 : 0, motion.ui);
  }, [on, reduceMotion, selected]);

  const barStyle = useAnimatedStyle(() => {
    const h = Math.max(5, ratio * plotHeight * grow.value);
    return {
      height: h,
      backgroundColor: interpolateColor(on.value, [0, 1], [colors.tick, colors.ember]),
      transform: [{ scaleX: 1 + 0.14 * on.value }],
      shadowColor: colors.ember,
      shadowOpacity: 0.35 * on.value,
      shadowRadius: 6 * on.value,
      shadowOffset: { width: 0, height: 0 },
    };
  });

  return (
    <View style={[styles.barCell, { width: slot, height: plotHeight }]}>
      <Animated.View
        style={[
          styles.bar,
          { width, borderRadius: width / 2, bottom: 0 },
          barStyle,
        ]}
      />
    </View>
  );
}

/**
 * 14-day dorm electricity ruler: each day is a slim rounded ruler tick that
 * springs up on mount. Tap or drag horizontally to scrub; the selected day is
 * highlighted in Ember with a floating value pill and a light haptic tick.
 */
export function EnergyRulerChart({
  data,
  selectedIndex,
  onSelect,
  plotHeight = 88,
  style,
}: EnergyRulerChartProps) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const [width, setWidth] = useState(0);

  const count = data.length;
  const safeIndex = Math.min(Math.max(0, selectedIndex), Math.max(0, count - 1));
  const maxKwh = Math.max(0.1, ...data.map((d) => d.kwh));
  const slot = count > 0 ? width / count : 0;
  const barWidth = Math.max(5, Math.min(8, slot * 0.36));

  const selectedRef = useRef(safeIndex);
  selectedRef.current = safeIndex;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const scrubTo = useCallback((index: number) => {
    if (index === selectedRef.current) return;
    selectedRef.current = index;
    Haptics.selectionAsync().catch(() => {});
    onSelectRef.current(index);
  }, []);

  const lastIndex = useSharedValue(-1);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .maxDistance(10)
      .maxDuration(350)
      .onEnd((event) => {
        'worklet';
        if (slot <= 0 || count <= 0) return;
        const idx = Math.min(count - 1, Math.max(0, Math.floor(event.x / slot)));
        runOnJS(scrubTo)(idx);
      });
    const pan = Gesture.Pan()
      .maxPointers(1)
      // Only claim clearly horizontal drags; vertical movement fails the pan
      // immediately so the parent ScrollView keeps scrolling.
      .activeOffsetX([-8, 8])
      .failOffsetY([-10, 10])
      .onStart((event) => {
        'worklet';
        if (slot <= 0 || count <= 0) return;
        const idx = Math.min(count - 1, Math.max(0, Math.floor(event.x / slot)));
        lastIndex.value = idx;
        runOnJS(scrubTo)(idx);
      })
      .onUpdate((event) => {
        'worklet';
        if (slot <= 0 || count <= 0) return;
        const idx = Math.min(count - 1, Math.max(0, Math.floor(event.x / slot)));
        if (idx !== lastIndex.value) {
          lastIndex.value = idx;
          runOnJS(scrubTo)(idx);
        }
      })
      .onFinalize(() => {
        'worklet';
        lastIndex.value = -1;
      });
    return Gesture.Simultaneous(tap, pan);
  }, [count, lastIndex, scrubTo, slot]);

  const selPos = useSharedValue(safeIndex);
  useEffect(() => {
    selPos.value = reduceMotion ? safeIndex : withSpring(safeIndex, motion.ui);
  }, [reduceMotion, safeIndex, selPos]);

  const bubbleStyle = useAnimatedStyle(() => {
    const raw = slot * (selPos.value + 0.5) - BUBBLE_WIDTH / 2;
    const clamped = Math.min(Math.max(0, width - BUBBLE_WIDTH), Math.max(0, raw));
    return { transform: [{ translateX: clamped }] };
  });

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - width) > 0.5) setWidth(next);
  };

  const chartHeight = BUBBLE_ZONE + plotHeight + AXIS_ZONE;
  const selectedDay = data[safeIndex];

  const handleAccessibility = (direction: 'increment' | 'decrement') => {
    const next = Math.min(count - 1, Math.max(0, safeIndex + (direction === 'increment' ? 1 : -1)));
    if (next !== safeIndex) {
      Haptics.selectionAsync().catch(() => {});
      onSelect(next);
    }
  };

  return (
    <View style={style}>
      <View
        style={{ height: chartHeight }}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="近 14 天每日用电量"
        accessibilityValue={{
          text: selectedDay ? `${selectedDay.date} 用电 ${selectedDay.kwh.toFixed(1)} 度` : '暂无数据',
        }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'increment') handleAccessibility('increment');
          if (event.nativeEvent.actionName === 'decrement') handleAccessibility('decrement');
        }}
      >
        {width > 0 && count > 0 ? (
          <>
            {/* Floating value bubble */}
            <Animated.View pointerEvents="none" style={[styles.bubbleWrap, { width: BUBBLE_WIDTH }, bubbleStyle]}>
              <View style={[styles.bubble, { backgroundColor: colors.ink, shadowColor: colors.shadow }]}>
                <Text style={[text.metaStrong, { color: colors.onInk, fontSize: 12.5, fontVariant: ['tabular-nums'] }]}>
                  {selectedDay ? `${selectedDay.kwh.toFixed(1)} kWh` : '—'}
                </Text>
              </View>
              <View style={[styles.bubbleTail, { backgroundColor: colors.ink }]} />
            </Animated.View>

            {/* Plot + scrub surface */}
            <GestureDetector gesture={gesture}>
              <View collapsable={false} style={[styles.plot, { top: BUBBLE_ZONE, height: plotHeight }]}>
                <View style={[styles.baseline, { backgroundColor: colors.hairline }]} pointerEvents="none" />
                {data.map((day, index) => (
                  <RulerBar
                    key={`${day.date}-${index}`}
                    ratio={Math.min(1, day.kwh / maxKwh)}
                    selected={index === safeIndex}
                    delay={index * 24}
                    width={barWidth}
                    slot={slot}
                    plotHeight={plotHeight}
                    reduceMotion={reduceMotion}
                  />
                ))}
              </View>
            </GestureDetector>

            {/* Day-of-month axis */}
            <View pointerEvents="none" style={[styles.axis, { top: BUBBLE_ZONE + plotHeight + 6, height: AXIS_ZONE }]}>
              {data.map((day, index) => {
                const isSelected = index === safeIndex;
                const isToday = index === count - 1;
                return (
                  <View key={`${day.date}-axis-${index}`} style={{ width: slot, alignItems: 'center' }}>
                    <Text
                      style={[
                        text.micro,
                        {
                          fontSize: 10,
                          lineHeight: 14,
                          color: isSelected ? colors.ink : isToday ? colors.secondary : colors.tertiary,
                          fontWeight: isSelected || isToday ? '700' : '500',
                          fontVariant: ['tabular-nums'],
                        },
                      ]}
                    >
                      {parseDateKey(day.date).getDate()}
                    </Text>
                  </View>
                );
              })}
            </View>
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubbleWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
  },
  bubble: {
    height: 25,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  bubbleTail: {
    width: 7,
    height: 7,
    marginTop: -4,
    transform: [{ rotate: '45deg' }],
    borderRadius: 1.5,
  },
  plot: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  baseline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 1,
  },
  barCell: {
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  bar: {
    position: 'absolute',
  },
  axis: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
});

export default EnergyRulerChart;
