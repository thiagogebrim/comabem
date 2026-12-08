import { t } from './circuito-language';
import { dfRegion, federalDistrictCityId } from './df-regions';

export type Country = 'BR' | 'US';
export type City = { id: number; name: string; state: string; country?: Country; dfRegionId?: number | null };
export const bostonCity: City = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
export const cityCountry = (city?: City | null): Country => city?.country ?? (city?.id === bostonCity.id ? 'US' : 'BR');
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

export function validPoint(point: Point) {
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
    point.lat >= -35 && point.lat <= 6 && point.lng >= -75 && point.lng <= -28;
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
  const query = [location.address, city?.name, city?.state, 'Brasil'].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

export function photoUri(photo: string) { return 'data:image/jpeg;base64,' + photo; }

export function parsePrice(input: string): number | null {
  const value = input.trim().replace(/^R\$\s*/i, '');
  const match = /^(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})(?:,([0-9]{1,2}))?$/.exec(value) ??
    /^(\d{1,7})\.([0-9]{1,2})$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1].replace(/\./g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= 999999999 ? cents : null;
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

