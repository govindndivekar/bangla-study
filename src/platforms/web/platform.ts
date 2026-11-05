import type { IncomingPassage, Platform } from '../../core/platform';
import { parseShared } from '../../core/share';

const PREFIX = 'bangla-study:';

/** Reads and removes the launch parameters, so reloading doesn't repeat a share or a sign-in. */
function readLaunch() {
  const params = new URLSearchParams(location.search);
  const signInRedirect = params.has('code') ? location.href : null;
  const shared = parseShared({ title: params.get('title'), text: params.get('text'), url: params.get('url') });
  if (location.search) history.replaceState(null, '', location.pathname);
  return { signInRedirect, shared };
}

export function createWebPlatform(): Platform {
  let { signInRedirect, shared } = readLaunch();
  void navigator.storage?.persist?.();

  const download = (file: File) => {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return {
    async get<T>(key: string) {
      const value = localStorage.getItem(PREFIX + key);
      return value === null ? undefined : (JSON.parse(value) as T);
    },
    async set(key, value) {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    },
    async remove(key) {
      localStorage.removeItem(PREFIX + key);
    },

    signInCallbackUrl: () => `${location.origin}${location.pathname}`,
    runSignIn(authUrl) {
      location.assign(authUrl);
      return new Promise(() => {});
    },
    takeSignInRedirect() {
      const redirect = signInRedirect;
      signInRedirect = null;
      return redirect;
    },
    openUrl: (url) => void window.open(url, '_blank', 'noopener'),

    async saveFile(name, mime, contents) {
      if (!name.endsWith('.tsv')) {
        download(new File([contents], name, { type: mime }));
        return;
      }
      // Android's share sheet accepts .csv but not .tsv, and Anki reads the separator from the file's header.
      const file = new File([contents], name.replace(/\.tsv$/, '.csv'), { type: 'text/csv' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else download(file);
    },
    canReachAnki: false,
    passageHint: 'You can also select text in Chrome, tap Share and choose Bangla Study.',
    ankiHint: 'If you downloaded the file, open AnkiDroid, choose Import, then pick it.',

    onPassage(listener) {
      if (shared) {
        const passage: IncomingPassage = shared;
        shared = null;
        listener(passage);
      }
      return () => {};
    },
  };
}
