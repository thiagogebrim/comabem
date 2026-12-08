export const federalDistrictCityId = 5300108;

// Region IDs, names, and geographic centers from the Geoportal DF Regiões Administrativas layer.
// https://www.geoservicos.ide.df.gov.br/arcgis/rest/services/Publico/LIMITES/FeatureServer/1
// For large regions with separate urban centers, use the OpenStreetMap locality as the search origin.
export const dfRegions = ([
  [36, '26 de Setembro', -15.76776, -48.02453],
  [35, 'Água Quente', -15.94419, -48.23309],
  [20, 'Águas Claras', -15.83412, -48.02465],
  [34, 'Arapoanga', -15.64699, -47.64123],
  [33, 'Arniqueira', -15.86169, -48.01158],
  [4, 'Brazlândia', -15.68089, -48.19426],
  [19, 'Candangolândia', -15.85614, -47.94609],
  [9, 'Ceilândia', -15.82811, -48.20138],
  [11, 'Cruzeiro', -15.79167, -47.93744],
  [31, 'Fercal', -15.54346, -47.88452],
  [2, 'Gama', -16.01709, -48.06531],
  [10, 'Guará', -15.82903, -47.97338],
  [28, 'Itapoã', -15.73937, -47.74395],
  [27, 'Jardim Botânico', -15.94538, -47.81764],
  [18, 'Lago Norte', -15.72517, -47.84851],
  [16, 'Lago Sul', -15.85579, -47.87177],
  [8, 'Núcleo Bandeirante', -15.87177, -47.96983],
  [7, 'Paranoá', -15.77544, -47.77976],
  [24, 'Park Way', -15.92726, -47.95306],
  [6, 'Planaltina', -15.61819, -47.65557],
  [1, 'Plano Piloto', -15.79409, -47.88790],
  [37, 'Ponte Alta', -15.97072, -48.07866],
  [15, 'Recanto das Emas', -15.92926, -48.13177],
  [17, 'Riacho Fundo', -15.89461, -48.00568],
  [21, 'Riacho Fundo II', -15.92065, -48.02573],
  [12, 'Samambaia', -15.88907, -48.15259],
  [13, 'Santa Maria', -16.01618, -47.95434],
  [14, 'São Sebastião', -15.90338, -47.77177],
  [25, 'SCIA', -15.77758, -47.99217],
  [29, 'SIA', -15.77521, -47.95561],
  [5, 'Sobradinho', -15.65005, -47.78484],
  [26, 'Sobradinho II', -15.64373, -47.82601],
  [32, 'Sol Nascente/Pôr do Sol', -15.83216, -48.15391],
  [22, 'Sudoeste/Octogonal', -15.79599, -47.92677],
  [3, 'Taguatinga', -15.80374, -48.07005],
  [23, 'Varjão', -15.70962, -47.87959],
  [30, 'Vicente Pires', -15.80306, -48.02699],
] as const).map(([id, name, lat, lng]) => ({ id, name, point: { lat, lng } }));

export function dfRegion(id?: number | null) {
  return dfRegions.find(region => region.id === id);
}
