import { expect, test } from '@playwright/test';
import { createLineNumeric, openApp, selectTool } from './helpers';

test('farge og tykkelse på spor: settes i Egenskaper, kan angres og nullstilles', async ({
  page,
}) => {
  const errors = await openApp(page);
  await createLineNumeric(page, { length: '80' });
  await selectTool(page, 'select');
  await page.getByTestId('tab-objects').click();
  await page.getByTestId('object-track-001').click();
  await page.getByTestId('tab-properties').click();
  const axis = page.locator('[data-track="track-001"] .t-axis');

  await page.getByTestId('prop-color').fill('#ff0000');
  await page.getByTestId('prop-width').fill('4');
  await page.getByTestId('prop-width').press('Enter');
  await expect(axis).toHaveCSS('stroke', 'rgb(255, 0, 0)');
  await expect(axis).toHaveCSS('stroke-width', '4px');

  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z'); // angre tykkelse
  await expect(axis).not.toHaveCSS('stroke-width', '4px');
  await page.keyboard.press('Control+y');
  await expect(axis).toHaveCSS('stroke-width', '4px');

  await page.getByTestId('prop-style-reset').click();
  await expect(axis).not.toHaveCSS('stroke', 'rgb(255, 0, 0)');
  expect(errors).toEqual([]);
});
