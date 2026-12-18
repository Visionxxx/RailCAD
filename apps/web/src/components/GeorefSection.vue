<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  CRS_IDS,
  CRS_LIST,
  DEFAULT_CRS,
  georefFromLonLat,
  gridToLonLat,
  lonLatToGrid,
  trueNorthToGridRotation,
  type CrsId,
  type Georef,
} from '@railcad/domain';
import { fmt, radToDeg, degToRad } from '../format';
import { useProjectStore } from '../stores/project';
import NumberField from './NumberField.vue';

const project = useProjectStore();
const g = computed(() => project.georef);

// Skjema for å sette kartreferanse fra lengde/bredde (f.eks. fra et punkt i kartet)
const crs = ref<CrsId>(DEFAULT_CRS);
const lat = ref('59.9435');
const lon = ref('10.8728');
const trueNorth = ref(false);
const formError = ref('');

const originLonLat = computed(() =>
  g.value ? gridToLonLat(g.value.crs, ...g.value.origin) : null,
);

function setFromLonLat() {
  const la = Number(lat.value.replace(',', '.'));
  const lo = Number(lon.value.replace(',', '.'));
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 85 || Math.abs(lo) > 180) {
    formError.value = 'Skriv bredde og lengde i grader (f.eks. 59,9435 og 10,8728).';
    return;
  }
  formError.value = '';
  project.setGeoref(georefFromLonLat(crs.value, lo, la, trueNorth.value));
}

function edit(change: (x: Georef) => Georef) {
  if (g.value) project.setGeoref(change(g.value));
}
function setCrs(e: Event) {
  const next = (e.target as HTMLSelectElement).value as CrsId;
  const cur = g.value;
  if (!cur || next === cur.crs) return;
  // Samme fysiske sted i det nye systemet; er aksene sann nord, regnes rotasjonen på nytt.
  const [lo, la] = gridToLonLat(cur.crs, cur.origin[0], cur.origin[1]);
  const [e2, n2] = lonLatToGrid(next, lo, la);
  const rot = cur.rotationRad === 0 ? 0 : trueNorthToGridRotation(next, lo, la);
  project.setGeoref({ crs: next, origin: [Math.round(e2), Math.round(n2)], rotationRad: rot });
}
</script>

<template>
  <section class="georef" aria-labelledby="georef-h" data-testid="georef-section">
    <h3 id="georef-h" class="muted" style="font-size: 12px; margin: 0 0 6px">
      Kartreferanse (georeferering)
    </h3>

    <template v-if="g">
      <div class="field">
        <label for="geo-crs">Koordinatsystem</label>
        <select id="geo-crs" :value="g.crs" data-testid="geo-crs" @change="setCrs">
          <option v-for="id in CRS_IDS" :key="id" :value="id">
            {{ id }} – {{ CRS_LIST[id].name }}
          </option>
        </select>
      </div>
      <NumberField
        id="geo-e"
        label="Origo Ø (m)"
        :decimals="2"
        :model-value="g.origin[0]"
        @commit="(n) => edit((x) => ({ ...x, origin: [n, x.origin[1]] }))"
      />
      <NumberField
        id="geo-n"
        label="Origo N (m)"
        :decimals="2"
        :model-value="g.origin[1]"
        @commit="(n) => edit((x) => ({ ...x, origin: [x.origin[0], n] }))"
      />
      <NumberField
        id="geo-rot"
        label="Rotasjon"
        unit="°"
        :decimals="4"
        :model-value="radToDeg(g.rotationRad)"
        @commit="(n) => edit((x) => ({ ...x, rotationRad: degToRad(n) }))"
      />
      <p v-if="originLonLat" class="muted" style="font-size: 11px" data-testid="geo-lonlat">
        Lokal (0, 0) ligger ved {{ fmt(originLonLat[1], 5) }}° N, {{ fmt(originLonLat[0], 5) }}° Ø.
      </p>
      <div class="row-actions">
        <button
          class="btn secondary small"
          data-testid="geo-clear"
          @click="project.setGeoref(null)"
        >
          Fjern kartreferanse
        </button>
      </div>
    </template>

    <template v-else>
      <p class="muted" style="font-size: 11px">
        Prosjektet bruker lokal XY. Sett en kartreferanse for å få kartkoordinater og riktig
        plassering av OSM-kart. Eller importer et OSM-kart, så settes den automatisk.
      </p>
      <div class="field">
        <label for="geo-new-crs">Koordinatsystem</label>
        <select id="geo-new-crs" v-model="crs" data-testid="geo-new-crs">
          <option v-for="id in CRS_IDS" :key="id" :value="id">
            {{ id }} – {{ CRS_LIST[id].name }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="geo-lat">Bredde (° N)</label>
        <input id="geo-lat" v-model="lat" type="text" inputmode="decimal" data-testid="geo-lat" />
      </div>
      <div class="field">
        <label for="geo-lon">Lengde (° Ø)</label>
        <input id="geo-lon" v-model="lon" type="text" inputmode="decimal" data-testid="geo-lon" />
      </div>
      <div class="field">
        <label for="geo-tn">Lokal Y = sann nord</label>
        <input id="geo-tn" v-model="trueNorth" type="checkbox" data-testid="geo-truenorth" />
      </div>
      <p v-if="formError" class="muted" style="color: var(--danger)" role="alert">
        {{ formError }}
      </p>
      <div class="row-actions">
        <button class="btn small" data-testid="geo-set" @click="setFromLonLat">
          Sett kartreferanse
        </button>
      </div>
    </template>
    <p class="muted" style="font-size: 11px">
      Koordinatsystemene (UTM 32/33, NTM 10) er ikke kontrollert mot Kartverket i dette programmet.
    </p>
  </section>
</template>
