import { RESULT_SCHEMA } from './schema';
import type { ChatMessage, ModelInfo } from './types';

export const API_BASE = 'https://openrouter.ai/api/v1';
export const FREE_ROUTER = 'openrouter/free';
export const CALL_TIMEOUT_MS = 150_000;
/** Thinking counts against this limit too, so it must leave room for the whole answer. */
export const MAX_OUTPUT_TOKENS = 12_000;

export type ProviderErrorKind =
  | 'auth'
  | 'payment'
  | 'daily_limit'
  | 'rate_limit'
  | 'unavailable'
  | 'truncated'
  | 'timeout'
  | 'offline'
  | 'cancelled';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
  ) {
    super(message);
  }
}

/** The guard that keeps the app from ever spending credits. */
export function isFreeModelId(id: string): boolean {
  return id === FREE_ROUTER || id.endsWith(':free');
}

interface RawModel {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  supported_parameters?: string[];
  reasoning?: { mandatory?: boolean };
}

export function toFreeModels(raw: RawModel[]): ModelInfo[] {
  return raw
    .filter(
      (m) =>
        m.id.endsWith(':free') &&
        Number(m.pricing?.prompt) === 0 &&
        Number(m.pricing?.completion) === 0 &&
        (m.architecture?.input_modalities ?? ['text']).includes('text') &&
        (m.architecture?.output_modalities ?? ['text']).includes('text'),
    )
    .map((m) => ({
      id: m.id,
      name: (m.name ?? m.id).replace(/\s*\(free\)$/i, ''),
      contextLength: m.context_length ?? 0,
      structured: m.supported_parameters?.includes('structured_outputs') ?? false,
      jsonMode: m.supported_parameters?.includes('response_format') ?? false,
      temperature: m.supported_parameters?.includes('temperature') ?? false,
      reasoningOptional: (m.supported_parameters?.includes('reasoning') ?? false) && !m.reasoning?.mandatory,
    }))
    .sort(
      (a, b) =>
        Number(b.structured) - Number(a.structured) ||
        Number(b.reasoningOptional) - Number(a.reasoningOptional) ||
        Number(b.jsonMode) - Number(a.jsonMode) ||
        b.contextLength - a.contextLength,
    );
}

export async function fetchFreeModels(fetchFn: typeof fetch = fetch): Promise<ModelInfo[]> {
  const response = await fetchFn(`${API_BASE}/models`);
  if (!response.ok) throw new ProviderError('unavailable', `The model list returned ${response.status}.`);
  const body = (await response.json()) as { data?: RawModel[] };
  return toFreeModels(body.data ?? []);
}

/** The router has no parameter list, so it is called without format options. */
const routerModel: ModelInfo = {
  id: FREE_ROUTER,
  name: 'Free models router',
  contextLength: 0,
  structured: false,
  jsonMode: false,
  temperature: false,
  reasoningOptional: false,
};

/** Applies the saved order to the current list. Retired models drop out, new ones join at the end. */
export function resolveModels(available: ModelInfo[], savedOrder: string[]): ModelInfo[] {
  const byId = new Map(available.map((m) => [m.id, m]));
  const saved = savedOrder.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const rest = available.filter((m) => !savedOrder.includes(m.id));
  return [...saved, ...rest, routerModel];
}

function errorFor(status: number, message: string): ProviderError {
  if (status === 401 || status === 403) return new ProviderError('auth', message);
  if (status === 402) return new ProviderError('payment', message);
  if (status === 429) {
    const daily = /per[-\s]?day|daily/i.test(message);
    return new ProviderError(daily ? 'daily_limit' : 'rate_limit', message);
  }
  return new ProviderError('unavailable', message);
}

function requestBody(model: ModelInfo, messages: ChatMessage[]): Record<string, unknown> {
  const body: Record<string, unknown> = { model: model.id, messages, max_tokens: MAX_OUTPUT_TOKENS };
  if (model.temperature) body.temperature = 0.2;
  if (model.reasoningOptional) body.reasoning = { enabled: false };
  if (model.structured) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'bangla_study', strict: true, schema: RESULT_SCHEMA },
    };
    body.provider = { require_parameters: true };
  } else if (model.jsonMode) {
    body.response_format = { type: 'json_object' };
  }
  return body;
}

export interface CallOptions {
  apiKey: string;
  model: ModelInfo;
  messages: ChatMessage[];
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface ModelReply {
  content: string;
  servedBy: string;
}

export async function callModel(options: CallOptions): Promise<ModelReply> {
  const { apiKey, model, messages, signal, fetchFn = fetch, timeoutMs = CALL_TIMEOUT_MS } = options;
  if (!isFreeModelId(model.id)) throw new ProviderError('unavailable', `${model.id} is not a free model.`);

  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;
  let text: string;
  try {
    response = await fetchFn(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'Bangla Study',
      },
      body: JSON.stringify(requestBody(model, messages)),
      signal: combined,
    });
    text = await response.text();
  } catch {
    if (signal?.aborted) throw new ProviderError('cancelled', 'Cancelled.');
    if (timeout.aborted) throw new ProviderError('timeout', `${model.id} took too long.`);
    throw new ProviderError('offline', 'The request did not reach OpenRouter.');
  }

  let body: {
    error?: { code?: number; message?: string };
    model?: string;
    choices?: { message?: { content?: string | null }; finish_reason?: string }[];
    usage?: { completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
  };
  try {
    body = JSON.parse(text);
  } catch {
    throw new ProviderError('unavailable', `OpenRouter returned ${response.status} without JSON.`);
  }

  if (!response.ok || body.error) {
    throw errorFor(body.error?.code ?? response.status, body.error?.message ?? `Status ${response.status}.`);
  }

  const choice = body.choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason === 'length') {
    const used = body.usage?.completion_tokens ?? 'all';
    const thinking = body.usage?.completion_tokens_details?.reasoning_tokens;
    const split = thinking === undefined ? '' : `, ${thinking} of them on thinking`;
    throw new ProviderError('truncated', `Stopped at the token limit after ${used} tokens${split}.`);
  }
  if (!content) throw new ProviderError('unavailable', 'Finished without any answer text.');
  return { content, servedBy: body.model ?? model.id };
}
