import {
  type Sketch,
  isCrossing,
  isDimension,
  isTrack,
  isTurnout,
  type RailObject,
  type Vec2,
} from '@railcad/domain';
import { geometryEngine as engine } from '../engine';
import { cachedBounds } from '../rendering/paths';
import { cachedCrossingLayout, crossingBounds } from '../rendering/crossings';
import { cachedTurnoutLayout, turnoutBounds } from '../rendering/turnouts';

export interface Pick {
  id: string;
  distanceM: number;
  /** Nærmeste punkt på objektet. */
  point: Vec2;
}

/** Finner objektet nærmest `world` innenfor `tolM`. Avgrensningsbokser sorterer bort de fleste spor først. */
export function pickObject(
  objects: readonly RailObject[],
  byId: ReadonlyMap<string, RailObject>,
  world: Vec2,
  tolM: number,
  filter?: (o: RailObject) => boolean,
): Pick | null {
  let best: Pick | null = null;
  const take = (id: string, point: Vec2, distanceM: number) => {
    if (distanceM <= tolM && (!best || distanceM < best.distanceM)) best = { id, point, distanceM };
  };
  for (const o of objects) {
    if (filter && !filter(o)) continue;
    if (isTrack(o)) {
      const b = cachedBounds(o.geometry);
      if (
        world[0] < b.minX - tolM ||
        world[0] > b.maxX + tolM ||
        world[1] < b.minY - tolM ||
        world[1] > b.maxY + tolM
      ) {
        continue;
      }
      const c = engine.closestPoint(o.geometry, world);
      take(o.id, c.point, c.distanceM);
    } else if (isCrossing(o)) {
      const b = crossingBounds(o);
      if (
        world[0] < b.minX - tolM ||
        world[0] > b.maxX + tolM ||
        world[1] < b.minY - tolM ||
        world[1] > b.maxY + tolM
      ) {
        continue;
      }
      for (const seg of cachedCrossingLayout(o).segments) {
        const c = engine.closestPoint(seg, world);
        take(o.id, c.point, c.distanceM);
      }
    } else if (isTurnout(o)) {
      const b = turnoutBounds(o);
      if (
        !b ||
        world[0] < b.minX - tolM ||
        world[0] > b.maxX + tolM ||
        world[1] < b.minY - tolM ||
        world[1] > b.maxY + tolM
      ) {
        continue;
      }
      for (const seg of cachedTurnoutLayout(o)?.segments ?? []) {
        const c = engine.closestPoint(seg, world);
        take(o.id, c.point, c.distanceM);
      }
    } else if (isDimension(o)) {
      const layout = engine.dimensionLayout(o.dimension, (id) => {
        const t = byId.get(id);
        return t && isTrack(t) ? t.geometry : undefined;
      });
      if (!layout) continue;
      const c = engine.closestPoint(layout.line, world);
      take(o.id, c.point, c.distanceM);
      const l = layout.labelPoint;
      take(o.id, l, Math.hypot(l[0] - world[0], l[1] - world[1]) - tolM * 2);
    }
  }
  return best;
}

/** Omtrentlig tekstboks (venstre, nederst, høyre, øverst) i meter. */
export function sketchTextBox(k: Sketch): [number, number, number, number] {
  const p = k.points[0] as Vec2;
  const size = k.sizeM ?? 3;
  const width = Math.max(1, (k.text ?? '').length) * size * 0.55;
  return [p[0], p[1] - size * 0.25, p[0] + width, p[1] + size * 1.05];
}

function segDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function insidePolygon(p: Vec2, pts: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as Vec2;
    const b = pts[j] as Vec2;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}

/** Finner øverste skisse (sist tegnet) under `world`: nær linjen, inni en fylt form, eller i tekstboksen. */
export function pickSketch(sketches: readonly Sketch[], world: Vec2, tolM: number): string | null {
  for (let i = sketches.length - 1; i >= 0; i--) {
    const k = sketches[i] as Sketch;
    if (k.kind === 'text') {
      const [x0, y0, x1, y1] = sketchTextBox(k);
      if (
        world[0] >= x0 - tolM &&
        world[0] <= x1 + tolM &&
        world[1] >= y0 - tolM &&
        world[1] <= y1 + tolM
      )
        return k.id;
      continue;
    }
    const pts = k.points;
    const n = k.closed ? pts.length : pts.length - 1;
    for (let j = 0; j < n; j++) {
      if (segDistance(world, pts[j] as Vec2, pts[(j + 1) % pts.length] as Vec2) <= tolM)
        return k.id;
    }
    if (k.closed && k.fill && insidePolygon(world, pts)) return k.id;
  }
  return null;
}
