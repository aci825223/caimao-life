import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SpringBottomSheet } from './SpringBottomSheet';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space, text } from '@/theme/tokens';

interface WeekSwitcherSheetProps {
  visible: boolean;
  onClose: () => void;
  currentWeek: number;
  selectedWeek: number;
  totalWeeks?: number;
  onSelect: (week: number) => void;
}

const COLUMNS = 5;
const GRID_GAP = 8;
const CHIP_HEIGHT = 50;

/**
 * Damped bottom sheet for jumping between teaching weeks 1–20.
 * Current week is marked with a tiny Ember dot; the selected week wears the ink
 * chip. Picking a week closes the sheet with a light haptic tick.
 */
export function WeekSwitcherSheet({
  visible,
  onClose,
  currentWeek,
  selectedWeek,
  totalWeeks = 20,
  onSelect,
}: WeekSwitcherSheetProps) {
  const { colors } = useTheme();
  const [gridWidth, setGridWidth] = useState(0);
  const weeks = Array.from({ length: totalWeeks }, (_, i) => i + 1);
  const chipWidth = gridWidth > 0 ? (gridWidth - GRID_GAP * (COLUMNS - 1)) / COLUMNS : 0;

  const onGridLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - gridWidth) > 0.5) setGridWidth(next);
  };

  const pick = (week: number) => {
    Haptics.selectionAsync().catch(() => {});
    onSelect(week);
    onClose();
  };

  const goCurrent = () => {
    if (selectedWeek === currentWeek) return;
    pick(currentWeek);
  };

  const footer = (
    <Pressable
      onPress={goCurrent}
      disabled={selectedWeek === currentWeek}
      accessibilityRole="button"
      accessibilityLabel={`回到当前周，第 ${currentWeek} 周`}
      style={({ pressed }) => [
        styles.footerBtn,
        {
          backgroundColor: colors.ink,
          opacity: selectedWeek === currentWeek ? 0.4 : pressed ? 0.88 : 1,
        },
      ]}
    >
      <Text style={[text.pill, { color: colors.onInk }]}>
        {selectedWeek === currentWeek ? `正在浏览当前周 · 第 ${currentWeek} 周` : `回到当前周 · 第 ${currentWeek} 周`}
      </Text>
    </Pressable>
  );

  return (
    <SpringBottomSheet
      visible={visible}
      onClose={onClose}
      title="切换教学周"
      subtitle={`当前第 ${currentWeek} 周 · 共 ${totalWeeks} 周 · 只读取本地缓存，不发起网络请求`}
      detents={[0.66, 0.92]}
      initialDetent={0}
      footer={footer}
    >
      <View onLayout={onGridLayout} style={styles.grid}>
        {chipWidth > 0
          ? weeks.map((week) => {
              const selected = week === selectedWeek;
              const isCurrent = week === currentWeek;
              return (
                <Pressable
                  key={week}
                  onPress={() => pick(week)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`第 ${week} 周${isCurrent ? '，当前周' : ''}`}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      width: chipWidth,
                      backgroundColor: selected
                        ? colors.ink
                        : isCurrent
                          ? colors.peachTint
                          : colors.chip,
                      borderColor: isCurrent && !selected ? colors.peachSoft : 'transparent',
                      opacity: pressed ? 0.82 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      text.figureSm,
                      {
                        color: selected ? colors.onInk : colors.ink,
                        fontWeight: selected || isCurrent ? '600' : '400',
                      },
                    ]}
                  >
                    {week}
                  </Text>
                  {isCurrent ? (
                    <View
                      style={[
                        styles.currentDot,
                        { backgroundColor: colors.ember, borderColor: selected ? colors.ink : colors.peachTint },
                      ]}
                    />
                  ) : null}
                </Pressable>
              );
            })
          : null}
      </View>
      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: colors.ember }]} />
          <Text style={[text.micro, { color: colors.secondary }]}>当前周</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: colors.ink }]} />
          <Text style={[text.micro, { color: colors.secondary }]}>正在浏览</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: colors.peachTint, borderColor: colors.peachSoft, borderWidth: 1 }]} />
          <Text style={[text.micro, { color: colors.secondary }]}>本周课程已标记</Text>
        </View>
      </View>
    </SpringBottomSheet>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GRID_GAP,
    paddingTop: space.sm,
  },
  chip: {
    height: CHIP_HEIGHT,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  currentDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.5,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.lg,
    marginTop: space.lg,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 4,
  },
  footerBtn: {
    height: 50,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default WeekSwitcherSheet;
