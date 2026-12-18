<script setup lang="ts">
import { ref } from 'vue';
import { useClaudeStore } from '../stores/claude';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const claude = useClaudeStore();
const code = ref('');
const port = ref(String(claude.port));

function connect() {
  const p = Number(port.value);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    claude.error = 'Ugyldig portnummer.';
    claude.state = 'error';
    return;
  }
  claude.connect(code.value.trim(), p);
  code.value = '';
}

const stateText = {
  off: 'Ikke koblet til',
  connecting: 'Kobler til …',
  on: 'Koblet til Claude',
  error: 'Feil',
} as const;
const time = (t: number) => new Date(t).toLocaleTimeString('nb-NO');
</script>

<template>
  <div v-if="ui.claudeOpen" class="backdrop" @keydown.esc="ui.claudeOpen = false">
    <form
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="claude-title"
      data-testid="claude-dialog"
      @submit.prevent="connect"
    >
      <h2 id="claude-title">Koble til Claude (MCP)</h2>
      <p class="muted" style="font-size: 12px">
        La Claude se og bygge i dette prosjektet. Tjenesten kjører på din egen maskin og snakker
        bare med denne siden over 127.0.0.1. Start den fra Claude Code (se README), og skriv inn
        parkoden den viser.
      </p>
      <p data-testid="claude-state" role="status">
        <b>{{ stateText[claude.state] }}</b>
        <span v-if="claude.error" style="color: var(--danger)"> – {{ claude.error }}</span>
      </p>
      <template v-if="claude.state !== 'on' && claude.state !== 'connecting'">
        <label
          >Port <input v-model="port" type="text" inputmode="numeric" data-testid="claude-port"
        /></label>
        <label
          >Parkode (6 siffer)
          <input
            v-model="code"
            type="text"
            inputmode="numeric"
            maxlength="6"
            autocomplete="off"
            data-testid="claude-code"
            autofocus
        /></label>
      </template>
      <label style="display: flex; gap: 8px; align-items: center">
        <input v-model="claude.allowWrites" type="checkbox" data-testid="claude-allow-writes" />
        Tillat Claude å endre prosjektet (alle endringer kan angres)
      </label>

      <template v-if="claude.log.length">
        <h3 class="overview-h">Siste kommandoer</h3>
        <ul
          class="muted"
          style="font-size: 11px; max-height: 140px; overflow: auto; padding-left: 16px"
          data-testid="claude-log"
        >
          <li v-for="l in claude.log" :key="l.id">
            {{ time(l.time) }} {{ l.ok ? '✓' : '✗' }} {{ l.command }}
            <span v-if="l.note"> – {{ l.note }}</span>
          </li>
        </ul>
      </template>

      <div class="actions">
        <button type="button" class="btn secondary" @click="ui.claudeOpen = false">Lukk</button>
        <button
          v-if="claude.state === 'on' || claude.state === 'connecting'"
          type="button"
          class="btn secondary"
          data-testid="claude-disconnect"
          @click="claude.disconnect()"
        >
          Koble fra
        </button>
        <button v-else type="submit" class="btn" data-testid="claude-connect">Koble til</button>
      </div>
    </form>
  </div>
</template>
