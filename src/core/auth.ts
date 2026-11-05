import { API_BASE } from './openrouter';

const AUTH_URL = 'https://openrouter.ai/auth';
const KEY_LABEL = 'Bangla Study';

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface Pkce {
  verifier: string;
  challenge: string;
  state: string;
}

export async function createPkce(): Promise<Pkce> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(hash)), state };
}

/** With no callback URL, OpenRouter shows a code on screen for the person to paste back. */
export function buildAuthUrl(pkce: Pkce, callbackUrl?: string): string {
  const url = new URL(AUTH_URL);
  if (callbackUrl) {
    url.searchParams.set('callback_url', callbackUrl);
    url.searchParams.set('state', pkce.state);
  }
  url.searchParams.set('code_challenge', pkce.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('key_label', KEY_LABEL);
  return url.toString();
}

export function codeFromRedirect(redirectUrl: string, expectedState: string): string {
  const params = new URL(redirectUrl).searchParams;
  const code = params.get('code');
  if (!code) throw new Error('OpenRouter did not return a sign-in code.');
  if (params.get('state') !== expectedState) throw new Error('The sign-in response did not match this request.');
  return code;
}

export async function exchangeCode(code: string, verifier: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const response = await fetchFn(`${API_BASE}/auth/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim(), code_verifier: verifier, code_challenge_method: 'S256' }),
  });
  if (!response.ok) throw new Error(`OpenRouter rejected the sign-in code (${response.status}).`);
  const { key } = (await response.json()) as { key?: string };
  if (!key) throw new Error('OpenRouter did not return a key.');
  return key;
}
