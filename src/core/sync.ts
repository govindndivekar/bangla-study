import type { StudyDb, SyncRecord, SyncTable } from './db';

export interface PulledRecord extends SyncRecord {
  /** The server's time for this change, used as the download position. */
  syncedAt: string;
}

export interface RemoteStore {
  /** Returns records changed since the given time, oldest first. */
  pull(table: SyncTable, since: string | null, offset: number, limit: number): Promise<PulledRecord[]>;
  push(table: SyncTable, records: SyncRecord[]): Promise<void>;
}

export interface SyncPositions {
  get(table: SyncTable): Promise<string | null>;
  set(table: SyncTable, value: string): Promise<void>;
}

export interface SyncSummary {
  pulled: number;
  pushed: number;
}

const PAGE_SIZE = 500;
const PUSH_BATCH = 100;
/** A change can commit slightly after its timestamp, so each download looks back a little. Repeats are harmless. */
const OVERLAP_MS = 10_000;

const TABLES: SyncTable[] = ['studies', 'words'];

async function pullTable(db: StudyDb, remote: RemoteStore, positions: SyncPositions, table: SyncTable) {
  const saved = await positions.get(table);
  const since = saved ? new Date(new Date(saved).getTime() - OVERLAP_MS).toISOString() : null;
  let changed = 0;
  let latest = saved;

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await remote.pull(table, since, offset, PAGE_SIZE);
    for (const record of page) {
      if (await db.applyRemote(table, record)) changed += 1;
      if (!latest || record.syncedAt > latest) latest = record.syncedAt;
    }
    if (page.length < PAGE_SIZE) break;
  }
  if (latest && latest !== saved) await positions.set(table, latest);
  return changed;
}

async function pushOutbox(db: StudyDb, remote: RemoteStore) {
  let pushed = 0;
  for (;;) {
    const uploads = await db.readOutbox(PUSH_BATCH);
    if (uploads.length === 0) return pushed;
    for (const table of TABLES) {
      const records = uploads.filter(({ item }) => item.table === table).map(({ record }) => record);
      if (records.length > 0) await remote.push(table, records);
    }
    await db.confirmUploaded(uploads);
    pushed += uploads.length;
  }
}

/** Downloads first, so an upload carries anything another device added to the same word. */
export async function syncOnce(db: StudyDb, remote: RemoteStore, positions: SyncPositions): Promise<SyncSummary> {
  let pulled = 0;
  for (const table of TABLES) pulled += await pullTable(db, remote, positions, table);
  const pushed = await pushOutbox(db, remote);
  return { pulled, pushed };
}
