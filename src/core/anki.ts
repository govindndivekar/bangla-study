import type { Card, Word } from './types';

export const ANKI_URL = 'http://127.0.0.1:8765';
export const DECK = 'Bangla Study';
export const NOTE_TYPE = 'Bangla Study';

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function cardFront(card: Card): string {
  return `<div>${escapeHtml(card.word_in_text)}</div><div>${escapeHtml(card.banglish)}</div>`;
}

export function cardBack(card: Card): string {
  return [
    `<div><b>${escapeHtml(card.meaning)}</b></div>`,
    `<div>${escapeHtml(card.example_bangla)}</div>`,
    `<div><i>${escapeHtml(card.example_banglish)}</i></div>`,
    `<div>${escapeHtml(card.example_english)}</div>`,
  ].join('');
}

const tsvField = (value: string) => {
  const clean = value.replace(/[\t\r\n]+/g, ' ');
  return /"/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
};

/** Anki reads the header lines, so the import screen needs no setup. The deck column also creates the deck. */
export function toTsv(cards: Card[]): string {
  const header = ['#separator:Tab', '#html:true', '#notetype:Basic', '#deck column:1', '#tags column:4'];
  const rows = cards.map((card) =>
    [DECK, cardFront(card), cardBack(card), 'bangla-study'].map(tsvField).join('\t'),
  );
  return `${[...header, ...rows].join('\n')}\n`;
}

export class AnkiError extends Error {
  constructor(
    readonly kind: 'not_running' | 'denied' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

async function invoke<T>(action: string, params: object, fetchFn: typeof fetch): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(ANKI_URL, {
      method: 'POST',
      body: JSON.stringify({ action, version: 6, params }),
    });
  } catch {
    throw new AnkiError('not_running', 'Anki could not be reached.');
  }
  if (response.status === 403) throw new AnkiError('denied', 'Anki did not allow this extension.');
  const body = (await response.json()) as { result: T; error: string | null };
  if (body.error) throw new AnkiError('failed', body.error);
  return body.result;
}

const FIELDS = [
  'Word',
  'Banglish',
  'Meaning',
  'Root',
  'ExampleBangla',
  'ExampleBanglish',
  'ExampleEnglish',
  'Passage',
];

const CARD_CSS = `.card { font-family: "Noto Serif Bengali", "Hind Siliguri", serif; font-size: 22px; text-align: center; }
.word { font-size: 40px; }
.sub { font-size: 18px; color: #6b6577; }
.example { margin-top: 14px; }`;

const FRONT = `<div class="word">{{Word}}</div><div class="sub">{{Banglish}}</div>`;
const BACK = `{{FrontSide}}<hr id="answer"><div><b>{{Meaning}}</b></div>
<div class="sub">{{Root}}</div>
<div class="example">{{ExampleBangla}}</div>
<div class="sub">{{ExampleBanglish}}</div>
<div class="sub">{{ExampleEnglish}}</div>`;

export interface AnkiPushResult {
  added: string[];
  skipped: string[];
}

/** The permission call is the only one AnkiConnect accepts from an unknown origin, and it shows Anki's approval popup. */
export async function pushToAnki(words: Word[], fetchFn: typeof fetch = fetch): Promise<AnkiPushResult> {
  const { permission } = await invoke<{ permission: string }>('requestPermission', {}, fetchFn);
  if (permission !== 'granted') throw new AnkiError('denied', 'Anki did not allow this extension.');

  await invoke('createDeck', { deck: DECK }, fetchFn);
  const models = await invoke<string[]>('modelNames', {}, fetchFn);
  if (!models.includes(NOTE_TYPE)) {
    await invoke(
      'createModel',
      {
        modelName: NOTE_TYPE,
        inOrderFields: FIELDS,
        css: CARD_CSS,
        cardTemplates: [{ Name: 'Read', Front: FRONT, Back: BACK }],
      },
      fetchFn,
    );
  }

  const notes = words.map(({ card }) => ({
    deckName: DECK,
    modelName: NOTE_TYPE,
    fields: {
      Word: escapeHtml(card.word_in_text),
      Banglish: escapeHtml(card.banglish),
      Meaning: escapeHtml(card.meaning),
      Root: escapeHtml(card.root_word),
      ExampleBangla: escapeHtml(card.example_bangla),
      ExampleBanglish: escapeHtml(card.example_banglish),
      ExampleEnglish: escapeHtml(card.example_english),
      Passage: escapeHtml(card.source_sentence),
    },
    options: { allowDuplicate: false, duplicateScope: 'deck' },
    tags: ['bangla-study'],
  }));

  const allowed = await invoke<boolean[]>('canAddNotes', { notes }, fetchFn);
  const toAdd = notes.filter((_, index) => allowed[index]);
  if (toAdd.length > 0) await invoke('addNotes', { notes: toAdd }, fetchFn);

  return {
    added: words.filter((_, index) => allowed[index]).map((word) => word.root),
    skipped: words.filter((_, index) => !allowed[index]).map((word) => word.root),
  };
}
