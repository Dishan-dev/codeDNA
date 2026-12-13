/** Self-contained helpers emitted with the specs that use them. */
export const openTestPage = String.raw`async function openPage(page: Page, url: URL, allowWrites: boolean) {
  await page.route('**/*', (route) => {
    const request = route.request();
    const read = ['GET', 'HEAD', 'OPTIONS'].includes(request.method());
    const own = new URL(request.url()).origin === url.origin;
    if ((!read && (!allowWrites || !own)) || (request.isNavigationRequest() && !own)) {
      return route.abort('blockedbyclient');
    }
    return route.fallback();
  });

  const response = await page.goto(url.href);
  expect(response?.ok(), 'The flow page should open').toBe(true);
  expect(new URL(page.url()).origin).toBe(url.origin);
}`;

export const watchTestPage = String.raw`function watchPage(page: Page, origin: string, matchesRequest: (request: Request) => boolean) {
  const crashes: string[] = [];
  const serverErrors: number[] = [];
  const requests: Request[] = [];
  const responses: Response[] = [];

  page.on('pageerror', (error) => crashes.push(error.message));
  page.on('request', (request) => {
    if (matchesRequest(request)) requests.push(request);
  });
  page.on('response', (response) => {
    if (new URL(response.url()).origin !== origin) return;
    if (response.status() >= 500) serverErrors.push(response.status());
    if (matchesRequest(response.request())) responses.push(response);
  });
  return { crashes, serverErrors, requests, responses };
}`;

export const fillTestForm = String.raw`type FieldRule = { field?: string; kind: string; value?: number };

async function fillForm(trigger: Locator, scenario: string, sample: string, rules: FieldRule[], number?: number) {
  const form = trigger.locator('xpath=ancestor::form[1]');
  test.skip(!(await form.count()), 'The trigger needs an HTML form or project-specific field locators.');
  test.skip(await form.locator('input[type=password], input[type=file], [autocomplete^=cc-]').count() > 0,
    'Add a project-specific test fixture for this form.');
  test.skip(await form.locator('input:is([type=checkbox], [type=radio])[required]:enabled').count() > 0,
    'Choose the required checkbox or radio value for this form.');

  const controls = form.locator('input:is([type=text], [type=email], [type=url], [type=tel], [type=number], [type=search], [type=date], :not([type])), textarea, select');
  const fields = await controls.evaluateAll((nodes) => nodes.flatMap((node, index) => {
    const element = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (element.matches(':disabled, [readonly]') || !element.getClientRects().length) return [];
    return [{
      index,
      label: element.labels?.[0]?.textContent?.trim() || element.getAttribute('aria-label') || '',
      name: element.name || element.id,
      type: element.type,
      required: element.required,
      minimum: element.getAttribute('min'),
      maximum: element.getAttribute('max'),
      minLength: 'minLength' in element ? element.minLength : -1,
      maxLength: 'maxLength' in element ? element.maxLength : -1,
    }];
  }));

  test.skip(!fields.length, 'Add the fields for this flow.');
  const ruleFor = (field: (typeof fields)[number], kind: string) => rules.find((rule) =>
    rule.field && [field.name, field.label].some((label) => label.toLowerCase() === rule.field?.toLowerCase())
    && rule.kind === kind);
  const textField = (field: (typeof fields)[number]) => ['text', 'textarea', 'search'].includes(field.type);

  const changes = fields.flatMap((field) => {
    let value: string | undefined;
    if (scenario === 'wrong-format' && (field.type === 'email' || (textField(field) && ruleFor(field, 'email')))) value = 'not-an-email';
    if (scenario === 'wrong-format' && (field.type === 'url' || (textField(field) && ruleFor(field, 'url')))) value = 'not-a-url';
    if (scenario === 'too-long' && textField(field)) value = 'x'.repeat(5000);
    if (scenario === 'emoji-unicode' && textField(field)) value = 'Testing 日本語 😀';
    if (scenario === 'whitespace-only' && textField(field) && (field.required || ruleFor(field, 'required'))) value = '   ';
    if (scenario === 'negative-zero-decimal' && field.type === 'number') value = String(number);
    if (scenario === 'boundary') {
      const min = ruleFor(field, 'min')?.value ?? (field.minimum === null ? undefined : Number(field.minimum));
      const max = ruleFor(field, 'max')?.value ?? (field.maximum === null ? undefined : Number(field.maximum));
      const minLength = ruleFor(field, 'min-length')?.value ?? field.minLength;
      const maxLength = ruleFor(field, 'max-length')?.value ?? field.maxLength;
      if (field.type === 'number' && Number.isFinite(min)) value = String(min! - 1);
      else if (field.type === 'number' && Number.isFinite(max)) value = String(max! + 1);
      else if (textField(field) && minLength > 1 && minLength <= 5000) value = 'x'.repeat(minLength - 1);
      else if (textField(field) && maxLength >= 0 && maxLength < 5000) value = 'x'.repeat(maxLength + 1);
    }
    return value === undefined ? [] : [{ index: field.index, value }];
  });
  const changed = changes[0];
  const edgeCase = ['wrong-format', 'boundary', 'too-long', 'emoji-unicode', 'whitespace-only', 'negative-zero-decimal'].includes(scenario);
  test.skip(edgeCase && !changed, 'The form has no field for this input case.');

  let invalidNumber = false;
  for (const field of fields) {
    const labelled = form.getByLabel(field.label, { exact: true });
    const control = field.label && await labelled.count() === 1 ? labelled : controls.nth(field.index);
    if (field.type.startsWith('select')) {
      const options = await control.locator('option:enabled').evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
      const option = scenario === 'empty' ? options.find((value) => value === '') : options.find(Boolean);
      if (option !== undefined) await control.selectOption(option);
      continue;
    }

    let value = 'QA test';
    if (field.type === 'email' || ruleFor(field, 'email') || /e-?mail/i.test(field.name)) value = 'qa+' + sample + '@example.test';
    else if (field.type === 'url' || ruleFor(field, 'url')) value = 'https://example.test';
    else if (field.type === 'tel') value = '+15550100';
    else if (field.type === 'date') value = '2030-01-15';
    else if (field.type === 'number') value = field.minimum || String(ruleFor(field, 'min')?.value ?? 1);
    else if (textField(field)) value = value.padEnd(Math.min(5000, Math.max(value.length, ruleFor(field, 'min-length')?.value ?? field.minLength)), 'x');
    if (field.maxLength >= 0 && field.type !== 'email') value = value.slice(0, field.maxLength);

    const special = changed?.index === field.index ? changed.value : undefined;
    await control.fill(scenario === 'empty' ? '' : special ?? value);
    if (special !== undefined && scenario === 'negative-zero-decimal') {
      const min = ruleFor(field, 'min')?.value;
      const max = ruleFor(field, 'max')?.value;
      invalidNumber = await control.evaluate((node) => !(node as HTMLInputElement).validity.valid)
        || (min !== undefined && number! < min) || (max !== undefined && number! > max)
        || (!!ruleFor(field, 'integer') && !Number.isInteger(number));
    }
  }
  return invalidNumber;
}`;

export const expectTestFeedback = String.raw`async function expectFeedback(page: Page, before: string, useNativeValidation: boolean) {
  const original = new Set(before.split('\n').map((line) => line.trim()));
  await expect.poll(async () => {
    if (useNativeValidation && await page.locator('input:invalid, textarea:invalid, select:invalid').first().isVisible()) return true;
    const after = await page.locator('body').innerText();
    return after.split('\n').some((line) => !original.has(line.trim()) &&
      /\b(?:required|invalid|error|failed|could not|try again|already|offline|please enter|too (?:long|short)|at least)\b/i.test(line));
  }).toBe(true);
}`;

export const expectTestRecovery = String.raw`async function expectRecovery(page: Page, before: string) {
  const original = new Set(before.split('\n').map((line) => line.trim()));
  await expect.poll(async () => {
    if (await page.evaluate(() => document.contentType === 'application/json')) return false;
    const feedback = await page.locator('body').innerText();
    const error = feedback.split('\n').some((line) => !original.has(line.trim()) &&
      /\b(?:error|failed|offline|could not|try again|unavailable|timed out)\b/i.test(line));
    const busy = await page.locator('[aria-busy=true]:visible, [role=progressbar]:visible, progress:visible, .spinner:visible, .loading-spinner:visible, [data-loading=true]:visible').count();
    return error && busy === 0;
  }, { timeout: 10_000 }).toBe(true);
}`;
