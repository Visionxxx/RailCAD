import { nextId, type Sketch, type Vec2 } from '@railcad/domain';
import { Tool } from './tool';
import type { KeyInfo, ToolEnv } from './tool';
import type { PointerInfo } from './types';

type Seg = readonly [Vec2, Vec2];

function outline(points: readonly Vec2[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < points.length; i++) out.push([points[i] as Vec2, points[i + 1] as Vec2]);
  if (closed && points.length > 2) out.push([points[points.length - 1] as Vec2, points[0] as Vec2]);
  return out;
}

/** Douglas–Peucker: fjerner punkter som ligger nærmere enn `tol` fra linjen mellom nabopunktene. */
export function simplify(points: readonly Vec2[], tol: number): Vec2[] {
  if (points.length < 3) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    const pa = points[a] as Vec2;
    const pb = points[b] as Vec2;
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const len = Math.hypot(dx, dy);
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = points[i] as Vec2;
      const d =
        len === 0
          ? Math.hypot(p[0] - pa[0], p[1] - pa[1])
          : Math.abs((p[0] - pa[0]) * dy - (p[1] - pa[1]) * dx) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Bygger en skisse med pennens gjeldende innstillinger (farge, tykkelse, fyll). */
function makeSketch(env: ToolEnv, points: Vec2[], closed: boolean): Sketch {
  const ui = env.ui;
  return {
    id: nextId(
      'skisse',
      env.project.sketches.map((k) => k.id),
    ),
    kind: 'path',
    points,
    ...(closed ? { closed: true } : {}),
    color: ui.sketchColor,
    width: ui.sketchWidth,
    ...(closed && ui.sketchFill ? { fill: ui.sketchFill } : {}),
  };
}

/** Frihånd: hold museknappen nede og tegn. Linjen forenkles når du slipper. */
export class SketchPenTool extends Tool {
  readonly id = 'sk-pen' as const;
  readonly label = 'Frihånd';
  override snapEnabled = false;
  private pts: Vec2[] = [];
  private drawing = false;

  hint() {
    return 'Hold museknappen nede og tegn fritt. Farge og tykkelse velges i fanen Skisse.';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    this.drawing = true;
    this.pts = [p.world];
  }

  move(p: PointerInfo) {
    if (!this.drawing) return;
    const last = this.pts[this.pts.length - 1] as Vec2;
    if (
      Math.hypot(p.world[0] - last[0], p.world[1] - last[1]) <
      this.env.view.snapToleranceM * 0.25
    )
      return;
    this.pts.push(p.world);
    this.env.setPreview({ ghosts: [], guides: outline(this.pts, false) });
  }

  up(p: PointerInfo) {
    if (!this.drawing) return;
    this.drawing = false;
    const raw = [...this.pts, p.world];
    this.pts = [];
    this.env.setPreview(null);
    const pts = simplify(raw, this.env.view.snapToleranceM * 0.12);
    if (pts.length < 2) return;
    this.env.project.addSketch(makeSketch(this.env, pts, false));
  }

  cancel() {
    if (!this.drawing) return false;
    this.drawing = false;
    this.pts = [];
    this.env.setPreview(null);
    return true;
  }
}

/** Skisselinje/polygon: klikk punkter. Enter avslutter, klikk første punkt lukker formen. */
export class SketchLineTool extends Tool {
  readonly id = 'sk-line' as const;
  readonly label = 'Skisselinje / polygon';
  private pts: Vec2[] = [];

  hint() {
    return this.pts.length
      ? `${this.pts.length} punkter. Klikk neste, Enter avslutter linjen, klikk første punkt lukker formen. Tilbake fjerner siste, Esc avbryter.`
      : 'Klikk punktene i en linje eller form. Enter avslutter, klikk første punkt lukker.';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    const first = this.pts[0];
    if (first && this.pts.length >= 3) {
      const tol = this.env.view.snapToleranceM * 1.5;
      if (Math.hypot(p.point[0] - first[0], p.point[1] - first[1]) <= tol) {
        this.finish(true);
        return;
      }
    }
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(p.point[0] - last[0], p.point[1] - last[1]) < 0.02) return;
    this.pts = [...this.pts, p.point];
    this.preview(p.point);
  }

  move(p: PointerInfo) {
    if (this.pts.length) this.preview(p.point);
  }

  key(k: KeyInfo): boolean {
    if (k.key === 'Enter' && this.pts.length) {
      this.finish(false);
      return true;
    }
    if (k.key === 'Backspace' && this.pts.length) {
      this.pts = this.pts.slice(0, -1);
      if (this.pts.length) this.preview(this.pts[this.pts.length - 1] as Vec2);
      else this.env.setPreview(null);
      return true;
    }
    return false;
  }

  cancel() {
    if (!this.pts.length) return false;
    this.pts = [];
    this.env.setPreview(null);
    return true;
  }

  private preview(cursor: Vec2) {
    this.env.setPreview({ ghosts: [], guides: outline([...this.pts, cursor], false) });
  }

  private finish(closed: boolean) {
    if (this.pts.length < 2) {
      this.env.ui.notify('En linje trenger minst 2 punkter.', 'error');
      return;
    }
    this.env.project.addSketch(makeSketch(this.env, this.pts, closed));
    this.pts = [];
    this.env.setPreview(null);
  }
}

/** Rektangel: to motstående hjørner. */
export class SketchRectTool extends Tool {
  readonly id = 'sk-rect' as const;
  readonly label = 'Rektangel';
  private a: Vec2 | null = null;

  hint() {
    return this.a ? 'Klikk motstående hjørne. Esc avbryter.' : 'Klikk første hjørne i rektangelet.';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    if (!this.a) {
      this.a = p.point;
      return;
    }
    const pts = this.corners(p.point);
    if (!pts) {
      this.env.ui.notify('Rektangelet har ingen størrelse.', 'error');
      return;
    }
    this.env.project.addSketch(makeSketch(this.env, pts, true));
    this.a = null;
    this.env.setPreview(null);
  }

  move(p: PointerInfo) {
    if (!this.a) return;
    const pts = this.corners(p.point);
    this.env.setPreview({ ghosts: [], guides: pts ? outline(pts, true) : [] });
  }

  cancel() {
    if (!this.a) return false;
    this.a = null;
    this.env.setPreview(null);
    return true;
  }

  private corners(q: Vec2): Vec2[] | null {
    const a = this.a;
    if (!a || (Math.abs(q[0] - a[0]) < 0.02 && Math.abs(q[1] - a[1]) < 0.02)) return null;
    return [a, [q[0], a[1]], q, [a[0], q[1]]];
  }
}

/** Sirkel: senter og et punkt på omkretsen. */
export class SketchCircleTool extends Tool {
  readonly id = 'sk-circle' as const;
  readonly label = 'Sirkel';
  private c: Vec2 | null = null;

  hint() {
    return this.c ? 'Klikk et punkt på omkretsen. Esc avbryter.' : 'Klikk sirkelens sentrum.';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    if (!this.c) {
      this.c = p.point;
      return;
    }
    const pts = this.ring(p.point);
    if (!pts) {
      this.env.ui.notify('Sirkelen har ingen radius.', 'error');
      return;
    }
    this.env.project.addSketch(makeSketch(this.env, pts, true));
    this.c = null;
    this.env.setPreview(null);
  }

  move(p: PointerInfo) {
    if (!this.c) return;
    const pts = this.ring(p.point);
    this.env.setPreview({ ghosts: [], guides: pts ? outline(pts, true) : [] });
  }

  cancel() {
    if (!this.c) return false;
    this.c = null;
    this.env.setPreview(null);
    return true;
  }

  private ring(q: Vec2): Vec2[] | null {
    const c = this.c;
    if (!c) return null;
    const r = Math.hypot(q[0] - c[0], q[1] - c[1]);
    if (r < 0.02) return null;
    return Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as Vec2;
    });
  }
}

/** Tekst: klikk der teksten skal stå. Teksten og størrelsen velges i fanen Skisse. */
export class SketchTextTool extends Tool {
  readonly id = 'sk-text' as const;
  readonly label = 'Tekst';

  hint() {
    return 'Klikk der teksten skal stå (tekst og størrelse velges i fanen Skisse).';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    const text = this.env.ui.sketchText.trim();
    if (!text) {
      this.env.ui.notify('Skriv teksten i fanen Skisse først.', 'error');
      return;
    }
    this.env.project.addSketch({
      id: nextId(
        'skisse',
        this.env.project.sketches.map((k) => k.id),
      ),
      kind: 'text',
      points: [p.point],
      color: this.env.ui.sketchColor,
      width: 1,
      text: text.slice(0, 300),
      sizeM: this.env.ui.sketchSizeM,
    });
  }
}
