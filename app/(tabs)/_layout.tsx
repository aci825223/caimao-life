import React from 'react';
import { Tabs } from 'expo-router/tabs';
import { FloatingTabDock } from '@/components/FloatingTabDock';
import { useTheme } from '@/theme/ThemeContext';

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      tabBar={(props) => <FloatingTabDock {...props} />}
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.canvas },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '课表' }} />
      <Tabs.Screen name="glance" options={{ title: '速览' }} />
      <Tabs.Screen name="services" options={{ title: '服务' }} />
      <Tabs.Screen name="settings" options={{ title: '设置' }} />
    </Tabs>
  );
}
