import type { BridgeServer, CommandResult } from './bridge';
import { NotConnectedError } from './bridge';
import type { Tool, ToolOutput } from './mcp';

const num = (description: string) => ({ type: 'number', description });
const point = (description: string) => ({
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
  description,
});
const portRef = {
  type: 'object',
  properties: {
    object_id: { type: 'string' },
    port: {
      type: 'string',
      description: 'start|end for spor; stem_in|stem_out|diverging_out|diverging2_out for veksler',
    },
  },
  required: ['object_id', 'port'],
};

export const CONVENTIONS =
  'Coordinates are local XY in metres (X east, Y north). Headings are degrees counter-clockwise from +X (east). ' +
  'Arc radius is signed: positive = left (counter-clockwise) turn, negative = right turn.';

const text = (t: string, isError = false): ToolOutput => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError: true } : {}),
});

function notConnected(bridge: BridgeServer): ToolOutput {
  return text(
    `RailCAD er ikke koblet til. Be brukeren åpne RailCAD i nettleseren, velge Fil → «Koble til Claude (MCP) …», ` +
      `og skrive inn port ${bridge.port} og parkode ${bridge.code}. Kall deretter verktøyet på nytt.`,
    true,
  );
}

function fromResult(r: CommandResult): ToolOutput {
  if (!r.ok) return text(r.error ?? 'Ukjent feil i appen.', true);
  const content: ToolOutput['content'] = [];
  if (r.data !== undefined) content.push({ type: 'text', text: JSON.stringify(r.data, null, 1) });
  if (r.image) content.push({ type: 'image', data: r.image, mimeType: 'image/png' });
  if (!content.length) content.push({ type: 'text', text: 'OK' });
  return { content };
}

const MAX_BBOX_AREA_DEG2 = 0.02;
export const OSM_API = 'https://api.openstreetmap.org/api/0.6/map';

export function validateBbox(
  a: Record<string, unknown>,
): string | [number, number, number, number] {
  const v = [a.min_lon, a.min_lat, a.max_lon, a.max_lat].map(Number);
  if (v.some((x) => !Number.isFinite(x)))
    return 'min_lon, min_lat, max_lon og max_lat må være tall.';
  const [minLon, minLat, maxLon, maxLat] = v as [number, number, number, number];
  if (minLon >= maxLon || minLat >= maxLat)
    return 'Boksen er ugyldig (min må være mindre enn max).';
  if (
    Math.abs(minLat) > 85 ||
    Math.abs(maxLat) > 85 ||
    Math.abs(minLon) > 180 ||
    Math.abs(maxLon) > 180
  )
    return 'Koordinatene er utenfor gyldig område.';
  if ((maxLon - minLon) * (maxLat - minLat) > MAX_BBOX_AREA_DEG2)
    return `Området er for stort (maks ${MAX_BBOX_AREA_DEG2} kvadratgrader, ca. 1–2 km på tvers). Velg et mindre utsnitt.`;
  return [minLon, minLat, maxLon, maxLat];
}

export function createTools(bridge: BridgeServer, fetchImpl: typeof fetch = fetch): Tool[] {
  const viaApp =
    (command: string, timeoutMs?: number) =>
    async (args: Record<string, unknown>): Promise<ToolOutput> => {
      try {
        return fromResult(await bridge.request(command, args, timeoutMs));
      } catch (e) {
        if (e instanceof NotConnectedError) return notConnected(bridge);
        return text((e as Error).message, true);
      }
    };
  const tool = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    handler: Tool['handler'],
  ): Tool => ({
    name,
    description,
    inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) },
    handler,
  });
  const app = (
    name: string,
    description: string,
    properties: Record<string, unknown> = {},
    required: string[] = [],
    timeoutMs?: number,
  ) => tool(name, description, properties, required, viaApp(name, timeoutMs));

  return [
    tool(
      'railcad_status',
      'Show whether the RailCAD browser app is connected, and how to connect it (port and pairing code).',
      {},
      [],
      async () =>
        text(
          bridge.connected
            ? 'RailCAD er koblet til.'
            : `RailCAD er ikke koblet til. Port ${bridge.port}, parkode ${bridge.code}: åpne RailCAD → Fil → «Koble til Claude (MCP) …».`,
        ),
    ),
    app(
      'get_project',
      `Summary of the open RailCAD project: name, counts of tracks/turnouts/connections, bounds, backgrounds, georeference, zones and sketches. ${CONVENTIONS}`,
    ),
    app(
      'get_zones',
      'List the user-drawn zones: kind "allowed" (usable plot) or "keepout" (do not touch), with polygons in local metres.',
    ),
    app('get_sketches', 'List the free sketches (lines, shapes, text) drawn over the plan.'),
    app(
      'list_objects',
      'List track segments, turnouts, crossings, dimensions with geometry, optionally filtered by type. Use limit/offset for large projects.',
      {
        types: {
          type: 'array',
          items: { type: 'string', enum: ['track_segment', 'turnout', 'crossing', 'dimension'] },
        },
        limit: num('Maximum number of objects (default 100, max 500)'),
        offset: num('Skip this many objects'),
      },
    ),
    app(
      'list_turnout_types',
      'List available turnout types (catalog ids with ratio, radius, length) for add_turnout.',
    ),
    app(
      'screenshot',
      'Render the current drawing (backgrounds, zones, tracks, sketches) as a PNG so you can see it. Optionally fit the view to everything first.',
      {
        fit_all: { type: 'boolean', description: 'Zoom to fit all content first (default true)' },
        width_px: num('Image width in pixels (default 1400, 400–2400)'),
      },
      [],
      60_000,
    ),
    app(
      'add_line',
      `Add a straight track. ${CONVENTIONS} Provide x, y, heading_deg, length_m, or from_port to continue from a free port.`,
      {
        x: num('Start X (m)'),
        y: num('Start Y (m)'),
        heading_deg: num('Heading (deg)'),
        length_m: num('Length (m)'),
        from_port: portRef,
      },
      ['length_m'],
    ),
    app(
      'add_line_between',
      'Add a straight track between two points (local metres).',
      { a: point('Start [x, y]'), b: point('End [x, y]') },
      ['a', 'b'],
    ),
    app(
      'add_arc',
      `Add a circular-arc track. ${CONVENTIONS} Provide x, y, heading_deg (start tangent), radius_m (signed), sweep_deg (0–360), or from_port.`,
      {
        x: num('Start X (m)'),
        y: num('Start Y (m)'),
        heading_deg: num('Start tangent heading (deg)'),
        radius_m: num('Signed radius (m)'),
        sweep_deg: num('Sweep angle (deg)'),
        from_port: portRef,
      },
      ['radius_m', 'sweep_deg'],
    ),
    app(
      'add_turnout',
      'Place a turnout (see list_turnout_types). Either give x, y, heading_deg (stem direction) and hand, or from_port to attach to a free port.',
      {
        catalog_id: { type: 'string' },
        hand: { type: 'string', enum: ['left', 'right'] },
        x: num('X (m)'),
        y: num('Y (m)'),
        heading_deg: num('Heading (deg)'),
        from_port: portRef,
      },
      ['catalog_id', 'hand'],
    ),
    app(
      'connect_ports',
      'Connect pairs of coincident free ports (end-to-end). Ports must already coincide in position and be tangent.',
      {
        pairs: {
          type: 'array',
          items: { type: 'object', properties: { a: portRef, b: portRef }, required: ['a', 'b'] },
        },
      },
      ['pairs'],
    ),
    app(
      'auto_connect',
      'Connect every pair of free ports that already coincide (within tolerance).',
      { tolerance_m: num('Position tolerance (default 0.001)') },
    ),
    app(
      'add_zone',
      'Add a zone polygon. kind "allowed" = usable plot, "keepout" = area that must not be touched.',
      {
        kind: { type: 'string', enum: ['allowed', 'keepout'] },
        name: { type: 'string' },
        points: { type: 'array', items: point('[x, y]'), minItems: 3 },
      },
      ['kind', 'points'],
    ),
    app(
      'add_sketch',
      'Add a free sketch over the plan: a path (open line or closed shape) or a text label. Not part of the track model.',
      {
        kind: { type: 'string', enum: ['path', 'text'] },
        points: { type: 'array', items: point('[x, y]') },
        closed: { type: 'boolean' },
        color: { type: 'string', description: '#rrggbb' },
        width: num('Line width in px (0.5–30)'),
        fill: { type: 'string', description: '#rrggbb, closed shapes only' },
        text: { type: 'string' },
        size_m: num('Text height in metres'),
      },
      ['kind', 'points'],
    ),
    app(
      'magic_pen_preview',
      'Magic pen (read-only): fit a rough polyline or a user sketch to rail alignment (straights and circular curves) ' +
        "following the project's alignment rules (min radius, straight between reverse curves, min element length). " +
        'Ends within port_snap_m of a free port are locked to that port. An end on the side of a straight track inserts a turnout from the TRV catalogue there ' +
        '(the track is split and reconnected); a stroke between two parallel tracks becomes a crossover with a straight between the turnouts. ' +
        'Returns elements, turnouts, max deviation, adjustments and warnings. ' +
        'Fails if the user has not set the rules in Project settings (there are no defaults).',
      {
        points: {
          type: 'array',
          items: point('[x, y]'),
          description: 'Stroke points in drawing order',
        },
        sketch_id: { type: 'string', description: 'Use a path sketch instead of points' },
        port_snap_m: num('Distance for locking an end to a free port (default 2 m)'),
      },
    ),
    app(
      'magic_pen_build',
      'Magic pen: same as magic_pen_preview, but builds the tracks (connected, one undo step).',
      {
        points: {
          type: 'array',
          items: point('[x, y]'),
          description: 'Stroke points in drawing order',
        },
        sketch_id: { type: 'string', description: 'Use a path sketch instead of points' },
        port_snap_m: num('Distance for locking an end to a free port (default 2 m)'),
      },
    ),
    app(
      'set_style',
      'Set colour and/or line width on tracks, turnouts or crossings (visual only).',
      {
        ids: { type: 'array', items: { type: 'string' } },
        color: { type: 'string', description: '#rrggbb' },
        width: num('px (0.5–12)'),
      },
      ['ids'],
    ),
    app(
      'delete_objects',
      'Delete tracks/turnouts/crossings/dimensions by id (locked objects are skipped).',
      { ids: { type: 'array', items: { type: 'string' } } },
      ['ids'],
    ),
    app('delete_zone', 'Delete a zone by id.', { id: { type: 'string' } }, ['id']),
    app('delete_sketch', 'Delete a sketch by id.', { id: { type: 'string' } }, ['id']),
    app('undo', 'Undo the last change (the user can also do this in the app).', {
      steps: num('Number of steps (default 1)'),
    }),
    app('redo', 'Redo a change that was undone.', { steps: num('Number of steps (default 1)') }),
    app(
      'set_georef',
      'Set the map reference (georeferencing) of the project from a longitude/latitude origin. crs: EPSG:25832 (UTM 32), EPSG:25833 (UTM 33), EPSG:5110 (NTM 10).',
      {
        crs: { type: 'string', enum: ['EPSG:25832', 'EPSG:25833', 'EPSG:5110'] },
        lat: num('Latitude of local (0,0)'),
        lon: num('Longitude of local (0,0)'),
        true_north: {
          type: 'boolean',
          description: 'Local Y = true north (default false: grid axes)',
        },
      },
      ['crs', 'lat', 'lon'],
    ),
    tool(
      'import_osm',
      'Fetch OpenStreetMap data (tracks, buildings, roads) for a small bounding box from api.openstreetmap.org and add it as a map background in RailCAD. Only the bounding box is sent to OpenStreetMap. Max ~0.02 square degrees.',
      {
        min_lon: num('West'),
        min_lat: num('South'),
        max_lon: num('East'),
        max_lat: num('North'),
        name: { type: 'string', description: 'Background name (default "OpenStreetMap")' },
      },
      ['min_lon', 'min_lat', 'max_lon', 'max_lat'],
      async (args) => {
        const bbox = validateBbox(args);
        if (typeof bbox === 'string') return text(bbox, true);
        if (!bridge.connected) return notConnected(bridge);
        let xml: string;
        try {
          const res = await fetchImpl(`${OSM_API}?bbox=${bbox.join(',')}`, {
            headers: { 'User-Agent': 'RailCAD-MCP/0.1', Accept: 'application/xml' },
            signal: AbortSignal.timeout(30_000),
          });
          if (!res.ok)
            return text(
              `OpenStreetMap svarte ${res.status}: ${(await res.text()).slice(0, 200)}`,
              true,
            );
          xml = await res.text();
        } catch (e) {
          return text(`Kunne ikke hente fra OpenStreetMap: ${(e as Error).message}`, true);
        }
        return viaApp(
          'add_osm_background',
          60_000,
        )({ xml, name: String(args.name ?? 'OpenStreetMap') });
      },
    ),
  ];
}
