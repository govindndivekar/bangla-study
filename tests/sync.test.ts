import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { StudyDb, type SyncRecord, type SyncTable } from '../src/core/db';
import { type PulledRecord, type RemoteStore, type SyncPositions, syncOnce } from '../src/core/sync';
import type { Card, Study, Word } from '../src/core/types';

const card = (word: string): Card => ({
  word_in_text: word,
  root_word: word,
  banglish: 'b',
  meaning: 'm',
  source_sentence: 's',
  example_bangla: 'e',
  example_banglish: 'e',
  example_english: 'e',
});

const study = (id: string, passageHash: string, words: string[]): Study => ({
  id,
  passageHash,
  text: 'পড়া',
  source: {},
  model: 'a:free',
  servedBy: 'a',
  promptVersion: 1,
  createdAt: 1,
  changedAt: 1,
  result: { simple_bangla: 's', banglish: 'b', english: 'e', cards: words.map(card), questions: [] },
});

/** Behaves like the Supabase tables, including the rule that an older change is ignored. */
class FakeRemote implements RemoteStore {
  rows = new Map<string, PulledRecord>();
  clock = 1_000_000;
  failNextPush = false;

  async pull(table: SyncTable, since: string | null, offset: number, limit: number) {
    return [...this.rows.entries()]
      .filter(([key, row]) => key.startsWith(`${table}:`) && (!since || row.syncedAt >= since))
      .map(([, row]) => row)
      .sort((a, b) => a.syncedAt.localeCompare(b.syncedAt))
      .slice(offset, offset + limit);
  }

  async push(table: SyncTable, records: SyncRecord[]) {
    if (this.failNextPush) {
      this.failNextPush = false;
      throw new Error('offline');
    }
    for (const record of records) {
      const key = `${table}:${record.id}`;
      const existing = this.rows.get(key);
      if (existing && record.changedAt < existing.changedAt) continue;
      this.clock += 60_000;
      this.rows.set(key, { ...record, syncedAt: new Date(this.clock).toISOString() });
    }
  }
}

const positions = (): SyncPositions => {
  const values = new Map<SyncTable, string>();
  return { get: async (table) => values.get(table) ?? null, set: async (table, value) => void values.set(table, value) };
};

let count = 0;
const device = async () => ({ db: await StudyDb.open(`sync-${(count += 1)}`), positions: positions() });

const wordIn = async (db: StudyDb, root: string): Promise<Word> => (await db.listWords()).find((w) => w.root === root)!;

describe('sync', () => {
  it('copies a study and its words to a second device', async () => {
    const remote = new FakeRemote();
    const [laptop, phone] = [await device(), await device()];
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']));

    expect(await syncOnce(laptop.db, remote, laptop.positions)).toEqual({ pulled: 0, pushed: 2 });
    expect(await laptop.db.pendingCount()).toBe(0);
    await syncOnce(phone.db, remote, phone.positions);

    expect((await phone.db.listStudies()).map((s) => s.id)).toEqual(['s1']);
    expect((await phone.db.listWords()).map((w) => w.root)).toEqual(['করা']);
  });

  it('leaves nothing to upload on a repeat run', async () => {
    const remote = new FakeRemote();
    const laptop = await device();
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']));
    await syncOnce(laptop.db, remote, laptop.positions);
    expect((await syncOnce(laptop.db, remote, laptop.positions)).pushed).toBe(0);
  });

  it('keeps changes queued when the upload fails, then sends them', async () => {
    const remote = new FakeRemote();
    const phone = await device();
    await phone.db.saveStudy(study('s1', 'p1', ['করা']));
    remote.failNextPush = true;
    await expect(syncOnce(phone.db, remote, phone.positions)).rejects.toThrow('offline');
    expect(await phone.db.pendingCount()).toBe(2);
    expect((await syncOnce(phone.db, remote, phone.positions)).pushed).toBe(2);
  });

  it('lets the newest status win in either direction', async () => {
    const remote = new FakeRemote();
    const [laptop, phone] = [await device(), await device()];
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']), 100);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);

    await phone.db.setWordStatus('করা', 'known', 200);
    await syncOnce(phone.db, remote, phone.positions);
    await syncOnce(laptop.db, remote, laptop.positions);
    expect((await wordIn(laptop.db, 'করা')).status).toBe('known');

    await laptop.db.setWordStatus('করা', 'learning', 300);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);
    expect((await wordIn(phone.db, 'করা')).status).toBe('learning');
  });

  it('adds up word history from two devices that were offline', async () => {
    const remote = new FakeRemote();
    const [laptop, phone] = [await device(), await device()];
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']), 100);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);

    await laptop.db.saveStudy(study('s2', 'p2', ['করা']), 200);
    await phone.db.saveStudy(study('s3', 'p3', ['করা']), 300);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);
    await syncOnce(laptop.db, remote, laptop.positions);

    for (const { db } of [laptop, phone]) {
      expect((await wordIn(db, 'করা')).sources.sort()).toEqual(['p1', 'p2', 'p3']);
    }
  });

  it('removes a deleted passage everywhere and sends no passage text', async () => {
    const remote = new FakeRemote();
    const [laptop, phone] = [await device(), await device()];
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']), 100);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);

    await phone.db.deleteStudy('s1', 200);
    await syncOnce(phone.db, remote, phone.positions);
    await syncOnce(laptop.db, remote, laptop.positions);

    expect(await laptop.db.listStudies()).toEqual([]);
    expect(await laptop.db.getStudy('s1')).toBeUndefined();
    expect(remote.rows.get('studies:s1')?.data).toEqual({});
  });

  it('brings a deleted passage back if it is studied again later', async () => {
    const remote = new FakeRemote();
    const [laptop, phone] = [await device(), await device()];
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']), 100);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);
    await phone.db.deleteStudy('s1', 200);
    await syncOnce(phone.db, remote, phone.positions);
    await syncOnce(laptop.db, remote, laptop.positions);

    await laptop.db.saveStudy(study('s1', 'p1', ['করা']), 300);
    await syncOnce(laptop.db, remote, laptop.positions);
    await syncOnce(phone.db, remote, phone.positions);
    expect((await phone.db.listStudies()).map((s) => s.text)).toEqual(['পড়া']);
  });

  it('uploads existing data on the first sign-in', async () => {
    const remote = new FakeRemote();
    const laptop = await device();
    await laptop.db.saveStudy(study('s1', 'p1', ['করা']));
    await laptop.db.confirmUploaded(await laptop.db.readOutbox(10));
    await laptop.db.queueEverything();
    expect((await syncOnce(laptop.db, remote, laptop.positions)).pushed).toBe(2);
  });

  it('pages through more records than fit in one download', async () => {
    const remote = new FakeRemote();
    for (let i = 0; i < 520; i += 1) {
      remote.clock += 1000;
      const root = `শব্দ${i}`;
      const word: Word = { root, status: 'learning', card: card(root), sources: ['p'], firstSeen: 1, lastSeen: 1, changedAt: 1 };
      remote.rows.set(`words:${root}`, {
        id: root,
        data: word,
        changedAt: 1,
        deletedAt: null,
        syncedAt: new Date(remote.clock).toISOString(),
      });
    }
    const phone = await device();
    expect((await syncOnce(phone.db, remote, phone.positions)).pulled).toBe(520);
  });

  it('ignores a damaged row instead of failing', async () => {
    const remote = new FakeRemote();
    remote.rows.set('words:x', { id: 'x', data: {}, changedAt: 1, deletedAt: null, syncedAt: '2026-11-05T00:00:00.000Z' });
    const phone = await device();
    expect((await syncOnce(phone.db, remote, phone.positions)).pulled).toBe(0);
    expect(await phone.db.listWords()).toEqual([]);
  });
});

describe('database upgrade', () => {
  it('keeps version 1 data and queues nothing until sign-in', async () => {
    const name = 'upgrade-test';
    const old = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('studies', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        db.createObjectStore('words', { keyPath: 'root' }).createIndex('lastSeen', 'lastSeen');
      },
    });
    const { changedAt: _study, ...oldStudy } = study('s1', 'p1', ['করা']);
    await old.put('studies', { ...oldStudy, createdAt: 50 });
    await old.put('words', { root: 'করা', status: 'known', card: card('করা'), sources: ['p1'], firstSeen: 50, lastSeen: 70 });
    old.close();

    const db = await StudyDb.open(name);
    expect((await db.listStudies())[0].changedAt).toBe(50);
    const [word] = await db.listWords();
    expect(word).toMatchObject({ status: 'known', changedAt: 70 });
    expect(await db.pendingCount()).toBe(0);
  });
});
