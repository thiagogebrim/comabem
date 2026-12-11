import { t } from './circuito-language';
import { dfRegion, federalDistrictCityId } from './df-regions';

export type Country = 'BR' | 'US';
export type City = { id: number; name: string; state: string; country?: Country; dfRegionId?: number | null };
export const bostonCity: City = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
export const cityCountry = (city?: City | null): Country => city?.country ?? (city && city.id >= 100_000_000 && city.id < 300_000_000 ? 'US' : 'BR');
export type Point = { lat: number; lng: number };
export type Location = { cityId: number; address: string; point: Point | null };
export type Account = { id: string; email: string };

function normalizePhone(input: string) {
  const digits = input.replace(/\D/g, '');
  const phone = digits.length === 10 || digits.length === 11 ? '55' + digits : digits;
  return /^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$/.test(phone) ? phone : null;
}

function displayBrazilianPhone(value: string) {
  const phone = normalizePhone(value);
  return phone ? '(' + phone.slice(2, 4) + ') ' + phone.slice(4, -4) + '-' + phone.slice(-4) : value;
}

export function normalizeCircuitoPhone(input: string, country: Country = 'BR') {
  const digits = input.replace(/\D/g, '');
  const northAmerican = country === 'US' && digits.length === 10 ? '1' + digits : digits;
  if (/^1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(northAmerican)) return northAmerican;
  return country === 'US' && !/^55[0-9]{10,11}$/.test(digits) ? null : normalizePhone(input);
}

export function displayCircuitoPhone(value: string, country: Country = 'BR') {
  const phone = normalizeCircuitoPhone(value, country);
  return phone?.startsWith('1')
    ? '+1 (' + phone.slice(1, 4) + ') ' + phone.slice(4, 7) + '-' + phone.slice(7)
    : displayBrazilianPhone(value);
}

function coordinateBounds(country?: Country, maxLatitude = 90) {
  return country === 'BR' ? { south: -35, north: 6, west: -75, east: -28 }
    : { south: -maxLatitude, north: maxLatitude, west: -180, east: 180 };
}

export function validPoint(point: Point, country?: Country) {
  const { south, north, west, east } = coordinateBounds(country);
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
    point.lat >= south && point.lat <= north && point.lng >= west && point.lng <= east;
}

export function clampMapCenter(point: Point, country?: Country): Point {
  const { south, north, west, east } = coordinateBounds(country, 85);
  return { lat: Math.max(south, Math.min(north, point.lat)), lng: Math.max(west, Math.min(east, point.lng)) };
}

export function normalizeInstagram(input: string) {
  const handle = input.trim().replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
    .split(/[?#]/, 1)[0].replace(/\/$/, '').replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
}

export function instagramUrl(handle: string) { return 'https://www.instagram.com/' + encodeURIComponent(handle) + '/'; }
export function mapsUrl(location: Location, cities: City[]) {
  if (location.point) {
    return 'https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent(location.point.lat + ',' + location.point.lng);
  }
  const city = cities.find(item => item.id === location.cityId);
  const country = cityCountry(city) === 'US' ? 'United States' : 'Brasil';
  const query = [location.address, city?.name, city?.state, country].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

export function photoUri(photo: string) { return 'data:image/jpeg;base64,' + photo; }

export function formatPriceInput(cents: number | null | undefined, country: Country) {
  return cents == null ? '' : new Intl.NumberFormat(country === 'US' ? 'en-US' : 'pt-BR', {
    useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(cents / 100);
}

function priceWithoutCurrency(input: string, country: Country) {
  return input.trim().replace(country === 'US' ? /^(?:(?:US\s*)?\$|USD)\s*/i : /^R\$\s*/i, '');
}

export function parsePrice(input: string, country: Country = 'BR'): number | null {
  const us = country === 'US';
  const value = priceWithoutCurrency(input, country);
  const match = us
    ? /^(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.([0-9]{0,2}))?$/.exec(value) ?? /^(\d{1,7}),([0-9]{0,2})$/.exec(value)
    : /^(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})(?:,([0-9]{0,2}))?$/.exec(value) ?? /^(\d{1,7})\.([0-9]{0,2})$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1].replace(us ? /,/g : /\./g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= 999999999 ? cents : null;
}

export function normalizePriceInput(input: string, country: Country): string | undefined {
  const match = /^(\d{0,7})([.,]\d{0,2})?$/.exec(priceWithoutCurrency(input, country));
  if (match) {
    const [, whole, fraction] = match;
    const separator = country === 'US' ? '.' : ',';
    return fraction ? (whole || '0') + separator + fraction.slice(1) : whole;
  }
  const cents = parsePrice(input, country);
  return cents == null ? undefined : formatPriceInput(cents, country);
}

export function cityDisplayName(city: City) {
  return (city.id === federalDistrictCityId ? dfRegion(city.dfRegionId)?.name : undefined) ?? city.name;
}

export function cityLabel(city: City) {
  return cityDisplayName(city) + ' · ' + city.state + (cityCountry(city) === 'US' ? ' · ' + t('EUA') : '');
}

export function normalizeSearch(input: string) {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
}

