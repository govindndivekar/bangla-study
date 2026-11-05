import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SyncRecord, SyncTable } from './db';
import type { Platform } from './platform';
import type { PulledRecord, RemoteStore } from './sync';

// The publishable key is meant for client code. Row-level security in supabase/schema.sql protects the data.
export const SUPABASE_URL = 'https://szhchmefwuwaueqypfpl.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_IWal3hJMMFc6nILa2puDOA_n7y9ly6d';

const KEY_COLUMN: Record<SyncTable, string> = { studies: 'id', words: 'root' };

export interface OnlineUser {
  id: string;
  email: string;
}

export interface OnlineAccount {
  currentUser(): Promise<OnlineUser | null>;
  signIn(email: string, password: string): Promise<OnlineUser>;
  signOut(): Promise<void>;
  remoteFor(user: OnlineUser): RemoteStore;
}

export class OnlineError extends Error {
  constructor(
    readonly kind: 'wrong_details' | 'unreachable' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());

function remoteStore(client: SupabaseClient, user: OnlineUser): RemoteStore {
  return {
    async pull(table, since, offset, limit) {
      const key = KEY_COLUMN[table];
      let query = client.from(table).select(`${key}, data, changed_at, deleted_at, synced_at`);
      if (since) query = query.gte('synced_at', since);
      const { data, error } = await query
        .order('synced_at', { ascending: true })
        .order(key, { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) throw new OnlineError('unreachable', error.message);
      return (data as unknown as Record<string, string | null>[]).map(
        (row): PulledRecord => ({
          id: row[key] as string,
          data: row.data,
          changedAt: new Date(row.changed_at as string).getTime(),
          deletedAt: row.deleted_at ? new Date(row.deleted_at).getTime() : null,
          syncedAt: row.synced_at as string,
        }),
      );
    },

    async push(table, records: SyncRecord[]) {
      const key = KEY_COLUMN[table];
      const rows = records.map((record) => ({
        user_id: user.id,
        [key]: record.id,
        data: record.data,
        changed_at: iso(record.changedAt),
        deleted_at: iso(record.deletedAt),
      }));
      const { error } = await client.from(table).upsert(rows, { onConflict: `user_id,${key}` });
      if (error) throw new OnlineError('unreachable', error.message);
    },
  };
}

export function createOnlineAccount(platform: Pick<Platform, 'get' | 'set' | 'remove'>): OnlineAccount {
  const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage: {
        getItem: async (key) => (await platform.get<string>(key)) ?? null,
        setItem: (key, value) => platform.set(key, value),
        removeItem: (key) => platform.remove(key),
      },
    },
  });

  return {
    async currentUser() {
      const { data } = await client.auth.getSession();
      const user = data.session?.user;
      return user ? { id: user.id, email: user.email ?? '' } : null;
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        if (error.status === 400) throw new OnlineError('wrong_details', 'That email or password is not correct.');
        throw new OnlineError('unreachable', "Can't reach online storage. Check your connection and try again.");
      }
      return { id: data.user.id, email: data.user.email ?? email };
    },
    async signOut() {
      await client.auth.signOut({ scope: 'local' });
    },
    remoteFor: (user) => remoteStore(client, user),
  };
}
