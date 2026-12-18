import type { CrsId, Georef, Vec2 } from './types';

/**
 * Kartprojeksjoner (transversal Mercator, GRS80/ETRS89) uten eksterne avhengigheter.
 * Implementert med Krügers n-serie (6. orden): mikrometer-nøyaktig innenfor flere grader fra
 * sentralmeridianen. ETRS89 og WGS84 avviker under 1 m, så OpenStreetMap (WGS84) kan brukes direkte.
 *
 * VIKTIG: parametrene under er ikke kontrollert mot Kartverket/EPSG-registeret i dette prosjektet.
 * Bruk ikke resultatene som underlag for oppmåling eller godkjenning uten uavhengig kontroll.
 */
export interface CrsDef {
  id: CrsId;
  name: string;
  /** Sentralmeridian, grader øst. */
  lon0Deg: number;
  /** Skala på sentralmeridianen. */
  k0: number;
  falseEasting: number;
  falseNorthing: number;
}

export const CRS_LIST: Readonly<Record<CrsId, CrsDef>> = Object.freeze({
  'EPSG:25832': {
    id: 'EPSG:25832',
    name: 'ETRS89 / UTM sone 32N',
    lon0Deg: 9,
    k0: 0.9996,
    falseEasting: 500000,
    falseNorthing: 0,
  },
  'EPSG:25833': {
    id: 'EPSG:25833',
    name: 'ETRS89 / UTM sone 33N',
    lon0Deg: 15,
    k0: 0.9996,
    falseEasting: 500000,
    falseNorthing: 0,
  },
  'EPSG:5110': {
    id: 'EPSG:5110',
    name: 'ETRS89 / NTM sone 10',
    lon0Deg: 10.5,
    k0: 1,
    falseEasting: 100000,
    falseNorthing: 0,
  },
});

export const CRS_IDS = Object.keys(CRS_LIST) as CrsId[];
/** Standard for nye georefereringer (samme system som Norgeskart bruker). */
export const DEFAULT_CRS: CrsId = 'EPSG:25833';

// GRS80
const A_AXIS = 6378137;
const F = 1 / 298.257222101;
const N = F / (2 - F);
const N2 = N * N;
const N3 = N2 * N;
const N4 = N3 * N;
const N5 = N4 * N;
const N6 = N5 * N;
/** Avrundet halvakse (rektifiserende radius). */
const A_RECT = (A_AXIS / (1 + N)) * (1 + N2 / 4 + N4 / 64 + N6 / 256);

const ALPHA = [
  N / 2 - (2 * N2) / 3 + (5 * N3) / 16 + (41 * N4) / 180 - (127 * N5) / 288 + (7891 * N6) / 37800,
  (13 * N2) / 48 - (3 * N3) / 5 + (557 * N4) / 1440 + (281 * N5) / 630 - (1983433 * N6) / 1935360,
  (61 * N3) / 240 - (103 * N4) / 140 + (15061 * N5) / 26880 + (167603 * N6) / 181440,
  (49561 * N4) / 161280 - (179 * N5) / 168 + (6601661 * N6) / 7257600,
  (34729 * N5) / 80640 - (3418889 * N6) / 1995840,
  (212378941 * N6) / 319334400,
];
const BETA = [
  N / 2 - (2 * N2) / 3 + (37 * N3) / 96 - N4 / 360 - (81 * N5) / 512 + (96199 * N6) / 604800,
  N2 / 48 + N3 / 15 - (437 * N4) / 1440 + (46 * N5) / 105 - (1118711 * N6) / 3870720,
  (17 * N3) / 480 - (37 * N4) / 840 - (209 * N5) / 4480 + (5569 * N6) / 90720,
  (4397 * N4) / 161280 - (11 * N5) / 504 - (830251 * N6) / 7257600,
  (4583 * N5) / 161280 - (108847 * N6) / 3991680,
  (20648693 * N6) / 638668800,
];
const DELTA = [
  2 * N - (2 * N2) / 3 - 2 * N3 + (116 * N4) / 45 + (26 * N5) / 45 - (2854 * N6) / 675,
  (7 * N2) / 3 - (8 * N3) / 5 - (227 * N4) / 45 + (2704 * N5) / 315 + (2323 * N6) / 945,
  (56 * N3) / 15 - (136 * N4) / 35 - (1262 * N5) / 105 + (73814 * N6) / 2835,
  (4279 * N4) / 630 - (332 * N5) / 35 - (399572 * N6) / 14175,
  (4174 * N5) / 315 - (144838 * N6) / 6237,
  (601676 * N6) / 22275,
];

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** (lengde, bredde) i grader → (Ø, N) i meter i valgt system. */
export function lonLatToGrid(crs: CrsId, lonDeg: number, latDeg: number): Vec2 {
  const c = CRS_LIST[crs];
  const phi = rad(latDeg);
  const dl = rad(lonDeg - c.lon0Deg);
  const e = (2 * Math.sqrt(N)) / (1 + N);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xiP = Math.atan2(t, Math.cos(dl));
  const etaP = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 6; j++) {
    xi += (ALPHA[j - 1] as number) * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += (ALPHA[j - 1] as number) * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  return [c.falseEasting + c.k0 * A_RECT * eta, c.falseNorthing + c.k0 * A_RECT * xi];
}

/** (Ø, N) i meter i valgt system → (lengde, bredde) i grader. */
export function gridToLonLat(crs: CrsId, easting: number, northing: number): Vec2 {
  const c = CRS_LIST[crs];
  const xiP = (northing - c.falseNorthing) / (c.k0 * A_RECT);
  const etaP = (easting - c.falseEasting) / (c.k0 * A_RECT);
  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 6; j++) {
    xi -= (BETA[j - 1] as number) * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta -= (BETA[j - 1] as number) * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
  let phi = chi;
  for (let j = 1; j <= 6; j++) phi += (DELTA[j - 1] as number) * Math.sin(2 * j * chi);
  const lon = c.lon0Deg + deg(Math.atan2(Math.sinh(eta), Math.cos(xi)));
  return [lon, deg(phi)];
}

/**
 * Rotasjon (radianer, mot klokka) fra «sann nord»-aksene (X øst, Y nord) til rutenettets akser i
 * punktet: en lokal vektor v i sann-nord-system blir R(θ)·v i rutenettet. Avledet numerisk fra
 * projeksjonen, så fortegn og størrelse følger av formlene (≈ meridiankonvergensen).
 */
export function trueNorthToGridRotation(crs: CrsId, lonDeg: number, latDeg: number): number {
  const [e0, n0] = lonLatToGrid(crs, lonDeg, latDeg);
  const dLat = 1 / 111320; // ca. 1 m nordover
  const [e1, n1] = lonLatToGrid(crs, lonDeg, latDeg + dLat);
  return Math.atan2(-(e1 - e0), n1 - n0);
}

const rot = (v: Vec2, a: number): Vec2 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
};

/** Lokal XY → kartkoordinater (Ø, N). */
export function localToGrid(g: Georef, p: Vec2): Vec2 {
  const r = rot(p, g.rotationRad);
  return [g.origin[0] + r[0], g.origin[1] + r[1]];
}

/** Kartkoordinater (Ø, N) → lokal XY. */
export function gridToLocal(g: Georef, p: Vec2): Vec2 {
  return rot([p[0] - g.origin[0], p[1] - g.origin[1]], -g.rotationRad);
}

/** Lokal XY → (lengde, bredde) i grader. */
export function localToLonLat(g: Georef, p: Vec2): Vec2 {
  const [e, n] = localToGrid(g, p);
  return gridToLonLat(g.crs, e, n);
}

/** (lengde, bredde) → lokal XY. */
export function lonLatToLocal(g: Georef, lonDeg: number, latDeg: number): Vec2 {
  const [e, n] = lonLatToGrid(g.crs, lonDeg, latDeg);
  return gridToLocal(g, [e, n]);
}

/** Georeferering med origo i en lengde/bredde (avrundet til hele meter). `trueNorth`: lokal Y = sann nord. */
export function georefFromLonLat(
  crs: CrsId,
  lonDeg: number,
  latDeg: number,
  trueNorth: boolean,
): Georef {
  const [e, n] = lonLatToGrid(crs, lonDeg, latDeg);
  return {
    crs,
    origin: [Math.round(e), Math.round(n)],
    rotationRad: trueNorth ? trueNorthToGridRotation(crs, lonDeg, latDeg) : 0,
  };
}
