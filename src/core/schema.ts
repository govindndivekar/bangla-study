import { bengaliRatio, normalizeBangla } from './text';
import type { Card, Question, StudyResult } from './types';

const CARD_KEYS: (keyof Card)[] = [
  'word_in_text',
  'root_word',
  'banglish',
  'meaning',
  'source_sentence',
  'example_bangla',
  'example_banglish',
  'example_english',
];

const stringProps = (keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, { type: 'string' }]));

export const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['simple_bangla', 'banglish', 'english', 'cards', 'questions'],
  properties: {
    simple_bangla: { type: 'string' },
    banglish: { type: 'string' },
    english: { type: 'string' },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: CARD_KEYS,
        properties: stringProps(CARD_KEYS),
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'answer'],
        properties: stringProps(['question', 'answer']),
      },
    },
  },
} as const;

export class BadOutputError extends Error {}

/** Some models wrap JSON in code fences or a sentence even when told not to. */
export function parseJson(content: string): unknown {
  const answer = content.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start === -1 || end <= start) throw new BadOutputError('The response had no JSON object.');
  try {
    return JSON.parse(answer.slice(start, end + 1));
  } catch {
    throw new BadOutputError('The response was not valid JSON.');
  }
}

const text = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new BadOutputError(`${field} is missing.`);
  return value.trim();
};

/** Checks shape and content, then keeps only cards whose word is really in the passage. */
export function validateResult(raw: unknown, passage: string): StudyResult {
  if (typeof raw !== 'object' || raw === null) throw new BadOutputError('The response was not an object.');
  const r = raw as Record<string, unknown>;

  const simple_bangla = text(r.simple_bangla, 'simple_bangla');
  const banglish = text(r.banglish, 'banglish');
  const english = text(r.english, 'english');
  if (bengaliRatio(simple_bangla) < 0.5) throw new BadOutputError('simple_bangla was not in Bengali.');
  if (bengaliRatio(banglish) > 0.05) throw new BadOutputError('banglish contained Bengali script.');
  if (bengaliRatio(english) > 0.2) throw new BadOutputError('english contained Bengali script.');

  if (!Array.isArray(r.cards) || r.cards.length === 0) throw new BadOutputError('cards is empty.');
  if (!Array.isArray(r.questions) || r.questions.length === 0) throw new BadOutputError('questions is empty.');

  const normalizedPassage = normalizeBangla(passage);
  const seen = new Set<string>();
  const cards: Card[] = [];
  for (const item of r.cards) {
    if (typeof item !== 'object' || item === null) continue;
    const c = item as Record<string, unknown>;
    let card: Card;
    try {
      card = Object.fromEntries(CARD_KEYS.map((key) => [key, text(c[key], key)])) as unknown as Card;
    } catch {
      continue;
    }
    const root = normalizeBangla(card.root_word);
    if (!normalizedPassage.includes(normalizeBangla(card.word_in_text)) || seen.has(root)) continue;
    seen.add(root);
    cards.push(card);
  }
  if (cards.length === 0) throw new BadOutputError('No card matched a word in the passage.');

  const questions: Question[] = r.questions.map((item) => {
    const q = (item ?? {}) as Record<string, unknown>;
    return { question: text(q.question, 'question'), answer: text(q.answer, 'answer') };
  });

  return { simple_bangla, banglish, english, cards, questions };
}
