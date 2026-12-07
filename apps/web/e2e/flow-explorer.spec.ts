import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function openPlaceOrder(page: Page) {
  await page.goto('/r/snackshop');
  await page.getByRole('link', { name: /Place order/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Place order' })).toBeVisible();
  return page.getByRole('group', { name: 'Flow map: Place order' });
}

test('the flow opens as a map: Screen, Server and Database lanes, the gate and its exit, and the data on the arrows', async ({ page }) => {
  const map = await openPlaceOrder(page);
  await expect(map).toBeVisible();
  // Every traced stop and check is a node, in order; the gate shows where a failed check goes.
  await expect(map.getByRole('button', { name: /^1 of 11\. Screen: The order form/ })).toBeVisible();
  await expect(map.getByRole('button', { name: /^5 of 11\. Check: Signed in\? if \(!session\)\. No → \/login\./ })).toBeAttached();
  await expect(map.getByRole('button', { name: /Can’t see: Database rules/ })).toBeAttached();
  await expect(map.getByRole('button', { name: /Helper: notify\. lib\/notify\.ts\. Not tested\. 1 unknown part/ })).toBeAttached();
  // The fields the code sends from the form to the server sit on that arrow.
  await expect(map.getByText('productId', { exact: true }).first()).toBeVisible();
  await expect(map.getByText('quantity', { exact: true }).first()).toBeVisible();

  // Picking a node fills the inspector: what it is, its file, its steps and the picked step's code.
  await map.getByRole('button', { name: /^2 of 11\. Server: Server code for orders/ }).click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByRole('heading', { level: 2, name: 'Server code for orders' })).toBeVisible();
  await inspector.getByRole('button', { name: /^:10 / }).click();
  await expect(inspector).toContainText('app/actions/orders.ts:10');
  await expect(inspector.getByRole('figure')).toContainText('getSession');
  // Developer details keep the raw facts.
  await inspector.getByText('Developer details').click();
  await expect(inspector).toContainText('How CodeDNA knows');
  // The file card is one step away.
  await inspector.getByRole('link', { name: 'About orders.ts →' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Server code for orders' })).toBeVisible();
});

test('the keyboard walks the map stop by stop, and + / − / 0 zoom', async ({ page }) => {
  const map = await openPlaceOrder(page);
  await map.locator('[aria-current="step"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(map.locator('[aria-current="step"]')).toHaveAccessibleName(/^2 of 11\. Server/);
  await expect(map.locator('[aria-current="step"]')).toBeFocused();
  await page.keyboard.press('End');
  await expect(map.locator('[aria-current="step"]')).toHaveAccessibleName(/^11 of 11\./);
  await page.keyboard.press('Home');
  await expect(map.locator('[aria-current="step"]')).toHaveAccessibleName(/^1 of 11\./);
  // The inspector's own buttons walk too.
  await page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: 'Next stop' }).click();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByRole('heading', { level: 2 })).toHaveText('Server code for orders');
  const zoom = page.getByRole('group', { name: 'Zoom' });
  const level = zoom.getByText(/^\d+%$/);
  const before = await level.textContent();
  await map.locator('[aria-current="step"]').focus();
  await page.keyboard.press('-');
  await expect(level).not.toHaveText(before!);
  await zoom.getByRole('button', { name: 'Fit the whole flow' }).click();
  // Fitted (the camera glides there unless motion is reduced), the last stop is in sight inside the map.
  const box = (await map.boundingBox())!;
  const lastStop = map.getByRole('button', { name: /^11 of 11\./ });
  await expect.poll(async () => {
    const last = (await lastStop.boundingBox())!;
    return last.x + last.width <= box.x + box.width + 1 && last.x >= box.x - 1;
  }).toBe(true);
});

test('a branch in the code can be followed the other way, and back', async ({ page }) => {
  const map = await openPlaceOrder(page);
  await map.getByRole('button', { name: /Check: Signed in\?/ }).click();
  await map.getByRole('button', { name: 'No → /login', exact: true }).click();
  // The map now shows the way the code takes when the check fails: it ends at the redirect.
  await expect(page.getByText('Showing another way through the code.')).toBeVisible();
  await expect(map.getByRole('button', { name: /^6 of 6\./ })).toBeAttached();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector).toContainText('Sends you to /login');
  // The gate's inspector shows both ways and which one the map is showing.
  await map.getByRole('button', { name: /Check: Signed in\?/ }).click();
  await expect(inspector.getByRole('button', { name: /Yes.*Sends you to \/login.*Shown on the map/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back to the usual way' }).first().click();
  await expect(map.getByRole('button', { name: /^11 of 11\./ })).toBeAttached();
  await expect(page.getByText('Showing another way through the code.')).toBeHidden();
});

test('the map has a list view for reading in order, and the choice is remembered', async ({ page }) => {
  await openPlaceOrder(page);
  await page.getByRole('group', { name: 'Show the flow as' }).getByRole('button', { name: 'List' }).click();
  const trip = page.getByRole('list', { name: 'The trip through the files' });
  await expect(trip.getByText('No → /login')).toBeVisible();
  await expect(trip.getByText('saves: userId, productId, quantity')).toBeVisible();
  await expect(page.getByRole('group', { name: /Flow map/ })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('list', { name: 'The trip through the files' })).toBeVisible();
});

test('the map and its inspector pass the accessibility checks', async ({ page }) => {
  await openPlaceOrder(page);
  await page.getByRole('group', { name: 'How much to show' }).getByRole('button', { name: 'Details' }).click();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('a flow opens full screen with every flow beside it, and switching flows keeps it full screen', async ({ page }) => {
  await openPlaceOrder(page);
  await page.getByRole('button', { name: 'Full screen' }).click();
  const stage = page.getByRole('dialog', { name: 'Flow map, full screen: Place order' });
  await expect(stage.getByRole('group', { name: 'Flow map: Place order' })).toBeVisible();
  await expect(stage.getByRole('button', { name: 'Exit full screen' })).toBeFocused();
  const flows = stage.getByRole('navigation', { name: 'Flows' });
  await expect(flows.getByRole('link', { name: /Place order/ })).toHaveAttribute('aria-current', 'page');
  // Another flow, straight from the sidebar: still full screen, now on that flow.
  await flows.getByRole('link', { name: /Apply coupon/ }).click();
  await expect(page.getByRole('dialog', { name: 'Flow map, full screen: Apply coupon' }).getByRole('group', { name: 'Flow map: Apply coupon' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Apply coupon' })).toBeAttached();
  const results = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => violation.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Flow map: Apply coupon' })).toBeVisible();
});

test('the app map opens full screen; picking a line frames it and leads to its flow, still full screen', async ({ page }) => {
  await page.goto('/r/snackshop');
  await page.getByRole('region', { name: 'The app as a map' }).getByRole('button', { name: 'Full screen' }).click();
  const stage = page.getByRole('dialog', { name: /Transit map of snackshop, full screen/i });
  await expect(stage.getByRole('group', { name: /Transit map of/ })).toBeVisible();
  await stage.getByRole('navigation', { name: 'Lines' }).getByRole('button', { name: /Place order/ }).click();
  await expect(stage.getByRole('list', { name: 'Stations on Place order' })).toBeVisible();
  await stage.getByRole('link', { name: /Explore this flow/ }).click();
  await expect(page.getByRole('dialog', { name: 'Flow map, full screen: Place order' })).toBeVisible();
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Place order' })).toBeVisible();
});
