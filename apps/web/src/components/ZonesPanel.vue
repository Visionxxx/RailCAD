<script setup lang="ts">
import { computed } from 'vue';
import type { Zone } from '@railcad/domain';
import { fmt } from '../format';
import { useProjectStore } from '../stores/project';
import { useViewStore } from '../stores/view';
import { useTools } from '../tools/controller';

const project = useProjectStore();
const view = useViewStore();
const ctrl = useTools();

/** Areal (m²) med skolissformelen. */
function area(z: Zone): number {
  let a = 0;
  for (let i = 0; i < z.points.length; i++) {
    const p = z.points[i] as [number, number];
    const q = z.points[(i + 1) % z.points.length] as [number, number];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

const keepouts = computed(() => project.zones.filter((z) => z.kind === 'keepout'));
const allowed = computed(() => project.zones.filter((z) => z.kind === 'allowed'));

function rename(z: Zone, e: Event) {
  const name = (e.target as HTMLInputElement).value.trim().slice(0, 80);
  if (name && name !== z.name)
    project.updateZone(z.id, (x) => ({ ...x, name }), 'Gi sone nytt navn');
}
function setKind(z: Zone, e: Event) {
  const kind = (e.target as HTMLSelectElement).value as Zone['kind'];
  if (kind !== z.kind) project.updateZone(z.id, (x) => ({ ...x, kind }), 'Endre sonetype');
}
function show(z: Zone) {
  const xs = z.points.map((p) => p[0]);
  const ys = z.points.map((p) => p[1]);
  view.fitToBounds({
    minX: Math.min(...xs) - 5,
    maxX: Math.max(...xs) + 5,
    minY: Math.min(...ys) - 5,
    maxY: Math.max(...ys) + 5,
  });
}
</script>

<template>
  <section class="backgrounds" aria-labelledby="zones-h" data-testid="zones">
    <h2 id="zones-h">Soner ({{ project.zones.length }})</h2>

    <div class="row-actions">
      <button class="btn small" data-testid="zone-tool-box" @click="ctrl.setTool('zone-box')">
        Sperret boks (B)
      </button>
      <button
        class="btn secondary small"
        data-testid="zone-tool-keepout"
        @click="ctrl.setTool('zone-keepout')"
      >
        Sperret polygon (O)
      </button>
      <button
        class="btn secondary small"
        data-testid="zone-tool-allowed"
        @click="ctrl.setTool('zone-allowed')"
      >
        Tegn tomt (Z)
      </button>
    </div>

    <p v-if="!project.zones.length" class="muted">
      Ingen soner. Tegn <strong>tomten</strong> (området vi kan bruke) og
      <strong>sperrede soner</strong> (det som ikke skal berøres, f.eks. bygg). Sonene lagres i
      prosjektfilen og kan leses av analyseverktøy.
    </p>

    <template
      v-for="group in [
        { t: 'Sperrede soner', l: keepouts },
        { t: 'Tomt', l: allowed },
      ]"
      :key="group.t"
    >
      <h3 v-if="group.l.length" class="muted" style="font-size: 12px; margin: 10px 0 4px">
        {{ group.t }}
      </h3>
      <div v-for="z in group.l" :key="z.id" class="bg-row" :data-testid="`zone-row-${z.id}`">
        <input
          class="who"
          :value="z.name"
          :aria-label="`Navn på ${z.name}`"
          @change="rename(z, $event)"
        />
        <select :value="z.kind" :aria-label="`Type for ${z.name}`" @change="setKind(z, $event)">
          <option value="keepout">Sperret</option>
          <option value="allowed">Tomt</option>
        </select>
        <span class="badge">{{ fmt(area(z), 0) }} m²</span>
        <button class="btn secondary small" @click="show(z)">Vis</button>
        <button
          class="btn secondary small"
          :data-testid="`zone-remove-${z.id}`"
          @click="project.removeZone(z.id)"
        >
          Fjern
        </button>
      </div>
    </template>

    <p class="muted" style="font-size: 11px">
      Soner er referanse og påvirker ingen kontroller i RailCAD. For å justere en sone: fjern den og
      tegn den på nytt (Angre/Gjør om fungerer). Enter lukker en polygon, Tilbake fjerner siste
      hjørne.
    </p>
  </section>
</template>
