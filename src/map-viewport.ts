import type { Point } from './model';

export const mapTileSize = 256;
export const minMapZoom = 5;
export const maxMapZoom = 19;
const radians = Math.PI / 180;

export function project(point: Point, scale: number) {
  const sinus = Math.sin(Math.max(-85.05112878, Math.min(85.05112878, point.lat)) * radians);
  return {
    x: (point.lng + 180) / 360 * scale,
    y: (0.5 - Math.log((1 + sinus) / (1 - sinus)) / (4 * Math.PI)) * scale,
  };
}

export function unproject(x: number, y: number, scale: number): Point {
  return {
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) / radians,
    lng: x / scale * 360 - 180,
  };
}

export function fitMarketPins(points: readonly Point[], width: number, height: number) {
  if (!points.length || !width || !height) return null;
  const projected = points.map(point => project(point, 1));
  const xs = projected.map(point => point.x);
  const ys = projected.map(point => point.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const sidePadding = 24;
  const topPadding = 40;
  const bottomPadding = 12;
  const fitScale = Math.min(Math.max(1, width - 2 * sidePadding) / (right - left),
    Math.max(1, height - topPadding - bottomPadding) / (bottom - top));
  const zoom = Math.min(maxMapZoom, Math.log2(fitScale / mapTileSize));
  const scale = mapTileSize * 2 ** zoom;
  const verticalShift = top === bottom ? 0 : (topPadding - bottomPadding) / (2 * scale);
  const center = unproject((left + right) / 2, (top + bottom) / 2 - verticalShift, 1);
  return { center, zoom };
}
