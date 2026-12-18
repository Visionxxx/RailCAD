import type { Vec2 } from '@railcad/domain';
import {
  allWarnings,
  commitPlan,
  planStroke,
  previewGeometry,
  requireRules,
  summarize,
  type MagicPlan,
} from '../magic';
import { Tool } from './tool';
import type { KeyInfo } from './tool';
import type { PointerInfo } from './types';

type Seg = readonly [Vec2, Vec2];

const outline = (pts: readonly Vec2[]): Seg[] =>
  pts.slice(1).map((p, i) => [pts[i] as Vec2, p] as const);

/**
 * Magisk blyant: tegn sporet frihånd. Når du slipper, vises et forslag som følger reglene for
 * linjeføring i prosjektet. Enter bygger sporet, Esc forkaster, en ny strek erstatter forslaget.
 * Starter eller slutter streken ved en ledig port, kobles sporet dit.
 */
export class RailPenTool extends Tool {
  readonly id = 'rail-pen' as const;
  readonly label = 'Magisk blyant';
  override snapEnabled = false;
  private pts: Vec2[] = [];
  private drawing = false;
  private pending: { plan: MagicPlan; stroke: Vec2[] } | null = null;

  hint() {
    if (this.drawing) return 'Tegn sporet. Slipp museknappen for å se forslaget.';
    if (this.pending) {
      return this.pending.plan.build
        ? 'Forslag: Enter bygger sporet, Esc forkaster. Tegn på nytt for å prøve igjen.'
        : 'Fant ikke noe spor. Tegn på nytt, eller Esc for å avbryte.';
    }
    return 'Tegn sporet frihånd. Start eller slutt ved en ledig sporende for å koble til. Reglene settes i Prosjektinnstillinger.';
  }

  activate() {
    requireRules(this.env);
  }

  down(p: PointerInfo) {
    if (p.button !== 0) return;
    if (!requireRules(this.env)) return;
    this.pending = null;
    this.drawing = true;
    this.pts = [p.world];
    this.env.setPreview({ ghosts: [], guides: [] });
  }

  move(p: PointerInfo) {
    if (!this.drawing) {
      if (!this.pending) this.hoverPort(p.world);
      return;
    }
    const last = this.pts[this.pts.length - 1] as Vec2;
    if (
      Math.hypot(p.world[0] - last[0], p.world[1] - last[1]) <
      this.env.view.snapToleranceM * 0.15
    ) {
      return;
    }
    this.pts.push(p.world);
    this.env.setPreview({ ghosts: [], guides: outline(this.pts) });
  }

  up(p: PointerInfo) {
    if (!this.drawing) return;
    this.drawing = false;
    const stroke = [...this.pts, p.world];
    this.pts = [];
    const rules = this.env.project.designParameters.alignmentRules;
    if (!rules) {
      this.env.setPreview(null);
      return;
    }
    // Tegnepresisjon: noen få skjermpiksler ved gjeldende zoom.
    const tol = this.env.view.snapToleranceM;
    const plan = planStroke(stroke, rules, this.env.project, tol, tol * 0.4);
    this.pending = { plan, stroke };
    this.showPending();
  }

  key(k: KeyInfo): boolean {
    if (k.key === 'Enter' && this.pending) {
      this.accept();
      return true;
    }
    return false;
  }

  /** Bygger forslaget (også fra knappen i HUD-en). */
  accept(): boolean {
    const pending = this.pending;
    if (!pending?.plan.build) return false;
    this.pending = null;
    this.env.setPreview(null);
    return commitPlan(this.env, pending.plan).length > 0;
  }

  cancel() {
    if (!this.drawing && !this.pending) return false;
    this.drawing = false;
    this.pts = [];
    this.pending = null;
    this.env.setPreview(null);
    return true;
  }

  private showPending() {
    const pending = this.pending;
    if (!pending) return;
    const plan = pending.plan;
    const valid = !!plan.build && allWarnings(plan).length === 0;
    this.env.setPreview({
      ghosts: plan.build ? previewGeometry(plan).map((geometry) => ({ geometry, valid })) : [],
      guides: outline(pending.stroke),
      hud: [...summarize(plan), plan.build ? 'Enter = bygg spor · Esc = forkast' : ''].filter(
        Boolean,
      ),
      hudValid: valid,
    });
  }

  private hoverPort(world: Vec2) {
    const tol = this.env.view.snapToleranceM;
    const port = this.env.project.freePorts.find(
      (q) => Math.hypot(q.point[0] - world[0], q.point[1] - world[1]) <= tol,
    );
    this.env.setPreview(port ? { ghosts: [], portHover: port.point } : null);
  }
}
