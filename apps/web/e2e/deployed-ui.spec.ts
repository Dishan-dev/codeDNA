import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { checkDeployedUi, type UiProgressEvent } from '../lib/server/deployed-ui';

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

test('checks a new public site directly and shows when some pages remain unchecked', async ({ page }) => {
  const address = 'https://my-shop.example.com';
  const requests: unknown[] = [];
  await page.route('**/api/testing/ui', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, selfService: true } });
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { url: address, limit: 'pages', pages: [{ path: '/', status: 'passed', detail: 'Page loaded.' }] } });
  });
  await page.goto('/testing');
  await page.getByLabel('Deployed site URL').fill(address);
  await page.getByRole('button', { name: 'Check site' }).click();
  const results = page.getByRole('region', { name: 'UI check results' });
  await expect(results).toContainText('Page loaded.');
  await expect(results).toContainText('Additional links were left unchecked');
  expect(requests).toEqual([{ url: address }]);
});

test('shows the current action and completed pages as the browser runs', async ({ page }) => {
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input !== '/api/testing/ui' || init?.method !== 'POST') return fetchOriginal(input, init);
      const encoder = new TextEncoder();
      const result = { path: '/', httpStatus: 200, status: 'passed', detail: 'Page loaded.', interactions: [{ control: 'Email address', label: 'Form input', status: 'passed', detail: 'Accepted and retained sample input.' }] };
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"type":"activity","message":'));
          controller.enqueue(encoder.encode('"Typing into “Email address”","path":"/"}\n'));
          window.addEventListener('first-page-finished', () => {
            controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'page', check: result })}\n${JSON.stringify({ type: 'activity', message: 'Opening page', path: '/docs' })}\n`));
          }, { once: true });
          window.addEventListener('browser-check-finished', () => {
            controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'done', report: { url: 'https://shop.example.com', pages: [result] } })}\n`));
            controller.close();
          }, { once: true });
        },
      }), { headers: { 'Content-Type': 'application/x-ndjson' } });
    };
  });
  await page.route('**/api/testing/ui', (route) => route.fulfill({ json: { enabled: true } }));
  await page.goto('/testing');
  await page.getByLabel('Deployed site URL').fill('https://shop.example.com');
  await page.getByRole('button', { name: 'Check site' }).click();
  const results = page.getByRole('region', { name: 'UI check results' });
  await expect(results.getByRole('heading', { name: 'Live browser checks' })).toBeVisible();
  await expect(results.getByRole('status')).toContainText('Typing into “Email address”');

  await page.evaluate(() => window.dispatchEvent(new Event('first-page-finished')));
  await expect(results.getByRole('status')).toContainText('/docs');
  await expect(results).toContainText('HTTP 200');
  await expect(results).toContainText('Accepted and retained sample input.');
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled();

  await page.evaluate(() => window.dispatchEvent(new Event('browser-check-finished')));
  await expect(results.getByRole('heading', { name: 'Results' })).toBeVisible();
  await expect(results.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check site' })).toBeEnabled();
});

test('Playwright checks navigation, disclosures and typing without submitting forms', async ({ browser }) => {
  const requests: string[] = [];
  const progress: UiProgressEvent[] = [];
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
    if (request.url === '/more') {
      response.end('<!doctype html><body>' + Array.from({ length: 7 }, (_, index) => `<a href="/page-${index}">Page ${index}</a>`).join('') + '</body>');
      return;
    }
    response.end(request.url === '/' ? `<!doctype html>
      <nav><a href="/docs">Docs</a><a href="/logout">Sign out</a><a href="/support">Support</a><a href="/more">More</a></nav>
      <details><summary>Help</summary>Instructions</details>
      <button type="button" role="tab" aria-selected="false" aria-controls="panel" onclick="this.setAttribute('aria-selected','true')">Settings</button>
      <div id="panel">Settings panel</div>
      <form method="post" action="/submit"><input name="email" type="email" required><textarea name="message"></textarea><button>Send</button></form>
      <script>document.querySelector('input').addEventListener('input', () => fetch('/submit', { method: 'POST' }).catch(() => {}));</script>` : '<!doctype html><body>App page</body>');
  });
  const port = await new Promise<number>((resolve) => app.listen(0, '127.0.0.1', () => {
    const address = app.address();
    if (address && typeof address !== 'string') resolve(address.port);
  }));
  try {
    const report = await checkDeployedUi(browser, `http://127.0.0.1:${port}/start`, undefined, { progress: (event) => progress.push(event) });
    expect(report.pages.slice(0, 4).map(({ path, status }) => ({ path, status }))).toEqual([
      { path: '/', status: 'passed' },
      { path: '/docs', status: 'failed' },
      { path: '/support', status: 'failed' },
      { path: '/more', status: 'warning' },
    ]);
    expect(report).toMatchObject({ limit: 'pages' });
    expect(report.pages).toHaveLength(8);
    expect(report.pages[0]!.interactions).toMatchObject([
      { label: 'Disclosure button', status: 'passed' }, { label: 'Tab', status: 'passed' },
      { control: 'email', status: 'passed' }, { control: 'message', status: 'passed' },
    ]);
    expect(report.pages[1]!.interactions).toMatchObject([{ label: 'Disclosure button', status: 'failed' }, { label: 'Form input', status: 'failed' }]);
    expect(progress.slice(0, 7)).toEqual([
      { type: 'activity', message: 'Opening page', path: '/start' },
      { type: 'activity', message: 'Toggling “Help”', path: '/' },
      { type: 'activity', message: 'Selecting “Settings”', path: '/' },
      { type: 'activity', message: 'Typing into “email”', path: '/' },
      { type: 'activity', message: 'Typing into “message”', path: '/' },
      { type: 'page', check: report.pages[0] },
      { type: 'activity', message: 'Opening page', path: '/docs' },
    ]);
    expect(requests).not.toContain('GET /logout');
    expect(requests).not.toContain('GET /page-4');
    expect(requests).not.toContain('POST /submit');

    const plain = await checkDeployedUi(browser, `http://127.0.0.1:${port}/more`);
    expect(plain.pages[0]).toMatchObject({ path: '/more', status: 'warning', interactions: [{ status: 'skipped' }, { status: 'skipped' }] });
  } finally {
    app.closeAllConnections();
    await new Promise<void>((resolve) => app.close(() => resolve()));
  }
});
