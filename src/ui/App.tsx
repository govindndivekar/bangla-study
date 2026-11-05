import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { analyzePassage } from '../core/analyze';
import { pushToAnki, toTsv } from '../core/anki';
import { buildAuthUrl, codeFromRedirect, createPkce, exchangeCode, type Pkce } from '../core/auth';
import { StudyDb } from '../core/db';
import { createOnlineAccount, type OnlineUser } from '../core/online';
import { fetchFreeModels, resolveModels } from '../core/openrouter';
import type { IncomingPassage, Platform } from '../core/platform';
import { type SyncPositions, syncOnce } from '../core/sync';
import { checkPassage, normalizeBangla } from '../core/text';
import type { ModelInfo, PassageSource, Study, Word, WordStatus } from '../core/types';
import { HistoryScreen } from './HistoryScreen';
import { describeAnkiError, describeError, describePassageProblem, type Problem } from './messages';
import { SettingsScreen } from './SettingsScreen';
import { StudyScreen } from './StudyScreen';
import { WordsScreen } from './WordsScreen';
import './styles.css';

export type Tab = 'study' | 'history' | 'words' | 'settings';

export interface SyncState {
  status: 'idle' | 'saving' | 'failed';
  lastSavedAt?: number;
  pending: number;
}

export type StudyView =
  | { kind: 'idle'; draft: string }
  | { kind: 'working'; text: string; modelName: string; request: number }
  | { kind: 'failed'; text: string; source: PassageSource; problem: Problem }
  | { kind: 'done'; study: Study };

interface AppValue {
  platform: Platform;
  db: StudyDb;
  apiKey: string | undefined;
  models: ModelInfo[];
  modelOrder: string[];
  requestsToday: number;
  words: Map<string, Word>;
  view: StudyView;
  notice: string;
  onlineUser: OnlineUser | null;
  syncState: SyncState;
  /** Goes up when saved data changes, so screens know to read it again. */
  dataVersion: number;
  setTab: (tab: Tab) => void;
  setView: (view: StudyView) => void;
  setNotice: (message: string) => void;
  study: (text: string, source?: PassageSource) => void;
  studyWith: (study: Study, model: ModelInfo) => void;
  cancel: () => void;
  openStudy: (study: Study) => void;
  signIn: () => Promise<boolean>;
  startCodeSignIn: () => Promise<void>;
  finishCodeSignIn: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  saveModelOrder: (order: string[]) => Promise<void>;
  setWordStatus: (root: string, status: WordStatus) => Promise<void>;
  newWordsFor: (study: Study | null) => Word[];
  addToAnki: (words: Word[]) => Promise<void>;
  downloadCards: (words: Word[]) => Promise<void>;
  dataChanged: () => Promise<void>;
  deleteStudy: (id: string) => Promise<void>;
  signInOnline: (email: string, password: string) => Promise<void>;
  signOutOnline: () => Promise<void>;
  syncNow: () => Promise<void>;
}

const AppContext = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside App.');
  return value;
}

const utcDay = () => new Date().toISOString().slice(0, 10);
const KEY = 'openRouterKey';
const SYNCED_USER = 'syncedUser';

export function App({ platform }: { platform: Platform }) {
  const [db, setDb] = useState<StudyDb | null>(null);
  const [tab, setTab] = useState<Tab>('study');
  const [apiKey, setApiKey] = useState<string>();
  const [ready, setReady] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelOrder, setModelOrder] = useState<string[]>([]);
  const [requestsToday, setRequestsToday] = useState(0);
  const [words, setWords] = useState<Map<string, Word>>(new Map());
  const [view, setView] = useState<StudyView>({ kind: 'idle', draft: '' });
  const [notice, setNotice] = useState('');
  const [onlineUser, setOnlineUser] = useState<OnlineUser | null>(null);
  const [syncState, setSyncState] = useState<SyncState>({ status: 'idle', pending: 0 });
  const [dataVersion, setDataVersion] = useState(0);
  const running = useRef<AbortController | null>(null);
  const account = useMemo(() => createOnlineAccount(platform), [platform]);
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout>>();

  const refreshWords = useCallback(async () => {
    if (!db) return;
    setWords(new Map((await db.listWords()).map((word) => [word.root, word])));
  }, [db]);

  useEffect(() => {
    void StudyDb.open().then(setDb);
    void (async () => {
      const [key, order, cached, usage] = await Promise.all([
        platform.get<string>(KEY),
        platform.get<string[]>('modelOrder'),
        platform.get<ModelInfo[]>('models'),
        platform.get<{ day: string; count: number }>('usage'),
      ]);
      setApiKey(key);
      setModelOrder(order ?? []);
      setModels(cached ?? []);
      if (usage?.day === utcDay()) setRequestsToday(usage.count);
      setReady(true);
      try {
        const fresh = await fetchFreeModels();
        setModels(fresh);
        await platform.set('models', fresh);
      } catch {
        // The saved list is good enough, and the router works without one.
      }
    })();
  }, [platform]);

  useEffect(() => void refreshWords(), [refreshWords]);

  const syncNow = useCallback(async () => {
    if (!db || !onlineUser) return;
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    syncing.current = true;
    setSyncState((state) => ({ ...state, status: 'saving' }));

    const positions: SyncPositions = {
      get: async (table) => (await platform.get<string>(`syncPosition:${onlineUser.id}:${table}`)) ?? null,
      set: (table, value) => platform.set(`syncPosition:${onlineUser.id}:${table}`, value),
    };
    try {
      if ((await platform.get<string>(SYNCED_USER)) !== onlineUser.id) {
        await db.queueEverything();
        await platform.set(SYNCED_USER, onlineUser.id);
      }
      const { pulled } = await syncOnce(db, account.remoteFor(onlineUser), positions);
      if (pulled > 0) {
        await refreshWords();
        setDataVersion((version) => version + 1);
      }
      const lastSavedAt = Date.now();
      await platform.set('lastSavedAt', lastSavedAt);
      setSyncState({ status: 'idle', lastSavedAt, pending: await db.pendingCount() });
    } catch (error) {
      console.warn('[Bangla Study] Sync failed', error);
      setSyncState({ status: 'failed', pending: await db.pendingCount() });
    }
    syncing.current = false;
    if (syncAgain.current) {
      syncAgain.current = false;
      void syncNow();
    }
  }, [account, db, onlineUser, platform, refreshWords]);

  const syncSoon = useCallback(() => {
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => void syncNow(), 1000);
  }, [syncNow]);

  const dataChanged = useCallback(async () => {
    await refreshWords();
    setDataVersion((version) => version + 1);
    syncSoon();
  }, [refreshWords, syncSoon]);

  useEffect(() => {
    void account.currentUser().then(setOnlineUser);
    void platform.get<number>('lastSavedAt').then((lastSavedAt) => {
      if (lastSavedAt) setSyncState((state) => ({ ...state, lastSavedAt }));
    });
  }, [account, platform]);

  useEffect(() => {
    if (!onlineUser) return undefined;
    void syncNow();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    window.addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', syncNow);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onlineUser, syncNow]);

  const countRequest = useCallback(() => {
    setRequestsToday((count) => {
      void platform.set('usage', { day: utcDay(), count: count + 1 });
      return count + 1;
    });
  }, [platform]);

  const run = useCallback(
    async (text: string, source: PassageSource, chain: ModelInfo[], force: boolean) => {
      if (!db) return;
      const problem = checkPassage(text);
      setTab('study');
      setNotice('');
      if (problem) {
        setView({ kind: 'failed', text, source, problem: { message: describePassageProblem(problem) } });
        return;
      }
      if (!apiKey) {
        setView({ kind: 'failed', text, source, problem: { message: 'Sign in to study this passage.', fix: 'sign_in' } });
        return;
      }

      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      setView({ kind: 'working', text, modelName: chain[0].name, request: 1 });

      try {
        const study = await analyzePassage({
          text,
          source,
          apiKey,
          models: chain,
          db,
          force,
          signal: controller.signal,
          onRequest: (model, request) => {
            countRequest();
            setView({ kind: 'working', text, modelName: model.name, request });
          },
          onAttemptFailed: (attempt) => console.warn('[Bangla Study] Request failed', attempt),
        });
        await dataChanged();
        setView({ kind: 'done', study });
      } catch (error) {
        if (controller.signal.aborted && running.current !== controller) return;
        setView({ kind: 'failed', text, source, problem: describeError(error) });
      } finally {
        if (running.current === controller) running.current = null;
      }
    },
    [apiKey, countRequest, dataChanged, db],
  );

  const study = useCallback(
    (text: string, source: PassageSource = {}) => void run(text, source, resolveModels(models, modelOrder), false),
    [modelOrder, models, run],
  );

  const incoming = useRef<IncomingPassage | null>(null);
  const studyRef = useRef(study);
  studyRef.current = study;

  useEffect(() => {
    if (!ready || !db) return undefined;
    return platform.onPassage((passage) => {
      const previous = incoming.current;
      if (previous?.text === passage.text && previous.url === passage.url) return;
      incoming.current = passage;
      studyRef.current(passage.text, { url: passage.url, title: passage.title });
      setTimeout(() => {
        incoming.current = null;
      }, 1000);
    });
  }, [db, platform, ready]);

  const saveKey = useCallback(
    async (key: string) => {
      await platform.set(KEY, key);
      setApiKey(key);
      setNotice('Signed in to OpenRouter.');
    },
    [platform],
  );

  useEffect(() => {
    if (!ready) return;
    const redirect = platform.takeSignInRedirect?.();
    if (!redirect) return;
    void (async () => {
      try {
        const pkce = await platform.get<Pkce>('pendingPkce');
        if (!pkce) throw new Error('This sign-in was not started here.');
        await saveKey(await exchangeCode(codeFromRedirect(redirect, pkce.state), pkce.verifier));
        await platform.remove('pendingPkce');
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Sign-in did not finish. Try again.');
      }
    })();
  }, [platform, ready, saveKey]);

  const value = useMemo<AppValue | null>(() => {
    if (!db) return null;

    const newWordsFor = (only: Study | null) => {
      const list = only
        ? only.result.cards.flatMap((card) => words.get(normalizeBangla(card.root_word)) ?? [])
        : [...words.values()];
      return list.filter((word) => word.status === 'learning' && !word.exportedAt);
    };

    return {
      platform,
      db,
      apiKey,
      models,
      modelOrder,
      requestsToday,
      words,
      view,
      notice,
      onlineUser,
      syncState,
      dataVersion,
      dataChanged,
      syncNow,
      setTab,
      setView,
      setNotice,
      study,
      newWordsFor,
      studyWith: (previous, model) => void run(previous.text, previous.source, [model], true),
      cancel: () => running.current?.abort(),
      openStudy: (saved) => {
        setView({ kind: 'done', study: saved });
        setNotice('');
        setTab('study');
      },
      async signIn() {
        const pkce = await createPkce();
        await platform.set('pendingPkce', pkce);
        try {
          const redirect = await platform.runSignIn(buildAuthUrl(pkce, platform.signInCallbackUrl()));
          await saveKey(await exchangeCode(codeFromRedirect(redirect, pkce.state), pkce.verifier));
          return true;
        } catch {
          return false;
        }
      },
      async startCodeSignIn() {
        const pkce = await createPkce();
        await platform.set('pendingPkce', pkce);
        platform.openUrl(buildAuthUrl(pkce));
      },
      async finishCodeSignIn(code) {
        const pkce = await platform.get<Pkce>('pendingPkce');
        if (!pkce) throw new Error('Choose Get a sign-in code first.');
        await saveKey(await exchangeCode(code, pkce.verifier));
        await platform.remove('pendingPkce');
      },
      async signOut() {
        await platform.remove(KEY);
        setApiKey(undefined);
        setNotice('Signed out. Your passages and words stay on this device.');
      },
      async saveModelOrder(order) {
        setModelOrder(order);
        await platform.set('modelOrder', order);
      },
      async setWordStatus(root, status) {
        await db.setWordStatus(root, status);
        await dataChanged();
      },
      async deleteStudy(id) {
        await db.deleteStudy(id);
        await dataChanged();
      },
      async signInOnline(email, password) {
        setOnlineUser(await account.signIn(email, password));
        setNotice('Signed in. Your data will now save online.');
      },
      async signOutOnline() {
        await account.signOut();
        setOnlineUser(null);
        setNotice('Signed out of online storage. Your data stays on this device.');
      },
      async addToAnki(list) {
        setNotice('Waiting for Anki. If it shows a popup, choose Yes.');
        try {
          const { added, skipped } = await pushToAnki(list);
          await db.markExported([...added, ...skipped], Date.now());
          await dataChanged();
          const addedText = `Added ${added.length} ${added.length === 1 ? 'card' : 'cards'} to Anki.`;
          setNotice(skipped.length ? `${addedText} ${skipped.length} already in the deck.` : addedText);
        } catch (error) {
          setNotice(describeAnkiError(error));
        }
      },
      async downloadCards(list) {
        try {
          await platform.saveFile(
            'bangla-study-cards.tsv',
            'text/tab-separated-values;charset=utf-8',
            toTsv(list.map((word) => word.card)),
          );
        } catch {
          setNotice('The cards were not saved. Try again.');
          return;
        }
        await db.markExported(list.map((word) => word.root), Date.now());
        await dataChanged();
        const count = list.length === 1 ? '1 card' : `${list.length} cards`;
        setNotice(`Saved ${count}. ${platform.ankiHint}`);
      },
    };
  }, [
    account,
    apiKey,
    dataChanged,
    dataVersion,
    db,
    modelOrder,
    models,
    notice,
    onlineUser,
    platform,
    requestsToday,
    run,
    saveKey,
    study,
    syncNow,
    syncState,
    view,
    words,
  ]);

  if (!value || !ready) return <main className="shell" aria-busy="true" />;

  const tabs: [Tab, string][] = [
    ['study', 'Study'],
    ['history', 'History'],
    ['words', 'Words'],
    ['settings', 'Settings'],
  ];

  return (
    <AppContext.Provider value={value}>
      <div className="shell">
        <main className="page">
          {tab === 'study' && <StudyScreen />}
          {tab === 'history' && <HistoryScreen />}
          {tab === 'words' && <WordsScreen />}
          {tab === 'settings' && <SettingsScreen />}
        </main>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        <nav className="tabs" aria-label="Main">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
      </div>
    </AppContext.Provider>
  );
}
