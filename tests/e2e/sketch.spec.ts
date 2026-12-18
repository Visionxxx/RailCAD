import { expect, test } from '@playwright/test';
import { clickWorld, openApp, selectTool, worldToPage } from './helpers';

test('frihånd, rektangel, sirkel og tekst tegnes, endres i Skisse-fanen og kan angres', async ({
  page,
}) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-sketch').click();

  // Frihånd: hold nede og dra
  await selectTool(page, 'sk-pen');
  const a = await worldToPage(page, 0, 0);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const q = await worldToPage(page, i * 2, Math.sin(i / 2) * 5);
    await page.mouse.move(q.x, q.y);
  }
  await page.mouse.up();
  await expect(page.getByTestId('sketch-skisse-001')).toHaveAttribute('data-kind', 'path');

  // Rektangel med fyll
  await page.getByTestId('sketch-fill-on').check();
  await selectTool(page, 'sk-rect');
  await clickWorld(page, -20, -15);
  await clickWorld(page, -5, -5);
  await expect(page.getByTestId('sketch-skisse-002').locator('path')).toHaveAttribute('d', /Z$/);

  // Sirkel
  await selectTool(page, 'sk-circle');
  await clickWorld(page, 20, -10);
  await clickWorld(page, 26, -10);
  await expect(page.getByTestId('sketch-skisse-003')).toBeVisible();

  // Tekst
  await page.getByTestId('sketch-text').fill('Hall 10x55');
  await selectTool(page, 'sk-text');
  await clickWorld(page, -15, 15);
  await expect(page.getByTestId('sketch-skisse-004')).toContainText('Hall 10x55');
  await expect(page.getByTestId('tab-count-sketch')).toHaveText('4');

  // Endre farge i listen, angre og gjør om
  await page
    .getByTestId('sketch-row-skisse-001')
    .locator('input[type=color]')
    .first()
    .fill('#ff0000');
  await expect(page.getByTestId('sketch-skisse-001').locator('path')).toHaveAttribute(
    'stroke',
    '#ff0000',
  );
  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('sketch-skisse-001').locator('path')).not.toHaveAttribute(
    'stroke',
    '#ff0000',
  );
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('sketch-skisse-001').locator('path')).toHaveAttribute(
    'stroke',
    '#ff0000',
  );

  // Fjern en og alle
  await page.getByTestId('sketch-remove-skisse-004').click();
  await expect(page.getByTestId('tab-count-sketch')).toHaveText('3');
  await page.getByTestId('sketch-clear').click();
  await expect(page.locator('[data-testid^="sketch-skisse-"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
