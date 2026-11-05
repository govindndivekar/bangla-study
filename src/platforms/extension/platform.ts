import type { IncomingPassage, Platform } from '../../core/platform';

const PENDING = 'pendingPassage';

export const extensionPlatform: Platform = {
  async get<T>(key: string) {
    return (await chrome.storage.local.get(key))[key] as T | undefined;
  },
  set: (key, value) => chrome.storage.local.set({ [key]: value }),
  remove: (key) => chrome.storage.local.remove(key),

  signInCallbackUrl: () => chrome.identity.getRedirectURL(),
  async runSignIn(authUrl) {
    const redirect = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
    if (!redirect) throw new Error('Sign-in did not finish.');
    return redirect;
  },
  openUrl: (url) => void chrome.tabs.create({ url }),

  async saveFile(name, mime, contents) {
    const url = URL.createObjectURL(new Blob([contents], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  canReachAnki: true,
  passageHint: 'You can also select text on any page, right-click it and choose Study in Bangla Study.',
  ankiHint: 'In Anki, choose File, then Import, and pick the file.',

  onPassage(listener) {
    const take = async () => {
      const passage = (await chrome.storage.session.get(PENDING))[PENDING] as IncomingPassage | undefined;
      if (!passage) return;
      await chrome.storage.session.remove(PENDING);
      listener(passage);
    };
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[PENDING]?.newValue) void take();
    };
    chrome.storage.onChanged.addListener(onChange);
    void take();
    return () => chrome.storage.onChanged.removeListener(onChange);
  },
};
