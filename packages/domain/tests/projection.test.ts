import { describe, expect, it } from 'vitest';
import {
  createEmptyProject,
  gridToLocal,
  gridToLonLat,
  georefFromLonLat,
  loadProject,
  localToGrid,
  lonLatToGrid,
  lonLatToLocal,
  serializeProject,
  trueNorthToGridRotation,
} from '../src';

const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;

// Uavhengig referanse 1: meridianbuen (Helmert) på GRS80
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const A = 6378137;
function meridianArc(phi: number): number {
  const e4 = E2 * E2;
  const e6 = e4 * E2;
  const e8 = e6 * E2;
  return (
    A *
    (1 - E2) *
    ((1 + (3 / 4) * E2 + (45 / 64) * e4 + (175 / 256) * e6 + (11025 / 16384) * e8) * phi -
      ((3 / 8) * E2 + (15 / 32) * e4 + (525 / 1024) * e6 + (2205 / 4096) * e8) * Math.sin(2 * phi) +
      ((15 / 256) * e4 + (105 / 1024) * e6 + (2205 / 16384) * e8) * Math.sin(4 * phi) -
      ((35 / 3072) * e6 + (105 / 4096) * e8) * Math.sin(6 * phi) +
      (315 / 131072) * e8 * Math.sin(8 * phi))
  );
}

// Uavhengig referanse 2: Snyders serie (USGS 1395, ligning 8-9 og 8-10)
function snyder(
  lonDeg: number,
  latDeg: number,
  lon0: number,
  k0: number,
  fe: number,
): [number, number] {
  const phi = rad(latDeg);
  const ep2 = E2 / (1 - E2);
  const nu = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const a = rad(lonDeg - lon0) * Math.cos(phi);
  const x =
    k0 *
    nu *
    (a + ((1 - T + C) * a ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * a ** 5) / 120);
  const y =
    k0 *
    (meridianArc(phi) +
      nu *
        Math.tan(phi) *
        ((a * a) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * a ** 4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * a ** 6) / 720));
  return [fe + x, y];
}

describe('projeksjon (transversal Mercator)', () => {
  it('sentralmeridianen: Ø = falsk østing, N = k0 · meridianbue', () => {
    const [e, n] = lonLatToGrid('EPSG:25833', 15, 60);
    expect(e).toBeCloseTo(500000, 6);
    expect(n).toBeCloseTo(0.9996 * meridianArc(rad(60)), 3);
    const [e0, n0] = lonLatToGrid('EPSG:25833', 15, 0);
    expect(e0).toBeCloseTo(500000, 6);
    expect(n0).toBeCloseTo(0, 6);
  });

  it('stemmer med Snyders serie ved Grorud (4° fra sentralmeridianen) og i andre soner', () => {
    const cases: Array<
      ['EPSG:25832' | 'EPSG:25833' | 'EPSG:5110', number, number, number, number, number]
    > = [
      ['EPSG:25833', 10.8728, 59.9435, 15, 0.9996, 500000],
      ['EPSG:25832', 10.8728, 59.9435, 9, 0.9996, 500000],
      ['EPSG:5110', 10.8728, 59.9435, 10.5, 1, 100000],
      ['EPSG:25832', 5.3221, 60.3913, 9, 0.9996, 500000],
    ];
    for (const [crs, lon, lat, l0, k0, fe] of cases) {
      const [e, n] = lonLatToGrid(crs, lon, lat);
      const [se, sn] = snyder(lon, lat, l0, k0, fe);
      expect(Math.abs(e - se)).toBeLessThan(0.01);
      expect(Math.abs(n - sn)).toBeLessThan(0.01);
    }
  });

  it('rundtur lengde/bredde → rutenett → lengde/bredde (mikrometer)', () => {
    for (const crs of ['EPSG:25832', 'EPSG:25833', 'EPSG:5110'] as const) {
      for (const [lon, lat] of [
        [10.8728, 59.9435],
        [5.32, 60.39],
        [18.95, 69.65],
        [8.0, 58.15],
      ] as const) {
        const [e, n] = lonLatToGrid(crs, lon, lat);
        const [lo, la] = gridToLonLat(crs, e, n);
        expect(Math.abs(lo - lon)).toBeLessThan(1e-9);
        expect(Math.abs(la - lat)).toBeLessThan(1e-9);
      }
    }
  });

  it('meridiankonvergens har riktig fortegn og størrelse', () => {
    // ≈ (λ − λ0)·sin φ
    const g33 = deg(trueNorthToGridRotation('EPSG:25833', 10.8728, 59.9435));
    expect(g33).toBeCloseTo((10.8728 - 15) * Math.sin(rad(59.9435)), 1);
    expect(g33).toBeLessThan(0);
    const g32 = deg(trueNorthToGridRotation('EPSG:25832', 10.8728, 59.9435));
    expect(g32).toBeCloseTo((10.8728 - 9) * Math.sin(rad(59.9435)), 1);
    expect(g32).toBeGreaterThan(0);
  });

  it('georeferering: lokal ↔ kart, og sann-nord-akser følger kartet', () => {
    const g = georefFromLonLat('EPSG:25833', 10.8728, 59.9435, true);
    expect(g.origin[0]).toBeCloseTo(lonLatToGrid('EPSG:25833', 10.8728, 59.9435)[0], 0);
    for (const p of [
      [0, 0],
      [120.5, -40.25],
    ] as const) {
      const back = gridToLocal(g, localToGrid(g, [p[0], p[1]]));
      expect(back[0]).toBeCloseTo(p[0], 9);
      expect(back[1]).toBeCloseTo(p[1], 9);
    }
    // 100 m sann nord i lokal Y ≈ 100 m nordover i kartet (rotasjonen tar hånd om konvergensen)
    const lat100 = 59.9435 + 100 / 111_200;
    // (origo er avrundet til hele meter, så sammenlign relativt til punktet ved origo)
    const l0 = lonLatToLocal(g, 10.8728, 59.9435);
    const l = lonLatToLocal(g, 10.8728, lat100);
    expect(Math.abs(l[0] - l0[0])).toBeLessThan(0.2);
    expect(Math.abs(l[1] - l0[1] - 100)).toBeLessThan(0.5);
    // Uten rotasjon (rutenett-akser) ville samme punkt vært ca. 6 m til siden
    const grid = georefFromLonLat('EPSG:25833', 10.8728, 59.9435, false);
    const gl0 = lonLatToLocal(grid, 10.8728, 59.9435);
    const gl = lonLatToLocal(grid, 10.8728, 59.9435 + 100 / 111_200);
    expect(Math.abs(gl[0] - gl0[0])).toBeGreaterThan(4);
  });

  it('georef lagres, leses tilbake og valideres', () => {
    const p = createEmptyProject('t');
    p.georef = georefFromLonLat('EPSG:25832', 10.7522, 59.9139, true);
    const r = loadProject(JSON.parse(serializeProject(p)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project.georef).toEqual(p.georef);
    const bad = { ...p, georef: { crs: 'EPSG:9999', origin: [0, 0], rotationRad: 0 } };
    expect(loadProject(JSON.parse(serializeProject(bad as never))).ok).toBe(false);
    expect(JSON.parse(serializeProject(createEmptyProject('t'))).georef).toBeUndefined();
  });
});
