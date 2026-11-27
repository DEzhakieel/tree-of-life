import { test, expect, type Page } from '@playwright/test';

/**
 * WebGL path: when the browser exposes a WebGL context the app must use it and
 * paint the ground through the Three.js terrain. This guards two regressions:
 * a pre-flight probe silently downgrading a capable browser to Canvas 2D, and
 * the fallback gaining ground layers while the WebGL ground stays invisible.
 */

async function bootWorld(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('TREE OF LIFE')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(⏸|▶)$/ })).toBeVisible();
  await expect(page.getByText(/Boot Error|Worker Error/)).toHaveCount(0);
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="tick-status"]');
      if (!el) return false;
      const m = (el.textContent ?? '').match(/\bt=(\d+)/);
      return m != null && Number(m[1]) > 20;
    },
    undefined,
    { timeout: 150_000 },
  );
}

function displayRow(page: Page, label: string) {
  return page
    .locator('div.flex.items-center.justify-between')
    .filter({ has: page.getByRole('button', { name: label, exact: true }) });
}

test('uses WebGL and paints the ground layer', async ({ page }) => {
  test.setTimeout(240_000);

  const supportsWebGL = await page.evaluate(() => {
    const probe = document.createElement('canvas');
    return !!(probe.getContext('webgl2') ?? probe.getContext('webgl'));
  });
  test.skip(!supportsWebGL, 'WebGL is unavailable in this browser');

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await bootWorld(page);

  // WebGL is actually in use: no Canvas fallback badge, and the main canvas
  // already owns a WebGL context (asking for 2d on it returns null).
  await expect(page.getByText('Canvas 2D renderer', { exact: true })).toHaveCount(0);
  const canvasHas2D = await page.evaluate(() => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    return !!c.getContext('2d');
  });
  expect(canvasHas2D, 'main canvas should be a WebGL canvas').toBe(false);

  // Isolate the ground: Density layer, agents hidden, frozen simulation.
  await page.getByRole('button', { name: 'Density', exact: true }).click();
  await page.getByRole('button', { name: 'Particle', exact: true }).click();
  await page.getByRole('button', { name: '⏸', exact: true }).click();
  await expect(page.getByRole('button', { name: '▶', exact: true })).toBeVisible();

  const agents = displayRow(page, 'Agents');
  await agents.getByRole('button', { name: 'on', exact: true }).click();
  await expect(agents.getByRole('button', { name: 'off', exact: true })).toBeVisible();

  const ground = displayRow(page, 'Ground');
  // The switch's accessible name is its current state: click "on" to turn it
  // off, then "off" to turn it back on.
  const groundOn = ground.getByRole('button', { name: 'on', exact: true });
  if (await groundOn.count()) await groundOn.click();
  await expect(ground.getByRole('button', { name: 'off', exact: true })).toBeVisible();

  const canvas = page.locator('canvas').first();
  await page.waitForTimeout(500);
  const withoutGround = await canvas.screenshot();
  await ground.getByRole('button', { name: 'off', exact: true }).click();
  await expect(ground.getByRole('button', { name: 'on', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  const withGround = await canvas.screenshot();

  expect(withGround.equals(withoutGround), 'turning Ground on must change the WebGL canvas').toBe(false);
  expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
