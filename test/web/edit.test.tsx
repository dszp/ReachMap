import { Query } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ChangeRequest, HistoryAnswer, MapAnswer } from '../../src/shared/api.ts';
import { type Entity, ENTITIES, fields, isOrdinary, parsePatch } from '../../src/shared/model.ts';
import { controlsOf } from '../../src/shared/fields.ts';
import { observations } from '../fixture.ts';
import { type Answer, type Page, PERSON, broken, connection, heading, json, mapAnswer, never, open, redirected, refused, returnToTab, sensitiveAnswer, unreachable, valueOf } from './open.tsx';
import { screenWidth } from './setup.ts';

type Values = Record<string, unknown>;
const OTHER = 'blair@example.com';
const CHANGED = 'This record was changed after you opened it';
const AT = '2026-01-05T10:00:00.000Z';
const vendor = (change: Values = {}) => ({ ...mapAnswer().vendors.find((v) => v.id === 'parentco')!, ...change });
const use = (change: Values = {}) => ({ ...mapAnswer().vendorUses.find((u) => u.vendorId === 'parentco')!, ...change });
const changed = (change: (map: MapAnswer) => void): MapAnswer => {
  const map = structuredClone(mapAnswer());
  change(map);
  return map;
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The bodies that were sent to an address, in their order. Those of changes come without their request IDs. */
const sent = ({ server }: Page, path = '/api/changes') => server.requests.filter((r) => r.path === path).map(({ body }) => {
  if (path !== '/api/changes') return body;
  const { requestId: _, ...change } = body as ChangeRequest;
  return change;
});
const requestIds = ({ server }: Page) => server.requests.filter((r) => r.path === '/api/changes').map(({ body }) => (body as ChangeRequest).requestId);
/** An answer that comes when the test says so. */
const held = () => {
  let release = (_: Response) => {};
  const answer: Answer = () => new Promise((resolve) => { release = resolve; });
  return { answer, release: (response: Response) => act(async () => {
    release(response);
    // Long enough for everything that follows from the answer, except for a request that is held.
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }) };
};
const saved = (id: string, version: number) => json({ ok: true, id, version });
type Entry = HistoryAnswer['changes'][number];
const entry = (version: number, was: [field: string, old: Entry['fields'][number]['old'], now: Entry['fields'][number]['new']][], more: Partial<Entry> = {}): Entry =>
  ({ version, action: 'edit', actor: OTHER, kind: 'person', reason: 'Other work', at: AT, fields: was.map(([field, old, now]) => ({ field, old, new: now })), ...more });
/** The answers of a server where someone else, or a lost request, changed the record. */
const stored = (entity: Entity, id: string, record: Values, changes: Entry[]): Page['server']['answers'] => ({
  [`/api/record/${entity}/${encodeURIComponent(id)}`]: () => json({ record, observations: [], credentialCount: 0 }),
  [`/api/history/${entity}/${encodeURIComponent(id)}`]: () => json({ changes }),
});
const conflict = (version: number, changedFields: Values): Answer => () =>
  json({ ok: false, error: 'conflict', version, changed: Object.entries(changedFields).map(([field, theirs]) => ({ field, theirs })) }, 409);

const start = async (page: Page, action: string) => {
  await page.user.click(await screen.findByRole('button', { name: action }));
  return within(await screen.findByRole('form', { name: action }));
};
const startArchive = async (page: Page) => {
  await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
  return within(await screen.findByRole('form', { name: 'Archive ParentCo?' }));
};
const edit = async (path: string, name: string, answers: Page['server']['answers'] = {}) => {
  const page = open(path, answers);
  await screen.findByRole('button', { name: `Edit ${name}` });
  await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
  const form = await start(page, `Edit ${name}`);
  return { ...page, form };
};
const type = (form: ReturnType<typeof within>, label: string | RegExp, value: string) => fireEvent.change(form.getByLabelText(label), { target: { value } });
const save = async (page: Page, reason: string | null = 'Yearly review') => {
  if (reason !== null) fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: reason } });
  await page.user.click(screen.getByRole('button', { name: 'Save' }));
};
const closed = () => waitFor(() => expect(screen.queryByRole('form'), 'the form is closed').toBeNull());
/** What a screen reader says after the name of a field. */
const described = (field: HTMLElement) => (field.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent).join(' ');
const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;
const later = (milliseconds: number) => { const time = Date.now() + milliseconds; vi.spyOn(Date, 'now').mockReturnValue(time); };

describe('a form', () => {
  test.each(ENTITIES)('has a control for every field of a %s that can be edited', (entity) => {
    const covered = controlsOf(entity, false).flatMap((control) => control.fields);
    for (const field of Object.keys(fields[entity].shape)) expect(covered, field).toContain(field);
  });

  const SECRET = `sk-${'a1B2'.repeat(8)}`;
  test.each<[string, Entity, string, string, string, string]>([
    ['nothing in a field that needs text', 'vendor', 'ParentCo', 'name', 'Name (required)', '   '],
    ['too much text', 'vendor', 'ParentCo', 'name', 'Name (required)', 'x'.repeat(201)],
    ['something like a key', 'vendor', 'ParentCo', 'category', 'Category (required)', SECRET],
    ['a share link', 'vendor_use', 'contract', 'notes', 'Notes', 'See https://share.1password.com/s#example'],
    ['an address without https', 'vendor_use', 'contract', 'contractLink', 'Contract link', 'http://docs.example.com/a'],
    ['an address with a password', 'vendor_use', 'contract', 'diligenceLink', 'Due diligence link', 'https://alex:pw@docs.example.com/'],
  ])('has the same message as the server beside the field: %s', async (_, entity, name, field, label, text) => {
    const page = await edit('/vendors/parentco', name);
    type(page.form, label, text);
    await save(page);
    const result = parsePatch(entity, { [field]: text });
    const message = result.ok ? 'no message' : result.errors[0]!.message;
    const input = page.form.getByLabelText(label);
    await waitFor(() => expect(described(input), 'linked for screen readers').toContain(message));
    expect(input.getAttribute('aria-invalid'), 'marked').toBe('true');
    expect(document.activeElement, 'focus').toBe(input);
    expect((input as HTMLInputElement).value, 'the typed text').toBe(text);
    expect(sent(page), 'requests').toEqual([]);
  });
  test('shows what the server refuses beside its field, and the rest at the top', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', {
      '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'name', message: 'Another vendor has this name. It may be archived.' }, { field: '', message: 'Use less text in this record.' }] }, 400),
    });
    type(page.form, 'Name (required)', 'Formula');
    await save(page);
    const input = page.form.getByLabelText('Name (required)');
    await waitFor(() => expect(described(input)).toContain('Another vendor has this name. It may be archived.'));
    expect(page.form.getByRole('alert').textContent, 'about the whole record').toContain('Use less text in this record.');
    expect(value('Name (required)'), 'the typed text').toBe('Formula');
    page.server.answers = {};
    await save(page, null);
    await closed();
    expect(sent(page), 'sent again').toHaveLength(2);
  });
  test('sends only what was changed, with the version that was loaded and the reason', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', ' Support ');
    await save(page, ' Yearly review ');
    await closed();
    expect(sent(page)).toEqual([{ entity: 'vendor', id: 'parentco', version: 1, patch: { category: 'Support' }, reason: 'Yearly review' }]);
    expect(screen.getByText('Saved.').getAttribute('role'), 'read aloud').toBe('status');
    expect(document.activeElement, 'focus').toBe(screen.getByRole('button', { name: 'Edit ParentCo' }));
  });
  test('gives every change a request ID', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await closed();
    const archiving = await startArchive(page);
    type(archiving, /^Reason/, 'No longer used');
    await page.user.click(archiving.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(requestIds(page)).toHaveLength(2));
    for (const [i, id] of requestIds(page).entries()) expect(id, `request ${i + 1}`).toMatch(UUID);
  });
  test('loads the page again after saving', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    page.server.answers['/api/map'] = () => json(changed((map) => { Object.assign(map.vendors.find((v) => v.id === 'parentco')!, { category: 'Support, as stored', version: 2 }); }));
    await save(page);
    await closed();
    await waitFor(() => expect(valueOf('Category')).toBe('Support, as stored'));
  });
  test('shows every problem of a field, not only the first', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', {
      '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'name', message: 'First problem.' }, { field: 'name', message: 'Second problem.' }, { field: 'reason', message: 'Third problem.' }, { field: 'reason', message: 'Fourth problem.' }] }, 400),
    });
    type(page.form, 'Name (required)', 'Acorn');
    await save(page);
    for (const [label, messages] of [['Name (required)', ['First problem.', 'Second problem.']], [/^Reason/, ['Third problem.', 'Fourth problem.']]] as const) {
      for (const message of messages) await waitFor(() => expect(described(page.form.getByLabelText(label)), message).toContain(message));
    }
  });
  test('needs a reason', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await save(page, '  ');
    const reason = page.form.getByLabelText('Reason for this change (required)');
    await waitFor(() => expect(described(reason)).toContain('Say why you are making this change.'));
    expect(document.activeElement).toBe(reason);
    expect(sent(page)).toEqual([]);
  });
  test('without a change says so and sends nothing', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    await save(page);
    expect((await page.form.findByRole('alert')).textContent).toContain('Change at least one field.');
    expect(sent(page)).toEqual([]);
  });
  test('clears a value on purpose, and leaves alone what was recorded as empty', async () => {
    const page = await edit('/connections/old-desk', '=1+1 to Desk');
    type(page.form, 'How to turn it off', '');
    expect(value('Finding'), 'recorded as empty').toBe('');
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { turnOff: null } })]);
  });
  test('can change "recorded as empty" to "not recorded"', async () => {
    const page = await edit('/connections/old-desk', '=1+1 to Desk');
    expect(described(page.form.getByLabelText('Finding'))).toContain('Recorded as empty');
    await page.user.click(page.form.getByRole('button', { name: 'Change Finding to “Not recorded”' }));
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { finding: null } })]);
  });
  test('sends a choice as the model has it, and a priority as a number', async () => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1');
    await page.user.selectOptions(page.form.getByLabelText('Access level (required)'), 'Full or admin');
    await page.user.selectOptions(page.form.getByLabelText('Priority'), '1 (highest)');
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { accessLevel: 'admin', priority: 1 } })]);
  });
  test('changes an end from a system to a vendor, in both of its fields', async () => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1');
    await page.user.selectOptions(page.form.getByLabelText('From (required)'), 'ParentCo');
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { fromVendorId: 'parentco', fromSystemId: null } })]);
  });
  test('refuses half a date instead of clearing the stored one', async () => {
    const page = await edit('/vendors/parentco', 'contract');
    const input = page.form.getByLabelText<HTMLInputElement>('Renewal date');
    // What a browser reports while only part of a date is typed.
    fireEvent.change(input, { target: { value: '' } });
    Object.defineProperty(input, 'validity', { value: { badInput: true } });
    await save(page);
    await waitFor(() => expect(described(input)).toContain('Enter a date as YYYY-MM-DD.'));
    expect(sent(page)).toEqual([]);
  });
  test('stays open, and shows the backup banner, for the backup sign-in', async () => {
    await edit('/vendors/parentco', 'ParentCo', { '/api/me': () => json({ ...PERSON, method: 'backup' }) });
    expect(screen.getByText(/^You're signed in with the backup account\./).closest('.sticky'), 'stays in view').toBeTruthy();
  });
});

describe('a list', () => {
  test('takes entries with commas and quotes, and can change and remove one', async () => {
    const page = await edit('/connections/awkward-desk', `O'Brien "A" <b>|x] to Desk`);
    const data = within(page.form.getByRole('group', { name: 'Data' }));
    expect(data.getAllByRole('textbox').map((e) => (e as HTMLInputElement).value), 'each entry apart').toEqual(['tickets', 'contacts; and "notes"']);
    await page.user.click(data.getByRole('button', { name: 'Add an entry to Data' }));
    expect(document.activeElement, 'focus on the new entry').toBe(data.getAllByRole('textbox')[2]);
    await page.user.keyboard('names, "nick" names');
    fireEvent.change(data.getAllByRole('textbox')[1]!, { target: { value: 'contacts, all' } });
    await page.user.click(data.getByRole('button', { name: 'Remove tickets from Data' }));
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { dataTypes: ['contacts, all', 'names, "nick" names'] } })]);
  });
  test('Enter starts the next entry and does not save; an empty entry is left out', async () => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1');
    const flags = within(page.form.getByRole('group', { name: 'Flags' }));
    await page.user.click(flags.getByRole('button', { name: 'Add an entry to Flags' }));
    await page.user.keyboard('unused{Enter}');
    expect(flags.getAllByRole('textbox')).toHaveLength(2);
    expect(document.activeElement).toBe(flags.getAllByRole('textbox')[1]);
    expect(sent(page), 'nothing saved').toEqual([]);
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { flags: ['unused'] } })]);
  });
  test('says what is wrong with an entry', async () => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1');
    fireEvent.change(within(page.form.getByRole('group', { name: 'Data' })).getByRole('textbox'), { target: { value: 'x'.repeat(201) } });
    await save(page);
    const group = page.form.getByRole('group', { name: 'Data' });
    await waitFor(() => expect(described(group)).toContain('Use at most 200 characters.'));
    expect(document.activeElement).toBe(within(group).getByRole('textbox'));
  });
});

describe('the entries of a list', () => {
  const PAGES = ['https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/'];
  const FLAGS = ['one', 'two', 'three'];
  /** On the page from the start: the map has it too. */
  const withRecord = (entity: 'vendor' | 'connection', record: Values) => ({
    ...stored(entity, String(record.id), record, []),
    '/api/map': () => json(changed((map) => { const list = (entity === 'vendor' ? map.vendors : map.connections) as Values[]; list[list.findIndex(({ id }) => id === record.id)] = record; })),
  });
  test.each<[string, Entity, string, string, string, string[], string, string]>([
    ['Status pages', 'vendor', '/vendors/parentco', 'ParentCo', 'statusPages', PAGES, 'http://c.example.com/', 'Entry 3: Enter a full address that starts with https://.'],
    ['Status pages', 'vendor', '/vendors/parentco', 'ParentCo', 'statusPages', PAGES, 'https://a.example.com', 'Entry 3: This is the same as entry 1.'],
    ['Data', 'connection', '/connections/docs-reader', 'Docs to =1+1', 'dataTypes', FLAGS, 'x'.repeat(201), 'Entry 3: Use at most 200 characters.'],
    ['Flags', 'connection', '/connections/docs-reader', 'Docs to =1+1', 'flags', FLAGS, 'x'.repeat(201), 'Entry 3: Use at most 200 characters.'],
  ])('%s: the focus goes to the wrong entry, which says what is wrong', async (label, entity, path, name, field, entries, wrong, message) => {
    const page = await edit(path, name, entity === 'vendor' ? withRecord('vendor', vendor({ [field]: entries })) : withRecord('connection', { ...connection('docs-reader'), [field]: entries }));
    const inputs = () => page.form.getAllByRole('textbox', { name: new RegExp(`^${label}, entry`) });
    expect(within(page.form.getByRole('group', { name: label })).getAllByText(/^[123]$/).map((e) => e.textContent), 'numbers on screen').toEqual(['1', '2', '3']);
    fireEvent.change(inputs()[2]!, { target: { value: wrong } });
    await save(page);
    await waitFor(() => expect(document.activeElement).toBe(inputs()[2]));
    expect(inputs().map((input) => input.getAttribute('aria-invalid')), 'only that one is marked').toEqual([null, null, 'true']);
    expect(described(inputs()[2]!)).toContain(message);
    fireEvent.change(inputs()[2]!, { target: { value: entries[2] } });
    expect(inputs()[2]!.getAttribute('aria-invalid'), 'corrected').toBeNull();
  });
  test.each([[0, 'two'], [1, 'three'], [2, 'two']])('after Remove, the focus is where entry %i was', async (at, next) => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1', withRecord('connection', { ...connection('docs-reader'), flags: FLAGS }));
    const group = within(page.form.getByRole('group', { name: 'Flags' }));
    await page.user.click(group.getAllByRole('button', { name: /^Remove/ })[at]!);
    expect((document.activeElement as HTMLInputElement).value).toBe(next);
  });
  test('after Remove of the only entry, the focus is on the button that adds one', async () => {
    const page = await edit('/connections/docs-reader', 'Docs to =1+1');
    const group = within(page.form.getByRole('group', { name: 'Data' }));
    await page.user.click(group.getByRole('button', { name: /^Remove/ }));
    expect(document.activeElement).toBe(group.getByRole('button', { name: 'Add an entry to Data' }));
  });
  test('in a conflict, each entry has its own line, and no blank one is offered', async () => {
    const now = { ...connection('docs-reader'), flags: ['a, b', 'c'], version: 2 };
    const page = await edit('/connections/docs-reader', now.name);
    Object.assign(page.server.answers, stored('connection', 'docs-reader', now, [entry(2, [['flags', [], now.flags]])]), { '/api/changes': conflict(2, { flags: now.flags }) });
    const group = within(page.form.getByRole('group', { name: 'Flags' }));
    for (const value of ['mine', 'more, with a comma', ' ']) {
      await page.user.click(group.getByRole('button', { name: 'Add an entry to Flags' }));
      fireEvent.change(group.getAllByRole('textbox').at(-1)!, { target: { value } });
    }
    await save(page);
    const choices = () => within(within(screen.getByRole('group', { name: CHANGED })).getByRole('group', { name: 'Flags' })).getAllByRole<HTMLInputElement>('radio');
    await page.form.findByRole('group', { name: CHANGED });
    const texts = ['What you typed:\nmine\nmore, with a comma', 'What is stored now:\na, b\nc'];
    expect(choices().map((radio) => radio.labels![0]!.textContent)).toEqual(texts);
    await page.user.click(choices()[1]!);
    await page.user.click(choices()[0]!);
    expect(group.getAllByRole<HTMLInputElement>('textbox').map((input) => input.value), 'chosen again').toEqual(['mine', 'more, with a comma']);
    await page.user.click(group.getByRole('button', { name: 'Add an entry to Flags' }));
    expect(choices().map((radio) => radio.labels![0]!.textContent), 'while a new entry is still blank').toEqual(texts);
  });
});

describe('a sensitive field', () => {
  const LOCATION = 'Where the credential is kept';
  const editConnection = () => edit('/connections/awkward-desk', `O'Brien "A" <b>|x] to Desk`);
  test('is never sent unless it was changed, and its value is not requested', async () => {
    const page = await editConnection();
    expect(page.form.getByRole('group', { name: LOCATION }).textContent).toContain("A value may be stored. It isn't shown here.");
    type(page.form, 'Owner', 'Alex Example');
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { owner: 'Alex Example' } })]);
    expect(sent(page, '/api/sensitive')).toEqual([]);
  });
  test('is replaced only after "Replace"', async () => {
    const page = await editConnection();
    expect(page.form.queryByLabelText(LOCATION, { selector: 'input, textarea' }), 'no field yet').toBeNull();
    await page.user.click(page.form.getByRole('button', { name: `Replace ${LOCATION}` }));
    const input = page.form.getByLabelText(LOCATION, { selector: 'input, textarea' });
    expect(document.activeElement).toBe(input);
    expect([input.getAttribute('autocomplete'), input.getAttribute('spellcheck')], 'not remembered or checked by the browser').toEqual(['off', 'false']);
    fireEvent.change(input, { target: { value: 'Shared vault' } });
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { credentialLocation: 'Shared vault' } })]);
  });
  test('is cleared only after "Clear", which can be undone', async () => {
    const page = await editConnection();
    await page.user.click(page.form.getByRole('button', { name: `Clear ${LOCATION}` }));
    expect(page.form.getByRole('group', { name: LOCATION }).textContent).toContain('The stored value will be cleared.');
    await page.user.click(page.form.getByRole('button', { name: `Keep the stored value of ${LOCATION}` }));
    expect(page.form.getByRole('group', { name: LOCATION }).textContent).toContain('A value may be stored.');
    await page.user.click(page.form.getByRole('button', { name: `Clear ${LOCATION}` }));
    await save(page);
    await closed();
    expect(sent(page)).toEqual([expect.objectContaining({ patch: { credentialLocation: null } })]);
  });
  test('is not cleared by "Replace" without a new value', async () => {
    const page = await editConnection();
    await page.user.click(page.form.getByRole('button', { name: `Replace ${LOCATION}` }));
    await save(page);
    const input = page.form.getByLabelText(LOCATION, { selector: 'input, textarea' });
    await waitFor(() => expect(described(input)).toContain('Enter the new value, or keep the stored one.'));
    expect(sent(page)).toEqual([]);
  });
});

describe('one press', () => {
  test('sends one request, however often Save is pressed', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': never });
    type(page.form, 'Category (required)', 'Support');
    type(page.form, /^Reason/, 'Yearly review');
    const button = screen.getByRole('button', { name: 'Save' });
    const form = screen.getByRole('form');
    act(() => { button.click(); button.click(); fireEvent.submit(form); });
    expect(await page.form.findByText('Saving…')).toBeTruthy();
    fireEvent.submit(form);
    await page.user.dblClick(screen.getByRole('button', { name: 'Save' }));
    expect(sent(page)).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).matches(':disabled'), 'disabled').toBe(true);
  });
  test('Enter in a field saves once', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await page.user.click(page.form.getByLabelText(/^Reason/));
    let answer = () => {};
    page.server.answers['/api/changes'] = () => new Promise((resolve) => { answer = () => resolve(json({ ok: true, id: 'parentco', version: 2 })); });
    await page.user.keyboard('Review{Enter}{Enter}');
    answer();
    await closed();
    expect(sent(page)).toHaveLength(1);
  });
});

describe('a conflict', () => {
  const theirs = vendor({ name: 'ParentCo Group', category: 'Tools', version: 2 });
  const OWN = { name: 'ParentCo Ltd', category: 'Support' };
  const history = [entry(2, [['category', 'Helpdesk', 'Tools'], ['name', 'ParentCo', 'ParentCo Group']]), entry(1, [], { action: 'create', actor: 'import' })];
  const collide = async (record: Values = theirs, changes = history) => {
    const page = await edit('/vendors/parentco', 'ParentCo', { ...stored('vendor', 'parentco', record, changes), '/api/changes': conflict(2, { name: theirs.name, category: 'Tools' }) });
    type(page.form, 'Name (required)', OWN.name);
    type(page.form, 'Category (required)', OWN.category);
    await save(page);
    await page.form.findByRole('group', { name: CHANGED });
    return page;
  };
  const choice = (label: string) => within(screen.getByRole('group', { name: label }));
  test('shows both values of each field, who changed it and when, and keeps what was typed', async () => {
    const page = await collide();
    for (const [label, mine, now] of [['Name', OWN.name, 'ParentCo Group'], ['Category', OWN.category, 'Tools']] as const) {
      const group = choice(label);
      expect(group.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels![0]!.textContent), label).toEqual([`What you typed: ${mine}`, `What is stored now: ${now}`]);
      expect(screen.getByRole('group', { name: label }).textContent, `${label}: who and when`).toContain(`${OTHER} changed this on 5 Jan 2026, 05:00 EST.`);
    }
    expect([value('Name (required)'), value('Category (required)'), value(/^Reason/)], 'the typed text').toEqual([OWN.name, OWN.category, 'Yearly review']);
    expect(sent(page)).toHaveLength(1);
  });
  test('waits for a choice, then sends the chosen fields with the new version', async () => {
    const page = await collide();
    await save(page, null);
    await waitFor(() => expect(screen.getByRole('group', { name: 'Name' }).textContent).toContain('Choose one of the two.'));
    expect(sent(page), 'nothing sent without a choice').toHaveLength(1);
    await page.user.click(choice('Name').getByLabelText(/^What you typed/));
    await page.user.click(choice('Category').getByLabelText(/^What is stored now/));
    expect(value('Category (required)'), 'the form follows the choice').toBe('Tools');
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 3 });
    await save(page, null);
    await closed();
    expect(sent(page)[1]).toEqual({ entity: 'vendor', id: 'parentco', version: 2, patch: { name: OWN.name }, reason: 'Yearly review' });
  });
  test('a choice can be taken back, and what was typed is still there', async () => {
    const page = await collide();
    await page.user.click(choice('Name').getByLabelText(/^What is stored now/));
    await page.user.click(choice('Name').getByLabelText(/^What you typed/));
    expect(value('Name (required)')).toBe(OWN.name);
  });
  test('with the stored value chosen for each field, sends nothing more', async () => {
    const page = await collide();
    for (const label of ['Name', 'Category']) await page.user.click(choice(label).getByLabelText(/^What is stored now/));
    await save(page, null);
    await closed();
    expect(sent(page)).toHaveLength(1);
    expect(screen.getByText('Nothing was saved. The record stays as it was stored.')).toBeTruthy();
  });
  test('works the same way a second time', async () => {
    const page = await collide();
    await page.user.click(choice('Name').getByLabelText(/^What you typed/));
    await page.user.click(choice('Category').getByLabelText(/^What is stored now/));
    Object.assign(page.server.answers, stored('vendor', 'parentco', { ...theirs, name: 'ParentCo SE', version: 3 }, [entry(3, [['name', 'ParentCo Group', 'ParentCo SE']], { actor: 'casey@example.com' }), ...history]), { '/api/changes': conflict(3, { name: 'ParentCo SE' }) });
    await save(page, null);
    await waitFor(() => expect(choice('Name').getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels![0]!.textContent)).toEqual([`What you typed: ${OWN.name}`, 'What is stored now: ParentCo SE']));
    expect(screen.getByRole('group', { name: 'Name' }).textContent).toContain('casey@example.com changed this');
    expect(screen.queryByRole('group', { name: 'Category' }), 'settled the first time').toBeNull();
    await page.user.click(choice('Name').getByLabelText(/^What you typed/));
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 4 });
    await save(page, null);
    await closed();
    expect(sent(page)[2]).toEqual({ entity: 'vendor', id: 'parentco', version: 3, patch: { name: OWN.name }, reason: 'Yearly review' });
  });
  test('keeps what only the other person changed, and shows it in the form', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', { ...stored('vendor', 'parentco', vendor({ category: 'Tools', version: 2 }), [entry(2, [['category', 'Helpdesk', 'Tools']])]), '/api/changes': conflict(2, { name: 'ParentCo' }) });
    type(page.form, 'Name (required)', OWN.name);
    await save(page);
    await page.form.findByRole('group', { name: CHANGED });
    expect(value('Category (required)')).toBe('Tools');
    expect(screen.getByRole('group', { name: 'Name' }).textContent, 'nothing to decide').toContain('Nobody else changed this.');
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 3 });
    await save(page, null);
    await closed();
    expect(sent(page)[1]).toEqual({ entity: 'vendor', id: 'parentco', version: 2, patch: { name: OWN.name }, reason: 'Yearly review' });
  });
  test('shows "(hidden)" for the stored side of a sensitive field', async () => {
    const record = { ...connection('awkward-desk'), version: 2 };
    const page = await edit('/connections/awkward-desk', record.name);
    Object.assign(page.server.answers, stored('connection', 'awkward-desk', record, [entry(2, [['credentialLocation', '(hidden)', '(hidden)']])]), { '/api/changes': conflict(2, { credentialLocation: '(hidden)' }) });
    await page.user.click(page.form.getByRole('button', { name: 'Replace Where the credential is kept' }));
    fireEvent.change(page.form.getByLabelText('Where the credential is kept', { selector: 'textarea' }), { target: { value: 'Shared vault' } });
    await save(page);
    await page.form.findByRole('group', { name: CHANGED });
    const group = within(screen.getByRole('group', { name: CHANGED }));
    expect(group.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels![0]!.textContent)).toEqual(['What you typed: Shared vault', 'What is stored now: (hidden)']);
    await page.user.click(group.getByLabelText(/^What is stored now/));
    await save(page, null);
    await closed();
    expect(sent(page), 'the stored value is not sent back').toHaveLength(1);
  });
  test('says that the record was archived in the meantime', async () => {
    const page = await collide({ ...vendor(), archived: 1, version: 2 }, [entry(2, [], { action: 'archive' })]);
    expect(screen.getByRole('group', { name: CHANGED }).textContent).toContain(`${OTHER} archived this record. Saving does not restore it.`);
    expect(value('Name (required)')).toBe(OWN.name);
    expect(sent(page)).toHaveLength(1);
  });
  test('by the same person, with the same reason and a hidden value, is a conflict and not a saved change', async () => {
    const record = { ...connection('awkward-desk'), version: 2 };
    const page = await edit('/connections/awkward-desk', record.name);
    const mine = entry(2, [['credentialLocation', '(hidden)', '(hidden)']], { actor: PERSON.actor, reason: 'Yearly review' });
    Object.assign(page.server.answers, stored('connection', 'awkward-desk', record, [mine]), { '/api/changes': conflict(2, { credentialLocation: '(hidden)' }) });
    await page.user.click(page.form.getByRole('button', { name: 'Replace Where the credential is kept' }));
    fireEvent.change(page.form.getByLabelText('Where the credential is kept', { selector: 'textarea' }), { target: { value: 'Shared vault' } });
    await save(page);
    const notice = await page.form.findByRole('group', { name: CHANGED });
    expect(within(notice).getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels![0]!.textContent)).toEqual(['What you typed: Shared vault', 'What is stored now: (hidden)']);
    expect(screen.queryByText('Saved.')).toBeNull();
    expect(sent(page)).toHaveLength(1);
    page.server.answers['/api/changes'] = () => saved('awkward-desk', 3);
    await page.user.click(within(notice).getByLabelText(/^What you typed/));
    await save(page, null);
    await closed();
    expect(sent(page)[1]).toMatchObject({ version: 2, patch: { credentialLocation: 'Shared vault' } });
    expect(new Set(requestIds(page)).size, 'a new request, not the refused one').toBe(2);
  });
  test('says so when the current values do not load, and keeps what was typed', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': conflict(2, { name: 'x' }), '/api/record/vendor/parentco': broken });
    type(page.form, 'Name (required)', OWN.name);
    await save(page);
    expect(await page.form.findByText("Not saved, because this record was changed after you opened it. The current values didn't load.")).toBeTruthy();
    expect(value('Name (required)')).toBe(OWN.name);
    expect(page.form.getByLabelText<HTMLInputElement>('Name (required)').readOnly, 'it is known that nothing was saved').toBe(false);
    Object.assign(page.server.answers, stored('vendor', 'parentco', theirs, history));
    await page.user.click(page.form.getByRole('button', { name: 'Load them again' }));
    expect(await page.form.findByRole('group', { name: CHANGED })).toBeTruthy();
    expect(sent(page), 'only loaded, not sent').toHaveLength(1);
  });
});

describe('without an answer', () => {
  const change = async (answers: Page['server']['answers']) => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    Object.assign(page.server.answers, answers);
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    return page;
  };
  test('an ended sign-in keeps what was typed, and Save works after signing in', async () => {
    const page = await change({ '*': redirected });
    const alert = await page.form.findByText(/^Not saved, because your sign-in ended\./);
    const link = within(alert).getByRole('link', { name: 'Sign in again' });
    expect([link.getAttribute('target'), link.getAttribute('href')], 'in a new tab').toEqual(['_blank', '/vendors/parentco']);
    expect([value('Category (required)'), value(/^Reason/)]).toEqual(['Support', 'Yearly review']);
    page.server.answers = {};
    await save(page, null);
    await closed();
    expect(sent(page)).toHaveLength(2);
  });
  /** Loses the first answers, then gives the real one. */
  const lose = (times: number, how: Answer, then: Answer): Answer => { let n = 0; return (body) => (n++ < times ? how : then)(body); };
  const locked = (form: ReturnType<typeof within>) => ['Name (required)', 'Category (required)', /^Reason/].map((label) => (form.getByLabelText(label) as HTMLInputElement).readOnly);
  const LOST: [string, Answer][] = [['no network', unreachable], ['a server error', broken]];
  test.each(LOST)('%s: sends the very same request once more by itself, and says what came of it', async (_, answer) => {
    const page = await change({ '/api/changes': lose(1, answer, () => saved('parentco', 2)) });
    await closed();
    expect(sent(page)).toHaveLength(2);
    expect(sent(page)[1], 'the same change').toEqual(sent(page)[0]);
    expect(new Set(requestIds(page)).size, 'the same request ID').toBe(1);
    expect(screen.getByText('Saved.')).toBeTruthy();
  });
  test.each(LOST)('%s twice: shows what was typed, locked, until the same request has an answer', async (_, answer) => {
    const page = await change({ '/api/changes': lose(3, answer, () => saved('parentco', 2)) });
    expect(await page.form.findByText('No answer came, so the change may have been saved. Send it again to find out. It is saved only once.')).toBeTruthy();
    expect(locked(page.form), 'name, category and reason are locked').toEqual([true, true, true]);
    expect([value('Category (required)'), value(/^Reason/)], 'what was typed').toEqual(['Support', 'Yearly review']);
    expect(screen.queryByRole('button', { name: 'Save' }), 'nothing new can be sent').toBeNull();
    fireEvent.submit(screen.getByRole('form'));
    expect(sent(page), 'by itself, once').toHaveLength(2);
    await page.user.click(page.form.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(sent(page)).toHaveLength(3));
    await page.user.click(await page.form.findByRole('button', { name: 'Send again' }));
    await closed();
    for (const [i, body] of sent(page).entries()) expect(body, `request ${i + 1}`).toEqual(sent(page)[0]);
    expect(new Set(requestIds(page)).size, 'one request ID').toBe(1);
    expect(screen.getByText('Saved.')).toBeTruthy();
    expect(sent(page)[3], 'what was saved is what is on screen').toMatchObject({ patch: { category: 'Support' } });
  });
  test('a locked form can still be read with the keyboard, and nothing in it can be changed', async () => {
    const page = await edit('/connections/awkward-desk', connection('awkward-desk').name, { '/api/changes': unreachable });
    type(page.form, 'Owner', 'Blair Example');
    await save(page);
    await page.form.findByRole('button', { name: 'Send again' });
    for (const box of page.form.getAllByRole<HTMLInputElement>('textbox')) {
      expect([box.readOnly, box.matches(':disabled')], `${box.name}: read-only, disabled`).toEqual([true, false]);
    }
    for (const select of page.form.getAllByRole('combobox')) expect(select.matches(':disabled'), (select as HTMLSelectElement).name).toBe(true);
    const names = page.form.getAllByRole('button').filter((button) => !button.matches(':disabled')).map((button) => button.textContent);
    expect(names, 'buttons that work').toEqual(['Send again', 'Cancel']);
    const owner = page.form.getByLabelText('Owner');
    for (let i = 0; i < 40 && document.activeElement !== owner; i++) await page.user.tab();
    expect(document.activeElement, 'reached with Tab').toBe(owner);
    await page.user.keyboard('x');
    expect(value('Owner'), 'and not changed').toBe('Blair Example');
    const entry = page.form.getByLabelText('Data, entry 1');
    act(() => entry.focus());
    await page.user.keyboard('{Enter}');
    expect(page.form.queryByLabelText('Data, entry 3'), 'Enter adds no entry').toBeNull();
  });
  test('a refusal of the repeat unlocks the form, and the next press is a new request', async () => {
    const page = await change({ '/api/changes': lose(1, unreachable, () => json({ ok: false, error: 'invalid', errors: [{ field: 'category', message: 'Not this one.' }] }, 400)) });
    await waitFor(() => expect(described(page.form.getByLabelText('Category (required)'))).toContain('Not this one.'));
    expect(locked(page.form)).toEqual([false, false, false]);
    type(page.form, 'Category (required)', 'Tools');
    page.server.answers = {};
    await save(page, null);
    await closed();
    expect(sent(page)[2]).toMatchObject({ patch: { category: 'Tools' } });
    expect(new Set(requestIds(page)).size, 'request IDs').toBe(2);
  });
  test('a conflict after the repeat is a conflict, whoever made the other change', async () => {
    const mine = entry(2, [['category', 'Helpdesk', 'Support']], { actor: PERSON.actor, reason: 'Yearly review' });
    const page = await change({ '/api/changes': lose(1, unreachable, conflict(2, { category: 'Support' })), ...stored('vendor', 'parentco', vendor({ category: 'Support', version: 2 }), [mine]) });
    expect(await page.form.findByRole('group', { name: CHANGED })).toBeTruthy();
    expect(locked(page.form)).toEqual([false, false, false]);
    expect(screen.queryByText('Saved.')).toBeNull();
  });
  test('a sign-in that ends before the repeat leaves the outcome open', async () => {
    const page = await change({ '/api/changes': lose(1, unreachable, redirected) });
    const notice = (await page.form.findByText(/^No answer came, so the change may have been saved\./)).parentElement!;
    expect(within(notice).getByRole('link', { name: 'Sign in again' }).getAttribute('target')).toBe('_blank');
    expect(locked(page.form)).toEqual([true, true, true]);
    page.server.answers = {};
    await page.user.click(page.form.getByRole('button', { name: 'Send again' }));
    await closed();
    expect(new Set(requestIds(page)).size).toBe(1);
  });
  test.each<[string, Answer, string]>([
    ['refused with a reason', () => json({ error: 'The request is too large.' }, 413), 'Not saved. The request is too large.'],
    ['no longer allowed', () => refused(), 'Not saved. The app refused the change.'],
  ])('%s: says that nothing was saved, and keeps what was typed', async (_, answer, message) => {
    const page = await change({ '/api/changes': answer });
    expect(await page.form.findByText(message)).toBeTruthy();
    expect([value('Category (required)'), value(/^Reason/)]).toEqual(['Support', 'Yearly review']);
    expect(sent(page)).toHaveLength(1);
  });
  const addVendor = async (answers: Page['server']['answers']) => {
    const page = open('/');
    await screen.findByText('10 vendors');
    const form = await start(page, 'Add a vendor');
    type(form, 'Name (required)', 'Acorn Desk');
    type(form, 'Category (required)', 'Helpdesk');
    Object.assign(page.server.answers, answers);
    await save(page);
    return { ...page, form };
  };
  test('a new record is sent again as the same request, and opens its page', async () => {
    const page = await addVendor({ '/api/changes': lose(2, unreachable, () => saved('parentco', 1)) });
    expect(await page.form.findByText(/^No answer came, so the change may have been saved\./)).toBeTruthy();
    expect(screen.queryByText(/isn't stored/), 'nobody knows that').toBeNull();
    await page.user.click(page.form.getByRole('button', { name: 'Send again' }));
    expect(await heading('ParentCo'), 'the page of the new record').toBeTruthy();
    expect(sent(page)).toHaveLength(3);
    expect(new Set(requestIds(page)).size, 'request IDs').toBe(1);
  });
});

describe('after saving, before the page has loaded again', () => {
  const slow = { '/api/map': never, '/api/archived': never, '/api/record/vendor/parentco': never, '/api/history/vendor/parentco': never, '/api/history/connection/awkward-desk': never, '/api/record/connection/awkward-desk': never };
  test('the form closes at once, and the page has the saved values', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    Object.assign(page.server.answers, slow);
    type(page.form, 'Name (required)', 'ParentCo Ltd');
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    expect(await heading('ParentCo Ltd')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    expect(valueOf('Category')).toBe('Support');
    expect(within(screen.getByRole('region', { name: 'History' })).getByText('Loading…'), 'the history is not shown without the change').toBeTruthy();
    const form = await start(page, 'Edit ParentCo Ltd');
    type(form, 'Category (required)', 'Tools');
    await save(page);
    await closed();
    expect(sent(page)[1], 'the next edit starts from the saved one').toMatchObject({ version: 2, patch: { category: 'Tools' } });
  });
  test('a new record has its page', async () => {
    const page = open('/');
    await screen.findByText('10 vendors');
    const form = await start(page, 'Add a vendor');
    type(form, 'Name (required)', 'Acorn');
    type(form, 'Category (required)', 'Backup');
    Object.assign(page.server.answers, slow);
    await save(page);
    expect(await heading('Acorn')).toBeTruthy();
    expect(valueOf('Category')).toBe('Backup');
    expect(page.address()).toBe('/vendors/new-record');
  });
  test('a new record in a list is there, with what is not recorded', async () => {
    const page = open('/systems/desk');
    await heading('Desk');
    const form = await start(page, 'Add a kind of data');
    type(form, 'Kind of data (required)', 'Invoices');
    await page.user.selectOptions(form.getByLabelText('Sensitivity (required)'), 'Internal');
    Object.assign(page.server.answers, slow);
    await save(page);
    await closed();
    const item = screen.getByRole('heading', { level: 3, name: 'Invoices' }).closest('li')!;
    expect([valueOf('What it holds', item), valueOf('Sensitivity', item), valueOf('Count', item)]).toEqual(['Not recorded', 'Internal', 'Not recorded']);
  });
  test('a new count stays when an older request for the map is given up', async () => {
    const page = open('/systems/desk');
    await heading('Desk');
    later(120_000);
    page.server.answers['/api/map'] = never;
    await act(async () => returnToTab());
    await waitFor(() => expect(page.server.requests.filter((request) => request.path === '/api/map')).toHaveLength(2));
    const form = await start(page, 'Add a count of Tickets');
    type(form, 'Count (required)', '1350');
    type(form, 'How it was counted (required)', 'Export');
    await page.user.click(form.getByRole('button', { name: 'Save' }));
    await closed();
    expect(within(screen.getByRole('list', { name: 'Counts of Tickets' })).getAllByRole('listitem').map((li) => li.textContent).join(' ')).toMatch(/1,350counted by a person/);
  });
  test('a count for a kind of data that was just added is there too', async () => {
    const page = open('/systems/desk');
    const form = await start(page, 'Add a kind of data');
    type(form, 'Kind of data (required)', 'Invoices');
    await page.user.selectOptions(form.getByLabelText('Sensitivity (required)'), 'Internal');
    Object.assign(page.server.answers, slow);
    await save(page);
    await closed();
    const count = await start(page, 'Add a count of Invoices');
    type(count, 'Count (required)', '7');
    type(count, 'How it was counted (required)', 'Export');
    await page.user.click(count.getByRole('button', { name: 'Save' }));
    await closed();
    expect(within(screen.getByRole('list', { name: 'Counts of Invoices' })).getByRole('listitem').textContent).toMatch(/^7counted by a person/);
  });
  test('an archived record says so', async () => {
    const page = open('/vendors/parentco');
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    const form = within(await screen.findByRole('form', { name: 'Archive ParentCo?' }));
    type(form, /^Reason/, 'No longer used');
    Object.assign(page.server.answers, slow);
    await page.user.click(form.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('This vendor is archived.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore ParentCo' })).toBeTruthy();
  });
  test('a new count is there', async () => {
    const page = open('/systems/desk');
    const form = await start(page, 'Add a count of Tickets');
    type(form, 'Count (required)', '1350');
    type(form, 'Counted on (required)', '2026-01-05');
    type(form, 'How it was counted (required)', 'Export');
    Object.assign(page.server.answers, slow);
    await page.user.click(form.getByRole('button', { name: 'Save' }));
    await closed();
    expect(within(screen.getByRole('list', { name: 'Counts of Tickets' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1,350counted by a person5 Jan 2026Export', '1,350from demo-pull3 Jan 2026']);
  });
  test('the number of credentials is not the old one', async () => {
    const page = open('/connections/awkward-desk');
    await screen.findByText('2 credentials are linked.');
    const form = await start(page, 'Add a credential');
    type(form, 'Title (required)', 'New key');
    type(form, 'Purpose (required)', 'API key');
    Object.assign(page.server.answers, slow);
    await save(page);
    await closed();
    expect(screen.queryByText('2 credentials are linked.')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Credentials' })).getByText('Loading…')).toBeTruthy();
  });
});

describe('after a conflict, before the page has loaded again', () => {
  const NAME = connection('docs-reader').name;
  type Case = { entity: Entity; id: string; path: string; name: string; before: Values; other: [field: string, label: string, theirs: string]; mine: [field: string, label: string, text: string] };
  const item = mapAnswer().dataItems.find((d) => d.id === 'desk-tickets')!;
  const { counts: _, ...tickets } = item;
  const cases: Case[] = [
    { entity: 'vendor', id: 'parentco', path: '/vendors/parentco', name: 'ParentCo', before: vendor(), other: ['category', 'Category', 'Theirs'], mine: ['name', 'Name (required)', 'ParentCo Ltd'] },
    { entity: 'vendor_use', id: use().id!, path: '/vendors/parentco', name: 'contract', before: use(), other: ['owner', 'Owner', 'Theirs'], mine: ['notes', 'Notes', 'Mine'] },
    { entity: 'system', id: 'desk', path: '/systems/desk', name: 'Desk', before: mapAnswer().systems.find((v) => v.id === 'desk')!, other: ['notes', 'Notes', 'Theirs'], mine: ['name', 'Name (required)', 'Desk Two'] },
    { entity: 'connection', id: 'docs-reader', path: '/connections/docs-reader', name: NAME, before: connection('docs-reader'), other: ['owner', 'Owner', 'Theirs'], mine: ['lastUsedEvidence', 'Evidence of last use', 'Mine'] },
    { entity: 'data_item', id: 'desk-tickets', path: '/systems/desk', name: 'Tickets', before: tickets, other: ['contents', 'What it holds', 'Theirs'], mine: ['notes', 'Notes', 'Mine'] },
  ];
  const LISTS_AWAY: [string, Answer][] = [['never answers', never], ['fails', broken]];
  test.each(cases.flatMap((c) => LISTS_AWAY.map(([how, answer]) => [c.entity, how, c, answer] as const)))('%s, and the map %s: shows the other change, and the next edit starts from it', async (entity, _how, { id, path, name, before, other, mine }, answer) => {
    const page = await edit(path, name);
    const theirs = { ...before, [other[0]]: other[2], version: 2 };
    Object.assign(page.server.answers, stored(entity, id, theirs, [entry(2, [[other[0], null, other[2]]])]), { '/api/changes': conflict(2, { [other[0]]: other[2] }), '/api/map': answer, '/api/archived': answer });
    type(page.form, mine[1], mine[2]);
    await save(page);
    await page.form.findByRole('group', { name: CHANGED });
    page.server.answers['/api/changes'] = () => saved(id, 3);
    await save(page, null);
    await closed();
    expect(sent(page)[1], 'the change after the conflict').toMatchObject({ version: 2, patch: { [mine[0]]: mine[2] } });
    expect(document.body.textContent, 'what the other person changed').toContain('Theirs');
    expect(document.body.textContent, 'what this person changed').toContain(mine[2]);
    const next = await start(page, `Edit ${mine[0] === 'name' ? mine[2] : name}`);
    const field = next.getByLabelText<HTMLInputElement>(new RegExp(`^${other[1]}( \\(required\\))?$`));
    expect(field.value, 'the form has it too').toBe('Theirs');
    fireEvent.change(field, { target: { value: 'Third' } });
    await save(page);
    await closed();
    expect(sent(page)[2]).toMatchObject({ version: 3, patch: { [other[0]]: 'Third' } });
  });
  test('a copy that is newer than what was saved stays', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    const answer = held();
    page.server.answers['/api/changes'] = answer.answer;
    await save(page);
    page.server.answers['/api/map'] = () => json(changed((map) => { Object.assign(map.vendors.find((v) => v.id === 'parentco')!, { category: 'Newer', version: 3 }); }));
    later(120_000);
    await act(async () => returnToTab());
    page.server.answers['/api/map'] = never;
    await answer.release(saved('parentco', 2));
    await closed();
    expect(valueOf('Category')).toBe('Newer');
  });
  test('the current values of a record that someone archived since then do not come back', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    page.server.answers['/api/map'] = broken;
    await save(page);
    await closed();
    page.server.answers['/api/map'] = () => json(changed((map) => { map.vendors = map.vendors.filter((v) => v.id !== 'parentco'); }));
    page.server.answers['/api/archived'] = () => json({ ...mapAnswer(1), vendors: [...mapAnswer(1).vendors, vendor({ archived: 1, version: 3 })] });
    await page.user.click(screen.getByRole('link', { name: 'Vendors' }));
    later(120_000);
    await act(async () => returnToTab());
    await screen.findByText('9 vendors');
    expect(screen.queryByRole('link', { name: 'ParentCo' })).toBeNull();
  });
});

describe('after archiving or restoring, while the lists load again', () => {
  const NAME = connection('docs-reader').name;
  /** Both lists of a server that has this record as archived or not, in this version. */
  const listsWith = (list: 'vendors' | 'connections', id: string, archived: 0 | 1, version: number): { map: MapAnswer; archived: MapAnswer } => {
    const [map, old] = [structuredClone(mapAnswer()), structuredClone(mapAnswer(1))];
    const record = { ...(map[list] as Values[]).find((r) => r.id === id)!, archived, version };
    Object.assign(map, { [list]: (map[list] as Values[]).flatMap((r) => (r.id !== id ? [r] : archived ? [] : [record])) });
    if (archived) Object.assign(old, { [list]: [...old[list], record] });
    return { map, archived: old };
  };
  const records = [
    ['archive', 'vendors', '/vendors/parentco', 'parentco', 'ParentCo'],
    ['restore', 'vendors', '/vendors/parentco', 'parentco', 'ParentCo'],
    ['archive', 'connections', '/connections/docs-reader', 'docs-reader', NAME],
    ['restore', 'connections', '/connections/docs-reader', 'docs-reader', NAME],
  ] as const;
  const orders = [
    ['the map answers first', ['map', 'archived'], undefined], ['the archived ones answer first', ['archived', 'map'], undefined],
    ['the map fails', ['archived'], 'map'], ['the archived ones fail', ['map'], 'archived'], ['both fail', [], 'both'],
  ] as const;
  test.each(records.flatMap((r) => orders.map((o) => [r[0], r[1], o[0], r, o] as const)))('%s one of the %s, %s: the page, the message and the focus stay', async (action, list, _order, [, , path, id, name], [, answered, failing]) => {
    const to = action === 'archive' ? 1 : 0;
    const before = listsWith(list, id, to ? 0 : 1, 1);
    const page = open(path, {
      '/api/map': () => json(before.map), '/api/archived': () => json(before.archived),
      [`/api/record/connection/${id}`]: () => json({ record: { ...connection('docs-reader'), archived: to ? 0 : 1 }, observations: [], credentialCount: 0 }),
    });
    const [verb, opposite, done] = action === 'archive' ? ['Archive', 'Restore', 'Archived.'] : ['Restore', 'Archive', 'Restored.'];
    const button = await screen.findByRole('button', { name: `${verb} ${name}` });
    await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
    await page.user.click(button);
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    const answers = { map: held(), archived: held() };
    for (const which of ['map', 'archived'] as const) page.server.answers[`/api/${which}`] = failing === which || failing === 'both' ? broken : answers[which].answer;
    const stays = async (when: string) => {
      await act(async () => {});
      expect(screen.queryByText(/not found/i), `${when}: found`).toBeNull();
      expect(screen.queryByRole('heading', { level: 1, name }), `${when}: heading`).toBeTruthy();
      expect(screen.queryByText(done), `${when}: message`).toBeTruthy();
      expect(document.activeElement, `${when}: focus`).toBe(screen.queryByRole('button', { name: `${opposite} ${name}` }));
      expect(screen.queryAllByRole('button', { name: `${opposite} ${name}` }), `${when}: shown once`).toHaveLength(1);
    };
    await page.user.click(screen.getByRole('button', { name: verb }));
    await closed();
    await stays('at once');
    const lists = listsWith(list, id, to, 2);
    for (const which of answered) {
      await answers[which].release(json(lists[which]));
      await stays(`after ${which}`);
    }
    if (failing) {
      const failed = failing === 'both' ? '/api/map' : `/api/${failing}`;
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 700); }); });
      // The page of an archived connection has all it needs without the archived ones.
      if (list === 'vendors' || failing !== 'archived') expect(page.server.requests.filter((request) => request.path === failed).length, 'asked for').toBeGreaterThan(1);
      await stays('after the failure');
    }
  });
  test('an answer that was asked for before the change does not count', async () => {
    const [early, second] = [held(), held()];
    const page = open('/vendors/parentco', { '/api/archived': early.answer });
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    const lists = listsWith('vendors', 'parentco', 1, 2);
    Object.assign(page.server.answers, { '/api/map': () => json(lists.map), '/api/archived': second.answer });
    await page.user.click(screen.getByRole('button', { name: 'Archive' }));
    await closed();
    await early.release(json(mapAnswer(1)));
    expect(await heading('ParentCo'), 'after the early answer').toBeTruthy();
    expect(screen.getByText('Archived.')).toBeTruthy();
    await second.release(json(lists.archived));
    expect(screen.getByText('This vendor is archived.')).toBeTruthy();
  });
  /** Both lists of a server where what a system has was archived, and then perhaps the system. */
  const emptied = (isArchived: boolean) => {
    const [map, old] = [structuredClone(mapAnswer()), structuredClone(mapAnswer(1))];
    const system = map.systems.find((s) => s.id === 'desk')!;
    const isOfDesk = (c: MapAnswer['connections'][number]) => c.fromSystemId === 'desk' || c.toSystemId === 'desk';
    old.connections.push(...map.connections.filter(isOfDesk).map((c) => ({ ...c, archived: 1 as const, version: 2 })));
    old.dataItems.push(...map.dataItems.filter((d) => d.systemId === 'desk').map((d) => ({ ...d, archived: 1 as const, version: 2 })));
    map.connections = map.connections.filter((c) => !isOfDesk(c));
    map.dataItems = map.dataItems.filter((d) => d.systemId !== 'desk');
    if (isArchived) {
      map.systems = map.systems.filter((s) => s.id !== 'desk');
      old.systems.push({ ...system, archived: 1, version: 2 });
    }
    return { map, archived: old };
  };
  /** `archived` is the answer from then on. Until then, the archived records don't have the system. */
  const archiveDesk = async (page: Page, archived?: Answer) => {
    await page.user.click(await screen.findByRole('button', { name: 'Archive Desk' }));
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    page.server.answers['/api/map'] = () => json(emptied(true).map);
    if (archived) page.server.answers['/api/archived'] = archived;
    await page.user.click(screen.getByRole('button', { name: 'Archive' }));
    await closed();
    await waitFor(() => expect(document.activeElement, 'focus').toBe(screen.getByRole('button', { name: 'Restore Desk' })));
    expect(screen.getByText('Archived.')).toBeTruthy();
  };
  const hasAll = async () => {
    expect(await screen.findByRole('heading', { name: '2 connections' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '2 kinds of data' })).toBeTruthy();
    expect(screen.getByText('Archived.')).toBeTruthy();
  };
  const openEmptied = async (archived: Answer) => {
    const page = open('/systems/desk', { '/api/map': () => json(emptied(false).map), '/api/archived': archived });
    await heading('Desk');
    expect(screen.getByRole('heading', { name: 'No current connections' })).toBeTruthy();
    return page;
  };
  test('the page of a system has what was archived before it', async () => {
    await archiveDesk(await openEmptied(() => json(emptied(false).archived)), () => json(emptied(true).archived));
    await hasAll();
  });
  test('the page of a system says what can be missing while the archived records load', async () => {
    const answer = held();
    await archiveDesk(await openEmptied(answer.answer));
    expect(screen.getByText('Loading archived records, so connections and kinds of data can be missing…')).toBeTruthy();
    await answer.release(json(emptied(true).archived));
    await hasAll();
  });
  test('the page of a system says what can be missing if the archived records do not load', async () => {
    const page = await openEmptied(broken);
    await archiveDesk(page);
    expect(await screen.findByText("The archived records didn't load, so connections and kinds of data can be missing.")).toBeTruthy();
    page.server.answers['/api/archived'] = () => json(emptied(true).archived);
    await page.user.click(screen.getByRole('button', { name: 'Try again' }));
    await hasAll();
  });
  test('a current page that shows archived records says the same if they do not load', async () => {
    const page = await openEmptied(broken);
    await page.user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(await screen.findByText("The archived records didn't load, so connections and kinds of data can be missing.")).toBeTruthy();
  });
  test('the page of an archived vendor says all that can be missing', async () => {
    const page = open('/vendors/parentco', { '/api/archived': broken });
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    await page.user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText("The archived records didn't load, so connections, systems, kinds of data and contracts can be missing.")).toBeTruthy();
  });
  test('a late answer from before the archiving does not take the record away', async () => {
    const [early, second] = [held(), held()];
    const page = await openEmptied(() => json(emptied(false).archived));
    await screen.findByText('2 archived connections are not listed here.');
    later(120_000);
    page.server.answers['/api/archived'] = early.answer;
    const asked = () => page.server.requests.filter((request) => request.path === '/api/archived').length;
    await act(async () => returnToTab());
    await waitFor(() => expect(asked(), 'asked for before the change').toBe(2));
    page.server.answers['/api/archived'] = second.answer;
    await archiveDesk(page);
    await early.release(json(emptied(false).archived));
    expect(screen.queryByText(/not found/i)).toBeNull();
    await hasAll();
    await waitFor(() => expect(asked(), 'asked for again').toBe(3));
    await second.release(json(emptied(true).archived));
    await hasAll();
  });
  test('a late answer from before the restoring does not take the record away', async () => {
    const [early, second] = [held(), held()];
    const page = open('/systems/desk', { '/api/map': () => json(emptied(true).map), '/api/archived': () => json(emptied(true).archived) });
    await screen.findByRole('button', { name: 'Restore Desk' });
    later(120_000);
    page.server.answers['/api/map'] = early.answer;
    await act(async () => returnToTab());
    await waitFor(() => expect(page.server.requests.filter((request) => request.path === '/api/map')).toHaveLength(2));
    page.server.answers['/api/map'] = second.answer;
    await page.user.click(screen.getByRole('button', { name: 'Restore Desk' }));
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    await page.user.click(screen.getByRole('button', { name: 'Restore' }));
    await closed();
    for (const [when, release] of [['early', () => early.release(json(emptied(true).map))], ['second', () => second.release(json(emptied(false).map))]] as const) {
      await release();
      expect(screen.queryByRole('heading', { level: 1, name: 'Desk' }), `after the ${when} answer`).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Archive Desk' }), `after the ${when} answer: restored`).toBeTruthy();
      expect(screen.queryByText('Restored.'), `after the ${when} answer: message`).toBeTruthy();
    }
  });
  test('of a record that is in both lists, the newer one is shown', async () => {
    // Someone else archived it between the two answers.
    const page = open('/systems/docs', { '/api/archived': () => json(listsWith('connections', 'docs-reader', 1, 2).archived) });
    await heading('Docs');
    await page.user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await waitFor(() => expect(page.server.requests.map((request) => request.path)).toContain('/api/archived'));
    const section = (await screen.findByRole('heading', { name: '1 connection' })).closest('section')!;
    await waitFor(() => expect(section.textContent).toMatch(/archived/i));
    expect(within(section).getAllByRole('link', { name: NAME }), 'once').toHaveLength(1);
  });
  test('an archived connection is listed and counted once', async () => {
    const page = open('/connections/docs-reader');
    await page.user.click(await screen.findByRole('button', { name: `Archive ${NAME}` }));
    type(within(await screen.findByRole('form')), /^Reason/, 'Made up');
    // The map keeps its old copy, and the archived ones already have the new one.
    Object.assign(page.server.answers, { '/api/map': broken, '/api/archived': () => json(listsWith('connections', 'docs-reader', 1, 2).archived) });
    await page.user.click(screen.getByRole('button', { name: 'Archive' }));
    await closed();
    await page.user.click(screen.getAllByRole('link', { name: 'Docs' })[0]!);
    await heading('Docs');
    await screen.findByRole('heading', { name: 'No current connections' });
    await page.user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(await screen.findByRole('heading', { name: '1 connection' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: NAME })).toHaveLength(1);
  });
});

describe('leaving a form', () => {
  const ask = () => screen.findByRole('alertdialog', { name: 'Leave without saving?' });
  test('with unsaved text asks first; staying keeps the text and leaving drops it', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await page.user.click(within(await ask()).getByRole('button', { name: 'Stay' }));
    expect(page.address()).toBe('/vendors/parentco');
    expect(value('Category (required)')).toBe('Support');
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await page.user.click(within(await ask()).getByRole('button', { name: 'Leave' }));
    expect(await heading('Systems')).toBeTruthy();
    act(() => page.history.back());
    await heading('ParentCo');
    expect(screen.queryByRole('form'), 'closed').toBeNull();
  });
  test('while a change is on its way says that it may still be saved', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': never });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave before the app answers?' });
    expect(dialog.textContent).toContain('Your change was sent, so it may still be saved.');
    expect(dialog.textContent).not.toContain('will be lost');
  });
  test('says the same while the outcome is unknown', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': unreachable });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await page.form.findByRole('button', { name: 'Send again' });
    await page.user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('Your change was sent, so it may still be saved.');
  });
  test('an answer that comes while the question is open takes the question back', async () => {
    const answer = held();
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': answer.answer });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await screen.findByRole('alertdialog');
    await answer.release(saved('parentco', 2));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('Saved.')).toBeTruthy();
    expect(page.address(), 'the person did not say to leave').toBe('/vendors/parentco');
  });
  test('without a change does not ask', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    expect(await heading('Systems')).toBeTruthy();
  });
  test('closing the page asks only while there is unsaved text', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(close(), 'nothing typed').toBe(false);
    type(page.form, 'Category (required)', 'Support');
    expect(close(), 'typed').toBe(true);
    await save(page);
    await closed();
    expect(close(), 'saved').toBe(false);
  });
  test('Cancel asks too when there is unsaved text', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, /^Reason/, 'Review');
    await page.user.click(screen.getByRole('button', { name: 'Cancel' }));
    await page.user.click(within(await ask()).getByRole('button', { name: 'Leave' }));
    await closed();
    expect(sent(page)).toEqual([]);
  });
  test('details opened over the same page do not ask, and the text stays', async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await page.user.click(screen.getByRole('link', { name: 'Docs to =1+1' }));
    await screen.findByRole('dialog', { name: 'Docs to =1+1' });
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(value('Category (required)')).toBe('Support');
  });
  test.each<[string, (map: MapAnswer) => void]>([
    ['has other values', (map) => { Object.assign(map.vendors.find((v) => v.id === 'parentco')!, { category: 'Tools', version: 2 }); }],
    ['no longer has the record', (map) => { map.vendors = map.vendors.filter((v) => v.id !== 'parentco'); }],
  ])('a background refresh that %s leaves the form alone', async (_, change) => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Name (required)', 'ParentCo Ltd');
    const loads = () => page.server.requests.filter((r) => r.path === '/api/map').length;
    const before = loads();
    page.server.answers['/api/map'] = () => json(changed(change));
    later(120_000);
    await act(async () => returnToTab());
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    await act(async () => {});
    expect([value('Name (required)'), value('Category (required)')]).toEqual(['ParentCo Ltd', 'Helpdesk']);
    await save(page);
    await waitFor(() => expect(sent(page)[0], 'the version that was loaded').toMatchObject({ version: 1, patch: { name: 'ParentCo Ltd' } }));
  });
});

describe('a late answer', () => {
  const leave = async (page: Page, link: string) => {
    await page.user.click(screen.getByRole('link', { name: link }));
    await page.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
  };
  /** Opens the form of a system and types in it, then checks that nothing took it away. */
  const typeInSecond = async (page: Page) => {
    await heading('Systems');
    await page.user.click(await screen.findByRole('link', { name: 'Desk' }));
    await heading('Desk');
    const form = await start(page, 'Edit Desk');
    type(form, 'Notes', 'Second form');
    return async () => {
      await act(async () => {});
      expect(screen.queryByRole('form', { name: 'Edit Desk' }), 'the second form is open').toBeTruthy();
      expect(value('Notes'), 'its text').toBe('Second form');
      expect(page.address(), 'its page').toBe('/systems/desk');
    };
  };
  const loads = (page: Page) => page.server.requests.filter((r) => r.path === '/api/map').length;
  test('of an edit closes only its own form, and the data loads again', async () => {
    const answer = held();
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': answer.answer });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await leave(page, 'Systems');
    const check = await typeInSecond(page);
    const before = loads(page);
    await answer.release(saved('parentco', 2));
    await check();
    await waitFor(() => expect(loads(page), 'the data').toBeGreaterThan(before));
    await page.user.click(screen.getByRole('link', { name: 'Vendors' }));
    expect(await screen.findByRole('alertdialog', { name: 'Leave without saving?' }), 'the text still counts as unsaved').toBeTruthy();
  });
  test('of a refused edit says nothing in another form', async () => {
    const answer = held();
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': answer.answer });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await leave(page, 'Systems');
    const check = await typeInSecond(page);
    await answer.release(json({ ok: false, error: 'invalid', errors: [{ field: '', message: 'Not this one.' }] }, 400));
    await check();
    expect(screen.queryByText('Not this one.')).toBeNull();
  });
  test('of a new vendor does not open its page from another form', async () => {
    const answer = held();
    const page = open('/', { '/api/changes': answer.answer });
    await screen.findByText('10 vendors');
    const form = await start(page, 'Add a vendor');
    type(form, 'Name (required)', 'Acorn');
    type(form, 'Category (required)', 'Backup');
    await save(page);
    await leave(page, 'Systems');
    const check = await typeInSecond(page);
    await answer.release(saved('new-record', 1));
    await check();
  });
  test('of archiving leaves another form alone', async () => {
    const answer = held();
    const page = open('/vendors/parentco', { '/api/changes': answer.answer });
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    const form = within(await screen.findByRole('form', { name: 'Archive ParentCo?' }));
    type(form, /^Reason/, 'No longer used');
    await page.user.click(form.getByRole('button', { name: 'Archive' }));
    await leave(page, 'Systems');
    const check = await typeInSecond(page);
    await answer.release(saved('parentco', 2));
    await check();
  });
  test('of a count leaves another form alone', async () => {
    const answer = held();
    const page = open('/systems/docs', { '/api/counts': answer.answer, '/api/map': () => json(changed((map) => { map.dataItems.push({ ...map.dataItems[0]!, id: 'docs-notes', systemId: 'docs', dataType: 'Pages' }); })) });
    const form = await start(page, 'Add a count of Pages');
    type(form, 'Count (required)', '5');
    type(form, 'How it was counted (required)', 'Export');
    await page.user.click(form.getByRole('button', { name: 'Save' }));
    await leave(page, 'Systems');
    const check = await typeInSecond(page);
    await answer.release(json({ ok: true }));
    await check();
  });
  test('to an earlier save does not replace a later one', async () => {
    const first = held();
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': first.answer });
    type(page.form, 'Category (required)', 'FIRST');
    await save(page);
    await leave(page, 'Systems');
    await heading('Systems');
    act(() => page.history.back());
    await heading('ParentCo');
    const form = await start(page, 'Edit ParentCo');
    type(form, 'Category (required)', 'SECOND');
    Object.assign(page.server.answers, stored('vendor', 'parentco', vendor({ category: 'FIRST', version: 2 }), [entry(2, [['category', 'Helpdesk', 'FIRST']], { actor: PERSON.actor })]), {
      '/api/changes': conflict(2, { category: 'FIRST' }), '/api/map': never,
    });
    await save(page);
    await page.user.click(await screen.findByLabelText('What you typed: SECOND'));
    page.server.answers['/api/changes'] = () => saved('parentco', 3);
    await save(page, null);
    await closed();
    expect(valueOf('Category'), 'after the later save').toBe('SECOND');
    await first.release(saved('parentco', 2));
    expect(valueOf('Category'), 'after the late answer').toBe('SECOND');
    const next = await start(page, 'Edit ParentCo');
    type(next, 'Category (required)', 'THIRD');
    await save(page);
    await closed();
    expect(sent(page).at(-1)).toMatchObject({ version: 3, patch: { category: 'THIRD' } });
  });
  test('and an earlier version that the server went back to can still be edited', async () => {
    // The database was restored from a backup, so its versions start again from a lower number.
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': () => saved('parentco', 5) });
    type(page.form, 'Category (required)', 'Lost');
    await save(page);
    await closed();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    const form = await start(page, 'Edit ParentCo');
    type(form, 'Category (required)', 'Again');
    Object.assign(page.server.answers, stored('vendor', 'parentco', vendor(), []), { '/api/changes': conflict(1, {}) });
    await save(page);
    await page.user.click(await screen.findByLabelText('What you typed: Again'));
    page.server.answers['/api/changes'] = () => saved('parentco', 2);
    await save(page, null);
    await closed();
    expect(valueOf('Category')).toBe('Again');
  });
  test('does not bring back a record that someone archived since then', async () => {
    const answer = held();
    const page = await edit('/connections/docs-reader', connection('docs-reader').name, { '/api/changes': answer.answer });
    type(page.form, 'Owner', 'Blair Example');
    await save(page);
    Object.assign(page.server.answers, {
      '/api/map': () => json(changed((map) => { map.connections = map.connections.filter((c) => c.id !== 'docs-reader'); })),
      '/api/archived': () => json({ ...mapAnswer(1), connections: [{ ...connection('docs-reader'), archived: 1, version: 3 }] }),
    });
    await leave(page, 'Systems');
    await page.user.click(await screen.findByRole('link', { name: 'Docs' }));
    await heading('Docs');
    later(120_000);
    await act(async () => returnToTab());
    await screen.findByRole('heading', { name: 'No current connections' });
    await page.user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await screen.findByRole('heading', { name: '1 connection' });
    await page.user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    page.server.answers['/api/map'] = never;
    await answer.release(saved('docs-reader', 2));
    expect(screen.queryByRole('heading', { name: 'No current connections' }), 'still archived').toBeTruthy();
  });
  test('does not close a second form for the same record', async () => {
    const answer = held();
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': answer.answer });
    type(page.form, 'Category (required)', 'Support');
    await save(page);
    await leave(page, 'Systems');
    await heading('Systems');
    act(() => page.history.back());
    await heading('ParentCo');
    const form = await start(page, 'Edit ParentCo');
    type(form, 'Category (required)', 'Second form');
    await answer.release(saved('parentco', 2));
    await act(async () => {});
    expect(value('Category (required)')).toBe('Second form');
  });
});

describe('the form of a connection', () => {
  const PATH = '/connections/docs-reader';
  const NAME = 'Docs to =1+1';
  const gone = { ...connection('docs-reader'), archived: 1, version: 2 };
  const archivedNow = stored('connection', 'docs-reader', gone, [entry(2, [], { action: 'archive' })]);
  const refreshed = async (page: Page) => {
    const loads = () => page.server.requests.filter((r) => r.path === '/api/record/connection/docs-reader').length;
    const before = loads();
    Object.assign(page.server.answers, archivedNow);
    later(120_000);
    await act(async () => returnToTab());
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    await act(async () => {});
  };
  test('stays when a background refresh finds the connection archived', async () => {
    const page = await edit(PATH, NAME);
    type(page.form, 'Owner', 'Blair Example');
    await refreshed(page);
    expect(value('Owner')).toBe('Blair Example');
  });
  test('stays when the change itself finds that out', async () => {
    const page = await edit(PATH, NAME);
    type(page.form, 'Owner', 'Blair Example');
    Object.assign(page.server.answers, archivedNow, { '/api/changes': conflict(2, { owner: null }) });
    await save(page);
    expect((await page.form.findByRole('group', { name: CHANGED })).textContent).toContain(`${OTHER} archived this record.`);
    await act(async () => {});
    expect(value('Owner')).toBe('Blair Example');
  });
  test('stays when it was opened before the reports had loaded', async () => {
    const report = held();
    const page = open(PATH, { '/api/record/connection/docs-reader': report.answer });
    const form = await start(page, `Edit ${NAME}`);
    type(form, 'Owner', 'Blair Example');
    await report.release(json({ record: gone, observations: [], credentialCount: 0 }));
    await act(async () => {});
    expect(value('Owner')).toBe('Blair Example');
  });
  test('and a form to add a credential to it stay too', async () => {
    const page = open(PATH);
    const form = await start(page, 'Add a credential');
    type(form, 'Title (required)', 'New key');
    await refreshed(page);
    expect(value('Title (required)')).toBe('New key');
  });
  test('to archive it does not turn into one to restore it', async () => {
    const page = open(PATH);
    await page.user.click(await screen.findByRole('button', { name: `Archive ${NAME}` }));
    type(within(await screen.findByRole('form', { name: `Archive ${NAME}?` })), /^Reason/, 'No longer used');
    await refreshed(page);
    expect(screen.queryByRole('form', { name: `Archive ${NAME}?` })).toBeTruthy();
    expect(value(/^Reason/)).toBe('No longer used');
  });
});

describe('Use this value', () => {
  const propose = async (answers: Page['server']['answers'] = {}) => {
    const page = open('/connections/docs-reader', answers);
    await page.user.click(await screen.findByRole('button', { name: 'Use this value' }));
    return { ...page, panel: within(await screen.findByRole('group', { name: 'Replace the recorded value?' })) };
  };
  test('shows both values first, then sends an ordinary edit with a fixed reason', async () => {
    const page = await propose();
    const panel = screen.getByRole('group', { name: 'Replace the recorded value?' });
    expect([valueOf('Recorded now', panel), valueOf('Reported by demo-pull on 3 Jan 2026', panel)]).toEqual(['Can read data', 'Can change data']);
    expect(sent(page), 'nothing sent yet').toEqual([]);
    await page.user.click(page.panel.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(sent(page)).toEqual([{ entity: 'connection', id: 'docs-reader', version: 1, patch: { accessLevel: 'write' }, reason: 'Used the value from demo-pull' }]));
  });
  test('after a change by someone else shows the current value and its version, and asks again', async () => {
    const current = { ...connection('docs-reader'), accessLevel: 'admin', version: 2 };
    const page = await propose();
    Object.assign(page.server.answers, stored('connection', 'docs-reader', current, [entry(2, [['accessLevel', 'read', 'admin']])]), {
      '/api/record/connection/docs-reader': () => json({ record: current, observations: observations.map(({ entity: _, entityId: __, ...o }) => o), credentialCount: 0 }), '/api/changes': conflict(2, { accessLevel: 'admin' }) });
    await page.user.click(page.panel.getByRole('button', { name: 'Replace' }));
    const panel = screen.getByRole('group', { name: 'Replace the recorded value?' });
    await waitFor(() => expect(valueOf('Recorded now', panel)).toBe('Full or admin'));
    expect(panel.textContent).toContain('This record was changed after you opened it. Check the recorded value.');
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'docs-reader', version: 3 });
    await page.user.click(page.panel.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(sent(page)[1]).toMatchObject({ version: 2, patch: { accessLevel: 'write' } }));
  });
  test('sends the version that was shown, also when a newer one loaded in the background', async () => {
    const page = await propose();
    const newer = { ...connection('docs-reader'), accessLevel: 'admin', version: 2 };
    page.server.answers['/api/record/connection/docs-reader'] = () => json({ record: newer, observations: observations.map(({ entity: _, entityId: __, ...o }) => o), credentialCount: 0 });
    later(61_000);
    act(() => { returnToTab(); });
    await waitFor(() => expect(valueOf('Version')).toBe('2'));
    expect(valueOf('Recorded now', screen.getByRole('group', { name: 'Replace the recorded value?' })), 'what the person sees').toBe('Can read data');
    await page.user.click(page.panel.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(sent(page)[0]).toMatchObject({ version: 1 }));
  });
  test('without an answer offers only to send the same request again', async () => {
    const page = await propose();
    page.server.answers['*'] = unreachable;
    await page.user.click(page.panel.getByRole('button', { name: 'Replace' }));
    expect(await page.panel.findByRole('button', { name: 'Send again' })).toBeTruthy();
    expect(page.panel.queryByRole('button', { name: 'Replace' })).toBeNull();
    page.server.answers = {};
    await page.user.click(page.panel.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Replace the recorded value?' })).toBeNull());
    expect(sent(page)).toHaveLength(3);
    expect(new Set(requestIds(page)).size, 'request IDs').toBe(1);
  });
  test('is not offered where a source agrees', async () => {
    open('/connections/docs-reader', { '/api/record/connection/docs-reader': () => json({ record: connection('docs-reader'), credentialCount: 0, observations: [{ ...observations[0]!, value: 'read' }] }) });
    await screen.findByText(/^demo-pull reported the same/);
    expect(screen.queryByRole('button', { name: 'Use this value' })).toBeNull();
  });
  test('sends a reported end with the other field of its pair, and a priority as a number', async () => {
    const reports = [{ ...observations[0]!, id: 5, field: 'fromVendorId', value: 'parentco' }, { ...observations[0]!, id: 6, field: 'priority', value: '2' }];
    const page = open('/connections/docs-reader', { '/api/record/connection/docs-reader': () => json({ record: connection('docs-reader'), credentialCount: 0, observations: reports }) });
    for (const [i, patch] of [{ fromVendorId: 'parentco', fromSystemId: null }, { priority: 2 }].entries()) {
      await page.user.click((await screen.findAllByRole('button', { name: 'Use this value' })).at(-i)!); // the first one is gone once its value is recorded
      await page.user.click(screen.getByRole('button', { name: 'Replace' }));
      await waitFor(() => expect(sent(page)[i]).toMatchObject({ patch }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull());
    }
  });
});

describe('archiving', () => {
  const askTo = async (page: Page, verb: 'Archive' | 'Restore', name: string) => {
    await page.user.click(await screen.findByRole('button', { name: `${verb} ${name}` }));
    const form = within(await screen.findByRole('form', { name: `${verb} ${name}?` }));
    type(form, /^Reason/, 'No longer used');
    await page.user.click(form.getByRole('button', { name: verb }));
    return form;
  };
  test('asks first, names the record and says what happens', async () => {
    const page = open('/vendors/parentco');
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    const form = await screen.findByRole('form', { name: 'Archive ParentCo?' });
    expect(form.textContent).toContain("It leaves the lists, but nothing is deleted. You can restore it later.");
    expect(sent(page), 'not yet').toEqual([]);
    fireEvent.change(within(form).getByLabelText(/^Reason/), { target: { value: 'No longer used' } });
    await page.user.click(within(form).getByRole('button', { name: 'Archive' }));
    await closed();
    expect(sent(page)).toEqual([{ entity: 'vendor', id: 'parentco', version: 1, patch: { archived: true }, reason: 'No longer used' }]);
  });
  test('needs a reason', async () => {
    const page = open('/vendors/parentco');
    await page.user.click(await screen.findByRole('button', { name: 'Archive ParentCo' }));
    await page.user.click(within(await screen.findByRole('form', { name: 'Archive ParentCo?' })).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(described(screen.getByLabelText(/^Reason/))).toContain('Say why you are making this change.'));
    expect(sent(page)).toEqual([]);
  });
  test('a refusal has the message of the server, with links to what is in the way', async () => {
    const page = open('/vendors/formula', { '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'archived', message: 'First archive the 2 connections that refer to this.' }] }, 400) });
    await page.user.click(await screen.findByRole('button', { name: 'Archive =1+1' }));
    const form = within(await screen.findByRole('form', { name: 'Archive =1+1?' }));
    type(form, /^Reason/, 'No longer used');
    await page.user.click(form.getByRole('button', { name: 'Archive' }));
    expect(await form.findByText('First archive the 2 connections that refer to this.')).toBeTruthy();
    const links = within(await form.findByRole('list', { name: 'In the way' })).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['=1+1 to Desk', '/connections/old-desk'], ['Docs to =1+1', '/connections/docs-reader']]);
  });
  test('a refusal names what is in the way, also when the answer to an earlier save comes while that loads', async () => {
    const save = held();
    // The page was loaded before anyone connected Docs to =1+1.
    const page = await edit('/vendors/parentco', 'ParentCo', { '/api/changes': save.answer, '/api/map': () => json(changed((map) => { map.connections = map.connections.filter((c) => c.id !== 'docs-reader'); })) });
    type(page.form, 'Category (required)', 'Support');
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Yearly review' } });
    await page.user.click(screen.getByRole('button', { name: 'Save' }));
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await page.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    await page.user.click(await screen.findByRole('link', { name: 'Docs' }));
    const maps: ((response: Response) => void)[] = [];
    Object.assign(page.server.answers, {
      '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'archived', message: 'First archive the 1 connection that refers to this.' }] }, 400),
      '/api/map': () => new Promise<Response>((resolve) => { maps.push(resolve); }),
    });
    const form = await askTo(page, 'Archive', 'Docs');
    await waitFor(() => expect(maps, 'what is in the way is loading').toHaveLength(1));
    await save.release(saved('parentco', 2));
    await act(async () => { for (const release of maps) release(json(mapAnswer())); });
    expect(await form.findByText('First archive the 1 connection that refers to this.')).toBeTruthy();
    const links = within(await form.findByRole('list', { name: 'In the way' })).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Docs to =1+1', '/connections/docs-reader']]);
  });
  test('an archived record offers only to restore it', async () => {
    const [current, old] = [structuredClone(mapAnswer()), mapAnswer(1)];
    old.vendors.push({ ...vendor(), archived: 1, version: 2 });
    current.vendors = current.vendors.filter((v) => v.id !== 'parentco');
    const page = open('/vendors/parentco', { '/api/map': () => json(current), '/api/archived': () => json(old) });
    await page.user.click(await screen.findByRole('button', { name: 'Restore ParentCo' }));
    expect(screen.queryByRole('button', { name: 'Edit ParentCo' })).toBeNull();
    const form = within(await screen.findByRole('form', { name: 'Restore ParentCo?' }));
    type(form, /^Reason/, 'Used again');
    await page.user.click(form.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(sent(page)).toEqual([{ entity: 'vendor', id: 'parentco', version: 2, patch: { archived: false }, reason: 'Used again' }]));
  });
  test('a restore that is refused links to the archived record that it refers to', async () => {
    const [current, old] = [structuredClone(mapAnswer()), mapAnswer(1)];
    old.vendors.push({ ...vendor(), archived: 1 });
    old.systems.push({ ...current.systems.find((system) => system.id === 'docs')!, vendorId: 'parentco', archived: 1 });
    current.vendors = current.vendors.filter((v) => v.id !== 'parentco');
    current.systems = current.systems.filter((system) => system.id !== 'docs');
    const page = open('/systems/docs', { '/api/map': () => json(current), '/api/archived': () => json(old), '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'archived', message: 'First restore the vendor.' }] }, 400) });
    const form = await askTo(page, 'Restore', 'Docs');
    expect(await form.findByText('First restore the vendor.')).toBeTruthy();
    const links = within(await form.findByRole('list', { name: 'In the way' })).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['ParentCo', '/vendors/parentco']]);
  });
  test('after a change by someone else says so, and archives only when asked again', async () => {
    const page = open('/vendors/parentco', { ...stored('vendor', 'parentco', vendor({ category: 'Tools', version: 2 }), [entry(2, [['category', 'Helpdesk', 'Tools']])]), '/api/changes': conflict(2, { category: 'Tools' }) });
    const form = await askTo(page, 'Archive', 'ParentCo');
    expect(await form.findByText(`${OTHER} changed this record on 5 Jan 2026, 05:00 EST. Select Archive again if you still want to.`)).toBeTruthy();
    expect(sent(page), 'only one request so far').toHaveLength(1);
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 3 });
    await page.user.click(form.getByRole('button', { name: 'Archive' }));
    await closed();
    expect(sent(page)[1]).toEqual({ entity: 'vendor', id: 'parentco', version: 2, patch: { archived: true }, reason: 'No longer used' });
  });
  test('says who was first when the record is archived already', async () => {
    const page = open('/vendors/parentco', { ...stored('vendor', 'parentco', vendor({ archived: 1, version: 2 }), [entry(2, [], { action: 'archive' })]), '/api/changes': conflict(2, { archived: true }) });
    await askTo(page, 'Archive', 'ParentCo');
    expect(await screen.findByText(`Already archived by ${OTHER}.`)).toBeTruthy();
    expect(sent(page)).toHaveLength(1);
  });
  test('without an answer sends the same request again, with the reason locked', async () => {
    const page = open('/vendors/parentco', { '/api/changes': unreachable });
    const form = await askTo(page, 'Archive', 'ParentCo');
    const again = await form.findByRole('button', { name: 'Send again' });
    expect(form.getByLabelText<HTMLInputElement>(/^Reason/).readOnly, 'locked').toBe(true);
    expect(value(/^Reason/)).toBe('No longer used');
    expect(form.queryByRole('button', { name: 'Archive' })).toBeNull();
    page.server.answers = {};
    await page.user.click(again);
    expect(await screen.findByText('Archived.')).toBeTruthy();
    expect(sent(page)).toHaveLength(3);
    expect(new Set(requestIds(page)).size, 'request IDs').toBe(1);
  });
  test.each(['/vendors/parentco', '/systems/desk', '/connections/docs-reader'])('%s has no way to delete anything', async (path) => {
    open(path);
    await screen.findAllByRole('button', { name: /^Archive / });
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });
});

describe('the data catalog', () => {
  const item = async (name: string) => (await screen.findByRole('heading', { level: 3, name })).closest('li')!;
  test('has the count by a person and by each source side by side, with their dates', async () => {
    open('/systems/desk');
    const tickets = await item('Tickets');
    const counts = within(tickets).getByRole('list', { name: 'Counts of Tickets' });
    expect(within(counts).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1,200counted by a person2 Jan 2026Counted by hand', '1,350from demo-pull3 Jan 2026']);
    expect(tickets.textContent, 'they differ').toContain('The counts differ.');
    expect([valueOf('What it holds', tickets), valueOf('Sensitivity', tickets)]).toEqual(['Requests from clients', 'Confidential']);
    const contacts = await item('Contacts');
    expect(valueOf('Count', contacts), 'no count is not zero').toBe('Not recorded');
  });
  test('shows only the newest count by a person, and says nothing of a difference when there is none', async () => {
    const map = changed((m) => {
      const tickets = m.dataItems.find((d) => d.id === 'desk-tickets')!;
      const [bySource, byHand] = tickets.counts;
      tickets.counts = [{ ...byHand!, id: 9, count: 1350, countedOn: '2026-01-04', source: 'Export' }, bySource!, byHand!];
    });
    open('/systems/desk', { '/api/map': () => json(map) });
    const tickets = await item('Tickets');
    expect(within(tickets).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1,350counted by a person4 Jan 2026Export', '1,350from demo-pull3 Jan 2026']);
    expect(tickets.textContent).not.toContain('The counts differ.');
  });
  const report = (field: string, reported: unknown, id = 20) => ({ ...observations[0]!, id, field, value: reported, source: 'demo-pull' });
  const REPORTS = [report('dataType', 'Requests', 20), report('contents', 'Requests and files', 21), report('sensitivity', 'restricted', 22), report('notes', 'Seen by the export', 23), report('systemId', 'docs', 24)];
  const tickets = () => mapAnswer().dataItems.find((d) => d.id === 'desk-tickets')!;
  test('shows what each source reports about every field, and can take it over', async () => {
    const page = open('/systems/desk', { '/api/record/data_item/desk-tickets': () => json({ record: tickets(), counts: [], observations: REPORTS }) });
    const card = await item('Tickets');
    for (const text of ['Requests', 'Requests and files', 'Restricted', 'Seen by the export', 'docs']) {
      await waitFor(() => expect(within(card).queryByText(`demo-pull reported: ${text}, on 3 Jan 2026`), text).toBeTruthy());
    }
    const [first] = within(card).getAllByRole('button', { name: 'Use this value' });
    await page.user.click(first!);
    await page.user.click(await within(card).findByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(sent(page)).toEqual([{ entity: 'data_item', id: 'desk-tickets', version: 1, patch: { dataType: 'Requests' }, reason: 'Used the value from demo-pull' }]));
  });
  test('says so where the reports of one kind of data did not load', async () => {
    const page = open('/systems/desk', { '/api/record/data_item/desk-tickets': broken });
    const card = await item('Tickets');
    expect(await within(card).findByText("What sources reported didn't load.", {}, { timeout: 3000 })).toBeTruthy();
    expect(within(await item('Contacts')).queryByText("What sources reported didn't load."), 'the other one').toBeNull();
    page.server.answers = { '/api/record/data_item/desk-tickets': () => json({ record: tickets(), counts: [], observations: REPORTS }) };
    await page.user.click(within(card).getByRole('button', { name: 'Try again' }));
    expect(await within(card).findByText('demo-pull reported: Requests, on 3 Jan 2026')).toBeTruthy();
  });
  test.each([['vendor', '/vendors/parentco', 'parentco', 'ParentCo'], ['system', '/systems/desk', 'desk', 'Desk']] as const)('shows what a source reports as the name of a %s', async (entity, path, id, name) => {
    const record = (entity === 'vendor' ? mapAnswer().vendors : mapAnswer().systems).find((r) => r.id === id)!;
    const page = open(path, { [`/api/record/${entity}/${id}`]: () => json({ record, observations: [report('name', `${name} Ltd`)] }) });
    expect(await screen.findByText(`demo-pull reported: ${name} Ltd, on 3 Jan 2026`)).toBeTruthy();
    expect(valueOf('Name')).toMatch(new RegExp(`^${name}demo-pull reported`));
    await page.user.click(screen.getByRole('button', { name: 'Use this value' }));
    await page.user.click(await screen.findByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(sent(page)).toEqual([{ entity, id, version: 1, patch: { name: `${name} Ltd` }, reason: 'Used the value from demo-pull' }]));
  });
  test('shows both problems of a count in one field', async () => {
    const page = await openCount();
    page.server.answers['/api/counts'] = () => json({ ok: false, error: 'invalid', errors: [{ field: 'source', message: 'First problem.' }, { field: 'source', message: 'Second problem.' }] }, 400);
    type(page.form, 'Count (required)', '5');
    type(page.form, 'How it was counted (required)', 'Export');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    for (const message of ['First problem.', 'Second problem.']) await waitFor(() => expect(described(page.form.getByLabelText('How it was counted (required)')), message).toContain(message));
  });
  const openCount = async () => {
    const page = open('/systems/desk');
    await item('Tickets');
    return { ...page, form: await start(page, 'Add a count of Tickets') };
  };
  test('adds a count, and never edits one', async () => {
    const page = await openCount();
    type(page.form, 'Count (required)', '1,234');
    type(page.form, 'Counted on (required)', '2026-01-05');
    type(page.form, 'How it was counted (required)', ' Export ');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    await closed();
    expect(sent(page, '/api/counts')).toEqual([{ dataItemId: 'desk-tickets', count: 1234, countedOn: '2026-01-05', source: 'Export' }]);
    expect(sent(page), 'no change to a record').toEqual([]);
  });
  test.each(['', '-1', '1.5', '1e3', 'many', '1,2'])('refuses "%s" as a count', async (count) => {
    const page = await openCount();
    type(page.form, 'Count (required)', count);
    type(page.form, 'How it was counted (required)', 'Export');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(described(page.form.getByLabelText('Count (required)'))).toContain('Enter a whole number from 0 up.'));
    expect(sent(page, '/api/counts')).toEqual([]);
  });
  test('takes zero', async () => {
    const page = await openCount();
    type(page.form, 'Count (required)', '0');
    type(page.form, 'How it was counted (required)', 'Export');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    await closed();
    expect(sent(page, '/api/counts')).toEqual([expect.objectContaining({ count: 0 })]);
  });
  test("refuses a date that is in the future where the person is, though it has begun elsewhere", async () => {
    // 22:00 on 5 January in New York is 6 January in UTC.
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-06T03:00:00Z'));
    const page = await openCount();
    expect(value('Counted on (required)'), 'today, here').toBe('2026-01-05');
    type(page.form, 'Count (required)', '5');
    type(page.form, 'How it was counted (required)', 'Export');
    type(page.form, 'Counted on (required)', '2026-01-06');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(described(page.form.getByLabelText('Counted on (required)'))).toContain('Enter a date that is not in the future.'));
    expect(sent(page, '/api/counts')).toEqual([]);
  });
  test('without an answer says that sending again is safe', async () => {
    const page = await openCount();
    page.server.answers['/api/counts'] = unreachable;
    type(page.form, 'Count (required)', '5');
    type(page.form, 'How it was counted (required)', 'Export');
    await page.user.click(page.form.getByRole('button', { name: 'Save' }));
    expect(await page.form.findByText('No answer came, so the count may have been saved. You can save again. It isn\'t added twice, unless someone added another count in between.')).toBeTruthy();
    expect(value('Count (required)')).toBe('5');
  });
});

describe('password manager details', () => {
  const PATH = '/connections/awkward-desk';
  const ITEM = sensitiveAnswer('connection', 'awkward-desk').credentials[0]!;
  const show = () => screen.findByRole('button', { name: 'Show password manager details' });
  const panel = () => screen.findByRole('region', { name: 'Password manager details' });
  const openPanel = async (path = PATH, answers: Page['server']['answers'] = {}) => {
    const page = open(path, answers);
    await page.user.click(await show());
    return { ...page, region: await panel() };
  };
  const gone = async () => {
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Password manager details' })).toBeNull());
    for (const text of ['LOCATION-MARKER', 'Desk key', 'NO-LINK-TITLE', ITEM.link!]) expect(document.documentElement.outerHTML, text).not.toContain(text);
  };
  const look = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };
  afterEach(() => { Reflect.deleteProperty(document, 'visibilityState'); Reflect.deleteProperty(navigator, 'clipboard'); });

  test('are requested only when someone selects the button, for that record only', async () => {
    const page = open(PATH);
    await show();
    await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
    expect(sent(page, '/api/sensitive'), 'before').toEqual([]);
    expect(screen.getByText('Viewing is recorded.')).toBeTruthy();
    await page.user.click(await show());
    expect((await panel()).textContent).toContain('LOCATION-MARKER');
    expect(sent(page, '/api/sensitive'), 'after').toEqual([{ entity: 'connection', id: 'awkward-desk' }]);
  });
  test('stay out of the query cache, the title and the address', async () => {
    const cached = vi.spyOn(Query.prototype, 'setData');
    const page = await openPanel();
    expect(cached, 'the spy works').toHaveBeenCalled();
    for (const [i, [data]] of cached.mock.calls.entries()) expect(JSON.stringify(data) ?? '', `answer ${i + 1}`).not.toMatch(/LOCATION-MARKER|Desk key|NO-LINK-TITLE/);
    expect([document.title, page.address()]).toEqual(['Connection · ReachMap', PATH]);
  });
  test('a private link opens in a new tab, and its text is the title', async () => {
    const { region } = await openPanel();
    const link = within(region).getByRole('link', { name: 'Desk key' });
    expect(link.getAttribute('href')).toBe(ITEM.link);
    expect([link.getAttribute('target'), link.getAttribute('rel'), link.getAttribute('referrerpolicy')]).toEqual(['_blank', 'noopener noreferrer', 'no-referrer']);
  });
  test('a link to another password manager opens, and says which site that is', async () => {
    const answer = sensitiveAnswer('connection', 'awkward-desk');
    answer.credentials = [{ ...ITEM, link: 'https://passwords.example.com:8443/#/item/1' }];
    const { region } = await openPanel(PATH, { '/api/sensitive': () => json(answer) });
    expect(within(region).getByRole('link').getAttribute('href')).toBe('https://passwords.example.com:8443/#/item/1');
    expect(within(region).getByText('Opens passwords.example.com:8443')).toBeTruthy();
  });
  test('a credential without a link says what to search for', async () => {
    const { region } = await openPanel();
    expect(within(region).getByText('Search your password manager for "NO-LINK-TITLE"')).toBeTruthy();
    expect(within(region).queryByRole('link', { name: /NO-LINK-TITLE/ })).toBeNull();
  });
  test.each(['javascript:alert(1)', 'https://share.1password.com/s#example', `${ITEM.link}&x=1`, 'https://start.1password.com.example.com/open/i?a=1'])('a stored link that the rules refuse is not a link: %s', async (link) => {
    const answer = sensitiveAnswer('connection', 'awkward-desk');
    answer.credentials = [{ ...ITEM, link }];
    const { region } = await openPanel(PATH, { '/api/sensitive': () => json(answer) });
    expect(within(region).queryAllByRole('link')).toEqual([]);
    expect(region.textContent).toContain('Search your password manager for "Desk key"');
    expect(region.textContent, 'the link itself').not.toContain(link);
  });
  test.each([[true, 'Copied.'], [false, "Couldn't copy. Select the reference and copy it."]])('the secret reference has a Copy button and is never a link (works: %s)', async (works, message) => {
    const { user, region } = await openPanel('/vendors/parentco');
    const writeText = vi.fn(async () => { if (!works) throw new Error('refused'); });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const reference = within(region).getByText('op://REF-MARKER/item/password');
    expect(reference.closest('a')).toBeNull();
    await user.click(within(region).getByRole('button', { name: 'Copy the secret reference' }));
    expect((await within(region).findByText(message)).getAttribute('role'), 'read aloud').toBe('status');
    expect(writeText).toHaveBeenCalledWith('op://REF-MARKER/item/password');
  });
  test('are gone when the panel closes, and opening it asks the server again', async () => {
    const page = await openPanel();
    await page.user.click(screen.getByRole('button', { name: 'Hide password manager details' }));
    await gone();
    page.server.answers['/api/sensitive'] = never;
    await page.user.click(await show());
    expect(sent(page, '/api/sensitive')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('LOCATION-MARKER');
  });
  test('are gone after five minutes by the clock, also when no timer ran', async () => {
    await openPanel();
    later(4 * 60_000);
    look('visible');
    expect(screen.queryByRole('region', { name: 'Password manager details' }), 'after four').toBeTruthy();
    later(61_000);
    look('visible');
    expect(screen.queryByRole('region', { name: 'Password manager details' }), 'at once').toBeNull();
    await gone();
    expect(screen.getByText('The details were hidden again. Show them again if you still need them.')).toBeTruthy();
  });
  test('are gone after five minutes on a page that is never left', async () => {
    await openPanel();
    later(5 * 60_000 + 1);
    await gone();
  });
  test('are gone after the page was hidden for a while, but not after a look at another app', async () => {
    await openPanel();
    look('hidden');
    later(20_000);
    look('visible');
    expect(screen.queryByRole('region', { name: 'Password manager details' }), 'after 20 seconds').toBeTruthy();
    look('hidden');
    later(61_000);
    look('visible');
    await gone();
  });
  test('are gone when the sign-in ends', async () => {
    const page = await openPanel();
    page.server.answers['*'] = redirected;
    await act(async () => returnToTab());
    await screen.findByRole('alert');
    await gone();
  });
  test('are gone on another page', async () => {
    const page = await openPanel();
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await heading('Systems');
    await gone();
  });
  test('that arrive after the panel was closed are discarded', async () => {
    let answer = (_: Response) => {};
    const page = open(PATH, { '/api/sensitive': () => new Promise((resolve) => { answer = resolve; }) });
    await page.user.click(await show());
    await page.user.click(await screen.findByRole('button', { name: 'Hide password manager details' }));
    await act(async () => { answer(json(sensitiveAnswer('connection', 'awkward-desk'))); });
    await gone();
  });
  test('that did not load say so without a detail', async () => {
    const page = open(PATH, { '/api/sensitive': broken });
    await page.user.click(await show());
    expect(await screen.findByText("The password manager details didn't load.")).toBeTruthy();
    page.server.answers = {};
    await page.user.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await panel()).textContent).toContain('LOCATION-MARKER');
  });
  test('editing a credential drops them, says what is stored, and sends only what was replaced', async () => {
    const page = await openPanel();
    await page.user.click(within(page.region).getByRole('button', { name: 'Edit Desk key' }));
    const form = within(await screen.findByRole('form', { name: 'Edit credential' }));
    await gone();
    expect(form.getByRole('group', { name: 'Link to the item' }).textContent).toContain("A value is stored. It isn't shown here.");
    expect(form.getByRole('group', { name: 'Secret reference' }).textContent, 'nothing to hide').not.toContain('is stored');
    expect(form.queryByRole('button', { name: 'Clear Title' }), 'a title cannot be cleared').toBeNull();
    await page.user.click(form.getByRole('button', { name: 'Replace Purpose' }));
    type(form, 'Purpose (required)', 'Admin sign-in');
    await save(page);
    await closed();
    expect(sent(page)).toEqual([{ entity: 'credential', id: ITEM.id, version: 1, patch: { purpose: 'Admin sign-in' }, reason: 'Yearly review' }]);
    expect(sent(page, '/api/sensitive'), 'not requested again').toHaveLength(1);
  });
  test('a reported link is not shown, only that there is one', async () => {
    const answer = sensitiveAnswer('connection', 'awkward-desk');
    const reported = `${ITEM.link}-reported`;
    answer.credentials[0]!.observations = [{ id: 9, field: 'link', value: reported, source: 'demo-pull', runId: 'run-1', observedAt: AT } as never];
    const { region } = await openPanel(PATH, { '/api/sensitive': () => json(answer) });
    expect(within(region).getByText('A source reported another link.')).toBeTruthy();
    expect(region.innerHTML).not.toContain(reported);
  });
  /** Opens the form to archive the first credential, and types a reason. */
  const archiveFirst = async (answers: Page['server']['answers'] = {}) => {
    const page = await openPanel(PATH, answers);
    await page.user.click(within(page.region).getByRole('button', { name: 'Archive Desk key' }));
    const form = within(await screen.findByRole('form', { name: 'Archive Desk key?' }));
    type(form, /^Reason/, 'Key was rotated');
    return { ...page, form };
  };
  const signOut = async (page: Page) => { page.server.answers['*'] = redirected; await act(async () => returnToTab()); };
  test.each<[string, (page: Page) => Promise<void>]>([
    ['they expire', async () => { later(300_001); look('visible'); }],
    ['someone hides them', async (page) => { await page.user.click(screen.getByRole('button', { name: 'Hide password manager details' })); }],
    ['the sign-in ends', signOut],
  ])('the form to archive a credential stays with its reason when %s, without the title', async (_, end) => {
    const page = await archiveFirst();
    await end(page);
    await gone();
    expect(screen.getByRole('form', { name: 'Archive credential?' })).toBeTruthy();
    expect(value(/^Reason/)).toBe('Key was rotated');
    page.server.answers = {};
    await page.user.click(page.form.getByRole('button', { name: 'Archive' }));
    await closed();
    expect(sent(page)).toEqual([{ entity: 'credential', id: ITEM.id, version: 1, patch: { archived: true }, reason: 'Key was rotated' }]);
  });
  test('the answer that archiving was refused stays when the details go', async () => {
    const page = await archiveFirst({ '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'archived', message: 'Not this one.' }] }, 400) });
    await page.user.click(page.form.getByRole('button', { name: 'Archive' }));
    expect(await page.form.findByText('Not this one.')).toBeTruthy();
    later(300_001);
    look('visible');
    await gone();
    expect(screen.getByText('Not this one.'), 'in the page').toBeTruthy();
  });
  test('the form to restore a credential stays too', async () => {
    const answer = sensitiveAnswer('connection', 'awkward-desk');
    answer.credentials[0]!.archived = 1;
    const page = await openPanel(PATH, { '/api/sensitive': () => json(answer) });
    await page.user.click(within(page.region).getByRole('button', { name: 'Restore Desk key' }));
    type(within(await screen.findByRole('form', { name: 'Restore Desk key?' })), /^Reason/, 'Used again');
    await page.user.click(screen.getByRole('button', { name: 'Hide password manager details' }));
    await gone();
    expect(screen.getByRole('form', { name: 'Restore credential?' })).toBeTruthy();
    expect(value(/^Reason/)).toBe('Used again');
  });
  test('are not shown as they were once a credential is archived', async () => {
    const page = await archiveFirst();
    await page.user.click(page.form.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Archived.')).toBeTruthy();
    await gone();
    expect(document.activeElement, 'focus').toBe(await show());
  });
  test('adding a credential needs no view of the others', async () => {
    const page = open(PATH);
    await show();
    const form = await start(page, 'Add a credential');
    type(form, 'Title (required)', 'New key');
    type(form, 'Purpose (required)', 'API key');
    type(form, 'Link to the item', 'https://share.1password.com/s#example');
    await save(page);
    await waitFor(() => expect(described(form.getByLabelText('Link to the item'))).toContain('Use Copy Private Link in 1Password. Share links are not allowed.'));
    type(form, 'Link to the item', '');
    await save(page, null);
    await closed();
    expect(sent(page)).toEqual([{ entity: 'credential', id: null, version: null, patch: { title: 'New key', purpose: 'API key', connectionId: 'awkward-desk' }, reason: 'Yearly review' }]);
    expect(sent(page, '/api/sensitive')).toEqual([]);
  });
});

describe('adding', () => {
  test('a connection from the page of a vendor starts with that vendor', async () => {
    const page = open('/vendors/parentco');
    await heading('ParentCo');
    const form = await start(page, 'Add a connection');
    type(form, 'Name (required)', 'ParentCo to Mail');
    await page.user.selectOptions(form.getByLabelText('To (required)'), 'Mail');
    await page.user.selectOptions(form.getByLabelText('Direction (required)'), 'Both ways');
    await page.user.selectOptions(form.getByLabelText('Access level (required)'), 'Can read data');
    await page.user.selectOptions(form.getByLabelText('Status (required)'), 'Enabled');
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'docs-reader', version: 1 });
    await save(page);
    expect(await heading('Docs to =1+1'), 'the page of the new record').toBeTruthy();
    expect((sent(page)[0] as ChangeRequest).patch).toEqual({
      orgId: 'example-org', vendorId: 'parentco', fromVendorId: 'parentco', toSystemId: 'mail', name: 'ParentCo to Mail', flow: 'both', accessLevel: 'read', status: 'enabled', dataTypes: [], priority: 0, accessBy: 'unknown',
    });
  });
  test('a contract belongs to the vendor of the page, for an organization that has none with it', async () => {
    const page = open('/vendors/parentco', { '/api/map': () => json(changed((map) => { map.vendorUses.push(use({ id: 'other-org:formula', orgId: 'other-org', vendorId: 'formula' })); })) });
    await heading('ParentCo');
    const form = await start(page, 'Add a contract');
    expect(form.getByText('For the organization other-org.')).toBeTruthy();
    type(form, 'Status (required)', 'trial');
    await save(page);
    await closed();
    expect(sent(page)[0]).toEqual({ entity: 'vendor_use', id: null, version: null, patch: { orgId: 'other-org', vendorId: 'parentco', status: 'trial', hasContract: 'unknown' }, reason: 'Yearly review' });
  });
  test('says beside each field what is missing', async () => {
    const page = open('/vendors/parentco');
    await heading('ParentCo');
    const form = await start(page, 'Add a connection');
    await save(page);
    for (const [label, message] of [['Name (required)', 'Enter text.'], ['Direction (required)', /^Choose one of: /], ['Access level (required)', /^Choose one of: /]] as const) {
      await waitFor(() => expect(described(form.getByLabelText(label)), label).toMatch(message));
    }
    expect(document.activeElement, 'focus on the first').toBe(form.getByLabelText('Name (required)'));
    expect(sent(page)).toEqual([]);
  });
  test('a kind of data belongs to the page it was added on', async () => {
    const page = open('/systems/desk');
    await heading('Desk');
    const form = await start(page, 'Add a kind of data');
    type(form, 'Kind of data (required)', 'Invoices');
    await page.user.selectOptions(form.getByLabelText('Sensitivity (required)'), 'Internal');
    await save(page);
    await closed();
    expect((sent(page)[0] as ChangeRequest).patch).toEqual({ orgId: 'example-org', systemId: 'desk', dataType: 'Invoices', sensitivity: 'internal', about: 'unknown' });
  });
  test('with several organizations, one must be chosen', async () => {
    const page = open('/systems/desk', { '/api/map': () => json(changed((map) => { map.vendorUses.push(use({ id: 'other-org:parentco', orgId: 'other-org' })); })) });
    await heading('Desk');
    const form = await start(page, 'Add a kind of data');
    type(form, 'Kind of data (required)', 'Invoices');
    await page.user.selectOptions(form.getByLabelText('Sensitivity (required)'), 'Internal');
    await save(page);
    await waitFor(() => expect(form.getByLabelText('Organization (required)').getAttribute('aria-invalid')).toBe('true'));
    await page.user.selectOptions(form.getByLabelText('Organization (required)'), 'other-org');
    await save(page, null);
    await closed();
    expect((sent(page)[0] as ChangeRequest).patch).toMatchObject({ orgId: 'other-org' });
  });
});

describe('the history', () => {
  test('of a connection is on its page, and a hidden value reads "(hidden)" and says that it changed', async () => {
    open('/connections/awkward-desk', { '/api/history/connection/awkward-desk': () => json({ changes: [entry(2, [['credentialLocation', '(hidden)', '(hidden)'], ['owner', null, 'Alex Example']])] }) });
    const [first] = await within(await screen.findByRole('region', { name: 'History' })).findAllByRole('listitem');
    expect(valueOf('Where the credential is kept', first!)).toBe('Before: (hidden)After: (hidden)The value changed. Hidden values are not shown in the history.');
    expect(valueOf('Owner', first!), 'an ordinary value').toBe('Before: Not recordedAfter: Alex Example');
  });
  test('of a credential is in the panel, with its hidden fields named', async () => {
    const page = open('/connections/awkward-desk');
    await page.user.click(await screen.findByRole('button', { name: 'Show password manager details' }));
    const id = sensitiveAnswer('connection', 'awkward-desk').credentials[0]!.id!;
    page.server.answers[`/api/history/credential/${encodeURIComponent(id)}`] = () => json({ changes: [entry(2, [['purpose', '(hidden)', '(hidden)']])] });
    await page.user.click(await screen.findByRole('button', { name: 'Show history of Desk key' }));
    expect(await screen.findByText(`Changed by ${OTHER}`)).toBeTruthy();
  });
});

describe('details in a sheet', () => {
  test('have no form of their own: Edit opens the page of the connection with its form', async () => {
    screenWidth.wide = false;
    const page = open('/vendors/parentco?connection=docs-reader');
    const sheet = within(await screen.findByRole('dialog', { name: 'Docs to =1+1' }));
    for (const name of [/^Archive/, /^Add/]) expect(sheet.queryByRole('button', { name }), String(name)).toBeNull();
    await page.user.click(sheet.getByRole('link', { name: 'Edit' }));
    expect(await screen.findByRole('form', { name: 'Edit Docs to =1+1' })).toBeTruthy();
    expect(page.address()).toBe('/connections/docs-reader');
    await page.user.click(screen.getByRole('button', { name: 'Cancel' }));
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await heading('Systems');
    act(() => page.history.back());
    await heading('Docs to =1+1');
    await act(async () => {});
    expect(screen.queryByRole('form'), 'not again for someone who comes back').toBeNull();
  });
  /** A form with text on a page, and the sheet over it. */
  const overForm = async () => {
    const page = await edit('/vendors/parentco', 'ParentCo');
    type(page.form, 'Category (required)', 'Support');
    await page.user.click(screen.getByRole('link', { name: 'Docs to =1+1' }));
    return { ...page, sheet: within(await screen.findByRole('dialog', { name: 'Docs to =1+1' })) };
  };
  test('Edit leaves the form under the sheet alone if the person stays, and opens the other one if they leave', async () => {
    const page = await overForm();
    await page.user.click(page.sheet.getByRole('link', { name: 'Edit' }));
    await page.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stay' }));
    await act(async () => {});
    expect(value('Category (required)'), 'after Stay').toBe('Support');
    await page.user.click(page.sheet.getByRole('link', { name: 'Edit' }));
    await page.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('form', { name: 'Edit Docs to =1+1' })).toBeTruthy();
  });
  test.each(['ctrlKey', 'metaKey'])('Edit in a new tab (%s) leaves the form under the sheet alone', async (key) => {
    const page = await overForm();
    // jsdom can't open a tab, and says so.
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(page.sheet.getByRole('link', { name: 'Edit' }), { [key]: true });
    await act(async () => {});
    expect(value('Category (required)')).toBe('Support');
    expect(page.address()).toMatch(/^\/vendors\/parentco/);
  });
  test('have no action for a credential, also after its details are shown', async () => {
    const page = open('/vendors/parentco?connection=awkward-desk');
    const sheet = within(await screen.findByRole('dialog'));
    await page.user.click(await sheet.findByRole('button', { name: 'Show password manager details' }));
    await sheet.findByRole('region', { name: 'Password manager details' });
    for (const name of [/^Edit/, /^Archive/, /^Restore/, /^Add/]) expect(sheet.queryByRole('button', { name }), String(name)).toBeNull();
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Edit ParentCo' }), 'the page under it still works').toBeTruthy();
  });
});

test('every sensitive field is named for the history and the forms', () => {
  for (const entity of ENTITIES) {
    for (const { fields: own, label } of controlsOf(entity, true)) expect(label, `${entity} ${own.join()}, ordinary: ${isOrdinary(entity, own[0]!)}`).toMatch(/^[A-Z1]/);
  }
});
