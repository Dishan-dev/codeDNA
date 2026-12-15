import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { RepoBundle } from '@codedna/shared';

const bundle = (): RepoBundle => JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const noSeriousAxe = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
};

/** A QA report where "Place order" passed normally and broke on empty data. */
function report() {
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  const result = [...order.steps].reverse().find((step) => step.stage === 'screen' || step.stage === 'response')!;
  return {
    order,
    report: {
      version: 1,
      repoId: 'snackshop',
      repoName: 'Snackshop',
      appUrl: 'http://localhost:3000',
      createdAt: '2026-11-25T10:00:00Z',
      tool: { name: 'codedna', version: '0.0.0' },
      suites: [
        {
          runner: 'flows',
          title: 'Flows',
          status: 'failed',
          startedAt: '2026-11-25T10:00:00Z',
          durationMs: 5000,
          checks: [
            { id: `flow:${order.id}:happy-path`, title: 'Place order — Filled in properly', status: 'passed', caseKind: 'happy-path', featureId: order.id, page: '/checkout', inputs: { 'Coupon code': 'QA test' }, steps: [] },
            {
              id: `flow:${order.id}:empty`,
              title: 'Place order — Sent empty',
              status: 'failed',
              caseKind: 'empty',
              featureId: order.id,
              page: '/checkout',
              detail: 'It accepted empty data: the server said OK and no message was shown.',
              inputs: { 'Coupon code': '' },
              steps: [
                { kind: 'open', label: 'Open /checkout', status: 'passed' },
                { kind: 'result', label: 'What happens next', status: 'failed', detail: 'It accepted empty data.', featureStepId: result.id },
              ],
            },
          ],
        },
        {
          runner: 'explore',
          title: 'AI explorer',
          status: 'warning',
          startedAt: '2026-11-25T10:00:05Z',
          durationMs: 3000,
          checks: [
            {
              id: 'explore:/checkout',
              title: 'AI explored /checkout',
              status: 'warning',
              caseKind: 'explore',
              page: '/checkout',
              detail: 'It ran out of steps to try.',
              steps: [{ kind: 'fill', label: 'Type “-5” into “Quantity”', status: 'warning', detail: 'A negative quantity should be refused.', decidedBy: 'ai' }],
            },
          ],
        },
      ],
    },
  };
}

async function loadReport(page: Page) {
  const { report: value } = report();
  await page.goto('/r/snackshop/quality');
  await page.getByRole('tab', { name: /Test runs/ }).click();
  await page.getByLabel('QA report file').setInputFiles({ name: 'qa-report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  await expect(page.getByText('AI explored /checkout')).toBeVisible();
}

test('a QA case can be copied as a Playwright test, and a bug becomes a lesson', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loadReport(page);
  // The AI explorer's steps show on the Quality page, marked as chosen by AI.
  await page.getByText('The 1 steps it tried').click();
  await expect(page.getByText('Type “-5” into “Quantity”')).toBeVisible();

  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: /Testing/ }).click();
  await page.getByRole('link', { name: 'Saved QA reports' }).click();
  await page.getByRole('group', { name: 'What to test' }).getByRole('button', { name: /Single features/ }).click();
  await expect(page.getByRole('tab', { name: /^Sent empty\s*:\s*Broke$/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Checkout', { exact: true }).first()).toBeVisible();
  // The new cases come from the code: the sign-in check and the saved order.
  await expect(page.getByRole('tab', { name: /Not signed in/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Same details again/ })).toBeVisible();

  await page.getByRole('button', { name: 'Copy as Playwright test' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("import { test, expect } from '@playwright/test';");
  expect(copied).toContain("await page.goto('http://localhost:3000/checkout');");

  const lesson = page.getByRole('article').filter({ hasText: 'Bug lesson' });
  await expect(lesson.getByRole('heading', { name: 'Place order accepts data it should refuse' })).toBeVisible();
  await expect(lesson.getByText('lib/validation.ts')).toBeVisible();
  await lesson.getByRole('button', { name: 'Validate the data on the server before saving' }).click();
  await expect(lesson.getByRole('status')).toContainText('Right.');

  // The Learn page collects lessons from bugs too.
  await page.goto('/r/snackshop/learn');
  await expect(page.getByRole('heading', { name: 'Lessons from your bugs' })).toBeVisible();
  await noSeriousAxe(page);
});

test('the story and the Testing map show what the last test saw', async ({ page }) => {
  const { order } = report();
  await loadReport(page);
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  const story = page.getByRole('region', { name: 'Story: Place order' });
  await expect(story.getByRole('button', { name: /^Step 1: .*tested and worked/ })).toBeVisible();
  await expect(story.getByRole('button', { name: /not tested$/ }).first()).toBeVisible();
  await noSeriousAxe(page);
  // The Testing page paints each station as the test left it.
  await page.goto('/r/snackshop/qa/reports');
  const map = page.getByRole('group', { name: 'Test results on the map of the app' });
  await expect(map.getByRole('button', { name: /^Screen: The order form\..*Worked in the last test\./ })).toBeAttached();
  await map.getByRole('button', { name: /^Screen: The order form\./ }).click();
  await expect(page.getByRole('complementary', { name: 'Test results here' }).getByRole('link', { name: /Place order/ }).first()).toBeVisible();
});

test('each test run replays on the flow map, step by step, to where it broke', async ({ page }) => {
  await loadReport(page);
  await page.goto('/r/snackshop/qa/reports');
  await page.getByRole('complementary', { name: 'Test results here' }).getByRole('link', { name: /Place order — Sent empty/ }).click();
  const run = page.getByRole('region', { name: 'Test run: Place order — Sent empty' });
  await expect(run.getByText('Run step 1 of 2')).toBeVisible();
  // Opening the page isn't a line of code, so it isn't put on the map.
  await expect(run.getByText('Not tied to a line of code')).toBeVisible();
  await run.getByRole('button', { name: 'Play the run' }).click();
  // Playing moves on by itself and stops where the run broke, on the line of code it points at.
  await expect(run.getByText('This is where the run broke.')).toBeVisible({ timeout: 10_000 });
  await expect(run.getByRole('button', { name: /^Run step 2: What happens next, broke/ })).toHaveAttribute('aria-current', 'step');
  await expect(run.getByRole('group', { name: 'Flow map: Place order' }).locator('[aria-current="step"]')).toHaveAccessibleName(/Broken/);
  await expect(run.getByRole('button', { name: 'Replay the run' })).toBeVisible();
  // Back steps through the run by hand.
  await run.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(run.getByText('Run step 1 of 2')).toBeVisible();
  await noSeriousAxe(page);
});

test('Code and Developer views show the code, the ideas on each line and the raw analysis', async ({ page }) => {
  await page.goto('/r/snackshop/code#app%2Factions%2Forders.ts');
  await expect(page.getByRole('heading', { name: 'app/actions/orders.ts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Place order' }).first()).toBeVisible();
  const line = page.getByRole('button', { name: /^Line 11/ });
  await line.click();
  await expect(page.getByText('“Checks !session” in')).toBeVisible();
  await noSeriousAxe(page);

  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: 'Developer' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Developer view' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Files \(\d+\)$/ })).toBeVisible();
  await expect(page.getByText('lib/validation.ts').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download the bundle (JSON)' })).toBeVisible();
  await noSeriousAxe(page);
});

test('the AI helper is off by default and, on the hosted site, explains how to use it locally', async ({ page }) => {
  await page.goto('/r/snackshop/more');
  // AI wording has its own switch, off by default; on the hosted site it says how to use it locally.
  const wording = page.getByRole('switch', { name: /Send short code facts to/ });
  await expect(wording).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText(/Works when you open your project with “codedna” on your computer/)).toBeVisible();
  const toggle = page.getByRole('switch', { name: 'More AI teaching tools' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  // The extra step explanations are hidden until the learner enables them.
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  await expect(page.getByRole('button', { name: 'Explain this more simply' })).toHaveCount(0);
  await page.goto('/r/snackshop/more');
  await toggle.click();
  await expect(page.getByText(/codedna-cli --no-test/).first()).toBeVisible();
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  await page.getByRole('button', { name: 'Explain this more simply' }).click();
  await expect(page.getByRole('dialog', { name: 'Open a local CodeDNA session' })).toContainText('Open a local copy');
  await noSeriousAxe(page);
});

test('Explore lists starters and a library of real repos with learning paths', async ({ page }) => {
  await page.goto('/explore');
  await expect(page.getByRole('heading', { name: 'Starter repos' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  const card = page.getByRole('listitem').filter({ hasText: 'nextjs/saas-starter' });
  await expect(card.getByText('Intermediate')).toBeVisible();
  await expect(card.getByText('Server actions', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Learn this repo' })).toBeVisible();
  await noSeriousAxe(page);
});
