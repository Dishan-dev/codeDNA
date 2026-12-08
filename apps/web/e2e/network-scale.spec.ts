import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { RepoBundle } from '@codedna/shared';

/** Many flows share the same services, as in a medium-sized admin/customer application. */
function largeBundle(): RepoBundle {
  const source = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
  const order = source.features.find((feature) => feature.title === 'Place order')!;
  const groups = ['Admin', 'Bank customer', 'Bank officer', 'Signing in'];
  const features = groups.flatMap((section, group) => Array.from({ length: group === 3 ? 2 : 12 }, (_, index) => ({
    ...order, id: `large-${group}-${index}`, key: `large-${group}-${index}`, title: `${section} flow ${index + 1}`, section, area: section,
    page: `/${section.toLowerCase().replaceAll(' ', '-')}/page-${index + 1}`, pageTitle: `${section} page ${index + 1}`,
  })));
  return {
    ...source, id: 'large-map', name: 'Bank workspace', features,
    slugs: Object.fromEntries(features.map((feature) => [feature.id, feature.id])),
    plan: { ...source.plan, areas: groups.map((title) => ({ title, summary: title, lessonIds: [], featureIds: features.filter((feature) => feature.section === title).map((feature) => feature.id) })) },
  };
}

test.beforeEach(async ({ page }) => {
  await page.route('**/starters/large-map.json', (route) => route.fulfill({ json: largeBundle() }));
  await page.goto('/r/large-map');
});

test('large app maps start with parts, then isolate a flow without unrelated stations', async ({ page }) => {
  const section = page.getByRole('region', { name: 'The app as a map' });
  const overview = section.getByRole('region', { name: 'App map overview' });
  await expect(overview).toBeVisible();
  await expect(section.getByRole('group', { name: 'Transit map of Bank workspace' })).toHaveCount(0);
  await overview.getByRole('button', { name: /^Bank officer / }).click();
  const flows = section.getByRole('region', { name: 'Flows in Bank officer' });
  await expect(flows.getByRole('heading', { name: 'Bank officer', exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Flows in Bank officer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(flows).toBeVisible();
  await flows.getByRole('searchbox').fill('flow 12');
  await flows.getByRole('button', { name: /Bank officer flow 12/ }).click();
  const map = section.getByRole('group', { name: 'Transit map of Bank workspace' });
  await expect(map).toBeVisible();
  await expect(section.getByRole('status')).toContainText('1 of 38 flows');
  await expect(map.getByRole('button', { name: /2 lines:/ })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Stations on Bank officer flow 12' })).toBeVisible();
  const first = map.getByRole('button', { name: /^Screen:/ }).first();
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(map.locator('[aria-current="location"]')).toBeFocused();
  await section.getByRole('button', { name: 'Back to Bank officer' }).click();
  await expect(flows).toBeVisible();
  await section.getByRole('combobox', { name: 'Map part' }).selectOption('Signing in');
  await expect(section.getByRole('status')).toContainText('2 of 38 flows');
  await expect(map).toBeVisible();
});

test('overview search, full screen and mobile keep large maps usable', async ({ page }) => {
  const section = page.getByRole('region', { name: 'The app as a map' });
  await section.getByRole('searchbox').fill('/bank-customer/page-11');
  await section.getByRole('button', { name: /Bank customer flow 11/ }).click();
  await expect(section.getByRole('status')).toContainText('1 of 38 flows');
  await section.getByRole('button', { name: 'Full screen' }).click();
  const stage = page.getByRole('dialog', { name: /Transit map of Bank workspace, full screen/ });
  await expect(stage.getByRole('status')).toContainText('1 of 38 flows');
  await page.keyboard.press('Escape');
  await expect(stage).toHaveCount(0);
  await section.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section.getByRole('region', { name: 'App map overview' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page }).include('section[aria-labelledby="network-heading"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? '')).map((violation) => violation.id)).toEqual([]);
});

test('the big-picture map shows every part as a line and opens one', async ({ page }) => {
  const overview = page.getByRole('region', { name: 'App map overview' });
  const map = overview.getByRole('group', { name: /^Map of 4 parts/ });
  await expect(map).toBeVisible();
  await expect(map.getByRole('button')).toHaveCount(4);
  await expect(overview.getByRole('list', { name: 'Shared files' })).toBeVisible();
  await page.screenshot({ path: process.env.CODEDNA_SHOT ?? 'test-results/part-map.png', fullPage: true });
  expect((await new AxeBuilder({ page }).include('[aria-label="App map overview"]').withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
  const admin = map.getByRole('button', { name: /^Admin: 12 flows/ });
  await admin.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Flows in Admin' })).toBeVisible();
});
