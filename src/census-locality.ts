import { validPoint, type Point } from './model';

// U.S. Census Bureau TIGERweb current boundaries: https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer
const endpoint = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer/identify';
const incorporatedPlaces = 28;
const censusDesignatedPlaces = 30;
const countySubdivisions = 22;
const layerOrder = [incorporatedPlaces, censusDesignatedPlaces, countySubdivisions];

// Census FIPS codes: https://www.census.gov/library/reference/code-lists/ansi.html
const states: Partial<Record<string, [postalCode: string, stateName: string]>> = {
  '01': ['AL', 'Alabama'], '02': ['AK', 'Alaska'], '04': ['AZ', 'Arizona'], '05': ['AR', 'Arkansas'],
  '06': ['CA', 'California'], '08': ['CO', 'Colorado'], '09': ['CT', 'Connecticut'], '10': ['DE', 'Delaware'],
  '11': ['DC', 'District of Columbia'], '12': ['FL', 'Florida'], '13': ['GA', 'Georgia'], '15': ['HI', 'Hawaii'],
  '16': ['ID', 'Idaho'], '17': ['IL', 'Illinois'], '18': ['IN', 'Indiana'], '19': ['IA', 'Iowa'],
  '20': ['KS', 'Kansas'], '21': ['KY', 'Kentucky'], '22': ['LA', 'Louisiana'], '23': ['ME', 'Maine'],
  '24': ['MD', 'Maryland'], '25': ['MA', 'Massachusetts'], '26': ['MI', 'Michigan'], '27': ['MN', 'Minnesota'],
  '28': ['MS', 'Mississippi'], '29': ['MO', 'Missouri'], '30': ['MT', 'Montana'], '31': ['NE', 'Nebraska'],
  '32': ['NV', 'Nevada'], '33': ['NH', 'New Hampshire'], '34': ['NJ', 'New Jersey'], '35': ['NM', 'New Mexico'],
  '36': ['NY', 'New York'], '37': ['NC', 'North Carolina'], '38': ['ND', 'North Dakota'], '39': ['OH', 'Ohio'],
  '40': ['OK', 'Oklahoma'], '41': ['OR', 'Oregon'], '42': ['PA', 'Pennsylvania'], '44': ['RI', 'Rhode Island'],
  '45': ['SC', 'South Carolina'], '46': ['SD', 'South Dakota'], '47': ['TN', 'Tennessee'], '48': ['TX', 'Texas'],
  '49': ['UT', 'Utah'], '50': ['VT', 'Vermont'], '51': ['VA', 'Virginia'], '53': ['WA', 'Washington'],
  '54': ['WV', 'West Virginia'], '55': ['WI', 'Wisconsin'], '56': ['WY', 'Wyoming'],
  '60': ['AS', 'American Samoa'], '66': ['GU', 'Guam'], '69': ['MP', 'Commonwealth of the Northern Mariana Islands'],
  '72': ['PR', 'Puerto Rico'], '78': ['VI', 'U.S. Virgin Islands'],
};

export const usStateNames = Object.fromEntries(Object.values(states).filter(state => state !== undefined));

// These bounds only decide whether to query TIGERweb. Its polygons determine the locality.
const coverage = [
  [-125, 24, -66, 50], // Contiguous United States
  [-180, 50, -129, 72], [170, 50, 180, 72], // Alaska and Aleutian Islands
  [-179, 18, -154, 29], // Hawaii
  [-68, 17, -64, 19], // Puerto Rico and U.S. Virgin Islands
  [144, 13, 147, 21], // Guam and Northern Mariana Islands
  [-172, -15, -167, -10], // American Samoa
];

const activeSubdivisionClasses = new Set(['C2', 'C5', 'C7', 'T1', 'T2', 'T5', 'Z7']);
const municipalSubdivisionTypes = new Set(['25', '43', '44', '45', '47', '49']);

function placeLabel(result: unknown, layer: number) {
  if (!result || typeof result !== 'object') return;
  const { layerId, attributes } = result as { layerId?: unknown; attributes?: unknown };
  if (layerId !== layer || !attributes || typeof attributes !== 'object') return;
  const { BASENAME, STATE, LSADC, COUSUBCC } = attributes as Record<string, unknown>;
  if (typeof BASENAME !== 'string' || typeof STATE !== 'string' || !/^\d{2}$/.test(STATE)) return;
  const state = states[STATE];
  const name = BASENAME.trim();
  if (!state || !/\p{L}/u.test(name)) return;
  if (layer === countySubdivisions && !(typeof COUSUBCC === 'string' && activeSubdivisionClasses.has(COUSUBCC) &&
    typeof LSADC === 'string' && municipalSubdivisionTypes.has(LSADC))) return;

  const [code, stateName] = state;
  const place = LSADC === '25' && name.toLowerCase() === stateName.toLowerCase() ? `${name} City` : name;
  return `${place} · ${code}`;
}

export async function censusLocalityAtPoint(point: Point, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted || !validPoint(point)) return;
  const { lat, lng } = point;
  if (!coverage.some(([west, south, east, north]) => lng >= west && lng <= east && lat >= south && lat <= north)) return;

  const x = lng.toFixed(3);
  const y = lat.toFixed(3);
  const longitude = Number(x);
  const latitude = Number(y);
  // The map extent is an identify parameter and uses the same rounded location as the point.
  const extent = [Math.max(-180, longitude - 0.01), latitude - 0.01,
    Math.min(180, longitude + 0.01), latitude + 0.01].map(value => value.toFixed(3)).join(',');

  try {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      f: 'json', geometry: `${x},${y}`, geometryType: 'esriGeometryPoint', sr: '4326',
      layers: `all:${layerOrder.join(',')}`, tolerance: '0', mapExtent: extent, imageDisplay: '400,400,96', returnGeometry: 'false',
    }).toString();
    const response = await fetch(url.toString(), { signal });
    if (!response.ok || signal?.aborted) return;
    const data = await response.json();
    if (signal?.aborted || !Array.isArray(data?.results)) return;

    for (const layer of layerOrder) {
      for (const result of data.results) {
        const label = placeLabel(result, layer);
        if (label) return label;
      }
    }
  } catch {
    return undefined;
  }
}
