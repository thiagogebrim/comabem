import type { Point } from './model';

function ringContainsPoint(ring: number[][], { lat, lng }: Point) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [x, y] = ring[index];
    const [previousX, previousY] = ring[previous];
    if ((y > lat) !== (previousY > lat) && lng < x + (previousX - x) * (lat - y) / (previousY - y)) {
      inside = !inside;
    }
  }
  return inside;
}

export function containsPolygon(rings: number[][][], point: Point) {
  const [outline, ...holes] = rings;
  return !!outline && ringContainsPoint(outline, point) && !holes.some(hole => ringContainsPoint(hole, point));
}
