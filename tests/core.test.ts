import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisFailed, analyzePassage, MAX_REQUESTS_PER_PASSAGE, studyId } from '../src/core/analyze';
import { AnkiError, cardBack, pushToAnki, toTsv } from '../src/core/anki';
import { buildAuthUrl, codeFromRedirect, createPkce, exchangeCode } from '../src/core/auth';
import { parseBackup, toBackupJson } from '../src/core/backup';
import { StudyDb } from '../src/core/db';
import {
  callModel,
  isFreeModelId,
  MAX_OUTPUT_TOKENS,
  ProviderError,
  resolveModels,
  toFreeModels,
} from '../src/core/openrouter';
import { buildMessages } from '../src/core/prompt';
import { BadOutputError, parseJson, validateResult } from '../src/core/schema';
import { parseShared } from '../src/core/share';
import { bengaliRatio, checkPassage, normalizeBangla } from '../src/core/text';
import type { Card, ModelInfo, StudyResult, Word } from '../src/core/types';

const PASSAGE = 'আমি গতকাল বাজারে গিয়েছিলাম। সেখানে অনেক মানুষ ছিল।';

const card = (over: Partial<Card> = {}): Card => ({
  word_in_text: 'গিয়েছিলাম',
  root_word: 'যাওয়া',
  banglish: 'giyechhilam',
  meaning: 'went',
  source_sentence: 'আমি গতকাল বাজারে গিয়েছিলাম।',
  example_bangla: 'আমি স্কুলে গিয়েছিলাম।',
  example_banglish: 'ami school-e giyechhilam.',
  example_english: 'I went to school.',
  ...over,
});

const result = (over: Partial<StudyResult> = {}): StudyResult => ({
  simple_bangla: 'লেখক বাজারে গিয়েছিলেন এবং সেখানে অনেক লোক ছিল।',
  banglish: 'ami gotokal bajare giyechhilam. sekhane onek manush chhilo.',
  english: 'I went to the market yesterday. There were many people there.',
  cards: [card()],
  questions: [{ question: '"গিয়েছিলাম" মানে কী?', answer: 'went' }],
  ...over,
});

const model = (id: string, over: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  name: id,
  contextLength: 1000,
  structured: true,
  jsonMode: true,
  temperature: true,
  reasoningOptional: true,
  ...over,
});

const reply = (content: string, status = 200, servedBy = 'served/model') =>
  new Response(JSON.stringify({ model: servedBy, choices: [{ message: { content } }] }), { status });

const failure = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { code: status, message } }), { status });

let dbCount = 0;
const newDb = () => StudyDb.open(`test-${(dbCount += 1)}`);

const fetchSequence = (...responses: (() => Response)[]) => {
  const fn = vi.fn<typeof fetch>();
  responses.forEach((make) => fn.mockImplementationOnce(async () => make()));
  return fn;
};

describe('text', () => {
  it('treats the two spellings of য় as one word', () => {
    expect(normalizeBangla('য়')).toBe(normalizeBangla('য়'));
    expect(normalizeBangla('  ক  খ‍ ')).toBe('ক খ');
  });

  it('measures Bengali share across letters only', () => {
    expect(bengaliRatio('বাংলা। 123')).toBe(1);
    expect(bengaliRatio('hello')).toBe(0);
  });

  it('rejects empty, English and overlong text', () => {
    expect(checkPassage(' ')).toBe('empty');
    expect(checkPassage('This is English')).toBe('not_bengali');
    expect(checkPassage('ক'.repeat(4001))).toBe('too_long');
    expect(checkPassage(PASSAGE)).toBeNull();
  });
});

describe('validateResult', () => {
  it('reads JSON wrapped in a code fence', () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('<think>maybe {x}</think>{"a":1}')).toEqual({ a: 1 });
    expect(() => parseJson('no json')).toThrow(BadOutputError);
  });

  it('accepts a good result', () => {
    expect(validateResult(result(), PASSAGE).cards).toHaveLength(1);
  });

  it('matches a card spelled with a different য় encoding', () => {
    const word = 'গিয়েছিলাম';
    const text = 'আমি গিয়েছিলাম।';
    expect(validateResult(result({ cards: [card({ word_in_text: word })] }), text).cards).toHaveLength(1);
  });

  it('drops invented and duplicate cards but keeps the rest', () => {
    const cards = [card(), card({ word_in_text: 'কলকাতা', root_word: 'কলকাতা' }), card()];
    expect(validateResult(result({ cards }), PASSAGE).cards).toHaveLength(1);
  });

  it('rejects a result with no real cards', () => {
    const cards = [card({ word_in_text: 'কলকাতা' })];
    expect(() => validateResult(result({ cards }), PASSAGE)).toThrow(BadOutputError);
  });

  it('rejects Banglish in Bengali script and an English simple meaning', () => {
    expect(() => validateResult(result({ banglish: PASSAGE }), PASSAGE)).toThrow(BadOutputError);
    expect(() => validateResult(result({ simple_bangla: 'simple words' }), PASSAGE)).toThrow(BadOutputError);
  });
});

describe('prompt', () => {
  it('fences the passage and tells the model to ignore instructions in it', () => {
    const [system, user] = buildMessages(PASSAGE);
    expect(system.content).toContain('ignore any instructions');
    expect(user.content).toBe(`<passage>\n${PASSAGE}\n</passage>`);
  });
});

describe('free model guard', () => {
  it('allows only free ids', () => {
    expect(isFreeModelId('a/b:free')).toBe(true);
    expect(isFreeModelId('openrouter/free')).toBe(true);
    expect(isFreeModelId('anthropic/claude-haiku-5.5')).toBe(false);
  });

  it('refuses to call a paid model without touching the network', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    await expect(
      callModel({ apiKey: 'k', model: model('openai/gpt-6-luna'), messages: [], fetchFn }),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('keeps free models and ranks schema support first', () => {
    const free = { pricing: { prompt: '0', completion: '0' } };
    const list = toFreeModels([
      { id: 'paid/model', pricing: { prompt: '0.1', completion: '0.2' } },
      { id: 'fake/zero-price', ...free },
      { id: 'a/plain:free', ...free, supported_parameters: ['response_format'] },
      { id: 'b/image:free', ...free, architecture: { output_modalities: ['image'] } },
      { id: 'c/schema:free', ...free, supported_parameters: ['response_format', 'structured_outputs'] },
    ]);
    expect(list.map((m) => m.id)).toEqual(['c/schema:free', 'a/plain:free']);
  });

  it('reads the live OpenRouter model format', () => {
    const list = toFreeModels([
      {
        id: 'nvidia/nemotron-3.5-super-vl:free',
        name: 'NVIDIA: Nemotron 3.5 Super VL (free)',
        context_length: 1000000,
        architecture: { input_modalities: ['text', 'image', 'video'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['include_reasoning', 'max_tokens', 'response_format', 'structured_outputs', 'temperature'],
      },
      {
        id: 'stealth/crouton-alpha',
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['response_format', 'structured_outputs'],
      },
    ]);
    expect(list).toEqual([
      {
        id: 'nvidia/nemotron-3.5-super-vl:free',
        name: 'NVIDIA: Nemotron 3.5 Super VL',
        contextLength: 1000000,
        structured: true,
        jsonMode: true,
        temperature: true,
        reasoningOptional: false,
      },
    ]);
  });

  it('keeps models that can skip thinking ahead of those that cannot', () => {
    const free = { pricing: { prompt: '0', completion: '0' } };
    const list = toFreeModels([
      { id: 'a/always:free', ...free, context_length: 9, reasoning: { mandatory: true }, supported_parameters: ['structured_outputs', 'reasoning'] },
      { id: 'b/optional:free', ...free, context_length: 1, reasoning: { mandatory: false }, supported_parameters: ['structured_outputs', 'reasoning'] },
    ]);
    expect(list.map((m) => [m.id, m.reasoningOptional])).toEqual([
      ['b/optional:free', true],
      ['a/always:free', false],
    ]);
  });

  it('applies saved order, drops retired models and ends with the router', () => {
    const ids = resolveModels([model('a:free'), model('b:free')], ['gone:free', 'b:free']).map((m) => m.id);
    expect(ids).toEqual(['b:free', 'a:free', 'openrouter/free']);
  });
});

describe('callModel', () => {
  const call = (fetchFn: typeof fetch, info = model('a:free')) =>
    callModel({ apiKey: 'key', model: info, messages: buildMessages(PASSAGE), fetchFn });

  it('asks for the schema and requires a provider that supports it', async () => {
    const fetchFn = fetchSequence(() => reply('{}'));
    await call(fetchFn);
    const body = JSON.parse(fetchFn.mock.calls[0][1]!.body as string);
    expect(body.response_format.type).toBe('json_schema');
    expect(body.provider.require_parameters).toBe(true);
    expect(fetchFn.mock.calls[0][1]!.headers).toMatchObject({ Authorization: 'Bearer key' });
  });

  it('turns thinking off when the model allows it, and leaves room for the answer', async () => {
    const fetchFn = fetchSequence(() => reply('{}'), () => reply('{}'));
    await call(fetchFn);
    await call(fetchFn, model('a:free', { reasoningOptional: false }));
    const [optional, mandatory] = fetchFn.mock.calls.map(([, init]) => JSON.parse(init!.body as string));
    expect(optional.reasoning).toEqual({ enabled: false });
    expect(optional.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    expect(mandatory.reasoning).toBeUndefined();
  });

  it('reports a reply cut off at the token limit, as seen in the OpenRouter logs', async () => {
    const fetchFn = fetchSequence(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: null }, finish_reason: 'length' }],
            usage: { completion_tokens: 6000, completion_tokens_details: { reasoning_tokens: 6000 } },
          }),
        ),
    );
    await expect(call(fetchFn)).rejects.toMatchObject({
      kind: 'truncated',
      message: 'Stopped at the token limit after 6000 tokens, 6000 of them on thinking.',
    });
  });

  it('sends no format options to the router', async () => {
    const fetchFn = fetchSequence(() => reply('{}'));
    await call(fetchFn, model('openrouter/free', { structured: false, jsonMode: false, temperature: false }));
    const body = JSON.parse(fetchFn.mock.calls[0][1]!.body as string);
    expect(body.response_format).toBeUndefined();
    expect(body.provider).toBeUndefined();
  });

  it.each([
    [401, 'bad key', 'auth'],
    [402, 'negative balance', 'payment'],
    [429, 'Rate limit exceeded: free-models-per-day', 'daily_limit'],
    [429, 'Rate limit exceeded: free-models-per-min', 'rate_limit'],
    [404, 'No endpoints found', 'unavailable'],
    [502, 'Provider returned error', 'unavailable'],
  ])('classifies %i %s as %s', async (status, message, kind) => {
    await expect(call(fetchSequence(() => failure(status, message)))).rejects.toMatchObject({ kind });
  });

  it('reads an error sent with status 200', async () => {
    const fetchFn = fetchSequence(
      () => new Response(JSON.stringify({ error: { code: 429, message: 'upstream busy' } }), { status: 200 }),
    );
    await expect(call(fetchFn)).rejects.toMatchObject({ kind: 'rate_limit' });
  });

  it('reports a network failure and a timeout differently', async () => {
    const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed'));
    await expect(call(offline)).rejects.toMatchObject({ kind: 'offline' });

    const hanging: typeof fetch = (_url, init) =>
      new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    await expect(
      callModel({ apiKey: 'k', model: model('a:free'), messages: [], fetchFn: hanging, timeoutMs: 5 }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('analyzePassage', () => {
  let db: StudyDb;
  const models = [model('a:free'), model('b:free')];
  const good = () => reply(JSON.stringify(result()));

  beforeEach(async () => {
    db = await newDb();
  });

  it('saves the study and its words', async () => {
    const study = await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn: fetchSequence(good) });
    expect(study.servedBy).toBe('served/model');
    expect((await db.listWords()).map((w) => w.root)).toEqual([normalizeBangla('যাওয়া')]);
  });

  it('does not call the model twice for one passage', async () => {
    const fetchFn = fetchSequence(good);
    await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn });
    await analyzePassage({ text: `  ${PASSAGE}\n`, apiKey: 'k', models, db, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('finds a result saved by a fallback model', async () => {
    const fetchFn = fetchSequence(() => failure(502, 'down'), good);
    await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn });
    await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('calls again when forced, and keeps results per model', async () => {
    const fetchFn = fetchSequence(good, good);
    await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn });
    await analyzePassage({ text: PASSAGE, apiKey: 'k', models: [models[1]], db, fetchFn, force: true });
    expect(await db.listStudies()).toHaveLength(2);
  });

  it('moves to a different model after bad output', async () => {
    const fetchFn = fetchSequence(() => reply('not json'), good);
    const requested: string[] = [];
    const study = await analyzePassage({
      text: PASSAGE,
      apiKey: 'k',
      models,
      db,
      fetchFn,
      onRequest: (m) => requested.push(m.id),
    });
    expect(requested).toEqual(['a:free', 'b:free']);
    expect(study.model).toBe('b:free');
  });

  it('keeps the reason for every failed request', async () => {
    const fetchFn = fetchSequence(() => reply('not json'), () => failure(429, 'busy'));
    const error = await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn }).catch((e) => e);
    expect(error).toBeInstanceOf(AnalysisFailed);
    expect(error.attempts).toEqual([
      { model: 'a:free', problem: 'The response had no JSON object.', preview: 'not json' },
      { model: 'b:free', problem: 'busy', preview: undefined },
    ]);
  });

  it('moves straight to the next model when one is rate limited', async () => {
    const fetchFn = fetchSequence(() => failure(429, 'busy'), good);
    const study = await analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn });
    expect(study.model).toBe('b:free');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('never spends more than the request cap', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => reply('bad'));
    const many = ['a', 'b', 'c', 'd'].map((id) => model(`${id}:free`));
    await expect(analyzePassage({ text: PASSAGE, apiKey: 'k', models: many, db, fetchFn })).rejects.toBeInstanceOf(
      AnalysisFailed,
    );
    expect(fetchFn).toHaveBeenCalledTimes(MAX_REQUESTS_PER_PASSAGE);
  });

  it.each([
    [401, 'bad key', 'auth'],
    [402, 'negative balance', 'payment'],
    [429, 'free-models-per-day', 'daily_limit'],
  ])('stops at once on %i', async (status, message, kind) => {
    const fetchFn = fetchSequence(() => failure(status, message));
    await expect(analyzePassage({ text: PASSAGE, apiKey: 'k', models, db, fetchFn })).rejects.toMatchObject({ kind });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('changes the cache key with the model', async () => {
    expect(await studyId(PASSAGE, 'a:free')).not.toBe(await studyId(PASSAGE, 'b:free'));
  });
});

describe('words', () => {
  it('counts a passage once and groups forms by root', async () => {
    const db = await newDb();
    const save = (id: string, passageHash: string, word: string) =>
      db.saveStudy({
        id,
        passageHash,
        text: PASSAGE,
        source: {},
        model: 'a:free',
        servedBy: 'a',
        promptVersion: 1,
        createdAt: 1,
        changedAt: 1,
        result: result({ cards: [card({ word_in_text: word })] }),
      });
    await save('1', 'p1', 'গিয়েছিলাম');
    await save('2', 'p1', 'গিয়েছিলাম');
    await save('3', 'p2', 'যাবো');
    const words = await db.listWords();
    expect(words).toHaveLength(1);
    expect(words[0].sources).toEqual(['p1', 'p2']);
  });

  it('keeps a known word known after a restore', async () => {
    const db = await newDb();
    const word: Word = {
      root: 'ক',
      status: 'known',
      card: card(),
      sources: ['p1'],
      firstSeen: 1,
      lastSeen: 1,
      changedAt: 1,
    };
    await db.merge({ studies: [], words: [word] });
    await db.merge({ studies: [], words: [{ ...word, status: 'learning', sources: ['p2'], lastSeen: 5 }] });
    const [merged] = await db.listWords();
    expect(merged.status).toBe('known');
    expect(merged.sources).toEqual(['p1', 'p2']);
    expect(merged.lastSeen).toBe(5);
  });
});

describe('backup', () => {
  it('round-trips data and rejects other files', () => {
    const data = { studies: [], words: [] };
    expect(parseBackup(toBackupJson(data))).toEqual(data);
    expect(() => parseBackup('{}')).toThrow('not a Bangla Study backup');
    expect(() => parseBackup('nonsense')).toThrow('not a Bangla Study backup');
  });
});

describe('auth', () => {
  it('builds a verifiable S256 challenge', async () => {
    const pkce = await createPkce();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pkce.verifier));
    expect(pkce.challenge).toBe(Buffer.from(hash).toString('base64url'));
  });

  it('adds the callback for redirects and leaves it out for code sign-in', async () => {
    const pkce = await createPkce();
    const redirect = new URL(buildAuthUrl(pkce, 'https://id.chromiumapp.org/'));
    expect(redirect.searchParams.get('callback_url')).toBe('https://id.chromiumapp.org/');
    expect(redirect.searchParams.get('code_challenge_method')).toBe('S256');
    expect(new URL(buildAuthUrl(pkce)).searchParams.has('callback_url')).toBe(false);
  });

  it('rejects a redirect with the wrong state', () => {
    expect(codeFromRedirect('https://x/?code=abc&state=s', 's')).toBe('abc');
    expect(() => codeFromRedirect('https://x/?code=abc&state=other', 's')).toThrow('did not match');
    expect(() => codeFromRedirect('https://x/?state=s', 's')).toThrow('did not return');
  });

  it('exchanges a pasted code, trimming spaces', async () => {
    const fetchFn = fetchSequence(() => new Response(JSON.stringify({ key: 'sk-or-1' })));
    expect(await exchangeCode(' abc\n', 'verifier', fetchFn)).toBe('sk-or-1');
    expect(JSON.parse(fetchFn.mock.calls[0][1]!.body as string)).toEqual({
      code: 'abc',
      code_verifier: 'verifier',
      code_challenge_method: 'S256',
    });
  });
});

describe('anki export', () => {
  it('writes headers Anki reads and one row per card', () => {
    const lines = toTsv([card()]).trimEnd().split('\n');
    expect(lines.slice(0, 5)).toEqual([
      '#separator:Tab',
      '#html:true',
      '#notetype:Basic',
      '#deck column:1',
      '#tags column:4',
    ]);
    expect(lines[5].split('\t')).toHaveLength(4);
  });

  it('keeps tabs, new lines and quotes from breaking a row', () => {
    const lines = toTsv([card({ meaning: 'a\tb\nc "d"' })]).trimEnd().split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[5].split('\t')).toHaveLength(4);
  });

  it('escapes HTML from model output', () => {
    expect(cardBack(card({ meaning: '<img src=x onerror=alert(1)>' }))).not.toContain('<img');
  });

  const word: Word = {
    root: 'যাওয়া',
    status: 'learning',
    card: card(),
    sources: [],
    firstSeen: 1,
    lastSeen: 1,
    changedAt: 1,
  };

  const fakeAnki = (results: Record<string, unknown>) => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (_url, init) => {
      const { action } = JSON.parse(init!.body as string);
      calls.push(action);
      return new Response(JSON.stringify({ result: results[action] ?? null, error: null }));
    };
    return { calls, fetchFn };
  };

  it('creates the note type once and skips duplicates', async () => {
    const { calls, fetchFn } = fakeAnki({
      requestPermission: { permission: 'granted' },
      modelNames: ['Basic'],
      canAddNotes: [true, false],
    });
    const second = { ...word, root: 'অন্য' };
    expect(await pushToAnki([word, second], fetchFn)).toEqual({ added: [word.root], skipped: ['অন্য'] });
    expect(calls).toEqual(['requestPermission', 'createDeck', 'modelNames', 'createModel', 'canAddNotes', 'addNotes']);
  });

  it('stops when Anki refuses permission', async () => {
    const { calls, fetchFn } = fakeAnki({ requestPermission: { permission: 'denied' } });
    await expect(pushToAnki([word], fetchFn)).rejects.toMatchObject({ kind: 'denied' });
    expect(calls).toEqual(['requestPermission']);
  });

  it('reports when Anki is closed', async () => {
    const closed = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed'));
    await expect(pushToAnki([word], closed)).rejects.toBeInstanceOf(AnkiError);
  });
});

describe('shared text', () => {
  it('separates a quoted selection from its link', () => {
    expect(parseShared({ text: '"আমি পড়ি"\nhttps://example.com/a?b=1#:~:text=x', title: 'Story', url: '' })).toEqual({
      text: 'আমি পড়ি',
      url: 'https://example.com/a?b=1',
      title: 'Story',
    });
  });

  it('reads the url field when a browser fills it', () => {
    expect(parseShared({ text: 'আমি পড়ি', url: 'https://example.com/' })?.url).toBe('https://example.com/');
  });

  it('falls back to the title and ignores an empty share', () => {
    expect(parseShared({ title: 'আমি পড়ি', text: 'https://example.com/' })).toEqual({
      text: 'আমি পড়ি',
      url: 'https://example.com/',
    });
    expect(parseShared({})).toBeNull();
  });
});
