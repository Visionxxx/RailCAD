import type { AlignmentRules, TrackGeometry, Vec2 } from '@railcad/domain';
import type { FitInput, FitNote, FitResult, Pose } from '@railcad/geometry-api';
import { closestPoint, poseAt } from './track';
import { normalizeAngle, TWO_PI } from './vec';

/**
 * Magisk blyant: frihåndsstrek → kjede av rettlinjer og sirkelkurver.
 *
 * Fremgangsmåte (retningsdiagrammet): langs streken er en rettlinje en flat bit av retningen θ(s),
 * og en sirkelkurve en skrå bit med helning 1/R. Streken deles i slike biter med dynamisk
 * programmering, reglene legges på (minsteradius, mellomrett, elementlengde), og kjeden finjusteres
 * med Levenberg–Marquardt så den ligger nær streken. En låst sluttende treffes eksakt med en egen
 * Newton-løsning til slutt.
 *
 * Alt er deterministisk: samme inndata gir samme resultat.
 */

/** Element i kjeden: rettlinje (k = 0) eller sirkelkurve med fortegnet krumning k = 1/R. */
interface Elem {
  kind: 'L' | 'A';
  len: number;
  k: number;
}

const MAX_SAMPLES = 200;
const FIT_SAMPLES = 120;
const SMOOTH_PASSES = 4;
/** Retningsforskjell (rad) som regnes som «samme retning» ved sammenslåing og ankre. */
const ANGLE_EPS = 0.003;
const MIN_K = 1e-6;
/** Største antall elementer fra oppdelingen (holder resultatet roligt og beregningen rask). */
const MAX_SEGS = 12;

// ---------------------------------------------------------------- strek

function cleanPoints(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1e-9) continue;
    out.push([p[0], p[1]]);
  }
  return out;
}

function polyLength(pts: readonly Vec2[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  }
  return l;
}

/** `n + 1` punkter med lik avstand langs polylinjen (første og siste punkt beholdes). */
function resample(pts: readonly Vec2[], n: number): Vec2[] {
  const total = polyLength(pts);
  const out: Vec2[] = [pts[0] as Vec2];
  let seg = 1;
  let segStart = 0;
  for (let i = 1; i < n; i++) {
    const target = (total * i) / n;
    for (;;) {
      const a = pts[seg - 1] as Vec2;
      const b = pts[seg] as Vec2;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segStart + l >= target || seg === pts.length - 1) {
        const t = l === 0 ? 0 : Math.min(1, (target - segStart) / l);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        break;
      }
      segStart += l;
      seg++;
    }
  }
  out.push(pts[pts.length - 1] as Vec2);
  return out;
}

/** Binomialfilter [1 2 1]/4, endepunktene holdes fast. */
function smooth(pts: Vec2[], passes: number): Vec2[] {
  let cur = pts;
  for (let k = 0; k < passes; k++) {
    const next: Vec2[] = [cur[0] as Vec2];
    for (let i = 1; i < cur.length - 1; i++) {
      const a = cur[i - 1] as Vec2;
      const b = cur[i] as Vec2;
      const c = cur[i + 1] as Vec2;
      next.push([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4]);
    }
    next.push(cur[cur.length - 1] as Vec2);
    cur = next;
  }
  return cur;
}

/** Retning i hvert punkt, «pakket ut» så den er sammenhengende (ingen hopp på 2π). */
function headings(pts: readonly Vec2[]): number[] {
  const n = pts.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)] as Vec2;
    const b = pts[Math.min(n - 1, i + 1)] as Vec2;
    const raw = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const prev = out[i - 1];
    out.push(prev === undefined ? raw : prev + normalizeAngle(raw - prev));
  }
  return out;
}

// ---------------------------------------------------------------- oppdeling

interface Seg {
  a: number;
  b: number; // eksklusiv
  flat: boolean;
  /** Tilpasset retning i segmentets start og helning (krumning). */
  theta0: number;
  slope: number;
}

/** Tilpasning av θ(s) på [a, b): flat (rettlinje) eller lineær (kurve), med største sideavvik. */
function fitRange(s: readonly number[], th: readonly number[], h: number, a: number, b: number) {
  const m = b - a;
  let S = 0;
  let SS = 0;
  let T = 0;
  let ST = 0;
  for (let i = a; i < b; i++) {
    const si = s[i] as number;
    const ti = th[i] as number;
    S += si;
    SS += si * si;
    T += ti;
    ST += si * ti;
  }
  const meanS = S / m;
  const meanT = T / m;
  const sss = SS - S * meanS;
  const slope = sss > 1e-12 ? (ST - S * meanT) / sss : 0;
  // Sideavvik ≈ integralet av retningsavviket langs biten (små vinkler).
  const bulge = (k: number) => {
    let acc = 0;
    let lo = 0;
    let hi = 0;
    for (let i = a; i < b; i++) {
      acc += ((th[i] as number) - (meanT + k * ((s[i] as number) - meanS))) * h;
      if (acc < lo) lo = acc;
      if (acc > hi) hi = acc;
    }
    return hi - lo;
  };
  return {
    flatBulge: bulge(0),
    linBulge: bulge(slope),
    slope,
    thetaAt: (k: number, si: number) => meanT + k * (si - meanS),
  };
}

/**
 * Nedenfra-og-opp-oppdeling av retningsdiagrammet: start med korte biter og slå sammen nabopar så
 * lenge sideavviket i den sammenslåtte biten holder seg under `tol`. Rettlinje foretrekkes framfor
 * kurve når begge holder.
 */
function segment(
  s: readonly number[],
  th: readonly number[],
  h: number,
  minSamples: number,
  tol: number,
): Seg[] {
  const n = s.length;
  const bounds: number[] = [];
  for (let i = 0; i < n; i += minSamples) bounds.push(i);
  if (n - (bounds[bounds.length - 1] as number) < minSamples && bounds.length > 1) bounds.pop();
  bounds.push(n);

  const score = (a: number, b: number) => {
    const f = fitRange(s, th, h, a, b);
    if (f.flatBulge <= tol) return f.flatBulge * 0.5;
    return f.linBulge;
  };
  // Kostnad for å slå sammen bit i og i+1.
  const merge: number[] = [];
  for (let i = 0; i + 2 < bounds.length; i++)
    merge.push(score(bounds[i] as number, bounds[i + 2] as number));
  for (;;) {
    let best = -1;
    let bestCost = Infinity;
    merge.forEach((c, i) => {
      if (c < bestCost) {
        bestCost = c;
        best = i;
      }
    });
    if (best < 0 || bestCost > tol) break;
    bounds.splice(best + 1, 1);
    merge.splice(best, 1);
    if (best - 1 >= 0)
      merge[best - 1] = score(bounds[best - 1] as number, bounds[best + 1] as number);
    if (best + 2 < bounds.length)
      merge[best] = score(bounds[best] as number, bounds[best + 2] as number);
  }

  const segs: Seg[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i] as number;
    const b = bounds[i + 1] as number;
    const f = fitRange(s, th, h, a, b);
    const flat = f.flatBulge <= tol;
    const k = flat ? 0 : f.slope;
    segs.push({ a, b, flat, slope: k, theta0: f.thetaAt(k, s[a] as number) });
  }
  return segs;
}

// ---------------------------------------------------------------- kjede

/** Bygger geometrien fra startpose og elementer (egen, rask gange langs kjeden). */
function walk(start: Pose, elems: readonly Elem[]): { geoms: TrackGeometry[]; end: Pose } {
  let p: Vec2 = start.point;
  let h = start.headingRad;
  const geoms: TrackGeometry[] = [];
  for (const e of elems) {
    if (e.kind === 'L' || Math.abs(e.k) < 1e-12) {
      geoms.push({ kind: 'line', start: p, headingRad: h, lengthM: e.len });
      p = [p[0] + e.len * Math.cos(h), p[1] + e.len * Math.sin(h)];
    } else {
      const r = 1 / e.k;
      const h2 = h + e.k * e.len;
      geoms.push({
        kind: 'arc',
        start: p,
        headingRad: h,
        signedRadiusM: r,
        sweepRad: Math.abs(e.k) * e.len,
      });
      p = [p[0] + r * (Math.sin(h2) - Math.sin(h)), p[1] - r * (Math.cos(h2) - Math.cos(h))];
      h = h2;
    }
  }
  return { geoms, end: { point: p, headingRad: h } };
}

/** Fortegnet avstand fra punkt til kjeden (positiv = til venstre). Returnerer også |avstand|. */
function signedDistance(geoms: readonly TrackGeometry[], q: Vec2): number {
  let best = Infinity;
  let sign = 1;
  for (const g of geoms) {
    const c = closestPoint(g, q);
    if (c.distanceM < best) {
      best = c.distanceM;
      const h = poseAt(g, c.s).headingRad;
      const cr = Math.cos(h) * (q[1] - c.point[1]) - Math.sin(h) * (q[0] - c.point[0]);
      sign = cr >= 0 ? 1 : -1;
    }
  }
  return best * sign;
}

// ---------------------------------------------------------------- lineær algebra

/** Løser A·x = b (n×n) med Gauss-eliminasjon og delvis pivotering. Null hvis singulær. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i] as number]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    }
    if (Math.abs(M[piv]![c]!) < 1e-300) return null;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let acc = M[r]![n]!;
    for (let k = r + 1; k < n; k++) acc -= M[r]![k]! * x[k]!;
    x[r] = acc / M[r]![r]!;
  }
  return x.every(Number.isFinite) ? x : null;
}

// ---------------------------------------------------------------- hovedfunksjon

export function fitAlignment(input: FitInput): FitResult {
  const rules = input.rules;
  const err = rulesError(rules);
  if (err) return { ok: false, error: err };
  const Rmin = rules.minRadiusM;
  const kMax = 1 / Rmin;
  const minLen = Math.max(rules.minElementLengthM, 1e-3);
  const minRev = Math.max(rules.minReverseStraightM, minLen);

  const raw = cleanPoints(input.points);
  if (raw.length < 2) return { ok: false, error: 'Streken trenger minst to punkter.' };
  const total = polyLength(raw);
  if (total < Math.max(2 * minLen, 0.5)) {
    return { ok: false, error: 'Streken er for kort til å bli spor.' };
  }

  // 1. Rydd og sampl.
  const n = Math.min(MAX_SAMPLES, Math.max(20, Math.ceil(total / 0.05)));
  const h = total / n;
  const rs = resample(raw, n);
  const sm = smooth(rs, SMOOTH_PASSES);
  const th = headings(sm);
  const s = sm.map((_, i) => i * h);

  // 2–3. Retningsdiagram og oppdeling.
  const minSamples = Math.max(4, Math.ceil(Math.min(minLen, total / 3) / h));
  const precision = Math.max(
    0,
    Number.isFinite(input.precisionM) ? (input.precisionM as number) : 0,
  );
  let tol = Math.max(rules.maxDeviationM * 0.5, precision);
  let segs = mergeSegs(segment(s, th, h, minSamples, tol), h);
  while (segs.length > MAX_SEGS) {
    tol *= 1.5;
    segs = mergeSegs(segment(s, th, h, minSamples, tol), h);
  }

  const adjustments: FitNote[] = [];
  const warnings: FitNote[] = [];
  const at = (i: number): Vec2 => rs[Math.min(rs.length - 1, Math.max(0, i))] as Vec2;

  // 4. Elementer og regler.
  const start: Pose = input.start ?? {
    point: rs[0] as Vec2,
    headingRad: (segs[0] as Seg).theta0,
  };
  let elems: Elem[] = [];
  const where: number[] = []; // prøvepunkt for merknader
  segs.forEach((g, idx) => {
    const len = (g.b - g.a) * h;
    if (g.flat) {
      elems.push({ kind: 'L', len, k: 0 });
    } else {
      // Kurve mellom to rettlinjer: krumningen gir nøyaktig retningsendringen mellom dem.
      const prev = segs[idx - 1];
      const next = segs[idx + 1];
      let k = g.slope;
      if (prev?.flat && next?.flat) {
        const d = next.theta0 - prev.theta0;
        if (Math.sign(d) === Math.sign(k) && Math.abs(d) > ANGLE_EPS) k = d / len;
      }
      elems.push({ kind: 'A', len, k });
    }
    where.push(Math.floor((g.a + g.b) / 2));
  });

  // Rettlinje mot rettlinje med ulik retning: sett inn kurve i hjørnet.
  {
    const out: Elem[] = [];
    const w: number[] = [];
    let level = start.headingRad;
    elems.forEach((e, i) => {
      const seg = segs[i] as Seg;
      if (e.kind === 'L') {
        const prev = out[out.length - 1];
        const d = normalizeAngle(seg.theta0 - level);
        if (prev?.kind === 'L' && Math.abs(d) > ANGLE_EPS) {
          const len = Math.max(minLen, Math.abs(d) * Rmin);
          out.push({ kind: 'A', len, k: d / len });
          w.push(seg.a);
          prev.len = Math.max(minLen, prev.len - len / 2);
          e.len = Math.max(minLen, e.len - len / 2);
        }
        level = seg.theta0;
      } else {
        level = seg.theta0 + seg.slope * (seg.b - seg.a) * h;
      }
      out.push(e);
      w.push(where[i] as number);
    });
    elems = out;
    where.splice(0, where.length, ...w);
  }

  // Låst start: sving fra portens retning inn på strekens retning.
  if (input.start) {
    const d = normalizeAngle((segs[0] as Seg).theta0 - input.start.headingRad);
    if (Math.abs(d) > ANGLE_EPS && elems[0]?.kind !== 'A') {
      const len = Math.max(minLen, Math.abs(d) * Rmin);
      elems.unshift({ kind: 'A', len, k: d / len });
      where.unshift(0);
    }
  }

  // Minsteradius.
  elems.forEach((e, i) => {
    if (e.kind !== 'A') return;
    if (Math.abs(e.k) > kMax) {
      const sweep = Math.abs(e.k) * e.len;
      adjustments.push({
        at: at(where[i] as number),
        text: `Kurve gjort slakere: radius ≈ ${fmtM(1 / Math.abs(e.k))} m → minsteradius ${fmtM(Rmin)} m.`,
      });
      e.k = Math.sign(e.k) * kMax;
      e.len = Math.max(minLen, sweep * Rmin);
    }
    if (Math.abs(e.k) < MIN_K) e.k = Math.sign(e.k || 1) * MIN_K;
  });

  // Mellomrett mellom motkurver.
  {
    const out: Elem[] = [];
    const w: number[] = [];
    elems.forEach((e, i) => {
      const prev = out[out.length - 1];
      if (prev?.kind === 'A' && e.kind === 'A' && Math.sign(prev.k) !== Math.sign(e.k)) {
        out.push({ kind: 'L', len: minRev, k: 0 });
        w.push(where[i] as number);
        if (rules.minReverseStraightM > 0) {
          adjustments.push({
            at: at(where[i] as number),
            text: `Satt inn mellomrett på minst ${fmtM(rules.minReverseStraightM)} m mellom motkurver.`,
          });
        }
      }
      out.push(e);
      w.push(where[i] as number);
    });
    elems = out;
    where.splice(0, where.length, ...w);
  }

  // Låst slutt: sørg for at kjeden har frihetsgrader nok (kurve + rettlinje mot porten).
  if (input.end) {
    const plannedEnd = start.headingRad + elems.reduce((a, e) => a + e.k * e.len, 0);
    const d = normalizeAngle(input.end.headingRad - plannedEnd);
    const last = elems[elems.length - 1] as Elem;
    if (Math.abs(d) > ANGLE_EPS || elems.length < 3) {
      const len = Math.max(minLen, Math.abs(d) * Rmin);
      const k = Math.abs(d) > ANGLE_EPS ? d / len : last.kind === 'A' ? -last.k : kMax / 4;
      if (last.kind === 'A' && Math.sign(last.k) !== Math.sign(k)) {
        elems.push({ kind: 'L', len: minRev, k: 0 });
        where.push(rs.length - 1);
      } else if (last.kind === 'A') {
        elems.push({ kind: 'L', len: minLen, k: 0 });
        where.push(rs.length - 1);
      }
      elems.push({ kind: 'A', len, k });
      elems.push({ kind: 'L', len: minLen, k: 0 });
      where.push(rs.length - 1, rs.length - 1);
    }
  }

  // 5–6. Finjuster.
  let model = makeModel(elems, start, !input.start, rules);
  const fitPts = resample(raw, FIT_SAMPLES);
  const strokeStart = raw[0] as Vec2;
  const strokeEnd = raw[raw.length - 1] as Vec2;
  const endW = 5;
  const headScale = Math.max(10, Rmin / 10);
  const residuals = (p: number[]): number[] => {
    const { geoms, end, startPose } = model.build(p);
    const r = fitPts.map((q) => signedDistance(geoms, q));
    if (!input.start) {
      r.push(startPose.point[0] - strokeStart[0], startPose.point[1] - strokeStart[1]);
    }
    if (input.end) {
      r.push(
        endW * (end.point[0] - input.end.point[0]),
        endW * (end.point[1] - input.end.point[1]),
        endW * headScale * normalizeAngle(end.headingRad - input.end.headingRad),
      );
    } else {
      r.push(end.point[0] - strokeEnd[0], end.point[1] - strokeEnd[1]);
    }
    return r;
  };
  let p = levenbergMarquardt(model.p0, residuals, model);
  // Forenkle (nesten rette kurver → rettlinjer, like naboer slås sammen) og finjuster på nytt.
  for (let round = 0; round < 4; round++) {
    const simpler = simplifyElems(model.elems(p), kMax);
    if (!simpler || (input.end && simpler.length < 3)) break;
    const sp = model.build(p).startPose;
    model = makeModel(simpler, input.start ?? sp, !input.start, rules);
    p = levenbergMarquardt(model.p0, residuals, model);
  }

  // Eksakt treff i låst slutt.
  let endReached = true;
  if (input.end) {
    let solved = solveEnd(p, model, input.end);
    // Rydd opp etter innfestingen (nesten rette kurver o.l.) og løs på nytt – behold det som virker.
    for (let round = 0; solved && round < 3; round++) {
      const simpler = simplifyElems(model.elems(solved), kMax);
      if (!simpler || simpler.length < 3) break;
      const m2 = makeModel(
        simpler,
        input.start ?? model.build(solved).startPose,
        !input.start,
        rules,
      );
      const saved = model;
      model = m2;
      const again = solveEnd(levenbergMarquardt(m2.p0, residuals, m2), m2, input.end);
      if (!again) {
        model = saved;
        break;
      }
      solved = again;
    }
    if (solved) p = solved;
    else {
      endReached = false;
      warnings.push({
        at: input.end.point,
        text: 'Fikk ikke sporet til å treffe sluttporten innenfor reglene – sluttenden kobles ikke.',
      });
    }
  }

  // 7. Resultat og kontroll mot reglene.
  const built = model.build(p);
  const finalElems = model.elems(p);
  const elements = built.geoms.filter(
    (g) => (g.kind === 'line' ? g.lengthM : Math.abs(g.signedRadiusM) * g.sweepRad) > 1e-9,
  );
  if (!elements.length) return { ok: false, error: 'Fant ingen gyldig linjeføring for streken.' };

  let maxDev = 0;
  let maxAt: Vec2 = raw[0] as Vec2;
  for (const q of resample(raw, Math.max(FIT_SAMPLES, n))) {
    const d = Math.abs(signedDistance(elements, q));
    if (d > maxDev) {
      maxDev = d;
      maxAt = q;
    }
  }
  if (maxDev > Math.max(rules.maxDeviationM, precision)) {
    warnings.push({
      at: maxAt,
      text: `Sporet avviker opptil ${fmtM(maxDev)} m fra streken (grense ${fmtM(rules.maxDeviationM)} m).`,
    });
  }
  finalElems.forEach((e, i) => {
    const g = built.geoms[i] as TrackGeometry;
    if (e.kind === 'A' && Math.abs(e.k) > kMax * (1 + 1e-9)) {
      warnings.push({
        at: g.start,
        text: `Radius under minsteradius (${fmtM(1 / Math.abs(e.k))} m).`,
      });
    }
    if (e.len < rules.minElementLengthM - 1e-6) {
      warnings.push({
        at: g.start,
        text: `Element kortere enn ${fmtM(rules.minElementLengthM)} m.`,
      });
    }
    const prev = finalElems[i - 1];
    if (
      prev?.kind === 'A' &&
      e.kind === 'A' &&
      Math.sign(prev.k) !== Math.sign(e.k) &&
      rules.minReverseStraightM > 0
    ) {
      warnings.push({ at: g.start, text: 'Motkurver uten mellomrett.' });
    }
  });

  return {
    ok: true,
    elements,
    maxDeviationM: maxDev,
    maxDeviationAt: maxAt,
    adjustments,
    warnings,
    endReached,
  };
}

function rulesError(r: AlignmentRules): string | null {
  const ok = (x: number, lo: number) => Number.isFinite(x) && x >= lo;
  if (!ok(r.minRadiusM, 1e-3) || r.minRadiusM > 1e5)
    return 'Minsteradius mangler eller er ugyldig.';
  if (!ok(r.minReverseStraightM, 0)) return 'Mellomrett er ugyldig.';
  if (!ok(r.minElementLengthM, 0)) return 'Minste elementlengde er ugyldig.';
  if (!ok(r.maxDeviationM, 1e-6)) return 'Største avvik er ugyldig.';
  return null;
}

function fmtM(x: number): string {
  return x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2);
}

/**
 * Forenkler kjeden etter finjustering: kurver som nesten er rette blir rettlinjer, nabo-rettlinjer
 * slås sammen, og nabokurver med samme svingretning og nesten lik radius blir én kurve (samlet
 * retningsendring beholdes). Null hvis ingenting endres.
 */
function simplifyElems(elems: readonly Elem[], kMax: number): Elem[] | null {
  let changed = false;
  const out: Elem[] = [];
  for (const e0 of elems) {
    let e = { ...e0 };
    if (e.kind === 'A' && (Math.abs(e.k) <= 4 * MIN_K || Math.abs(e.k) * e.len < ANGLE_EPS / 3)) {
      e = { kind: 'L', len: e.len, k: 0 };
      changed = true;
    }
    const prev = out[out.length - 1];
    if (prev?.kind === 'L' && e.kind === 'L') {
      prev.len += e.len;
      changed = true;
      continue;
    }
    if (
      prev?.kind === 'A' &&
      e.kind === 'A' &&
      Math.sign(prev.k) === Math.sign(e.k) &&
      Math.abs(prev.k - e.k) <= 0.15 * Math.max(Math.abs(prev.k), Math.abs(e.k))
    ) {
      const len = prev.len + e.len;
      const k = (prev.k * prev.len + e.k * e.len) / len;
      prev.k = Math.sign(k) * Math.min(Math.abs(k), kMax);
      prev.len = len;
      changed = true;
      continue;
    }
    out.push(e);
  }
  return changed ? out : null;
}

/** Slår sammen naboer som i praksis er like (samme retning / samme krumning). */
function mergeSegs(segs: Seg[], h: number): Seg[] {
  // Nesten flate kurver blir rettlinjer.
  const norm = segs.map((g) => {
    const sweep = Math.abs(g.slope) * (g.b - g.a) * h;
    return !g.flat && sweep < ANGLE_EPS ? { ...g, flat: true, slope: 0 } : g;
  });
  const out: Seg[] = [];
  for (const g of norm) {
    const prev = out[out.length - 1];
    if (prev && prev.flat && g.flat && Math.abs(g.theta0 - prev.theta0) < ANGLE_EPS) {
      const la = prev.b - prev.a;
      const lb = g.b - g.a;
      out[out.length - 1] = {
        ...prev,
        b: g.b,
        theta0: (prev.theta0 * la + g.theta0 * lb) / (la + lb),
      };
      continue;
    }
    if (
      prev &&
      !prev.flat &&
      !g.flat &&
      Math.sign(prev.slope) === Math.sign(g.slope) &&
      Math.abs(prev.slope - g.slope) < 0.15 * Math.max(Math.abs(prev.slope), Math.abs(g.slope))
    ) {
      const la = prev.b - prev.a;
      const lb = g.b - g.a;
      out[out.length - 1] = {
        ...prev,
        b: g.b,
        slope: (prev.slope * la + g.slope * lb) / (la + lb),
      };
      continue;
    }
    out.push(g);
  }
  return out;
}

// ---------------------------------------------------------------- parametrisering

interface Model {
  p0: number[];
  lo: number[];
  hi: (p: number[], i: number) => number;
  /** Indekser til parametre som tilhører elementene (ikke startposen). */
  elemParams: number[];
  /** Skala per parameter (for vekting i Newton-løsningen og deriverte). */
  scale: number[];
  build(p: number[]): { geoms: TrackGeometry[]; end: Pose; startPose: Pose };
  elems(p: number[]): Elem[];
  project(p: number[]): number[];
}

function makeModel(elems: Elem[], start: Pose, freeStart: boolean, rules: AlignmentRules): Model {
  const kMax = 1 / rules.minRadiusM;
  const minLen = Math.max(rules.minElementLengthM, 1e-3);
  const minRev = Math.max(rules.minReverseStraightM, minLen);
  const p0: number[] = [];
  const lo: number[] = [];
  const scale: number[] = [];
  const hiFns: Array<(p: number[]) => number> = [];
  const elemParams: number[] = [];
  const signs: number[] = [];
  const isK: boolean[] = [];
  if (freeStart) {
    p0.push(start.point[0], start.point[1], start.headingRad);
    lo.push(-Infinity, -Infinity, -Infinity);
    scale.push(1, 1, 0.01);
    isK.push(false, false, false);
    hiFns.push(
      () => Infinity,
      () => Infinity,
      () => Infinity,
    );
  }
  const lenIdx: number[] = [];
  const kIdx: number[] = [];
  elems.forEach((e, i) => {
    const li = p0.length;
    lenIdx.push(li);
    elemParams.push(li);
    const between =
      e.kind === 'L' &&
      elems[i - 1]?.kind === 'A' &&
      elems[i + 1]?.kind === 'A' &&
      Math.sign(elems[i - 1]!.k) !== Math.sign(elems[i + 1]!.k);
    p0.push(Math.max(e.len, between ? minRev : minLen));
    lo.push(between ? minRev : minLen);
    scale.push(1);
    isK.push(false);
    if (e.kind === 'A') {
      const ki = p0.length;
      kIdx.push(ki);
      elemParams.push(ki);
      const sg = Math.sign(e.k) || 1;
      signs.push(sg);
      // Krumning parametriseres som |k| med fast fortegn.
      p0.push(Math.min(Math.max(Math.abs(e.k), MIN_K), kMax));
      lo.push(MIN_K);
      scale.push(kMax);
      isK.push(true);
      hiFns.push((p) => (TWO_PI - 1e-3) / Math.max(p[ki] as number, MIN_K));
      hiFns.push(() => kMax);
    } else {
      kIdx.push(-1);
      signs.push(0);
      hiFns.push(() => 1e6);
    }
  });
  const elemsOf = (p: number[]): Elem[] =>
    elems.map((_, i) => {
      const ki = kIdx[i] as number;
      return ki < 0
        ? { kind: 'L', len: p[lenIdx[i] as number] as number, k: 0 }
        : {
            kind: 'A',
            len: p[lenIdx[i] as number] as number,
            k: (signs[i] as number) * (p[ki] as number),
          };
    });
  const startOf = (p: number[]): Pose =>
    freeStart ? { point: [p[0] as number, p[1] as number], headingRad: p[2] as number } : start;
  const project = (p: number[]): number[] => {
    const q = [...p];
    // Krumning først (lengdegrensen for kurver avhenger av den).
    for (let i = 0; i < q.length; i++) {
      if (isK[i]) q[i] = Math.min(Math.max(q[i] as number, lo[i] as number), kMax);
    }
    for (let i = 0; i < q.length; i++) {
      if (isK[i]) continue;
      q[i] = Math.min(
        Math.max(q[i] as number, lo[i] as number),
        (hiFns[i] as (p: number[]) => number)(q),
      );
    }
    return q;
  };
  return {
    p0: project(p0),
    lo,
    hi: (p, i) => (hiFns[i] as (p: number[]) => number)(p),
    elemParams,
    scale,
    build(p) {
      const sp = startOf(p);
      const w = walk(sp, elemsOf(p));
      return { ...w, startPose: sp };
    },
    elems: elemsOf,
    project,
  };
}

function levenbergMarquardt(
  p0: number[],
  resid: (p: number[]) => number[],
  model: Model,
): number[] {
  let p = model.project(p0);
  let r = resid(p);
  let cost = r.reduce((a, x) => a + x * x, 0);
  let mu = 1e-3;
  const np = p.length;
  for (let it = 0; it < 60; it++) {
    // Numerisk Jacobi-matrise.
    const J: number[][] = r.map(() => new Array<number>(np).fill(0));
    for (let j = 0; j < np; j++) {
      const step = 1e-6 * Math.max(Math.abs(p[j] as number), model.scale[j] as number);
      const q = [...p];
      q[j] = (q[j] as number) + step;
      const rq = resid(q);
      for (let i = 0; i < r.length; i++) J[i]![j] = ((rq[i] as number) - (r[i] as number)) / step;
    }
    const A: number[][] = Array.from({ length: np }, () => new Array<number>(np).fill(0));
    const g = new Array<number>(np).fill(0);
    for (let i = 0; i < r.length; i++) {
      const row = J[i] as number[];
      for (let a = 0; a < np; a++) {
        const ra = row[a] as number;
        if (ra === 0) continue;
        g[a]! += ra * (r[i] as number);
        for (let b = a; b < np; b++) A[a]![b]! += ra * (row[b] as number);
      }
    }
    for (let a = 0; a < np; a++) for (let b = 0; b < a; b++) A[a]![b] = A[b]![a]!;
    let improved = false;
    while (mu < 1e10) {
      const D = A.map((row, a) => row.map((v, b) => (a === b ? v + mu * (v + 1e-12) : v)));
      const delta = solve(
        D,
        g.map((x) => -x),
      );
      if (!delta) {
        mu *= 4;
        continue;
      }
      const pn = model.project(p.map((x, i) => x + (delta[i] as number)));
      const rn = resid(pn);
      const cn = rn.reduce((a, x) => a + x * x, 0);
      if (cn < cost) {
        const gain = cost - cn;
        p = pn;
        r = rn;
        cost = cn;
        mu = Math.max(mu / 3, 1e-12);
        improved = gain > 1e-12 * Math.max(1, cost);
        break;
      }
      mu *= 4;
    }
    if (!improved) break;
  }
  return p;
}

/** Newton med minste-norm-steg: treff låst slutt eksakt (punkt og retning). */
function solveEnd(p0: number[], model: Model, target: Pose): number[] | null {
  let p = [...p0];
  const err = (q: number[]) => {
    const e = model.build(q).end;
    return [
      e.point[0] - target.point[0],
      e.point[1] - target.point[1],
      normalizeAngle(e.headingRad - target.headingRad),
    ];
  };
  const pinned = new Set<number>();
  for (let it = 0; it < 60; it++) {
    const e = err(p);
    if (Math.hypot(e[0] as number, e[1] as number) < 1e-10 && Math.abs(e[2] as number) < 1e-12) {
      return p;
    }
    const free = model.elemParams.filter((i) => !pinned.has(i));
    if (free.length < 3) return null;
    // Jacobi 3×|free|, kolonner skalert (minste-norm i skalerte parametre).
    const J: number[][] = [[], [], []];
    for (const j of free) {
      const sc = model.scale[j] as number;
      const step = 1e-7 * Math.max(Math.abs(p[j] as number), sc);
      const q = [...p];
      q[j] = (q[j] as number) + step;
      const eq = err(q);
      for (let r = 0; r < 3; r++) J[r]!.push((((eq[r] as number) - (e[r] as number)) / step) * sc);
    }
    const JJt = [0, 1, 2].map((a) =>
      [0, 1, 2].map((b) => J[a]!.reduce((acc, v, k) => acc + v * (J[b]![k] as number), 0)),
    );
    for (let a = 0; a < 3; a++) JJt[a]![a]! += 1e-14;
    const y = solve(
      JJt,
      e.map((x) => -x),
    );
    if (!y) return null;
    let factor = 1;
    // Linjesøk: halver steget til feilen faktisk minker.
    const errNorm = (v: number[]) =>
      Math.hypot(v[0] as number, v[1] as number, (v[2] as number) * 100);
    const e0 = errNorm(e);
    let accepted: number[] | null = null;
    for (let tries = 0; tries < 20; tries++) {
      const q = [...p];
      free.forEach((j, k) => {
        const dj =
          (J[0]![k]! * y[0]! + J[1]![k]! * y[1]! + J[2]![k]! * y[2]!) * (model.scale[j] as number);
        q[j] = (q[j] as number) + factor * dj;
      });
      const qp = model.project(q);
      if (errNorm(err(qp)) < e0) {
        // Parametre som traff en grense låses for resten av løsningen.
        free.forEach((j) => {
          if (qp[j] !== q[j]) pinned.add(j);
        });
        accepted = qp;
        break;
      }
      factor /= 2;
    }
    if (!accepted) return null;
    p = accepted;
  }
  const e = err(p);
  return Math.hypot(e[0] as number, e[1] as number) < 1e-9 && Math.abs(e[2] as number) < 1e-10
    ? p
    : null;
}
