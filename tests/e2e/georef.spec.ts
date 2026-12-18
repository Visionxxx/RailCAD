import { expect, test } from '@playwright/test';
import { openApp } from './helpers';

const OSM = `<?xml version="1.0"?>
<osm version="0.6">
 <bounds minlat="59.9430" minlon="10.8720" maxlat="59.9440" maxlon="10.8736"/>
 <node id="1" lat="59.9435" lon="10.8728"/>
 <node id="2" lat="59.9436" lon="10.8734"/>
 <way id="10"><nd ref="1"/><nd ref="2"/><tag k="railway" v="rail"/></way>
</osm>`;

test('kartreferanse: settes fra lengde/bredde, vises i statuslinjen og kan fjernes/angres', async ({
  page,
}) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-backgrounds').click();
  await page.getByTestId('geo-set').click();
  await expect(page.getByTestId('geo-crs')).toHaveValue('EPSG:25833');
  await expect(page.getByTestId('geo-lonlat')).toContainText('59,94');
  await expect(page.getByTestId('grid-pos')).toBeVisible();
  await page.getByTestId('geo-crs').selectOption('EPSG:25832');
  await expect(page.getByTestId('geo-crs')).toHaveValue('EPSG:25832');
  await page.getByTestId('geo-clear').click();
  await expect(page.getByTestId('geo-set')).toBeVisible();
  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('geo-clear')).toBeVisible();
  expect(errors).toEqual([]);
});

test('OSM-import uten kartreferanse setter en automatisk, og kartet havner rundt origo', async ({
  page,
}) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-backgrounds').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('bg-import').click();
  await (await chooser).setFiles({ name: 'x.osm', mimeType: 'text/xml', buffer: Buffer.from(OSM) });
  await expect(page.locator('[data-testid^="background-bg-"]')).toHaveCount(1);
  await expect(page.getByTestId('geo-crs')).toHaveValue('EPSG:25833');
  expect(errors).toEqual([]);
});
