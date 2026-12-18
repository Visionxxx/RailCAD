import { nextId, type Vec2, type Zone } from '@railcad/domain';
import { fmtM } from '../format';
import { Tool } from './tool';
import type { KeyInfo, ToolEnv } from './tool';
import type { PointerInfo } from './types';

type Seg = readonly [Vec2, Vec2];

/** Linjestykker som lukker et polygon (for forhåndsvisning). */
function outline(points: readonly Vec2[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < points.length; i++) out.push([points[i] as Vec2, points[i + 1] as Vec2]);
  if (closed && points.length > 2) out.push([points[points.length - 1] as Vec2, points[0] as Vec2]);
  return out;
}

/** Snapper også til hjørner i eksisterende soner, så nabosoner kan møtes presist. */
function zoneVertexSnap(env: ToolEnv) {
  return (world: Vec2, toleranceM: number): Vec2 | null => {
    let best: Vec2 | null = null;
    let bestD = toleranceM;
    for (const z of env.project.zones) {
      for (const p of z.points) {
        const d = Math.hypot(p[0] - world[0], p[1] - world[1]);
        if (d <= bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    return best;
  };
}

function zoneName(kind: Zone['kind'], zones: readonly Zone[]): string {
  const base = kind === 'keepout' ? 'Sperresone' : 'Tomt';
  const n = zones.filter((z) => z.kind === kind).length + 1;
  return `${base} ${n}`;
}

function makeZone(kind: Zone['kind'], points: Vec2[], zones: readonly Zone[]): Zone {
  return {
    id: nextId(
      'zone',
      zones.map((z) => z.id),
    ),
    kind,
    name: zoneName(kind, zones),
    points,
  };
}

/** Sperret boks (rotert rektangel) i tre klikk: hjørne → hjørne (kantretning) → bredde. */
export class ZoneBoxTool extends Tool {
  readonly id = 'zone-box' as const;
  readonly label = 'Sperret boks';
  private a: Vec2 | null = null;
  private b: Vec2 | null = null;

  constructor(env: ToolEnv) {
    super(env);
    this.extraSnap = zoneVertexSnap(env);
  }

  hint() {
    if (!this.a) return 'Klikk første hjørne av boksen (bygg/område som ikke skal berøres).';
    if (!this.b) return 'Klikk andre hjørne – dette bestemmer boksens retning. Esc avbryter.';
    return 'Klikk for å velge bredde (til hvilken side boksen går). Esc avbryter.';
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    if (!this.a) {
      this.a = p.point;
      return;
    }
    if (!this.b) {
      if (Math.hypot(p.point[0] - this.a[0], p.point[1] - this.a[1]) < 0.05) {
        this.env.ui.notify('Hjørnene ligger for tett – klikk et punkt lenger unna.', 'error');
        return;
      }
      this.b = p.point;
      return;
    }
    const corners = this.corners(p.point);
    if (!corners) {
      this.env.ui.notify('Boksen har ingen bredde – klikk til siden av kanten.', 'error');
      return;
    }
    this.env.project.addZone(makeZone('keepout', corners, this.env.project.zones));
    this.reset();
  }

  move(p: PointerInfo) {
    if (!this.a) return;
    if (!this.b) {
      this.env.setPreview({
        ghosts: [],
        guides: [[this.a, p.point]],
        hud: [`L = ${fmtM(Math.hypot(p.point[0] - this.a[0], p.point[1] - this.a[1]))}`],
        hudValid: true,
      });
      return;
    }
    const c = this.corners(p.point);
    const w = this.width(p.point);
    this.env.setPreview({
      ghosts: [],
      guides: c ? outline(c, true) : [[this.a, this.b]],
      hud: c
        ? [
            `${fmtM(Math.hypot(this.b[0] - this.a[0], this.b[1] - this.a[1]))} × ${fmtM(Math.abs(w))}`,
          ]
        : [],
      hudValid: !!c,
    });
  }

  cancel() {
    if (!this.a) return false;
    this.reset();
    return true;
  }

  /** Fortegnet vinkelrett avstand fra kanten AB til punktet. */
  private width(q: Vec2): number {
    if (!this.a || !this.b) return 0;
    const dx = this.b[0] - this.a[0];
    const dy = this.b[1] - this.a[1];
    const len = Math.hypot(dx, dy);
    return ((q[0] - this.a[0]) * -dy + (q[1] - this.a[1]) * dx) / len;
  }

  private corners(q: Vec2): Vec2[] | null {
    if (!this.a || !this.b) return null;
    const w = this.width(q);
    if (Math.abs(w) < 0.05) return null;
    const dx = this.b[0] - this.a[0];
    const dy = this.b[1] - this.a[1];
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * w;
    const ny = (dx / len) * w;
    return [this.a, this.b, [this.b[0] + nx, this.b[1] + ny], [this.a[0] + nx, this.a[1] + ny]];
  }

  private reset() {
    this.a = null;
    this.b = null;
    this.env.setPreview(null);
  }
}

/**
 * Polygon (sperresone eller tomt): klikk hjørner; lukk med Enter eller ved å klikke på første
 * hjørne. Tilbake-tasten fjerner siste hjørne.
 */
abstract class ZonePolygonTool extends Tool {
  protected abstract readonly kind: Zone['kind'];
  private pts: Vec2[] = [];

  constructor(env: ToolEnv) {
    super(env);
    this.extraSnap = zoneVertexSnap(env);
  }

  hint() {
    if (!this.pts.length)
      return this.kind === 'keepout'
        ? 'Klikk hjørnene i en sperret sone (område som ikke skal berøres).'
        : 'Klikk hjørnene i tomten/området vi kan bruke.';
    return `${this.pts.length} hjørner. Klikk neste, eller Enter / klikk første hjørne for å lukke. Tilbake fjerner siste, Esc avbryter.`;
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    const first = this.pts[0];
    if (first && this.pts.length >= 3) {
      const tol = this.env.view.snapToleranceM * 1.5;
      if (Math.hypot(p.point[0] - first[0], p.point[1] - first[1]) <= tol) {
        this.finish();
        return;
      }
    }
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(p.point[0] - last[0], p.point[1] - last[1]) < 0.05) return;
    this.pts = [...this.pts, p.point];
    this.preview(p.point);
  }

  move(p: PointerInfo) {
    if (this.pts.length) this.preview(p.point);
  }

  key(k: KeyInfo): boolean {
    if (k.key === 'Enter' && this.pts.length) {
      this.finish();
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
    this.reset();
    return true;
  }

  private preview(cursor: Vec2) {
    this.env.setPreview({
      ghosts: [],
      guides: outline([...this.pts, cursor], this.pts.length >= 2),
      hud: [`${this.pts.length} hjørner`],
      hudValid: true,
    });
  }

  private finish() {
    if (this.pts.length < 3) {
      this.env.ui.notify('En sone trenger minst 3 hjørner.', 'error');
      return;
    }
    this.env.project.addZone(makeZone(this.kind, this.pts, this.env.project.zones));
    this.reset();
  }

  private reset() {
    this.pts = [];
    this.env.setPreview(null);
  }
}

export class ZoneKeepoutTool extends ZonePolygonTool {
  readonly id = 'zone-keepout' as const;
  readonly label = 'Sperret sone (polygon)';
  protected readonly kind = 'keepout' as const;
}

export class ZoneAllowedTool extends ZonePolygonTool {
  readonly id = 'zone-allowed' as const;
  readonly label = 'Tomt (område vi kan bruke)';
  protected readonly kind = 'allowed' as const;
}
