import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { type BrowserContext, chromium, expect, type Page, type Route, test as base } from '@playwright/test';
import { fakeSupabase, json, MODELS, PASSAGE, RESULT } from './fakes';

const DIST = resolve(import.meta.dirname, '../dist');
interface Fixtures {
  context: BrowserContext;
  extensionId: string;
  panel: Page;
  chat: { requested: string[]; respond: (route: Route, model: string) => Promise<void> };
}

const test = base.extend<Fixtures>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: { width: 380, height: 760 },
      acceptDownloads: true,
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
  chat: async ({}, use) => {
    await use({
      requested: [],
      respond: (route) =>
        json(route, { model: 'test/served', choices: [{ message: { content: JSON.stringify(RESULT) } }] }),
    });
  },
  panel: async ({ context, extensionId, chat }, use) => {
    const page = await context.newPage();
    await page.route('https://openrouter.ai/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/models')) return json(route, MODELS);
      if (url.endsWith('/auth/keys')) return json(route, { key: 'sk-or-from-signin' });
      const { model } = route.request().postDataJSON();
      chat.requested.push(model);
      return chat.respond(route, model);
    });
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await use(page);
  },
});

const signInWithStoredKey = async (panel: Page) => {
  await panel.evaluate(() => chrome.storage.local.set({ openRouterKey: 'sk-or-test' }));
  await panel.reload();
};

const studyPassage = async (panel: Page) => {
  await panel.getByLabel('Paste a Bengali passage').fill(PASSAGE);
  await panel.getByRole('button', { name: 'Study this passage' }).click();
  await expect(panel.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
};

let anki: Server;
let ankiLog: { action: string; origin?: string; params?: { notes?: unknown[] } }[] = [];
let ankiOffline = false;

test.beforeAll(async () => {
  const trusted = new Set<string>();
  const notes = new Set<string>();
  anki = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => (raw += chunk));
    request.on('end', () => {
      const { action, params } = JSON.parse(raw);
      const origin = request.headers.origin;
      ankiLog.push({ action, origin, params });
      if (ankiOffline) return response.destroy();
      response.setHeader('Access-Control-Allow-Origin', origin ?? '*');
      if (action !== 'requestPermission' && origin && !trusted.has(origin)) {
        response.statusCode = 403;
        return response.end();
      }
      const results: Record<string, unknown> = {
        requestPermission: { permission: 'granted' },
        modelNames: ['Basic'],
      };
      if (action === 'requestPermission' && origin) trusted.add(origin);
      if (action === 'canAddNotes') {
        results.canAddNotes = params.notes.map((note: { fields: { Word: string } }) => !notes.has(note.fields.Word));
      }
      if (action === 'addNotes') params.notes.forEach((note: { fields: { Word: string } }) => notes.add(note.fields.Word));
      response.end(JSON.stringify({ result: results[action] ?? null, error: null }));
    });
  });
  await new Promise<void>((done) => anki.listen(8765, '127.0.0.1', done));
});

test.afterAll(() => new Promise((done) => anki.close(done)));

test.beforeEach(() => {
  ankiLog = [];
  ankiOffline = false;
});

test('asks a new user to sign in', async ({ panel }) => {
  await expect(panel.getByRole('button', { name: 'Sign in with OpenRouter' })).toBeVisible();
  await expect(panel.getByLabel('Paste a Bengali passage')).toHaveCount(0);
});

test('signs in through the redirect flow', async ({ panel }) => {
  await panel.evaluate(() => {
    chrome.identity.launchWebAuthFlow = (async ({ url }: { url: string }) => {
      const state = new URL(url).searchParams.get('state');
      return `${new URL(url).searchParams.get('callback_url')}?code=abc&state=${state}`;
    }) as never;
  });
  await panel.getByRole('button', { name: 'Sign in with OpenRouter' }).click();
  await expect(panel.getByLabel('Paste a Bengali passage')).toBeVisible();
  const stored = await panel.evaluate(() => chrome.storage.local.get('openRouterKey'));
  expect(stored.openRouterKey).toBe('sk-or-from-signin');
});

test('falls back to a sign-in code when the redirect fails', async ({ context, panel }) => {
  await panel.evaluate(() => {
    chrome.identity.launchWebAuthFlow = (async () => {
      throw new Error('Authorization page could not be loaded.');
    }) as never;
  });
  await panel.getByRole('button', { name: 'Sign in with OpenRouter' }).click();
  await expect(panel.getByRole('alert')).toContainText('sign in with a code');

  await context.route('https://openrouter.ai/auth?**', (route) => route.fulfill({ contentType: 'text/html', body: 'code page' }));
  const opened = context.waitForEvent('page');
  await panel.getByRole('button', { name: 'Get a sign-in code' }).click();
  const authPage = await opened;
  await authPage.waitForURL(/openrouter\.ai\/auth/);
  const url = new URL(authPage.url());
  expect(url.searchParams.has('callback_url')).toBe(false);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  await authPage.close();

  await panel.getByLabel('Paste the code from OpenRouter').fill('pasted-code');
  await panel.getByRole('button', { name: 'Finish signing in' }).click();
  await expect(panel.getByLabel('Paste a Bengali passage')).toBeVisible();
});

test('shows all six sections for a pasted passage and only calls free models', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  for (const heading of ['Read in Bangla', 'সহজ বাংলায় অর্থ', 'Banglish', 'English meaning', 'Anki cards', 'Knowledge test']) {
    await expect(panel.getByRole('heading', { name: heading })).toBeVisible();
  }
  await expect(panel.locator('.marked')).toHaveCount(2);
  await expect(panel.getByText('Answered by test/served')).toBeVisible();
  expect(chat.requested).toEqual(['test/alpha:free']);

  await panel.getByRole('button', { name: 'Show answer' }).first().click();
  await expect(panel.getByText('কিনলাম মানে bought।')).toBeVisible();
});

test('studies text from the right-click menu', async ({ context, panel, chat, extensionId }) => {
  await signInWithStoredKey(panel);
  const worker = context.serviceWorkers().find((w) => w.url().includes(extensionId))!;
  await worker.evaluate(
    (text) =>
      (chrome.contextMenus.onClicked as unknown as { dispatch: (...args: unknown[]) => void }).dispatch(
        { menuItemId: 'study-selection', selectionText: text, pageUrl: 'https://example.com/story' },
        { title: 'A story', windowId: -1 },
      ),
    PASSAGE,
  );
  await expect(panel.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'A story' })).toHaveAttribute('href', 'https://example.com/story');
  expect(chat.requested).toHaveLength(1);
});

test('opens a passage that was waiting when the panel starts', async ({ context, panel, extensionId }) => {
  await signInWithStoredKey(panel);
  const address = panel.url();
  await panel.goto('about:blank');
  const worker = context.serviceWorkers().find((w) => w.url().includes(extensionId))!;
  await worker.evaluate((text) => chrome.storage.session.set({ pendingPassage: { text } }), PASSAGE);
  await panel.goto(address);
  await expect(panel.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
});

test('does not repeat a request for a saved passage, and reopens it from History', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'New passage' }).click();
  await studyPassage(panel);
  expect(chat.requested).toHaveLength(1);

  await panel.getByRole('button', { name: 'History' }).click();
  await panel.locator('.entry').click();
  await expect(panel.getByRole('heading', { name: 'Knowledge test' })).toBeVisible();
  expect(chat.requested).toHaveLength(1);
});

test('falls back to the next model when one is busy', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  const good = chat.respond;
  chat.respond = (route, model) =>
    model === 'test/alpha:free' ? json(route, { error: { code: 429, message: 'busy' } }, 429) : good(route, model);
  await studyPassage(panel);
  expect(chat.requested).toEqual(['test/alpha:free', 'test/beta:free']);
});

test('explains the daily limit and keeps the passage', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  chat.respond = (route) => json(route, { error: { code: 429, message: 'free-models-per-day' } }, 429);
  await panel.getByLabel('Paste a Bengali passage').fill(PASSAGE);
  await panel.getByRole('button', { name: 'Study this passage' }).click();
  await expect(panel.getByRole('alert')).toContainText("today's free requests");
  await expect(panel.getByText(PASSAGE)).toBeVisible();
  expect(chat.requested).toHaveLength(1);
});

test('shows why each model failed and logs it to the console', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  chat.respond = (route) =>
    json(route, {
      choices: [{ message: { content: null }, finish_reason: 'length' }],
      usage: { completion_tokens: 12000, completion_tokens_details: { reasoning_tokens: 12000 } },
    });
  const logged = panel.waitForEvent('console', (message) => message.text().includes('[Bangla Study]'));
  await panel.getByLabel('Paste a Bengali passage').fill(PASSAGE);
  await panel.getByRole('button', { name: 'Study this passage' }).click();
  await logged;
  await expect(panel.getByRole('alert')).toContainText('Tried 3 models');
  await panel.getByText('Show what happened').click();
  await expect(panel.locator('.failure-details li').first()).toHaveText(
    'test/alpha:free: Stopped at the token limit after 12000 tokens, 12000 of them on thinking.',
  );
  expect(chat.requested).toEqual(['test/alpha:free', 'test/beta:free', 'openrouter/free']);
});

test('rejects non-Bengali text without using a request', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  await panel.getByLabel('Paste a Bengali passage').fill('This is plain English text.');
  await panel.getByRole('button', { name: 'Study this passage' }).click();
  await expect(panel.getByRole('alert')).toContainText("isn't mostly Bengali");
  expect(chat.requested).toHaveLength(0);
});

test('cancels a slow request', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  chat.respond = () => new Promise(() => {});
  await panel.getByLabel('Paste a Bengali passage').fill(PASSAGE);
  await panel.getByRole('button', { name: 'Study this passage' }).click();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Cancelled.');
});

test('adds cards to Anki after asking permission, then blocks a repeat', async ({ panel, extensionId }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'Add 2 to Anki' }).click();
  await expect(panel.getByRole('status')).toContainText('Added 2 cards to Anki.');

  expect(ankiLog.map((entry) => entry.action)).toEqual([
    'requestPermission',
    'createDeck',
    'modelNames',
    'createModel',
    'canAddNotes',
    'addNotes',
  ]);
  expect(ankiLog[0].origin).toBe(`chrome-extension://${extensionId}`);
  await expect(panel.getByRole('button', { name: /to Anki/ })).toHaveCount(0);
});

test('explains when Anki is closed', async ({ panel }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  ankiOffline = true;
  await panel.getByRole('button', { name: 'Add 2 to Anki' }).click();
  await expect(panel.getByRole('status')).toContainText('Open Anki with the AnkiConnect add-on');
  await expect(panel.getByRole('button', { name: 'Add 2 to Anki' })).toBeVisible();
});

test('downloads a TSV file for Anki', async ({ panel }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  const waiting = panel.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download for Anki' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('bangla-study-cards.tsv');
  const lines = readFileSync(await download.path(), 'utf8').trimEnd().split('\n');
  expect(lines[0]).toBe('#separator:Tab');
  expect(lines).toHaveLength(7);
  expect(lines[5]).toContain('গিয়েছিলাম');
});

test('hides a known word here and on the next passage', async ({ panel }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'I know this word' }).first().click();
  await expect(panel.getByRole('button', { name: 'Add 1 to Anki' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Show 1 word you know' })).toBeVisible();

  await panel.getByRole('button', { name: 'Words' }).click();
  await expect(panel.getByRole('button', { name: 'Learning (1)' })).toBeVisible();
  await panel.getByRole('button', { name: 'Known (1)' }).click();
  await expect(panel.getByText('যাওয়া')).toBeVisible();
});

test('backs up and restores words without the sign-in key', async ({ panel }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByRole('button', { name: 'Sign out' }).waitFor();

  const waiting = panel.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download backup' }).click();
  const path = await (await waiting).path();
  const backup = readFileSync(path, 'utf8');
  expect(backup).toContain('গিয়েছিলাম');
  expect(backup).not.toContain('sk-or-test');

  await panel.evaluate(
    () =>
      new Promise((done) => {
        const request = indexedDB.open('bangla-study');
        request.onsuccess = () => {
          const tx = request.result.transaction('words', 'readwrite');
          tx.objectStore('words').clear();
          tx.oncomplete = done;
        };
      }),
  );
  await panel.reload();
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.locator('input[type=file]').setInputFiles(path);
  await expect(panel.getByRole('status')).toHaveText('Backup restored.');
  await panel.getByRole('button', { name: 'Words' }).click();
  await expect(panel.getByRole('button', { name: 'Learning (2)' })).toBeVisible();
});

test('uploads existing data on the first online sign-in and shows it was saved', async ({ context, panel }) => {
  const server = await fakeSupabase(context);
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByLabel('Email').fill('friend@example.com');
  await panel.getByLabel('Password').fill('right-password');
  await panel.getByRole('button', { name: 'Sign in and save online' }).click();
  await expect(panel.getByText('Signed in as friend@example.com.')).toBeVisible();
  await expect.poll(() => server.rows.studies.size).toBe(1);
  await expect.poll(() => server.rows.words.size).toBe(2);
  await expect(panel.getByText(/Last saved at/)).toBeVisible();
});

test('rejects a file that is not a backup', async ({ panel }) => {
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.locator('input[type=file]').setInputFiles({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  });
  await expect(panel.getByRole('alert')).toHaveText('This file is not a Bangla Study backup.');
});

test('lets him compare another model and change the model order', async ({ panel, chat }) => {
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  await panel.getByRole('button', { name: 'Run with this model' }).click();
  await expect.poll(() => chat.requested).toEqual(['test/alpha:free', 'test/beta:free']);

  await panel.getByRole('button', { name: 'Settings' }).click();
  await expect(panel.locator('.model-order li')).toHaveCount(2);
  await expect(panel.getByText('Paid')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Move Beta up' }).click();
  await expect(panel.locator('.model-order li').first()).toContainText('Beta');
  const stored = await panel.evaluate(() => chrome.storage.local.get('modelOrder'));
  expect(stored.modelOrder).toEqual(['test/beta:free', 'test/alpha:free']);
});

test('fits a phone-width panel with no sideways scroll', async ({ panel }) => {
  await panel.setViewportSize({ width: 320, height: 640 });
  await signInWithStoredKey(panel);
  await studyPassage(panel);
  const overflow = await panel.evaluate(() => {
    const page = document.querySelector('.page')!;
    return page.scrollWidth - page.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

test('saves screenshots for review', async ({ panel }) => {
  test.skip(!process.env.SHOTS, 'Only run on request.');
  const dir = process.env.SHOTS!;
  await panel.getByRole('button', { name: 'Sign in with OpenRouter' }).waitFor();
  await panel.getByRole('button', { name: 'Sign in with a code instead' }).click();
  await panel.getByRole('button', { name: 'Get a sign-in code' }).waitFor();
  await panel.screenshot({ path: `${dir}/signin.png` });
  await signInWithStoredKey(panel);
  await panel.screenshot({ path: `${dir}/compose.png` });
  await studyPassage(panel);
  await panel.addStyleTag({ content: '.shell{height:auto}.page{overflow:visible}html,body,#root{height:auto}' });
  await panel.screenshot({ path: `${dir}/result-light.png`, fullPage: true });
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.screenshot({ path: `${dir}/result-dark.png`, fullPage: true });
  await panel.emulateMedia({ colorScheme: 'light' });
  await panel.getByRole('button', { name: 'Words' }).click();
  await panel.screenshot({ path: `${dir}/words.png` });
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.screenshot({ path: `${dir}/settings.png` });
});
