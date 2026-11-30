import { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../i18n';
import { C } from '../theme';
import { Icon, ICON } from './Icon';
import { Circle, Row, Txt } from './kit';

/** A secondary screen with a back button and a title. The bottom padding leaves room for رُفيدة's floating bar. */
export function Screen({ title, children }: { title: string; children: ReactNode }) {
  const { t, rtl } = useT();
  const insets = useSafeAreaInsets();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/home'));
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 120, gap: 14 }}>
        {/* iOS style: the back button sits at the leading edge (the right in Arabic), the title right after it. */}
        <Row gap={12}>
          <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={t('back')} hitSlop={8}>
            <Circle size={42}><Icon d={rtl ? ICON.chevronRight : ICON.chevronLeft} /></Circle>
          </Pressable>
          <Txt size={28} weight="700" style={{ flex: 1 }} lines={1}>{title}</Txt>
        </Row>
        {children}
      </ScrollView>
    </View>
  );
}
