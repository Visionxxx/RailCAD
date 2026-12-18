import { request as httpRequest } from 'node:http';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { BridgeServer, NotConnectedError } from '../src/bridge';
import { McpServer, type Tool } from '../src/mcp';
import { createTools, validateBbox } from '../src/tools';

const echo: Tool = {
  name: 'echo',
  description: 'Echo',
  inputSchema: { type: 'object', properties: { s: { type: 'string' } } },
  handler: async (a) => ({ content: [{ type: 'text', text: String(a.s) }] }),
};
const boom: Tool = {
  name: 'boom',
  description: 'Feiler',
  inputSchema: { type: 'object' },
  handler: async () => {
    throw new Error('knekk');
  },
};

describe('MCP-protokollen over stdio', () => {
  const server = new McpServer({ name: 'railcad', version: '0.0.0' }, [echo, boom], 'hei');

  it('initialize svarer med versjon, verktøy-støtte og instruksjoner', async () => {
    const r = (await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    })) as { result: { protocolVersion: string; capabilities: object; instructions: string } };
    expect(r.result.protocolVersion).toBe('2025-03-26');
    expect(r.result.capabilities).toHaveProperty('tools');
    expect(r.result.instructions).toBe('hei');
    const unknown = (await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    })) as { result: { protocolVersion: string } };
    expect(unknown.result.protocolVersion).toBe('2025-06-18');
  });

  it('varsler gir ingen svar, ping gir tomt svar, ukjent metode gir feil', async () => {
    expect(
      await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    ).toBeNull();
    expect(await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' })).toEqual({
      jsonrpc: '2.0',
      id: 3,
      result: {},
    });
    const r = (await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'finnes/ikke' })) as {
      error: { code: number };
    };
    expect(r.error.code).toBe(-32601);
  });

  it('tools/list og tools/call, også ved feil i verktøyet', async () => {
    const list = (await server.handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/list' })) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual(['echo', 'boom']);
    const ok = (await server.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'echo', arguments: { s: 'abc' } },
    })) as { result: { content: Array<{ text: string }> } };
    expect(ok.result.content[0]?.text).toBe('abc');
    const bad = (await server.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'boom' },
    })) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0]?.text).toContain('knekk');
    const missing = (await server.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'nei' },
    })) as { error: { code: number } };
    expect(missing.error.code).toBe(-32602);
  });

  it('listen() leser linjer fra stdin og skriver svar til stdout, og tåler ugyldig JSON', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = server.listen(input, output);
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\nikke json\n');
    input.end();
    await done;
    output.end();
    const lines = (await new Response(output as never).text())
      .trim()
      .split('\n')
      .map(
        (l) => JSON.parse(l) as { id: number | null; result?: object; error?: { code: number } },
      );
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.id === 1)?.result).toEqual({});
    expect(lines.find((l) => l.id === null)?.error?.code).toBe(-32700);
  });
});

// ---------- kobling ----------
interface Sse {
  events: Array<{ event: string; data: string }>;
  close(): void;
}
function openSse(
  port: number,
  code: string,
  origin = 'http://localhost:5173',
): Promise<{ status: number; sse?: Sse }> {
  return new Promise((resolve) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: `/events?code=${code}`, headers: { Origin: origin } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve({ status: res.statusCode ?? 0 });
          return;
        }
        const events: Sse['events'] = [];
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => {
          buf += c;
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (ev && data) events.push({ event: ev, data });
          }
        });
        resolve({ status: 200, sse: { events, close: () => req.destroy() } });
      },
    );
    req.on('error', () => resolve({ status: 0 }));
    req.end();
  });
}
function post(
  port: number,
  code: string,
  body: unknown,
  origin = 'http://localhost:5173',
): Promise<number> {
  return new Promise((resolve) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/result?code=${code}`,
        headers: { Origin: origin, 'content-type': 'application/json' },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.end(JSON.stringify(body));
  });
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('kobling mot nettleseren', () => {
  let bridge: BridgeServer | null = null;
  afterEach(async () => {
    await bridge?.close();
    bridge = null;
  });
  const start = async () => {
    bridge = new BridgeServer({ port: 0, code: '123456' });
    await bridge.start();
    return bridge;
  };

  it('kommando går til appen og svaret kommer tilbake', async () => {
    const b = await start();
    const { sse } = await openSse(b.port, '123456');
    await until(() => b.connected);
    const p = b.request('get_project', { a: 1 });
    await until(() => (sse?.events.length ?? 0) >= 2);
    const cmd = JSON.parse(sse?.events[1]?.data ?? '{}') as {
      id: string;
      command: string;
      args: unknown;
    };
    expect(cmd.command).toBe('get_project');
    expect(cmd.args).toEqual({ a: 1 });
    expect(await post(b.port, '123456', { id: cmd.id, ok: true, data: { navn: 'x' } })).toBe(204);
    expect(await p).toEqual({ ok: true, data: { navn: 'x' }, image: undefined, error: undefined });
    sse?.close();
  });

  it('uten tilkoblet app avvises kommandoen med NotConnectedError', async () => {
    const b = await start();
    await expect(b.request('x', {})).rejects.toBeInstanceOf(NotConnectedError);
  });

  it('feil kode, fremmed Origin og fremmed Host avvises', async () => {
    const b = await start();
    expect((await openSse(b.port, '000000')).status).toBe(403);
    expect((await openSse(b.port, '123456', 'https://ond.example')).status).toBe(403);
    const host = await new Promise<number>((resolve) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: b.port,
          path: '/events?code=123456',
          headers: { Origin: 'http://localhost:5173', Host: 'ond.example' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.end();
    });
    expect(host).toBe(403);
    expect(b.connected).toBe(false);
  });

  it('gjentatte feil koder sperrer også riktig kode en stund', async () => {
    const b = await start();
    for (let i = 0; i < 5; i++) await openSse(b.port, '999999');
    expect((await openSse(b.port, '123456')).status).toBe(403);
  });

  it('tidsavbrudd når appen ikke svarer', async () => {
    const b = await start();
    const { sse } = await openSse(b.port, '123456');
    await until(() => b.connected);
    await expect(b.request('treg', {}, 50)).rejects.toThrow(/Tidsavbrudd/);
    sse?.close();
  });
});

describe('verktøyene', () => {
  const fakeBridge = (connected: boolean) =>
    ({
      connected,
      port: 47821,
      code: '654321',
      request: async () => ({ ok: true, data: { fra: 'app' } }),
    }) as unknown as BridgeServer;

  it('uten kobling forklarer de hvordan man kobler til (port og kode)', async () => {
    const bridge = fakeBridge(false);
    bridge.request = async () => {
      throw new NotConnectedError();
    };
    const t = createTools(bridge).find((x) => x.name === 'get_project')!;
    const out = await t.handler({});
    expect(out.isError).toBe(true);
    expect((out.content[0] as { text: string }).text).toContain('654321');
  });

  it('koblet: resultatet fra appen sendes videre som tekst', async () => {
    const t = createTools(fakeBridge(true)).find((x) => x.name === 'get_zones')!;
    const out = await t.handler({});
    expect(out.isError).toBeUndefined();
    expect((out.content[0] as { text: string }).text).toContain('fra');
  });

  it('alle verktøy har navn, beskrivelse og objekt-skjema', () => {
    const tools = createTools(fakeBridge(true));
    expect(new Set(tools.map((x) => x.name)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(10);
      expect((t.inputSchema as { type: string }).type).toBe('object');
    }
  });

  it('import_osm: validerer boksen før noe sendes ut, og henter bare med bbox', async () => {
    expect(validateBbox({ min_lon: 10, min_lat: 59, max_lon: 11, max_lat: 60 })).toContain(
      'for stort',
    );
    expect(validateBbox({ min_lon: 11, min_lat: 59, max_lon: 10, max_lat: 60 })).toContain(
      'ugyldig',
    );
    expect(validateBbox({ min_lon: 'a', min_lat: 59, max_lon: 10, max_lat: 60 })).toContain('tall');
    expect(
      validateBbox({ min_lon: 10.87, min_lat: 59.94, max_lon: 10.88, max_lat: 59.95 }),
    ).toEqual([10.87, 59.94, 10.88, 59.95]);

    let url = '';
    let headers: Record<string, string> = {};
    const fetchStub = (async (u: string, init: { headers: Record<string, string> }) => {
      url = u;
      headers = init.headers;
      return { ok: true, status: 200, text: async () => '<osm/>' };
    }) as unknown as typeof fetch;
    const sent: unknown[] = [];
    const bridge = fakeBridge(true);
    bridge.request = (async (cmd: string, args: unknown) => {
      sent.push([cmd, args]);
      return { ok: true, data: 'lagt til' };
    }) as never;
    const t = createTools(bridge, fetchStub).find((x) => x.name === 'import_osm')!;
    const out = await t.handler({
      min_lon: 10.87,
      min_lat: 59.94,
      max_lon: 10.88,
      max_lat: 59.95,
      name: 'Grorud',
    });
    expect(out.isError).toBeUndefined();
    expect(url).toBe('https://api.openstreetmap.org/api/0.6/map?bbox=10.87,59.94,10.88,59.95');
    expect(Object.keys(headers).sort()).toEqual(['Accept', 'User-Agent']);
    expect(sent).toEqual([['add_osm_background', { xml: '<osm/>', name: 'Grorud' }]]);
  });
});
