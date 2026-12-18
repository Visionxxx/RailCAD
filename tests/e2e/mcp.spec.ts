import { expect, test, type Page } from '@playwright/test';
import { BridgeServer } from '../../packages/mcp/src/bridge';
import { openApp } from './helpers';

async function connect(page: Page, bridge: BridgeServer, code = bridge.code) {
  await page.getByTestId('menu-file').click();
  await page.getByTestId('menu-claude').click();
  await page.getByTestId('claude-port').fill(String(bridge.port));
  await page.getByTestId('claude-code').fill(code);
  await page.getByTestId('claude-connect').click();
}

const OSM = `<?xml version="1.0"?><osm version="0.6">
 <bounds minlat="59.9430" minlon="10.8720" maxlat="59.9440" maxlon="10.8736"/>
 <node id="1" lat="59.9435" lon="10.8728"/><node id="2" lat="59.9436" lon="10.8734"/>
 <way id="10"><nd ref="1"/><nd ref="2"/><tag k="railway" v="rail"/></way></osm>`;

test('MCP: koble til, lese, bygge (angrebart), skjermbilde, OSM og skrivebryter', async ({
  page,
}) => {
  const errors = await openApp(page);
  const bridge = new BridgeServer({ port: 0 });
  await bridge.start();
  try {
    await connect(page, bridge);
    await expect(page.getByTestId('claude-state')).toContainText('Koblet til Claude');
    await expect.poll(() => bridge.connected).toBe(true);

    // Lese
    const proj = await bridge.request('get_project', {});
    expect(proj.ok).toBe(true);
    expect((proj.data as { counts: { track_segment: number } }).counts.track_segment).toBe(0);

    // Bygge: spor, så sporveksel på sluttporten
    const line = await bridge.request('add_line', { x: 0, y: 0, heading_deg: 0, length_m: 50 });
    expect(line.ok).toBe(true);
    const lineData = line.data as { id: string; end: number[] };
    expect(lineData.id).toBe('track-001');
    expect(lineData.end[0]).toBeCloseTo(50, 3);
    const tos = await bridge.request('list_turnout_types', {});
    const catalogId = (tos.data as Array<{ catalog_id: string }>)[0]!.catalog_id;
    const to = await bridge.request('add_turnout', {
      catalog_id: catalogId,
      hand: 'left',
      from_port: { object_id: 'track-001', port: 'end' },
    });
    expect(to.ok).toBe(true);
    const arc = await bridge.request('add_arc', {
      from_port: { object_id: 'turnout-001', port: 'diverging_out' },
      radius_m: -300,
      sweep_deg: 6,
    });
    expect(arc.ok).toBe(true);
    // Samme port kan ikke brukes to ganger
    const twice = await bridge.request('add_line', {
      from_port: { object_id: 'turnout-001', port: 'diverging_out' },
      length_m: 10,
    });
    expect(twice.ok).toBe(false);
    expect(twice.error).toContain('allerede koblet');
    const listed = await bridge.request('list_objects', { types: ['track_segment', 'turnout'] });
    expect((listed.data as { total: number }).total).toBeGreaterThanOrEqual(2);

    // Soner, skisser og stil
    expect(
      (
        await bridge.request('add_zone', {
          kind: 'keepout',
          name: 'Bygg',
          points: [
            [0, 5],
            [10, 5],
            [10, 15],
            [0, 15],
          ],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await bridge.request('add_sketch', {
          kind: 'text',
          points: [[2, 20]],
          text: 'Hei',
          size_m: 3,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await bridge.request('set_style', { ids: ['track-001'], color: '#ff0000', width: 4 })).ok,
    ).toBe(true);
    await page.getByRole('button', { name: 'Lukk' }).click();
    await expect(page.getByTestId('zone-zone-001')).toHaveAttribute('data-kind', 'keepout');
    await expect(page.getByTestId('sketch-skisse-001')).toContainText('Hei');
    await expect(page.locator('[data-track="track-001"] .t-axis')).toHaveCSS(
      'stroke',
      'rgb(255, 0, 0)',
    );

    // Skjermbilde: gyldig PNG
    const shot = await bridge.request('screenshot', { width_px: 800 });
    expect(shot.ok).toBe(true);
    expect(
      Buffer.from(shot.image ?? '', 'base64')
        .subarray(0, 8)
        .toString('hex'),
    ).toBe('89504e470d0a1a0a');

    // OSM-bakgrunn gir automatisk kartreferanse
    const osm = await bridge.request('add_osm_background', { xml: OSM, name: 'Test' });
    expect(osm.ok).toBe(true);
    const after = await bridge.request('get_project', {});
    const d = after.data as { georef: { crs: string } | null; backgrounds: unknown[] };
    expect(d.georef?.crs).toBe('EPSG:25833');
    expect(d.backgrounds).toHaveLength(1);

    // Angre fra Claude: fjerner siste endringer
    const before = (await bridge.request('get_project', {})).data as {
      counts: { track_segment: number };
    };
    const undone = await bridge.request('undo', { steps: 1 });
    expect(undone.ok).toBe(true);
    expect(
      ((await bridge.request('get_project', {})).data as { backgrounds: unknown[] }).backgrounds,
    ).toHaveLength(0);
    expect(before.counts.track_segment).toBeGreaterThanOrEqual(1);

    // Skrivebryter av: lesing virker, skriving avvises med forklaring
    await page.getByTestId('menu-file').click();
    await page.getByTestId('menu-claude').click();
    await page.getByTestId('claude-allow-writes').uncheck();
    const denied = await bridge.request('add_line', { x: 0, y: 50, heading_deg: 0, length_m: 10 });
    expect(denied.ok).toBe(false);
    expect(denied.error).toContain('Skriving er slått av');
    expect((await bridge.request('get_zones', {})).ok).toBe(true);

    // Ukjent kommando og ugyldige argumenter gir feil, ikke krasj
    expect((await bridge.request('finnes_ikke', {})).ok).toBe(false);
    await page.getByTestId('claude-allow-writes').check();
    expect(
      (await bridge.request('add_line', { length_m: -5, x: 0, y: 0, heading_deg: 0 })).ok,
    ).toBe(false);
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
  } finally {
    await bridge.close();
  }
});

test('MCP: feil parkode gir feilmelding og ingen kobling', async ({ page }) => {
  await openApp(page);
  const bridge = new BridgeServer({ port: 0 });
  await bridge.start();
  try {
    await connect(page, bridge, '000000' === bridge.code ? '111111' : '000000');
    await expect(page.getByTestId('claude-state')).toContainText('Feil');
    expect(bridge.connected).toBe(false);
  } finally {
    await bridge.close();
  }
});
