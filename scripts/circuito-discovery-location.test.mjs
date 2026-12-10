import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

async function compile(module) {
  const source = await readFile(new URL(`../src/${module}.ts`, import.meta.url), 'utf8');
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

const [hookCode, apiCode] = await Promise.all([compile('circuito-discovery-location'), compile('circuito-api')]);
const savedCity = { id: 5300108, name: 'Brasília', state: 'DF' };
const manualCity = { id: 3550308, name: 'São Paulo', state: 'SP' };
const boston = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
const east = { lat: 42.36, lng: -71.04 };
const west = { lat: 42.36, lng: -71.11 };
const sameDeps = (a, b) => a?.length === b.length && b.every((value, index) => Object.is(value, a[index]));

function discovery(platform, reverseLocality = async () => undefined, localityAtDevicePoint = () => undefined) {
  const slots = [];
  const effects = [];
  const requests = [];
  const listeners = new Set();
  let index = 0;
  let dirty = false;
  let visible = false;
  let options;
  let location;
  const nextSlot = () => (slots[index++] ??= {});
  const react = {
    useRef(initial) { return nextSlot().ref ??= { current: initial }; },
    useState(initial) {
      const slot = nextSlot();
      if (!slot.set) {
        slot.value = initial;
        slot.set = update => {
          const next = typeof update === 'function' ? update(slot.value) : update;
          if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
        };
      }
      return [slot.value, slot.set];
    },
    useCallback(callback, deps) {
      const slot = nextSlot();
      if (!sameDeps(slot.deps, deps)) Object.assign(slot, { callback, deps });
      return slot.callback;
    },
    useEffect(effect, deps) {
      const slot = nextSlot();
      if (sameDeps(slot.deps, deps)) return;
      slot.deps = deps;
      effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
    },
  };
  const document = {
    visibilityState: 'visible',
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  };
  const appState = { addEventListener: (_, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  } };
  const exports = {};
  runInNewContext(hookCode, { exports, document, Error, AbortController, setTimeout, clearTimeout, require: name => ({
    react,
    'react-native': { Platform: { OS: platform }, AppState: appState },
    './circuito-geocoding': { reverseLocality },
    './circuito-location': { readDevicePoint: ({ requestPermission }) => {
      const request = Promise.withResolvers();
      requests.push({ requestPermission, ...request });
      return request.promise;
    } },
    './locations': { localityAtDevicePoint, loadDeviceLocality: async point => localityAtDevicePoint(point), cityAtDevicePoint: point => point === east || point === west ? boston : undefined },
  })[name] });

  function render(nextVisible = visible, nextOptions = options) {
    visible = nextVisible;
    options = nextOptions;
    do {
      index = 0;
      dirty = false;
      location = exports.useDiscoveryLocation(visible, savedCity, options);
      effects.splice(0).forEach(commit => commit());
    } while (dirty);
    return location;
  }

  return {
    requests, render,
    async flush() { await new Promise(resolve => setImmediate(resolve)); return render(); },
    foreground(active = true) {
      document.visibilityState = active ? 'visible' : 'hidden';
      for (const listener of [...listeners]) listener(active ? 'active' : 'background');
      return render();
    },
  };
}

test('the first visible discovery screen requests location once and GPS overrides the saved city', async () => {
  const device = discovery('web');
  assert.equal(device.render(false).city, savedCity);
  assert.equal(device.requests.length, 0);

  const waiting = device.render(true);
  assert.equal(waiting.waitingForLocation, true);
  assert.equal(waiting.city, savedCity);
  assert.deepEqual(device.requests.map(request => request.requestPermission), [true]);
  device.foreground();
  assert.equal(device.requests.length, 1);

  device.requests[0].resolve(east);
  const located = await device.flush();
  assert.equal(located.waitingForLocation, false);
  assert.equal(located.city, boston);
  assert.equal(located.point, east);
});

test('a background browser waits for visibility and uses GPS beyond the named city catalog', async () => {
  const device = discovery('web');
  const outsideBoston = { lat: -15.64, lng: -47.82 };
  device.foreground(false);
  device.render(true);
  assert.equal(device.requests.length, 0);

  device.foreground();
  assert.equal(device.requests[0].requestPermission, true);
  device.requests[0].resolve(outsideBoston);

  const located = await device.flush();
  assert.equal(located.point, outsideBoston);
  assert.equal(located.city, undefined);
});

test('a known offline locality supplies a name without changing the search coordinates or calling the geocoder', async () => {
  const point = { lat: 42.745, lng: -71.457 };
  let geocodes = 0;
  const device = discovery('web', async () => { geocodes++; return undefined; }, fix => {
    assert.equal(fix, point);
    return 'Nashua · NH';
  });
  device.render(true);
  device.requests[0].resolve(point);

  const located = await device.flush();
  assert.equal(located.localityName, 'Nashua · NH');
  assert.equal(located.point, point);
  assert.equal(located.city, undefined);
  assert.equal(geocodes, 0);
});

test('a remembered profile GPS location overrides the account city without another GPS reading', async () => {
  const point = { lat: 42.76, lng: -71.465 };
  const preference = { mode: 'gps', point, localityName: 'Nashua · NH' };
  const device = discovery('web');
  const restored = device.render(true, { preference, selectionKey: 'saved GPS' });
  assert.equal(restored.city, undefined);
  assert.equal(restored.point, point);
  assert.equal(restored.localityName, 'Nashua · NH');
  assert.equal(restored.waitingForLocation, false);
  device.foreground();
  assert.equal(device.requests.length, 0);

  restored.chooseCity(manualCity);
  assert.equal(device.render().city, manualCity);
  assert.equal(device.render().point, undefined);
});

test('switching to a manual profile location ignores an earlier GPS request', async () => {
  const device = discovery('web');
  device.render(true, { selectionKey: 'automatic' });
  assert.equal(device.requests.length, 1);
  device.render(true, { preference: { mode: 'manual' }, selectionKey: 'profile city' });
  device.requests[0].resolve(east);

  const chosen = await device.flush();
  assert.equal(chosen.city, savedCity);
  assert.equal(chosen.point, undefined);
  assert.equal(chosen.waitingForLocation, false);
  device.foreground();
  assert.equal(device.requests.length, 1);
});

test('a restored discovery city and the all-cities choice both suppress an automatic GPS request', () => {
  const app = discovery('web');
  const remembered = app.render(true, { preference: { mode: 'manual', city: manualCity } });
  assert.equal(remembered.city, manualCity);
  const everywhere = app.render(true, { preference: { mode: 'manual', city: null } });
  assert.equal(everywhere.city, undefined);
  assert.equal(everywhere.allCities, true);
  assert.equal(app.requests.length, 0);
});

test('permission denial releases the loading state and leaves the saved city available', async () => {
  const device = discovery('web');
  device.render(true);
  device.requests[0].reject(new Error('Location permission denied'));

  const fallback = await device.flush();
  assert.equal(fallback.waitingForLocation, false);
  assert.equal(fallback.city, savedCity);
  assert.equal(fallback.locationError, 'Location permission denied');

  device.foreground();
  assert.deepEqual(device.requests.map(request => request.requestPermission), [true, false]);
});

test('manual GPS refresh confirms success and reloads nearby results even at the same point', async () => {
  const device = discovery('web');
  device.render(true);
  device.requests[0].resolve(east);
  const initial = await device.flush();
  assert.equal(initial.locationUpdated, false);

  const click = initial.locate();
  assert.equal(device.render().locating, true);
  device.requests[1].resolve({ ...east });
  await click;
  const updated = device.render();
  assert.equal(updated.locating, false);
  assert.equal(updated.locationUpdated, true);
  assert.equal(updated.refreshRevision, initial.refreshRevision + 1);
  assert.equal(updated.point, initial.point);
});

test('the current location displays a locality name while searching from the exact GPS fix', async () => {
  const fix = { lat: -15.64842, lng: -47.79225 };
  const lookup = Promise.withResolvers();
  let lookupSignal;
  const device = discovery('web', (point, signal) => {
    assert.deepEqual({ ...point }, { lat: -15.648, lng: -47.792 });
    lookupSignal = signal;
    return lookup.promise;
  });
  device.render(true);
  device.requests[0].resolve(fix);
  const nearby = await device.flush();
  assert.equal(nearby.point, fix);
  assert.equal(nearby.city, undefined);

  lookup.resolve('Sobradinho · DF');
  const labeled = await device.flush();
  assert.equal(labeled.localityName, 'Sobradinho · DF');
  assert.equal(labeled.point, fix);

  labeled.chooseCity(manualCity);
  assert.equal(device.render().localityName, undefined);
  assert.equal(lookupSignal.aborted, true);
});

for (const [label, city] of [['a manually chosen city', manualCity], ['All cities', undefined]]) {
  test(`${label} wins over a pending GPS response and turns off foreground follow`, async () => {
    const device = discovery('web');
    device.render(true).chooseCity(city);
    assert.equal(device.render().locating, false);
    device.requests[0].resolve(east);

    const chosen = await device.flush();
    assert.equal(chosen.city, city);
    assert.equal(chosen.point, undefined);
    device.foreground();
    device.render(false);
    device.render(true);
    assert.deepEqual(device.requests.map(request => request.requestPermission), [true]);
  });
}

test('native foreground refresh stays silent and updates actual market ranking after moving', async () => {
  const device = discovery('android');
  device.render(true);
  device.requests[0].resolve(east);
  const initial = await device.flush();

  const markets = [['East', east], ['West', west]].map(([name, point]) => ({
    name, city: boston, pin_lat: point.lat, pin_lng: point.lng,
    dates: [{ day: '2099-01-01', canceled: false, lineup: [] }],
  }));
  const exports = {};
  runInNewContext(apiCode, { exports, process: { env: { EXPO_PUBLIC_CIRCUITO_GUEST_PREVIEW: '1' } },
    require: name => name === 'react-native' ? { Platform: { OS: 'android' } } : {},
    fetch: async () => ({ ok: true, json: async () => ({ markets }) }),
  });
  const ranked = async ({ city, point }) => Array.from(await exports.api.markets({ city, point, radius: 25 }), market => market.name);
  assert.deepEqual(await ranked(initial), ['East', 'West']);

  device.foreground(false);
  assert.equal(device.requests.length, 1);
  const refreshing = device.foreground();
  assert.equal(refreshing.locating, false);
  assert.equal(refreshing.point, east);
  assert.equal(device.requests[1].requestPermission, false);
  device.requests[1].reject(new Error('GPS unavailable'));
  const unchanged = await device.flush();
  assert.equal(unchanged.locationError, '');
  assert.equal(unchanged.point, east);

  device.foreground();
  assert.equal(device.requests[2].requestPermission, false);
  device.requests[2].resolve(west);
  const moved = await device.flush();
  assert.equal(moved.point, west);
  assert.equal(moved.locating, false);
  assert.deepEqual(await ranked(moved), ['West', 'East']);

  device.render(false);
  device.foreground();
  assert.equal(device.requests.length, 3);
});
