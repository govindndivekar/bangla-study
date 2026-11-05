import type { BackupData } from './db';

const APP = 'bangla-study';

/** Holds studies and words only. The OpenRouter key is never included. */
export function toBackupJson(data: BackupData, now = Date.now()): string {
  return JSON.stringify({ app: APP, version: 1, exportedAt: now, ...data }, null, 2);
}

export function parseBackup(json: string): BackupData {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('This file is not a Bangla Study backup.');
  }
  const backup = value as { app?: string; version?: number; studies?: unknown; words?: unknown };
  if (backup?.app !== APP || !Array.isArray(backup.studies) || !Array.isArray(backup.words)) {
    throw new Error('This file is not a Bangla Study backup.');
  }
  if (backup.version !== 1) throw new Error('This backup was made by a newer version of Bangla Study.');
  return { studies: backup.studies, words: backup.words };
}
