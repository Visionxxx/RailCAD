import { expect, test, type Page } from '@playwright/test';
import { createLineNumeric, openApp, selectTool, viewInfo } from './helpers';

test.describe.configure({ timeout: 60_000 });

/** Zoomer ut til minst `metres` synlig bredde, så streken får plass på skjermen. */
async function zoomOutTo(page: Page, metres: number) {
  for (let i = 0; i < 20; i++) {
    const v = await viewInfo(page);
    if (v.width / v.scale >= metres) return;
    await page.getByTestId('zoom-out').click();
  }
}

/** Tegner en strek med musa gjennom verdenspunktene (meter). Visningen leses én gang. */
async function drawWorld(page: Page, pts: Array<[number, number]>) {
  const v = await viewInfo(page);
  const box = (await page.getByTestId('viewport').boundingBox())!;
  const toPage = ([x, y]: [number, number]) => ({
    x: box.x + v.width / 2 + (x - v.cx) * v.scale,
    y: box.y + v.height / 2 - (y - v.cy) * v.scale,
  });
  const first = toPage(pts[0]!);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) {
    const q = toPage(p);
    await page.mouse.move(q.x, q.y);
  }
  await page.mouse.up();
}

/** Rettlinje fra (x0, 0) mot øst, så venstrekurve med radius r og vinkel deg (punkter hver 3 m). */
function stroke(x0: number, straight: number, r: number, deg: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let s = 0; s <= straight; s += 3) pts.push([x0 + s, Math.sin(s) * 0.3]);
  const cx = x0 + straight;
  const sweep = (deg * Math.PI) / 180;
  for (let s = 3; s <= r * sweep; s += 3) {
    const a = s / r;
    pts.push([cx + r * Math.sin(a), r * (1 - Math.cos(a))]);
  }
  return pts;
}

async function setRules(page: Page) {
  const dialog = page.getByTestId('settings');
  await expect(dialog).toBeVisible();
  await page.getByTestId('rules-radius').fill('190');
  await page.getByTestId('rules-reverse').fill('20');
  await page.getByTestId('rules-element').fill('5');
  await page.getByTestId('rules-deviation').fill('1');
  await page.getByTestId('settings-ok').click();
  await expect(dialog).toBeHidden();
}

test('magisk blyant: krever regler, viser forslag, bygger koblet spor og angres i ett steg', async ({
  page,
}) => {
  const errors = await openApp(page);

  // Eksisterende spor: 100 m mot øst, ledig ende i (100, 0).
  await createLineNumeric(page, { length: '100' });
  await expect(page.getByTestId('tab-count-objects')).toHaveText('1');

  // Uten regler sendes brukeren til prosjektinnstillingene.
  await selectTool(page, 'rail-pen');
  await expect(
    page.getByTestId('toast').filter({ hasText: 'regler for linjeføring' }),
  ).toBeVisible();
  await setRules(page);

  // Streken går til x ≈ 440 m; visningen er sentrert nær sporet (x ≈ 50 m).
  await zoomOutTo(page, 1100);
  await drawWorld(page, stroke(100, 150, 300, 40));

  // Forslaget vises som forhåndsvisning – ingenting er lagt inn ennå.
  const hud = page.getByTestId('hud');
  await expect(hud).toContainText('Kobles til porten i starten');
  await expect(hud).toContainText('Enter = bygg spor');
  await expect(hud).not.toContainText('⚠');
  await expect(page.getByTestId('tab-count-objects')).toHaveText('1');

  // Enter bygger sporet: nye spor, koblet til hverandre og til det eksisterende sporet uten avvik.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast').filter({ hasText: 'Magisk blyant' })).toBeVisible();
  const objects = Number(await page.getByTestId('tab-count-objects').textContent());
  expect(objects).toBeGreaterThanOrEqual(3);
  const conn = page.getByTestId('tab-count-connections');
  await expect(conn).toHaveText(String(objects - 1)); // n nye spor: n−1 innbyrdes + 1 mot porten
  await expect(conn).not.toHaveClass(/alert/);

  // Ett angresteg fjerner alt.
  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('tab-count-objects')).toHaveText('1');
  await expect(conn).toHaveCount(0);

  // Esc forkaster et forslag uten å legge inn noe.
  await selectTool(page, 'rail-pen');
  await drawWorld(page, stroke(100, 150, 300, 40));
  await expect(hud).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hud).toHaveCount(0);
  await expect(page.getByTestId('tab-count-objects')).toHaveText('1');

  expect(errors).toEqual([]);
});

test('magisk blyant: for skarp strek gir minsteradius og varsel', async ({ page }) => {
  const errors = await openApp(page);
  await selectTool(page, 'rail-pen');
  await setRules(page);
  await zoomOutTo(page, 500);
  // Tegnet med R = 60 m – godt under minsteradius 190 m.
  await drawWorld(page, stroke(-150, 80, 60, 90));
  const hud = page.getByTestId('hud');
  await expect(hud).toContainText('gjort slakere');
  await expect(hud).toContainText('190');
  await expect(hud).toContainText('⚠');
  expect(errors).toEqual([]);
});

test('magisk blyant: frihåndsskisse gjøres om til spor med knappen', async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId('tab-sketch').click();
  // Regler først (knappen sender ellers til innstillingene).
  await selectTool(page, 'rail-pen');
  await setRules(page);
  await zoomOutTo(page, 700);

  await selectTool(page, 'sk-pen');
  await drawWorld(page, stroke(-200, 150, 300, 30));
  await expect(page.getByTestId('tab-count-sketch')).toHaveText('1');

  await page.getByTestId('sketch-to-track-skisse-001').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Magisk blyant' })).toBeVisible();
  const objects = Number(await page.getByTestId('tab-count-objects').textContent());
  expect(objects).toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId('tab-count-connections')).toHaveText(String(objects - 1));
  // Skissen beholdes, så man kan prøve igjen.
  await expect(page.getByTestId('tab-count-sketch')).toHaveText('1');
  expect(errors).toEqual([]);
});

test('magisk blyant: strek fra siden av et spor setter inn sporveksel og deler sporet', async ({
  page,
}) => {
  const errors = await openApp(page);
  await createLineNumeric(page, { length: '300' });
  await selectTool(page, 'rail-pen');
  await setRules(page);
  await zoomOutTo(page, 1100);

  // Fra x = 100 på sporet, 8° til venstre.
  const pts: Array<[number, number]> = [];
  for (let s = 0; s <= 200; s += 3) {
    pts.push([100 + s * Math.cos(0.14), 0.3 + s * Math.sin(0.14)]);
  }
  await drawWorld(page, pts);
  const hud = page.getByTestId('hud');
  await expect(hud).toContainText('Sporveksel 60E1 1:9 R300');
  await expect(hud).toContainText('venstre');

  await page.keyboard.press('Enter');
  // Opprinnelig spor (forkortet) + veksel + delen bak vekselen + minst ett nytt spor.
  const objects = Number(await page.getByTestId('tab-count-objects').textContent());
  expect(objects).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId('tab-count-connections')).not.toHaveClass(/alert/);
  await page.getByTestId('tab-objects').click();
  await expect(page.getByTestId('object-turnout-001')).toBeVisible();

  await page.getByTestId('viewport').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('tab-count-objects')).toHaveText('1');
  expect(errors).toEqual([]);
});
