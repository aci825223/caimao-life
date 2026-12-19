import React, { useEffect, useRef } from 'react';
import { View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { motion } from '@/theme/tokens';

interface RollingFigureProps {
  /** Text to display — digits are best, e.g. "42.8", "3.74", "第 14 周". */
  text: string;
  style?: StyleProp<TextStyle>;
  align?: 'left' | 'center' | 'right';
  /** Vertical travel distance in points (default 12). */
  dy?: number;
  numberOfLines?: number;
  accessibilityLabel?: string;
}

/**
 * Smooth rolling figure transition for balance / GPA / counts.
 * Two-slot drum style transition: the incoming value rises from below while
 * the old one lifts away above. Static when the user prefers reduced motion.
 * Always pair with `fontVariant: ['tabular-nums']` (already set by the caller's
 * serif token styles).
 */
export function RollingFigure({
  text,
  style,
  align = 'left',
  dy = 12,
  numberOfLines = 1,
  accessibilityLabel,
}: RollingFigureProps) {
  // Slot bookkeeping lives in a ref: the incoming text is always written into
  // the currently hidden slot so there is never a flash of the wrong value.
  const bookRef = useRef({ texts: [text, ''] as [string, string], front: 0 });
  const book = bookRef.current;
  if (book.texts[book.front] !== text) {
    const nextFront = 1 - book.front;
    book.texts[nextFront] = text;
    book.front = nextFront;
  }
  const front = book.front;

  // 0 = hidden below, 1 = resting visible, 2 = hidden above
  const slotA = useSharedValue(1);
  const slotB = useSharedValue(2);
  const first = useRef(true);
  const reduceMotion = useReducedMotionSafe();

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const incoming = front === 0 ? slotA : slotB;
    const outgoing = front === 0 ? slotB : slotA;
    cancelAnimation(incoming);
    cancelAnimation(outgoing);

    if (reduceMotion) {
      incoming.value = 1;
      outgoing.value = 2;
      return;
    }

    incoming.value = 0;
    incoming.value = withSpring(1, motion.roll);
    outgoing.value = withTiming(2, { duration: 240, easing: Easing.out(Easing.cubic) });
  }, [front, reduceMotion, slotA, slotB]);

  const styleA = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.min(1, Math.abs(slotA.value - 1))),
    transform: [{ translateY: (1 - slotA.value) * dy }],
  }));
  const styleB = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.min(1, Math.abs(slotB.value - 1))),
    transform: [{ translateY: (1 - slotB.value) * dy }],
  }));

  const alignSelf = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start';

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel ?? text}
      style={{ alignSelf }}
    >
      {/* Invisible measurer keeps the intrinsic width of the current value. */}
      <Animated.Text style={[style, { opacity: 0 }]} numberOfLines={numberOfLines} importantForAccessibility="no">
        {text}
      </Animated.Text>
      <Animated.Text
        pointerEvents="none"
        style={[{ position: 'absolute', left: 0, top: 0, right: 0, textAlign: align }, style, styleA]}
        numberOfLines={numberOfLines}
        importantForAccessibility="no"
      >
        {book.texts[0]}
      </Animated.Text>
      <Animated.Text
        pointerEvents="none"
        style={[{ position: 'absolute', left: 0, top: 0, right: 0, textAlign: align }, style, styleB]}
        numberOfLines={numberOfLines}
        importantForAccessibility="no"
      >
        {book.texts[1]}
      </Animated.Text>
    </View>
  );
}

export default RollingFigure;
