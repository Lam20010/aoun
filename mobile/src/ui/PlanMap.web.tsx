// On the web there is no native map: a simple drawn map from home to the appointment, in the app's colours.
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { Slot } from '../types';
import { C, scheme } from '../theme';

export function PlanMap({ height = 230 }: { slot: Slot; height?: number; title?: string }) {
  const ground = scheme === 'dark' ? '#1D3025' : '#EEF3EC';
  return (
    <View style={{ height, borderRadius: 22, overflow: 'hidden', backgroundColor: ground }}>
      <Svg width="100%" height={height} viewBox="0 0 340 230" preserveAspectRatio="xMidYMid slice">
        <Rect x="0" y="0" width="340" height="230" fill={ground} />
        <Path d="M0 160 H340 M120 0 V230 M0 60 H340 M250 0 V230" stroke={scheme === 'dark' ? '#2E4436' : '#FFFFFF'} strokeWidth="14" />
        <Path d="M60 190 H120 V60 H230" stroke={C.tealMid} strokeWidth="5" fill="none" strokeLinecap="round" strokeDasharray="2 9" />
        <Circle cx="60" cy="190" r="10" fill={C.blue} />
        <Circle cx="230" cy="60" r="13" fill={C.teal} />
        <Circle cx="230" cy="60" r="5" fill="#FFFFFF" />
      </Svg>
    </View>
  );
}
