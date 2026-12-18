import { describe, expect, it } from 'vitest';
import {
  findTurnoutDefinition,
  isTrack,
  isTurnout,
  type AlignmentRules,
  type Connection,
  type RailObject,
  type Vec2,
} from '@railcad/domain';
import { portKey, type Pose } from '@railcad/geometry-api';
import { geometryEngine as engine } from '../src/engine';
import { createMagicBuild } from '../src/commands/builders';
import { chooseTurnout, planStroke, type FreePort, type MagicContext } from '../src/magic';

const rules: AlignmentRules = {
  minRadiusM: 190,
  minReverseStraightM: 20,
  minElementLengthM: 5,
  maxDeviationM: 1,
};

const line = (id: string, x: number, y: number, h: number, len: number): RailObject => ({
  id,
  type: 'track_segment',
  geometry: { kind: 'line', start: [x, y], headingRad: h, lengthM: len },
});

function ports(objects: readonly RailObject[]): Map<string, Pose> {
  const m = new Map<string, Pose>();
  for (const o of objects) {
    if (isTrack(o)) {
      m.set(portKey(o.id, 'start'), engine.portPose(o.geometry, 'start'));
      m.set(portKey(o.id, 'end'), engine.portPose(o.geometry, 'end'));
    } else if (isTurnout(o)) {
      const def = findTurnoutDefinition(o.turnout.catalogId)!;
      for (const [k, v] of Object.entries(engine.turnoutLayout(def, o.turnout).ports)) {
        m.set(`${o.id}:${k}`, v as Pose);
      }
    }
  }
  return m;
}

function ctx(objects: RailObject[], connections: Connection[] = []): MagicContext {
  const used = new Set(
    connections.flatMap((c) => [portKey(c.a.objectId, c.a.port), portKey(c.b.objectId, c.b.port)]),
  );
  const freePorts: FreePort[] = [];
  for (const [k, p] of ports(objects)) {
    if (used.has(k)) continue;
    const i = k.lastIndexOf(':');
    freePorts.push({
      objectId: k.slice(0, i),
      port: k.slice(i + 1) as FreePort['port'],
      point: p.point,
      headingRad: p.headingRad,
    });
  }
  return { objects, connections, freePorts };
}

/** Rett strek fra `a` med retning `deg` (grader) og lengde `len`, punkter hver 2 m. */
function ray(a: Vec2, deg: number, len: number): Vec2[] {
  const h = (deg * Math.PI) / 180;
  const pts: Vec2[] = [];
  for (let s = 0; s <= len; s += 2) pts.push([a[0] + s * Math.cos(h), a[1] + s * Math.sin(h)]);
  return pts;
}

/** Legger planen inn og returnerer modellen etterpå. */
function apply(
  objects: RailObject[],
  connections: Connection[],
  plan: ReturnType<typeof planStroke>,
) {
  expect(plan.build, plan.error).not.toBeNull();
  const { patch } = createMagicBuild(objects, connections, plan.build!);
  const next = [...objects];
  for (const [id, e] of Object.entries(patch.objects)) {
    const i = next.findIndex((o) => o.id === id);
    if (i >= 0) next[i] = e.after!;
    else next.push(e.after!);
  }
  return { objects: next, connections: patch.connections!.after };
}

function expectAllConnectionsOk(objects: RailObject[], connections: Connection[]) {
  const res = engine.evaluateConnections(ports(objects), connections);
  for (const r of res) expect(r.status, JSON.stringify(r.connection)).toBe('ok');
}

describe('magisk blyant med sporveksler', () => {
  it('velger katalogtype etter vinkel og minsteradius', () => {
    expect(chooseTurnout((8 * Math.PI) / 180, rules).def.id).toBe('trv-60E1-1:9-R300-EVF');
    expect(chooseTurnout((4 * Math.PI) / 180, rules).def.id).toBe('trv-60E1-1:12-R500-EVF');
    const strict = chooseTurnout(0.1, { ...rules, minRadiusM: 400 });
    expect(strict.def.id).toBe('trv-60E1-1:12-R500-EVF');
    const none = chooseTurnout(0.1, { ...rules, minRadiusM: 1000 });
    expect(none.belowMinRadius).toBe(true);
  });

  it('strek fra siden av et spor gir veksel, deler sporet og kobler alt', () => {
    const objects = [line('track-001', 0, 0, 0, 300)];
    const plan = planStroke(ray([100, 0.3], 8, 200), rules, ctx(objects), 2);
    expect(plan.turnouts).toHaveLength(1);
    const t = plan.turnouts[0]!;
    expect(t.placement.hand).toBe('left');
    expect(t.placement.headingRad).toBeCloseTo(0, 12);
    expect(t.placement.position[0]).toBeCloseTo(100, 6);
    expect(t.trackId).toBe('track-001');

    const after = apply(objects, [], plan);
    // Originalsporet er forkortet til delen foran vekselen.
    const orig = after.objects.find((o) => o.id === 'track-001')!;
    expect(isTrack(orig) && orig.geometry.kind === 'line' && orig.geometry.lengthM).toBeCloseTo(
      100,
      6,
    );
    // Delen bak vekselen pluss stamsporet dekker resten av det opprinnelige sporet.
    const tracks = after.objects.filter(isTrack);
    expect(tracks.length).toBeGreaterThanOrEqual(3);
    expectAllConnectionsOk(after.objects, after.connections);
    // Hovedsporet er sammenhengende gjennom vekselen: track-001:end – stem_in, stem_out – ny del.
    const turnout = after.objects.find(isTurnout)!;
    const has = (a: string, b: string) =>
      after.connections.some(
        (c) =>
          [`${c.a.objectId}:${c.a.port}`, `${c.b.objectId}:${c.b.port}`].sort().join() ===
          [a, b].sort().join(),
      );
    expect(has('track-001:end', `${turnout.id}:stem_in`)).toBe(true);
    expect(
      after.connections.some((c) => c.a.objectId === turnout.id && c.a.port === 'diverging_out'),
    ).toBe(true);
  });

  it('strek mot sporets startretning og til høyre gir speilet veksel med riktig kobling', () => {
    const objects = [line('track-001', 0, 0, 0, 300)];
    const plan = planStroke(ray([200, -0.2], 180 + 8, 180), rules, ctx(objects), 2);
    const t = plan.turnouts[0]!;
    expect(Math.cos(t.placement.headingRad)).toBeCloseTo(-1, 9);
    expect(t.placement.hand).toBe('left'); // venstre sett i kjøreretningen (mot vest) = sørover
    const after = apply(objects, [], plan);
    expectAllConnectionsOk(after.objects, after.connections);
  });

  it('eksisterende koblinger i enden av et delt spor flyttes til den nye delen', () => {
    const objects = [line('track-001', 0, 0, 0, 300), line('track-002', 300, 0, 0, 50)];
    const connections: Connection[] = [
      { a: { objectId: 'track-001', port: 'end' }, b: { objectId: 'track-002', port: 'start' } },
    ];
    const plan = planStroke(ray([100, 0.3], 8, 200), rules, ctx(objects, connections), 2);
    const after = apply(objects, connections, plan);
    expectAllConnectionsOk(after.objects, after.connections);
    const toNext = after.connections.find(
      (c) => c.b.objectId === 'track-002' || c.a.objectId === 'track-002',
    )!;
    expect([toNext.a.objectId, toNext.b.objectId]).not.toContain('track-001');
  });

  it('sporforbindelse: strek mellom to parallelle spor gir to veksler koblet sammen', () => {
    const objects = [line('track-001', 0, 0, 0, 400), line('track-002', 0, 20, 0, 400)];
    // Fra spor 1 ved x=100, skrått opp til spor 2 ved x≈280.
    const pts = ray([100, 0], Math.atan2(20, 180) * (180 / Math.PI), Math.hypot(180, 20));
    const plan = planStroke(pts, rules, ctx(objects), 2);
    expect(plan.turnouts).toHaveLength(2);
    // Vekslene står på linje: ett rett spor imellom.
    expect(plan.fit?.ok && plan.fit.elements.map((g) => g.kind)).toEqual(['line']);
    expect(new Set(plan.turnouts.map((t) => t.trackId))).toEqual(
      new Set(['track-001', 'track-002']),
    );
    const after = apply(objects, [], plan);
    expect(after.objects.filter(isTurnout)).toHaveLength(2);
    expectAllConnectionsOk(after.objects, after.connections);
  });

  it('sporforbindelse med 4,7 m sporavstand', () => {
    const objects = [line('track-001', 0, 0, 0, 300), line('track-002', 0, 4.7, 0, 300)];
    const pts = ray([100, 0], 4.5, 60);
    const plan = planStroke(pts, rules, ctx(objects), 2);
    expect(plan.turnouts).toHaveLength(2);
    const after = apply(objects, [], plan);
    expectAllConnectionsOk(after.objects, after.connections);
    // Ingen løse ender i forbindelsen: begge vekslenes avvikende ender er koblet.
    for (const t of after.objects.filter(isTurnout)) {
      expect(
        after.connections.some(
          (c) =>
            (c.a.objectId === t.id && c.a.port === 'diverging_out') ||
            (c.b.objectId === t.id && c.b.port === 'diverging_out'),
        ),
      ).toBe(true);
    }
  });

  it('låst spor deles ikke', () => {
    const objects = [{ ...line('track-001', 0, 0, 0, 300), locked: true }];
    const c = { ...ctx(objects), lockedIds: new Set(['track-001']) };
    const plan = planStroke(ray([100, 0.3], 8, 200), rules, c, 2);
    expect(plan.turnouts).toHaveLength(0);
    expect(plan.warnings.some((w) => w.text.includes('låst'))).toBe(true);
  });
});
