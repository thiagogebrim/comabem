import type { City, Listing, ListingStatus } from './model';

export const maximumAdDays = 7;

function adZone(cities: readonly City[]) {
  const city = cities.reduce<City | undefined>((first, item) => !first || item.id < first.id ? item : first, undefined);
  if (!city) return 'America/Sao_Paulo';
  if (city.id === 2605459) return 'America/Noronha';
  if ([1300060, 1300201, 1300607, 1301407, 1301506, 1301654, 1301803, 1301951, 1302306, 1303908, 1304062].includes(city.id))
    return 'America/Eirunepe';
  const zones: Record<string, string> = {
    AC: 'America/Rio_Branco', AM: 'America/Manaus', RR: 'America/Manaus', RO: 'America/Porto_Velho',
    MT: 'America/Cuiaba', MS: 'America/Campo_Grande',
  };
  return zones[city.state] ?? 'America/Sao_Paulo';
}

export function adToday(cities: readonly City[], now = new Date(), zone = adZone(cities)) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value ?? '').join('-');
}

export function addAdDays(date: string, days: number) {
  const utc = new Date(date + 'T00:00:00Z');
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

function midnight(date: string, zone: string) {
  const utc = new Date(date + 'T00:00:00Z');
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(utc);
  const [year, month, day, hour, minute] = ['year', 'month', 'day', 'hour', 'minute']
    .map(type => Number(parts.find(part => part.type === type)?.value));
  const localAtUtc = Date.UTC(year, month - 1, day, hour, minute);
  return new Date(2 * utc.getTime() - localAtUtc).toISOString();
}

export function adWindow(startDate: string, endDate: string, cities: readonly City[], zone = adZone(cities)) {
  return { startDate, endDate, activeFrom: midnight(startDate, zone), activeUntil: midnight(addAdDays(endDate, 1), zone), scheduleZone: zone };
}

export function adStatus(ad: Listing, now = Date.now()): ListingStatus {
  if (ad.status !== 'published' && ad.status !== 'scheduled' && ad.status !== 'review') return ad.status;
  if (ad.activeUntil && Date.parse(ad.activeUntil) <= now) return 'expired';
  if (ad.status === 'review') return 'review';
  return ad.activeFrom && Date.parse(ad.activeFrom) > now ? 'scheduled' : 'published';
}

