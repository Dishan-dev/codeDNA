import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('help and privacy are reachable from the product and readable on mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Documentation' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documentation' })).toBeVisible();
  await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Troubleshoot an import' }).click();
  const troubleshooting = page.getByRole('region', { name: 'Troubleshoot an import' });
  await troubleshooting.locator('summary').filter({ hasText: 'Find the flows and build lessons' }).click();
  await expect(troubleshooting.getByText(/The download has reached analysis/)).toBeVisible();

  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByText(/accessible without authentication/)).toBeVisible();
  const retention = page.getByRole('region', { name: 'How long information remains' });
  await expect(retention).toContainText('Vercel’s shared cache entries are set to expire after about one day');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Browser storage and cookies' }).click();
  await expect(page.getByRole('region', { name: 'Browser storage details' })).toBeVisible();
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.filter((item) => ['serious', 'critical'].includes(item.impact ?? '')).map((item) => item.id)).toEqual([]);

  await page.goto('/r/snackshop');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('navigation', { name: 'Repository' }).getByRole('link', { name: 'Documentation', exact: true }).click();
  await expect(page).toHaveURL(/\/docs$/);
});
