import { bostonCity, cityCountry, type City, type Country, type Point } from './model';
import { dfRegion, federalDistrictCityId } from './df-regions';
import { containsPolygon } from './location-boundary';
import { loadUsLocalities, usLocalityAtPoint } from './us-localities';
import { loadUsCities, usMunicipalities } from './us-geography';
import usTimeZones from './us-city-time-zones.json';
import { dfLocalityAtPoint } from './df-localities';

type Municipality = [number, string, string, number?, number?, string?];
const bostonCenter = { lat: 42.3601, lng: -71.0589 };
const sortedStates = new Set<string>();
let brazilCatalog: ReturnType<typeof indexMunicipalities> | undefined;
let usCatalog: ReturnType<typeof indexMunicipalities> | undefined;

function indexMunicipalities(catalog: Municipality[], country: Country) {
  const cityGroups = new Map<string, City[]>();
  const centers = new Map<number, Point>();
  const stateCenters = new Map<string, Point>();
  for (const [id, name, state, lat, lng] of catalog) {
    const cities = cityGroups.get(state) ?? [];
    cities.push(country === 'US' ? { id, name, state, country } : { id, name, state });
    cityGroups.set(state, cities);
    if (lat !== undefined && lng !== undefined) {
      centers.set(id, { lat, lng });
      if (!stateCenters.has(state)) stateCenters.set(state, { lat, lng });
    }
  }
  return { cityGroups, centers, stateCenters };
}

function municipalityIndex(country: Country) {
  if (country === 'BR') return brazilCatalog ??= indexMunicipalities(require('./municipalities.json') as Municipality[], country);
  if (!usCatalog) {
    const states = usMunicipalities();
    if (!states) return;
    const entries = Object.entries(states).flatMap(([state, places]) =>
      places.map<Municipality>(([id, name, lat, lng, zone]) => [id, name, state, lat, lng, zone]));
    usCatalog = indexMunicipalities(entries, country);
  }
  return usCatalog;
}

export function localCities(state: string, country: Country = 'BR') {
  const cities = municipalityIndex(country)?.cityGroups.get(state);
  if (!cities) return [];
  const key = country + '/' + state;
  if (!sortedStates.has(key)) {
    const compare = new Intl.Collator(country === 'US' ? 'en-US' : 'pt-BR').compare;
    cities.sort((a, b) => compare(a.name, b.name));
    sortedStates.add(key);
  }
  return cities;
}
export function cityCenter(city: City) {
  if (city.id === bostonCity.id) return bostonCenter;
  const region = city.id === federalDistrictCityId ? dfRegion(city.dfRegionId) : undefined;
  if (region) return region.point;
  const catalog = municipalityIndex(cityCountry(city));
  return catalog?.centers.get(city.id) ?? catalog?.stateCenters.get(city.state)
    ?? (cityCountry(city) === 'US' ? { lat: 39.5, lng: -98.35 } : { lat: -14.2, lng: -51.9 });
}
export function hasCityCenter(city: City) {
  return city.id === bostonCity.id || !!municipalityIndex(cityCountry(city))?.centers.has(city.id);
}

export function loadCityCatalog(country?: Country) {
  return country === 'US' ? loadUsCities() : Promise.resolve();
}

export function cityTimeZone(city?: City) {
  if (!city || cityCountry(city) !== 'US') return 'America/Sao_Paulo';
  const exceptions: Partial<Record<number, string>> = usTimeZones.exceptions;
  const defaults: Partial<Record<string, string>> = usTimeZones.defaults;
  return exceptions[city.id] ?? defaults[city.state] ?? 'America/New_York';
}

export function cityAtDevicePoint(point: Point): City | undefined {
  const bostonBoundary = require('./boston-boundary.json') as typeof import('./boston-boundary.json');
  const inBoston = bostonBoundary.polygons.some(rings => containsPolygon(rings, point));
  return inBoston ? bostonCity : undefined;
}

export function localityAtDevicePoint(point: Point): string | undefined {
  return usLocalityAtPoint(point) ?? dfLocalityAtPoint(point);
}

export async function loadDeviceLocality(point: Point) {
  await loadUsLocalities(point).catch(() => {});
  return localityAtDevicePoint(point);
}
