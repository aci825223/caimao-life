import React from 'react';
import { router } from 'expo-router';
import { Compass } from 'lucide-react-native';
import { EmptyState, PageScroll, PillButton } from '@/components/ui';

export default function NotFoundScreen() {
  return (
    <PageScroll contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <EmptyState
        icon={Compass}
        title="页面走丢了"
        description="这个页面不存在，回到课表继续看看吧。"
        action={<PillButton label="回到课表" onPress={() => router.replace('/')} />}
      />
    </PageScroll>
  );
}
