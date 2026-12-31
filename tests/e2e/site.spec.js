const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { GAMES, prepare, fakeServer, player } = require('./helpers');

test('home page shows a cabinet for every game', async ({ page }) => {
  const errors = await prepare(page);
  await page.goto('./');
  await expect(page.locator('#cabinets a[href^="games/"]')).toHaveCount(GAMES.length);
  await expect(page.locator('.qa-chip').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('leaderboards page loads without accounts', async ({ page }) => {
  const errors = await prepare(page);
  await page.goto('./leaderboards/');
  await expect(page.locator('h1, h2').first()).toContainText(/high scores/i);
  await expect(page.locator('body')).toContainText(/could not be loaded|no scores/i); // offline: a friendly message, not a crash
  expect(errors).toEqual([]);
});

test('coin slot spends a guest token', async ({ page }) => {
  const errors = await prepare(page);
  await page.goto('./games/brickwave/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const before = await page.evaluate(() => Arcade.tokens());
  expect(before).toBe(2);
  await page.evaluate(() => { window.__started = false; Arcade.insertCoin(() => { window.__started = true; }); });
  await expect(page.locator('.qa-door')).toBeVisible();
  await page.locator('[data-coin]').click();
  await expect.poll(() => page.evaluate(() => window.__started), { timeout: 5000 }).toBe(true);
  expect(await page.evaluate(() => Arcade.tokens())).toBe(1);
  expect(errors).toEqual([]);
});

test('free-play URL works locally but cannot bypass tokens on public domains', async ({ page }) => {
  const errors = await prepare(page);
  await page.goto('./games/brickwave/?freeplay');
  expect(await page.evaluate(() => Arcade.freePlay)).toBe(true);

  // Simulate a production hostname without a live network request.
  await page.route('https://public.example.invalid/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/games/brickwave/') {
      return route.fulfill({ path: path.join(__dirname, '../../games/brickwave/index.html'), contentType: 'text/html' });
    }
    if (pathname === '/assets/arcade.js') {
      return route.fulfill({ path: path.join(__dirname, '../../assets/arcade.js'), contentType: 'text/javascript' });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://public.example.invalid/games/brickwave/?freeplay');
  expect(await page.evaluate(() => Arcade.freePlay)).toBe(false);
  expect(await page.evaluate(() => Arcade.tokens())).toBe(2);
  expect(errors).toEqual([]);
});

test('signed-in player sees purchase history and policy links', async ({ page }) => {
  const errors = await prepare(page);
  const rows = [
    { created_at: '2026-11-18T12:00:00Z', pack: 'roll', tokens: 200, amount_cents: 499, refunded_tokens: 0 },
    { created_at: '2026-11-10T12:00:00Z', pack: 'pocket', tokens: 60, amount_cents: 199, refunded_tokens: 30 },
  ];
  const p = player({ tokens: 12, free_tokens: 5, bonus_tokens: 7 });
  await fakeServer(page, { ...p, db: (q) => (q.table === 'purchases' ? { data: rows } : p.db(q)) });
  await page.goto('./');
  await page.getByRole('button', { name: /Tester/ }).click();
  await expect(page.locator('.qa-form')).toContainText('Paid tier');
  await expect(page.locator('.qa-form')).toContainText('5 free + 7 bonus tokens');
  const hist = page.locator('#qa-hist');
  await expect(hist).toContainText('Purchases (2)');
  await hist.locator('summary').click();
  await expect(hist).toContainText('200 tokens');
  await expect(hist).toContainText('30 refunded');
  await expect(hist.getByRole('link', { name: 'refund policy' })).toHaveAttribute('href', './legal/refunds/');
  expect(errors).toEqual([]);
});

test('signed-in account errors never silently spend the guest wallet', async ({ page }) => {
  const errors = await prepare(page);
  await fakeServer(page, player(undefined));
  await page.goto('./games/brickwave/');
  await expect.poll(() => page.evaluate(() => Arcade.signedIn)).toBe(true);
  await expect.poll(() => page.evaluate(() => Arcade.tokens())).toBe(0);
  await page.evaluate(() => Arcade.insertCoin(() => { window.__started = true; }));
  await expect(page.locator('.qa-door')).toBeVisible();
  await expect(page.locator('.qa-door')).toContainText('OUT OF TOKENS');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('qa-wallet')).tokens)).toBe(2);
  expect(errors).toEqual([]);
});

test('weekly free reset is independent of purchased token balance', async ({ page }) => {
  const errors = await prepare(page);
  await fakeServer(page, player({ tokens: 8, free_tokens: 1, bonus_tokens: 7, last_regen: new Date(Date.now() - 7 * 86400000).toISOString() }));
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => Arcade.signedIn)).toBe(true);
  await expect.poll(() => page.evaluate(() => Arcade.tokens())).toBe(12); // 5 free + 7 purchased
  expect(await page.evaluate(() => Arcade.nextTokenIn())).toBeNull();
  expect(errors).toEqual([]);
});

 test('guest allowance does not refill after ten minutes and resets on Monday UTC', async ({ page }) => {
  await prepare(page);
  await page.clock.install({ time: new Date('2026-11-29T23:40:00Z') });
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('qa-wallet', JSON.stringify({ tokens: 0, last: Date.now(), played: 2 })));
  await page.clock.fastForward(11 * 60000);
  expect(await page.evaluate(() => Arcade.tokens())).toBe(0);
  await page.clock.fastForward(9 * 60000);
  expect(await page.evaluate(() => Arcade.tokens())).toBe(2);
});

test('new arcade offers to create the admin account', async ({ page }) => {
  const errors = await prepare(page);
  let sent = null;
  await fakeServer(page, { ...player({ tokens: 5, free_tokens: 5, bonus_tokens: 0, is_admin: true }, 'Greg'), 'auth/session': { user: null, mail: false }, 'rpc/admin_exists': false,
    'auth/signup': (b) => { sent = b; return { data: { user: { id: 'u1', email: b.email } } }; } });
  await page.goto('./');
  await expect(page.locator('.qa-form')).toContainText('Create the admin account');
  await page.getByLabel('Player name').fill('Greg');
  await page.getByLabel('Email').fill('greg@example.com');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create admin account' }).click();
  await expect(page.locator('#qa-smsg')).toHaveText(/at least 8 characters/);
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Create admin account' }).click();
  await expect(page.locator('.qa-chip').first()).toContainText('∞ Admin');
  expect(sent).toMatchObject({ setup: true, meta: { name: 'Greg' } });
  expect(errors).toEqual([]);
});

test('sign in shows the server\'s message, then works', async ({ page }) => {
  const errors = await prepare(page);
  await fakeServer(page, { ...player({ tokens: 5, free_tokens: 5, bonus_tokens: 0 }), 'auth/session': { user: null, mail: true },
    'auth/login': (b) => (b.password === 'right one' ? { data: { user: { id: 'u1', email: b.email } } } : { error: { code: 'bad_login', message: 'That email and password don\'t match an account.' } }) });
  await page.goto('./games/brickwave/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Forgot password?' })).toBeVisible();
  await page.getByLabel('Email').fill('player@example.com');
  await page.getByLabel('Password').fill('wrong one');
  await page.locator('.qa-form button[type=submit]').click();
  await expect(page.locator('#qa-smsg')).toHaveText(/don't match/);
  await page.getByLabel('Password').fill('right one');
  await page.locator('.qa-form button[type=submit]').click();
  await expect(page.getByRole('button', { name: /Tester/ })).toBeVisible();
  expect(errors).toEqual([]);
});
