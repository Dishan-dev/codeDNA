export type TestHelp = 'app' | 'port' | 'browser' | 'login' | 'node' | 'output';

export class TestStartError extends Error {
  constructor(readonly help: TestHelp, message: string) {
    super(message);
  }
}

/** Notifications use one sentence. Child process errors stay in Output. */
export function testHelp(error: unknown): { help: TestHelp; message: string; action: string } {
  const text = error instanceof Error ? error.message : String(error);
  const actions: Record<TestHelp, string> = {
    app: 'Open App Folder setting', port: 'Open App URL setting', browser: 'Install Chromium',
    login: 'Open test account settings', node: 'Get Node.js', output: 'Show output',
  };
  if (error instanceof TestStartError) return { help: error.help, message: error.message, action: actions[error.help] };
  const patterns: [RegExp, TestHelp, string][] = [
    [/no browser found|executable doesn't exist|install chromium|could not start.*browser/i, 'browser', 'CodeDNA needs Chrome, Edge, or Playwright Chromium to test your app.'],
    [/NODE_VERSION|unsupported engine|requires Node(?:\.js)?|spawn node ENOENT|node.+not recognized/i, 'node', 'Install a supported version of Node.js to run CodeDNA.'],
    [/needs you to sign in|probably needs sign-in|test account|answered 401|redirected to.*sign.?in/i, 'login', 'This flow needs a test account before it can continue.'],
    [/port|could not reach|couldn.t be reached|nothing is answering|closed the connection|ECONNREFUSED/i, 'port', 'CodeDNA could not reach the app. Check its localhost address.'],
  ];
  for (const [pattern, help, message] of patterns) if (pattern.test(text)) return { help, message, action: actions[help] };
  return { help: 'output', message: 'CodeDNA could not complete the test.', action: actions.output };
}
