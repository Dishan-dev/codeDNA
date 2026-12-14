import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { buildJourneys, type Lesson, type RepoBundle } from '@codedna/shared';

const bundle = (): RepoBundle => JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const lessonTitled = (title: string): Lesson => Object.values(bundle().plan.lessons).find((lesson) => lesson.title === title)!;

test('GitHub routes load without CommonJS support for ES modules', async ({ request }) => {
  const imported = await request.post('/api/github/import', { data: { url: 'https://github.com/acme/shop' } });
  expect(imported.status()).toBe(403);
  expect((await imported.json()).error.code).toBe('disabled');

  const missing = await request.get(`/api/github/bundle/gh-missing-${Date.now()}`);
  expect(missing.status()).toBe(404);
  expect((await missing.json()).error.code).toBe('not_found');
});

test('the GitHub form checks the link and explains when importing is switched off', async ({ page }) => {
  // The test server runs in production mode with CODEDNA_GITHUB_IMPORT=off.
  await page.goto('/#start');
  const input = page.getByRole('textbox', { name: 'Public GitHub repo' });
  await input.fill('https://gitlab.com/acme/shop');
  await page.getByRole('button', { name: 'Learn this repo' }).click();
  // Next.js has its own hidden role="alert" route announcer, so look inside the form.
  const message = page.locator('form').getByRole('alert');
  await expect(message).toHaveText('Paste a public repo link like https://github.com/owner/repo.');
  await input.fill('https://github.com/acme/shop');
  await page.getByRole('button', { name: 'Learn this repo' }).click();
  await expect(message).toContainText('switched off on this server');
  // The steps show where the import stopped.
  await expect(page.getByRole('list', { name: 'Import progress' })).toContainText('Connect to GitHub (stopped here)');
  await expect(page.getByRole('button', { name: 'Learn this repo' })).toBeEnabled();
});

/** Click "Next" until the story ends. */
async function playToEnd(page: Page) {
  const story = page.getByRole('region', { name: /^Story:/ });
  for (let guard = 0; guard < 40; guard++) {
    const next = story.getByRole('button', { name: /^Next/ });
    if (await next.isDisabled()) return;
    await next.click();
  }
  throw new Error('The story never ended');
}

/**
 * Finish the Understand stage: for each idea, open "in your app", then "Next idea" (or "Next:
 * Recap"). With `keyboard`, every button is pressed with Enter.
 */
async function finishIdeas(page: Page, lesson: Lesson, { keyboard = false } = {}) {
  const press = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true });
    if (keyboard) {
      await button.focus();
      await page.keyboard.press('Enter');
    } else await button.click();
  };
  const ids = lesson.concepts.filter((id) => bundle().plan.concepts[id]);
  for (const [index] of ids.entries()) {
    await expect(page.getByText(`Idea ${index + 1} of ${ids.length}`)).toBeVisible();
    const done = index === ids.length - 1 ? lesson.predictions?.length ? 'Next: Try' : 'Next: Recap' : 'Next idea';
    const any = page.getByRole('button', { name: new RegExp(`^(${done}|Show me in my app)$`) }).first();
    for (let guard = 0; guard < 4; guard++) {
      await expect(any).toBeVisible();
      const name = (await any.textContent())!.trim();
      if (name === done) break;
      await press(name);
    }
    await press(done);
  }
}

async function finishPredictions(page: Page, lesson: Lesson, replay = false) {
  for (const question of lesson.predictions ?? []) {
    const answer = question.options.find((option) => option.id === question.answerId)!;
    const wrong = question.options.find((option) => option.id !== question.answerId)!;
    const guess = replay ? wrong : answer;
    const options = page.getByRole('radiogroup', { name: 'Your prediction' });
    await expect(options.getByText('Correct', { exact: true })).toHaveCount(0);
    await options.getByRole('radio').filter({ hasText: guess.label }).click();
    await page.getByRole('button', { name: 'Check my guess' }).click();
    if (replay) {
      await expect(page.getByText(question.hint, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Reveal answer' }).click();
    }
    await expect(options.getByRole('radio').filter({ hasText: answer.label })).toContainText('Correct');
    if (replay) {
      await page.getByRole('button', { name: 'Play this flow' }).click();
      await expect(page.getByRole('region', { name: /^Story:/ })).toBeVisible();
    }
    await page.getByRole('button', { name: /^(Next prediction|Next: Recap)$/ }).click();
  }
}

test('learner opens a starter repo, plays a story, opens a concept and finishes a lesson', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Finally understand how your app works.' })).toBeVisible();
  await page.getByRole('link', { name: 'Start learning' }).click();

  // Home, then the lessons under Learn
  await expect(page.getByRole('heading', { level: 1, name: 'Snackshop' })).toBeVisible();
  await expect(page.getByText(bundle().plan.summary.sentence)).toBeVisible();
  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: /^Learn( \d+\/\d+)?$/ }).click();
  // Tips show in the inspector, with the lesson they are about.
  const starter = bundle();
  const favorites = lessonTitled('Save to favorites');
  const part = starter.learningPath!.parts.find((entry) => entry.featureIds.includes(favorites.featureId))!;
  await page.getByText('Suggested files to start with', { exact: true }).click();
  const firstFile = starter.learningPath!.startHere.find((file) => !starter.fileRoles?.some((role) => role.path === file))!;
  await page.getByRole('link', { name: firstFile, exact: true }).click();
  await expect(page.getByRole('heading', { name: firstFile, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Learn' }).click();
  await page.getByRole('tablist', { name: 'Parts of the app' }).getByRole('tab', { name: new RegExp('^' + part.title) }).click();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: /^Lesson \d+: Save to favorites/ }).click();
  await expect(page.getByRole('complementary', { name: 'Lesson details' }).getByText('“Save to favorites” changes data without a sign-in check')).toBeVisible();

  // Feature Story: Home → the flow's trip → Watch it
  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: /^Home/ }).click();
  await page.getByRole('link', { name: /Place order/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Place order' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'What happens in this flow' }).getByRole('listitem').first()).toContainText('Step 1');
  await expect(page.getByRole('link', { name: 'Open lesson' })).toBeVisible();
  await page.getByRole('link', { name: 'Watch it' }).click();
  const story = page.getByRole('region', { name: 'Story: Place order' });
  await expect(story.getByText(/^Step 1 of \d+$/)).toBeVisible();
  // Take the other path at the sign-in check: the story ends at the login page.
  for (let guard = 0; guard < 10 && !(await story.getByText('The code asks:').isVisible()); guard++) await story.getByRole('button', { name: /^Next/ }).click();
  await story.getByRole('button', { name: /^Yes/ }).first().click();
  await playToEnd(page);

  // Concept Card
  await story.getByRole('button', { name: /^Next/ }).isDisabled();
  await page.getByRole('button', { name: 'Replay' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await story.getByRole('button', { name: 'Component' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Concept: Component' });
  await expect(drawer.getByRole('heading', { name: 'Component' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  // Lesson flow: Watch → Understand → Recap
  await page.getByRole('link', { name: 'Open the lesson' }).click();
  const lesson = lessonTitled('Place order');
  await playToEnd(page);
  await page.getByRole('button', { name: 'Next: Understand' }).click();
  await finishIdeas(page, lesson);
  await finishPredictions(page, lesson, true);
  await expect(page.getByRole('heading', { name: 'Lesson complete' })).toBeVisible();

  // The path counts the finished lesson.
  await page.getByRole('button', { name: 'Back to the lessons' }).click();
  await expect(page.getByRole('img', { name: `Lessons done: 1 of ${bundle().plan.path.length}` })).toBeVisible();
  const finishedPart = starter.learningPath!.parts.find((entry) => entry.featureIds.includes(lesson.featureId))!;
  const partLessons = Object.values(starter.plan.lessons).filter((item) => finishedPart.featureIds.includes(item.featureId)).length;
  await expect(page.getByRole('tab').filter({ hasText: finishedPart.title })).toContainText(`1/${partLessons} lessons`);
  await page.reload();
  await expect(page.getByRole('img', { name: `Lessons done: 1 of ${bundle().plan.path.length}` })).toBeVisible();
  const count = lesson.predictions!.length;
  await expect(page.getByRole('heading', { name: `${count} cards to review` })).toBeVisible();
  await page.getByRole('button', { name: 'Review cards' }).click();
  await page.getByRole('button', { name: 'Show answer' }).click();
  await page.getByRole('group', { name: 'How well did you remember?' }).getByRole('button', { name: 'Good' }).click();
  const remaining = `${count - 1} ${count === 2 ? 'card' : 'cards'} to review`;
  await expect(page.getByRole('heading', { name: remaining })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: remaining })).toBeVisible();
});

test('keyboard only: move through a story and finish the ideas', async ({ page }) => {
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  const story = page.getByRole('region', { name: 'Story: Place order' });
  await story.focus();
  await page.keyboard.press('ArrowRight');
  await expect(story.getByText(/^Step 2 of/)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(story.getByText(/^Step 1 of/)).toBeVisible();
  await page.keyboard.press(' ');
  await expect(story.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press(' ');
  await expect(story.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  const lesson = lessonTitled('Save to favorites');
  await page.goto(`/r/snackshop/learn/${lesson.id}`);
  for (let guard = 0; guard < 10; guard++) {
    const next = page.getByRole('region', { name: /^Story:/ }).getByRole('button', { name: /^Next/ });
    if (await next.isDisabled()) break;
    await next.focus();
    await page.keyboard.press('Enter');
  }
  await page.getByRole('button', { name: 'Next: Understand' }).focus();
  await page.keyboard.press('Enter');
  await finishIdeas(page, lesson, { keyboard: true });
  await finishPredictions(page, lesson);
  await expect(page.getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
});

test('reduced motion: Watch it jumps from stop to stop, with nothing travelling', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'reduced-motion', 'Only meaningful with reduced motion');
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  await expect(page.getByText('Motion is reduced on this device')).toBeVisible();
  const story = page.getByRole('region', { name: 'Story: Place order' });
  for (let step = 0; step < 4; step++) await story.getByRole('button', { name: /^Next/ }).click();
  await expect(story.getByText(/^Step 5 of/)).toBeVisible();
  // No data chip travels and the camera doesn't glide.
  await expect(page.locator('.codedna-travel')).toHaveCount(0);
  const camera = page.getByRole('group', { name: 'Flow map: Place order' }).locator('> div').first();
  expect(await camera.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration || '0'))).toBeLessThan(0.01);
});

for (const [name, path] of [
  ['Start', '/'],
  ['Home', '/r/snackshop'],
  ['Learn', '/r/snackshop/learn'],
  ['More', '/r/snackshop/more'],
  ['Who can do what', '/r/snackshop/access'],
  ['Glossary', '/r/snackshop/glossary'],
  ['File card', '/r/snackshop/file/app/actions/orders.ts'],
  ['Quality', '/r/snackshop/quality'],
  ['Testing', '/r/snackshop/qa'],
  ['What to fix', '/r/snackshop/broken'],
  ['Projects', '/projects'],
] as const) {
  test(`accessibility: ${name} has no serious or critical axe violations`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const serious = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
    expect(serious.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}

test('accessibility: story and lesson screens have no serious or critical axe violations', async ({ page }) => {
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  for (const path of [`/r/snackshop/story/${bundle().slugs[order.id]}`, `/r/snackshop/learn/${lessonTitled('Place order').id}`]) {
    await page.goto(path);
    await expect(page.getByRole('region', { name: /^Story:/ })).toBeVisible();
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    if (await pause.isVisible()) await pause.click();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const serious = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
    expect(serious.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`), path).toEqual([]);
  }
});

test('Learn opens a lesson directly and shows its traced explanation before the walkthrough', async ({ page }) => {
  await page.goto('/r/snackshop/learn');
  await expect(page.getByRole('button', { name: 'Lessons', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('complementary', { name: 'Lesson details' })).toHaveCount(0);
  const tabs = page.getByRole('tablist', { name: 'Parts of the app' });
  await tabs.getByRole('tab', { name: /Checkout/ }).click();
  const lesson = lessonTitled('Place order');
  await page.getByRole('tabpanel').getByRole('link', { name: /^Place order/ }).click();
  await expect(page).toHaveURL(`/r/snackshop/learn/${lesson.id}`);
  const overview = page.getByRole('region', { name: 'What happens in this flow' });
  await expect(overview.getByRole('listitem').first()).toContainText('Step 1');
  await overview.getByRole('button', { name: 'Ask AI to explain this flow' }).click();
  const settings = page.getByRole('dialog', { name: 'Open a local CodeDNA session' });
  await settings.getByRole('button', { name: 'PowerShell', exact: true }).click();
  await expect(settings).toContainText('$env:GEMINI_API_KEY');
  await expect(settings).toContainText('npx.cmd codedna-cli --no-test');
  await settings.getByText('Running from the CodeDNA source checkout?').click();
  await expect(settings.getByText(/pnpm\.cmd codedna.*--no-test/)).toBeVisible();
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(overview.getByRole('listitem').first()).toBeVisible();
});

test('a hosted flow explanation uses the deployment tutor after consent and keeps the lesson in view', async ({ page }) => {
  const starter = bundle();
  const lesson = lessonTitled('Place order');
  let asks = 0;
  await page.addInitScript(() => localStorage.setItem('codedna:ai-on', '1'));
  await page.clock.install();
  await page.route('**/api/ai/snackshop', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, provider: 'Google Gemini', model: 'gemini-3.1-flash-lite' } });
    asks += 1;
    expect(route.request().headers()['x-codedna-token']).toBeUndefined();
    expect(route.request().postDataJSON()).toEqual({
      ask: { kind: 'explain-flow', featureId: lesson.featureId }, consent: true,
      snapshotId: starter.plan.snapshotId, revision: starter.revision ?? null,
    });
    return route.fulfill({ json: { source: 'ai', text: 'Step 1 starts with the order form.' } });
  });
  await page.goto(`/r/snackshop/learn/${lesson.id}`);
  const story = page.getByRole('region', { name: 'Story: Place order' });
  const play = story.getByRole('button', { name: 'Play', exact: true });
  const current = story.getByRole('list', { name: 'Steps' }).locator('[aria-current="step"]');
  await expect(play).toBeEnabled();
  await page.clock.fastForward(4_000);
  await expect(current).toHaveAccessibleName(/^Step 1:/);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const overview = page.getByRole('region', { name: 'What happens in this flow' });
  await overview.getByRole('button', { name: 'Ask AI to explain this flow' }).click();
  const consent = page.getByRole('dialog', { name: 'Send this to the AI helper?' });
  await expect(consent).toContainText('Google Gemini');
  expect(asks).toBe(0);
  await consent.getByRole('button', { name: 'Send to AI helper' }).click();
  const answer = overview.getByText('Step 1 starts with the order form.');
  await expect(answer).toBeVisible();
  expect(asks).toBe(1);

  const readingPosition = await page.evaluate(() => window.scrollY);
  await play.click();
  await page.evaluate((top) => window.scrollTo(0, top), readingPosition);
  await page.clock.fastForward(4_000);
  await expect(current).toHaveAccessibleName(/^Step 2:/);
  expect(await page.evaluate(() => window.scrollY)).toBe(readingPosition);
  await expect(answer).toBeVisible();

  await story.getByRole('button', { name: 'Explain this more simply' }).click();
  await expect(consent).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.clock.fastForward(4_000);
  await expect(consent).toBeVisible();
  await consent.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(play).toBeEnabled();
  await expect(current).toHaveAccessibleName(/^Step 2:/);
});

test('a local flow explanation waits for consent and shows the answer with its source', async ({ page }) => {
  const id = 'local-snackshop';
  const lesson = lessonTitled('Place order');
  const feature = bundle().features.find((item) => item.id === lesson.featureId)!;
  let asks = 0;
  await page.route(`**/api/local/bundle/${id}`, (route) => route.fulfill({ json: { ...bundle(), id, source: 'local' } }));
  await page.route(`**/api/local/qa-session/${id}`, (route) => route.fulfill({ json: { token: 'local-test-session' } }));
  await page.route(`**/api/local/ai/${id}`, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, provider: 'Google Gemini', model: 'test-model' } });
    asks += 1;
    expect(route.request().headers()['x-codedna-token']).toBe('local-test-session');
    expect(route.request().postDataJSON()).toEqual({ kind: 'explain-flow', featureId: feature.id });
    return route.fulfill({ json: { text: 'Step 1 starts with the order form.', source: 'ai', reference: { file: feature.entry.path, line: feature.entry.highlightLine } } });
  });
  await page.goto(`/r/${id}/learn/${lesson.id}`);
  const overview = page.getByRole('region', { name: 'What happens in this flow' });
  await overview.getByRole('button', { name: 'Ask AI to explain this flow' }).click();
  const consent = page.getByRole('dialog', { name: 'Send this to the AI helper?' });
  await expect(consent).toContainText('Google Gemini');
  await expect(consent).toContainText('"number": 1');
  expect(asks).toBe(0);
  await consent.getByRole('button', { name: 'Send to AI helper' }).click();
  await expect(overview.getByText('Step 1 starts with the order form.')).toBeVisible();
  await expect(overview.getByRole('link', { name: `${feature.entry.path}, line ${feature.entry.highlightLine}` })).toBeVisible();
  expect(asks).toBe(1);
});

test('My App shows one part at a time as a strand, with the picked lesson in the inspector', async ({ page }) => {
  await page.goto('/r/snackshop/learn');
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  const tabs = page.getByRole('tablist', { name: 'Parts of the app' });
  const starter = bundle();
  const parts = starter.learningPath!.parts;
  await expect(tabs.getByRole('tab')).toHaveCount(parts.length);
  const inspector = page.getByRole('complementary', { name: 'Lesson details' });
  // Each part's tab opens its own strand of lessons, under its own heading.
  for (const part of parts) {
    const tab = tabs.getByRole('tab').filter({ hasText: part.title });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { level: 2, name: part.title, exact: true })).toBeVisible();
    const firstLesson = part.featureIds.flatMap((id) => Object.values(starter.plan.lessons).find((item) => item.featureId === id) ?? [])[0];
    if (!firstLesson) {
      await expect(page.getByText('This part has no lessons yet.')).toBeVisible();
      await page.getByText('Files in reading order', { exact: true }).click();
      await expect(page.getByRole('tabpanel').getByRole('link', { name: part.files[0]!, exact: true })).toBeVisible();
      continue;
    }
    const title = firstLesson.title;
    const node = page.getByRole('tabpanel').getByRole('button', { name: new RegExp(`^Lesson \\d+: ${title}`) });
    await node.click();
    await expect(node).toHaveAttribute('aria-current', 'true');
    await expect(inspector.getByRole('heading', { level: 2, name: title })).toBeVisible();
  }
  // Arrow keys move between parts, as in any tab list.
  await tabs.getByRole('tab', { name: /Checkout/ }).click();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', { selected: true })).not.toHaveText(/Checkout/);
  await tabs.getByRole('tab', { name: /Checkout/ }).click();
  // The part looked at last comes back on the next visit.
  await page.reload();
  await expect(tabs.getByRole('tab', { name: /Checkout/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  // "Play the part" walks the strand lesson by lesson, playing each path in the inspector.
  await page.getByRole('button', { name: 'Play the part' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  // While a path plays, the stop it has reached is marked as the current step.
  await expect(inspector.locator('[aria-current="step"]').first()).toBeAttached();
  const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('each stop on a path opens a card with the code behind it', async ({ page }) => {
  await page.goto('/r/snackshop/learn');
  await page.getByRole('tablist', { name: 'Parts of the app' }).getByRole('tab', { name: /Checkout/ }).click();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: /^Lesson \d+: Apply coupon/ }).click();
  const path = page.getByRole('complementary', { name: 'Lesson details' }).getByRole('list', { name: 'What happens in “Apply coupon”' });
  const check = path.getByRole('button', { name: /check/i });
  // Pointing at the stop shows what it means, each traced step with its file and line, and that it was read, not run.
  await check.hover();
  const card = page.getByRole('tooltip');
  await expect(card).toBeVisible();
  await expect(card.getByText('Checks on the way')).toBeVisible();
  await expect(card.getByText(/\.tsx?$/).first()).toBeVisible();
  await expect(card.getByText(/^line \d+$/).first()).toBeVisible();
  // Every check is listed, none hidden behind "+N more".
  const count = Number(/(\d+) check/.exec((await check.textContent()) ?? '')?.[1] ?? '1');
  await expect(card.getByRole('listitem')).toHaveCount(count);
  await expect(card.getByText(/Read from the code, not run/)).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
  // Keyboard: focusing the stop opens it, Escape closes it.
  await page.mouse.move(0, 0);
  await expect(card).toBeHidden();
  await check.focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(check).toHaveAttribute('aria-describedby', /.+/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
});

test('Home draws the whole app as a transit map: lines, shared stations, and each line in order', async ({ page }) => {
  // The old app map address lands on Home, which now holds the map.
  await page.goto('/r/snackshop/map');
  await expect(page).toHaveURL(/\/r\/snackshop$/);
  const map = page.getByRole('group', { name: 'Transit map of Snackshop' });
  await expect(map).toBeVisible();
  // The order form is an interchange: two flows go through it.
  const form = map.getByRole('button', { name: /^Screen: The order form\..*2 lines: / });
  await expect(form).toBeAttached();
  await expect(map.getByRole('button', { name: /^Database: Order data\./ })).toBeAttached();
  await form.click();
  const panel = page.getByRole('complementary', { name: 'On the map' });
  await expect(panel.getByRole('heading', { level: 2, name: 'The order form' })).toBeVisible();
  await expect(panel.getByRole('link', { name: /Place order/ })).toBeVisible();
  await expect(panel.getByRole('link', { name: /Apply coupon/ })).toBeVisible();
  // The keyboard walks the stations.
  await form.focus();
  await page.keyboard.press('ArrowRight');
  await expect(map.locator('[aria-current="location"]')).toBeFocused();
  // A line from the list is shown on its own, station by station, in order.
  await page.getByRole('region', { name: 'Lines' }).getByRole('listitem').filter({ hasText: 'Place order' }).getByRole('button', { name: 'Show on the map' }).click();
  const route = panel.getByRole('list', { name: 'Stations on Place order' });
  await expect(route.getByRole('listitem').first()).toHaveText(/The order form/);
  await expect(route).toContainText('Order data');
  await expect(page.getByRole('button', { name: 'Back to all lines' })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('Who can do what: pick a person and the map shows how far they get', async ({ page }) => {
  await page.goto('/r/snackshop/access');
  const panel = page.getByRole('complementary', { name: 'What they can do' });
  await expect(panel).toContainText('Can do 3 of 4');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Place order' })).toContainText('Stopped at “Signed in?”');
  // A visitor can't reach the order data; someone signed in can.
  const map = page.getByRole('group', { name: /^Who can reach what/ });
  await expect(map.getByRole('button', { name: /^Database: Order data\..*A visitor can’t reach this\./ })).toBeAttached();
  await page.getByRole('group', { name: 'Who is using the app' }).getByRole('button', { name: 'Signed in' }).click();
  await expect(panel).toContainText('Can do 4 of 4');
  await expect(map.getByRole('button', { name: /^Database: Order data\./ })).not.toHaveAccessibleName(/can’t reach/);
});

test('Watch it rides the flow map step by step, in step with the map', async ({ page }) => {
  const order = bundle().features.find((feature) => feature.title === 'Place order')!;
  await page.goto(`/r/snackshop/story/${bundle().slugs[order.id]}`);
  const story = page.getByRole('region', { name: 'Story: Place order' });
  await story.getByRole('button', { name: /^Step 3:/ }).click();
  await expect(story.getByText(/^Step 3 of \d+$/)).toBeVisible();
  // The map and its inspector follow the story.
  const map = story.getByRole('group', { name: 'Flow map: Place order' });
  await expect(map.locator('[aria-current="step"]')).toHaveAccessibleName(/^2 of 11\. Server: Server code for orders/);
  // Picking a stop on the map moves the story there too.
  await map.getByRole('button', { name: /^3 of 11\./ }).click();
  await expect(story.getByRole('heading', { level: 2, name: 'Reads the session cookie' })).toBeVisible();
  const results = await new AxeBuilder({ page }).include('section[aria-label^="Story:"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('Quality: findings read from the code, and edge cases that tick off as you try them', async ({ page }) => {
  await page.goto('/r/snackshop/quality');
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: /Save to favorites/ }).first()).toBeVisible();
  await page.getByRole('tab', { name: /Edge cases/ }).click();
  const first = page.getByRole('tabpanel').getByRole('checkbox').first();
  await first.check();
  await page.reload();
  await page.getByRole('tab', { name: /Edge cases/ }).click();
  await expect(page.getByRole('tabpanel').getByRole('checkbox').first()).toBeChecked();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('the sidebar folds to icons and remembers it; on phones it is a drawer', async ({ page }) => {
  await page.goto('/r/snackshop');
  const nav = page.getByRole('navigation', { name: 'Repository' });
  await expect(nav.getByRole('link', { name: 'Testing' })).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  // Folded, the links keep their names for screen readers and keyboards.
  await nav.getByRole('link', { name: 'Quality' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav.getByRole('link', { name: /^Learn \d/ })).toBeHidden();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await nav.getByRole('link', { name: 'Quality' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeVisible();
  // Moving to another page closes the drawer.
  await expect(nav.getByRole('link', { name: /^Learn \d/ })).toBeHidden();
});

test('Home lists every flow with its health, and a flow opens as a trip through its files', async ({ page }) => {
  // The old Overview address lands on Home.
  await page.goto('/r/snackshop/overview');
  await expect(page).toHaveURL(/\/r\/snackshop$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Snackshop' })).toBeVisible();
  await expect(page.getByLabel('How the app is doing')).toContainText(/\d+ flows/);
  await expect(page.getByRole('link', { name: 'Test my app' })).toBeVisible();
  const flow = page.getByRole('region', { name: 'Lines' }).getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Place order', exact: true }) });
  await expect(flow).toContainText('Not tested');
  await expect(flow).toContainText('Sign-in');
  await flow.getByRole('link', { name: 'Place order' }).click();

  // The trip: the form, then the server, the sign-in gate with its side exit, and the database.
  // (The map is tested in flow-explorer.spec.ts; this walks the same trip as a list.)
  await expect(page.getByRole('heading', { level: 1, name: 'Place order' })).toBeVisible();
  await page.getByRole('group', { name: 'Show the flow as' }).getByRole('button', { name: 'List' }).click();
  const trip = page.getByRole('list', { name: 'The trip through the files' });
  await expect(trip.getByText('The order form')).toBeVisible();
  await expect(trip.getByText('No → /login')).toBeVisible();
  await expect(trip.getByText('Saves a new order')).toBeVisible();
  await expect(trip.getByText(/^sends: /)).toBeVisible();
  // Tapping a stop lists its steps; tapping a step shows its code.
  await trip.getByRole('button', { name: /Server code for orders/ }).first().click();
  await trip.getByRole('button', { name: /^:9 / }).first().click();
  await expect(page.getByRole('complementary', { name: 'The code' }).getByText('app/actions/orders.ts').first()).toBeVisible();
  // The data on each arrow, and the database rules CodeDNA can't see.
  await expect(trip.getByText('saves: userId, productId, quantity')).toBeVisible();
  await expect(trip.getByText('Database rules')).toBeVisible();
  // A stop opens its file card: what the file is for, its data and the flows it is in.
  await trip.getByRole('link', { name: 'About orders.ts →' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Server code for orders' })).toBeVisible();
  // A plain summary put together from what the engine found, no AI needed.
  await expect(page.getByText(/^On the server, it takes productId and quantity from the form, checks you’re signed in/)).toBeVisible();
  // Developer words are marked; focusing one shows its plain meaning.
  const term = page.getByRole('button', { name: 'server', exact: true }).first();
  await term.focus();
  await expect(page.getByRole('tooltip').filter({ hasText: 'The computer that runs the app’s hidden part.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Used in 1 flow' })).toBeVisible();
  await expect(page.getByText('if (!session)')).toBeVisible();

  // Who can do what: Place order needs sign-in; anyone can save favorites.
  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: 'Who can do what' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Who can do what' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Place order/ })).toContainText('Visitor can’t');
  await expect(page.getByText('⚠ Anyone can save to favorites')).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);

  await page.goto('/projects');
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Snackshop' }) });
  await expect(card.getByText(/\d+%/).first()).toBeVisible();
  await card.getByRole('button', { name: 'Remove Snackshop from this list' }).click();
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible();
});

test('Quality shows a QA report loaded from a file, tied to each flow', async ({ page }) => {
  const placeOrder = bundle().features.find((feature) => feature.title === 'Place order')!;
  const report = {
    version: 1,
    repoId: 'snackshop',
    repoName: 'Snackshop',
    appUrl: 'http://localhost:3000',
    createdAt: '2026-11-07T10:00:00Z',
    tool: { name: 'codedna', version: '0.0.0' },
    suites: [
      { runner: 'tests', title: 'Your tests', status: 'passed', startedAt: '2026-11-07T10:00:00Z', durationMs: 900, checks: [{ id: 'tests:run', title: 'All 12 tests passed', status: 'passed', detail: '12 passed, 0 failed.' }] },
      {
        runner: 'walk',
        title: 'Walk the app',
        status: 'failed',
        startedAt: '2026-11-07T10:00:01Z',
        durationMs: 4000,
        checks: [{ id: 'walk:x:try', title: 'Send “Place order” with empty fields', status: 'failed', featureId: placeOrder.id, page: '/checkout', detail: 'The server answered with an error.', evidence: ['500 POST http://localhost:3000/checkout'] }],
      },
    ],
  };
  await page.goto('/r/snackshop/quality');
  await page.getByRole('tab', { name: /Test runs/ }).click();
  await expect(page.getByRole('heading', { name: 'No test runs yet' })).toBeVisible();
  // A report for another project is turned away.
  await page.getByLabel('QA report file').setInputFiles({ name: 'qa-report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...report, repoId: 'other', repoName: 'Other' })) });
  await expect(page.getByRole('alert').filter({ hasText: 'This report is for “Other”' })).toBeVisible();
  await page.getByLabel('QA report file').setInputFiles({ name: 'qa-report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });
  const failed = page.getByRole('listitem').filter({ hasText: 'Send “Place order” with empty fields' });
  await expect(failed.getByText('Failed', { exact: true })).toBeVisible();
  await expect(failed.getByRole('link', { name: 'See “Place order” →' })).toBeVisible();
  await failed.getByText('What CodeDNA saw').click();
  await expect(failed.getByText('500 POST http://localhost:3000/checkout')).toBeVisible();
  // It is kept in this browser, and the Overview asks to fix what failed.
  await page.reload();
  await page.getByRole('tab', { name: /^Test runs\W*2$/ }).click();
  await expect(page.getByRole('region', { name: 'Walk the app' })).toBeVisible();
  await page.goto('/r/snackshop');
  await expect(page.getByRole('heading', { level: 1, name: 'Snackshop' })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => violation.id)).toEqual([]);
});

test('QA flows lists every feature by part and shows which step of a case broke', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const placeOrder = bundle().features.find((feature) => feature.title === 'Place order')!;
  const request = placeOrder.steps.find((step) => step.stage === 'request')!;
  const result = [...placeOrder.steps].reverse().find((step) => step.stage === 'screen' || step.stage === 'response')!;
  const report = {
    version: 1,
    repoId: 'snackshop',
    repoName: 'Snackshop',
    appUrl: 'http://localhost:3000',
    runId: 'run-20261107-100000',
    createdAt: '2026-11-07T10:00:00Z',
    tool: { name: 'codedna', version: '0.0.0' },
    suites: [
      {
        runner: 'flows',
        title: 'Flows',
        status: 'failed',
        startedAt: '2026-11-07T10:00:00Z',
        durationMs: 9000,
        checks: [
          {
            id: `flow:${placeOrder.id}:empty`,
            title: 'Place order — Sent empty',
            status: 'failed',
            caseKind: 'empty',
            featureId: placeOrder.id,
            page: '/checkout',
            detail: 'It accepted empty data: the server said OK and no message was shown.',
            inputs: { 'Coupon code': '' },
            screenshot: 'run-20261107-100000/place-order-empty.jpg',
            steps: [
              { kind: 'open', label: 'Open /checkout', status: 'passed' },
              { kind: 'find', label: 'Find “Place order”', status: 'passed' },
              { kind: 'fill', label: 'Fill in 1 of 1 field', status: 'passed' },
              { kind: 'press', label: 'Press “Place order”', status: 'passed' },
              { kind: 'request', label: 'Send to the server', status: 'warning', detail: 'POST /checkout', featureStepId: request.id },
              { kind: 'server', label: 'Server answers', status: 'passed', detail: 'Answered 200.' },
              { kind: 'result', label: 'What happens next', status: 'failed', detail: 'It accepted empty data.', featureStepId: result.id },
            ],
          },
        ],
      },
    ],
  };
  await page.goto('/r/snackshop/quality');
  await page.getByRole('tab', { name: /Test runs/ }).click();
  await page.getByLabel('QA report file').setInputFiles({ name: 'qa-report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });
  // Home puts the broken flow first and links to what to fix.
  await page.goto('/r/snackshop');
  await expect(page.getByRole('region', { name: 'Lines' }).getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Place order', exact: true }) })).toContainText('Broken');
  await page.getByRole('link', { name: /1 broken — see what to fix/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'What to fix' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '“Place order” accepts an empty form, but the code says it should refuse it.' })).toBeVisible();
  await expect(page.getByText('Nothing checks the form on the server, so empty data gets through.')).toBeVisible();
  // The trip shows the broken report in plain words, with a fix prompt to copy.
  await page.getByRole('link', { name: 'Place order', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What broke in the last test (1)' })).toBeVisible();
  // The map opens on the stop that broke, and the inspector says what went wrong there.
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText('It accepted empty data.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Flow map: Place order' }).locator('[aria-current="step"]')).toHaveAccessibleName(/Broken/);
  await page.getByRole('button', { name: 'Copy fix prompt' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('The “Place order” flow in my Next.js app is broken.');
  expect(prompt).toContain('Explain the cause and suggest a fix.');
  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: /Testing/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Testing' })).toBeVisible();
  await page.getByRole('group', { name: 'What to test' }).getByRole('button', { name: /Single features/ }).click();

  // Every feature, grouped by part; the broken one opens first.
  const list = page.getByRole('navigation', { name: 'Features to test' });
  await expect(list.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  await expect(list.getByRole('button', { name: /Place order.*Broke/ })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('tab', { name: /^Sent empty\s*:\s*Broke$/ })).toHaveAttribute('aria-selected', 'true');
  // Testing one flow needs the codedna command; here the button says so instead of hiding.
  const one = page.getByRole('button', { name: /^(Look at|Test) this flow$/ });
  await expect(one).toBeDisabled();
  await expect(one).toHaveAccessibleDescription(/open this project with “codedna”/);

  // The strip and the step list say exactly which step broke, and where that is in the code.
  const strip = page.getByRole('region', { name: 'Steps of this case' });
  await expect(strip.getByRole('listitem').filter({ hasText: 'What happens next' })).toContainText('Broke');
  await expect(strip.getByRole('listitem').filter({ hasText: 'Open /checkout' })).toContainText('Passed');
  const broken = page.getByRole('list', { name: 'Step by step' }).getByRole('listitem').filter({ hasText: 'What happens next' });
  await expect(broken.getByText(`${result.code.path}:${result.code.highlightLine}`)).toBeVisible();
  await expect(broken.getByRole('link', { name: 'See this step →' })).toBeVisible();
  await expect(page.getByRole('term').filter({ hasText: 'Coupon code' })).toBeVisible();
  // Screenshots live in the project folder; from a loaded file the page says where.
  await expect(page.getByText(/saved as .codedna\/qa\/run-20261107-100000\/place-order-empty.jpg/)).toBeVisible();

  // A case that hasn't run shows the steps it will take.
  await page.getByRole('tab', { name: /Very long text/ }).click();
  await expect(strip.getByRole('listitem').filter({ hasText: 'Server answers' })).toContainText('Not tested');

  // On the hosted site the page says how to test a deployed site, with its address filled in.
  await expect(page.getByRole('group', { name: 'Where to test' }).getByRole('button', { name: 'A deployed site' })).toHaveAttribute('aria-pressed', 'true');
  const address = page.getByLabel('Your app’s address');
  await address.fill('https://snackshop.example');
  await expect(page.getByText('codedna test path/to/app --url https://snackshop.example --only journeys,flows', { exact: true })).toBeVisible();
  // A full test needs the site's agreement first.
  await page.getByText('Full test', { exact: true }).click();
  await expect(page.getByText('codedna test path/to/app --url https://snackshop.example --only journeys,flows --for-real', { exact: true })).toBeVisible();
  await expect(page.getByText('codedna: allow-testing', { exact: true })).toBeVisible();
  await address.fill('http://snackshop.example');
  await expect(page.getByText('A site on the internet must use https.')).toBeVisible();
  await address.fill('https://snackshop.example');
  // Or every deploy, through GitHub Actions.
  await page.getByRole('button', { name: 'Every deploy' }).click();
  await expect(page.getByText('codedna ci', { exact: true })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('on the hosted site, Test all flows runs the repo’s workflow on GitHub and shows the results', async ({ page }) => {
  // An imported GitHub repo, with GitHub's API played by the test.
  const repo = { ...bundle(), id: 'gh-acme-shop', name: 'acme/shop', source: 'github' } as RepoBundle;
  const placeOrder = repo.features.find((feature) => feature.title === 'Place order')!;
  await page.route('**/api/github/bundle/gh-acme-shop', (route) => route.fulfill({ json: repo }));
  let workflowAdded = false;
  let dispatched: { ref: string; inputs: Record<string, string> } | undefined;
  let polls = 0;
  await page.route('https://api.github.com/**', async (route) => {
    const url = new URL(route.request().url());
    expect(route.request().headers().authorization).toBe('Bearer github_pat_testtokenabcdefghijklmnop');
    if (url.pathname === '/repos/acme/shop') return route.fulfill({ json: { default_branch: 'main' } });
    if (url.pathname.endsWith('/workflows/codedna-qa.yml')) return workflowAdded ? route.fulfill({ json: { state: 'active' } }) : route.fulfill({ status: 404, json: { message: 'Not Found' } });
    if (url.pathname.endsWith('/dispatches')) {
      dispatched = route.request().postDataJSON() as typeof dispatched;
      return route.fulfill({ status: 204, body: '' });
    }
    const run = { id: 5, display_title: `CodeDNA QA ${dispatched?.inputs.request ?? ''}`, created_at: new Date().toISOString(), html_url: 'https://github.com/acme/shop/actions/runs/5' };
    if (url.pathname.endsWith('/workflows/codedna-qa.yml/runs')) return route.fulfill({ json: { workflow_runs: [{ ...run, status: 'queued' }] } });
    if (url.pathname === '/repos/acme/shop/actions/runs/5') {
      polls += 1;
      return route.fulfill({ json: polls < 2 ? { ...run, status: 'in_progress' } : { ...run, status: 'completed', conclusion: 'failure' } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await page.route('**/api/github/qa-results', (route) => {
    expect(route.request().headers()['x-github-token']).toBe('github_pat_testtokenabcdefghijklmnop');
    expect(route.request().postDataJSON()).toEqual({ repo: 'acme/shop', runId: 5 });
    return route.fulfill({
      json: {
        report: {
          version: 1,
          repoId: 'gh-acme-shop',
          repoName: 'acme/shop',
          appUrl: 'https://shop.example.com',
          mode: 'look',
          runId: 'run-1',
          createdAt: '2026-11-08T10:00:00Z',
          tool: { name: 'codedna', version: '0.0.0' },
          suites: [
            {
              runner: 'flows',
              title: 'Flows',
              status: 'failed',
              startedAt: '2026-11-08T10:00:00Z',
              durationMs: 4000,
              checks: [
                {
                  id: `flow:${placeOrder.id}:reach`,
                  title: 'Place order — It can be reached',
                  status: 'failed',
                  caseKind: 'reach',
                  featureId: placeOrder.id,
                  page: '/checkout',
                  detail: 'The page answered 500.',
                  screenshot: 'run-1/place-order-reach.png',
                  steps: [{ kind: 'open', label: 'Open /checkout', status: 'failed', detail: 'Answered 500.' }],
                },
              ],
            },
          ],
        },
        shots: { 'run-1/place-order-reach.png': pixel },
      },
    });
  });

  await page.goto('/r/gh-acme-shop/qa');
  await page.getByRole('group', { name: 'What to test' }).getByRole('button', { name: /Single features/ }).click();
  await page.getByLabel('Your app’s address').fill('https://shop.example.com');
  const run = page.getByRole('button', { name: 'Test all flows' });
  await expect(run).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Make a fine-grained token ↗' })).toHaveAttribute('href', /personal-access-tokens\/new\?.*target_name=acme/);

  // Connect: the repo has no workflow yet, so the page says how to add it.
  await page.getByLabel('GitHub token').fill('github_pat_testtokenabcdefghijklmnop');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('acme/shop doesn’t have the CodeDNA QA workflow yet')).toBeVisible();
  workflowAdded = true;
  await page.getByRole('button', { name: 'Check again' }).click();

  // Then one press runs it on GitHub and the results land on the page.
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByRole('link', { name: 'Open the run on GitHub ↗' })).toHaveAttribute('href', 'https://github.com/acme/shop/actions/runs/5');
  await expect(page.getByText(/^Finished: 1 broke, 0 flaky, 0 to look at, 0 passed/)).toBeVisible({ timeout: 30_000 });
  expect(dispatched).toMatchObject({ ref: 'main', inputs: { url: 'https://shop.example.com', interact: 'false' } });
  expect(dispatched!.inputs.request).toMatch(/^#\w+$/);
  const list = page.getByRole('navigation', { name: 'Features to test' });
  await list.getByRole('button', { name: /Place order.*Broke/ }).click();
  await expect(page.getByRole('img', { name: /The page after “It can be reached” on Place order/ })).toHaveAttribute('src', pixel);

  // Disconnecting forgets the token.
  await page.getByRole('button', { name: 'Disconnect GitHub' }).click();
  await expect(page.getByLabel('GitHub token')).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('Connect GitHub signs in through the CodeDNA GitHub App with one click', async ({ page }) => {
  const repo = { ...bundle(), id: 'gh-acme-shop', name: 'acme/shop', source: 'github' } as RepoBundle;
  await page.route('**/api/github/bundle/gh-acme-shop', (route) => route.fulfill({ json: repo }));
  await page.route('**/api/github/auth/config', (route) => route.fulfill({ json: { enabled: true, installUrl: 'https://github.com/apps/codedna-qa/installations/new' } }));
  // GitHub's approve page is skipped: the sign-in comes straight back with a token.
  await page.route('**/api/github/auth/start?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('return')).toBe('/r/gh-acme-shop/qa');
    return route.fulfill({ status: 302, headers: { Location: '/r/gh-acme-shop/qa#codedna-github=ghu_apptokenabcdefghijklmnop&expires=28800' } });
  });
  let installed = false;
  await page.route('https://api.github.com/**', (route) => {
    expect(route.request().headers().authorization).toBe('Bearer ghu_apptokenabcdefghijklmnop');
    const path = new URL(route.request().url()).pathname;
    if (!installed) return route.fulfill({ status: 404, json: { message: 'Not Found' } });
    if (path === '/repos/acme/shop') return route.fulfill({ json: { default_branch: 'main' } });
    return route.fulfill({ json: { state: 'active' } });
  });

  await page.goto('/r/gh-acme-shop/qa');
  await page.getByRole('group', { name: 'What to test' }).getByRole('button', { name: /Single features/ }).click();
  await page.getByLabel('Your app’s address').fill('https://shop.example.com');
  await expect(page.getByLabel('GitHub token')).toBeHidden();
  await page.getByRole('button', { name: 'Connect GitHub' }).click();

  // Back on the page, the token is out of the address; the app isn't on the repo yet.
  await expect(page.getByText(/CodeDNA can’t see acme\/shop yet/)).toBeVisible();
  expect(page.url()).not.toContain('codedna-github');
  await expect(page.getByRole('link', { name: 'Install the CodeDNA app on acme/shop ↗' })).toHaveAttribute('href', 'https://github.com/apps/codedna-qa/installations/new');
  installed = true;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('button', { name: 'Test all flows' })).toBeEnabled();

  // GitHub can't reach localhost: the button greys out and says why.
  await page.getByLabel('Your app’s address').fill('http://localhost:3000');
  await expect(page.getByRole('button', { name: 'Test all flows' })).toBeDisabled();
  await expect(page.getByText(/GitHub’s machines can’t reach localhost/)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'GitHub can’t reach localhost' })).toBeVisible();
  await page.getByLabel('Your app’s address').fill('https://shop.example.com');
  await expect(page.getByRole('button', { name: 'Test all flows' })).toBeEnabled();

  // Still connected after a reload; Disconnect forgets it.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Test all flows' })).toBeEnabled();
  await page.getByRole('button', { name: 'Disconnect GitHub' }).click();
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toBeVisible();
});

test('user journeys are drawn as a map, with the point that broke and its HTTP answer, and can be edited', async ({ page }) => {
  const journey = buildJourneys(bundle().features).find((item) => item.title === 'Place order')!;
  const report = {
    version: 1,
    repoId: 'snackshop',
    repoName: 'Snackshop',
    appUrl: 'http://localhost:3000',
    mode: 'full',
    runId: 'run-20261110-100000',
    createdAt: '2026-11-10T10:00:00Z',
    tool: { name: 'codedna', version: '0.0.0' },
    suites: [
      {
        runner: 'journeys',
        title: 'User journeys',
        status: 'failed',
        startedAt: '2026-11-10T10:00:00Z',
        durationMs: 5000,
        checks: [
          {
            id: `journey:${journey.id}`,
            journeyId: journey.id,
            title: 'Place order',
            status: 'failed',
            detail: 'Server answers: The server failed: it answered 500.',
            steps: [
              { nodeId: '0.open', kind: 'open', label: 'Open /', status: 'passed', http: { method: 'GET', url: 'http://localhost:3000/', status: 200, durationMs: 40 } },
              { nodeId: '1.find', kind: 'find', label: 'Find “Go to checkout”', status: 'passed' },
              { nodeId: '1.press', kind: 'press', label: 'Click “Go to checkout”', status: 'passed' },
              { nodeId: '1.result', kind: 'result', label: 'Opens /checkout', status: 'passed' },
              { nodeId: '2.find', kind: 'find', label: 'Find “Place order”', status: 'passed' },
              { nodeId: '2.fill', kind: 'fill', label: 'Fill in the form', status: 'passed' },
              { nodeId: '2.press', kind: 'press', label: 'Press “Place order”', status: 'passed' },
              { nodeId: '2.request', kind: 'request', label: 'Send to the server', status: 'passed', http: { method: 'POST', url: 'http://localhost:3000/checkout', status: 500, durationMs: 120 } },
              { nodeId: '2.server', kind: 'server', label: 'Server answers', status: 'failed', detail: 'The server failed: it answered 500.', http: { method: 'POST', url: 'http://localhost:3000/checkout', status: 500, durationMs: 120 } },
              { nodeId: '2.result', kind: 'result', label: 'What happens next', status: 'skipped', detail: 'Not reached.' },
            ],
          },
        ],
      },
    ],
  };
  await page.goto('/r/snackshop/qa');
  await expect(page.getByRole('group', { name: 'What to test' }).getByRole('button', { name: /User journeys/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('QA report file').setInputFiles({ name: 'qa-report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });

  // The broken journey opens first, on the point that broke, with its request and answer.
  const list = page.getByRole('navigation', { name: 'Journeys' });
  await expect(list.getByRole('button', { name: /Place order.*Broke/ })).toHaveAttribute('aria-current', 'true');
  const map = page.getByRole('region', { name: 'Journey map' });
  await expect(map.getByRole('button', { name: /^Server answers: Broke, POST answered 500/ })).toHaveAttribute('aria-pressed', 'true');
  const point = page.getByRole('region', { name: 'This point' });
  await expect(point.getByText('POST http://localhost:3000/checkout')).toBeVisible();
  await expect(point.getByText('The server failed: it answered 500.')).toBeVisible();
  await expect(map.getByRole('button', { name: /^What happens next: Skipped/ })).toBeVisible();
  // Picking another point shows it.
  await map.getByRole('button', { name: /^Open \/: Passed/ }).click();
  await expect(point.getByText('GET http://localhost:3000/')).toBeVisible();
  // Signing in uses the repo's secrets on the hosted site.
  await expect(page.getByText('CODEDNA_QA_EMAIL', { exact: true })).toBeVisible();

  // Rename it; on the hosted site edits stay in this browser, with the file to add to the repo.
  await page.getByRole('button', { name: 'Edit journey' }).click();
  await page.getByLabel('Journey name').fill('Buy snacks');
  await page.getByRole('button', { name: 'Move step 2 up' }).click();
  await page.getByRole('button', { name: 'Move step 1 down' }).click();
  await page.getByRole('button', { name: 'Save journey' }).click();
  await expect(list.getByRole('button', { name: /Buy snacks\s*edited/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy codedna.journeys.json' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Journeys' }).getByRole('button', { name: /Buy snacks/ })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});
