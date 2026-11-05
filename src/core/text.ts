export const MAX_PASSAGE_CHARS = 4000;

/** Canonical form for matching and hashing. NFC also unifies the two spellings of ড় and ঢ় and য়. */
export function normalizeBangla(text: string): string {
  return text.normalize('NFC').replace(/[‌‍]/g, '').replace(/\s+/g, ' ').trim();
}

/** Share of letters that are Bengali. Punctuation, digits and spaces are ignored. */
export function bengaliRatio(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters === 0) return 0;
  const bengali = text.match(/\p{Script=Bengali}/gu)?.filter((c) => /\p{L}/u.test(c)).length ?? 0;
  return bengali / letters;
}

export type PassageProblem = 'empty' | 'not_bengali' | 'too_long';

export function checkPassage(text: string): PassageProblem | null {
  const trimmed = text.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > MAX_PASSAGE_CHARS) return 'too_long';
  if (bengaliRatio(trimmed) < 0.4) return 'not_bengali';
  return null;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
