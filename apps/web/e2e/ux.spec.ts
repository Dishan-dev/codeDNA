import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function noSeriousAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('a possible problem leads from Home to the flow, explained in plain words with the line of code', async ({ page }) => {
  await page.goto('/r/snackshop');
  // Home marks what reading the code found, apart from test results.
  const lines = page.getByRole('region', { name: 'Lines' });
  const row = (title: string) => lines.getByRole('listitem').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  await expect(row('Save to favorites')).toContainText('Not tested');
  await expect(row('Save to favorites')).toContainText(/\d+ to check in the code/);
  await expect(row('Place order')).toContainText('1 unknown part');
  await row('Save to favorites').getByRole('link', { name: 'Save to favorites' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Save to favorites' })).toBeVisible();
  const findings = page.getByRole('region', { name: /Worth a look in the code/ });
  await expect(findings).toContainText('not a proven bug');
  await expect(findings.getByRole('heading', { name: /changes data without a sign-in check/ })).toBeVisible();
  await expect(findings.getByText('app/actions/favorites.ts:6').first()).toBeVisible();
  // "Show the code" picks the step it points at.
  await findings.getByRole('button', { name: 'Show the code' }).first().click();
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('app/actions/favorites.ts');
  // The key says how to read the trip.
  await expect(page.getByRole('list', { name: 'How to read this trip' })).toContainText('Unknown: decided while the app runs');
  await noSeriousAxe(page);
});

test('on a phone, the picked step’s code opens right under it, and the keyboard reaches it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/r/snackshop');
  await page.getByRole('link', { name: /Place order/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Place order' })).toBeVisible();
  // The map opens first on a phone too; the list reads the same flow in order.
  await expect(page.getByRole('group', { name: 'Flow map: Place order' })).toBeVisible();
  await page.getByRole('group', { name: 'Show the flow as' }).getByRole('button', { name: 'List' }).click();
  const findings = page.getByRole('region', { name: /Worth a look in the code/ });
  const show = findings.getByRole('button', { name: 'Show the code' });
  await show.focus();
  await page.keyboard.press('Enter');
  // The side panel is for wide screens; on a phone the code sits inside the stop.
  await expect(page.getByRole('complementary', { name: 'The code' })).toBeHidden();
  const stop = page.getByRole('list', { name: 'The trip through the files' }).getByRole('listitem').filter({ has: page.getByRole('button', { name: /Helper: notify/ }) });
  await expect(stop.getByText('lib/notify.ts').last()).toBeInViewport();
  await expect(stop).toContainText('NOTIFY_CHANNEL');
  // Code names show as code, not with their backticks.
  await expect(stop).not.toContainText('`NOTIFY_CHANNEL`');
  // Unknown parts are marked as unknown, not as errors.
  await expect(stop).toContainText('Unknown: CodeDNA couldn’t see one part here');
  await noSeriousAxe(page);
});

test('What to fix, before any test, says what to do next', async ({ page }) => {
  await page.goto('/r/snackshop/broken');
  await expect(page.getByRole('heading', { name: 'Not tested yet' })).toBeVisible();
  await page.getByRole('link', { name: /to check in the code/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Test your app' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test a deployed site' })).toBeVisible();
});
