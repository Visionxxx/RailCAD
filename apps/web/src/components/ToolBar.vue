<script setup lang="ts">
import { TOOL_SHORTCUTS, useTools } from '../tools/controller';
import type { ToolId } from '../tools/types';

const ctrl = useTools();

// SVG-baner (24×24) – enkle, lesbare symboler for hvert verktøy.
const tools: Array<{ id: ToolId; label: string; paths: string[]; gap?: boolean }> = [
  { id: 'select', label: 'Marker', paths: ['M5 3l12 8-5.5 1.2L9 18z'] },
  {
    id: 'pan',
    label: 'Panorer',
    paths: [
      'M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5',
    ],
    gap: true,
  },
  { id: 'line', label: 'Rett spor', paths: ['M4 19L20 5', 'M4 19h.01M20 5h.01'] },
  { id: 'arc', label: 'Sirkelkurve', paths: ['M4 20C4 11 11 4 20 4'], gap: false },
  { id: 'parallel', label: 'Parallelt spor', paths: ['M3 9h18M3 15h18'] },
  {
    id: 'rail-pen',
    label: 'Magisk blyant',
    paths: [
      'M4 20l10-10',
      'M14 10l3-3 2 2-3 3z',
      'M18 3v2M21 6h-2M5 6l.5 1.5L7 8l-1.5.5L5 10l-.5-1.5L3 8l1.5-.5z',
    ],
  },
  {
    id: 'connect',
    label: 'Koble',
    paths: ['M10 8H8a4 4 0 0 0 0 8h2', 'M14 8h2a4 4 0 0 1 0 8h-2', 'M9 12h6'],
    gap: true,
  },
  {
    id: 'turnout',
    label: 'Sporveksel',
    paths: ['M3 12h18', 'M8 12c4 0 6-5 13-5'],
  },
  {
    id: 'crossing',
    label: 'Sporkryss',
    paths: ['M4 6l16 12M4 18L20 6'],
  },
  {
    id: 'scissors',
    label: 'Sovitet sporkryss',
    paths: ['M3 8h18M3 16h18M7 8l10 8M7 16L17 8'],
  },
  { id: 'rotate', label: 'Roter', paths: ['M20 12a8 8 0 1 1-2.3-5.7', 'M20 4v4h-4'] },
  {
    id: 'measure-length',
    label: 'Mål lengde',
    paths: ['M3 12h18M3 8v8M21 8v8M7 12l2-2M7 12l2 2M17 12l-2-2M17 12l-2 2'],
  },
  { id: 'measure-distance', label: 'Mål avstand', paths: ['M5 19L19 5', 'M5 15v4h4M19 9V5h-4'] },
  {
    id: 'zone-box',
    label: 'Sperret boks',
    paths: ['M5 6h14v12H5z', 'M5 6l14 12M19 6L5 18'],
    gap: true,
  },
  {
    id: 'zone-keepout',
    label: 'Sperret sone (polygon)',
    paths: ['M12 3l8 6-3 11H7L4 9z', 'M8 9l8 8M16 9l-8 8'],
  },
  { id: 'zone-allowed', label: 'Tomt (område vi kan bruke)', paths: ['M12 3l8 6-3 11H7L4 9z'] },
  {
    id: 'sk-pen',
    label: 'Frihånd',
    paths: ['M4 18c3-9 5 3 8-4s4-5 8-9'],
    gap: true,
  },
  {
    id: 'sk-line',
    label: 'Skisselinje / polygon',
    paths: ['M4 18l6-9 4 4 6-8', 'M4 18h.01M10 9h.01M14 13h.01M20 5h.01'],
  },
  { id: 'sk-rect', label: 'Rektangel', paths: ['M5 7h14v10H5z'] },
  { id: 'sk-circle', label: 'Sirkel', paths: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16'] },
  { id: 'sk-text', label: 'Tekst', paths: ['M6 6h12M12 6v12M9 18h6'] },
  {
    id: 'delete',
    label: 'Slett',
    paths: ['M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6'],
    gap: true,
  },
];
</script>

<template>
  <nav class="toolbar" aria-label="Verktøy">
    <template v-for="t in tools" :key="t.id">
      <div v-if="t.gap" class="sep" />
      <button
        :aria-pressed="ctrl.activeId.value === t.id"
        :aria-label="`${t.label} (${TOOL_SHORTCUTS[t.id]})`"
        :title="`${t.label} (${TOOL_SHORTCUTS[t.id]})`"
        :data-testid="`tool-${t.id}`"
        @click="ctrl.setTool(t.id)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path v-for="(d, i) in t.paths" :key="i" :d="d" />
        </svg>
        <span class="key" aria-hidden="true">{{ TOOL_SHORTCUTS[t.id] }}</span>
      </button>
    </template>
  </nav>
</template>
