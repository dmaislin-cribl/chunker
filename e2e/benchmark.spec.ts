// 1.3.137: New benchmark's Searches step lists every search with its KQL, never mv-expands by default,
// gives record searches a shorter window by themselves, and lets you reorder, remove and add searches.
import { expect, test } from './fixtures';

test('Searches step: KQL shown, no mv-expand, record searches on a short window, manage the list', async ({ page }) => {
  await page.goto('/benchmarks/new');
  await page.getByLabel('Datasets to compare').first().click();
  for (const id of ['cloudtrail_archive', 'cloudtrail_lh']) await page.getByRole('option', { name: new RegExp(id) }).first().click();
  await page.keyboard.press('Escape');
  await page.getByText('24h', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Check the datasets' }).click();
  await expect(page.locator('[data-bench-look]')).toContainText('Records', { timeout: 15_000 });
  await page.getByRole('button', { name: /^Next/ }).first().click();

  // 1.3.139: the same search on every dataset, and no count of the records by default.
  await expect(page.locator('[data-bench-same-search]')).toContainText('Same search on every dataset');
  const searches = page.locator('[data-bench-searches]');
  await expect(searches.locator('[data-bench-queries]').first()).toBeVisible();
  const texts = await searches.locator('pre').allInnerTexts();
  for (const bad of ['mv-expand', 'array_length', 'parse_json']) expect(texts).not.toContainEqual(expect.stringContaining(bad));
  await expect(page.locator('[data-bench-picked="records"]')).toHaveCount(0);
  await expect(page.locator('[data-bench-picked="groupBy"]').getByLabel('Reads')).toContainText('The whole window');
  await expect(page.locator('[data-bench-picked="count"]').getByLabel('Reads')).toContainText('The whole window');
  // Count the records can still be added: it reads a shorter window by itself.
  await page.locator('[data-bench-add]').locator('.bench-add-row', { hasText: 'Count the records' }).getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('[data-bench-picked="records"]').getByLabel('Reads')).toContainText('Last hour');

  // Reorder, remove, add back.
  const order = async () => page.locator('[data-bench-picked]').evaluateAll((els) => els.map((e) => e.getAttribute('data-bench-picked')));
  const before = await order();
  await page.getByRole('button', { name: `Move Count the events up` }).click();
  expect((await order()).indexOf('count')).toBe(before.indexOf('count') - 1);
  await page.getByRole('button', { name: 'Remove Count the events' }).click();
  await expect(page.locator('[data-bench-picked="count"]')).toHaveCount(0);
  await page.locator('[data-bench-add]').locator('.bench-add-row', { hasText: 'Count the events' }).getByRole('button', { name: 'Add' }).click();
  expect((await order()).at(-1)).toBe('count');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

// 1.3.138: save a template at any step, start from it, go back with Previous or the Back to links;
// on a finished benchmark, Edit searches, the Search jobs history and the sample report.
test('templates, Previous and Back to, then Edit searches and Search jobs on a benchmark', async ({ page }) => {
  await page.goto('/benchmarks/new');
  await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await page.getByLabel('Datasets to compare').first().click();
  await page.getByRole('option', { name: /cloudtrail_archive/ }).first().click();
  await page.keyboard.press('Escape');
  await page.getByText('24h', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Check the datasets' }).click();
  await expect(page.locator('[data-bench-look]')).toContainText('Records', { timeout: 15_000 });
  await page.getByRole('button', { name: /^Next/ }).first().click();
  await page.getByRole('button', { name: 'Remove Count the events' }).click();

  await page.getByRole('button', { name: 'Save as template…' }).click();
  const dialog = page.locator('[data-save-template]');
  await dialog.getByLabel('Name').fill('E2E CloudTrail');
  await expect(dialog).toContainText('opens at step 2');
  await page.getByRole('button', { name: 'Save template' }).click();

  await page.locator('[data-bench-back]').getByRole('button', { name: /1\. Datasets and time/ }).click();
  await expect(page.getByRole('heading', { name: /^Step 1 of 4/ })).toBeVisible();
  const tpl = page.locator('[data-bench-template="e2e-cloudtrail"]');
  await expect(tpl).toContainText('the newest 24h');

  // A fresh page, started from the template: it checks the datasets and opens at Searches, as saved.
  await page.goto('/benchmarks/new?template=e2e-cloudtrail');
  await expect(page.getByRole('heading', { name: /^Step 2 of 4/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-bench-picked="count"]')).toHaveCount(0);
  await expect(page.locator('[data-bench-picked="groupBy"]')).toBeVisible();
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByRole('heading', { name: /^Step 1 of 4/ })).toBeVisible();

  // A finished benchmark: Search jobs, and Edit searches drops only what changes.
  await page.goto('/benchmarks/previewbench1');
  await expect(page.locator('[data-bench-jobs]')).toContainText('Search jobs');
  await page.getByRole('button', { name: 'Edit searches…' }).click();
  const edit = page.locator('[data-bench-edit]');
  const first = edit.locator('[data-bench-edit-row]').first();
  await first.getByRole('button', { name: /^Remove / }).click();
  await expect(first).toContainText('Removed');
  await expect(edit).toContainText(/Saving drops \d+ timed/);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

// 1.3.139: the report leads with the executive summary (written by you, then the datasets compared and
// their event sizes); an older benchmark offers the same search on every dataset.
test('executive summary first, datasets compared, and the same search on an older benchmark', async ({ page }) => {
  await page.goto('/benchmarks/previewbench2');
  const report = page.locator('[data-level="executive"]');
  await expect(report).toBeVisible();
  const top = async (sel: string) => page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  expect(await top('[data-level="executive"]')).toBeLessThan(await top('[data-bench-comparison]'));
  await expect(report.locator('[data-bench-datasets]')).toContainText('Datasets compared');
  await expect(report.locator('[data-bench-datasets]')).toContainText('cloudtrail_records');
  await expect(report.locator('[data-bench-sizes]')).toContainText('One event in');
  await report.getByRole('button', { name: 'Write a summary' }).click();
  await page.getByLabel('Executive summary').fill('Lakehouse answers every question in about a second.');
  await page.getByRole('button', { name: 'Save summary' }).click();
  await expect(report.locator('[data-bench-note]')).toContainText('Lakehouse answers every question in about a second.');
  await expect(report).not.toContainText(/out of memory/i);

  const offer = page.locator('[data-bench-same-search-offer]');
  await expect(offer).toBeVisible();
  await offer.getByRole('button', { name: 'Use the same search on every dataset' }).click();
  // 1.3.140: every search that will run is shown with its dataset and exact query before anything runs.
  const ask = page.locator('[data-bench-run-preview]');
  await expect(ask).toBeVisible();
  await expect(ask.locator('pre').first()).toContainText('dataset="');
  expect(await ask.locator('pre').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Use the same search', exact: true }).click();
  await expect(offer).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('[data-bench-comparison]')).not.toContainText('Records as arrays');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

// 1.3.143: the benchmark's settings in one card (rounds, rows, timeout, canceled searches with Remove),
// Executive summary… in the header, and a comment on each test's results.
test('settings card, remove canceled searches, summary from the header and test comments', async ({ page }) => {
  await page.goto('/benchmarks/previewbench1');
  const card = page.locator('[data-bench-settings]');
  await expect(card.locator('[data-bench-setting="rounds"]')).toContainText('Run the searches again adds 1 round');
  await expect(card.locator('[data-bench-setting="timeout"]')).toContainText('minutes');
  await expect(card.locator('[data-bench-setting="canceled"]')).toContainText('1 in the results');
  await card.locator('[data-bench-remove-canceled]').getByRole('button').click();
  await expect(page.getByRole('dialog')).toContainText('Did not finish in');
  await page.getByRole('button', { name: 'Remove them' }).click();
  await expect(card.locator('[data-bench-setting="canceled"]')).toContainText('None.');

  await page.getByRole('button', { name: 'Executive summary…' }).click();
  await page.getByLabel('Executive summary').fill('Lakehouse is the one to keep.');
  await page.getByRole('button', { name: 'Save summary' }).click();
  await expect(page.locator('[data-bench-note]')).toContainText('Lakehouse is the one to keep.');

  await page.getByRole('radio', { name: 'Intermediate' }).or(page.getByRole('button', { name: 'Intermediate' })).first().click();
  const level = page.locator('[data-level="intermediate"]');
  await level.locator('[data-bench-test-comment]').first().getByRole('button', { name: 'Add a comment' }).click();
  await page.getByLabel(/^Comment on /).fill('Federated search reads every file here.');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(level.locator('[data-bench-test-comment]').first()).toContainText('Federated search reads every file here.');
  await level.locator('[data-bench-test-comment]').first().getByRole('button', { name: 'Edit comment' }).click();
  await page.getByLabel(/^Comment on /).fill('Edited.');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(level.locator('[data-bench-test-comment]').first()).toContainText('Edited.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

// 1.3.144: Ask Chunker drafts the executive summary (preview has no Cribl AI, so it's drafted from the
// numbers), it says when the results changed, canceled jobs leave Search jobs, and the title is edited in place.
test('drafted summary, stale notice, canceled jobs and the report title', async ({ page }) => {
  await page.goto('/benchmarks/previewbench1');
  const report = page.locator('[data-level="executive"]');
  await report.getByRole('button', { name: 'Write it with Ask Chunker' }).click();
  const edit = page.locator('[data-bench-note-edit]');
  await expect(edit).toContainText('Drafted from the numbers');
  await expect(page.getByLabel('Executive summary')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Save summary' }).click();
  await expect(page.locator('[data-bench-note]')).toContainText('Drafted from the numbers. Saved');
  await expect(page.locator('[data-bench-note-stale]')).toHaveCount(0);

  const jobs = page.locator('[data-bench-jobs]');
  await jobs.locator('[data-bench-jobs-canceled]').getByRole('button').click();
  await page.getByRole('button', { name: 'Remove them' }).click();
  await expect(jobs.locator('[data-bench-jobs-canceled]')).toHaveCount(0);

  await page.locator('[data-bench-remove-canceled]').getByRole('button').click();
  await page.getByRole('button', { name: 'Remove them' }).click();
  await expect(page.locator('[data-bench-note-stale]')).toBeVisible();
  await expect(report.getByRole('button', { name: 'Regenerate with Ask Chunker' })).toBeVisible();

  await page.locator('[data-bench-title]').getByRole('button', { name: /Change the title/ }).click();
  await page.getByLabel('Benchmark name').fill('Q4 search review');
  await page.getByRole('button', { name: /^(Save|Rename)/ }).last().click();
  await expect(page.locator('[data-bench-title] h1')).toHaveText('Q4 search review');
});

// 1.3.146: New benchmark uses New run's step flow (src/lib/useWizardSteps.ts): a refused Next stays,
// says why inside the step and announces it; a step change lands on the step's header.
test('New benchmark: a refused Next says why, and a step change lands on its header', async ({ page }) => {
  await page.goto('/benchmarks/new');
  await page.getByRole('button', { name: /^Next/ }).first().click();
  await expect(page.locator('[data-step-problems]')).toContainText('Choose the datasets to compare.');
  await expect(page.locator('#step-live')).toContainText(/Step 1 of 4: Datasets and time\. \d+ things? to fix/);
  await expect(page.getByRole('heading', { name: /^Step 1 of 4/ })).toBeVisible();

  await page.getByLabel('Datasets to compare').first().click();
  for (const id of ['cloudtrail_archive', 'cloudtrail_lh']) await page.getByRole('option', { name: new RegExp(id) }).first().click();
  await page.keyboard.press('Escape');
  await page.getByText('24h', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Check the datasets' }).click();
  await expect(page.locator('[data-bench-look]')).toContainText('Records', { timeout: 15_000 });
  await page.getByRole('button', { name: /^Next/ }).first().click();
  await expect(page.getByRole('heading', { name: /^Step 2 of 4/ })).toBeVisible();
  await expect(page.locator('#step-live')).toHaveText('Step 2 of 4: Searches.');
  await expect(page.locator('[data-step-problems]')).toHaveCount(0);
  await expect(page.locator('.step-focus')).toBeFocused();
});
