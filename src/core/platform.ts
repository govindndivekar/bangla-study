export interface IncomingPassage {
  text: string;
  url?: string;
  title?: string;
}

/** Everything that differs between the Chrome extension and the mobile web app. */
export interface Platform {
  /** Device storage for settings and the OpenRouter key. */
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;

  /** Where OpenRouter should send the person back to after sign-in. */
  signInCallbackUrl(): string;
  /** Opens the sign-in page and resolves with the final redirect URL. */
  runSignIn(authUrl: string): Promise<string>;
  /** The address OpenRouter sent the person back to, if this launch followed a full-page sign-in. */
  takeSignInRedirect?(): string | null;
  openUrl(url: string): void;

  saveFile(name: string, mime: string, contents: string): Promise<void>;
  /** AnkiConnect runs on the desktop only. */
  canReachAnki: boolean;
  /** How to send text to the app from elsewhere on this device. */
  passageHint: string;
  /** What to do with a saved card file on this device. */
  ankiHint: string;

  /** Calls back with text sent from a page, including any waiting at startup. */
  onPassage(listener: (passage: IncomingPassage) => void): () => void;
}
