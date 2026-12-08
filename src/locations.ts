import { bostonCity, type City, type Country, type Point } from './model';
import { dfRegion, federalDistrictCityId } from './df-regions';

type Municipality = [number, string, string, number?, number?];
const bostonCenter = { lat: 42.3601, lng: -71.0589 };
const sortedStates = new Set<string>();
let catalogIndex: ReturnType<typeof indexMunicipalities> | undefined;

function indexMunicipalities(catalog: Municipality[]) {
  const cityGroups = new Map<string, City[]>();
  const centers = new Map<number, Point>();
  const stateCenters = new Map<string, Point>();
  for (const [id, name, state, lat, lng] of catalog) {
    const cities = cityGroups.get(state) ?? [];
    cities.push({ id, name, state });
    cityGroups.set(state, cities);
    if (lat !== undefined && lng !== undefined) {
      centers.set(id, { lat, lng });
      if (!stateCenters.has(state)) stateCenters.set(state, { lat, lng });
    }
  }
  return { cityGroups, centers, stateCenters };
}

function municipalityIndex() {
  return catalogIndex ??= indexMunicipalities(require('./municipalities.json') as Municipality[]);
}

export function localCities(state: string, country: Country = 'BR') {
  if (country === 'US') return state === bostonCity.state ? [bostonCity] : [];
  const cities = municipalityIndex().cityGroups.get(state);
  if (!cities) return [];
  if (!sortedStates.has(state)) {
    const compare = new Intl.Collator('pt-BR').compare;
    cities.sort((a, b) => compare(a.name, b.name));
    sortedStates.add(state);
  }
  return cities;
}
export function cityCenter(city: City) {
  if (city.id === bostonCity.id) return bostonCenter;
  const region = city.id === federalDistrictCityId ? dfRegion(city.dfRegionId) : undefined;
  if (region) return region.point;
  const { centers, stateCenters } = municipalityIndex();
  return centers.get(city.id) ?? stateCenters.get(city.state) ?? { lat: -14.2, lng: -51.9 };
}
export function hasCityCenter(city: City) {
  return city.id === bostonCity.id || municipalityIndex().centers.has(city.id);
}

function containsPoint(ring: number[][], { lat, lng }: Point) {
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

export function cityAtDevicePoint(point: Point): City | undefined {
  const bostonBoundary = require('./boston-boundary.json') as typeof import('./boston-boundary.json');
  const inBoston = bostonBoundary.polygons.some(([outline, ...holes]) =>
    containsPoint(outline, point) && !holes.some(hole => containsPoint(hole, point)));
  return inBoston ? bostonCity : undefined;
}
