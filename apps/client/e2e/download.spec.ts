import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

// Keeping the game: the one-file download, and opening offline once it's been visited.

test('the game downloads as one file that plays from disk with no internet', async ({ page, browser, viewport }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get the app' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download' }).click()]);
  expect(download.suggestedFilename()).toBe('holdem.html');
  const saved = info.outputPath('holdem.html');
  await download.saveAs(saved);

  const context = await browser.newContext({ viewport: viewport ?? undefined, offline: true });
  const file = await context.newPage();
  const errors: string[] = [];
  const outside: string[] = [];
  file.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  file.on('pageerror', (e) => errors.push(String(e)));
  file.on('request', (r) => /^(https?|wss?):/.test(r.url()) && outside.push(r.url()));
  await file.goto(pathToFileURL(saved).href);

  // It is the app already, and online tables need a server.
  await expect(file.getByRole('button', { name: 'Get the app' })).toHaveCount(0);
  await file.getByRole('button', { name: 'Play with Friends' }).click();
  await expect(file.getByText(/isn.t connected to a game server/)).toBeVisible();
  await file.getByRole('button', { name: 'Back' }).click();

  // Deal, fold, and check the finished hand was fair.
  await file.getByRole('button', { name: 'Quick Sit & Go' }).click();
  await file.getByRole('button', { name: 'Deal me in' }).click();
  await expect(file.locator('.seat.me .hole .card.face')).toHaveCount(2, { timeout: 15_000 });
  await expect(async () => {
    if (await file.locator('.action-bar .buttons button').count()) {
      const free = await file.locator('.action-bar .buttons button', { hasText: /^Check/i }).count();
      await file.keyboard.press(free ? 'c' : 'f');
    }
    await expect(file.locator('.topbar .hand-info')).toContainText(/HAND [2-9]/i, { timeout: 500 });
  }).toPass({ timeout: 90_000 });
  await file.getByRole('button', { name: 'Verify the deal' }).click();
  await expect(file.locator('.verify-item').first()).toBeVisible();
  await expect(file.locator('.tick.bad')).toHaveCount(0);

  expect(errors, 'browser console errors').toEqual([]);
  expect(outside, 'requests to the internet').toEqual([]);
  await context.close();
});

test('after one visit, the game opens offline', async ({ page, context }) => {
  await page.goto('/');
  // Wait until the offline copy is saved, without playing or reloading first.
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Heads-Up Duel' }).click();
  await expect(page.locator('.bot-card').first()).toBeVisible();
});
