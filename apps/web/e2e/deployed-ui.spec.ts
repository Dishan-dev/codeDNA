import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { checkDeployedUi } from '../lib/server/deployed-ui';

test('checks a deployed URL from the public Testing page', async ({ page }) => {
  let submitted: unknown;
  await page.route('**/api/testing/ui', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true } });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { url: 'https://shop.example.com', pages: [{ path: '/', status: 'failed', detail: 'Page loaded.', interactions: [{ label: 'Disclosure button', status: 'failed', detail: 'The button did not change its expanded state.' }] }] } });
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
  await expect(page.getByRole('region', { name: 'UI check results' })).toContainText('The button did not change its expanded state.');
  expect(submitted).toEqual({ url: 'https://shop.example.com' });
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toHaveCount(0);
});

test('a visitor verifies a new site from the Testing page before running it', async ({ page }) => {
  const address = 'https://my-shop.example.com';
  const requests: unknown[] = [];
  await page.route('**/api/testing/ui', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, selfService: true } });
    const body = route.request().postDataJSON();
    requests.push(body);
    if (requests.length === 1) return route.fulfill({ status: 409, json: { verification: { path: '/.well-known/codedna-verify.txt', token: 'test-verification-code' } } });
    if (body.action === 'verify') return route.fulfill({ json: { verified: true } });
    return route.fulfill({ json: { url: address, pages: [{ path: '/', status: 'passed', detail: 'Page loaded.' }] } });
  });
  await page.goto('/testing');
  await page.getByLabel('Deployed site URL').fill(address);
  await page.getByRole('button', { name: 'Check site' }).click();
  const prompt = page.getByRole('region', { name: 'Verify your site' });
  await expect(prompt).toContainText('/.well-known/codedna-verify.txt');
  await expect(prompt.getByRole('link', { name: 'Download verification file' })).toHaveAttribute('download', 'codedna-verify.txt');
  await expect(page.getByRole('region', { name: 'UI check results' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Verify site' }).click();
  await expect(page.getByRole('status')).toContainText('Site verified');
  await expect(prompt).toHaveCount(0);
  await page.getByRole('button', { name: 'Check site' }).click();
  await expect(page.getByRole('region', { name: 'UI check results' })).toContainText('Page loaded.');
  expect(requests).toEqual([{ url: address }, { url: address, action: 'verify' }, { url: address }]);
});

test('Playwright checks navigation, disclosures and typing without submitting forms', async ({ browser }) => {
  const requests: string[] = [];
  const app = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/start' || request.url === '/support') {
      response.writeHead(302, { Location: request.url === '/start' ? '/' : '/logout' });
      response.end();
      return;
    }
    if (request.url === '/docs') {
      response.end(`<!doctype html>
        <button type="button" aria-expanded="false" aria-controls="menu">Open menu</button><div id="menu" hidden>Menu</div>
        <form><input type="text" oninput="this.value = ''"></form>`);
      return;
    }
    response.end(request.url === '/' ? `<!doctype html>
      <nav><a href="/docs">Docs</a><a href="/logout">Sign out</a><a href="/support">Support</a><a href="/more">More</a></nav>
      <details><summary>Help</summary>Instructions</details>
      <form method="post" action="/submit"><input name="email" type="email" required><button>Send</button></form>
      <script>document.querySelector('input').addEventListener('input', () => fetch('/submit', { method: 'POST' }).catch(() => {}));</script>` : '<!doctype html><body>App page</body>');
  });
  const port = await new Promise<number>((resolve) => app.listen(0, '127.0.0.1', () => {
    const address = app.address();
    if (address && typeof address !== 'string') resolve(address.port);
  }));
  try {
    const report = await checkDeployedUi(browser, `http://127.0.0.1:${port}/start`);
    expect(report.pages.map(({ path, status }) => ({ path, status }))).toEqual([
      { path: '/', status: 'passed' },
      { path: '/docs', status: 'failed' },
      { path: '/support', status: 'failed' },
    ]);
    expect(report.pages[0]!.interactions).toMatchObject([{ label: 'Disclosure button', status: 'passed' }, { label: 'Form input', status: 'passed' }]);
    expect(report.pages[1]!.interactions).toMatchObject([{ label: 'Disclosure button', status: 'failed' }, { label: 'Form input', status: 'failed' }]);
    expect(requests).not.toContain('GET /logout');
    expect(requests).not.toContain('GET /more');
    expect(requests).not.toContain('POST /submit');

    const plain = await checkDeployedUi(browser, `http://127.0.0.1:${port}/more`);
    expect(plain.pages).toMatchObject([{ path: '/more', status: 'warning', interactions: [{ status: 'skipped' }, { status: 'skipped' }] }]);
  } finally {
    app.closeAllConnections();
    await new Promise<void>((resolve) => app.close(() => resolve()));
  }
});
