export interface Card {
  word_in_text: string;
  root_word: string;
  banglish: string;
  meaning: string;
  source_sentence: string;
  example_bangla: string;
  example_banglish: string;
  example_english: string;
}

export interface Question {
  question: string;
  answer: string;
}

/** What the model returns. Step 1 of the study format is the original text, which the app shows itself. */
export interface StudyResult {
  simple_bangla: string;
  banglish: string;
  english: string;
  cards: Card[];
  questions: Question[];
}

export interface PassageSource {
  url?: string;
  title?: string;
}

export interface Study {
  /** Hash of passage, prompt version and requested model. */
  id: string;
  /** Hash of the passage alone, so one word is not counted twice for the same passage. */
  passageHash: string;
  text: string;
  source: PassageSource;
  /** The model the app asked for. */
  model: string;
  /** The model that answered, which differs when a router picks one. */
  servedBy: string;
  promptVersion: number;
  createdAt: number;
  /** When this device last changed the record, used to settle sync conflicts. */
  changedAt: number;
  /** Set when deleted. The contents are cleared, and the empty record tells other devices to delete it too. */
  deletedAt?: number;
  result: StudyResult;
}

export type WordStatus = 'learning' | 'known';

export interface Word {
  /** Normalised root form. */
  root: string;
  status: WordStatus;
  card: Card;
  /** Passage hashes this word has appeared in. */
  sources: string[];
  firstSeen: number;
  lastSeen: number;
  changedAt: number;
  exportedAt?: number;
}

export interface ModelInfo {
  id: string;
  name: string;
  contextLength: number;
  structured: boolean;
  jsonMode: boolean;
  temperature: boolean;
  /** The model thinks by default but allows that to be switched off. */
  reasoningOptional: boolean;
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}
