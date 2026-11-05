import type { StudyDb } from './db';
import { callModel, ProviderError } from './openrouter';
import { buildMessages, PROMPT_VERSION } from './prompt';
import { BadOutputError, parseJson, validateResult } from './schema';
import { normalizeBangla, sha256Hex } from './text';
import type { ModelInfo, PassageSource, Study } from './types';

/** Free accounts have a small daily request limit, so one passage may spend at most this many. */
export const MAX_REQUESTS_PER_PASSAGE = 3;

export interface FailedAttempt {
  model: string;
  problem: string;
  /** The start of what the model wrote, when it wrote something unusable. */
  preview?: string;
}

export class AnalysisFailed extends Error {
  constructor(readonly attempts: FailedAttempt[]) {
    super('No free model returned a usable result.');
  }
}

export interface AnalyzeOptions {
  text: string;
  source?: PassageSource;
  apiKey: string;
  models: ModelInfo[];
  db: StudyDb;
  /** Skip saved results, for trying the passage on another model. */
  force?: boolean;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  now?: () => number;
  onRequest?: (model: ModelInfo, requestNumber: number) => void;
  onAttemptFailed?: (attempt: FailedAttempt) => void;
}

const STOP_KINDS = new Set(['auth', 'payment', 'daily_limit', 'cancelled', 'offline']);

export async function studyId(normalized: string, model: string): Promise<string> {
  return sha256Hex(`${normalized}\n${PROMPT_VERSION}\n${model}`);
}

export async function analyzePassage(options: AnalyzeOptions): Promise<Study> {
  const { text, source = {}, apiKey, models, db, force, signal, fetchFn, now = Date.now, onRequest, onAttemptFailed } =
    options;
  const normalized = normalizeBangla(text);

  if (!force) {
    for (const model of models) {
      const saved = await db.getStudy(await studyId(normalized, model.id));
      if (saved) return saved;
    }
  }

  const messages = buildMessages(text);
  const attempts: FailedAttempt[] = [];

  for (const model of models.slice(0, MAX_REQUESTS_PER_PASSAGE)) {
    onRequest?.(model, attempts.length + 1);
    let content: string | undefined;

    try {
      const reply = await callModel({ apiKey, model, messages, signal, fetchFn });
      content = reply.content;
      const result = validateResult(parseJson(content), text);
      const study: Study = {
        id: await studyId(normalized, model.id),
        passageHash: await sha256Hex(normalized),
        text: text.trim(),
        source,
        model: model.id,
        servedBy: reply.servedBy,
        promptVersion: PROMPT_VERSION,
        createdAt: now(),
        changedAt: now(),
        result,
      };
      await db.saveStudy(study);
      return study;
    } catch (error) {
      if (error instanceof ProviderError && STOP_KINDS.has(error.kind)) throw error;
      if (!(error instanceof BadOutputError || error instanceof ProviderError)) throw error;
      const attempt: FailedAttempt = { model: model.id, problem: error.message, preview: content?.slice(0, 300) };
      attempts.push(attempt);
      onAttemptFailed?.(attempt);
    }
  }
  throw new AnalysisFailed(attempts);
}
