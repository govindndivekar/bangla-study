import { useState } from 'react';
import { useApp } from './App';

export function SignIn() {
  const { signIn, startCodeSignIn, finishCodeSignIn } = useApp();
  const [busy, setBusy] = useState(false);
  const [useCode, setUseCode] = useState(false);
  const [codeOpened, setCodeOpened] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const start = async () => {
    setBusy(true);
    setError('');
    if (!(await signIn())) {
      setUseCode(true);
      setError("Sign-in didn't finish. You can sign in with a code instead.");
    }
    setBusy(false);
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await finishCodeSignIn(code);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That code did not work. Get a new one and try again.');
    }
    setBusy(false);
  };

  return (
    <div className="signin">
      <p>Sign in with a free OpenRouter account to study passages. This app only uses free models, so it can't spend money.</p>
      <p className="quiet">Passages go to the free model you choose. Some providers may keep them or use them for training.</p>
      <button type="button" className="primary" disabled={busy} onClick={() => void start()}>
        Sign in with OpenRouter
      </button>
      {!useCode && (
        <button type="button" className="link" onClick={() => setUseCode(true)}>
          Sign in with a code instead
        </button>
      )}
      {useCode && (
        <div className="code-signin">
          <button
            type="button"
            onClick={() => {
              setCodeOpened(true);
              void startCodeSignIn();
            }}
          >
            Get a sign-in code
          </button>
          {codeOpened && (
            <>
              <label htmlFor="signin-code">Paste the code from OpenRouter</label>
              <input id="signin-code" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" />
              <button type="button" disabled={busy || !code.trim()} onClick={() => void submit()}>
                Finish signing in
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
