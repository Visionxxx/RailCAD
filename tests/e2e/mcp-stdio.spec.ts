import { spawn } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { openApp } from './helpers';

/** Starter den ekte MCP-prosessen (som Claude Code gjør) og snakker JSON-RPC over stdin/stdout. */
test('MCP over stdio: initialize, verktøyliste, kall uten og med koblet app', async ({ page }) => {
  await openApp(page);
  const root = process.cwd();
  const proc = spawn(process.execPath, ['--import', 'tsx', 'packages/mcp/src/server.ts'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const responses = new Map<number, { result?: any; error?: any }>();
  let out = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (c: string) => {
    out += c;
    let i: number;
    while ((i = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, i);
      out = out.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      if (typeof m.id === 'number') responses.set(m.id, m);
    }
  });
  let err = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (c: string) => (err += c));
  const send = (m: object) => proc.stdin.write(JSON.stringify(m) + '\n');
  const reply = async (id: number) => {
    await expect.poll(() => responses.has(id), { timeout: 15_000 }).toBe(true);
    return responses.get(id)!;
  };

  try {
    await expect
      .poll(() => /127\.0\.0\.1:(\d+), parkode (\d{6})/.test(err), { timeout: 20_000 })
      .toBe(true);
    const [, port, code] = /127\.0\.0\.1:(\d+), parkode (\d{6})/.exec(err)!;

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' },
      },
    });
    const init = await reply(1);
    expect(init.result.serverInfo.name).toBe('railcad');
    expect(init.result.capabilities.tools).toBeDefined();
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names: string[] = (await reply(2)).result.tools.map((t: { name: string }) => t.name);
    for (const n of ['get_project', 'add_line', 'add_zone', 'screenshot', 'import_osm', 'undo'])
      expect(names).toContain(n);

    // Før appen er koblet: forklaring med port og kode
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'get_project', arguments: {} },
    });
    const early = (await reply(3)).result;
    expect(early.isError).toBe(true);
    expect(early.content[0].text).toContain(code);

    // Koble appen til
    await page.getByTestId('menu-file').click();
    await page.getByTestId('menu-claude').click();
    await page.getByTestId('claude-port').fill(port!);
    await page.getByTestId('claude-code').fill(code!);
    await page.getByTestId('claude-connect').click();
    await expect(page.getByTestId('claude-state')).toContainText('Koblet til Claude');

    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'add_line', arguments: { x: 0, y: 0, heading_deg: 30, length_m: 40 } },
    });
    const added = (await reply(4)).result;
    expect(added.isError).toBeUndefined();
    expect(JSON.parse(added.content[0].text).id).toBe('track-001');

    send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'get_project', arguments: {} },
    });
    expect(JSON.parse((await reply(5)).result.content[0].text).counts.track_segment).toBe(1);

    send({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'screenshot', arguments: { width_px: 600 } },
    });
    const shot = (await reply(6)).result.content.find((c: { type: string }) => c.type === 'image');
    expect(shot.mimeType).toBe('image/png');
    expect(Buffer.from(shot.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
  } finally {
    proc.kill();
  }
});
