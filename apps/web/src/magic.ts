import {
  TURNOUT_CATALOG,
  TURNOUT_CATALOG_REVISION,
  definitionFromCatalog,
  isTrack,
  type AlignmentRules,
  type Connection,
  type LineGeometry,
  type PortName,
  type RailObject,
  type TrackGeometry,
  type TurnoutDefinition,
  type TurnoutPlacement,
  type Vec2,
} from '@railcad/domain';
import type { FitNote, FitResult, PortRef, Pose } from '@railcad/geometry-api';
import { geometryEngine as engine } from './engine';

/** Ledig port med posisjon og UTGÅENDE retning (som `project.freePorts`). */
export interface FreePort {
  objectId: string;
  port: PortName;
  point: readonly [number, number];
  headingRad: number;
}

/** Referanse i en bygging: nytt objekt (nøkkel) eller eksisterende (objekt-ID). */
export type BuildRef = { key: string; port: PortName } | { objectId: string; port: PortName };

/**
 * Alt magisk blyant legger inn, som én angrebar handling: nye objekter, endret geometri på
 * eksisterende spor (når et spor deles for en veksel), koblinger og omkobling av eksisterende
 * koblinger som pekte på en port som flyttet.
 */
export interface MagicBuild {
  parts: Array<
    | {
        key: string;
        kind: 'track';
        track: TrackGeometry;
        /** Arver lag og stil fra dette sporet. */ inheritFrom?: string;
      }
    | { key: string; kind: 'turnout'; turnout: TurnoutPlacement }
  >;
  links: Array<{ a: BuildRef; b: BuildRef }>;
  replace: Array<{ id: string; geometry: TrackGeometry }>;
  remap: Array<{ from: PortRef; to: BuildRef }>;
}

export interface MagicPlan {
  fit: FitResult | null;
  /** Null når ingenting kan bygges. */
  build: MagicBuild | null;
  /** Feil når ingenting kan bygges. */
  error?: string;
  /** Sporveksler som settes inn (for forhåndsvisning og oppsummering). */
  turnouts: Array<{ placement: TurnoutPlacement; def: TurnoutDefinition; trackId: string }>;
  adjustments: FitNote[];
  warnings: FitNote[];
  /** Streken starter / slutter i en ledig port. */
  startPort?: PortRef;
  endPort?: PortRef;
}

export interface MagicContext {
  freePorts: readonly FreePort[];
  objects: readonly RailObject[];
  connections: readonly Connection[];
  /** Låste objekter (egne eller på låst lag) – deles ikke. */
  lockedIds?: ReadonlySet<string>;
}

function nearestPort(
  ports: readonly FreePort[],
  p: Vec2,
  tolM: number,
  skip?: FreePort,
): FreePort | undefined {
  let best: FreePort | undefined;
  let bestD = tolM;
  for (const q of ports) {
    if (skip && q.objectId === skip.objectId && q.port === skip.port) continue;
    const d = Math.hypot(q.point[0] - p[0], q.point[1] - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** Rett spor der punktet ligger på siden (ikke ved endene), innenfor `tolM`. */
function trackSideAt(
  objects: readonly RailObject[],
  p: Vec2,
  tolM: number,
): { id: string; geometry: LineGeometry; s: number; locked?: boolean } | undefined {
  let best: { id: string; geometry: LineGeometry; s: number } | undefined;
  let bestD = tolM;
  for (const o of objects) {
    if (!isTrack(o) || o.geometry.kind !== 'line') continue;
    const c = engine.closestPoint(o.geometry, p);
    if (c.distanceM > bestD) continue;
    if (c.s <= tolM || c.s >= o.geometry.lengthM - tolM) continue;
    bestD = c.distanceM;
    best = { id: o.id, geometry: o.geometry, s: c.s };
  }
  return best;
}

function polyLength(pts: readonly Vec2[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  }
  return l;
}

/** Strekens retning ut fra startpunktet (fra start til punktet ~`d` meter langs streken). */
function departure(pts: readonly Vec2[], d: number): number {
  const a = pts[0] as Vec2;
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    if (l >= d || i === pts.length - 1) {
      return Math.atan2(pts[i]![1] - a[1], pts[i]![0] - a[0]);
    }
  }
  return 0;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const fmt = (x: number) => x.toLocaleString('nb-NO', { maximumFractionDigits: x < 10 ? 2 : 1 });

/**
 * Vekseltype fra TRV-katalogen: radius ≥ minsteradius, vinkel nærmest strekens avgreningsvinkel,
 * ved likhet den slakeste. Finnes ingen med stor nok radius, brukes den slakeste (med varsel).
 */
export function chooseTurnout(
  alphaRad: number,
  rules: AlignmentRules,
): { def: TurnoutDefinition; belowMinRadius: boolean } {
  const defs = TURNOUT_CATALOG.map(definitionFromCatalog);
  const r = (d: TurnoutDefinition) => d.branches[0]!.radiusM;
  const ok = defs.filter((d) => r(d) >= rules.minRadiusM - 1e-9);
  const pool = ok.length ? ok : [...defs].sort((a, b) => r(b) - r(a)).slice(0, 1);
  const score = (d: TurnoutDefinition) => Math.abs(Math.atan(1 / d.branches[0]!.ratioN) - alphaRad);
  const best = [...pool].sort((a, b) => score(a) - score(b) || r(b) - r(a))[0]!;
  return { def: best, belowMinRadius: !ok.length };
}

interface Branch {
  key: string;
  trackId: string;
  placement: TurnoutPlacement;
  def: TurnoutDefinition;
  /** Vekselens avvikende ende: utgående pose (bort fra vekselen). */
  diverging: Pose;
  parts: MagicBuild['parts'];
  links: MagicBuild['links'];
  replace: MagicBuild['replace'];
  remap: MagicBuild['remap'];
  notes: FitNote[];
  warnings: FitNote[];
}

/**
 * Sporveksel der streken går ut fra siden av et rett spor. Sporet deles: delen foran vekselen
 * beholder sporets ID, delen bak blir et nytt spor, og vekselens stamspor ligger imellom.
 */
function branchFrom(
  track: { id: string; geometry: LineGeometry; s: number },
  stroke: readonly Vec2[],
  rules: AlignmentRules,
  tolM: number,
  key: string,
  /** Ønsket plassering (avstand langs sporet) i stedet for der streken treffer. */
  sTarget?: number,
): Branch | { error: string } {
  const g = track.geometry;
  const len = g.lengthM;
  const dir = departure(stroke, Math.min(Math.max(15, 3 * tolM), polyLength(stroke) / 3));
  const forward = Math.cos(dir - g.headingRad) >= 0;
  const heading = forward ? g.headingRad : g.headingRad + Math.PI;
  const dev = wrap(dir - heading);
  const hand: 'left' | 'right' = dev >= 0 ? 'left' : 'right';
  const { def, belowMinRadius } = chooseTurnout(Math.abs(dev), rules);
  const stem = def.stemLengthM ?? 0;
  if (len < stem + 0.01) {
    return { error: `Sporet ${track.id} er for kort (${fmt(len)} m) til en ${def.name}.` };
  }
  // Stokkskinneskjøten (SS) der streken starter, flyttet om nødvendig så vekselen får plass.
  const want = sTarget ?? track.s;
  const sSS = forward
    ? Math.min(Math.max(want, 0), len - stem)
    : Math.min(Math.max(want, stem), len);
  const at = engine.poseAt(g, sSS).point;
  const placement: TurnoutPlacement = {
    catalogId: def.id,
    catalogRevision: TURNOUT_CATALOG_REVISION,
    position: at,
    headingRad: heading,
    hand,
  };
  const layout = engine.turnoutLayout(def, placement);
  const diverging = layout.ports.diverging_out as Pose;

  // Deler av sporet: [0, a] og [b, len].
  const [a, b] = forward ? [sSS, sSS + stem] : [sSS - stem, sSS];
  const piece = (from: number, to: number): LineGeometry | null =>
    to - from > 1e-3
      ? {
          kind: 'line',
          start: engine.poseAt(g, from).point,
          headingRad: g.headingRad,
          lengthM: to - from,
        }
      : null;
  const before = piece(0, a);
  const after = piece(b, len);
  // Vekselporten mot sporets start og mot sporets slutt.
  const towardStart: PortName = forward ? 'stem_in' : 'stem_out';
  const towardEnd: PortName = forward ? 'stem_out' : 'stem_in';

  const parts: MagicBuild['parts'] = [{ key, kind: 'turnout', turnout: placement }];
  const links: MagicBuild['links'] = [];
  const replace: MagicBuild['replace'] = [];
  const remap: MagicBuild['remap'] = [];
  const t = (port: PortName): BuildRef => ({ key, port });
  if (before) {
    replace.push({ id: track.id, geometry: before });
    links.push({ a: { objectId: track.id, port: 'end' }, b: t(towardStart) });
    if (after) {
      parts.push({ key: `${key}-b`, kind: 'track', track: after, inheritFrom: track.id });
      links.push({ a: t(towardEnd), b: { key: `${key}-b`, port: 'start' } });
      remap.push({
        from: { objectId: track.id, port: 'end' },
        to: { key: `${key}-b`, port: 'end' },
      });
    } else {
      remap.push({ from: { objectId: track.id, port: 'end' }, to: t(towardEnd) });
    }
  } else {
    // Vekselen står helt i starten av sporet: sporet blir delen bak vekselen.
    replace.push({ id: track.id, geometry: after as LineGeometry });
    links.push({ a: t(towardEnd), b: { objectId: track.id, port: 'start' } });
    remap.push({ from: { objectId: track.id, port: 'start' }, to: t(towardStart) });
  }

  const side = hand === 'left' ? 'venstre' : 'høyre';
  const notes: FitNote[] = [
    { at, text: `Sporveksel ${def.name} (${side}) satt inn i ${track.id}.` },
  ];
  if (Math.abs(sSS - track.s) > 0.5) {
    const why =
      sTarget !== undefined && Math.abs(sSS - sTarget) < 1e-6
        ? 'så sporforbindelsen blir rett'
        : 'for å få plass på sporet';
    notes.push({ at, text: `Vekselen flyttet ${fmt(Math.abs(sSS - track.s))} m ${why}.` });
  }
  const warnings: FitNote[] = belowMinRadius
    ? [
        {
          at,
          text: `Ingen veksel i katalogen har radius ≥ minsteradius (${fmt(rules.minRadiusM)} m).`,
        },
      ]
    : [];
  return {
    key,
    trackId: track.id,
    placement,
    def,
    diverging,
    parts,
    links,
    replace,
    remap,
    notes,
    warnings,
  };
}

/** Kutter streken fram til punktet nærmest `p` (i første halvdel) og starter den i `p`. */
function trimStart(pts: readonly Vec2[], p: Vec2): Vec2[] {
  let bi = 0;
  let bd = Infinity;
  const half = Math.max(1, Math.floor(pts.length / 2));
  for (let i = 0; i < half; i++) {
    const d = Math.hypot(pts[i]![0] - p[0], pts[i]![1] - p[1]);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  return [p, ...pts.slice(bi + 1)];
}

/**
 * Magisk blyant: gjør en strek om til et sporforslag. Endrer ikke modellen.
 *
 * - Starter/slutter streken innenfor `tolM` fra en ledig port, låses enden til porten.
 * - Starter/slutter den på siden av et rett spor, settes det inn en sporveksel der (sporet deles),
 *   og sporet bygges videre fra vekselens avvikende ende.
 */
export function planStroke(
  points: readonly Vec2[],
  rules: AlignmentRules,
  ctx: MagicContext,
  tolM: number,
  precisionM = 0,
): MagicPlan {
  const adjustments: FitNote[] = [];
  const warnings: FitNote[] = [];
  let pts = [...points];
  if (pts.length < 2) {
    return {
      fit: null,
      build: null,
      error: 'Streken trenger minst to punkter.',
      turnouts: [],
      adjustments,
      warnings,
    };
  }
  const locked = ctx.lockedIds ?? new Set<string>();

  // Start: ledig port, ellers siden av et spor.
  const sPort = nearestPort(ctx.freePorts, pts[0]!, tolM);
  let startBranch: Branch | undefined;
  if (!sPort) {
    const hit = trackSideAt(ctx.objects, pts[0]!, tolM);
    if (hit && locked.has(hit.id)) {
      warnings.push({ at: pts[0]!, text: `Sporet ${hit.id} er låst – ingen veksel satt inn.` });
    } else if (hit) {
      const b = branchFrom(hit, pts, rules, tolM, 't0');
      if ('error' in b) warnings.push({ at: pts[0]!, text: b.error });
      else startBranch = b;
    }
  }

  // Slutt: ledig port, ellers siden av et (annet) spor.
  const last = pts[pts.length - 1]!;
  const ePort = nearestPort(ctx.freePorts, last, tolM, sPort);
  let endBranch: Branch | undefined;
  let endHit: ReturnType<typeof trackSideAt>;
  if (!ePort) {
    const hit = trackSideAt(ctx.objects, last, tolM);
    endHit = hit;
    if (hit && hit.id === startBranch?.trackId) {
      warnings.push({
        at: last,
        text: 'Streken slutter på samme spor som den starter – bare én veksel.',
      });
    } else if (hit && locked.has(hit.id)) {
      warnings.push({ at: last, text: `Sporet ${hit.id} er låst – ingen veksel satt inn.` });
    } else if (hit) {
      const b = branchFrom(hit, [...pts].reverse(), rules, tolM, 't1');
      if ('error' in b) warnings.push({ at: last, text: b.error });
      else endBranch = b;
    }
  }

  // Sporforbindelse: flytt vekselen i slutten langs sporet så de avvikende sporene ligger på linje.
  let straightLink: { length: number } | undefined;
  if (startBranch && endBranch && endHit) {
    const A = startBranch.diverging;
    const B = endBranch.diverging;
    if (Math.abs(wrap(B.headingRad - A.headingRad - Math.PI)) < 1e-9) {
      const d: Vec2 = [Math.cos(A.headingRad), Math.sin(A.headingRad)];
      const u: Vec2 = [Math.cos(endHit.geometry.headingRad), Math.sin(endHit.geometry.headingRad)];
      const cross = (p: Vec2, q: Vec2) => p[0] * q[1] - p[1] * q[0];
      const du = cross(d, u);
      if (Math.abs(du) > 1e-6) {
        const delta = -cross(d, [B.point[0] - A.point[0], B.point[1] - A.point[1]]) / du;
        const moved = branchFrom(endHit, [...pts].reverse(), rules, tolM, 't1', endHit.s + delta);
        if (!('error' in moved)) {
          const P = moved.diverging.point;
          const off = cross(d, [P[0] - A.point[0], P[1] - A.point[1]]);
          const along = d[0] * (P[0] - A.point[0]) + d[1] * (P[1] - A.point[1]);
          if (Math.abs(off) < 1e-6 && along > -1e-3) {
            endBranch = moved;
            straightLink = { length: Math.max(0, along) };
          }
        }
      }
    }
  }

  // Streken mellom vekslene.
  if (startBranch) pts = trimStart(pts, startBranch.diverging.point);
  if (endBranch) pts = trimStart([...pts].reverse(), endBranch.diverging.point).reverse();

  const start: Pose | undefined = startBranch
    ? startBranch.diverging
    : sPort
      ? { point: [sPort.point[0], sPort.point[1]], headingRad: sPort.headingRad }
      : undefined;
  // Sporet skal kjøre INN i porten: motsatt av portens utgående retning.
  const endPose: Pose | undefined = endBranch
    ? { point: endBranch.diverging.point, headingRad: endBranch.diverging.headingRad + Math.PI }
    : ePort
      ? { point: [ePort.point[0], ePort.point[1]], headingRad: ePort.headingRad + Math.PI }
      : undefined;

  const branches = [startBranch, endBranch].filter((b): b is Branch => !!b);
  const minChain = Math.max(2 * rules.minElementLengthM, 0.5);
  const fit: FitResult | null = straightLink
    ? straightFit(startBranch!.diverging, straightLink.length, pts, rules)
    : polyLength(pts) >= minChain || !branches.length
      ? engine.fitAlignment({ points: pts, rules, precisionM, start, end: endPose })
      : null;

  if (!fit && branches.length) {
    adjustments.push({
      at: pts[0]!,
      text: 'Streken er for kort etter vekselen – bare vekselen settes inn.',
    });
  }
  if (fit && !fit.ok && !branches.length) {
    return { fit, build: null, error: fit.error, turnouts: [], adjustments, warnings };
  }
  const chain = fit?.ok ? fit.elements : [];
  const endReached = fit?.ok ? fit.endReached : false;
  // En veksel i slutten uten at sporet når den, er en løs veksel: dropp den.
  const direct = !!straightLink && chain.length === 0;
  const useEnd = endBranch && (chain.length ? endReached : direct);
  if (endBranch && !useEnd) {
    warnings.push({
      at: endBranch.placement.position,
      text: 'Vekselen i slutten ble ikke satt inn (sporet når den ikke).',
    });
  }
  const used = branches.filter((b) => b !== endBranch || useEnd);

  const build: MagicBuild = { parts: [], links: [], replace: [], remap: [] };
  for (const b of used) {
    build.parts.push(...b.parts);
    build.links.push(...b.links);
    build.replace.push(...b.replace);
    build.remap.push(...b.remap);
    adjustments.push(...b.notes);
    warnings.push(...b.warnings);
  }
  chain.forEach((g, i) => {
    build.parts.push({ key: `e${i}`, kind: 'track', track: g });
    if (i > 0)
      build.links.push({
        a: { key: `e${i - 1}`, port: 'end' },
        b: { key: `e${i}`, port: 'start' },
      });
  });
  if (chain.length) {
    const first = { key: 'e0', port: 'start' as const };
    const lastRef = { key: `e${chain.length - 1}`, port: 'end' as const };
    if (startBranch)
      build.links.push({ a: { key: startBranch.key, port: 'diverging_out' }, b: first });
    else if (sPort)
      build.links.push({ a: { objectId: sPort.objectId, port: sPort.port }, b: first });
    if (useEnd && endBranch)
      build.links.push({ a: lastRef, b: { key: endBranch.key, port: 'diverging_out' } });
    else if (ePort && endReached)
      build.links.push({ a: lastRef, b: { objectId: ePort.objectId, port: ePort.port } });
  }
  if (direct && startBranch && endBranch) {
    build.links.push({
      a: { key: startBranch.key, port: 'diverging_out' },
      b: { key: endBranch.key, port: 'diverging_out' },
    });
  }
  if (!build.parts.length) {
    return {
      fit,
      build: null,
      error: fit && !fit.ok ? fit.error : 'Fant ikke noe spor.',
      turnouts: [],
      adjustments,
      warnings,
    };
  }
  return {
    fit,
    build,
    turnouts: used.map((b) => ({ placement: b.placement, def: b.def, trackId: b.trackId })),
    adjustments,
    warnings,
    startPort: sPort ? { objectId: sPort.objectId, port: sPort.port } : undefined,
    endPort: ePort && endReached ? { objectId: ePort.objectId, port: ePort.port } : undefined,
  };
}

/** Rett spor mellom to veksler som står på linje (sporforbindelse). */
function straightFit(
  from: Pose,
  length: number,
  pts: readonly Vec2[],
  rules: AlignmentRules,
): FitResult {
  const elements: TrackGeometry[] =
    length > 1e-3
      ? [{ kind: 'line', start: from.point, headingRad: from.headingRad, lengthM: length }]
      : [];
  let maxDev = 0;
  let maxAt: Vec2 = from.point;
  if (elements.length) {
    for (const q of pts) {
      const d = engine.closestPoint(elements[0]!, q).distanceM;
      if (d > maxDev) {
        maxDev = d;
        maxAt = q;
      }
    }
  }
  const warnings: FitNote[] = [];
  if (elements.length && length < rules.minElementLengthM - 1e-6) {
    warnings.push({
      at: from.point,
      text: `Rett spor mellom vekslene er kortere enn ${fmt(rules.minElementLengthM)} m.`,
    });
  }
  return {
    ok: true,
    elements,
    maxDeviationM: maxDev,
    maxDeviationAt: maxAt,
    adjustments: [{ at: from.point, text: 'Sporforbindelse: rett spor mellom vekslene.' }],
    warnings,
    endReached: true,
  };
}

/** Akser for forhåndsvisning: nye spor og vekslenes akser. */
export function previewGeometry(plan: MagicPlan): TrackGeometry[] {
  const out: TrackGeometry[] = [];
  for (const t of plan.turnouts) out.push(...engine.turnoutLayout(t.def, t.placement).segments);
  if (plan.fit?.ok) out.push(...plan.fit.elements);
  return out;
}

/** Alle varsler (fra tilpasningen og fra vekslene). */
export function allWarnings(plan: MagicPlan): FitNote[] {
  return [...plan.warnings, ...(plan.fit?.ok ? plan.fit.warnings : [])];
}

/** Kort oppsummering av forslaget til statuslinje/varsel. */
export function summarize(plan: MagicPlan): string[] {
  if (!plan.build) return [plan.error ?? 'Fant ikke noe spor.'];
  const fit = plan.fit;
  const out: string[] = [];
  if (fit?.ok) {
    const lines = fit.elements.filter((g) => g.kind === 'line').length;
    const arcs = fit.elements.length - lines;
    const radii = fit.elements
      .filter((g) => g.kind === 'arc')
      .map((g) => Math.abs((g as { signedRadiusM: number }).signedRadiusM));
    out.push(
      `${lines} rettlinje${lines === 1 ? '' : 'r'}, ${arcs} kurve${arcs === 1 ? '' : 'r'}` +
        (radii.length ? ` (R ${radii.map((r) => fmt(r)).join(', ')} m)` : ''),
      `Største avvik fra streken: ${fmt(fit.maxDeviationM)} m`,
    );
  }
  if (plan.startPort) out.push('Kobles til porten i starten');
  if (plan.endPort) out.push('Kobles til porten i slutten');
  const adj = [...plan.adjustments, ...(fit?.ok ? fit.adjustments : [])];
  const slacker = adj.filter((a) => a.text.startsWith('Kurve gjort slakere'));
  if (slacker.length > 1) out.push(`${slacker.length} kurver gjort slakere til minsteradius`);
  for (const a of adj) if (slacker.length <= 1 || !slacker.includes(a)) out.push(a.text);
  for (const w of allWarnings(plan)) out.push(`⚠ ${w.text}`);
  return out;
}

/** Det appen trenger for å bygge et forslag (Pinia-storene oppfyller dette). */
export interface MagicEnv {
  project: MagicContext & {
    designParameters: { alignmentRules?: AlignmentRules };
    addMagicBuild(build: MagicBuild): string[];
  };
  ui: { notify(text: string, kind?: 'info' | 'error'): void; settingsOpen: boolean };
}

/** Reglene, eller null (og brukeren sendes til prosjektinnstillingene). */
export function requireRules(env: MagicEnv): AlignmentRules | null {
  const rules = env.project.designParameters.alignmentRules;
  if (rules) return rules;
  env.ui.notify(
    'Magisk blyant trenger regler for linjeføring. Sett dem i Prosjektinnstillinger (ingen standardverdier).',
    'error',
  );
  env.ui.settingsOpen = true;
  return null;
}

/** Legger inn et ferdig forslag som ett angretrinn og viser oppsummeringen. */
export function commitPlan(env: MagicEnv, plan: MagicPlan): string[] {
  if (!plan.build) {
    env.ui.notify(plan.error ?? 'Fant ikke noe spor.', 'error');
    return [];
  }
  const ids = env.project.addMagicBuild(plan.build);
  env.ui.notify(
    `Magisk blyant: ${summarize(plan).join(' · ')}`,
    allWarnings(plan).length ? 'error' : 'info',
  );
  return ids;
}
