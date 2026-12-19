import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import {
  createColors,
  createShadows,
  type ThemeColors,
  type ThemeMode,
  type ThemePreference,
  type ThemeShadows,
} from './tokens';

interface ThemeContextValue {
  /** Resolved scheme actually painted on screen. */
  mode: ThemeMode;
  isDark: boolean;
  /** User preference: system | light | dark. */
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  colors: ThemeColors;
  shadows: ThemeShadows;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  preference,
  onPreferenceChange,
  children,
}: {
  preference: ThemePreference;
  onPreferenceChange: (preference: ThemePreference) => void;
  children: React.ReactNode;
}) {
  const systemScheme = useColorScheme();
  const mode: ThemeMode =
    preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference;

  const colors = useMemo(() => createColors(mode), [mode]);
  const shadows = useMemo(() => createShadows(mode, colors), [mode, colors]);
  const setPreference = useCallback(
    (next: ThemePreference) => {
      onPreferenceChange(next);
    },
    [onPreferenceChange],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      preference,
      setPreference,
      colors,
      shadows,
    }),
    [mode, preference, setPreference, colors, shadows],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside <ThemeProvider>');
  }
  return ctx;
}
