import { expect, test } from '@playwright/test';
import { clickWorld, createLineNumeric, openApp, selectTool, worldToPage } from './helpers';

test('skisse: velg, flytt, rediger tekst, slett med Delete og angre', async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-sketch').click();
  await page.getByTestId('sketch-text').fill('Hall');
  await selectTool(page, 'sk-text');
  await clickWorld(page, 0, 0);
  const text = page.getByTestId('sketch-skisse-001');
  await expect(text).toContainText('Hall');

  // Velg ved å klikke på teksten
  await selectTool(page, 'select');
  await clickWorld(page, 3, 1);
  await expect(text).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('sketch-row-skisse-001')).toHaveClass(/active/);

  // Rediger teksten i panelet
  const input = page.getByTestId('sketch-edit-text-skisse-001');
  await input.fill('Verksted');
  await input.press('Enter');
  await expect(text).toContainText('Verksted');

  // Flytt ved å dra (10 m til høyre og 10 m opp)
  const before = (await text.boundingBox())!;
  const a = await worldToPage(page, 3, 1);
  const b = await worldToPage(page, 13, 11);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  const after = (await text.boundingBox())!;
  expect(after.x - before.x).toBeGreaterThan(80);
  expect(before.y - after.y).toBeGreaterThan(80);

  // Angre flyttingen, gjør om
  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z');
  const undone = (await text.boundingBox())!;
  expect(Math.abs(undone.x - before.x)).toBeLessThan(2);
  await page.keyboard.press('Control+y');

  // Slett med Delete (skissen er fortsatt valgt), og angre
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('sketch-skisse-001')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('sketch-skisse-001')).toContainText('Verksted');
  expect(errors).toEqual([]);
});

test('skisse: spor har forrang ved klikk, fylt form velges ellers, og Esc fjerner valget', async ({
  page,
}) => {
  const errors = await openApp(page);
  await createLineNumeric(page, { x: '-15', y: '0', heading: '0', length: '30' });
  await page.getByTestId('tab-sketch').click();
  await selectTool(page, 'sk-rect');
  await page.getByTestId('sketch-fill-on').check();
  await clickWorld(page, -10, -10);
  await clickWorld(page, 10, 10);
  await selectTool(page, 'select');

  await clickWorld(page, 0, 0); // på sporet: sporet vinner
  await expect(page.getByTestId('sketch-skisse-001')).not.toHaveAttribute('data-selected', 'true');
  await expect(page.locator('[data-track="track-001"]')).toHaveClass(/t-selected/);

  await clickWorld(page, 0, 6); // inni den fylte formen, vekk fra sporet
  await expect(page.getByTestId('sketch-skisse-001')).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('[data-track="track-001"]')).not.toHaveClass(/t-selected/);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-skisse-001')).not.toHaveAttribute('data-selected', 'true');
  expect(errors).toEqual([]);
});
