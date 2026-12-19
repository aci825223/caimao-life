import React, { useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeContext';

interface DawnHazeProps {
  /** Height of the haze field in points (default 300). */
  height?: number;
  /** 0..1 veil strength (default 1). */
  intensity?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Dawn Chapter hero atmosphere: three very large, heavily blurred discs of
 * peach, mist blue and pale mint fading into plain paper. Meant to sit behind
 * the hero of a screen only — never as a full-screen wash.
 */
export function DawnHaze({ height = 300, intensity = 1, style }: DawnHazeProps) {
  const { colors } = useTheme();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const k = Math.min(1, Math.max(0, intensity));
  const peach = `hazePeach${uid}`;
  const mist = `hazeMist${uid}`;
  const mint = `hazeMint${uid}`;
  const fade = `hazeFade${uid}`;

  return (
    <View pointerEvents="none" style={[styles.wrap, { height }, style]}>
      <Svg width="100%" height="100%" viewBox="0 0 402 300" preserveAspectRatio="xMidYMin slice">
        <Defs>
          <RadialGradient id={peach} cx="78" cy="34" r="188" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.hazePeach} stopOpacity={0.92 * k} />
            <Stop offset="0.5" stopColor={colors.hazePeach} stopOpacity={0.42 * k} />
            <Stop offset="1" stopColor={colors.hazePeach} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={mist} cx="344" cy="18" r="176" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.hazeMist} stopOpacity={0.9 * k} />
            <Stop offset="0.52" stopColor={colors.hazeMist} stopOpacity={0.38 * k} />
            <Stop offset="1" stopColor={colors.hazeMist} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={mint} cx="232" cy="132" r="172" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.hazeMint} stopOpacity={0.88 * k} />
            <Stop offset="0.55" stopColor={colors.hazeMint} stopOpacity={0.34 * k} />
            <Stop offset="1" stopColor={colors.hazeMint} stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.42" stopColor={colors.canvas} stopOpacity={0} />
            <Stop offset="0.86" stopColor={colors.canvas} stopOpacity={0.86} />
            <Stop offset="1" stopColor={colors.canvas} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Circle cx={78} cy={34} r={188} fill={`url(#${peach})`} />
        <Circle cx={344} cy={18} r={176} fill={`url(#${mist})`} />
        <Circle cx={232} cy={132} r={172} fill={`url(#${mint})`} />
        <Rect x={0} y={0} width={402} height={300} fill={`url(#${fade})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
});

export default DawnHaze;
