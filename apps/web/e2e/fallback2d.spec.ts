import { test, expect, type Page } from '@playwright/test';

/**
 * No-WebGL environment: the app must fall back to the 2D canvas renderer and
 * still run the simulation, switch representations, paint the ground layers,
 * and draw the topology/boundary overlay.
 */

// Attempting WebGL is the only reliable capability check: Three logs this
// exact error when the browser refuses a context, then the Canvas 2D fallback
// takes over. That expected error is not an application failure.
const consoleFilter = /favicon|net::ERR_CONNECTION|status of 50\d|THREE\.WebGLRenderer: Error creating WebGL context/;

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
      return m != null && Number(m[1]) > 0;
    },
    undefined,
    { timeout: 150_000 },
  );
}

test('runs the 2D canvas fallback when WebGL is unavailable', async ({ page }) => {
  test.setTimeout(240_000);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // deterministic: no WebGL context is ever handed out, 2d contexts still work
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return orig.call(this, type as '2d', ...(rest as []));
    } as typeof orig;
  });

  await bootWorld(page);

  const fallbackBadge = page.getByText('Canvas 2D renderer', { exact: true });
  await expect(fallbackBadge).toBeVisible();
  await expect(fallbackBadge).toHaveAttribute('title', /WebGL 2 is unavailable/);
  // The badge used to sit under the left dock, so it was "visible" to the DOM
  // but hidden from the user. Keep it in the top status strip.
  const fallbackBox = await fallbackBadge.boundingBox();
  expect(fallbackBox).not.toBeNull();
  expect(fallbackBox!.y).toBeLessThan(120);

  // every representation still renders through the 2D path
  for (const name of ['Fractal', 'Network', 'Lattice', 'Particle']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveClass(/bg-indigo-500\/40/);
  }

  // boundary switch and its glyph legend stay available without WebGL
  const boundary = page
    .locator('div.flex.items-center.justify-between')
    .filter({ has: page.getByRole('button', { name: 'Boundary', exact: true }) });
  await boundary.getByRole('button', { name: 'on', exact: true }).click();
  await expect(boundary.getByRole('button', { name: 'off', exact: true })).toBeVisible();
  await expect(page.getByText('flip-wrap', { exact: true })).toHaveCount(0);
  await boundary.getByRole('button', { name: 'off', exact: true }).click();
  await expect(page.getByText('flip-wrap', { exact: true })).toBeVisible();

  // ground layers are painted by the Canvas 2D path too
  const ground = page
    .locator('div.flex.items-center.justify-between')
    .filter({ has: page.getByRole('button', { name: 'Ground', exact: true }) });
  // Fractal forces the ground on, so the switch is already on in Particle.
  await expect(ground.getByRole('button', { name: 'on', exact: true })).toBeVisible();
  await ground.getByRole('button', { name: 'on', exact: true }).click();
  await expect(ground.getByRole('button', { name: 'off', exact: true })).toBeVisible();
  await ground.getByRole('button', { name: 'off', exact: true }).click();
  await expect(ground.getByRole('button', { name: 'on', exact: true })).toBeVisible();

  const density = page.getByRole('button', { name: 'Density', exact: true });
  await expect(density).toBeEnabled();
  await density.click();
  await expect(density).toHaveClass(/bg-indigo-500\/40/);

  // The ground is not just enabled: toggling it must change what is painted.
  // Pause first so the particle field is static across the two snapshots.
  await page.getByRole('button', { name: '⏸', exact: true }).click();
  await expect(page.getByRole('button', { name: '▶', exact: true })).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await page.evaluate(() => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    (window as unknown as { __groundBefore?: Uint8ClampedArray }).__groundBefore = c
      .getContext('2d')!
      .getImageData(0, 0, c.width, c.height).data;
  });
  await ground.getByRole('button', { name: 'on', exact: true }).click();
  await expect(ground.getByRole('button', { name: 'off', exact: true })).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  const groundPixels = await page.evaluate(() => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    const now = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const before = (window as unknown as { __groundBefore?: Uint8ClampedArray }).__groundBefore;
    delete (window as unknown as { __groundBefore?: Uint8ClampedArray }).__groundBefore;
    if (!before) return -1;
    let n = 0;
    for (let i = 0; i < now.length; i += 4) {
      if (
        Math.abs(now[i]! - before[i]!) +
          Math.abs(now[i + 1]! - before[i + 1]!) +
          Math.abs(now[i + 2]! - before[i + 2]!) >
        20
      ) {
        n++;
      }
    }
    return n;
  });
  expect(groundPixels).toBeGreaterThan(500);
  await ground.getByRole('button', { name: 'off', exact: true }).click();
  await expect(ground.getByRole('button', { name: 'on', exact: true })).toBeVisible();

  // the 2D renderer really paints (non-transparent pixels on its canvas)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          let best = 0;
          for (const c of Array.from(document.querySelectorAll('canvas'))) {
            try {
              const ctx = c.getContext('2d');
              if (!ctx || c.width === 0 || c.height === 0) continue;
              const d = ctx.getImageData(0, 0, c.width, c.height).data;
              let lit = 0;
              for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) lit++;
              best = Math.max(best, lit);
            } catch {
              /* a WebGL canvas (none expected here) or a tainted read */
            }
          }
          return best;
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(1000);

  await expect(page.getByText(/Boot Error|Worker Error/)).toHaveCount(0);
  expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
  expect(
    consoleErrors.filter((t) => !consoleFilter.test(t)),
    `console errors: ${consoleErrors.join('; ')}`,
  ).toEqual([]);
});
