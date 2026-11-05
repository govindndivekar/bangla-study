import { type DBSchema, type IDBPDatabase, type IDBPTransaction, openDB, type StoreNames } from 'idb';
import { normalizeBangla } from './text';
import type { Study, Word, WordStatus } from './types';

export type SyncTable = 'studies' | 'words';

export interface OutboxItem {
  key: string;
  table: SyncTable;
  id: string;
}

interface Schema extends DBSchema {
  studies: { key: string; value: Study; indexes: { createdAt: number } };
  words: { key: string; value: Word; indexes: { lastSeen: number } };
  outbox: { key: string; value: OutboxItem };
}

export interface BackupData {
  studies: Study[];
  words: Word[];
}

/** One record as it travels to or from the online copy. */
export interface SyncRecord {
  id: string;
  data: unknown;
  changedAt: number;
  deletedAt: number | null;
}

type WriteTx = IDBPTransaction<Schema, StoreNames<Schema>[], 'readwrite'>;

const queue = (tx: WriteTx, table: SyncTable, id: string) =>
  tx.objectStore('outbox').put({ key: `${table}:${id}`, table, id });

/** Combines two copies of a word. The newest change sets its status, and its history adds up. */
export function mergeWords(a: Word, b: Word): Word {
  const newer = a.changedAt >= b.changedAt ? a : b;
  return {
    ...newer,
    sources: [...new Set([...a.sources, ...b.sources])],
    firstSeen: Math.min(a.firstSeen, b.firstSeen),
    lastSeen: Math.max(a.lastSeen, b.lastSeen),
    exportedAt: a.exportedAt ?? b.exportedAt,
  };
}

export class StudyDb {
  private constructor(private readonly db: IDBPDatabase<Schema>) {}

  static async open(name = 'bangla-study'): Promise<StudyDb> {
    const db = await openDB<Schema>(name, 2, {
      async upgrade(database, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          database.createObjectStore('studies', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
          database.createObjectStore('words', { keyPath: 'root' }).createIndex('lastSeen', 'lastSeen');
        }
        if (oldVersion < 2) {
          database.createObjectStore('outbox', { keyPath: 'key' });
          if (oldVersion === 1) {
            for (const study of await tx.objectStore('studies').getAll()) {
              await tx.objectStore('studies').put({ ...study, changedAt: study.createdAt });
            }
            for (const word of await tx.objectStore('words').getAll()) {
              await tx.objectStore('words').put({ ...word, changedAt: word.lastSeen });
            }
          }
        }
      },
    });
    return new StudyDb(db);
  }

  async getStudy(id: string): Promise<Study | undefined> {
    const study = await this.db.get('studies', id);
    return study?.deletedAt ? undefined : study;
  }

  async listStudies(): Promise<Study[]> {
    const studies = await this.db.getAllFromIndex('studies', 'createdAt');
    return studies.filter((study) => !study.deletedAt).reverse();
  }

  async listWords(): Promise<Word[]> {
    return (await this.db.getAllFromIndex('words', 'lastSeen')).reverse();
  }

  /** Clears the passage now and leaves an empty record, so other devices delete their copy too. */
  async deleteStudy(id: string, now = Date.now()): Promise<void> {
    const tx = this.db.transaction(['studies', 'outbox'], 'readwrite');
    const study = await tx.objectStore('studies').get(id);
    if (study) {
      await tx.objectStore('studies').put({
        ...study,
        text: '',
        source: {},
        result: { simple_bangla: '', banglish: '', english: '', cards: [], questions: [] },
        changedAt: now,
        deletedAt: now,
      });
      await queue(tx as unknown as WriteTx, 'studies', id);
    }
    await tx.done;
  }

  /** Saves the study and updates its words together, so they cannot drift apart. */
  async saveStudy(study: Study, now = Date.now()): Promise<void> {
    const tx = this.db.transaction(['studies', 'words', 'outbox'], 'readwrite');
    const words = tx.objectStore('words');
    await tx.objectStore('studies').put({ ...study, changedAt: now });
    await queue(tx, 'studies', study.id);
    for (const card of study.result.cards) {
      const root = normalizeBangla(card.root_word);
      const existing = await words.get(root);
      if (!existing) {
        await words.put({
          root,
          status: 'learning',
          card,
          sources: [study.passageHash],
          firstSeen: study.createdAt,
          lastSeen: study.createdAt,
          changedAt: now,
        });
        await queue(tx, 'words', root);
      } else if (!existing.sources.includes(study.passageHash)) {
        await words.put({
          ...existing,
          sources: [...existing.sources, study.passageHash],
          lastSeen: study.createdAt,
          changedAt: now,
        });
        await queue(tx, 'words', root);
      }
    }
    await tx.done;
  }

  async setWordStatus(root: string, status: WordStatus, now = Date.now()): Promise<void> {
    const tx = this.db.transaction(['words', 'outbox'], 'readwrite');
    const word = await tx.objectStore('words').get(root);
    if (word) {
      await tx.objectStore('words').put({ ...word, status, changedAt: now });
      await queue(tx as unknown as WriteTx, 'words', root);
    }
    await tx.done;
  }

  async markExported(roots: string[], at: number): Promise<void> {
    const tx = this.db.transaction(['words', 'outbox'], 'readwrite');
    for (const root of roots) {
      const word = await tx.objectStore('words').get(root);
      if (word) {
        await tx.objectStore('words').put({ ...word, exportedAt: at, changedAt: at });
        await queue(tx as unknown as WriteTx, 'words', root);
      }
    }
    await tx.done;
  }

  async exportAll(): Promise<BackupData> {
    return { studies: await this.listStudies(), words: await this.listWords() };
  }

  /** Adds a backup to what is here. A word stays known if either copy says so. */
  async merge(data: BackupData, now = Date.now()): Promise<void> {
    const tx = this.db.transaction(['studies', 'words', 'outbox'], 'readwrite');
    const studies = tx.objectStore('studies');
    const words = tx.objectStore('words');
    for (const study of data.studies) {
      if (!(await studies.get(study.id))) {
        await studies.put({ ...study, changedAt: now });
        await queue(tx, 'studies', study.id);
      }
    }
    for (const word of data.words) {
      const existing = await words.get(word.root);
      const merged: Word = existing
        ? {
            ...existing,
            status: existing.status === 'known' || word.status === 'known' ? 'known' : 'learning',
            sources: [...new Set([...existing.sources, ...word.sources])],
            firstSeen: Math.min(existing.firstSeen, word.firstSeen),
            lastSeen: Math.max(existing.lastSeen, word.lastSeen),
            exportedAt: existing.exportedAt ?? word.exportedAt,
            changedAt: now,
          }
        : { ...word, changedAt: now };
      await words.put(merged);
      await queue(tx, 'words', word.root);
    }
    await tx.done;
  }

  /** Queues every record, for the first upload from a device that already has data. */
  async queueEverything(): Promise<void> {
    const tx = this.db.transaction(['studies', 'words', 'outbox'], 'readwrite');
    for (const id of await tx.objectStore('studies').getAllKeys()) await queue(tx, 'studies', id);
    for (const id of await tx.objectStore('words').getAllKeys()) await queue(tx, 'words', id);
    await tx.done;
  }

  pendingCount(): Promise<number> {
    return this.db.count('outbox');
  }

  /** Reads what is waiting to upload, in its current state. */
  async readOutbox(limit: number): Promise<{ item: OutboxItem; record: SyncRecord }[]> {
    const items = await this.db.getAll('outbox', undefined, limit);
    const ready: { item: OutboxItem; record: SyncRecord }[] = [];
    for (const item of items) {
      const record = await this.toRecord(item);
      if (record) ready.push({ item, record });
      else await this.db.delete('outbox', item.key);
    }
    return ready;
  }

  private async toRecord({ table, id }: OutboxItem): Promise<SyncRecord | null> {
    if (table === 'studies') {
      const study = await this.db.get('studies', id);
      if (!study) return null;
      return {
        id,
        data: study.deletedAt ? {} : study,
        changedAt: study.changedAt,
        deletedAt: study.deletedAt ?? null,
      };
    }
    const word = await this.db.get('words', id);
    return word ? { id, data: word, changedAt: word.changedAt, deletedAt: null } : null;
  }

  /** Clears uploaded items, unless the record changed again during the upload. */
  async confirmUploaded(uploads: { item: OutboxItem; record: SyncRecord }[]): Promise<void> {
    const tx = this.db.transaction(['studies', 'words', 'outbox'], 'readwrite');
    for (const { item, record } of uploads) {
      const current = await tx.objectStore(item.table).get(item.id);
      if (!current || current.changedAt === record.changedAt) await tx.objectStore('outbox').delete(item.key);
    }
    await tx.done;
  }

  /** Applies a record from another device. Returns true when something here changed. */
  async applyRemote(table: SyncTable, remote: SyncRecord): Promise<boolean> {
    const tx = this.db.transaction(['studies', 'words', 'outbox'], 'readwrite');
    const changed = table === 'studies' ? await applyStudy(tx, remote) : await applyWord(tx, remote);
    await tx.done;
    return changed;
  }
}

async function applyStudy(tx: WriteTx, remote: SyncRecord): Promise<boolean> {
  const studies = tx.objectStore('studies');
  const local = await studies.get(remote.id);
  if (local && local.changedAt >= remote.changedAt) return false;

  if (remote.deletedAt !== null) {
    await studies.put({
      ...(local ?? ({ id: remote.id, createdAt: remote.changedAt, text: '' } as Study)),
      text: '',
      source: {},
      result: { simple_bangla: '', banglish: '', english: '', cards: [], questions: [] },
      changedAt: remote.changedAt,
      deletedAt: remote.deletedAt,
    });
  } else {
    const study = remote.data as Partial<Study>;
    if (study?.id !== remote.id || !study.result) return false;
    await studies.put({ ...(study as Study), changedAt: remote.changedAt, deletedAt: undefined });
  }
  await tx.objectStore('outbox').delete(`studies:${remote.id}`);
  return true;
}

async function applyWord(tx: WriteTx, remote: SyncRecord): Promise<boolean> {
  const word = remote.data as Partial<Word>;
  if (word?.root !== remote.id || !word.card) return false;
  const incoming = { ...(word as Word), changedAt: remote.changedAt };

  const words = tx.objectStore('words');
  const local = await words.get(remote.id);
  if (!local) {
    await words.put(incoming);
    return true;
  }
  const merged = mergeWords(local, incoming);
  if (JSON.stringify(merged) === JSON.stringify(local)) return false;
  await words.put(merged);

  // If this device still has an upload waiting, it now carries both devices' history.
  return true;
}
