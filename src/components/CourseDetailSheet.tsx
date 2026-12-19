import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SpringBottomSheet } from './SpringBottomSheet';
import { Divider, KeyValueRow, PillButton } from './ui';
import { useTheme } from '@/theme/ThemeContext';
import { fontSans, radius, space, text } from '@/theme/tokens';
import { getCourseColor } from '@/utils/courseColors';
import {
  WEEKDAY_FULL,
  sessionPeriodLabel,
  sessionTimeLabel,
  summarizeWeeks,
  type CourseSession,
} from '@/utils/timetableLayout';

interface CourseDetailSheetProps {
  visible: boolean;
  onClose: () => void;
  session: CourseSession | null;
}

/** Course detail bottom sheet shared by the timetable and glance screens. */
export function CourseDetailSheet({ visible, onClose, session }: CourseDetailSheetProps) {
  const { colors, mode } = useTheme();
  const pair = session ? getCourseColor(session.name, mode) : null;

  return (
    <SpringBottomSheet
      visible={visible}
      onClose={onClose}
      title="课程详情"
      detents={[0.62, 0.9]}
      initialDetent={0}
      footer={<PillButton label="关闭" variant="soft" onPress={onClose} />}
    >
      {session && pair ? (
        <>
          <View style={[styles.banner, { backgroundColor: pair.bg }]}>
            <Text style={[styles.bannerTitle, { color: pair.text }]} numberOfLines={2}>
              {session.name}
            </Text>
            <Text style={[text.meta, { color: pair.text, opacity: 0.82, marginTop: 4 }]}>
              {session.teacher || '教师待定'}
              {session.nature ? ` · ${session.nature}` : ''}
              {typeof session.credit === 'number' ? ` · ${session.credit} 学分` : ''}
            </Text>
          </View>

          <View style={{ marginTop: space.md }}>
            <KeyValueRow label="课程名称" value={session.name} />
            <KeyValueRow
              label="上课时间"
              value={`${WEEKDAY_FULL[session.weekday - 1]} ${sessionPeriodLabel(session)}`}
            />
            <KeyValueRow label="节次时间" value={sessionTimeLabel(session) || '—'} />
            <KeyValueRow label="上课周次" value={session.rawWeeks ?? summarizeWeeks(session.weeks)} />
            <KeyValueRow label="上课教室" value={session.room || '待定'} />
            <KeyValueRow label="任课教师" value={session.teacher || '待定'} />
            {session.nature ? <KeyValueRow label="课程性质" value={session.nature} /> : null}
            {typeof session.credit === 'number' ? <KeyValueRow label="学分" value={`${session.credit} 学分`} /> : null}
            {session.courseCode ? <KeyValueRow label="课程代码" value={session.courseCode} /> : null}
            {session.note ? <KeyValueRow label="备注" value={session.note} /> : null}
          </View>

          <Divider style={{ marginTop: space.sm }} />
          <Text style={[text.micro, { color: colors.tertiary, marginTop: space.md }]}>
            课程色由课程名称稳定散列生成，同一门课在不同周次保持同一色系。
          </Text>
        </>
      ) : null}
    </SpringBottomSheet>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    marginTop: space.xs,
  },
  bannerTitle: {
    fontFamily: fontSans,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
});

export default CourseDetailSheet;
