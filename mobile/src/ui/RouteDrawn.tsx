// A route drawn from its own points (used where no map can be shown), styled like a light street map:
// land, blocks, a park, main and side streets, the walking path, you (blue dot) and the destination (red pin).
import { View } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as SText } from 'react-native-svg';

const LAND = '#F3F1EC', BLOCK = '#E6E3DC', PARK = '#C8E6C9', PARK_INK = '#2E7D32';
const ROAD = '#FFFFFF', ROAD_EDGE = '#DADCE0', MAIN = '#FDE293', MAIN_EDGE = '#F1C24C', LABEL = '#7A7F85';
const ROUTE = '#4285F4', ROUTE_EDGE = '#1967D2', PIN = '#EA4335';

export function RouteDrawn({ points, height = 240, title, color = ROUTE }: { points: [number, number][]; height?: number; title?: string; color?: string; dest?: string }) {
  const W = 340, H = 240, pad = 40;
  const lats = points.map((p) => p[0]), lons = points.map((p) => p[1]);
  const la0 = Math.min(...lats), la1 = Math.max(...lats), lo0 = Math.min(...lons), lo1 = Math.max(...lons);
  const sx = (W - 2 * pad) / Math.max(lo1 - lo0, 1e-4), sy = (H - 2 * pad) / Math.max(la1 - la0, 1e-4), s = Math.min(sx, sy);
  const X = (lon: number) => W / 2 + (lon - (lo0 + lo1) / 2) * s, Y = (lat: number) => H / 2 - (lat - (la0 + la1) / 2) * s;
  const d = points.map((p, i) => (i ? 'L' : 'M') + X(p[1]).toFixed(1) + ' ' + Y(p[0]).toFixed(1)).join(' ');
  const a = points[0], b = points[points.length - 1];
  const bx = X(b[1]), by = Y(b[0]);
  // Keep the destination label inside the map: above the pin, or beside it near the top edge.
  const top = by - 52 < 4, ly = top ? by - 30 : by - 52, lx = Math.min(Math.max(top ? bx - 64 : bx, 52), W - 52);
  // City blocks between the streets (streets at x 70/170/270 and y 50/125/200).
  const blocks: [number, number, number, number][] = [];
  for (const [x0, x1] of [[0, 62], [78, 162], [178, 262], [278, 340]]) {
    for (const [y0, y1] of [[0, 43], [57, 118], [132, 193], [207, 240]]) blocks.push([x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12]);
  }
  return (
    <View style={{ height, borderRadius: 22, overflow: 'hidden', backgroundColor: LAND }}>
      <Svg width="100%" height={height} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        <Rect x="0" y="0" width={W} height={H} fill={LAND} />
        {blocks.map(([x, y, w, h], i) => (i === 6 ? null : <Rect key={i} x={x} y={y} width={w} height={h} rx="4" fill={BLOCK} />))}
        <Rect x="184" y="63" width="72" height="49" rx="6" fill={PARK} />
        <SText x="220" y="92" fontSize="9" fontWeight="700" fill={PARK_INK} textAnchor="middle">حديقة الحي</SText>
        {/* Side streets, then the main street on top. */}
        <Path d="M0 50 H340 M0 200 H340 M70 0 V240 M270 0 V240" stroke={ROAD_EDGE} strokeWidth="11" />
        <Path d="M0 50 H340 M0 200 H340 M70 0 V240 M270 0 V240" stroke={ROAD} strokeWidth="9" />
        <Path d="M0 125 H340 M170 0 V240" stroke={MAIN_EDGE} strokeWidth="14" />
        <Path d="M0 125 H340 M170 0 V240" stroke={MAIN} strokeWidth="11" />
        <SText x="40" y="121" fontSize="8" fill={LABEL} textAnchor="middle">طريق الحي</SText>
        <SText x="120" y="46" fontSize="8" fill={LABEL} textAnchor="middle">شارع ١</SText>
        {/* The walking path. */}
        <Path d={d} stroke={ROUTE_EDGE} strokeWidth="8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Path d={d} stroke={color} strokeWidth="5.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {/* You are here. */}
        <Circle cx={X(a[1])} cy={Y(a[0])} r="16" fill={ROUTE} opacity={0.16} />
        <Circle cx={X(a[1])} cy={Y(a[0])} r="8" fill="#FFFFFF" />
        <Circle cx={X(a[1])} cy={Y(a[0])} r="6" fill={ROUTE} />
        {/* Destination pin. */}
        <G>
          <Path d={`M${bx} ${by} C ${bx - 3} ${by - 7}, ${bx - 11} ${by - 12}, ${bx - 11} ${by - 21} A 11 11 0 1 1 ${bx + 11} ${by - 21} C ${bx + 11} ${by - 12}, ${bx + 3} ${by - 7}, ${bx} ${by} Z`} fill={PIN} stroke="#B31412" strokeWidth="1" />
          <Circle cx={bx} cy={by - 21} r="4" fill="#B31412" />
        </G>
        {!!title && (
          <G>
            <Rect x={lx - 48} y={ly} width="96" height="18" rx="9" fill="#FFFFFF" stroke={ROAD_EDGE} strokeWidth="1" />
            <SText x={lx} y={ly + 13} fontSize="10" fontWeight="700" fill="#202124" textAnchor="middle">{title}</SText>
          </G>
        )}
      </Svg>
    </View>
  );
}
