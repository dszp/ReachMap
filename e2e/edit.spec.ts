import type { Page } from '@playwright/test';
import { check, fitsWidth } from './check.ts';
import { expect, settle, test } from './test.ts';

// All projects share one database, so the names of new records are different in each.

const REASON = /^Reason for this change/;
/** What the browser says about a change that the server refuses. */
const REFUSED = /^console: Failed to load resource: the server responded with a status of 400/;
const save = async (page: Page, reason?: string) => {
  if (reason) await page.getByLabel(REASON).fill(reason);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
};
const add = (page: Page, what: string) => page.getByRole('button', { name: `Add a ${what}`, exact: true }).click();
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
/** On a system, because the vendors are counted in other tests. */
const editDocs = async (page: Page) => {
  await page.goto('/systems/docs');
  await settle(page);
  await page.getByRole('button', { name: 'Edit Docs' }).click();
};

test('adds a vendor, a system, data with a count, a connection and a credential, edits one, and has it all in the history', async ({ page, allowed }, { project }) => {
  allowed.problems.push(REFUSED, /^console: Failed to load resource: net::ERR_FAILED/);
  test.skip(project.name.endsWith('dark'), 'colors make no difference');
  test.setTimeout(90_000);
  // Without an "o", which another test searches for.
  const vendor = project.name.startsWith('phone') ? 'Birch' : 'Elm';
  const system = `${vendor} Vault`;
  await page.goto('/');
  await settle(page);
  await add(page, 'vendor');
  await field(page, 'Name (required)').fill(vendor);
  await field(page, 'Category (required)').fill('Backup');
  await save(page, 'New backup vendor');
  await expect(page.getByRole('heading', { level: 1, name: vendor })).toBeVisible();
  const vendorPage = page.url();

  await add(page, 'contract');
  await field(page, 'Organization (required)').selectOption('example-org');
  await field(page, 'Status (required)').fill('paid');
  await field(page, 'Renewal date').fill('2027-03-01');
  await save(page, 'Signed');
  await expect(page.getByText('1 Mar 2027').first()).toBeVisible();

  await add(page, 'system');
  await field(page, 'Name (required)').fill(system);
  await save(page, 'Found in the review');
  await expect(page.getByRole('heading', { level: 1, name: system })).toBeVisible();

  await add(page, 'kind of data');
  await field(page, 'Kind of data (required)').fill('Backups');
  await field(page, 'Sensitivity (required)').selectOption('Restricted');
  if (await field(page, 'Organization (required)').count()) await field(page, 'Organization (required)').selectOption('example-org');
  // The server stores it, but its answer is lost. The app sends the same request again.
  await page.route('**/api/changes', async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await save(page, 'Found in the review');
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await page.reload();
  await settle(page);
  await expect(page.getByRole('heading', { level: 3, name: 'Backups' }), 'stored once').toHaveCount(1);
  await page.getByRole('button', { name: 'Add a count of Backups' }).click();
  await field(page, 'Count (required)').fill('1,234');
  await field(page, 'How it was counted (required)').fill('Export');
  await save(page);
  await expect(page.getByRole('list', { name: 'Counts of Backups' })).toContainText('1,234counted by a person');

  await add(page, 'connection');
  await field(page, 'Vendor (required)').selectOption(vendor);
  await field(page, 'Name (required)').fill(`${vendor} to its vault`);
  await field(page, 'From (required)').selectOption({ label: vendor });
  await field(page, 'Direction (required)').selectOption('forward');
  await field(page, 'Access level (required)').selectOption('write');
  await field(page, 'Status (required)').selectOption('enabled');
  await page.getByRole('button', { name: 'Add an entry to Data' }).click();
  await page.keyboard.type('files, "all"');
  if (await field(page, 'Organization (required)').count()) await field(page, 'Organization (required)').selectOption('example-org');
  await save(page, 'Backup runs every night');
  await expect(page.getByRole('heading', { level: 1, name: `${vendor} to its vault` })).toBeVisible();
  await expect(page.getByRole('listitem').getByText('files, "all"', { exact: true }).first()).toBeVisible();

  await add(page, 'credential');
  await field(page, 'Title (required)').fill('Made-up item');
  await field(page, 'Purpose (required)').fill('API key');
  await field(page, 'Secret reference').fill('op://made-up/item/field');
  await save(page, 'Key created');
  await expect(page.getByText('1 credential is linked.')).toBeVisible();
  await expect(page.getByText('Made-up item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show password manager details' }).click();
  await expect(page.getByText('Search your password manager for "Made-up item"')).toBeVisible();
  await page.getByRole('button', { name: 'Show history of Made-up item' }).click();
  await expect(page.getByRole('region', { name: 'Password manager details' }).getByText('Reason: Key created')).toBeVisible();

  await page.getByRole('button', { name: `Edit ${vendor} to its vault` }).click();
  await field(page, 'Owner').fill('Alex Example');
  await save(page, 'Owner agreed');
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  const history = page.getByRole('region', { name: 'History' }).getByRole('listitem');
  await expect(history.first()).toContainText('Reason: Owner agreed');
  await expect(history.first()).toContainText('Before: Not recordedAfter: Alex Example');
  await expect(history.last()).toContainText('Reason: Backup runs every night');

  const archive = async (name: string) => {
    await page.getByRole('button', { name: `Archive ${name}`, exact: true }).click();
    await page.getByLabel(REASON).fill('Test is over');
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
  };
  await archive(`${vendor} to its vault`);
  await expect(page.getByText('First archive the 1 credential that refers to this.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await archive('Made-up item');
  await expect(page.getByText('No credentials are linked.')).toBeVisible();
  await archive(`${vendor} to its vault`);
  await expect(page.getByText('This connection is archived.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Restore ${vendor} to its vault` })).toBeFocused();

  await page.goto(vendorPage);
  await settle(page);
  for (const reason of ['New backup vendor', 'Signed']) await expect(page.getByRole('region', { name: 'History' })).toContainText(`Reason: ${reason}`);
  await page.getByRole('link', { name: system }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: system })).toBeVisible();
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Reason: Found in the review');
  await page.getByRole('button', { name: 'Show history of Backups' }).click();
  await expect(page.getByRole('region', { name: 'kind of data' })).toContainText('Added by');
});

test('every form looks right', async ({ page, isMobile, allowed }, { project }) => {
  allowed.problems.push(REFUSED);
  test.setTimeout(90_000);
  const look = (name: string) => check(page, `form-${name}`, isMobile, project.name);
  const cancel = () => page.getByRole('button', { name: 'Cancel' }).click();
  await editDocs(page);
  await look('system');
  await save(page);
  await expect(page.getByText('Say why you are making this change.')).toBeVisible();
  await look('system-problems');
  await cancel();
  await page.goto('/');
  await settle(page);
  await add(page, 'vendor');
  await look('vendor-new');
  await cancel();
  await page.goto('/connections/awkward-desk');
  await settle(page);
  await page.getByRole('button', { name: /^Edit O/ }).click();
  await look('connection');
  await page.getByRole('button', { name: 'Replace Where the credential is kept' }).click();
  await page.getByRole('button', { name: 'Add an entry to Flags' }).click();
  await field(page, 'Name (required)').fill('');
  await save(page);
  await expect(field(page, 'Name (required)')).toBeFocused();
  await look('connection-problems');
  await cancel();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await look('leave');
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await add(page, 'credential');
  await look('credential-new');
  await cancel();
  await page.getByRole('button', { name: 'Show password manager details' }).click();
  await expect(page.getByRole('region', { name: 'Password manager details' })).toContainText('LOCATION-MARKER');
  await look('1password');
  await page.getByRole('button', { name: 'Archive Desk key' }).click();
  await look('credential-archive');
  await cancel();
  await page.getByRole('button', { name: 'Edit Desk key' }).click();
  await expect(page.getByRole('region', { name: 'Password manager details' })).toHaveCount(0);
  await look('credential');
  await cancel();
  await page.goto('/vendors/parentco');
  await settle(page);
  await page.getByRole('button', { name: 'Edit contract' }).click();
  await look('contract');
  await cancel();
  await add(page, 'kind of data');
  await look('data-new');
  await cancel();
  await page.goto('/systems/desk');
  await settle(page);
  await page.getByRole('button', { name: 'Add a count of Tickets' }).click();
  await save(page);
  await expect(page.getByText('Enter a whole number from 0 up.')).toBeVisible();
  await look('count');
  await cancel();
  await page.getByRole('button', { name: 'Archive Desk' }).click();
  await page.getByLabel(REASON).fill('Not used');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('list', { name: 'In the way' })).toBeVisible();
  await look('archive-refused');
  await page.goto('/vendors/gone');
  await settle(page);
  await page.getByRole('button', { name: 'Restore Gone Example' }).click();
  await look('restore');
  await page.goto('/connections/docs-reader');
  await settle(page);
  await page.getByRole('button', { name: 'Use this value' }).click();
  await look('use-value');
});

test('problems with saving look right, and keep what was typed', async ({ page, isMobile, allowed }, { project }) => {
  allowed.problems.push(/^console: Failed to load resource/);
  const look = (name: string) => check(page, `save-${name}`, isMobile, project.name);
  const typed = async () => {
    expect(await field(page, 'Notes').inputValue(), 'notes').toBe('My own notes');
    expect(await page.getByLabel(REASON).inputValue(), 'reason').toBe('Yearly review');
  };
  await page.route('**/api/changes', (route) => route.fulfill({ status: 409, json: { ok: false, error: 'conflict', version: 2, changed: [{ field: 'notes', theirs: 'Their notes' }] } }));
  await editDocs(page);
  await page.route('**/api/record/system/docs', (route) => route.fulfill({ json: { record: { id: 'docs', name: 'Docs', vendorId: 'parentco', notes: 'Their notes', version: 2, archived: 0 }, observations: [] } }));
  await page.route('**/api/history/system/docs', (route) => route.fulfill({
    json: { changes: [{ version: 2, action: 'edit', actor: 'blair@example.com', kind: 'person', reason: 'Other work', at: '2026-01-05T10:00:00.000Z', fields: [{ field: 'notes', old: null, new: 'Their notes' }] }] },
  }));
  await field(page, 'Notes').fill('My own notes');
  await save(page, 'Yearly review');
  await expect(page.getByRole('group', { name: 'This record was changed after you opened it' })).toBeFocused();
  await typed();
  await look('conflict');
  await page.unrouteAll();

  await page.route('**/api/**', (route) => route.abort());
  await page.getByLabel(/^What you typed/).check();
  await save(page);
  await expect(page.getByText('No answer came, so the change may have been saved.')).toBeVisible();
  await typed();
  await look('unsure');
  await page.unrouteAll();
  await page.route('**/api/changes', (route) => route.fulfill({ status: 400, json: { ok: false, error: 'invalid', errors: [{ field: 'notes', message: 'Use less text.' }] } }));
  await expect(field(page, 'Notes'), 'locked while nobody knows').not.toBeEditable();
  await page.getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByText('Use less text.')).toBeVisible();
  await expect(field(page, 'Notes'), 'open again').toBeEditable();
  await page.unrouteAll();

  await page.route('**/api/**', (route) => route.fulfill({ status: 302, headers: { location: 'https://login.example.com/' } }));
  await save(page);
  await expect(page.getByText(/^Not saved, because your sign-in ended\./)).toBeVisible();
  await typed();
  await look('signed-out');
});

test('the backup banner stays in view while someone edits', async ({ page, isMobile }, { project }) => {
  await page.route('**/api/me', (route) => route.fulfill({ json: { kind: 'person', role: 'admin', actor: 'alex@example.com', method: 'backup' } }));
  await page.goto('/connections/docs-reader');
  await settle(page);
  await page.getByRole('button', { name: 'Edit Docs to =1+1' }).click();
  await page.getByLabel(REASON).scrollIntoViewIfNeeded();
  await expect(page.getByText(/^You're signed in with the backup account\./)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `test-results/screenshots/backup-${project.name}.png` });
  // Going back through the fields, none may end up under the banner.
  for (const label of ['Source', 'Owner', 'Access detail', 'Name (required)']) {
    await field(page, label).focus();
    const [banner, input] = [await page.getByText(/^You're signed in with the backup account\./).boundingBox(), await field(page, label).boundingBox()];
    expect(input!.y, `${label} (phone: ${isMobile})`).toBeGreaterThanOrEqual(banner!.y + banner!.height);
  }
});

test('Back and closing the page ask while there is unsaved text', async ({ page }) => {
  await page.goto('/systems');
  await settle(page);
  await page.getByRole('link', { name: 'Docs', exact: true }).click();
  await settle(page);
  await page.getByRole('button', { name: 'Edit Docs' }).click();
  await field(page, 'Notes').fill('My own notes');
  await page.goBack();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stay' }).click();
  await expect(field(page, 'Notes')).toHaveValue('My own notes');
  expect(new URL(page.url()).pathname).toBe('/systems/docs');
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(field(page, 'Notes')).toHaveValue('My own notes');
  await page.goBack();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Systems' })).toBeVisible();
});

test('above a keyboard, the focused field and the save button can be reached', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'only phones have one');
  await page.goto('/connections/docs-reader');
  await settle(page);
  await page.getByRole('button', { name: 'Edit Docs to =1+1' }).click();
  // What is left of 740 px above a phone's keyboard.
  await page.setViewportSize({ width: 360, height: 340 });
  await page.getByLabel(REASON).focus();
  await expect(page.getByLabel(REASON)).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 });
  await fitsWidth(page);
});

test('Tab reaches every control of a form in order, and focus is visible', async ({ page }) => {
  await editDocs(page);
  const names = await page.getByRole('form').locator('input, select, textarea, button').evaluateAll((controls) => controls.map((control) => (control as HTMLInputElement).name || control.textContent));
  expect(names.length).toBeGreaterThan(4);
  for (const name of names) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const control = document.activeElement as HTMLInputElement;
      const { outlineStyle, outlineWidth } = getComputedStyle(control);
      return { name: control.name || control.textContent, outline: `${outlineStyle} ${outlineWidth}` };
    });
    expect(focused, String(name)).toEqual({ name, outline: 'solid 3px' });
  }
});

test('the secret reference is copied', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  await page.goto('/vendors/parentco');
  await settle(page);
  await page.getByRole('button', { name: 'Show password manager details' }).click();
  await page.getByRole('button', { name: 'Copy the secret reference' }).click();
  await expect(page.getByText('Copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('op://REF-MARKER/item/password');
});
