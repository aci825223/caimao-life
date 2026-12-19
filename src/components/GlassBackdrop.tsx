import React from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { useTheme } from '@/theme/ThemeContext';

interface GlassBackdropProps {
  intensity?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Platform-aware glass backdrop:
 *  - iOS: real `expo-blur` BlurView (no experimental blur method needed);
 *  - Android: clean translucent warm-paper fallback — avoids the unsupported
 *    `dimezisBlurViewSdk31Plus` experimental method / runtime warnings while
 *    keeping the same tokenised glass tint and edge highlight.
 */
export function GlassBackdrop({ intensity = 32, style }: GlassBackdropProps) {
  const { isDark, colors } = useTheme();
  if (Platform.OS === 'ios') {
    return <BlurView intensity={intensity} tint={isDark ? 'dark' : 'light'} pointerEvents="none" style={style} />;
  }
  return (
    <View
      pointerEvents="none"
      style={[style, { backgroundColor: isDark ? colors.card : colors.glass }]}
    />
  );
}

export default GlassBackdrop;
