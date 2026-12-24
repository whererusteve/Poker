import { expect, test as base, type Page } from '@playwright/test';

// Every test starts at fast game speed and fails on any browser console error.
const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      await page.addInitScript(() => {
        // Only on the first load: a reload keeps whatever the game saved.
        if (!sessionStorage.getItem('started')) {
          sessionStorage.setItem('started', '1');
          localStorage.setItem('poker.settings.v1', JSON.stringify({ gameSpeed: 'fast' }));
        }
      });
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      await use(errors);
      expect(errors, 'browser console errors').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Take our turn, if it is ours, in a way that ends a match quickly: call any
 * bet, just call before the flop, and move all in after the flop when nobody
 * has bet yet.
 */
async function playBig(page: Page): Promise<void> {
  const bar = page.locator('.action-bar .buttons button');
  if ((await bar.count()) === 0) return;
  const facingBet = await page.locator('.action-bar .buttons button', { hasText: /^Call/i }).count();
  const flopSeen = await page.locator('.board .card.face').count();
  const canBet = await page.locator('.action-bar .buttons button', { hasText: /Bet|Raise/ }).count();
  if (!facingBet && flopSeen && canBet) {
    await page.keyboard.press('a');
    await page.keyboard.press('Enter');
  } else {
    await page.keyboard.press('c');
  }
}

test('the title screen offers every mode and says play chips only', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Arcade Ladder', 'Quick Sit & Go', 'Heads-Up Duel', 'Play with Friends', 'How the deal works', 'Settings']) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
  await expect(page.getByText('Play chips only')).toBeVisible();
});

test('a Sit & Go deals you in, and every finished hand verifies', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick Sit & Go' }).click();
  await page.getByRole('button', { name: 'Deal me in' }).click();
  await expect(page.locator('.seat')).toHaveCount(6);
  await expect(page.locator('.seat.me .hole .card.face')).toHaveCount(2, { timeout: 15_000 });

  // Play it safe until two hands are finished: check when it is free, otherwise fold.
  await expect(async () => {
    if (await page.locator('.action-bar .buttons button').count()) {
      const free = await page.locator('.action-bar .buttons button', { hasText: /^Check/i }).count();
      await page.keyboard.press(free ? 'c' : 'f');
    }
    await expect(page.locator('.topbar .hand-info')).toContainText(/HAND [3-9]/i, { timeout: 500 });
  }).toPass({ timeout: 90_000 });

  await page.getByRole('button', { name: 'Verify the deal' }).click();
  const items = page.locator('.verify-item');
  await expect(items.first()).toBeVisible();
  expect(await items.count()).toBeGreaterThanOrEqual(2);
  await expect(page.locator('.tick.bad')).toHaveCount(0);
});

test('a heads-up duel plays through to a result', async ({ page }) => {
  // How many hands a match takes is down to the cards: usually under a
  // minute, now and then much longer, and slower again on a busy test machine.
  test.setTimeout(270_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Heads-Up Duel' }).click();
  // The Maniac bets the most, so big pots come quickly.
  await page.locator('.bot-card', { hasText: 'Maniac' }).click();
  await page.locator('.vs-screen').click();
  await expect(page.locator('.seat')).toHaveCount(2);

  await expect(async () => {
    await playBig(page);
    await expect(page.locator('.overlay.match-over')).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 240_000 });
  await expect(page.locator('.overlay.match-over')).toContainText(/of 2|Winner|You win/i);

  // The deal checker still opens after the match, and every hand checks out.
  await page.getByRole('button', { name: 'Verify the deal' }).click();
  await expect(page.locator('.verify-item').first()).toBeVisible();
  await expect(page.locator('.tick.bad')).toHaveCount(0);
});

test('the ladder lists the bosses and starts the first fight', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Arcade Ladder' }).click();
  await expect(page.locator('.rung')).toHaveCount(6);
  await expect(page.locator('.rung.current')).toHaveCount(1);
  await page.getByRole('button', { name: /^Fight / }).click();
  await page.locator('.vs-screen').click();
  await expect(page.locator('.seat')).toHaveCount(2);
});

test('settings are remembered after a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('switch', { name: /Four-colour deck/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-four-color', 'true');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-four-color', 'true');
});

test('the shot clock stays hidden until the last five seconds, then acts for you', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('poker.settings.v1', JSON.stringify({ gameSpeed: 'fast', shotClock: 15 })));
  await page.reload();
  await page.getByRole('button', { name: 'Heads-Up Duel' }).click();
  await page.locator('.bot-card').first().click();
  await page.locator('.vs-screen').click();

  // Your turn: buttons, and a clock that's there but not showing.
  const buttons = page.locator('.action-bar .buttons button');
  await expect(buttons.first()).toBeVisible({ timeout: 20_000 });
  const clock = page.locator('.shot-clock');
  await expect(clock).toHaveCount(1);
  await expect(clock).toBeHidden();
  await page.waitForTimeout(5_000);
  await expect(clock).toBeHidden();

  // With five seconds left it appears, counting down from 5.
  await expect(clock).toBeVisible({ timeout: 10_000 });
  const seconds = Number(await clock.locator('.num').textContent());
  expect(seconds).toBeGreaterThanOrEqual(1);
  expect(seconds).toBeLessThanOrEqual(5);

  // When it runs out, the game checks or folds for you. Look in the hand log: a check that
  // ends the betting round clears the label on your seat almost at once.
  await page.getByRole('button', { name: 'Hand log' }).click();
  await expect(page.locator('.log-list li', { hasText: /^You (check|fold)/ }).first()).toBeVisible({ timeout: 8_000 });
});
