import { expect, test, type Browser, type Page } from '@playwright/test';

// Two friends at a private table, each in their own browser, playing through
// the real game server.

/** A fresh browser (its own storage, like a different phone), failing the test on any console error. */
async function friend(browser: Browser, viewport: { width: number; height: number } | null, errors: string[]): Promise<Page> {
  const context = await browser.newContext({ viewport: viewport ?? undefined });
  await context.addInitScript(() => {
    if (!sessionStorage.getItem('started')) {
      sessionStorage.setItem('started', '1');
      localStorage.setItem('poker.settings.v1', JSON.stringify({ gameSpeed: 'fast' }));
    }
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return page;
}

/** Take our turn if it's ours: check or call. */
async function checkOrCall(page: Page): Promise<void> {
  if ((await page.locator('.action-bar .buttons button').count()) > 0) await page.keyboard.press('c');
}

async function handNumber(page: Page): Promise<number> {
  const text = (await page.locator('.hand-info').textContent()) ?? '';
  return Number(/HAND (\d+)/.exec(text)?.[1] ?? 0);
}

test('two friends open a table, join by invite link, play, and one reconnects', async ({ browser, viewport }) => {
  const errors: string[] = [];
  const host = await friend(browser, viewport, errors);
  const guest = await friend(browser, viewport, errors);

  // The host opens a table.
  await host.goto('/');
  await host.getByRole('button', { name: 'Play with Friends' }).click();
  await host.getByLabel('Your name at the table').fill('Riley');
  await host.getByRole('button', { name: 'Open a table' }).click();
  const codeBox = host.locator('.room-code');
  await expect(codeBox).toHaveText(/^[BCDFGHJKLMNPQRSTVWXYZ2-9]{6}$/);
  const code = (await codeBox.textContent())!;

  // The friend opens the invite link: the code is filled in, they add a name and join.
  await guest.goto(`/?join=${code}`);
  await expect(guest.locator('#join-code')).toHaveValue(code);
  await guest.getByLabel('Your name at the table').fill('Sam');
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(guest.locator('.room-code')).toHaveText(code);
  await expect(guest.getByText('Waiting for the host to deal…')).toBeVisible();

  // Both see both players; only the host can deal.
  await expect(host.locator('.player-list li')).toHaveCount(2);
  await expect(guest.locator('.player-list li')).toHaveCount(2);
  await expect(guest.getByRole('button', { name: /Shuffle up/ })).toHaveCount(0);
  await host.getByRole('button', { name: /Shuffle up/ }).click();

  // Each sees their own cards, face up, and not the other's.
  for (const page of [host, guest]) {
    await expect(page.locator('.seat')).toHaveCount(2);
    await expect(page.locator('.seat.me .hole .card.face')).toHaveCount(2, { timeout: 20_000 });
    await expect(page.locator('.seat:not(.me) .hole .card.face')).toHaveCount(0);
  }
  await expect(host.locator('.seat:not(.me) .name')).toContainText('Sam');
  await expect(guest.locator('.seat:not(.me) .name')).toContainText('Riley');

  // Play until both have seen a few hands.
  const deadline = Date.now() + 90_000;
  while ((await handNumber(host)) < 3 || (await handNumber(guest)) < 3) {
    if (Date.now() > deadline) throw new Error('The table stopped dealing');
    await checkOrCall(host);
    await checkOrCall(guest);
    await host.waitForTimeout(150);
  }

  // The friend's page reloads (say their phone dropped off the Wi-Fi). The menu offers their seat back.
  await guest.reload();
  await guest.getByRole('button', { name: `Back to table ${code}` }).click();
  await expect(guest.locator('.seat')).toHaveCount(2, { timeout: 15_000 });
  const before = await handNumber(guest);
  expect(before).toBeGreaterThanOrEqual(3);
  // And the game carries on for both.
  const later = Date.now() + 60_000;
  while ((await handNumber(guest)) < before + 1) {
    if (Date.now() > later) throw new Error('No new hand after reconnecting');
    await checkOrCall(host);
    await checkOrCall(guest);
    await guest.waitForTimeout(150);
  }
  await expect(guest.locator('.seat.me .hole .card.face')).toHaveCount(2, { timeout: 20_000 });

  // The verify panel explains that online deals are sealed until the end.
  await guest.getByRole('button', { name: 'Verify the deal' }).click();
  await expect(guest.getByText(/sealed until the match ends/)).toBeVisible();

  expect(errors, 'browser console errors').toEqual([]);
  await host.context().close();
  await guest.context().close();
});

test('a friend joins a game already under way, and is dealt in after posting a big blind', async ({ browser, viewport }) => {
  const errors: string[] = [];
  const host = await friend(browser, viewport, errors);
  const guest = await friend(browser, viewport, errors);
  const late = await friend(browser, viewport, errors);

  await host.goto('/');
  await host.getByRole('button', { name: 'Play with Friends' }).click();
  await host.getByLabel('Your name at the table').fill('Riley');
  await host.getByRole('button', { name: 'Open a table' }).click();
  const code = (await host.locator('.room-code').textContent())!;
  await guest.goto(`/?join=${code}`);
  await guest.getByLabel('Your name at the table').fill('Sam');
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(host.locator('.player-list li')).toHaveCount(2);
  await host.getByRole('button', { name: /Shuffle up/ }).click();
  await expect(host.locator('.seat.me .hole .card.face')).toHaveCount(2, { timeout: 20_000 });

  // The game is under way. A third friend opens the invite link and sits straight down.
  await late.goto(`/?join=${code}`);
  await late.getByLabel('Your name at the table').fill('Jo');
  await late.getByRole('button', { name: 'Join' }).click();
  await expect(late.locator('.seat')).toHaveCount(3, { timeout: 15_000 });
  await expect(host.locator('.seat')).toHaveCount(3);
  await expect(host.locator('.seat', { hasText: 'Jo' })).toBeVisible();

  // Play on until the newcomer is dealt in.
  const deadline = Date.now() + 90_000;
  while ((await late.locator('.seat.me .hole .card.face').count()) < 2) {
    if (Date.now() > deadline) throw new Error('The newcomer was never dealt in');
    for (const page of [host, guest, late]) await checkOrCall(page);
    await host.waitForTimeout(150);
  }
  // The hand log says how they got in: a big blind, posted or as the big blind itself.
  await late.getByRole('button', { name: 'Hand log' }).click();
  await expect(late.getByText(/You post (a big blind to join|the big blind)/).first()).toBeVisible();

  expect(errors, 'browser console errors').toEqual([]);
  for (const page of [host, guest, late]) await page.context().close();
});

test('a wrong code says so, and the table can be left', async ({ page }) => {
  await page.goto('/?join=ZZZZZZ');
  await page.getByLabel('Your name at the table').fill('Pat');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('alert')).toContainText("There's no table with that code");

  await page.getByRole('button', { name: 'Open a table' }).click();
  await expect(page.locator('.room-code')).toHaveText(/^[BCDFGHJKLMNPQRSTVWXYZ2-9]{6}$/);
  await expect(page.getByRole('button', { name: /Shuffle up/ })).toBeDisabled();
  await page.getByRole('button', { name: 'More bots' }).click();
  await expect(page.getByRole('button', { name: /Shuffle up/ })).toBeEnabled();
  await page.getByRole('button', { name: 'Leave table' }).click();
  await expect(page.getByRole('button', { name: 'Open a table' })).toBeVisible();
});

test('on a home network address, the invite link still copies', async ({ page, context }) => {
  // Browsers take the modern clipboard away from plain http addresses.
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play with Friends' }).click();
  await page.getByLabel('Your name at the table').fill('Riley');
  await page.getByRole('button', { name: 'Open a table' }).click();
  const code = (await page.locator('.room-code').textContent())!;
  await expect(page.getByText('On the same Wi-Fi')).toBeVisible();
  await page.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(page.getByRole('button', { name: 'Link copied ✓' })).toBeVisible();
  // Paste it somewhere to see what was really copied.
  const other = await context.newPage();
  await other.setContent('<textarea></textarea>');
  await other.locator('textarea').focus();
  await other.keyboard.press('ControlOrMeta+v');
  await expect(other.locator('textarea')).toHaveValue(`http://127.0.0.1:4174/?join=${code}`);
});
