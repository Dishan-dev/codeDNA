import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { checkDeployedUi } from '../lib/server/deployed-ui';

test('checks a deployed URL from the public Testing page', async ({ page }) => {
  let submitted: unknown;
  await page.route('**/api/testing/ui', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { url: 'https://shop.example.com', pages: [{ path: '/', status: 'passed', detail: 'Loaded. One visible form.' }] } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Testing', exact: true }).click();
  await expect(page).toHaveURL('/testing');
  const address = page.getByLabel('Deployed site URL');
  const run = page.getByRole('button', { name: 'Check site' });
  await expect(address).toBeEditable();
  await address.fill('http://localhost:3000');
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByRole('alert').filter({ hasText: 'For a local app' })).toBeVisible();
  expect(submitted).toBeUndefined();
  await address.fill('https://shop.example.com/');
  await run.click();
  await expect(page.getByRole('region', { name: 'UI check results' })).toContainText('One visible form.');
  expect(submitted).toEqual({ url: 'https://shop.example.com' });
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toHaveCount(0);
});

test('Playwright checks navigation, disclosures and form fields without submitting data', async ({ browser }) => {
  const requests: string[] = [];
  const app = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/support') {
      response.writeHead(302, { Location: '/logout' });
      response.end();
      return;
    }
    response.end(request.url === '/' ? `<!doctype html>
      <nav><a href="/docs">Docs</a><a href="/logout">Sign out</a><a href="/support">Support</a><a href="/more">More</a></nav>
      <details><summary>Help</summary>Instructions</details>
      <form method="post" action="/submit"><input name="email" required><button>Send</button></form>
      <script>fetch('/submit', { method: 'POST' }).catch(() => {});</script>` : '<!doctype html><body>App page</body>');
  });
  const port = await new Promise<number>((resolve) => app.listen(0, '127.0.0.1', () => {
    const address = app.address();
    if (address && typeof address !== 'string') resolve(address.port);
  }));
  try {
    const report = await checkDeployedUi(browser, `http://127.0.0.1:${port}`);
    expect(report.pages.map(({ path, status }) => ({ path, status }))).toEqual([
      { path: '/', status: 'warning' },
      { path: '/docs', status: 'passed' },
      { path: '/support', status: 'failed' },
    ]);
    expect(report.pages[0]!.detail).toContain('A disclosure opened or closed as expected.');
    expect(report.pages[0]!.detail).toContain('1 visible form field(s) need a label.');
    expect(requests).not.toContain('GET /logout');
    expect(requests).not.toContain('GET /more');
    expect(requests).not.toContain('POST /submit');
  } finally {
    app.closeAllConnections();
    await new Promise<void>((resolve) => app.close(() => resolve()));
  }
});
