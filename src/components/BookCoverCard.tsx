import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeContext';
import { coursePalette, radius } from '@/theme/tokens';
import { courseColorIndex } from '@/utils/courseColors';

interface BookCoverCardProps {
  title: string;
  author?: string;
  isbn?: string;
  coverUrl?: string;
  /** Cover width in points; height follows the 1 : 1.46 book ratio. */
  width?: number;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** When false (e.g. demo mode) NO external cover request is ever made. */
  allowRemoteCover?: boolean;
}

/**
 * Glowing book cover with a spine shadow and a soft warm cast. When
 * `allowRemoteCover` is true it tries the ISBN cover image (Open Library, no
 * key required) and gracefully falls back to a warm-paper typographic cover
 * drawn with an SVG gradient. Demo mode passes `allowRemoteCover={false}` so
 * it makes ZERO external requests.
 */
export function BookCoverCard({
  title,
  author,
  isbn,
  coverUrl,
  width = 72,
  onPress,
  style,
  accessibilityLabel,
  allowRemoteCover = true,
}: BookCoverCardProps) {
  const { colors, isDark } = useTheme();
  const height = Math.round(width * 1.46);
  const paletteIndex = courseColorIndex(title);
  const palette = coursePalette[paletteIndex];
  const pair = isDark ? palette.dark : palette.light;

  const remoteUrl = allowRemoteCover
    ? (coverUrl ??
      (isbn ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn.trim())}-M.jpg?default=false` : undefined))
    : undefined;

  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [remoteUrl]);

  const showImage = Boolean(remoteUrl) && !failed;
  const small = width < 88;
  const tiny = width < 64;

  const titleSize = tiny ? 9.5 : small ? 12 : 15;
  const authorSize = tiny ? 7.5 : small ? 9 : 10.5;
  const padH = tiny ? 7 : small ? 9 : 11;
  const spineWidth = Math.max(4, Math.round(width * 0.075));

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'image'}
      accessibilityLabel={accessibilityLabel ?? `《${title}》${author ? ` ${author} 著` : ''}`}
      style={[
        {
          width,
          height,
          borderRadius: radius.xs + 2,
          backgroundColor: pair.bg,
          shadowColor: colors.shadow,
          shadowOpacity: isDark ? 0.42 : 0.18,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 7 },
          elevation: 5,
        },
        style,
      ]}
    >
      <View style={[styles.cover, { borderRadius: radius.xs + 2, backgroundColor: pair.bg }]}>
        {/* Warm paper gradient fallback */}
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id={`bc-${paletteIndex}-${isDark ? 'd' : 'l'}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={pair.bg} stopOpacity={1} />
              <Stop offset="1" stopColor={colors.peachSoft} stopOpacity={isDark ? 0.55 : 0.9} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#bc-${paletteIndex}-${isDark ? 'd' : 'l'})`} />
          <Circle cx="88%" cy="10%" r={width * 0.42} fill={pair.text} opacity={0.07} />
        </Svg>

        {/* Typographic fallback content */}
        <View style={[styles.fallback, { paddingLeft: spineWidth + padH, paddingRight: padH, paddingVertical: small ? 8 : 12 }]}>
          {!tiny ? (
            <Text
              numberOfLines={1}
              style={[styles.kicker, { color: pair.text, fontSize: tiny ? 6 : 7.5 }]}
            >
              馆藏 · 财贸
            </Text>
          ) : null}
          <Text
            numberOfLines={2}
            style={{
              color: pair.text,
              fontSize: titleSize,
              lineHeight: Math.round(titleSize * 1.34),
              fontWeight: '700',
              marginTop: tiny ? 2 : 6,
              letterSpacing: -0.1,
            }}
          >
            {title}
          </Text>
          <View style={styles.spacer} />
          {author ? (
            <>
              <View style={[styles.rule, { backgroundColor: pair.text }]} />
              <Text
                numberOfLines={1}
                style={{ color: pair.text, fontSize: authorSize, lineHeight: authorSize * 1.5, fontWeight: '500', opacity: 0.86 }}
              >
                {author}
              </Text>
            </>
          ) : null}
        </View>

        {/* Book spine: paper edge + warm micro-shadow */}
        <View style={[styles.spine, { width: spineWidth, backgroundColor: pair.text, borderTopLeftRadius: radius.xs + 2, borderBottomLeftRadius: radius.xs + 2 }]} />
        <View style={[styles.spineShade, { left: spineWidth, width: Math.max(3, spineWidth * 0.55), backgroundColor: colors.shadow }]} />
        <View style={[styles.spineHighlight, { left: Math.max(1, spineWidth - 1.5), backgroundColor: colors.card }]} />

        {showImage ? (
          <Image
            source={{ uri: remoteUrl }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
          />
        ) : null}

        {/* Soft top light on the cover */}
        <View pointerEvents="none" style={[styles.gloss, { borderRadius: radius.xs + 2, backgroundColor: colors.card }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cover: {
    flex: 1,
    overflow: 'hidden',
  },
  fallback: {
    flex: 1,
    justifyContent: 'flex-start',
  },
  kicker: {
    fontWeight: '700',
    letterSpacing: 1,
    opacity: 0.62,
  },
  spacer: {
    flex: 1,
  },
  rule: {
    height: 1,
    opacity: 0.28,
    marginBottom: 4,
  },
  spine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    opacity: 0.2,
  },
  spineShade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    opacity: 0.08,
  },
  spineHighlight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1.2,
    opacity: 0.28,
  },
  gloss: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: '34%',
    opacity: 0.06,
  },
});

export default BookCoverCard;
