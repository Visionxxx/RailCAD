import { expect, test } from '@playwright/test';
import { clickWorld, openApp, selectTool } from './helpers';

test('sperret boks: tre klikk gir en rotert boks, vises på tegneflaten og kan angres', async ({
  page,
}) => {
  const errors = await openApp(page);
  await selectTool(page, 'zone-box');
  await clickWorld(page, 0, 0);
  await clickWorld(page, 20, 10); // kantretning
  await clickWorld(page, 15, 20); // bredde til siden
  const zone = page.getByTestId('zone-zone-001');
  await expect(zone).toHaveAttribute('data-kind', 'keepout');
  await expect(zone.locator('path')).toHaveAttribute('d', /^M.*Z$/);
  await page.getByTestId('tab-zones').click();
  await expect(page.getByTestId('zone-row-zone-001')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('zone-zone-001')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('zone-zone-001')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('tomt: polygon lukkes med Enter og kan fjernes i soner-panelet', async ({ page }) => {
  const errors = await openApp(page);
  await selectTool(page, 'zone-allowed');
  for (const [x, y] of [
    [0, 0],
    [30, 0],
    [30, 20],
    [0, 20],
  ] as const)
    await clickWorld(page, x, y);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('zone-zone-001')).toHaveAttribute('data-kind', 'allowed');
  await page.getByTestId('tab-zones').click();
  await expect(page.getByTestId('zone-row-zone-001')).toContainText('600 m²');
  await page.getByTestId('zone-remove-zone-001').click();
  await expect(page.getByTestId('zone-zone-001')).toHaveCount(0);
  expect(errors).toEqual([]);
});
