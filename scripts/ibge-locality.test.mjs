import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function compile(module) {
  const source = await readFile(new URL(`../src/${module}.ts`, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const [modelCode, geocoderCode] = await Promise.all([compile('model'), compile('ibge-locality')]);
const model = {};
runInNewContext(modelCode, { exports: model, require: () => ({}) });

function geocoder(fetch) {
  const exports = {};
  runInNewContext(geocoderCode, { exports, fetch, URL, URLSearchParams, require: name => {
    assert.equal(name, './model');
    return model;
  } });
  return exports.ibgeLocalityAtPoint;
}

const saoPaulo = { lat: -23.550478, lng: -46.633411 };
const saoPauloFeature = { attributes: { cd_mun: '3550308', nm_mun: 'São Paulo', sigla_uf: 'SP' } };
const rioFeature = { attributes: { cd_mun: '3304557', nm_mun: 'Rio de Janeiro', sigla_uf: 'RJ' } };

test('Brazil reverse locality requests an IBGE polygon intersection using only rounded coordinates', async () => {
  const { signal } = new AbortController();
  const lookup = geocoder(async (url, options) => {
    assert.equal(options.signal, signal);
    const request = new URL(url);
    assert.equal(request.origin, 'https://pamgia.ibama.gov.br');
    assert.equal(request.pathname, '/server/rest/services/BasesSincronizadas/lim_municipios_ibge_a/FeatureServer/0/query');
    assert.deepEqual(Object.fromEntries(request.searchParams), {
      geometry: '-46.633,-23.550', geometryType: 'esriGeometryPoint', inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', returnGeometry: 'false', outFields: 'cd_mun,nm_mun,sigla_uf', f: 'json',
    });
    return Response.json({ features: [saoPauloFeature] });
  });
  assert.equal(await lookup(saoPaulo, signal), 'São Paulo · SP');
});

test('Brazil reverse locality skips clearly external, invalid and already canceled points', async () => {
  let calls = 0;
  const lookup = geocoder(async () => { calls++; });
  assert.equal(await lookup({ lat: 42.765, lng: -71.468 }), undefined);
  assert.equal(await lookup({ lat: -0.181, lng: -78.468 }), undefined);
  assert.equal(await lookup({ lat: NaN, lng: -46.63 }), undefined);
  assert.equal(await lookup(saoPaulo, AbortSignal.abort()), undefined);
  assert.equal(calls, 0);
});

test('Brazil reverse locality skips ambiguous borders and incomplete or invalid provider responses', async () => {
  const montevideo = { lat: -34.901, lng: -56.164 };
  assert.equal(await geocoder(async () => Response.json({ features: [] }))(montevideo), undefined);
  const responses = [
    { features: [saoPauloFeature, rioFeature] },
    { features: [saoPauloFeature], exceededTransferLimit: true },
    { features: [{ attributes: { cd_mun: '1234567', nm_mun: 'Unknown city', sigla_uf: 'ZZ' } }] },
    { error: { code: 500 } },
    null,
  ];
  for (const response of responses) {
    assert.equal(await geocoder(async () => Response.json(response))(saoPaulo), undefined);
  }
  assert.equal(await geocoder(async () => new Response(null, { status: 503 }))(saoPaulo), undefined);
  assert.equal(await geocoder(async () => new Response('<html>'))(saoPaulo), undefined);
  assert.equal(await geocoder(async () => { throw new Error('offline'); })(saoPaulo), undefined);
});

test('Brazil reverse locality ignores a response body that arrives after cancellation', async () => {
  const controller = new AbortController();
  const lookup = geocoder(async () => ({ ok: true, json: async () => {
    controller.abort();
    return { features: [saoPauloFeature] };
  } }));
  assert.equal(await lookup(saoPaulo, controller.signal), undefined);
});
