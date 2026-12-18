<script setup lang="ts">
import type { Sketch } from '@railcad/domain';
import { useProjectStore } from '../stores/project';
import { useUiStore } from '../stores/ui';
import { useViewStore } from '../stores/view';
import { useTools } from '../tools/controller';
import { commitPlan, planStroke, requireRules } from '../magic';

const project = useProjectStore();
const ui = useUiStore();
const view = useViewStore();
const ctrl = useTools();

const tools = [
  { id: 'sk-pen', label: 'Frihånd (W)' },
  { id: 'sk-line', label: 'Linje / polygon (U)' },
  { id: 'sk-rect', label: 'Rektangel (Q)' },
  { id: 'sk-circle', label: 'Sirkel (I)' },
  { id: 'sk-text', label: 'Tekst (A)' },
] as const;

const title = (k: Sketch) =>
  k.kind === 'text'
    ? `Tekst: ${k.text ?? ''}`
    : `${k.closed ? 'Form' : 'Linje'} (${k.points.length} pkt)`;

function setText(k: Sketch, e: Event) {
  const el = e.target as HTMLInputElement;
  const text = el.value.trim().slice(0, 300);
  if (!text) {
    el.value = k.text ?? '';
    return;
  }
  if (text !== k.text) project.updateSketch(k.id, (x) => ({ ...x, text }), 'Rediger tekst');
}
function setSize(k: Sketch, e: Event) {
  const n = Number((e.target as HTMLInputElement).value);
  if (Number.isFinite(n))
    project.updateSketch(
      k.id,
      (x) => ({ ...x, sizeM: Math.min(200, Math.max(0.5, n)) }),
      'Endre tekststørrelse',
    );
}
function setColor(k: Sketch, e: Event) {
  const color = (e.target as HTMLInputElement).value;
  project.updateSketch(k.id, (x) => ({ ...x, color }), 'Endre skissefarge');
}
function setWidth(k: Sketch, e: Event) {
  const n = Number((e.target as HTMLInputElement).value);
  if (Number.isFinite(n))
    project.updateSketch(
      k.id,
      (x) => ({ ...x, width: Math.min(30, Math.max(0.5, n)) }),
      'Endre skissetykkelse',
    );
}
function setFill(k: Sketch, e: Event) {
  const fill = (e.target as HTMLInputElement).value;
  project.updateSketch(k.id, (x) => ({ ...x, fill }), 'Endre fyll');
}
/** Magisk blyant: gjør frihåndsskissen om til spor etter prosjektets regler. Skissen beholdes. */
function toTrack(k: Sketch) {
  const env = { project, ui };
  const rules = requireRules(env);
  if (!rules) return;
  const tol = view.snapToleranceM;
  commitPlan(env, planStroke(k.points, rules, project, tol, tol * 0.4));
}
function clearFill(k: Sketch) {
  project.updateSketch(
    k.id,
    (x) => {
      const next = { ...x };
      delete next.fill;
      return next;
    },
    'Fjern fyll',
  );
}
</script>

<template>
  <section class="backgrounds" aria-labelledby="sketch-h" data-testid="sketch-panel">
    <h2 id="sketch-h">Skisse ({{ project.sketches.length }})</h2>

    <div class="row-actions" style="flex-wrap: wrap">
      <button
        v-for="t in tools"
        :key="t.id"
        :class="['btn', 'small', { secondary: ctrl.activeId.value !== t.id }]"
        :data-testid="`sketch-tool-${t.id}`"
        @click="ctrl.setTool(t.id)"
      >
        {{ t.label }}
      </button>
    </div>

    <h3 class="muted" style="font-size: 12px; margin: 10px 0 4px">Penn (nye skisser)</h3>
    <div class="field">
      <label for="sk-color">Farge</label>
      <input id="sk-color" v-model="ui.sketchColor" type="color" data-testid="sketch-color" />
    </div>
    <div class="field">
      <label for="sk-width">Tykkelse</label>
      <input
        id="sk-width"
        v-model.number="ui.sketchWidth"
        type="number"
        min="0.5"
        max="30"
        step="0.5"
        data-testid="sketch-width"
      />
    </div>
    <div class="field">
      <label for="sk-fill-on">Fyll lukkede former</label>
      <input
        id="sk-fill-on"
        type="checkbox"
        :checked="ui.sketchFill !== null"
        data-testid="sketch-fill-on"
        @change="ui.sketchFill = ($event.target as HTMLInputElement).checked ? '#ffd43b' : null"
      />
      <input
        v-if="ui.sketchFill !== null"
        v-model="ui.sketchFill"
        type="color"
        aria-label="Fyllfarge"
        data-testid="sketch-fill-color"
      />
    </div>
    <div class="field">
      <label for="sk-text">Tekst</label>
      <input
        id="sk-text"
        v-model="ui.sketchText"
        type="text"
        maxlength="300"
        data-testid="sketch-text"
      />
    </div>
    <div class="field">
      <label for="sk-size">Tekststørrelse (m)</label>
      <input
        id="sk-size"
        v-model.number="ui.sketchSizeM"
        type="number"
        min="0.5"
        max="200"
        step="0.5"
        data-testid="sketch-size"
      />
    </div>

    <p v-if="!project.sketches.length" class="muted">
      Ingen skisser ennå. Velg et verktøy over og tegn på tegneflaten.
    </p>
    <div
      v-for="k in project.sketches"
      :key="k.id"
      :class="['bg-row', { active: view.selectedSketchId === k.id }]"
      :data-testid="`sketch-row-${k.id}`"
    >
      <input
        type="color"
        :value="k.color"
        :aria-label="`Farge for ${title(k)}`"
        @change="setColor(k, $event)"
      />
      <input
        v-if="k.kind === 'text'"
        class="who"
        :value="k.text"
        maxlength="300"
        :aria-label="`Tekst for ${k.id}`"
        :data-testid="`sketch-edit-text-${k.id}`"
        @focus="view.selectedSketchId = k.id"
        @change="setText(k, $event)"
      />
      <button v-else class="who" @click="view.selectedSketchId = k.id">{{ title(k) }}</button>
      <input
        v-if="k.kind === 'text'"
        type="number"
        min="0.5"
        max="200"
        step="0.5"
        :value="k.sizeM ?? 3"
        style="width: 54px"
        title="Tekststørrelse (m)"
        :aria-label="`Tekststørrelse for ${k.id}`"
        :data-testid="`sketch-edit-size-${k.id}`"
        @change="setSize(k, $event)"
      />
      <input
        type="number"
        min="0.5"
        max="30"
        step="0.5"
        :value="k.width"
        style="width: 54px"
        :aria-label="`Tykkelse for ${title(k)}`"
        @change="setWidth(k, $event)"
      />
      <template v-if="k.kind === 'path' && k.closed">
        <input
          type="color"
          :value="k.fill ?? '#ffffff'"
          :aria-label="`Fyll for ${title(k)}`"
          @change="setFill(k, $event)"
        />
        <button v-if="k.fill" class="btn secondary small" @click="clearFill(k)">Uten fyll</button>
      </template>
      <button
        v-if="k.kind === 'path' && !k.closed"
        class="btn small"
        title="Magisk blyant: gjør streken om til spor etter reglene i Prosjektinnstillinger"
        :data-testid="`sketch-to-track-${k.id}`"
        @click="toTrack(k)"
      >
        ✨ Til spor
      </button>
      <button
        class="btn secondary small"
        :data-testid="`sketch-remove-${k.id}`"
        @click="project.removeSketch(k.id)"
      >
        Fjern
      </button>
    </div>
    <div v-if="project.sketches.length" class="row-actions">
      <button
        class="btn secondary small"
        data-testid="sketch-clear"
        @click="project.clearSketches()"
      >
        Fjern alle skisser
      </button>
    </div>

    <p class="muted" style="font-size: 11px">
      Skisser er fri tegning over planen: de påvirker ingen kontroller og tas ikke med i
      DXF-eksporten. Angre/Gjør om fungerer.
    </p>
  </section>
</template>
