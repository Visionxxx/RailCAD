import type { DxfBackground, DxfPrim } from '@railcad/domain';

/**
 * OpenStreetMap (.osm XML) → vektorbakgrunn i meter (X øst, Y nord), uten DOM (kan testes i node).
 * Projeksjonen er lokal (flat jord rundt et referansepunkt): nøyaktig nok for et anlegg på noen
 * hundre meter. Referansepunktet er midten av kartutsnittet avrundet til 4 desimaler (ca. 10 m),
 * slik at flere import fra samme område får samme lokale origo.
 */
export interface OsmResult {
  background: Omit<DxfBackground, 'id'>;
  /** Referansepunkt (grader) som tilsvarer lokal (0, 0). */
  reference: { lat: number; lon: number };
  notes: string[];
}

const LAYERS = [
  { name: 'OSM_JERNBANE', color: 8 },
  { name: 'OSM_BYGG', color: 5 },
  { name: 'OSM_VEI', color: 9 },
  { name: 'OSM_VANN', color: 4 },
  { name: 'OSM_PLATTFORM', color: 2 },
];

const attrs = (s: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g))
    out[m[1] as string] = m[2] as string;
  return out;
};

/** Midten av kartutsnittet i grader (fra `<bounds>`, ellers gjennomsnittet av punktene). */
export function osmCenter(text: string): { lat: number; lon: number } | null {
  const b = /<bounds\b([^>]*)>/.exec(text);
  if (b) {
    const a = attrs(b[1] ?? '');
    const minlat = Number(a.minlat);
    const maxlat = Number(a.maxlat);
    const minlon = Number(a.minlon);
    const maxlon = Number(a.maxlon);
    if ([minlat, maxlat, minlon, maxlon].every(Number.isFinite))
      return { lat: (minlat + maxlat) / 2, lon: (minlon + maxlon) / 2 };
  }
  let n = 0;
  let sLat = 0;
  let sLon = 0;
  for (const m of text.matchAll(/<node\b([^>]*)>/g)) {
    const a = attrs(m[1] ?? '');
    if (a.lat && a.lon) {
      sLat += Number(a.lat);
      sLon += Number(a.lon);
      n++;
    }
  }
  return n ? { lat: sLat / n, lon: sLon / n } : null;
}

export interface ParseOsmOptions {
  /** Omregning (lengde, bredde) → lokal XY. Mangler: flat jord rundt avrundet kartmidte. */
  toLocal?: (lonDeg: number, latDeg: number) => readonly [number, number];
}

export function parseOsm(
  text: string,
  name: string,
  opts: ParseOsmOptions = {},
): OsmResult | { error: string } {
  const nodes = new Map<string, [number, number]>(); // id -> [lon, lat]
  type Way = { refs: string[]; tags: Record<string, string> };
  const ways: Way[] = [];
  let cur: Way | null = null;
  let bounds: { minlat: number; maxlat: number; minlon: number; maxlon: number } | null = null;
  for (const m of text.matchAll(/<(\/?)(node|way|nd|tag|bounds)\b([^>]*?)(\/?)>/g)) {
    const closing = m[1] === '/';
    const tag = m[2];
    if (closing) {
      if (tag === 'way' && cur) {
        ways.push(cur);
        cur = null;
      }
      continue;
    }
    const a = attrs(m[3] ?? '');
    if (tag === 'node' && a.id && a.lat && a.lon) nodes.set(a.id, [Number(a.lon), Number(a.lat)]);
    else if (tag === 'way') {
      cur = { refs: [], tags: {} };
      if (m[4] === '/') {
        ways.push(cur);
        cur = null;
      }
    } else if (tag === 'nd' && cur && a.ref) cur.refs.push(a.ref);
    else if (tag === 'tag' && cur && a.k) cur.tags[a.k] = a.v ?? '';
    else if (tag === 'bounds' && a.minlat) {
      bounds = {
        minlat: Number(a.minlat),
        maxlat: Number(a.maxlat),
        minlon: Number(a.minlon),
        maxlon: Number(a.maxlon),
      };
    }
  }
  if (!nodes.size) return { error: 'Fant ingen punkter i OSM-filen. Er det en .osm-fil (XML)?' };

  let lat0: number, lon0: number;
  if (bounds) {
    lat0 = (bounds.minlat + bounds.maxlat) / 2;
    lon0 = (bounds.minlon + bounds.maxlon) / 2;
  } else {
    let sLat = 0,
      sLon = 0;
    for (const [lo, la] of nodes.values()) {
      sLat += la;
      sLon += lo;
    }
    lat0 = sLat / nodes.size;
    lon0 = sLon / nodes.size;
  }
  lat0 = Math.round(lat0 * 1e4) / 1e4;
  lon0 = Math.round(lon0 * 1e4) / 1e4;
  const ky = 110574;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const toXY = (id: string): [number, number] | null => {
    const n = nodes.get(id);
    if (!n) return null;
    if (opts.toLocal) {
      const q = opts.toLocal(n[0], n[1]);
      return [q[0], q[1]];
    }
    return [(n[0] - lon0) * kx, (n[1] - lat0) * ky];
  };

  const prims: DxfPrim[] = [];
  let skipped = 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const w of ways) {
    const t = w.tags;
    let layer = -1;
    if (t.railway === 'platform') layer = 4;
    else if (t.railway && t.railway !== 'razed' && t.railway !== 'abandoned') layer = 0;
    else if (t.building) layer = 1;
    else if (t.highway) layer = 2;
    else if (t.natural === 'water' || t.waterway) layer = 3;
    if (layer < 0) {
      skipped++;
      continue;
    }
    const flat: number[] = [];
    for (const r of w.refs) {
      const p = toXY(r);
      if (!p) continue;
      flat.push(p[0], p[1], 0);
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    if (flat.length < 6) continue;
    const closed = w.refs.length > 3 && w.refs[0] === w.refs[w.refs.length - 1];
    if (closed) flat.length -= 3; // lukkede polygoner lagres uten gjentatt startpunkt
    prims.push(['P', layer, closed ? 1 : 0, flat]);
  }
  if (!prims.length) return { error: 'Fant ingen spor, bygg eller veier i OSM-filen.' };

  const notes = [
    opts.toLocal
      ? `OpenStreetMap: ${prims.length} objekter (spor, bygg, veier, vann), plassert etter prosjektets kartreferanse.`
      : `OpenStreetMap: ${prims.length} objekter (spor, bygg, veier, vann). Lokal XY i meter, X øst og Y nord, ` +
        `origo ved ${lat0.toFixed(4)}° N, ${lon0.toFixed(4)}° Ø.`,
  ];
  if (skipped) notes.push(`Hoppet over ${skipped} objekter uten spor/bygg/vei/vann-tagger.`);
  notes.push('Kartdata © OpenStreetMap-bidragsytere (ODbL). Posisjonene er omtrentlige.');
  return {
    reference: { lat: lat0, lon: lon0 },
    notes,
    background: {
      kind: 'dxf',
      name,
      visible: true,
      opacity: 1,
      placement: { origin: [0, 0], scaleMPerUnit: 1, rotationRad: 0, scaleConfirmed: true },
      layers: LAYERS,
      prims,
      sourceUnits: 'meters',
      extents: { minX, minY, maxX, maxY },
    },
  };
}
