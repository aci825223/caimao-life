import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, layout, motion, radius, space, text } from '@/theme/tokens';

/** Shared building blocks for Dawn Chapter pages. Tokens only — zero hex literals. */

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'ember';

export function useToneColors(tone: Tone = 'neutral'): { fg: string; bg: string } {
  const { colors } = useTheme();
  switch (tone) {
    case 'success':
      return { fg: colors.success, bg: colors.successSoft };
    case 'warning':
      return { fg: colors.warning, bg: colors.warningSoft };
    case 'danger':
      return { fg: colors.danger, bg: colors.dangerSoft };
    case 'ember':
      return { fg: colors.ember, bg: colors.peachTint };
    default:
      return { fg: colors.secondary, bg: colors.chip };
  }
}

// ── Containers ───────────────────────────────────────────────────────────────

export function Card({
  children,
  style,
  padded = true,
  tone = 'card',
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  tone?: 'card' | 'chip';
}) {
  const { colors, shadows } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: tone === 'card' ? colors.card : colors.chip,
          borderRadius: radius.card,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          padding: padded ? space.card : 0,
        },
        tone === 'card' ? shadows.card : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Divider({ inset = 0, style }: { inset?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginLeft: inset }, style]} />;
}

/** Non-scrolling or scrolling tab page with safe-area top and dock clearance. */
export function TabPage({
  children,
  scroll = true,
  contentStyle,
  style,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const topPad = insets.top + 10;
  const bottomPad = insets.bottom + layout.dockHeight + layout.dockBottomGap + 30;

  if (!scroll) {
    return (
      <View style={[{ flex: 1, backgroundColor: colors.canvas, paddingTop: topPad }, style]}>
        <View style={[{ flex: 1 }, contentStyle]}>{children}</View>
      </View>
    );
  }

  return (
    <View style={[{ flex: 1, backgroundColor: colors.canvas }, style]}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[{ paddingTop: topPad, paddingBottom: bottomPad }, contentStyle]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** Secondary page shell with safe-area top and bottom clearance for the home indicator. */
export function PageScroll({
  children,
  contentStyle,
  bottomExtra = 28,
}: {
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  bottomExtra?: number;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.flex, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[{ paddingBottom: insets.bottom + bottomExtra }, contentStyle]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </View>
  );
}

// ── Headers ──────────────────────────────────────────────────────────────────

export function Masthead({
  title,
  subtitle,
  eyebrow,
  serif = false,
  right,
  style,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  serif?: boolean;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.masthead, style]}>
      <View style={styles.flex}>
        {eyebrow ? (
          <Text style={[text.microCaps, { color: colors.secondary, marginBottom: 6 }]} numberOfLines={1}>
            {eyebrow}
          </Text>
        ) : null}
        <Text
          style={[serif ? text.dateMasthead : text.pageTitle, { color: colors.ink }]}
          numberOfLines={2}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[text.meta, { color: colors.secondary, marginTop: 6 }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.mastheadRight}>{right}</View> : null}
    </View>
  );
}

export function PageHeader({
  title,
  onBack,
  right,
  subtitle,
}: {
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
  subtitle?: string;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const handleBack = () => {
    Haptics.selectionAsync().catch(() => {});
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <View style={styles.pageHeader}>
      <Pressable
        onPress={handleBack}
        accessibilityRole="button"
        accessibilityLabel="返回"
        hitSlop={4}
        style={({ pressed }) => [
          styles.headerBtn,
          { backgroundColor: colors.card, borderColor: colors.hairline, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <ChevronLeft size={22} color={colors.ink} strokeWidth={ICON_STROKE} />
      </Pressable>
      <View style={[styles.flex, { marginLeft: space.sm }]}>
        <Text style={[text.cardTitle, { color: colors.ink, fontSize: 18, lineHeight: 24 }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[text.micro, { color: colors.secondary }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

export function SectionTitle({
  title,
  caption,
  right,
  style,
}: {
  title: string;
  caption?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.sectionTitle, style]}>
      <View style={styles.flex}>
        <Text style={[text.section, { color: colors.ink }]} numberOfLines={2}>
          {title}
        </Text>
        {caption ? (
          <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={2}>
            {caption}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

// ── Buttons ──────────────────────────────────────────────────────────────────

export function IconButton({
  icon: Icon,
  onPress,
  label,
  variant = 'soft',
  disabled = false,
  style,
}: {
  icon: LucideIcon;
  onPress: () => void;
  label: string;
  variant?: 'soft' | 'ink' | 'ghost';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark } = useTheme();
  const bg = variant === 'ink' ? colors.ink : variant === 'soft' ? colors.card : 'transparent';
  const fg = variant === 'ink' ? colors.onInk : variant === 'soft' ? colors.ink : colors.secondary;
  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconBtn,
        {
          backgroundColor: bg,
          borderColor: variant === 'soft' ? colors.hairline : 'transparent',
          opacity: disabled ? 0.4 : pressed ? 0.72 : 1,
          shadowColor: colors.shadow,
          shadowOpacity: variant === 'soft' && !isDark ? 0.06 : 0,
        },
        style,
      ]}
    >
      <Icon size={19} color={fg} strokeWidth={ICON_STROKE} />
    </Pressable>
  );
}

export function PillButton({
  label,
  onPress,
  variant = 'ink',
  icon: Icon,
  disabled = false,
  loading = false,
  small = false,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: 'ink' | 'soft' | 'outline' | 'danger';
  icon?: LucideIcon;
  disabled?: boolean;
  loading?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const palette = {
    ink: { bg: colors.ink, fg: colors.onInk, border: 'transparent' },
    soft: { bg: colors.chip, fg: colors.ink, border: 'transparent' },
    outline: { bg: 'transparent', fg: colors.ink, border: colors.hairline },
    danger: { bg: colors.dangerSoft, fg: colors.danger, border: 'transparent' },
  }[variant];
  const inactive = disabled || loading;

  return (
    <Pressable
      onPress={() => {
        if (inactive) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.pillBtn,
        small ? styles.pillBtnSmall : null,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: variant === 'outline' ? StyleSheet.hairlineWidth : 0,
          opacity: inactive ? 0.45 : pressed ? 0.84 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : Icon ? (
        <Icon size={small ? 16 : 18} color={palette.fg} strokeWidth={ICON_STROKE} />
      ) : null}
      <Text style={[small ? text.label : text.pill, { color: palette.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Badge({
  label,
  tone = 'neutral',
  dot = false,
  icon: Icon,
  style,
}: {
  label: string;
  tone?: Tone;
  dot?: boolean;
  icon?: LucideIcon;
  style?: StyleProp<ViewStyle>;
}) {
  const toneColors = useToneColors(tone);
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: toneColors.bg },
        style,
      ]}
    >
      {dot ? <View style={[styles.badgeDot, { backgroundColor: toneColors.fg }]} /> : null}
      {Icon ? <Icon size={12} color={toneColors.fg} strokeWidth={ICON_STROKE} /> : null}
      <Text style={[text.micro, { color: toneColors.fg, fontWeight: '700', fontSize: 12, lineHeight: 16 }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

// ── Segmented control ───────────────────────────────────────────────────────

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
  compact = false,
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const [width, setWidth] = useState(0);
  const count = Math.max(1, options.length);
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const pos = useSharedValue(activeIndex);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      pos.value = activeIndex;
      return;
    }
    pos.value = reduceMotion ? activeIndex : withSpring(activeIndex, motion.track);
  }, [activeIndex, pos, reduceMotion]);

  const itemWidth = width > 0 ? (width - 6) / count : 0;
  const thumbStyle = useAnimatedStyle(() => ({
    width: itemWidth,
    transform: [{ translateX: 3 + pos.value * itemWidth }],
    opacity: itemWidth > 0 ? 1 : 0,
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - width) > 0.5) setWidth(next);
  };

  return (
    <View
      onLayout={onLayout}
      style={[styles.segment, { backgroundColor: colors.chip }, compact ? styles.segmentCompact : null, style]}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.segmentThumb, { backgroundColor: colors.ink, shadowColor: colors.shadow }, thumbStyle]}
      />
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (active) return;
              Haptics.selectionAsync().catch(() => {});
              onChange(option.value);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.label}
            style={styles.segmentItem}
          >
            <Text
              numberOfLines={1}
              style={[
                compact ? text.metaStrong : text.label,
                { color: active ? colors.onInk : colors.secondary, fontWeight: active ? '700' : '600' },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Inputs ───────────────────────────────────────────────────────────────────

export interface TextFieldProps {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoCorrect?: boolean;
  hint?: string;
  error?: string | null;
  right?: React.ReactNode;
  editable?: boolean;
  maxLength?: number;
  multiline?: boolean;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  testID?: string;
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  keyboardType,
  autoCapitalize = 'none',
  autoCorrect = false,
  hint,
  error,
  right,
  editable = true,
  maxLength,
  multiline = false,
  style,
  inputStyle,
  testID,
}: TextFieldProps) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.tick : colors.hairline;

  return (
    <View style={style}>
      {label ? (
        <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: 6 }]}>{label}</Text>
      ) : null}
      <View
        style={[
          styles.fieldBox,
          multiline ? styles.fieldBoxMultiline : null,
          { backgroundColor: colors.chip, borderColor, opacity: editable ? 1 : 0.55 },
        ]}
      >
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.tertiary}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          editable={editable}
          maxLength={maxLength}
          multiline={multiline}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          selectionColor={colors.tickRead}
          style={[styles.fieldInput, { color: colors.ink }, multiline ? styles.fieldInputMultiline : null, inputStyle]}
        />
        {right ? <View style={styles.fieldRight}>{right}</View> : null}
      </View>
      {error ? (
        <Text style={[text.micro, { color: colors.danger, marginTop: 5 }]}>{error}</Text>
      ) : hint ? (
        <Text style={[text.micro, { color: colors.secondary, marginTop: 5 }]}>{hint}</Text>
      ) : null}
    </View>
  );
}

// ── Rows & feedback ──────────────────────────────────────────────────────────

export function ListRow({
  icon: Icon,
  iconTone = 'neutral',
  title,
  subtitle,
  value,
  trailing,
  onPress,
  showChevron = Boolean(onPress),
  destructive = false,
  disabled = false,
  style,
  accessibilityLabel,
}: {
  icon?: LucideIcon;
  iconTone?: Tone;
  title: string;
  subtitle?: string;
  value?: string;
  trailing?: React.ReactNode;
  onPress?: () => void;
  showChevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const toneColors = useToneColors(iconTone);

  const content = (
    <>
      {Icon ? (
        <View style={[styles.rowIcon, { backgroundColor: iconTone === 'neutral' ? colors.chip : toneColors.bg }]}>
          <Icon size={18} color={iconTone === 'neutral' ? colors.text : toneColors.fg} strokeWidth={ICON_STROKE} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text
          style={[text.bodyStrong, { color: destructive ? colors.danger : colors.ink }]}
          numberOfLines={2}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[text.meta, { color: colors.secondary, marginTop: 2 }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text style={[text.meta, { color: colors.secondary, fontVariant: ['tabular-nums'] }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {trailing}
      {showChevron && onPress ? (
        <ChevronRight size={18} color={colors.tertiary} strokeWidth={ICON_STROKE} />
      ) : null}
    </>
  );

  if (!onPress) {
    return <View style={[styles.listRow, { opacity: disabled ? 0.45 : 1 }, style]}>{content}</View>;
  }

  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.listRow, { opacity: disabled ? 0.45 : pressed ? 0.62 : 1 }, style]}
    >
      {content}
    </Pressable>
  );
}

export function InfoNote({
  icon: Icon,
  text: message,
  tone = 'neutral',
  style,
}: {
  icon?: LucideIcon;
  text: string;
  tone?: Tone;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const toneColors = useToneColors(tone);
  return (
    <View style={[styles.infoNote, { backgroundColor: tone === 'neutral' ? colors.chip : toneColors.bg }, style]}>
      {Icon ? <Icon size={16} color={toneColors.fg} strokeWidth={ICON_STROKE} style={{ marginTop: 1 }} /> : null}
      <Text style={[text.meta, { color: colors.text, flex: 1 }]}>{message}</Text>
    </View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  style,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.empty, style]}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.chip }]}>
        <Icon size={24} color={colors.secondary} strokeWidth={ICON_STROKE} />
      </View>
      <Text style={[text.cardTitle, { color: colors.ink, textAlign: 'center' }]}>{title}</Text>
      {description ? (
        <Text style={[text.meta, { color: colors.secondary, textAlign: 'center', marginTop: 4 }]}>{description}</Text>
      ) : null}
      {action ? <View style={{ marginTop: space.md }}>{action}</View> : null}
    </View>
  );
}

export function LoadingBlock({ label = '加载中…' }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.secondary} />
      <Text style={[text.meta, { color: colors.secondary }]}>{label}</Text>
    </View>
  );
}

export function KeyValueRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.kvRow}>
      <Text style={[text.meta, { color: colors.secondary }]}>{label}</Text>
      <Text style={[text.metaStrong, { color: valueColor ?? colors.ink, flexShrink: 1, textAlign: 'right' }]} numberOfLines={3}>
        {value}
      </Text>
    </View>
  );
}

export interface ChipOption<T extends string> {
  value: T;
  label: string;
}

/** Single-select chip group (optionally horizontally scrollable). */
export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  scrollable = false,
  style,
}: {
  options: ReadonlyArray<ChipOption<T>>;
  value: T;
  onChange: (value: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const chips = options.map((option) => {
    const active = option.value === value;
    return (
      <Pressable
        key={option.value}
        onPress={() => {
          if (active) return;
          Haptics.selectionAsync().catch(() => {});
          onChange(option.value);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={option.label}
        style={({ pressed }) => [
          styles.chip,
          {
            backgroundColor: active ? colors.ink : colors.card,
            borderColor: active ? colors.ink : colors.hairline,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        <Text style={[text.label, { color: active ? colors.onInk : colors.text, fontWeight: active ? '700' : '500' }]} numberOfLines={1}>
          {option.label}
        </Text>
      </Pressable>
    );
  });

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.chipRow, style]}
        keyboardShouldPersistTaps="handled"
      >
        {chips}
      </ScrollView>
    );
  }
  return <View style={[styles.chipRow, styles.chipWrap, style]}>{chips}</View>;
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  masthead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: space.gutter,
    gap: space.md,
  },
  mastheadRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingTop: 4,
  },
  pageHeader: {
    height: layout.pageHeaderHeight + 4,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginLeft: space.sm,
  },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.md,
    paddingHorizontal: space.gutter,
    marginBottom: space.md,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  pillBtn: {
    minHeight: 48,
    borderRadius: radius.full,
    paddingHorizontal: space.gutter,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  pillBtnSmall: {
    minHeight: 44,
    paddingHorizontal: space.lg,
  },
  badge: {
    alignSelf: 'flex-start',
    height: 24,
    borderRadius: radius.full,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  segment: {
    height: 44,
    borderRadius: radius.full,
    // No vertical padding: pressables stay a full 44pt tall while the inner
    // pill thumb keeps its visual 3pt inset (top: 3 / bottom: 3).
    paddingHorizontal: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  segmentCompact: {
    // Keeps the 44pt touch target while compact text is applied by callers.
    height: 44,
  },
  segmentThumb: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: radius.full,
    shadowOpacity: 0.16,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  segmentItem: {
    flex: 1,
    minHeight: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  fieldBox: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  fieldBoxMultiline: {
    alignItems: 'flex-start',
    paddingVertical: 10,
    minHeight: 92,
  },
  fieldInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    paddingVertical: 10,
    fontFamily: text.body.fontFamily,
  },
  fieldInputMultiline: {
    textAlignVertical: 'top',
    paddingVertical: 0,
    minHeight: 70,
  },
  fieldRight: {
    marginLeft: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  listRow: {
    minHeight: 58,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  empty: {
    alignItems: 'center',
    paddingVertical: space.xl,
    paddingHorizontal: space.section,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.md,
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.xl,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.lg,
    paddingVertical: 7,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  chipWrap: {
    flexWrap: 'wrap',
  },
  chip: {
    minHeight: 44,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
