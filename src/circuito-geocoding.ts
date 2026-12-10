import { censusLocalityAtPoint, usStateNames } from './census-locality';
import { dfRegions, federalDistrictCityId } from './df-regions';
import { ibgeLocalityAtPoint } from './ibge-locality';
import { cityCenter, loadCityCatalog, loadDeviceLocality, localCities } from './locations';
import { cityCountry, cityDisplayName, normalizeSearch, validPoint, type City, type Country, type Point } from './model';

const states: Record<string, string> = {

  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',

  DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso',

  MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',

  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',

  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',

};

export type AddressResult = { address: string; city?: City; country?: string };
export type AddressMatch = AddressResult & { point: Point };
function stateCode(value: string, country: string) {
  const stateNames = country === 'US' ? usStateNames : country === 'BR' ? states : {};
  return Object.entries(stateNames).find(([code, name]) =>
    value.toUpperCase() === code || normalizeSearch(value) === normalizeSearch(name))?.[0];
}

function catalogCity(name: string, state: string, country: Country, point?: Point): City | undefined {
  const key = normalizeSearch(name);
  const cities = localCities(state, country);
  if (country === 'BR' && state === 'DF') {
    const region = dfRegions.find(item => normalizeSearch(item.name) === key);
    const brasilia = cities.find(item => item.id === federalDistrictCityId);
    if (region && brasilia) return { ...brasilia, dfRegionId: region.id };
  }
  const exact = cities.filter(item => normalizeSearch(item.name) === key);
  const matches = exact.length || country !== 'US' ? exact
    : cities.filter(item => normalizeSearch(item.name).replace(/ city$/, '') === key.replace(/ city$/, ''));
  if (matches.length <= 1) return matches[0];
  if (!point) return;
  const longitudeScale = Math.cos(point.lat * Math.PI / 180);
  const distance = (city: City) => {
    const center = cityCenter(city);
    return (center.lat - point.lat) ** 2 + ((center.lng - point.lng) * longitudeScale) ** 2;
  };
  return matches.reduce((nearest, item) => distance(item) < distance(nearest) ? item : nearest);
}

export function cityForLocality(label: string | undefined, point: Point, country?: string) {
  const [name, state] = label?.split(' · ') ?? [];
  if (!name || !state) return;
  if ((country === 'US' || !country) && state in usStateNames && !validPoint(point, 'BR')) {
    return catalogCity(name, state, 'US', point);
  }
  if ((country === 'BR' || !country) && state in states && validPoint(point, 'BR')) {
    return catalogCity(name, state, 'BR', point);
  }
}

export function parseAddress(properties: Record<string, unknown>, point?: Point): AddressResult {
  const text = (key: string) => typeof properties[key] === 'string' ? (properties[key] as string).trim() : '';
  const country = text('countrycode').toUpperCase();
  const state = stateCode(text('state'), country);
  let city: City | undefined;
  if (country === 'BR' && state === 'DF') {
    const region = [text('district'), text('locality'), text('city')]
      .map(name => catalogCity(name, state, country, point)).find(match => match?.dfRegionId != null);
    city = region ?? catalogCity(text('city') || text('county'), state, country, point);
  } else if (state && (country === 'BR' || country === 'US')) {
    city = catalogCity(text('city') || (country === 'BR' ? text('county') : ''), state, country, point);
  }
  const street = (country === 'US'
    ? [text('housenumber'), text('street')].filter(Boolean).join(' ')
    : [text('street'), text('housenumber')].filter(Boolean).join(', ')) || text('name');
  const district = text('district');
  const address = country === 'US' || /^ward\s+\d+$/i.test(district) ? street : [street, district].filter(Boolean).join(' - ');
  return { address: address.slice(0, 160), city, country };
}

const cache = new Map<string, AddressResult>();
const searchCache = new Map<string, AddressMatch>();
const localityCache = new Map<string, string>();
const publicPhotonReverseUrl = 'https://photon.komoot.io/reverse';

function localityLabel(properties: Record<string, unknown>) {
  const text = (key: string) => typeof properties[key] === 'string' ? properties[key].trim() : '';
  const country = text('countrycode').toUpperCase();
  const stateName = text('state');
  const state = stateCode(stateName, country) ?? stateName;
  const type = text('type');
  const placeType = text('osm_key') === 'place' ? text('osm_value') : '';
  const isCity = type === 'city' || ['city', 'town', 'village', 'municipality'].includes(placeType);
  const isLocality = isCity || type === 'district' || type === 'locality' ||
    ['locality', 'suburb', 'quarter', 'neighbourhood', 'hamlet'].includes(placeType);
  const name = isLocality ? text('name') : '';
  const city = text('city');
  if (country === 'BR' && state === 'DF') {
    for (const candidate of [text('district'), text('locality'), name, city, text('county')]) {
      if (!candidate) continue;
      const region = dfRegions.find(item => normalizeSearch(item.name) === normalizeSearch(candidate));
      if (region) return `${region.name} · DF`;
    }
  }
  const place = (isCity && name) || city || text('district') || text('locality') || name;
  return place ? [place, state].filter(Boolean).join(' · ') : undefined;
}

async function officialLocality(point: Point, signal?: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  // Leave part of the discovery lookup budget for the worldwide provider.
  const timer = setTimeout(cancel, 3_000);
  try {
    const name = await censusLocalityAtPoint(point, controller.signal)
      ?? await ibgeLocalityAtPoint(point, controller.signal);
    return controller.signal.aborted ? undefined : name;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

async function photonLocality(base: string, lat: string, lon: string, signal?: AbortSignal) {
  try {
    const url = new URL(base);
    url.searchParams.set('lat', lat);
    url.searchParams.set('lon', lon);
    url.searchParams.set('limit', '3');
    url.searchParams.delete('layer');
    for (const layer of ['city', 'district', 'locality']) url.searchParams.append('layer', layer);
    const response = await fetch(url.toString(), { signal });
    if (!response.ok) return undefined;
    const data = await response.json();
    if (signal?.aborted || !Array.isArray(data?.features)) return undefined;
    for (const feature of data.features) {
      const properties = feature?.properties;
      const label = properties && typeof properties === 'object' ? localityLabel(properties) : undefined;
      if (label) return label;
    }
  } catch {
    return undefined;
  }
}

export async function reverseLocality(point: Point, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted || !validPoint(point)) return undefined;
  const lat = point.lat.toFixed(3);
  const lon = point.lng.toFixed(3);
  const key = `${lat}/${lon}`;
  const cached = localityCache.get(key);
  if (cached) return cached;

  const configuredProvider = process.env.EXPO_PUBLIC_REVERSE_GEOCODER_URL;
  let name = configuredProvider ? undefined
    : await officialLocality({ lat: Number(lat), lng: Number(lon) }, signal);
  if (!name && !signal?.aborted) {
    name = await photonLocality(configuredProvider || publicPhotonReverseUrl, lat, lon, signal);
  }
  if (signal?.aborted || !name) return undefined;
  localityCache.set(key, name);
  return name;
}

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
    await loadCityCatalog(expectedCountry);
    if (signal?.aborted) break;
    const resolved = parseAddress(feature.properties, point);
    if (expectedCountry === 'US' ? resolved.country !== 'US' || !resolved.city || !validPoint(point)
      : !validPoint(point, 'BR')) continue;
    const result = { ...resolved, point };
    searchCache.set(key, result);
    return result;
  }
  throw new Error('address_unavailable');
}

export async function reverseAddress(point: Point, signal?: AbortSignal): Promise<AddressResult> {
  if (!validPoint(point) || signal?.aborted) throw new Error('address_unavailable');
  const key = point.lat.toFixed(5) + '/' + point.lng.toFixed(5);
  const cached = cache.get(key);
  if (cached) return cached;
  const base = process.env.EXPO_PUBLIC_REVERSE_GEOCODER_URL || publicPhotonReverseUrl;
  const url = new URL(base);
  url.searchParams.set('lat', String(point.lat)); url.searchParams.set('lon', String(point.lng));
  url.searchParams.set('limit', '1');
  url.searchParams.append('layer', 'house'); url.searchParams.append('layer', 'street');
  const offlineLocality = loadDeviceLocality(point);
  const catalog = loadCityCatalog(validPoint(point, 'BR') ? 'BR' : 'US').catch(() => {});
  let result: AddressResult = { address: '' };
  try {
    const response = await fetch(url.toString(), { signal });
    if (response.ok) {
      const data = await response.json();
      const properties = data.features?.[0]?.properties;
      if (properties) {
        await catalog;
        result = parseAddress(properties, point);
      }
    }
  } catch {
    // The city can still be available from geographic boundaries.
  }
  if (signal?.aborted) throw new Error('address_unavailable');
  const name = await offlineLocality;
  await catalog;
  if (signal?.aborted) throw new Error('address_unavailable');
  const city = cityForLocality(name, point, result.country)
    ?? result.city
    ?? cityForLocality(await reverseLocality(point, signal), point, result.country);
  if (signal?.aborted || !city && !result.address) throw new Error('address_unavailable');
  const resolved = { ...result, city };
  if (city && result.address) cache.set(key, resolved);
  return resolved;
}
