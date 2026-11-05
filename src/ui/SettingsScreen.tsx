import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { parseBackup, toBackupJson } from '../core/backup';
import { useApp } from './App';
import { SignIn } from './SignIn';

function OnlineStorage() {
  const { onlineUser, syncState, signInOnline, signOutOnline, syncNow } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signInOnline(email, password);
      setPassword('');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Sign-in failed. Try again.');
    }
    setBusy(false);
  };

  return (
    <section aria-labelledby="online-heading">
      <h2 id="online-heading">Online storage</h2>
      {onlineUser ? (
        <>
          <p>Signed in as {onlineUser.email}.</p>
          {syncState.status === 'saving' && <p className="quiet">Saving...</p>}
          {syncState.status === 'failed' && (
            <p className="problem" role="alert">
              Can't reach online storage. Your work is safe on this device and will save later.
            </p>
          )}
          {syncState.status === 'idle' && syncState.lastSavedAt && (
            <p className="quiet">
              Last saved at {new Date(syncState.lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
            </p>
          )}
          <div className="actions">
            <button type="button" disabled={syncState.status === 'saving'} onClick={() => void syncNow()}>
              Save now
            </button>
            <button type="button" onClick={() => void signOutOnline()}>
              Sign out of online storage
            </button>
          </div>
        </>
      ) : (
        <form className="online-form" onSubmit={(event) => void submit(event)}>
          <p className="quiet">Sign in to keep your passages and words online and use them on your other devices.</p>
          <label htmlFor="online-email">Email</label>
          <input
            id="online-email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="online-password">Password</label>
          <input
            id="online-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button type="submit" className="primary" disabled={busy}>
            Sign in and save online
          </button>
          {error && (
            <p className="problem" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

export function SettingsScreen() {
  const { apiKey, signOut, models, modelOrder, saveModelOrder, requestsToday, db, platform, dataChanged, setNotice } =
    useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const [backupError, setBackupError] = useState('');

  const order = [
    ...modelOrder.filter((id) => models.some((model) => model.id === id)),
    ...models.map((model) => model.id).filter((id) => !modelOrder.includes(id)),
  ];
  const nameOf = (id: string) => models.find((model) => model.id === id)?.name ?? id;

  const move = (index: number, by: -1 | 1) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    void saveModelOrder(next);
  };

  const backUp = async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    await platform.saveFile(`bangla-study-backup-${stamp}.json`, 'application/json', toBackupJson(await db.exportAll()));
    setNotice('Backup downloaded.');
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBackupError('');
    try {
      await db.merge(parseBackup(await file.text()));
      await dataChanged();
      setNotice('Backup restored.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'This backup could not be restored.');
    }
  };

  return (
    <>
      <h1>Settings</h1>
      <section aria-labelledby="account-heading">
        <h2 id="account-heading">OpenRouter</h2>
        {apiKey ? (
          <>
            <p>Signed in. {requestsToday} {requestsToday === 1 ? 'request' : 'requests'} from this device today.</p>
            <p className="quiet">New accounts get 50 free requests a day.</p>
            <button type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </>
        ) : (
          <SignIn />
        )}
      </section>

      <OnlineStorage />

      <section aria-labelledby="models-heading">
        <h2 id="models-heading">Free models</h2>
        <p className="quiet">The app tries these from the top, up to three requests per passage.</p>
        {order.length === 0 && <p className="quiet">The model list hasn't loaded. Check your connection and reopen the panel.</p>}
        <ol className="model-order">
          {order.map((id, index) => (
            <li key={id}>
              <span>{nameOf(id)}</span>
              <span className="order-buttons">
                <button
                  type="button"
                  aria-label={`Move ${nameOf(id)} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  aria-label={`Move ${nameOf(id)} down`}
                  disabled={index === order.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Down
                </button>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="backup-heading">
        <h2 id="backup-heading">Backup</h2>
        <p className="quiet">Download everything as one file, and restore it on any device.</p>
        <div className="actions">
          <button type="button" onClick={() => void backUp()}>
            Download backup
          </button>
          <button type="button" onClick={() => fileInput.current?.click()}>
            Restore backup
          </button>
        </div>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => void restore(event)} />
        {backupError && (
          <p className="problem" role="alert">
            {backupError}
          </p>
        )}
      </section>
    </>
  );
}
