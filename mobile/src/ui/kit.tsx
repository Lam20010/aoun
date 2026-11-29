// Small building blocks that follow the app language direction and the chosen text size.
import { createContext, ReactNode, useContext } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { useApp } from '../store';
import { useT } from '../i18n';
import { C, R, fontFor, scheme, themed } from '../theme';

const SCALE = [1, 1.12, 1.25];

// The default text colour. Screens drawn on a light scene (the game) provide a dark ink here.
export const InkContext = createContext<string | null>(null);

export function Txt({ children, style, size = 15, weight = '400', color, center, lines }: {
  children: ReactNode; style?: StyleProp<TextStyle>; size?: number; weight?: TextStyle['fontWeight']; color?: string; center?: boolean; lines?: number;
}) {
  const k = SCALE[useApp((s) => s.fontScale)];
  const { rtl, lang } = useT();
  const ink = useContext(InkContext);
  return (
    <Text numberOfLines={lines} style={[{ fontSize: size * k, lineHeight: size * k * 1.45, ...fontFor(weight, lang), color: color ?? ink ?? C.ink, textAlign: center ? 'center' : rtl ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr' }, style]}>
      {children}
    </Text>
  );
}

/** A horizontal row that starts from the right in Arabic and Urdu. */
export function Row({ children, style, gap = 8 }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  const { rtl } = useT();
  return <View style={[{ flexDirection: rtl ? 'row-reverse' : 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const body = <View style={[s.card, style]}>{children}</View>;
  return onPress ? <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>{body}</Pressable> : body;
}

export function Circle({ children, size = 40, bg = C.card, style }: { children: ReactNode; size?: number; bg?: string; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}>{children}</View>;
}

/** iOS segmented control: a grey track with the chosen segment raised in white (or grey in dark mode). */
export function Segments<K extends string | number>({ items, value, onChange }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const { rtl } = useT();
  return (
    <View style={[s.seg, { flexDirection: rtl ? 'row-reverse' : 'row' }]} accessibilityRole="tablist">
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable key={String(it.key)} onPress={() => onChange(it.key)} style={[s.segItem, on && s.segOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            <Txt size={14} weight={on ? '600' : '500'} color={C.ink} center lines={1}>{it.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: R.card, padding: 16, borderWidth: 1, borderColor: C.edge },
  btn: { minHeight: 50, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 20, justifyContent: 'center' },
  seg: { backgroundColor: scheme === 'dark' ? '#2C2C2E' : '#E9ECEF', borderRadius: 10, padding: 2 },
  segItem: { flex: 1, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 8 },
  segOn: { backgroundColor: scheme === 'dark' ? '#636366' : '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
}));

export function Pill({ text, tone = 'mint' }: { text: string; tone?: 'mint' | 'amber' | 'red' | 'gray' | 'dark' }) {
  const c = { mint: [C.mintSoft, C.mint], amber: [C.amberBg, C.amberInk], red: [C.redBg, C.redInk], gray: [C.grayBg, C.inkSoft], dark: [C.dark, C.white] }[tone];
  return <View style={{ backgroundColor: c[0], borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}><Txt size={12} weight="700" color={c[1]}>{text}</Txt></View>;
}

/** iOS buttons: «dark» is the filled button, «mint» the tinted one, «ghost» the plain grey one. 50 pt tall, 12 pt corners. */
export function Button({ title, onPress, tone = 'dark', icon, disabled }: { title: string; onPress: () => void; tone?: 'dark' | 'mint' | 'ghost'; icon?: ReactNode; disabled?: boolean }) {
  const bg = { dark: C.teal, mint: C.mintSoft, ghost: scheme === 'dark' ? '#2C2C2E' : '#EEF1F4' }[tone];
  const fg = { dark: C.white, mint: C.teal, ghost: scheme === 'dark' ? C.mint : C.teal }[tone];
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
      <Row gap={8} style={{ justifyContent: 'center' }}>{icon}<Txt size={17} weight="600" color={fg} center lines={1}>{title}</Txt></Row>
    </Pressable>
  );
}

export const flagTone = (f: string | null): 'mint' | 'amber' | 'red' | 'gray' =>
  f === 'normal' || f === 'negative' ? 'mint' : f === 'high' || f === 'positive' ? 'red' : f ? 'amber' : 'gray';

/** Font for text inputs, in the app language (inputs do not go through Txt). */
export function useInputFont() {
  const { lang } = useT();
  return fontFor(400, lang);
}
