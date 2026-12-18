import type { Readable, Writable } from 'node:stream';

/** Minimal MCP-server over stdio (JSON-RPC 2.0, én melding per linje), uten SDK. */
export type ToolContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface ToolOutput {
  content: ToolContent[];
  isError?: boolean;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler(args: Record<string, unknown>): Promise<ToolOutput>;
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export class McpServer {
  constructor(
    private info: { name: string; version: string },
    private tools: Tool[],
    private instructions?: string,
  ) {}

  /** Behandler én innkommende melding. Returnerer svaret, eller null for varsler. */
  async handleMessage(msg: RpcMessage): Promise<Record<string, unknown> | null> {
    const id = msg.id;
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const fail = (code: number, message: string) => ({
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code, message },
    });
    if (msg.method === undefined) return null; // svar fra klienten (ikke brukt)
    const isNotification = id === undefined;
    switch (msg.method) {
      case 'initialize': {
        const asked = String(msg.params?.protocolVersion ?? '');
        return reply({
          protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: this.info,
          ...(this.instructions ? { instructions: this.instructions } : {}),
        });
      }
      case 'ping':
        return isNotification ? null : reply({});
      case 'tools/list':
        return reply({
          tools: this.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        });
      case 'tools/call': {
        const name = String(msg.params?.name ?? '');
        const tool = this.tools.find((t) => t.name === name);
        if (!tool) return fail(-32602, `Ukjent verktøy: ${name}`);
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          return reply(await tool.handler(args));
        } catch (e) {
          return reply({
            content: [{ type: 'text', text: `Feil: ${(e as Error).message}` }],
            isError: true,
          });
        }
      }
      default:
        if (msg.method.startsWith('notifications/') || isNotification) return null;
        return fail(-32601, `Metoden støttes ikke: ${msg.method}`);
    }
  }

  /** Leser linjer fra `input` og skriver svar til `output`. Resolver når `input` lukkes. */
  listen(input: Readable, output: Writable): Promise<void> {
    return new Promise((resolve) => {
      let buf = '';
      const inflight = new Set<Promise<void>>();
      const send = (m: Record<string, unknown>) => output.write(JSON.stringify(m) + '\n');
      const run = async (line: string) => {
        if (!line.trim()) return;
        let msg: RpcMessage;
        try {
          msg = JSON.parse(line) as RpcMessage;
        } catch {
          send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Ugyldig JSON' } });
          return;
        }
        const out = await this.handleMessage(msg);
        if (out) send(out);
      };
      input.setEncoding('utf8');
      input.on('data', (chunk: string) => {
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          const p = run(line).finally(() => inflight.delete(p));
          inflight.add(p);
        }
      });
      // Når klienten lukker inngangen får pågående kall noen sekunder på å bli ferdige.
      const finish = () =>
        void Promise.race([
          Promise.all([...inflight]),
          new Promise((r) => setTimeout(r, 3000).unref()),
        ]).then(() => resolve());
      input.on('end', finish);
      input.on('close', finish);
    });
  }
}
