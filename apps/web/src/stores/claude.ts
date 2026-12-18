import { defineStore } from 'pinia';
import { ref } from 'vue';
import { runCommand } from '../mcp/commands';

export type ClaudeState = 'off' | 'connecting' | 'on' | 'error';

export interface ClaudeLogEntry {
  id: number;
  time: number;
  command: string;
  ok: boolean;
  note: string;
}

const PORT_KEY = 'railcad.mcpPort';
function loadPort(): number {
  try {
    const n = Number(localStorage.getItem(PORT_KEY));
    return Number.isInteger(n) && n > 0 && n < 65536 ? n : 47821;
  } catch {
    return 47821;
  }
}

/**
 * Kobling til Claude (MCP): appen åpner en lokal SSE-strøm mot MCP-tjenesten på 127.0.0.1, mottar
 * kommandoer, utfører dem på prosjektet (hver endring = ett angretrinn) og sender svaret tilbake.
 * Parkoden holdes bare i minnet.
 */
export const useClaudeStore = defineStore('claude', () => {
  const state = ref<ClaudeState>('off');
  const port = ref(loadPort());
  /** Om Claude får lov til å endre prosjektet. Leseverktøy virker uansett. */
  const allowWrites = ref(true);
  const error = ref('');
  const log = ref<ClaudeLogEntry[]>([]);
  let source: EventSource | null = null;
  let code = '';
  let seq = 0;

  const base = () => `http://127.0.0.1:${port.value}`;

  function addLog(command: string, ok: boolean, note: string) {
    log.value = [{ id: ++seq, time: Date.now(), command, ok, note }, ...log.value].slice(0, 30);
  }

  async function post(body: Record<string, unknown>) {
    try {
      await fetch(`${base()}/result?code=${encodeURIComponent(code)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      addLog('svar', false, 'Kunne ikke sende svar til tjenesten.');
    }
  }

  async function handle(raw: string) {
    let msg: { id: string; command: string; args?: Record<string, unknown> };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    try {
      const out = await runCommand(msg.command, msg.args ?? {}, allowWrites.value);
      addLog(msg.command, true, '');
      await post({ id: msg.id, ok: true, data: out.data, image: out.image });
    } catch (e) {
      const text = (e as Error).message;
      addLog(msg.command, false, text);
      await post({ id: msg.id, ok: false, error: text });
    }
  }

  function connect(pairingCode: string, p: number) {
    disconnect();
    if (!/^\d{6}$/.test(pairingCode)) {
      state.value = 'error';
      error.value = 'Parkoden er 6 siffer.';
      return;
    }
    port.value = p;
    try {
      localStorage.setItem(PORT_KEY, String(p));
    } catch {
      /* lagring kan være blokkert */
    }
    code = pairingCode;
    state.value = 'connecting';
    error.value = '';
    const es = new EventSource(`${base()}/events?code=${encodeURIComponent(code)}`);
    source = es;
    es.addEventListener('hello', () => {
      state.value = 'on';
      error.value = '';
    });
    es.addEventListener('command', (ev) => void handle((ev as MessageEvent<string>).data));
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        state.value = 'error';
        error.value =
          'Kunne ikke koble til. Sjekk port og parkode, og at MCP-tjenesten kjører (Claude Code må ha startet den).';
        source = null;
        code = '';
      } else {
        state.value = 'connecting'; // nettleseren prøver igjen automatisk
      }
    };
  }

  function disconnect() {
    source?.close();
    source = null;
    code = '';
    state.value = 'off';
    error.value = '';
  }

  return { state, port, allowWrites, error, log, connect, disconnect };
});
