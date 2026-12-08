import { localCities } from './locations';
import { cityCountry, cityDisplayName, normalizeSearch, type City, type Country, type Point } from './model';

const states: Record<string, string> = {

  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',

  DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso',

  MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',

  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',

  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',

};

export type AddressResult = { address: string; city?: City; country?: string };
export type AddressMatch = AddressResult & { point: Point };
export function parseAddress(properties: Record<string, unknown>): AddressResult {
  const text = (key: string) => typeof properties[key] === 'string' ? (properties[key] as string).trim() : '';
  const country = text('countrycode').toUpperCase();
  const stateNames = country === 'US' ? { MA: 'Massachusetts' } : states;
  const state = Object.entries(stateNames).find(([code, name]) =>
    normalizeSearch(text('state')) === normalizeSearch(name) || text('state').toUpperCase() === code)?.[0];
  const cityName = text('city') || text('county');
  const city = (country === 'BR' || country === 'US') && state
    ? localCities(state, country).find(item => normalizeSearch(item.name) === normalizeSearch(cityName)) : undefined;
  const street = (country === 'US'
    ? [text('housenumber'), text('street')].filter(Boolean).join(' ')
    : [text('street'), text('housenumber')].filter(Boolean).join(', ')) || text('name');
  return { address: [street, text('district')].filter(Boolean).join(' - ').slice(0, 160), city, country };
}

const cache = new Map<string, AddressResult>();
const searchCache = new Map<string, AddressMatch>();

export async function findAddress(address: string, city?: City, signal?: AbortSignal): Promise<AddressMatch> {
  const region = cityCountry(city);
  const regionLabel = region === 'US' ? 'United States' : 'Brasil';
  const queries: [string, Country][] = city ? [
    [[address.trim(), cityDisplayName(city), city.state, regionLabel].join(', '), region],
    [[address.trim(), regionLabel].join(', '), region],
  ] : [[address.trim() + ', Brasil', 'BR'], [address.trim() + ', United States', 'US']];
  const key = normalizeSearch(queries[0][0]);
  const cached = searchCache.get(key);
  if (cached) return cached;
  const base = process.env.EXPO_PUBLIC_ADDRESS_GEOCODER_URL || 'https://photon.komoot.io/api';
  for (const [query, expectedCountry] of queries) {
    const url = new URL(base);
    url.searchParams.set('q', query); url.searchParams.set('limit', '1');
    const response = await fetch(url.toString(), { signal });
    if (!response.ok) continue;
    const data = await response.json();
    const feature = data.features?.[0];
    const coordinates = feature?.geometry?.coordinates;
    if (!feature?.properties || !Array.isArray(coordinates) || coordinates.length < 2) continue;
    const point = { lat: Number(coordinates[1]), lng: Number(coordinates[0]) };
    const resolved = parseAddress(feature.properties);
    if (expectedCountry === 'US' ? !resolved.city || resolved.country !== 'US' ||
      !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || point.lat < 42.2 || point.lat > 42.5 ||
      point.lng < -71.25 || point.lng > -70.85 : !validBrazilPoint(point)) continue;
    const result = { ...resolved, point };
    searchCache.set(key, result);
    return result;
  }
  throw new Error('address_unavailable');
}

function validBrazilPoint(point: Point) {
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) && point.lat >= -35 && point.lat <= 6 && point.lng >= -75 && point.lng <= -28;
}

export async function reverseAddress(point: Point, signal?: AbortSignal): Promise<AddressResult> {
  const key = point.lat.toFixed(5) + '/' + point.lng.toFixed(5);
  const cached = cache.get(key);
  if (cached) return cached;
  const base = process.env.EXPO_PUBLIC_REVERSE_GEOCODER_URL || 'https://photon.komoot.io/reverse';
  const url = new URL(base);
  url.searchParams.set('lat', String(point.lat)); url.searchParams.set('lon', String(point.lng));
  url.searchParams.set('limit', '1');
  url.searchParams.append('layer', 'house'); url.searchParams.append('layer', 'street');
  const response = await fetch(url.toString(), { signal });
  if (!response.ok) throw new Error('address_unavailable');
  const data = await response.json();
  const properties = data.features?.[0]?.properties;
  if (!properties) throw new Error('address_unavailable');
  const result = parseAddress(properties);
  cache.set(key, result);
  return result;
}
