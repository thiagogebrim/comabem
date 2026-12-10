import { validPoint, type Point } from './model';

// IBAMA PAMGIA publishes nationwide IBGE municipality polygons as a public query layer.
const municipalities = 'https://pamgia.ibama.gov.br/server/rest/services/BasesSincronizadas/lim_municipios_ibge_a/FeatureServer/0/query';
const stateCodes = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

export async function ibgeLocalityAtPoint(point: Point, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted || !validPoint(point, 'BR')) return;

  const { lat, lng } = point;
  const url = new URL(municipalities);
  url.search = new URLSearchParams({
    geometry: `${lng.toFixed(3)},${lat.toFixed(3)}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'false',
    outFields: 'cd_mun,nm_mun,sigla_uf',
    f: 'json',
  }).toString();

  try {
    const response = await fetch(url.toString(), { signal });
    if (!response.ok || signal?.aborted) return;
    const payload = await response.json();
    if (signal?.aborted || payload?.error || payload?.exceededTransferLimit ||
      !Array.isArray(payload?.features) || payload.features.length !== 1) return;

    const place = payload.features[0]?.attributes;
    if (typeof place?.cd_mun !== 'string' || !/^\d{7}$/.test(place.cd_mun) ||
      typeof place.nm_mun !== 'string' || typeof place.sigla_uf !== 'string') return;

    const city = place.nm_mun.trim();
    const state = place.sigla_uf.trim();
    if (city && stateCodes.has(state)) return `${city} · ${state}`;
  } catch {
    return undefined;
  }
}
