import { isAiSuspicion, type QaCheck } from '@codedna/shared';

export type TestHelp = 'app' | 'port' | 'browser' | 'login' | 'node' | 'wording' | 'output';

export class TestStartError extends Error {
  constructor(readonly help: TestHelp, message: string) {
    super(message);
  }
}

const signInRequired = /needs you to (?:be signed in|sign in)|needs sign-in|asked you to sign in|test account|answered 401|redirected to.*sign.?in/i;
const quotaReached = /\b(?:quota|free limit|too many requests|rate limit|429)\b/i;

export function needsTestAccount(check: QaCheck): boolean {
  return check.status === 'warning' && !isAiSuspicion(check) && (
    signInRequired.test(check.detail ?? '') ||
    (check.steps ?? []).some((step) => step.http?.status === 401 || signInRequired.test(step.detail ?? ''))
  );
}

export function wordingFallback(reason?: string): TestStartError {
  const message = reason && quotaReached.test(reason)
    ? 'The AI provider reached its limit. Using plain wording for now.'
    : 'Using plain wording for now.';
  return new TestStartError('wording', message);
}

/** Notifications use one sentence. Child process errors stay in Output. */
export function testHelp(error: unknown): { help: TestHelp; message: string; action: string } {
  const text = error instanceof Error ? error.message : String(error);
  const actions: Record<TestHelp, string> = {
    app: 'Open App Folder setting', port: 'Open App URL setting', browser: 'Install Chromium',
    login: 'Open test account settings', node: 'Get Node.js', wording: 'Open AI settings', output: 'Show output',
  };
  if (error instanceof TestStartError) return { help: error.help, message: error.message, action: actions[error.help] };
  const patterns: [RegExp, TestHelp, string][] = [
    [/no browser found|executable (?:doesn.t exist|was not found)|install chromium|could not start.*browser/i, 'browser', 'CodeDNA needs Chrome, Edge, or Playwright Chromium to test your app.'],
    [/NODE_VERSION|unsupported engine|requires Node(?:\.js)?|spawn node ENOENT|node.+not recognized/i, 'node', 'Install a supported version of Node.js to run CodeDNA.'],
    [signInRequired, 'login', 'This flow needs sign-in. Open Testing to set up a test account for user journeys.'],
    [/\bport\b|could not reach|couldn.t be reached|nothing is answering|closed the connection|ECONNREFUSED/i, 'port', 'CodeDNA could not reach the app. Check its localhost address.'],
  ];
  for (const [pattern, help, message] of patterns) if (pattern.test(text)) return { help, message, action: actions[help] };
  return { help: 'output', message: 'CodeDNA could not complete the test.', action: actions.output };
}
