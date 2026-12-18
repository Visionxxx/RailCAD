import { describe, expect, it } from 'vitest';
import type { AlignmentRules, TrackGeometry, Vec2 } from '@railcad/domain';
import type { FitResult, Pose } from '@railcad/geometry-api';
import { geometryEngine as e } from '../src';

const rules: AlignmentRules = {
  minRadiusM: 190,
  minReverseStraightM: 20,
  minElementLengthM: 5,
  maxDeviationM: 1,
};

/** Deterministisk pseudo-tilfeldig støy (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Part = { line: number } | { radius: number; deg: number };

/** Fasit-kjede fra start (0,0) mot øst. */
function chain(parts: Part[], start: Pose = { point: [0, 0], headingRad: 0 }): TrackGeometry[] {
  let pose = start;
  return parts.map((p) => {
    const g: TrackGeometry =
      'line' in p
        ? { kind: 'line', start: pose.point, headingRad: pose.headingRad, lengthM: p.line }
        : {
            kind: 'arc',
            start: pose.point,
            headingRad: pose.headingRad,
            signedRadiusM: p.radius,
            sweepRad: (p.deg * Math.PI) / 180,
          };
    pose = e.endPose(g);
    return g;
  });
}

/** Streken: punkter hver `step` meter langs kjeden, med normalfordelt-ish sidestøy. */
function stroke(geoms: TrackGeometry[], noise = 0, step = 1, seed = 1): Vec2[] {
  const r = rng(seed);
  const pts: Vec2[] = [];
  for (const g of geoms) {
    const len = e.length(g);
    for (let s = 0; s < len; s += step) {
      const p = e.poseAt(g, s);
      const n = (r() + r() + r() - 1.5) * noise;
      pts.push([p.point[0] - Math.sin(p.headingRad) * n, p.point[1] + Math.cos(p.headingRad) * n]);
    }
  }
  const last = geoms[geoms.length - 1] as TrackGeometry;
  pts.push(e.endPose(last).point);
  return pts;
}

function ok(r: FitResult) {
  if (!r.ok) throw new Error(r.error);
  return r;
}

const arcs = (els: TrackGeometry[]) =>
  els.filter((g): g is Extract<TrackGeometry, { kind: 'arc' }> => g.kind === 'arc');

function expectContinuous(els: TrackGeometry[]) {
  for (let i = 1; i < els.length; i++) {
    const a = e.endPose(els[i - 1] as TrackGeometry);
    const b = e.startPose(els[i] as TrackGeometry);
    expect(Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1])).toBeLessThan(1e-9);
    expect(
      Math.abs(
        Math.atan2(Math.sin(a.headingRad - b.headingRad), Math.cos(a.headingRad - b.headingRad)),
      ),
    ).toBeLessThan(1e-9);
  }
}

describe('magisk blyant: fitAlignment', () => {
  it('rett strek blir én rettlinje', () => {
    const r = ok(e.fitAlignment({ points: stroke(chain([{ line: 200 }]), 0.05), rules }));
    expect(r.elements).toHaveLength(1);
    expect(r.elements[0]!.kind).toBe('line');
    expect(r.maxDeviationM).toBeLessThan(0.2);
  });

  it('rettlinje–kurve–rettlinje med støy gir riktig radius', () => {
    const truth = chain([{ line: 120 }, { radius: 400, deg: 35 }, { line: 120 }]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.15), rules }));
    const a = arcs(r.elements);
    expect(a).toHaveLength(1);
    expect(Math.abs(a[0]!.signedRadiusM)).toBeGreaterThan(360);
    expect(Math.abs(a[0]!.signedRadiusM)).toBeLessThan(440);
    expect(a[0]!.signedRadiusM).toBeGreaterThan(0); // venstresving
    expect(r.maxDeviationM).toBeLessThan(rules.maxDeviationM);
    expect(r.warnings).toEqual([]);
    expectContinuous(r.elements);
  });

  it('høyrekurve gir negativ radius', () => {
    const truth = chain([{ line: 80 }, { radius: -300, deg: 40 }, { line: 80 }]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.1), rules }));
    const a = arcs(r.elements);
    expect(a.length).toBeGreaterThanOrEqual(1);
    expect(a.every((g) => g.signedRadiusM < 0)).toBe(true);
  });

  it('for skarp strek får nøyaktig minsteradius og en justering i rapporten', () => {
    const truth = chain([{ line: 100 }, { radius: 80, deg: 60 }, { line: 100 }]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.1), rules }));
    for (const g of arcs(r.elements)) {
      expect(Math.abs(g.signedRadiusM)).toBeGreaterThanOrEqual(rules.minRadiusM * (1 - 1e-9));
    }
    expect(r.adjustments.some((n) => n.text.includes('minsteradius'))).toBe(true);
    expectContinuous(r.elements);
  });

  it('svært skarp sving gir én kurve på minsteradius, ingen nesten-rette kurver', () => {
    // Tegnet med R ≈ 47 m – langt under minsteradius 190 m.
    const truth = chain([{ line: 60 }, { radius: 47, deg: 90 }, { line: 15 }]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.3, 0.5, 4), rules }));
    const a = arcs(r.elements);
    expect(a.length).toBeLessThanOrEqual(2);
    for (const g of a) {
      expect(Math.abs(g.signedRadiusM)).toBeGreaterThanOrEqual(rules.minRadiusM * (1 - 1e-9));
      expect(Math.abs(g.signedRadiusM)).toBeLessThan(1e5);
    }
    expect(r.warnings.some((w) => w.text.includes('avviker'))).toBe(true);
    expectContinuous(r.elements);
  });

  it('S-kurve får mellomrett på minst minReverseStraightM', () => {
    const truth = chain([
      { line: 80 },
      { radius: 350, deg: 25 },
      { radius: -350, deg: 25 },
      { line: 80 },
    ]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.1), rules }));
    const els = r.elements;
    for (let i = 1; i < els.length; i++) {
      const a = els[i - 1]!;
      const b = els[i]!;
      if (a.kind === 'arc' && b.kind === 'arc') {
        expect(Math.sign(a.signedRadiusM)).toBe(Math.sign(b.signedRadiusM));
      }
    }
    const signs = arcs(els).map((g) => Math.sign(g.signedRadiusM));
    expect(signs).toContain(1);
    expect(signs).toContain(-1);
    for (let i = 1; i < els.length - 1; i++) {
      const prev = els[i - 1]!;
      const cur = els[i]!;
      const next = els[i + 1]!;
      if (
        cur.kind === 'line' &&
        prev.kind === 'arc' &&
        next.kind === 'arc' &&
        Math.sign(prev.signedRadiusM) !== Math.sign(next.signedRadiusM)
      ) {
        expect(cur.lengthM).toBeGreaterThanOrEqual(rules.minReverseStraightM - 1e-9);
      }
    }
    expectContinuous(els);
  });

  it('låst start gir eksakt startpunkt og retning', () => {
    const start: Pose = { point: [10, 5], headingRad: 0.3 };
    const truth = chain([{ line: 60 }, { radius: 250, deg: 30 }, { line: 60 }], start);
    // Streken starter litt ved siden av porten – sporet skal likevel starte nøyaktig i porten.
    const pts = stroke(truth, 0.1).map((p) => [p[0] + 0.4, p[1] - 0.3] as Vec2);
    const r = ok(e.fitAlignment({ points: pts, rules, start }));
    const s = e.startPose(r.elements[0]!);
    expect(s.point[0]).toBe(10);
    expect(s.point[1]).toBe(5);
    expect(s.headingRad).toBe(0.3);
    expectContinuous(r.elements);
  });

  it('låst start og slutt treffes eksakt', () => {
    const truth = chain([{ line: 70 }, { radius: 300, deg: 40 }, { line: 90 }]);
    const start = e.startPose(truth[0]!);
    const end = e.endPose(truth[2]!);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.2, 1, 7), rules, start, end }));
    expect(r.endReached).toBe(true);
    const got = e.endPose(r.elements[r.elements.length - 1]!);
    expect(Math.hypot(got.point[0] - end.point[0], got.point[1] - end.point[1])).toBeLessThan(1e-6);
    expect(Math.abs(got.headingRad - end.headingRad)).toBeLessThan(1e-6);
    for (const g of arcs(r.elements)) {
      expect(Math.abs(g.signedRadiusM)).toBeGreaterThanOrEqual(rules.minRadiusM * (1 - 1e-9));
    }
    expectContinuous(r.elements);
  });

  it('elementene er aldri kortere enn minste elementlengde', () => {
    const truth = chain([
      { line: 50 },
      { radius: 220, deg: 20 },
      { line: 40 },
      { radius: 260, deg: 25 },
    ]);
    const r = ok(e.fitAlignment({ points: stroke(truth, 0.2, 0.7, 3), rules }));
    for (const g of r.elements)
      expect(e.length(g)).toBeGreaterThanOrEqual(rules.minElementLengthM - 1e-6);
  });

  it('grov håndtegnet strek gir få, rolige elementer', () => {
    const truth = chain([{ line: 150 }, { radius: 500, deg: 90 }, { line: 150 }]);
    const r = ok(
      e.fitAlignment({ points: stroke(truth, 0.8, 2, 5), rules: { ...rules, maxDeviationM: 1.5 } }),
    );
    expect(arcs(r.elements).length).toBeLessThanOrEqual(3);
    expect(r.elements.length).toBeLessThanOrEqual(7);
    expect(r.maxDeviationM).toBeLessThan(1.5);
    expectContinuous(r.elements);
  });

  it('låst slutt treffes selv om streken slutter et stykke unna porten', () => {
    const truth = chain([{ line: 60 }, { radius: -280, deg: 30 }, { line: 80 }]);
    const start = e.startPose(truth[0]!);
    const end = e.endPose(truth[2]!);
    const pts = stroke(truth, 0.2, 1, 9);
    pts[pts.length - 1] = [end.point[0] + 1.5, end.point[1] - 1];
    const r = ok(e.fitAlignment({ points: pts, rules, start, end }));
    expect(r.endReached).toBe(true);
    const got = e.endPose(r.elements[r.elements.length - 1]!);
    expect(Math.hypot(got.point[0] - end.point[0], got.point[1] - end.point[1])).toBeLessThan(1e-6);
    expectContinuous(r.elements);
  });

  it('lang strek med grov tegnepresisjon blir rolig og rask', () => {
    // ~1 km strek tegnet langt ute (ca. 3 m per piksel, skjelv på flere meter).
    const truth = chain([{ line: 400 }, { radius: 600, deg: 90 }, { line: 200 }]);
    const t0 = performance.now();
    const r = ok(e.fitAlignment({ points: stroke(truth, 8, 4, 2), rules, precisionM: 4 }));
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(r.elements.length).toBeLessThanOrEqual(12);
    expectContinuous(r.elements);
  });

  it('samme strek gir samme resultat', () => {
    const pts = stroke(chain([{ line: 90 }, { radius: 320, deg: 45 }, { line: 60 }]), 0.3, 1, 11);
    expect(e.fitAlignment({ points: pts, rules })).toEqual(e.fitAlignment({ points: pts, rules }));
  });

  it('avviser for kort strek og ugyldige regler', () => {
    expect(
      e.fitAlignment({
        points: [
          [0, 0],
          [0.1, 0],
        ],
        rules,
      }).ok,
    ).toBe(false);
    expect(
      e.fitAlignment({ points: stroke(chain([{ line: 50 }])), rules: { ...rules, minRadiusM: 0 } })
        .ok,
    ).toBe(false);
  });
});
