import {
  DEFAULT_CRS,
  TURNOUT_CATALOG,
  TURNOUT_CATALOG_REVISION,
  findTurnoutDefinition,
  georefFromLonLat,
  isCrossing,
  isDimension,
  isTrack,
  isTurnout,
  nextId,
  type CrsId,
  type Georef,
  type PortName,
  type RailObject,
  type Sketch,
  type TrackGeometry,
  type Vec2,
  type Zone,
} from '@railcad/domain';
import { portKey } from '@railcad/geometry-api';
import { geometryEngine as engine } from '../engine';
import { importBackgroundFile } from '../io/background';
import { backgroundWorldBounds } from '../rendering/background';
import { cachedTurnoutLayout } from '../rendering/turnouts';
import { useProjectStore } from '../stores/project';
import { useViewStore } from '../stores/view';
import { renderViewToPng } from './screenshot';
import { allWarnings, commitPlan, planStroke, type MagicPlan } from '../magic';
import { useUiStore } from '../stores/ui';

/** Kommandoer som endrer prosjektet (krever at skriving er tillatt i appen). */
export const WRITE_COMMANDS = new Set([
  'add_line',
  'add_line_between',
  'add_arc',
  'add_turnout',
  'connect_ports',
  'auto_connect',
  'add_zone',
  'add_sketch',
  'magic_pen_build',
  'set_style',
  'delete_objects',
  'delete_zone',
  'delete_sketch',
  'undo',
  'redo',
  'set_georef',
  'add_osm_background',
]);

export interface CommandOutput {
  data?: unknown;
  /** PNG som base64 (uten data:-prefiks). */
  image?: string;
}

type Args = Record<string, unknown>;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (v: readonly number[]) => v.map(r3) as [number, number];

function num(a: Args, key: string, opts: { optional?: boolean } = {}): number {
  const v = a[key];
  if (v === undefined || v === null) {
    if (opts.optional) return NaN;
    throw new Error(`Mangler tall «${key}».`);
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`«${key}» må være et tall.`);
  return n;
}
function pt(a: Args, key: string): Vec2 {
  const v = a[key];
  if (!Array.isArray(v) || v.length !== 2 || v.some((x) => !Number.isFinite(Number(x))))
    throw new Error(`«${key}» må være [x, y] i meter.`);
  return [Number(v[0]), Number(v[1])];
}
function pts(a: Args, key: string, min: number): Vec2[] {
  const v = a[key];
  if (!Array.isArray(v) || v.length < min) throw new Error(`«${key}» må ha minst ${min} punkter.`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || p.some((x) => !Number.isFinite(Number(x))))
      throw new Error(`«${key}»[${i}] må være [x, y].`);
    return [Number(p[0]), Number(p[1])] as Vec2;
  });
}
const color = (v: unknown, what: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v))
    throw new Error(`${what} må være #rrggbb.`);
  return v.toLowerCase();
};
const ids = (a: Args): string[] => {
  const v = a.ids;
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string'))
    throw new Error('«ids» må være en liste med id-er.');
  return v as string[];
};

interface PortArg {
  objectId: string;
  port: PortName;
}
function portArg(a: Args, key: string): PortArg | null {
  const v = a[key] as { object_id?: unknown; port?: unknown } | undefined;
  if (v === undefined || v === null) return null;
  if (typeof v.object_id !== 'string' || typeof v.port !== 'string')
    throw new Error(`«${key}» må ha object_id og port.`);
  return { objectId: v.object_id, port: v.port as PortName };
}

/** Pose til en LEDIG port (feiler hvis porten finnes ikke eller allerede er koblet). */
function freePortPose(p: PortArg) {
  const project = useProjectStore();
  const pose = project.portPoses.get(portKey(p.objectId, p.port));
  if (!pose) throw new Error(`Porten ${p.objectId}:${p.port} finnes ikke.`);
  const used = project.connections.some(
    (c) =>
      (c.a.objectId === p.objectId && c.a.port === p.port) ||
      (c.b.objectId === p.objectId && c.b.port === p.port),
  );
  if (used) throw new Error(`Porten ${p.objectId}:${p.port} er allerede koblet.`);
  return pose;
}

function describeGeometry(g: TrackGeometry) {
  const end = engine.endPose(g);
  return {
    kind: g.kind,
    start: r2(g.start),
    heading_deg: r3(deg(g.headingRad)),
    ...(g.kind === 'line'
      ? { length_m: r3(g.lengthM) }
      : {
          radius_m: r3(g.signedRadiusM),
          sweep_deg: r3(deg(g.sweepRad)),
          length_m: r3(engine.length(g)),
        }),
    end: r2(end.point),
    end_heading_deg: r3(deg(end.headingRad)),
  };
}

function describeObject(o: RailObject): Record<string, unknown> {
  const base = { id: o.id, type: o.type, ...(o.locked ? { locked: true } : {}) };
  if (isTrack(o))
    return { ...base, ...describeGeometry(o.geometry), ...(o.style ? { style: o.style } : {}) };
  if (isTurnout(o)) {
    const layout = cachedTurnoutLayout(o);
    const ports: Record<string, unknown> = {};
    for (const [name, pose] of Object.entries(layout?.ports ?? {}))
      ports[name] = { point: r2(pose.point), heading_deg: r3(deg(pose.headingRad)) };
    return {
      ...base,
      catalog_id: o.turnout.catalogId,
      position: r2(o.turnout.position),
      heading_deg: r3(deg(o.turnout.headingRad)),
      hand: o.turnout.hand,
      ports,
      ...(o.style ? { style: o.style } : {}),
    };
  }
  if (isCrossing(o)) return { ...base, crossing: o.crossing };
  if (isDimension(o)) return { ...base, dimension: o.dimension };
  return base;
}

/** Magisk blyant fra MCP: strek fra `points` eller fra en skisse (`sketch_id`). */
function magicPlan(a: Args): MagicPlan {
  const project = useProjectStore();
  const rules = project.designParameters.alignmentRules;
  if (!rules) {
    throw new Error(
      'Prosjektet har ingen regler for linjeføring. Be brukeren fylle ut «Linjeføring (magisk blyant)» i Prosjektinnstillinger – RailCAD har bevisst ingen standardverdier.',
    );
  }
  let points: Vec2[];
  if (a.sketch_id !== undefined) {
    const k = project.sketches.find((x) => x.id === String(a.sketch_id));
    if (!k || k.kind !== 'path')
      throw new Error(`Fant ingen linjeskisse «${String(a.sketch_id)}».`);
    points = k.points;
  } else {
    points = pts(a, 'points', 2);
  }
  const snap = Number.isFinite(Number(a.port_snap_m)) ? Math.max(0, Number(a.port_snap_m)) : 2;
  return planStroke(points, rules, project, snap);
}

function describePlan(plan: MagicPlan) {
  if (!plan.build) throw new Error(plan.error ?? 'Fant ikke noe spor.');
  const fit = plan.fit?.ok ? plan.fit : null;
  const note = (n: { at: readonly number[]; text: string }) => ({ at: r2(n.at), text: n.text });
  return {
    elements: fit ? fit.elements.map(describeGeometry) : [],
    turnouts: plan.turnouts.map((t) => ({
      catalog_id: t.def.id,
      name: t.def.name,
      hand: t.placement.hand,
      position: r2(t.placement.position),
      heading_deg: r3(deg(t.placement.headingRad)),
      split_track: t.trackId,
    })),
    max_deviation_m: fit ? r3(fit.maxDeviationM) : null,
    max_deviation_at: fit ? r2(fit.maxDeviationAt) : null,
    adjustments: [...plan.adjustments, ...(fit?.adjustments ?? [])].map(note),
    warnings: allWarnings(plan).map(note),
    start_port: plan.startPort ? `${plan.startPort.objectId}:${plan.startPort.port}` : null,
    end_port: plan.endPort ? `${plan.endPort.objectId}:${plan.endPort.port}` : null,
  };
}

function polygonArea(p: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i] as Vec2;
    const n = p[(i + 1) % p.length] as Vec2;
    a += q[0] * n[1] - n[0] * q[1];
  }
  return Math.abs(a) / 2;
}

export async function runCommand(
  name: string,
  a: Args,
  allowWrites: boolean,
): Promise<CommandOutput> {
  if (WRITE_COMMANDS.has(name) && !allowWrites) {
    throw new Error(
      'Skriving er slått av i RailCAD. Be brukeren slå på «Tillat Claude å endre prosjektet» i dialogen Fil → Koble til Claude.',
    );
  }
  const project = useProjectStore();
  const view = useViewStore();

  switch (name) {
    // ---------- lese ----------
    case 'get_project': {
      const counts = { track_segment: 0, turnout: 0, crossing: 0, dimension: 0 };
      for (const o of project.objects) counts[o.type]++;
      return {
        data: {
          name: project.meta.name,
          units: 'm',
          counts: { ...counts, connections: project.connections.length },
          free_ports: project.freePorts.length,
          georef: project.georef
            ? {
                crs: project.georef.crs,
                origin: project.georef.origin,
                rotation_deg: r3(deg(project.georef.rotationRad)),
              }
            : null,
          backgrounds: project.backgrounds.map((b) => ({
            id: b.id,
            name: b.name,
            kind: b.kind,
            visible: b.visible,
          })),
          zones: project.zones.map((z) => ({
            id: z.id,
            kind: z.kind,
            name: z.name,
            points: z.points.length,
            area_m2: Math.round(polygonArea(z.points)),
          })),
          sketches: project.sketches.length,
          selection: project.selection,
          view: { center: r2([view.view.cx, view.view.cy]), px_per_m: r3(view.view.scale) },
          unsaved_changes: project.dirty,
        },
      };
    }
    case 'get_zones':
      return {
        data: project.zones.map((z) => ({
          id: z.id,
          kind: z.kind,
          name: z.name,
          area_m2: Math.round(polygonArea(z.points)),
          points: z.points.map(r2),
        })),
      };
    case 'get_sketches':
      return { data: project.sketches.map((k) => ({ ...k, points: k.points.map(r2) })) };
    case 'list_objects': {
      const types = Array.isArray(a.types) ? (a.types as string[]) : null;
      const limit = Math.min(
        500,
        Math.max(1, Number.isFinite(Number(a.limit)) ? Number(a.limit) : 100),
      );
      const offset = Math.max(0, Number.isFinite(Number(a.offset)) ? Number(a.offset) : 0);
      const list = project.objects.filter((o) => !types || types.includes(o.type));
      return {
        data: {
          total: list.length,
          offset,
          objects: list.slice(offset, offset + limit).map(describeObject),
          connections:
            offset === 0
              ? project.connections.map(
                  (c) => `${c.a.objectId}:${c.a.port} <-> ${c.b.objectId}:${c.b.port}`,
                )
              : undefined,
        },
      };
    }
    case 'list_turnout_types': {
      const own = project.customTurnouts.map((c) => ({
        catalog_id: c.id,
        name: c.name,
        origin: 'custom',
      }));
      return {
        data: [
          ...TURNOUT_CATALOG.map((t) => ({
            catalog_id: t.catalogId,
            name: t.name,
            ratio: `1:${t.ratioN}`,
            radius_m: t.radiusM,
            length_m: r3(t.mainDimensionsMm.L / 1000),
            verification: 'delvis verifisert',
          })),
          ...own,
        ],
      };
    }
    case 'screenshot': {
      if (a.fit_all !== false) view.fitAll();
      const width = Math.min(
        2400,
        Math.max(400, Number.isFinite(Number(a.width_px)) ? Number(a.width_px) : 1400),
      );
      const image = await renderViewToPng(width);
      return {
        image,
        data: { px_per_m: r3(view.view.scale), center: r2([view.view.cx, view.view.cy]) },
      };
    }

    // ---------- bygge ----------
    case 'add_line': {
      const length = num(a, 'length_m');
      if (length <= 0) throw new Error('length_m må være større enn 0.');
      const from = portArg(a, 'from_port');
      let geometry: TrackGeometry;
      if (from) {
        const pose = freePortPose(from);
        geometry = {
          kind: 'line',
          start: pose.point,
          headingRad: pose.headingRad,
          lengthM: length,
        };
        const id = project.addTrackFromPort(geometry, from);
        return { data: { id, ...describeGeometry(geometry) } };
      }
      geometry = {
        kind: 'line',
        start: [num(a, 'x'), num(a, 'y')],
        headingRad: rad(num(a, 'heading_deg')),
        lengthM: length,
      };
      const id = project.addTrack(geometry);
      return { data: { id, ...describeGeometry(geometry) } };
    }
    case 'add_line_between': {
      const p = pt(a, 'a');
      const q = pt(a, 'b');
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const length = Math.hypot(dx, dy);
      if (length < 0.001) throw new Error('Punktene ligger for tett.');
      const geometry: TrackGeometry = {
        kind: 'line',
        start: p,
        headingRad: Math.atan2(dy, dx),
        lengthM: length,
      };
      const id = project.addTrack(geometry);
      return { data: { id, ...describeGeometry(geometry) } };
    }
    case 'add_arc': {
      const radius = num(a, 'radius_m');
      const sweep = rad(num(a, 'sweep_deg'));
      if (radius === 0 || Math.abs(radius) > 1e5)
        throw new Error('radius_m må være ≠ 0 og under 100 000.');
      if (!(sweep > 0 && sweep < 2 * Math.PI))
        throw new Error('sweep_deg må være mellom 0 og 360.');
      const from = portArg(a, 'from_port');
      if (from) {
        const pose = freePortPose(from);
        const g: TrackGeometry = {
          kind: 'arc',
          start: pose.point,
          headingRad: pose.headingRad,
          signedRadiusM: radius,
          sweepRad: sweep,
        };
        const id = project.addTrackFromPort(g, from);
        return { data: { id, ...describeGeometry(g) } };
      }
      const g: TrackGeometry = {
        kind: 'arc',
        start: [num(a, 'x'), num(a, 'y')],
        headingRad: rad(num(a, 'heading_deg')),
        signedRadiusM: radius,
        sweepRad: sweep,
      };
      const id = project.addTrack(g);
      return { data: { id, ...describeGeometry(g) } };
    }
    case 'add_turnout': {
      const catalogId = String(a.catalog_id ?? '');
      if (!findTurnoutDefinition(catalogId, project.customTurnouts))
        throw new Error(`Ukjent veksltype «${catalogId}». Bruk list_turnout_types.`);
      const hand: 'left' | 'right' | null =
        a.hand === 'left' ? 'left' : a.hand === 'right' ? 'right' : null;
      if (!hand) throw new Error('hand må være «left» eller «right».');
      const from = portArg(a, 'from_port');
      const placement = (position: Vec2, headingRad: number) => ({
        catalogId,
        catalogRevision: TURNOUT_CATALOG_REVISION,
        position,
        headingRad,
        hand,
      });
      let id: string;
      if (from) {
        const pose = freePortPose(from);
        id = project.addTurnout(placement(pose.point, pose.headingRad), from);
      } else {
        id = project.addTurnout(placement([num(a, 'x'), num(a, 'y')], rad(num(a, 'heading_deg'))));
      }
      const o = project.byId.get(id);
      return { data: o ? describeObject(o) : { id } };
    }
    case 'connect_ports': {
      const list = a.pairs;
      if (!Array.isArray(list) || !list.length) throw new Error('«pairs» må være en liste.');
      const pairs = list.map((p: Args, i) => {
        const x = portArg(p, 'a');
        const y = portArg(p, 'b');
        if (!x || !y) throw new Error(`pairs[${i}] trenger a og b.`);
        return { a: x, b: y };
      });
      return { data: { connected: project.connectAll(pairs) } };
    }
    case 'auto_connect': {
      const tol = Number.isFinite(Number(a.tolerance_m)) ? Number(a.tolerance_m) : 0.001;
      const pairs = project.connectionSuggestions
        .filter((p) => p.distanceM <= tol)
        .map((p) => ({ a: p.a, b: p.b }));
      return { data: { connected: pairs.length ? project.connectAll(pairs) : 0 } };
    }
    case 'add_zone': {
      const kind = a.kind === 'allowed' || a.kind === 'keepout' ? a.kind : null;
      if (!kind) throw new Error('kind må være «allowed» eller «keepout».');
      const zone: Zone = {
        id: nextId(
          'zone',
          project.zones.map((z) => z.id),
        ),
        kind,
        name: String(a.name ?? (kind === 'keepout' ? 'Sperresone' : 'Tomt')).slice(0, 80),
        points: pts(a, 'points', 3),
      };
      project.addZone(zone);
      return { data: { id: zone.id, area_m2: Math.round(polygonArea(zone.points)) } };
    }
    case 'magic_pen_preview':
      return { data: describePlan(magicPlan(a)) };
    case 'magic_pen_build': {
      const plan = magicPlan(a);
      const data = describePlan(plan);
      const ids = commitPlan({ project, ui: useUiStore() }, plan);
      return { data: { ...data, ids } };
    }
    case 'add_sketch': {
      const kind = a.kind === 'path' || a.kind === 'text' ? a.kind : null;
      if (!kind) throw new Error('kind må være «path» eller «text».');
      const points = pts(a, 'points', kind === 'text' ? 1 : 2);
      const width = Number.isFinite(Number(a.width))
        ? Math.min(30, Math.max(0.5, Number(a.width)))
        : kind === 'text'
          ? 1
          : 2.5;
      const fill = color(a.fill, 'fill');
      const sketch: Sketch = {
        id: nextId(
          'skisse',
          project.sketches.map((k) => k.id),
        ),
        kind,
        points: kind === 'text' ? [points[0] as Vec2] : points,
        color: color(a.color, 'color') ?? '#ffd43b',
        width,
        ...(kind === 'path' && a.closed ? { closed: true } : {}),
        ...(kind === 'path' && a.closed && fill ? { fill } : {}),
        ...(kind === 'text'
          ? {
              text: String(a.text ?? '').slice(0, 300),
              sizeM: Number.isFinite(Number(a.size_m))
                ? Math.min(500, Math.max(0.5, Number(a.size_m)))
                : 3,
            }
          : {}),
      };
      if (kind === 'text' && !sketch.text) throw new Error('Tekst mangler (text).');
      project.addSketch(sketch);
      return { data: { id: sketch.id } };
    }
    case 'set_style': {
      const c = color(a.color, 'color');
      const w = Number.isFinite(Number(a.width))
        ? Math.min(12, Math.max(0.5, Number(a.width)))
        : undefined;
      if (c === undefined && w === undefined) throw new Error('Oppgi color og/eller width.');
      const changed = project.setStyle(ids(a), {
        ...(c ? { color: c } : {}),
        ...(w ? { width: w } : {}),
      });
      return { data: { changed } };
    }
    case 'delete_objects':
      return { data: { deleted: project.deleteIds(ids(a)) } };
    case 'delete_zone': {
      const id = String(a.id ?? '');
      if (!project.zones.some((z) => z.id === id)) throw new Error(`Fant ikke sonen ${id}.`);
      project.removeZone(id);
      return { data: { deleted: id } };
    }
    case 'delete_sketch': {
      const id = String(a.id ?? '');
      if (!project.sketches.some((k) => k.id === id)) throw new Error(`Fant ikke skissen ${id}.`);
      project.removeSketch(id);
      return { data: { deleted: id } };
    }
    case 'undo':
    case 'redo': {
      const steps = Math.min(
        50,
        Math.max(1, Number.isFinite(Number(a.steps)) ? Math.round(Number(a.steps)) : 1),
      );
      let done = 0;
      for (let i = 0; i < steps; i++) {
        if (name === 'undo' ? !project.canUndo : !project.canRedo) break;
        if (name === 'undo') project.undo();
        else project.redo();
        done++;
      }
      return { data: { steps_done: done } };
    }
    case 'set_georef': {
      const crs = String(a.crs ?? '') as CrsId;
      if (!['EPSG:25832', 'EPSG:25833', 'EPSG:5110'].includes(crs)) throw new Error('Ukjent crs.');
      const g: Georef = georefFromLonLat(crs, num(a, 'lon'), num(a, 'lat'), a.true_north === true);
      project.setGeoref(g);
      return { data: { crs: g.crs, origin: g.origin, rotation_deg: r3(deg(g.rotationRad)) } };
    }
    case 'add_osm_background': {
      const xml = String(a.xml ?? '');
      if (!xml.includes('<osm')) throw new Error('Mottok ikke gyldig OSM-data.');
      const file = new File([xml], `${String(a.name ?? 'OpenStreetMap')}.osm`, {
        type: 'text/xml',
      });
      const result = await importBackgroundFile(file, {
        existingIds: project.backgrounds.map((b) => b.id),
        viewCenter: [view.view.cx, view.view.cy],
        georef: project.georef,
      });
      if (!result.ok) throw new Error(result.error);
      if (result.georef && !project.georef) project.setGeoref(result.georef);
      project.addBackground(result.background);
      view.activeBackgroundId = result.background.id;
      view.fitToBounds(backgroundWorldBounds(result.background));
      return { data: { id: result.background.id, notes: result.notes } };
    }
    default:
      throw new Error(`Ukjent kommando: ${name}`);
  }
}

export { DEFAULT_CRS };
