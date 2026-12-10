import { containsPolygon } from './location-boundary';
import type { Point } from './model';
import { loadUsBoundaries, usBoundaries, type Bounds } from './us-geography';

// The Census 2025 cartographic boundaries cover Massachusetts and New Hampshire.
const coverage: Bounds = [-73.51, 41.23, -69.92, 45.31];

function inBounds([west, south, east, north]: Bounds, { lat, lng }: Point) {
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

export function loadUsLocalities(point: Point) {
  return inBounds(coverage, point) ? loadUsBoundaries() : Promise.resolve();
}

export function usLocalityAtPoint(point: Point): string | undefined {
  if (!inBounds(coverage, point)) return undefined;
  const states = usBoundaries()?.states;
  if (!states) return undefined;
  for (const [state, localities] of Object.entries(states)) {
    for (const [name, bounds, polygons] of localities) {
      if (inBounds(bounds, point) && polygons.some(rings => containsPolygon(rings, point))) {
        return `${name} · ${state}`;
      }
    }
  }
  return undefined;
}
