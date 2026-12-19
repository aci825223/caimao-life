import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/DynamicPillToast';
import { cleanupWakeUpCsvExports } from '@/services/academic';
import { PreferencesProvider, usePreferences } from '@/state/PreferencesProvider';
import { ThemeProvider, useTheme } from '@/theme/ThemeContext';

function ThemedApp() {
  const { colors, mode } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <ToastProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.canvas },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
          <Stack.Screen name="services/grades" />
          <Stack.Screen name="services/classrooms" />
          <Stack.Screen name="services/quality" />
          <Stack.Screen name="services/library-search" />
          <Stack.Screen name="services/library-loans" />
          <Stack.Screen name="services/library-shelves" />
          <Stack.Screen name="settings/[domain]" />
          <Stack.Screen name="academic-sso" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="+not-found" options={{ animation: 'fade' }} />
        </Stack>
      </ToastProvider>
    </View>
  );
}

function ThemeBridge() {
  const { prefs, update } = usePreferences();
  return (
    <ThemeProvider
      preference={prefs.theme}
      onPreferenceChange={(theme) => {
        void update({ theme });
      }}
    >
      <ThemedApp />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  // Clean any WakeUp CSV exports left in the dedicated cache directory by a
  // previous app session on startup.
  useEffect(() => {
    cleanupWakeUpCsvExports();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PreferencesProvider>
          <ThemeBridge />
        </PreferencesProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
