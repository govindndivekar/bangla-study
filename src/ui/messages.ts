import { AnalysisFailed } from '../core/analyze';
import { AnkiError } from '../core/anki';
import { ProviderError } from '../core/openrouter';
import type { PassageProblem } from '../core/text';

export interface Problem {
  message: string;
  fix?: 'sign_in' | 'settings';
  /** One line per failed request, for working out what went wrong. */
  details?: string[];
}

const nextUtcMidnight = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
};

export function describeError(error: unknown): Problem {
  if (error instanceof AnalysisFailed) {
    const count = error.attempts.length === 1 ? '1 model' : `${error.attempts.length} models`;
    return {
      message: `Tried ${count}, and none returned a usable result. Try again in a few minutes, or change the model order in Settings.`,
      fix: 'settings',
      details: error.attempts.map(({ model, problem, preview }) =>
        [`${model}: ${problem}`, preview && `Started with: ${preview}`].filter(Boolean).join(' '),
      ),
    };
  }
  if (error instanceof ProviderError) {
    switch (error.kind) {
      case 'auth':
        return { message: 'OpenRouter rejected the saved sign-in. Sign in again to continue.', fix: 'sign_in' };
      case 'payment':
        return {
          message: 'Your OpenRouter balance is below zero, which blocks free models too. Add credits on OpenRouter, then try again.',
        };
      case 'daily_limit': {
        const time = nextUtcMidnight().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return { message: `You've used today's free requests. They reset at ${time}. Saved passages still open from History.` };
      }
      case 'offline':
        return { message: "Can't reach OpenRouter. Check your connection and try again." };
      case 'cancelled':
        return { message: 'Cancelled.' };
      default:
        return { message: 'The model did not answer. Try again in a few minutes.', details: [error.message] };
    }
  }
  return { message: error instanceof Error ? error.message : 'Something went wrong. Try again.' };
}

export function describePassageProblem(problem: PassageProblem): string {
  switch (problem) {
    case 'empty':
      return 'Paste a Bengali passage first.';
    case 'not_bengali':
      return "This text isn't mostly Bengali. Select a Bengali passage and try again.";
    case 'too_long':
      return 'This passage is over 4,000 characters. Select a shorter part.';
  }
}

export function describeAnkiError(error: unknown): string {
  if (error instanceof AnkiError) {
    if (error.kind === 'not_running') {
      return 'Anki is not reachable. Open Anki with the AnkiConnect add-on, then try again.';
    }
    if (error.kind === 'denied') return 'Anki did not allow the connection. Choose Yes in the Anki popup, then try again.';
    return `Anki reported a problem: ${error.message}`;
  }
  return 'Anki could not add the cards. Try again.';
}
