import React, { useEffect, useId } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import type { BottomTabBarProps } from 'expo-router/tabs';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CalendarDays,
  Compass,
  LayoutGrid,
  Settings,
  type LucideIcon,
} from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { GlassBackdrop } from '@/components/GlassBackdrop';
import { useReducedMotionSafe } from '@/hooks/useReducedMotionSafe';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, layout, motion, radius, text, type ThemeColors } from '@/theme/tokens';

const TAB_META: Record<string, { label: string; icon: LucideIcon }> = {
  index: { label: '课表', icon: CalendarDays },
  glance: { label: '速览', icon: LayoutGrid },
  services: { label: '服务', icon: Compass },
  settings: { label: '设置', icon: Settings },
};

const DOCK_INNER_PAD = 6;
const PILL_HEIGHT = layout.dockHeight - DOCK_INNER_PAD * 2;
const PILL_INSET = 3;

interface DockTabProps {
  index: number;
  slide: SharedValue<number>;
  label: string;
  Icon: LucideIcon;
  focused: boolean;
  colors: ThemeColors;
  width: number;
  onPress: () => void;
}

function DockTab({ index, slide, label, Icon, focused, colors, width, onPress }: DockTabProps) {
  const proximity = useAnimatedStyle(() => {
    const distance = Math.min(1, Math.max(0, Math.abs(slide.value - index)));
    return { opacity: 1 - distance };
  });
  const labelStyle = useAnimatedStyle(() => {
    const distance = Math.min(1, Math.max(0.001, Math.abs(slide.value - index)));
    return { color: interpolateColor(distance, [0, 1], [colors.onInk, colors.secondary]) };
  });

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={label}
      style={[styles.tab, { width }]}
    >
      <View style={styles.iconWrap}>
        <Icon size={20} color={colors.secondary} strokeWidth={ICON_STROKE} />
        <Animated.View style={[StyleSheet.absoluteFill, styles.iconCenter, proximity]}>
          <Icon size={20} color={colors.onInk} strokeWidth={ICON_STROKE} />
        </Animated.View>
      </View>
      <Animated.Text
        numberOfLines={1}
        style={[text.micro, { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.3 }, labelStyle]}
      >
        {label}
      </Animated.Text>
    </Pressable>
  );
}

/**
 * Dawn Chapter floating capsule dock:
 *  - 92% warm-paper glass capsule (expo-blur + hairline edge + warm shadow);
 *  - ink capsule slides between tabs on a crisp spring;
 *  - a 110pt paper fade dissolves content beneath the dock;
 *  - rendered as the Tabs `tabBar`, so secondary pushed screens (outside the
 *    tab group) automatically hide it.
 */
export function FloatingTabDock({ state, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { colors, isDark } = useTheme();
  const reduceMotion = useReducedMotionSafe();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  const routes = state.routes;
  const count = Math.max(1, routes.length);
  const dockWidth = Math.min(windowWidth - layout.dockInset * 2, 440);
  const tabWidth = (dockWidth - DOCK_INNER_PAD * 2) / count;
  const pillWidth = tabWidth - PILL_INSET * 2;
  const bottomOffset = Math.max(insets.bottom, 8) + layout.dockBottomGap;
  const fadeHeight = layout.dockFadeHeight + insets.bottom;

  const slide = useSharedValue(state.index);
  useEffect(() => {
    slide.value = reduceMotion ? state.index : withSpring(state.index, motion.track);
  }, [reduceMotion, slide, state.index]);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: DOCK_INNER_PAD + PILL_INSET + slide.value * tabWidth }],
    width: pillWidth,
  }));

  const onPressTab = (routeKey: string, focused: boolean) => {
    if (focused) return;
    Haptics.selectionAsync().catch(() => {});
    navigateToTab(routeKey);
  };

  return (
    <View pointerEvents="box-none" style={styles.root}>
      {/* 110pt paper fade beneath the dock */}
      <View pointerEvents="none" style={[styles.fadeWrap, { height: fadeHeight }]}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={`dockFade${uid}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.canvas} stopOpacity={0} />
              <Stop offset="0.55" stopColor={colors.canvas} stopOpacity={0.72} />
              <Stop offset="1" stopColor={colors.canvas} stopOpacity={0.98} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#dockFade${uid})`} />
        </Svg>
      </View>

      <View pointerEvents="box-none" style={[styles.dockRow, { bottom: bottomOffset }]}>
        <View
          style={[
            styles.dockShadow,
            {
              width: dockWidth,
              height: layout.dockHeight,
              backgroundColor: colors.glass,
              shadowColor: colors.shadow,
              shadowOpacity: isDark ? 0.5 : 0.14,
            },
          ]}
        >
          <View style={[styles.dockClip, { borderRadius: radius.full, borderColor: colors.glassEdge }]}>
            <GlassBackdrop intensity={isDark ? 34 : 38} style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glass }]} />
            <View style={[styles.topHighlight, { backgroundColor: colors.glassHighlight }]} pointerEvents="none" />

            <Animated.View
              pointerEvents="none"
              style={[styles.activePill, { backgroundColor: colors.ink, shadowColor: colors.shadow }, pillStyle]}
            />

            <View style={styles.tabsRow}>
              {routes.map((route, index) => {
                const meta = TAB_META[route.name] ?? { label: route.name, icon: Compass };
                return (
                  <DockTab
                    key={route.key}
                    index={index}
                    slide={slide}
                    label={meta.label}
                    Icon={meta.icon}
                    focused={state.index === index}
                    colors={colors}
                    width={tabWidth}
                    onPress={() => onPressTab(route.key, state.index === index)}
                  />
                );
              })}
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    // Out of flow so the tab navigator devotes the full screen to scenes;
    // the capsule floats above them with the paper fade beneath.
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
  },
  fadeWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  dockShadow: {
    borderRadius: radius.full,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  dockClip: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  topHighlight: {
    position: 'absolute',
    top: 0,
    left: 22,
    right: 22,
    height: 1,
    opacity: 0.7,
  },
  activePill: {
    position: 'absolute',
    left: 0,
    top: DOCK_INNER_PAD,
    height: PILL_HEIGHT,
    borderRadius: radius.full,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  tabsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: DOCK_INNER_PAD,
  },
  tab: {
    height: layout.dockHeight,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  iconWrap: {
    width: 22,
    height: 22,
  },
  iconCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default FloatingTabDock;
