import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { type BrowserContext, devices, expect, type Page, test as base } from '@playwright/test';
import { allowPreflight, fakeSupabase, type FakeSupabase, json, MODELS, PASSAGE, RESULT } from './fakes';

const DIST = resolve(import.meta.dirname, '../dist-web');
const PORT = 4173;
const BASE = '/bangla-study/';
const APP = `http://localhost:${PORT}${BASE}`;
const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
};

let server: Server;

base.beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url!, APP).pathname;
    if (!path.startsWith(BASE)) {
      response.statusCode = 404;
      return response.end();
    }
    let file = join(DIST, path.slice(BASE.length));
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((done) => server.listen(PORT, done));
});

base.afterAll(() => new Promise((done) => server.close(done)));

interface Fixtures {
  chat: { requested: string[] };
}

const test = base.extend<Fixtures>({
  chat: async ({ context }, use) => {
    const chat = { requested: [] as string[] };
    await mockOpenRouter(context, chat);
    await use(chat);
  },
});

test.use({ ...pixel, serviceWorkers: 'allow' });

async function mockOpenRouter(context: BrowserContext, chat: { requested: string[] }) {
  await context.route('https://openrouter.ai/api/**', async (route) => {
    const preflight = allowPreflight(route);
    if (preflight) return preflight;
    const url = route.request().url();
    if (url.endsWith('/models')) return json(route, MODELS);
    if (url.endsWith('/auth/keys')) return json(route, { key: 'sk-or-phone' });
    chat.requested.push(route.request().postDataJSON().model);
    return json(route, { model: 'test/served', choices: [{ message: { content: JSON.stringify(RESULT) } }] });
  });
}

const open = async (page: Page, query = '') => {
  await page.goto(`${APP}${query}`);
  await page.evaluate(() => navigator.serviceWorker.ready);
};

const seedKey = async (page: Page) => {
  await page.evaluate(() => localStorage.setItem('bangla-study:openRouterKey', JSON.stringify('sk-or-test')));
};

const signInOnline = async (page: Page, password = 'right-password') => {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Email').fill('friend@example.com');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in and save online' }).click();
};

const studyPasted = async (page: Page) => {
  await page.getByRole('button', { name: 'Study', exact: true }).click();
  await page.getByLabel('Paste a Bengali passage').fill(PASSAGE);
  await page.getByRole('button', { name: 'Study this passage' }).click();
  await expect(page.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
};

test('is installable, with a share target and working icons', async ({ page, chat: _chat }) => {
  await open(page);
  const manifest = await (await page.request.get(`${APP}manifest.webmanifest`)).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.share_target).toEqual({
    action: './',
    method: 'GET',
    params: { title: 'title', text: 'text', url: 'url' },
  });
  for (const icon of manifest.icons) {
    expect((await page.request.get(`${APP}${icon.src}`)).status()).toBe(200);
  }
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.scope))).toBe(APP);
});

test('asks a new person to sign in and offers online storage', async ({ page, chat: _chat }) => {
  await open(page);
  await expect(page.getByRole('button', { name: 'Sign in with OpenRouter' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save it online' })).toBeVisible();
});

test('signs in to OpenRouter through a full-page redirect', async ({ page, context, chat: _chat }) => {
  await context.route('https://openrouter.ai/auth?**', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Authorize' }),
  );
  await open(page);
  await page.getByRole('button', { name: 'Sign in with OpenRouter' }).click();
  await page.waitForURL(/openrouter\.ai\/auth/);
  const auth = new URL(page.url());
  expect(auth.searchParams.get('callback_url')).toBe(APP);

  await page.goto(`${APP}?code=abc&state=${auth.searchParams.get('state')}`);
  await expect(page.getByLabel('Paste a Bengali passage')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(() => localStorage.getItem('bangla-study:openRouterKey'))).toBe('"sk-or-phone"');
});

test('studies text shared from Chrome, leaving out the quotes and link', async ({ page, chat }) => {
  await open(page);
  await seedKey(page);
  const shared = `"${PASSAGE}"\nhttps://example.com/story#:~:text=abc`;
  await open(page, `?title=${encodeURIComponent('A story')}&text=${encodeURIComponent(shared)}`);
  await expect(page.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'A story' })).toHaveAttribute('href', 'https://example.com/story');
  expect(chat.requested).toEqual(['test/alpha:free']);
  expect(new URL(page.url()).search).toBe('');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Knowledge test' })).toHaveCount(0);
  expect(chat.requested).toHaveLength(1);
});

test('opens and shows saved passages offline', async ({ page, context, chat: _chat }) => {
  await open(page);
  await seedKey(page);
  await page.reload();
  await studyPasted(page);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('.entry').click();
  await expect(page.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px "Noto Serif Bengali"', 'বাংলা');
  });
  expect(font).toBe(true);
  await context.setOffline(false);
});

test('explains a wrong password', async ({ page, context, chat: _chat }) => {
  await fakeSupabase(context);
  await open(page);
  await signInOnline(page, 'wrong');
  await expect(page.getByRole('alert')).toHaveText('That email or password is not correct.');
});

test('moves passages and word changes between a phone and a second device', async ({ browser, page, context, chat: _chat }) => {
  const supabase = await fakeSupabase(context);
  await open(page);
  await seedKey(page);
  await page.reload();
  await signInOnline(page);
  await expect(page.getByText('Signed in as friend@example.com.')).toBeVisible();
  await studyPasted(page);
  await expect.poll(() => supabase.rows.studies.size).toBe(1);
  await expect.poll(() => supabase.rows.words.size).toBe(2);

  const second = await browser.newContext({ ...pixel, serviceWorkers: 'allow' });
  await mockOpenRouter(second, { requested: [] });
  await fakeSupabase(second, supabase);
  const other = await second.newPage();
  await open(other);
  await signInOnline(other);
  await other.getByRole('button', { name: 'History' }).click();
  await expect(other.locator('.entry')).toHaveCount(1);
  await other.getByRole('button', { name: 'Words' }).click();
  await expect(other.getByRole('button', { name: 'Learning (2)' })).toBeVisible();

  await other.getByRole('button', { name: 'I know this word' }).first().click();
  await expect(other.getByRole('button', { name: 'Known (1)' })).toBeVisible();
  await expect
    .poll(() => [...supabase.rows.words.values()].filter((row) => (row.data as { status: string }).status === 'known').length)
    .toBe(1);

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Save now' }).click();
  await page.getByRole('button', { name: 'Words' }).click();
  await expect(page.getByRole('button', { name: 'Known (1)' })).toBeVisible();

  await page.getByRole('button', { name: 'History' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.entry')).toHaveCount(0);
  await expect.poll(() => [...supabase.rows.studies.values()][0].deleted_at).toBeTruthy();
  expect([...supabase.rows.studies.values()][0].data).toEqual({});
  await second.close();
});

test('keeps working when online storage is down, then catches up', async ({ page, context, chat: _chat }) => {
  const supabase: FakeSupabase = await fakeSupabase(context);
  await open(page);
  await seedKey(page);
  await page.reload();
  await signInOnline(page);
  await expect(page.getByText('Signed in as friend@example.com.')).toBeVisible();

  supabase.down = true;
  await studyPasted(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  // Supabase's client retries a failed download a few times before reporting it.
  await expect(page.getByRole('alert')).toContainText("Can't reach online storage", { timeout: 20_000 });
  expect(supabase.rows.studies.size).toBe(0);

  supabase.down = false;
  await page.getByRole('button', { name: 'Save now' }).click();
  await expect(page.getByText(/Last saved at/)).toBeVisible();
  expect(supabase.rows.studies.size).toBe(1);
});

test('saves cards as a file AnkiDroid can open', async ({ page, chat: _chat }) => {
  await open(page);
  await seedKey(page);
  await page.reload();
  await studyPasted(page);
  await expect(page.getByRole('button', { name: /to Anki/ })).toHaveCount(0);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download for Anki' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('bangla-study-cards.csv');
  await expect(page.getByRole('status')).toContainText('AnkiDroid');
});

test('fits the phone screen with no sideways scroll', async ({ page, chat: _chat }) => {
  await open(page);
  await seedKey(page);
  await page.reload();
  await studyPasted(page);
  const overflow = await page.evaluate(() => {
    const scroller = document.querySelector('.page')!;
    return Math.max(scroller.scrollWidth - scroller.clientWidth, document.documentElement.scrollWidth - innerWidth);
  });
  expect(overflow).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/phone-result.png` });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/phone-settings.png` });
  }
});
