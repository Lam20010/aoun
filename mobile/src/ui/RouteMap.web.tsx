// On the web there is no native map: the route is drawn from the server's points instead.
import { C } from '../theme';
import { RouteDrawn } from './RouteDrawn';

export function RouteMap({ points, height = 240, title, color = C.tealMid }: { points: [number, number][]; height?: number; title?: string; color?: string }) {
  return <RouteDrawn points={points.length ? points : [[0, 0], [0, 0]]} height={height} title={title} color={color} />;
}
