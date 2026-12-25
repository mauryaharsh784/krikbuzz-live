import { fileURLToPath } from 'node:url';
// Browser tests against a real server and database. Run `npm run build` first.
// Set CHROME_PATH to use an installed Chrome instead of Playwright's Chromium.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { boot, resetDb, sleep } from './helpers.ts';

const shots = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
mkdirSync(shots, { recursive: true });
await resetDb();
const app = await boot({ SIMULATOR_ENABLED: 'true', SIMULATOR_INTERVAL_MS: '700', MODERATION_FAIL_MODE: 'rules' });
const base = `http://localhost:${app.port}`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const errors: string[] = [];
let passed = 0, failed = 0;

async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${(e as Error).message.split('\n').slice(0, 6).join('\n     ')}`); }
}
async function open(width: number, height: number, scheme: 'dark' | 'light' = 'dark') {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page };
}
const overflow = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const ready = async (p: Page) => { await p.goto(base); await p.getByTestId('score').waitFor(); };
const connection = (p: Page, text: string) => p.getByTestId('connection').filter({ hasText: text }).waitFor();
const feedSeqs = (p: Page) => p.getByTestId('feed').locator('li').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.seq)));

const mobile = await open(390, 844);
const m = mobile.page;
await ready(m);
await sleep(4000);

await step('mobile: live score updates without reload', async () => {
  const before = await m.getByTestId('feed').locator('li').first().getAttribute('data-seq');
  await sleep(1800);
  assert.notEqual(await m.getByTestId('feed').locator('li').first().getAttribute('data-seq'), before);
  await connection(m, 'Live');
});
await m.screenshot({ path: `${shots}mobile-390-live.png` });

await step('mobile: sign up through the dialog', async () => {
  await m.getByRole('button', { name: 'Sign in' }).click();
  await m.getByRole('button', { name: 'New here? Create an account' }).click();
  await m.getByLabel('Name').fill('Asha');
  await m.getByLabel('Email').fill('asha@example.com');
  await m.getByLabel('Password').fill('SecurePassword123!');
  await m.getByRole('button', { name: 'Create account' }).click();
  await m.getByRole('button', { name: 'Account: Asha' }).waitFor();
});
await step('mobile: submit a prediction and see it recorded', async () => {
  await m.getByRole('button', { name: 'Predict', exact: true }).click();
  await m.locator('[data-bucket="6-10"]').click();
  await m.locator('.picks li').first().waitFor();
  assert.match(await m.locator('.picks li').first().innerText(), /6-10/);
  await m.screenshot({ path: `${shots}mobile-390-predict.png` });
});
await step('mobile: leaderboard lists the fan', async () => {
  await m.getByRole('button', { name: 'Leaderboard', exact: true }).click();
  await m.locator('.leaders tbody tr').filter({ hasText: 'Asha' }).waitFor();
  await m.screenshot({ path: `${shots}mobile-390-leaderboard.png` });
});
await step('mobile: send chat, see rejection, markup stays inert', async () => {
  await m.getByRole('button', { name: 'Chat', exact: true }).click();
  for (const text of ['Great shot!', '<b>bold?</b>']) {
    await m.getByLabel('Message', { exact: true }).fill(text);
    await m.keyboard.press('Enter');
    await m.locator('.messages li span').filter({ hasText: text }).waitFor();
  }
  assert.equal(await m.locator('.messages b b').count(), 0);
  await m.getByLabel('Message', { exact: true }).fill('I will kill you');
  await m.keyboard.press('Enter');
  await m.getByRole('alert').filter({ hasText: 'chat rules' }).waitFor();
  await m.getByLabel('Message', { exact: true }).fill('');
  await m.screenshot({ path: `${shots}mobile-390-chat.png` });
});
await step('mobile: nothing (including toasts) covers the message input', async () => {
  await m.getByRole('button', { name: 'Predict', exact: true }).click();
  await m.getByRole('button', { name: 'Chat', exact: true }).click();
  await m.getByLabel('Message', { exact: true }).fill('I will kill you');
  await m.keyboard.press('Enter');
  await m.getByRole('alert').filter({ hasText: 'chat rules' }).waitFor();
  const covered = await m.getByLabel('Message', { exact: true }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const toast = document.querySelector('.toast')?.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== el || Boolean(toast && toast.bottom > r.top && toast.top < r.bottom);
  });
  assert.equal(covered, false);
  await m.getByLabel('Message', { exact: true }).fill('');
});
await step('mobile: composer stays visible when the keyboard shrinks the viewport', async () => {
  await m.setViewportSize({ width: 390, height: 420 });
  const box = (await m.getByLabel('Message', { exact: true }).boundingBox())!;
  assert.ok(box.y >= 0 && box.y + box.height <= 420, JSON.stringify(box));
  await m.setViewportSize({ width: 390, height: 844 });
});
await step('mobile: ask the match', async () => {
  await m.getByRole('button', { name: 'AI', exact: true }).click();
  await m.getByRole('button', { name: 'What is the current run rate?' }).click();
  await m.locator('.answer').filter({ hasText: /run rate is|don't have enough/ }).waitFor();
  await m.getByLabel('Ask about the match').fill('Who will win?');
  await m.keyboard.press('Enter');
  await m.locator('.answer').filter({ hasText: "don't have enough match data" }).first().waitFor();
  await m.screenshot({ path: `${shots}mobile-390-ai.png` });
});

await step('reconnect: indicator, replay of missed balls, no gaps or duplicates', async () => {
  const c = await open(390, 844);
  let block = false;
  let drop = async () => {};
  await c.page.routeWebSocket(/\/ws\?/, (route) => {
    if (block) return void route.close();
    route.connectToServer();
    drop = () => route.close();
  });
  await ready(c.page);
  await connection(c.page, 'Live');
  block = true;
  await drop();
  await connection(c.page, 'Reconnecting');
  await c.page.screenshot({ path: `${shots}mobile-390-reconnecting.png` });
  await sleep(3000);
  block = false;
  await c.page.getByText(/Recovered \d+ missed/).waitFor({ timeout: 25_000 });
  await connection(c.page, 'Live');
  const seqs = await feedSeqs(c.page);
  assert.ok(seqs.length > 5);
  assert.ok(seqs.every((s, i) => i === 0 || seqs[i - 1]! === s + 1), seqs.join(','));
  await c.context.close();
});

await step('offline: reload shows the cached scorecard with its timestamp', async () => {
  const c = await open(390, 844);
  await ready(c.page);
  await c.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await sleep(1500);
  await c.context.setOffline(true);
  await c.page.reload();
  await c.page.getByTestId('score').waitFor();
  await c.page.getByText(/Offline\. Showing the scorecard last updated/).waitFor();
  await c.page.screenshot({ path: `${shots}mobile-390-offline.png` });
  await c.context.close();
});

await step('desktop: match and fan-zone tabs, keyboard navigation, theme switch', async () => {
  const c = await open(1440, 900);
  const p = c.page;
  await ready(p);
  await sleep(2000);
  await p.screenshot({ path: `${shots}desktop-1440-dark.png` });
  await p.getByRole('tab', { name: 'Scorecard' }).click();
  await p.getByRole('columnheader', { name: 'Bowler' }).first().waitFor();
  await p.screenshot({ path: `${shots}desktop-1440-scorecard.png` });
  await p.getByRole('tab', { name: 'Scorecard' }).press('ArrowRight');
  assert.equal(await p.getByRole('tab', { name: 'Statistics' }).getAttribute('aria-selected'), 'true');
  for (const name of ['Leaderboard', 'Chat', 'Ask AI', 'Predict']) await p.getByRole('tab', { name }).click();
  await p.getByRole('button', { name: 'Switch to light theme' }).click();
  await p.getByRole('tab', { name: 'Commentary' }).click();
  await p.waitForFunction(() => getComputedStyle(document.querySelector('.panel')!).backgroundColor === 'rgb(255, 255, 255)');
  await p.screenshot({ path: `${shots}desktop-1440-light.png` });
  await c.context.close();
});

await step('statistics: axes, wicket marks and tooltips, with no inner scrollbar at any size', async () => {
  for (const [width, height] of [[320, 640], [768, 1024], [1440, 900]] as const) {
    const c = await open(width, height);
    await ready(c.page);
    await c.page.getByRole('tab', { name: 'Statistics' }).click();
    const worm = c.page.getByTestId('worm');
    await worm.waitFor();
    for (const label of ['Runs', 'Overs']) assert.equal(await worm.locator('.axis').filter({ hasText: label }).count(), 1);
    const scrolling = await c.page.evaluate(() => [...document.querySelectorAll('.plot, .plot *, .trend, .innings')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflow) || (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1 && !(e instanceof SVGElement)).length);
    assert.equal(scrolling, 0, `${width}px`);
    for (const chart of [worm, c.page.getByTestId('over-bars').first()]) {
      const box = (await chart.boundingBox())!;
      for (const x of [40, box.width - 14]) {
        await chart.hover({ position: { x, y: 60 } });
        const tip = c.page.locator('.tip');
        if (!(await tip.count())) continue; // past the last over bowled
        const t = (await tip.boundingBox())!;
        assert.ok(t.x >= 0 && t.x + t.width <= width, `tooltip inside ${width}px`);
      }
      await chart.focus();
      await c.page.keyboard.press('ArrowLeft');
      assert.match(await c.page.locator('.tip').innerText(), /Over \d+/);
      await c.page.keyboard.press('Escape');
      assert.equal(await c.page.locator('.tip').count(), 0);
    }
    await c.context.close();
  }
});

await step('admin: fan is refused, admin bowls a ball', async () => {
  await m.goto(`${base}/admin`);
  await m.getByText('Admin access required').waitFor();
  const c = await open(1024, 800);
  await c.page.goto(`${base}/admin`);
  await c.page.getByRole('main').getByRole('button', { name: 'Sign in' }).click();
  await c.page.getByLabel('Email').fill('admin@test.local');
  await c.page.getByLabel('Password').fill('Admin-test-pass-1');
  await c.page.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click();
  await c.page.getByRole('button', { name: 'Force wicket' }).click();
  await c.page.getByRole('status').filter({ hasText: 'Bowled 1' }).waitFor();
  await c.page.screenshot({ path: `${shots}admin-1024.png` });
  assert.equal(await overflow(c.page), 0);
  await c.context.close();
});

for (const [width, height] of [[320, 568], [360, 740], [390, 844], [430, 932], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]] as const) {
  for (const scheme of ['dark', 'light'] as const) {
    await step(`no horizontal overflow or clipped score at ${width}px ${scheme}`, async () => {
      const c = await open(width, height, scheme);
      await ready(c.page);
      await sleep(800);
      assert.equal(await overflow(c.page), 0, 'live view');
      const box = (await c.page.getByTestId('score').boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= width);
      const names = width < 960 ? ['Predict', 'Leaderboard', 'Chat', 'AI'] : ['Scorecard', 'Statistics', 'Chat', 'Ask AI'];
      for (const name of width < 960 ? ['Scorecard', 'Statistics', ...names] : names) {
        const tab = width < 960 && !['Scorecard', 'Statistics'].includes(name) ? c.page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name, exact: true }) : c.page.getByRole('tab', { name });
        await tab.click();
        assert.equal(await overflow(c.page), 0, name);
        const clipped = await c.page.evaluate(() => [...document.querySelectorAll('button, input, table')].filter((e) => { const r = e.getBoundingClientRect(); const scroller = e.closest('.suggestions'); return !scroller && r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1); }).length);
        assert.equal(clipped, 0, `${name}: element outside viewport`);
      }
      if (scheme === 'dark' && width !== 390 && width !== 1440 && width !== 1920) {
        await ready(c.page);
        await sleep(500);
        await c.page.screenshot({ path: `${shots}live-${width}.png` });
      }
      await c.context.close();
    });
  }
}

await step('pwa: manifest and service worker pass Chrome installability checks', async () => {
  const c = await open(390, 844);
  await ready(c.page);
  await c.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const cdp = await c.context.newCDPSession(c.page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== 'in-incognito'), []);
  await c.context.close();
});

await step('voice: a transcript reaches the grounded endpoint; no mic button without support', async () => {
  const c = await open(390, 844);
  await c.context.addInitScript(() => {
    (window as any).webkitSpeechRecognition = undefined;
    (window as any).SpeechRecognition = class {
      onresult: any; onend: any;
      start() { setTimeout(() => { this.onresult({ results: [[{ transcript: 'What is the score?' }]] }); this.onend(); }, 50); }
    };
  });
  await ready(c.page);
  await c.page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'AI', exact: true }).click();
  await c.page.getByRole('button', { name: 'Ask by voice' }).click();
  await c.page.locator('.question').filter({ hasText: 'What is the score?' }).waitFor();
  await c.page.locator('.answer').first().waitFor();
  await c.context.close();
  const d = await open(390, 844);
  await d.context.addInitScript(() => { (window as any).SpeechRecognition = undefined; (window as any).webkitSpeechRecognition = undefined; });
  await ready(d.page);
  await d.page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'AI', exact: true }).click();
  await d.page.getByLabel('Ask about the match').waitFor();
  assert.equal(await d.page.getByRole('button', { name: 'Ask by voice' }).count(), 0);
  await d.context.close();
});

await step('loading failure shows an error with a retry that recovers', async () => {
  const c = await open(390, 844);
  let broken = true;
  await c.context.route('**/api/matches/demo', (r) => (broken ? r.fulfill({ status: 500, body: '{}' }) : r.continue()));
  await c.page.goto(base);
  await c.page.getByText('The match centre could not load').waitFor();
  broken = false;
  await c.page.getByRole('button', { name: 'Try again' }).click();
  await c.page.getByTestId('score').waitFor();
  await c.context.close();
});

await step('no uncaught page errors', async () => assert.deepEqual(errors, []));
await browser.close();
await app.stop();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
