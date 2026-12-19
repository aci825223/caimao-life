/**
 * Minimal react-native stub for vitest (pure logic tests only).
 * Never imported by the app bundle — vitest aliases `react-native` to this file.
 */
export const Platform = {
  OS: 'ios' as const,
  select<T>(spec: { ios?: T; android?: T; default?: T }): T | undefined {
    return spec.ios ?? spec.default;
  },
};

export const StyleSheet = {
  create<T extends Record<string, unknown>>(styles: T): T {
    return styles;
  },
  hairlineWidth: 0.5,
  absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
};

export default { Platform, StyleSheet };
