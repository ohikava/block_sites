import { chromium } from 'playwright';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const profile = await mkdtemp(join(tmpdir(), 'pomodoro-browser-'));
const extension = join(profile, 'extension');
await mkdir(extension);
await cp(resolve('manifest.json'), join(extension, 'manifest.json'));
await cp(resolve('src'), join(extension, 'src'), { recursive: true });
const context = await chromium.launchPersistentContext(join(profile, 'chrome-profile'), {
  executablePath: process.env.CHROME_PATH ?? chromium.executablePath(),
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--disk-cache-size=1', '--media-cache-size=1', '--disable-gpu-shader-disk-cache',
  ],
  viewport: { width: 1280, height: 1100 },
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 15000 });
  const id = new URL(worker.url()).host;
  console.log('Extension worker started:', id);
  worker.on('console', (message) => console.log('Worker:', message.text()));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.error('Page error:', error.message); });
  page.on('console', (message) => { if (message.type() === 'error') console.error('Browser:', message.text()); });
  await page.goto(`chrome-extension://${id}/src/ui/options.html`);
  await page.waitForFunction(() => document.querySelector('#activity .activity-cell[aria-label]') || document.querySelector('#activity .feedback')?.textContent, null, { timeout: 10000 }).catch(async (error) => { console.log('Feedback:', await page.locator('.feedback').allTextContents()); throw error; });
  const feedback = await page.locator('#activity .feedback').textContent();
  assert.equal(feedback, '', 'Statistics loading failed: ' + feedback);
  console.log('Calendar and SQLite loaded.');
  await page.locator('#pomodoro [data-start]').click();
  await page.waitForFunction(() => document.querySelector('#pomodoro [data-start]').disabled);
  await page.waitForFunction(() => document.querySelector('[data-total]').textContent.includes('запуски работы: 1'));
  await page.locator('#pomodoro [data-pause]').click();
  await page.waitForFunction(() => document.querySelector('#pomodoro [data-start]').textContent === 'Продолжить' && !document.querySelector('#pomodoro [data-start]').disabled);
  const pausedClock = await page.locator('#pomodoro output').textContent();
  await worker.evaluate(() => {
    const originalNow = Date.now;
    Date.now = () => originalNow() + 120_000;
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#pomodoro [data-start]').textContent === 'Продолжить' && !document.querySelector('#pomodoro [data-start]').disabled);
  assert.equal(await page.locator('#pomodoro output').textContent(), pausedClock);
  await page.locator('#pomodoro [data-start]').click();
  await page.waitForFunction(() => !document.querySelector('#pomodoro [data-stop]').disabled && !document.querySelector('#pomodoro [data-pause]').hidden);
  const statistics = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATISTICS' }));
  assert.equal(statistics.data.days.reduce((sum, day) => sum + day.count, 0), 1);
  const db = await page.evaluate(async () => {
    const response = await chrome.runtime.sendMessage({ type: 'EXPORT_STATISTICS' });
    return atob(response.data.database).slice(0, 15);
  });
  assert.equal(db, 'SQLite format 3');
  await page.locator('#pomodoro [data-stop]').click();
  await page.locator('#music-form input').fill('music.youtube.com');
  await page.locator('#music-form button').click();
  await page.locator('#music-list li').waitFor();
  await page.locator('#activity select').selectOption('week');
  assert.equal(await page.locator('#activity button.activity-cell').count(), 7);
  await page.locator('#activity select').selectOption('month');
  const monthCount = await page.locator('#activity button.activity-cell').count();
  assert.ok(monthCount >= 28 && monthCount <= 31);
  await page.locator('#activity select').selectOption('year');
  await page.screenshot({ path: '/tmp/pomodoro-options.png', fullPage: true });
  // Advance only this isolated worker's clock; avoid racing the real storage writer.
  await page.locator('#pomodoro [data-start]').click();
  await page.waitForFunction(() => !document.querySelector('#pomodoro [data-stop]').disabled);
  await worker.evaluate(() => {
    const originalNow = Date.now;
    Date.now = () => originalNow() + 3_601_000;
  });
  await page.evaluate(async () => {
    const result = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (!result.ok) throw new Error(JSON.stringify(result));
  });
  const status = await page.evaluate(async () => {
    const { siteTimeLimiter: record } = await chrome.storage.local.get('siteTimeLimiter');
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return { timer: record.state.pomodoro, error: record.lastError, audioContexts: contexts.length };
  });
  assert.equal(status.timer.running, false);
  assert.equal(status.timer.mode, 'short');
  assert.equal(status.error, null);
  assert.equal(status.audioContexts, 1);
  await page.locator('#pomodoro [data-start]').click();
  await page.waitForFunction(() => !document.querySelector('#pomodoro [data-stop]').disabled);
  await worker.evaluate(() => {
    const previousNow = Date.now;
    Date.now = () => previousNow() + 601_000;
  });
  const breakResult = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
  assert.equal(breakResult.ok, true);
  assert.equal(breakResult.data.state.pomodoro.mode, 'work');
  assert.equal(breakResult.data.state.pomodoro.running, false);
  assert.equal(breakResult.data.lastError, null);
  assert.deepEqual(errors, []);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 700 });
  await popup.goto(`chrome-extension://${id}/src/ui/popup.html`);
  await popup.locator('#pomodoro output').waitFor();
  await popup.screenshot({ path: '/tmp/pomodoro-popup.png', fullPage: true });
  const [focus] = await Promise.all([
    context.waitForEvent('page'),
    popup.getByRole('link', { name: 'Большой таймер' }).click(),
  ]);
  focus.on('pageerror', (error) => errors.push(error.message));
  await focus.setViewportSize({ width: 1280, height: 1100 });
  await focus.waitForFunction(() => document.querySelector('#pomodoro [data-start]') && !document.querySelector('#pomodoro [data-start]').disabled);
  assert.ok(focus.url().endsWith('/src/ui/pomodoro.html'));
  const clockBox = await focus.locator('.pomodoro__clock').boundingBox();
  assert.ok(clockBox.height >= 1100 * .4, 'Large clock should occupy about half the viewport');
  assert.ok((await focus.locator('[data-start]').boundingBox()).height >= 70);
  await focus.locator('[data-start]').click();
  await focus.waitForFunction(() => !document.querySelector('[data-pause]').hidden && !document.querySelector('[data-pause]').disabled);
  await focus.locator('[data-pause]').click();
  await focus.waitForFunction(() => document.querySelector('[data-start]').textContent === 'Продолжить' && !document.querySelector('[data-start]').disabled);
  await page.waitForFunction(() => document.querySelector('[data-start]').textContent === 'Продолжить');
  assert.equal(await focus.locator('[data-pause]').isVisible(), true);
  assert.equal(await focus.locator('[data-pause]').isDisabled(), true);
  assert.equal(await focus.locator('[data-stop]').isVisible(), true);
  assert.equal(await focus.locator('[data-start]').isVisible(), true);
  assert.equal(await focus.locator('link[rel=icon]').getAttribute('href'), '../icons/pomodoro.svg');
  const beforeResume = await focus.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATISTICS' }));
  await focus.locator('[data-start]').click();
  await focus.waitForFunction(() => !document.querySelector('[data-pause]').hidden && !document.querySelector('[data-pause]').disabled);
  const afterResume = await focus.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATISTICS' }));
  assert.deepEqual(afterResume.data, beforeResume.data);
  await focus.locator('[data-stop]').click();
  await focus.waitForFunction(() => !document.querySelector('[data-start]').disabled);
  await focus.screenshot({ path: '/tmp/pomodoro-screen.png', fullPage: true });
  await focus.setViewportSize({ width: 390, height: 844 });
  await focus.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await focus.locator('.focus-screen__header').count(), 1);
  assert.equal(await focus.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await focus.screenshot({ path: '/tmp/pomodoro-screen-mobile.png', fullPage: true });
  await focus.emulateMedia({ colorScheme: 'dark' });
  await focus.setViewportSize({ width: 1280, height: 900 });
  await focus.screenshot({ path: '/tmp/pomodoro-screen-dark.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log('Chrome extension: SQLite, heatmap, manual transitions, audio and large Pomodoro screen passed.');

  await worker.evaluate(() => {
    const realNow = Date.now.bind(Date);
    const localNoon = new Date(realNow() + 24 * 60 * 60_000).setHours(12, 0, 0, 0);
    const offset = localNoon - realNow();
    Date.now = () => realNow() + offset;
  });
  const blockedUrl = (rule) => `chrome-extension://${id}/src/ui/blocked.html?rule=${encodeURIComponent(rule)}`;
  const fixture = (route) => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' });
  await context.route('https://www.youtube.com/**', fixture);
  await context.route('https://fun.test/**', fixture);
  await context.route('https://work.fun.test/**', fixture);
  const shortsRules = await worker.evaluate(async () => {
    const match = (url) => chrome.declarativeNetRequest.testMatchOutcome({ url, type: 'main_frame' });
    return Promise.all([
      match('https://www.youtube.com/shorts'),
      match('https://m.youtube.com/shorts/example?feature=share'),
      match('https://www.youtube.com/watch?v=example'),
    ]);
  });
  assert.deepEqual(shortsRules.map(({ matchedRules }) => matchedRules.map((rule) => rule.rulesetId)),
    [['youtube_shorts'], ['youtube_shorts'], []]);
  const shorts = await context.newPage();
  await shorts.goto('https://www.youtube.com/shorts/example');
  await shorts.waitForURL(blockedUrl('youtube-shorts'));
  await shorts.locator('#title').getByText('YouTube Shorts заблокирован').waitFor();
  await shorts.goto('https://www.youtube.com/watch?v=example');
  assert.equal(await shorts.title(), 'Fixture');
  await shorts.evaluate(() => history.pushState({}, '', '/shorts'));
  await shorts.waitForURL(blockedUrl('youtube-shorts'));

  await context.route('https://vk.ru/**', fixture);
  const vkMatches = await worker.evaluate(async () => {
    const urls = ['https://vk.ru/feed', 'https://vk.ru/feed/?section=all', 'https://vk.ru/im', 'https://vk.ru/feedback'];
    return Promise.all(urls.map(async (url) => {
      const { matchedRules } = await chrome.declarativeNetRequest.testMatchOutcome({ url, type: 'main_frame' });
      return matchedRules.map((rule) => rule.rulesetId);
    }));
  });
  assert.deepEqual(vkMatches, [['vk_feed'], ['vk_feed'], [], []]);
  const vk = await context.newPage();
  await vk.goto('https://vk.ru/feed?section=all');
  await vk.waitForURL('https://vk.ru/im');
  await vk.goto('https://vk.ru/settings');
  assert.equal(vk.url(), 'https://vk.ru/settings');
  await vk.evaluate(() => history.pushState({}, '', '/feed#news'));
  await vk.waitForURL('https://vk.ru/im');
  await vk.close();
  console.log('Chrome extension: VK feed redirects to messages on direct and in-page navigation.');

  await page.locator('#cooldown-form input').fill('work.fun.test');
  await page.locator('#cooldown-form button').click();
  await page.locator('#cooldown-list li').getByText(/fun\.test/).waitFor();
  const play = await context.newPage();
  await play.goto('https://work.fun.test/watch');
  await popup.bringToFront();
  await page.locator('#cooldown-list li').getByText(/Время до/).waitFor();
  async function advance(ms) {
    await worker.evaluate((offset) => {
      const now = Date.now;
      Date.now = () => now() + offset;
    }, ms);
    const state = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
    assert.equal(state.ok, true, JSON.stringify(state.error));
  }
  await advance(15 * 60_000);
  await play.waitForURL(blockedUrl('cooldown:work.fun.test'));
  await play.locator('#title').getByText('Пора сделать перерыв').waitFor();
  await advance(10 * 60_000);
  await play.locator('#return-site').click();
  await play.waitForURL('https://work.fun.test/');
  assert.equal(await play.title(), 'Fixture');

  async function addEntertainmentSite() {
    await page.locator('#rule-form #domain').fill('fun.test');
    await page.locator('#submit-rule').click();
    await page.locator('#rules').getByRole('heading', { name: 'fun.test' }).waitFor();
  }
  await addEntertainmentSite();
  const game = await context.newPage();
  await game.goto('https://fun.test/watch');
  await popup.locator('#weekly-start').click();
  await popup.getByRole('dialog').getByText('fun.test', { exact: true }).waitFor();
  await popup.locator('#weekly-exceptions').getByText(/work\.fun\.test/).waitFor();
  await popup.getByRole('button', { name: 'Отмена', exact: true }).click();
  assert.equal(game.url(), 'https://fun.test/watch');
  await popup.locator('#weekly-start').click();
  await popup.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  await game.waitForURL(blockedUrl('weekly:fun.test'));
  await play.goto('https://work.fun.test/watch');
  assert.equal(await play.title(), 'Fixture');
  await play.goto('about:blank');
  await popup.locator('#weekly-status').getByText(/Заблокировано до/).waitFor();
  await page.locator('#rules').getByRole('button', { name: 'Удалить' }).click();
  await page.locator('#rules .rule-card').waitFor({ state: 'detached' });
  const revisit = await context.newPage();
  await revisit.goto('https://fun.test/watch');
  await revisit.waitForURL(blockedUrl('weekly:fun.test'));
  await advance(7 * 24 * 60 * 60_000);
  await revisit.locator('#return-site').click();
  await revisit.waitForURL('https://fun.test/');
  console.log('Chrome extension: permanent Shorts blocking, background tab cooldown and confirmed weekly blocking passed.');

  await addEntertainmentSite();
  await revisit.goto('about:blank');
  const beforeNight = await worker.evaluate(() => new Date(Date.now()).setHours(21, 59, 0, 0) - Date.now());
  await advance(beforeNight);
  await revisit.goto('https://fun.test/watch');
  assert.equal(await revisit.title(), 'Fixture');
  await advance(60_000);
  await revisit.waitForURL(blockedUrl('nightly:fun.test'));
  await revisit.locator('#title').getByText('Ночная блокировка развлечений').waitFor();
  await popup.locator('#nightly-status').getByText(/действует до 07:00/).waitFor();
  const later = await context.newPage();
  await later.goto('https://fun.test/watch');
  await later.waitForURL(blockedUrl('nightly:fun.test'));
  await play.goto('https://work.fun.test/watch');
  assert.equal(await play.title(), 'Fixture');
  await advance(15 * 60_000);
  await play.waitForURL(blockedUrl('cooldown:work.fun.test'));
  await advance(10 * 60_000);
  await play.locator('#return-site').click();
  await play.waitForURL('https://work.fun.test/');
  await play.goto('about:blank');
  const morning = await worker.evaluate(() => {
    const now = Date.now();
    const local = new Date(now);
    local.setDate(local.getDate() + 1);
    return local.setHours(7, 0, 0, 0) - now;
  });
  await advance(morning);
  await later.locator('#return-site').click();
  await later.waitForURL('https://fun.test/');
  console.log('Chrome extension: nightly block redirects open and new tabs, then releases them at 07:00.');
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
