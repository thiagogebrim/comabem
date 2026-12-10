import { dfRegion } from './df-regions';
import { containsPolygon } from './location-boundary';
import type { Point } from './model';

type Boundaries = { regions: [id: number, polygons: number[][][][]][] };

export function dfLocalityAtPoint(point: Point): string | undefined {
  // Skip loading the Geoportal DF snapshot for coordinates outside its vicinity.
  const { lat, lng } = point;
  if (!(lat >= -16.06 && lat <= -15.5 && lng >= -48.3 && lng <= -47.3)) return;

  const { regions } = require('./df-locality-boundaries.json') as Boundaries;
  let regionId: number | undefined;
  for (const [id, polygons] of regions) {
    if (!polygons.some(polygon => containsPolygon(polygon, point))) continue;
    // Simplified neighboring borders can overlap. Let the geocoder resolve those points.
    if (regionId !== undefined) return;
    regionId = id;
  }

  const region = dfRegion(regionId);
  return region && `${region.name} · DF`;
}
