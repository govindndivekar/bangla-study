import type { BrowserContext, Route } from '@playwright/test';

export const PASSAGE = 'আমি গতকাল বাজারে গিয়েছিলাম। সেখানে অনেক মানুষ ছিল। আমি মাছ আর সবজি কিনলাম।';

export const RESULT = {
  simple_bangla: 'লেখক গতকাল বাজারে গিয়েছিলেন। সেখানে অনেক লোক ছিল। তিনি মাছ ও সবজি কিনলেন।',
  banglish: 'ami gotokal bajare giyechhilam. sekhane onek manush chhilo. ami machh ar shobji kinlam.',
  english: 'I went to the market yesterday. There were many people there. I bought fish and vegetables.',
  cards: [
    {
      word_in_text: 'গিয়েছিলাম',
      root_word: 'যাওয়া',
      banglish: 'giyechhilam',
      meaning: 'went',
      source_sentence: 'আমি গতকাল বাজারে গিয়েছিলাম।',
      example_bangla: 'আমি স্কুলে গিয়েছিলাম।',
      example_banglish: 'ami school-e giyechhilam.',
      example_english: 'I went to school.',
    },
    {
      word_in_text: 'কিনলাম',
      root_word: 'কেনা',
      banglish: 'kinlam',
      meaning: 'bought',
      source_sentence: 'আমি মাছ আর সবজি কিনলাম।',
      example_bangla: 'আমি একটি বই কিনলাম।',
      example_banglish: 'ami ekti boi kinlam.',
      example_english: 'I bought a book.',
    },
  ],
  questions: [
    { question: '"কিনলাম" শব্দের অর্থ কী?', answer: 'কিনলাম মানে bought।' },
    { question: '"গতকাল" মানে কী?', answer: 'গতকাল মানে yesterday।' },
  ],
};

export const MODELS = {
  data: [
    {
      id: 'test/alpha:free',
      name: 'Alpha (free)',
      context_length: 1000,
      pricing: { prompt: '0', completion: '0' },
      supported_parameters: ['response_format', 'structured_outputs', 'temperature', 'reasoning'],
    },
    {
      id: 'test/beta:free',
      name: 'Beta (free)',
      context_length: 1000,
      pricing: { prompt: '0', completion: '0' },
      supported_parameters: ['response_format', 'structured_outputs'],
    },
    { id: 'test/paid', name: 'Paid', pricing: { prompt: '0.1', completion: '0.1' } },
  ],
};

const corsHeaders = (route: Route) => ({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
  'access-control-allow-headers': route.request().headers()['access-control-request-headers'] ?? '*',
  'access-control-expose-headers': '*',
});

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: corsHeaders(route),
    body: JSON.stringify(body),
  });

export const allowPreflight = (route: Route) =>
  route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: corsHeaders(route) }) : null;

type Row = Record<string, unknown>;

export interface FakeSupabase {
  rows: { studies: Map<string, Row>; words: Map<string, Row> };
  /** Makes every data request fail, as a paused project would. */
  down: boolean;
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const USER = { id: '00000000-0000-0000-0000-00000000000a', email: 'friend@example.com', aud: 'authenticated', role: 'authenticated' };

/** Stands in for Supabase Auth and the Data API, following the real request format. */
export async function fakeSupabase(context: BrowserContext, shared?: FakeSupabase): Promise<FakeSupabase> {
  const server = shared ?? { rows: { studies: new Map(), words: new Map() }, down: false };
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const accessToken = `${encode({ alg: 'HS256' })}.${encode({ sub: USER.id, exp: expiresAt, role: 'authenticated' })}.sig`;

  await context.route('https://szhchmefwuwaueqypfpl.supabase.co/**', async (route) => {
    const preflight = allowPreflight(route);
    if (preflight) return preflight;

    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname === '/auth/v1/token') {
      const { password } = request.postDataJSON();
      if (password !== 'right-password') {
        return json(route, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      }
      return json(route, {
        access_token: accessToken,
        refresh_token: 'refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: expiresAt,
        user: USER,
      });
    }

    if (server.down) return route.fulfill({ status: 503, headers: corsHeaders(route), body: 'Paused' });

    const table = url.pathname.replace('/rest/v1/', '') as keyof FakeSupabase['rows'];
    const key = table === 'studies' ? 'id' : 'root';
    if (request.headers().authorization !== `Bearer ${accessToken}`) return json(route, { message: 'Not signed in' }, 401);
    if (!request.headers().apikey?.startsWith('sb_publishable_')) return json(route, { message: 'No key' }, 401);

    if (request.method() === 'POST') {
      if (url.searchParams.get('on_conflict') !== `user_id,${key}`) return json(route, { message: 'Bad upsert' }, 400);
      for (const row of request.postDataJSON() as Row[]) {
        const id = row[key] as string;
        const existing = server.rows[table].get(id);
        if (existing && String(row.changed_at) < String(existing.changed_at)) continue;
        server.rows[table].set(id, { ...row, synced_at: new Date().toISOString() });
      }
      return route.fulfill({ status: 201, headers: corsHeaders(route) });
    }

    const since = url.searchParams.get('synced_at')?.replace('gte.', '');
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 1000);
    const rows = [...server.rows[table].values()]
      .filter((row) => !since || String(row.synced_at) >= since)
      .sort((a, b) => String(a.synced_at).localeCompare(String(b.synced_at)))
      .slice(offset, offset + limit);
    return json(route, rows);
  });

  return server;
}
