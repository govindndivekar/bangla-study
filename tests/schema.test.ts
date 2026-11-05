import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const SCHEMA = readFileSync('supabase/schema.sql', 'utf8');
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';

// A small stand-in for the parts of Supabase that the schema depends on.
const SUPABASE_STUB = `
  create role anon;
  create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  insert into auth.users values ('${A}'), ('${B}');
`;

let db: PGlite;

const asUser = async (uid: string, sql: string) => {
  await db.exec(`reset role; select set_config('test.uid', '${uid}', false); set role authenticated;`);
  try {
    return await db.query<Record<string, unknown>>(sql);
  } finally {
    await db.exec('reset role;');
  }
};

const addWord = (root: string, data: string, changedAt: string) => `
  insert into public.words (root, data, changed_at)
  values ('${root}', '${data}', '${changedAt}')
  on conflict (user_id, root) do update set data = excluded.data, changed_at = excluded.changed_at`;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await db.exec(SCHEMA);
});

describe('database setup', () => {
  it('can run a second time', async () => {
    await expect(db.exec(SCHEMA)).resolves.toBeDefined();
  });

  it('fills in the owner and keeps each user to their own rows', async () => {
    await asUser(A, addWord('করা', '{"status":"learning"}', '2026-11-05T10:00:00Z'));
    expect((await asUser(A, 'select root, user_id from public.words')).rows).toEqual([{ root: 'করা', user_id: A }]);
    expect((await asUser(B, 'select * from public.words')).rows).toEqual([]);
  });

  it("refuses rows written for someone else, and changes to another user's rows", async () => {
    await expect(
      asUser(B, `insert into public.words (user_id, root, data, changed_at) values ('${A}', 'x', '{}', now())`),
    ).rejects.toThrow(/row-level security/);
    const update = await asUser(B, `update public.words set data = '{"hacked":true}' where root = 'করা' returning *`);
    expect(update.rows).toEqual([]);
  });

  it('keeps the newest change when an older device syncs late', async () => {
    await asUser(A, addWord('যাওয়া', '{"status":"known"}', '2026-11-05T12:00:00Z'));
    await asUser(A, addWord('যাওয়া', '{"status":"learning"}', '2026-11-05T11:00:00Z'));
    const { rows } = await asUser(A, `select data from public.words where root = 'যাওয়া'`);
    expect(rows[0].data).toEqual({ status: 'known' });
  });

  it('moves the sync time forward on every accepted change', async () => {
    const read = async () =>
      (await asUser(A, `select synced_at from public.words where root = 'করা'`)).rows[0].synced_at as Date;
    const before = await read();
    await new Promise((done) => setTimeout(done, 5));
    await asUser(A, addWord('করা', '{"status":"known"}', '2026-11-05T13:00:00Z'));
    expect((await read()).getTime()).toBeGreaterThan(before.getTime());
  });

  it('gives signed-out visitors no access, and nobody a hard delete', async () => {
    await db.exec('set role anon;');
    await expect(db.query('select * from public.words')).rejects.toThrow(/permission denied/);
    await db.exec('reset role;');
    await expect(asUser(A, 'delete from public.words')).rejects.toThrow(/permission denied/);
  });

  it('protects both tables the same way', async () => {
    const { rows } = await db.query<{ tablename: string; rowsecurity: boolean }>(
      `select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename`,
    );
    expect(rows).toEqual([
      { tablename: 'studies', rowsecurity: true },
      { tablename: 'words', rowsecurity: true },
    ]);
  });
});
