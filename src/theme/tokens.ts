import { Platform, StyleSheet } from 'react-native';

/**
 * Dawn Chapter design tokens for 财贸生活 (CaiMao Life).
 * Every colour, font, radius, spacing, shadow and course palette value used by
 * the app lives here. Business screens must never hardcode hex values.
 */

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'system' | 'light' | 'dark';

export interface CourseColorPair {
  bg: string;
  text: string;
}

export interface ThemeColors {
  // paper surfaces
  canvas: string;
  card: string;
  chip: string;
  hairline: string;
  // data / ruler
  tick: string;
  tickRead: string;
  heat: readonly [string, string, string, string, string];
  // peach accents
  peachSoft: string;
  peachTint: string;
  // type
  ink: string;
  text: string;
  secondary: string;
  tertiary: string;
  onInk: string;
  shadow: string;
  // semantic
  ember: string;
  success: string;
  warning: string;
  danger: string;
  successSoft: string;
  warningSoft: string;
  dangerSoft: string;
  // atmosphere (hero-only haze)
  hazePeach: string;
  hazeMist: string;
  hazeMint: string;
  // glass controls (dock / week pill / sheet handles)
  glass: string;
  glassEdge: string;
  glassHighlight: string;
  // overlays
  scrim: string;
}

const lightColors: ThemeColors = {
  canvas: '#FAF8F5',
  card: '#FFFDFA',
  chip: '#F1EEE9',
  hairline: '#EBE6DF',
  tick: '#C9C2B8',
  tickRead: '#F2A77A',
  heat: ['#F1EEE9', '#FCEBDD', '#F9D6BC', '#F5B98F', '#F29664'],
  peachSoft: '#FBE3D0',
  peachTint: '#FDEEE2',
  ink: '#1C1A17',
  text: '#3A3631',
  secondary: '#857E75',
  tertiary: '#ADA69C',
  onInk: '#FAF8F5',
  shadow: '#5A4632',
  ember: '#F07A3B',
  success: '#2E7D5B',
  warning: '#C47D22',
  danger: '#C44536',
  successSoft: '#E3EFE9',
  warningSoft: '#F8ECD8',
  dangerSoft: '#F7E2DE',
  hazePeach: '#F6C9A8',
  hazeMist: '#DCE6EE',
  hazeMint: '#D9EBE1',
  glass: 'rgba(255, 253, 250, 0.92)',
  glassEdge: 'rgba(235, 230, 223, 0.9)',
  glassHighlight: 'rgba(255, 253, 250, 0.85)',
  scrim: 'rgba(28, 26, 23, 0.34)',
};

const darkColors: ThemeColors = {
  canvas: '#15130F',
  card: '#201D18',
  chip: '#2B2721',
  hairline: '#332E27',
  tick: '#4D463D',
  tickRead: '#C9774A',
  heat: ['#2B2721', '#3B2C20', '#4E3627', '#684630', '#865438'],
  peachSoft: '#3A2A1F',
  peachTint: '#2C221B',
  ink: '#F3EEE6',
  text: '#D9D2C7',
  secondary: '#9C948A',
  tertiary: '#6F685F',
  onInk: '#15130F',
  shadow: '#000000',
  ember: '#F07A3B',
  success: '#5EC296',
  warning: '#E5A94C',
  danger: '#E87161',
  successSoft: '#1C2C24',
  warningSoft: '#33281A',
  dangerSoft: '#35201D',
  hazePeach: '#5A3524',
  hazeMist: '#1F2A33',
  hazeMint: '#1D2B24',
  glass: 'rgba(32, 29, 24, 0.9)',
  glassEdge: 'rgba(243, 238, 230, 0.12)',
  glassHighlight: 'rgba(243, 238, 230, 0.08)',
  scrim: 'rgba(0, 0, 0, 0.56)',
};

export function createColors(mode: ThemeMode): ThemeColors {
  return mode === 'dark' ? darkColors : lightColors;
}

/** Mode-independent accent: Ember marks "now" and nothing else. */
export const ember = '#F07A3B' as const;

/** 8-colour warm pastel timetable palette (hashed deterministically by course name). */
export const coursePalette: ReadonlyArray<{ name: string; light: CourseColorPair; dark: CourseColorPair }> = [
  {
    name: 'Terracotta Paper',
    light: { bg: '#FDEEE2', text: '#8C3D19' },
    dark: { bg: '#352319', text: '#F4B58E' },
  },
  {
    name: 'Sage Mist',
    light: { bg: '#E6F0EC', text: '#275845' },
    dark: { bg: '#1B2D26', text: '#9AD5BE' },
  },
  {
    name: 'Slate Wash',
    light: { bg: '#E8EEF4', text: '#2C4D6E' },
    dark: { bg: '#1D2733', text: '#A3C6E8' },
  },
  {
    name: 'Plum Parchment',
    light: { bg: '#F3EBF6', text: '#5B396E' },
    dark: { bg: '#2C2033', text: '#D5B3E8' },
  },
  {
    name: 'Ochre Cream',
    light: { bg: '#F7EFE0', text: '#78551B' },
    dark: { bg: '#312817', text: '#EAD09B' },
  },
  {
    name: 'Rose Clay',
    light: { bg: '#F9E9E8', text: '#853430' },
    dark: { bg: '#351F1E', text: '#F0ADA9' },
  },
  {
    name: 'Olive Linen',
    light: { bg: '#EEF1E4', text: '#4B5C26' },
    dark: { bg: '#252A1A', text: '#C6D69E' },
  },
  {
    name: 'Indigo Fog',
    light: { bg: '#ECEEF8', text: '#37427A' },
    dark: { bg: '#212438', text: '#B4BEF0' },
  },
];

// ── Typography ───────────────────────────────────────────────────────────────

/** Serif for numerals & Latin display (dates, GPA, kWh, week numbers). */
export const fontSerif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' });
/** System CJK sans for Chinese headings & UI copy. */
export const fontSans = Platform.select({ ios: 'PingFang SC', android: 'sans-serif', default: 'System' });

export const text = StyleSheet.create({
  display: {
    fontFamily: fontSerif,
    fontSize: 34,
    lineHeight: 38,
    fontWeight: '400',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  dateMasthead: {
    fontFamily: fontSerif,
    fontSize: 28,
    lineHeight: 33,
    fontWeight: '400',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  figure: {
    fontFamily: fontSerif,
    fontSize: 38,
    lineHeight: 42,
    fontWeight: '400',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  figureMd: {
    fontFamily: fontSerif,
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '400',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  figureSm: {
    fontFamily: fontSerif,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '400',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  pageTitle: {
    fontFamily: fontSans,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  section: {
    fontFamily: fontSans,
    fontSize: 19,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  cardTitle: {
    fontFamily: fontSans,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  body: {
    fontFamily: fontSans,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
  },
  bodyStrong: {
    fontFamily: fontSans,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
  },
  label: {
    fontFamily: fontSans,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  meta: {
    fontFamily: fontSans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
  },
  metaStrong: {
    fontFamily: fontSans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  micro: {
    fontFamily: fontSans,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
  microCaps: {
    fontFamily: fontSans,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  pill: {
    fontFamily: fontSans,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  numeral: {
    fontFamily: fontSerif,
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
  },
});

// ── Shape & rhythm ───────────────────────────────────────────────────────────

export const radius = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 22,
  card: 26,
  hero: 28,
  full: 9999,
} as const;

export const space = {
  xxs: 4,
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  gutter: 20,
  card: 18,
  section: 24,
  xl: 32,
} as const;

export const layout = {
  dockHeight: 62,
  dockBottomGap: 10,
  dockInset: 16,
  dockFadeHeight: 110,
  touch: 44,
  pageHeaderHeight: 52,
  maxContentWidth: 560,
  periodRowHeight: 58,
  timeGutterWidth: 34,
} as const;

export const ICON_STROKE = 1.75 as const;

export interface ThemeShadows {
  card: {
    shadowColor: string;
    shadowOpacity: number;
    shadowRadius: number;
    shadowOffset: { width: number; height: number };
    elevation: number;
  };
  dock: {
    shadowColor: string;
    shadowOpacity: number;
    shadowRadius: number;
    shadowOffset: { width: number; height: number };
    elevation: number;
  };
  sheet: {
    shadowColor: string;
    shadowOpacity: number;
    shadowRadius: number;
    shadowOffset: { width: number; height: number };
    elevation: number;
  };
}

/** Warm-brown paper shadows at 6% in light mode; deep soft shadows in dark mode. */
export function createShadows(mode: ThemeMode, colors: ThemeColors): ThemeShadows {
  const dark = mode === 'dark';
  return {
    card: {
      shadowColor: colors.shadow,
      shadowOpacity: dark ? 0.3 : 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 10 },
      elevation: dark ? 1 : 2,
    },
    dock: {
      shadowColor: colors.shadow,
      shadowOpacity: dark ? 0.45 : 0.12,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 10 },
      elevation: 12,
    },
    sheet: {
      shadowColor: colors.shadow,
      shadowOpacity: dark ? 0.5 : 0.14,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: -8 },
      elevation: 20,
    },
  };
}

// ── Motion (SwiftUI response/dampingFraction → mass-spring-damper) ───────────

export function swiftSpring(response: number, dampingFraction: number) {
  'worklet';
  return {
    mass: 1,
    stiffness: Math.pow((2 * Math.PI) / response, 2),
    damping: (4 * Math.PI * dampingFraction) / response,
    // Reanimated v4 spring config: relative energy threshold below which the spring snaps to rest.
    energyThreshold: 0.001,
  };
}

export const motion = {
  /** selection capsule sliding between tabs / segments */
  track: swiftSpring(0.34, 0.8),
  /** generic UI spring (dialogs, chips, value cards) */
  ui: swiftSpring(0.46, 0.8),
  /** bottom-sheet & week-sheet morph between detents */
  snap: swiftSpring(0.42, 0.84),
  /** sheet drop back to peek / dismiss */
  drop: swiftSpring(0.44, 0.86),
  /** press feedback */
  press: swiftSpring(0.3, 0.78),
  /** chart bars growing */
  bar: swiftSpring(0.58, 0.64),
  /** rolling figure digits */
  roll: swiftSpring(0.56, 0.74),
  /** toast pill expand / collapse */
  toast: swiftSpring(0.5, 0.68),
  /** staggered step between list items (ms) */
  stagger: 36,
} as const;
