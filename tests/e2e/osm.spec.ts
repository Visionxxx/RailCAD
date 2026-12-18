import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openApp } from './helpers';

test('OSM-import: .osm-fil blir en vektorbakgrunn i meter', async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-backgrounds').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('bg-import').click();
  const fc = await chooser;
  await fc.setFiles({
    name: 'omraade.osm',
    mimeType: 'text/xml',
    buffer: Buffer.from(
      readFileSync(new URL('../../apps/web/tests/fixtures/mini.osm', import.meta.url)),
    ),
  });
  await expect(page.locator('[data-testid^="background-bg-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="background-bg-"] path.bg-path').first()).toBeVisible();
  expect(errors).toEqual([]);
});
