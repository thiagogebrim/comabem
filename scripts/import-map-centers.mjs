import { readFile, writeFile } from 'node:fs/promises';

const sql = await readFile(new URL('../supabase/migrations/20261001000001_locations.sql', import.meta.url), 'utf8');
const cities = [...sql.matchAll(/\((\d+), '((?:[^']|'')*)', '([A-Z]{2})'\)/g)]
  .map(([, id, name, state]) => ({ id: Number(id), name: name.replaceAll("''", "'"), state }));
const base = 'https://geo.infrasa.gov.br/server/rest/services/Hosted/Sede_Municipal/FeatureServer/0/query?';
const results = await Promise.all([0, 2000, 4000].map(async offset => {
  const query = new URLSearchParams({
    where: '1=1', outFields: 'geocodigo_', outSR: '4326', orderByFields: 'objectid',
    resultOffset: String(offset), resultRecordCount: '2000', f: 'json',
  });
  const response = await fetch(base + query, { signal: AbortSignal.timeout(45000) });
  const body = await response.json();
  if (!response.ok || !body.features) throw new Error('Could not fetch municipal centers from Infra S.A.');
  return body.features;
}));
const centers = new Map(results.flat().map(({ attributes, geometry }) =>
  [Number(attributes.geocodigo_), [Number(geometry.y.toFixed(5)), Number(geometry.x.toFixed(5))]]));
if (cities.length < 5500 || centers.size < 5400) throw new Error('Incomplete municipality data');
// Municipal seats missing from the Infra S.A. layer, sourced from the published local coordinates.
// Figueirópolis: https://figueiropolis.to.gov.br/prefeitura/historia-do-municipio
// Boa Esperança do Norte: https://www.boaesperancadonorte.mt.gov.br/storage/app/uploads/public/681/275/f00/681275f001c37125446329.pdf
// Porangatu: https://informacoes.anatel.gov.br/legislacao/component/content/article/20-resolucoes/2005/403-resolucao-424
for (const [id, point] of [
  [1707652, [-12.13083, -49.17417]],
  [5101837, [-13.50667, -55.14861]],
  [5218003, [-13.44083, -49.14861]],
]) {
  if (!centers.has(id)) centers.set(id, point);
}
const catalog = cities.map(({ id, name, state }) => [id, name, state, ...(centers.get(id) ?? [])]);
await writeFile(new URL('../src/municipalities.json', import.meta.url),
  '[\n' + catalog.map(item => '  ' + JSON.stringify(item)).join(',\n') + '\n]\n');
console.log(cities.length + ' municipalities, ' + cities.filter(city => centers.has(city.id)).length + ' mapped centers.');

