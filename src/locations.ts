import bostonBoundary from './boston-boundary.json';
import catalog from './municipalities.json';
import { bostonCity, type City, type Country, type Point } from './model';

const cityGroups = new Map<string, City[]>();
const centers = new Map<number, Point>();
const stateCenters = new Map<string, Point>();
for (const [id, name, state, lat, lng] of catalog as [number, string, string, number?, number?][]) {
  const cities = cityGroups.get(state) ?? [];
  cities.push({ id, name, state });
  cityGroups.set(state, cities);
  if (lat !== undefined && lng !== undefined) {
    centers.set(id, { lat, lng });
    if (!stateCenters.has(state)) stateCenters.set(state, { lat, lng });
  }
}
const compareCityNames = new Intl.Collator('pt-BR').compare;
for (const cities of cityGroups.values()) cities.sort((a, b) => compareCityNames(a.name, b.name));
centers.set(bostonCity.id, { lat: 42.3601, lng: -71.0589 });

export function localCities(state: string, country: Country = 'BR') {
  return country === 'US' ? (state === bostonCity.state ? [bostonCity] : []) : cityGroups.get(state) ?? [];
}
export function cityCenter(city: City) {
  return centers.get(city.id) ?? stateCenters.get(city.state) ?? { lat: -14.2, lng: -51.9 };
}
export function hasCityCenter(city: City) { return centers.has(city.id); }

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
  const inBoston = bostonBoundary.polygons.some(([outline, ...holes]) =>
    containsPoint(outline, point) && !holes.some(hole => containsPoint(hole, point)));
  return inBoston ? bostonCity : undefined;
}
