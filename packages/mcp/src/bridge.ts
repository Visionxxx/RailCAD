import { randomInt, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * Lokal kobling mellom MCP-tjenesten og RailCAD i nettleseren.
 *
 * Nettleseren åpner en Server-Sent-Events-strøm (GET /events) og mottar kommandoer; svar sendes med
 * POST /result. Alt går over 127.0.0.1. Sikring: Host må være localhost, Origin må være en tillatt
 * lokal side, og alle kall må ha riktig parkode (6 siffer, ny ved hver oppstart). Feil kode sperrer
 * kort tid. Ingenting her åpner tilgang utenfra maskinen.
 */
export interface BridgeOptions {
  port?: number;
  host?: string;
  /** Tillatte Origin-verdier (regex). Standard: http(s)://localhost og 127.0.0.1 på valgfri port. */
  allowedOrigins?: RegExp[];
  /** Sett til true KUN i tester: tillat kall uten Origin-header. */
  allowNoOrigin?: boolean;
  /** Fast parkode (kun tester). Standard: tilfeldig. */
  code?: string;
}

export interface CommandResult {
  ok: boolean;
  data?: unknown;
  /** PNG som base64 (uten data:-prefiks). */
  image?: string;
  error?: string;
}

const DEFAULT_ORIGINS = [/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const MAX_BODY_BYTES = 20 * 1024 * 1024;

export class NotConnectedError extends Error {
  constructor() {
    super('NOT_CONNECTED');
  }
}

export class BridgeServer {
  readonly code: string;
  private server: Server | null = null;
  private client: ServerResponse | null = null;
  private pending = new Map<
    string,
    { resolve: (r: CommandResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private seq = 0;
  private failures: number[] = [];
  private keepAlive: NodeJS.Timeout | null = null;
  port = 0;

  constructor(private opts: BridgeOptions = {}) {
    this.code = opts.code ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
  }

  get connected(): boolean {
    return this.client !== null;
  }

  async start(): Promise<number> {
    const host = this.opts.host ?? '127.0.0.1';
    const first = this.opts.port ?? 47821;
    for (let p = first; p < first + 20; p++) {
      try {
        await this.listen(p, host);
        return this.port;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
        if (this.opts.port === 0) break;
      }
    }
    throw new Error(`Fant ingen ledig port fra ${first}.`);
  }

  private listen(port: number, host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = createServer((req, res) => this.handle(req, res));
      s.once('error', reject);
      s.listen(port, host, () => {
        s.removeListener('error', reject);
        this.server = s;
        const addr = s.address();
        if (addr && typeof addr === 'object') this.port = addr.port;
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.keepAlive) clearInterval(this.keepAlive);
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('Koblingen ble lukket.'));
    }
    this.pending.clear();
    this.client?.end();
    this.client = null;
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
    this.server = null;
  }

  /** Sender en kommando til appen og venter på svar. */
  request(command: string, args: unknown, timeoutMs = 30_000): Promise<CommandResult> {
    const client = this.client;
    if (!client) return Promise.reject(new NotConnectedError());
    const id = `c${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(`Tidsavbrudd: appen svarte ikke på «${command}» innen ${timeoutMs / 1000} s.`),
        );
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      client.write(`event: command\ndata: ${JSON.stringify({ id, command, args })}\n\n`);
    });
  }

  // ---------- HTTP ----------

  private originAllowed(req: IncomingMessage): string | null {
    const origin = req.headers.origin;
    if (!origin) return this.opts.allowNoOrigin ? '*' : null;
    return (this.opts.allowedOrigins ?? DEFAULT_ORIGINS).some((r) => r.test(origin))
      ? origin
      : null;
  }

  private hostAllowed(req: IncomingMessage): boolean {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }

  private codeOk(code: string | null): boolean {
    const now = Date.now();
    this.failures = this.failures.filter((t) => now - t < 60_000);
    if (this.failures.length >= 5) return false;
    const a = Buffer.from(code ?? '');
    const b = Buffer.from(this.code);
    const ok = a.length === b.length && timingSafeEqual(a, b);
    if (!ok) this.failures.push(now);
    return ok;
  }

  private cors(res: ServerResponse, origin: string) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Cache-Control', 'no-store');
  }

  private handle(req: IncomingMessage, res: ServerResponse) {
    const origin = this.originAllowed(req);
    if (!this.hostAllowed(req) || !origin) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    this.cors(res, origin);
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (!this.codeOk(url.searchParams.get('code'))) {
      res.writeHead(403).end('Feil kode');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/events') return this.openStream(res);
    if (req.method === 'POST' && url.pathname === '/result') return this.readResult(req, res);
    res.writeHead(404).end('Not found');
  }

  private openStream(res: ServerResponse) {
    this.client?.end(); // én app om gangen: en ny tilkobling overtar
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(`event: hello\ndata: ${JSON.stringify({ version: 1 })}\n\n`);
    this.client = res;
    if (!this.keepAlive) {
      this.keepAlive = setInterval(() => this.client?.write(': ping\n\n'), 15_000);
      this.keepAlive.unref();
    }
    res.on('close', () => {
      if (this.client === res) this.client = null;
    });
  }

  private readResult(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413).end('For stor');
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as CommandResult & {
          id: string;
        };
        const p = this.pending.get(body.id);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(body.id);
          p.resolve({ ok: !!body.ok, data: body.data, image: body.image, error: body.error });
        }
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end('Ugyldig JSON');
      }
    });
  }
}
