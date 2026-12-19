import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useColorScheme } from 'react-native';
import {
  getPreferences,
  initPreferences,
  subscribePreferences,
  updatePreferences,
  type PreferencesPatch,
  type StoredPreferences,
} from '@/storage/preferences';
import { createColors, fontSans } from '@/theme/tokens';

interface PreferencesContextValue {
  prefs: StoredPreferences;
  update: (patch: PreferencesPatch) => Promise<StoredPreferences>;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

/**
 * Loads persisted preferences once (AsyncStorage versioned envelope), exposes
 * them reactively, and writes updates back to disk. Services read the same
 * in-memory store through getPreferences().
 */
export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [prefs, setPrefs] = useState<StoredPreferences>(() => getPreferences());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    const unsubscribe = subscribePreferences((next) => {
      if (alive) setPrefs(next);
    });
    initPreferences()
      .then((loaded) => {
        if (!alive) return;
        setPrefs(loaded);
        setReady(true);
      })
      .catch(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const update = useCallback((patch: PreferencesPatch) => updatePreferences(patch), []);

  const value = useMemo<PreferencesContextValue>(() => ({ prefs, update }), [prefs, update]);

  if (!ready) {
    const colors = createColors(systemScheme === 'dark' ? 'dark' : 'light');
    return (
      <View style={[styles.splash, { backgroundColor: colors.canvas }]}>
        <Text style={{ fontFamily: fontSans, fontSize: 20, fontWeight: '700', color: colors.ink, letterSpacing: 1 }}>
          财贸生活
        </Text>
        <ActivityIndicator color={colors.secondary} />
      </View>
    );
  }

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used inside <PreferencesProvider>');
  return ctx;
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
});
