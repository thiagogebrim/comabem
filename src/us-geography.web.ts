import type { UsBoundaryData, UsMunicipality } from './us-geography';

let cities: Record<string, UsMunicipality[]> | undefined;
let boundaries: UsBoundaryData | undefined;
let citiesRequest: Promise<void> | undefined;
let boundariesRequest: Promise<void> | undefined;

export function usMunicipalities() { return cities; }
export function usBoundaries() { return boundaries; }

export function loadUsCities() {
  citiesRequest ??= import('./us-municipalities.json').then(module => {
    cities = module.default as unknown as Record<string, UsMunicipality[]>;
  }).catch(() => {
    citiesRequest = undefined;
    throw new Error('network_unavailable');
  });
  return citiesRequest;
}

export function loadUsBoundaries() {
  boundariesRequest ??= import('./us-locality-boundaries.json').then(module => {
    boundaries = module.default as unknown as UsBoundaryData;
  }).catch(() => {
    boundariesRequest = undefined;
    throw new Error('network_unavailable');
  });
  return boundariesRequest;
}
