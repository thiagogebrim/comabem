export type UsMunicipality = [number, string, number, number, string];
export type Bounds = [west: number, south: number, east: number, north: number];
type Locality = [name: string, bounds: Bounds, polygons: number[][][][]];
export type UsBoundaryData = { states: Record<string, Locality[]> };

export function usMunicipalities(): Record<string, UsMunicipality[]> | undefined {
  return require('./us-municipalities.json');
}

export function usBoundaries(): UsBoundaryData | undefined {
  return require('./us-locality-boundaries.json');
}

export function loadUsCities() { return Promise.resolve(); }
export function loadUsBoundaries() { return Promise.resolve(); }
