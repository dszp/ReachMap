import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type Outside, run as vmap } from '../cli/commands.ts';
import type { ChangeResult, HistoryAnswer, LookupAnswer, MapAnswer, RecordAnswer } from '../src/shared/api.ts';
import { type Backup, backupQueries, backupToSql, toBackup, toRows, toSql } from '../src/shared/inventory.ts';
import { isSafeLink, linkError, textWithLinksError } from '../src/shared/links.ts';
import { type Entity, HIDDEN, isOrdinary, parseNew, parsePatch } from '../src/shared/model.ts';
import { ADDRESS, BAD, CONTACT_BAD, CONTACT_GOOD, GOOD, ITEM, PASSWORD_IN_ADDRESS, PLAIN_HOST, POINTER, SECRET, SECRET_IN_ADDRESS, SHARE, SIGN_IN, SPACE, TAIL, TEXT_BAD, TEXT_GOOD, USER } from './addresses.ts';
import { type As, ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';
import { inventory, rows, run, seed } from './fixture.ts';

// Where to check on a vendor in an incident: its web pages and whom to call.

const NONE = { website: null, securityPage: null, statusPages: [], securityContact: null, supportContact: null };
const FULL = {
  website: 'https://parentco.example.com/',
  statusPages: ['https://status.example.com/', 'https://status.example.com/products/desk?region=eu#now', 'https://docs-status.example.com'],
  securityPage: 'https://parentco.example.com/trust/security/advisories/current/all-products/overview',
  securityContact: 'security@example.com, the security team',
  supportContact: '555-0100, day and night',
};
type Field = keyof typeof FULL;
const FIELDS = Object.keys(FULL) as Field[];
const LINKS = ['website', 'securityPage', 'statusPages'] as const;
const CONTACTS = ['securityContact', 'supportContact'] as const;

beforeEach(async () => {
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await seed(env.DB);
});

const sql = async (text: string, ...values: unknown[]) => (await env.DB.prepare(text).bind(...values).all<Record<string, unknown>>()).results;
const post = async <T>(path: string, body: unknown, as: As = 'main') =>
  (await call(path, as, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) })).json<T>();
const get = async <T>(path: string) => (await call(path, 'main')).json<T>();
const edit = (patch: object, version = 1, id = 'parentco') => post<ChangeResult>('/api/changes', { entity: 'vendor', id, version, patch });
const lookup = (q: string) => post<LookupAnswer>('/api/lookup', { q });
const readAll = async () => toBackup((await env.DB.batch<Record<string, unknown>>(backupQueries.map((q) => env.DB.prepare(q)))).map((r) => r.results));
const restore = async (backup: Backup) => {
  await resetDatabase();
  await env.DB.batch(backupToSql(backup).map((q) => env.DB.prepare(q)));
  return readAll();
};
const pick = (record: object) => Object.fromEntries(FIELDS.map((field) => [field, (record as Record<string, unknown>)[field]]));
const messages = (patch: object) => {
  const result = parsePatch('vendor', patch);
  return result.ok ? [] : result.errors.map(({ field, message }) => `${field}: ${message}`);
};
/** What one field is given, as one value or as the second entry of a list. */
const given = (field: Field, value: unknown) => ({ [field]: field === 'statusPages' ? ['https://status.example.com/', value] : value });
const refused = (field: Field, message: string) => [`${field}: ${field === 'statusPages' ? 'Entry 2: ' : ''}${message}`];

describe('the field rules', () => {
  test('all five can be left out, and all are ordinary', () => {
    expect(parseNew('vendor', { name: 'New', category: 'Backup' })).toEqual({ ok: true, value: { name: 'New', category: 'Backup' } });
    for (const field of FIELDS) expect(isOrdinary('vendor', field), field).toBe(true);
  });
  test('all five are taken as they are', () => expect(parsePatch('vendor', FULL)).toEqual({ ok: true, value: FULL }));
  test.each(LINKS)('%s takes only a full https address without sign-in details, secrets or 1Password links', (field) => {
    for (const [bad, message] of [
      ['http://status.example.com/', ADDRESS], ['status.example.com', ADDRESS], ['javascript:alert(1)', ADDRESS], ['https://alex@status.example.com/', USER], ['https://alex:pw@status.example.com/', USER],
      ['', ADDRESS], [' ', ADDRESS], [1, ADDRESS],
      ['https://share.1password.com/s#example', SHARE], [`https://status.example.com/?key=ghp_${'A1b2'.repeat(9)}`, SECRET_IN_ADDRESS],
      [ITEM, POINTER], ['https://example.1password.com/vaults/a/allitems/b', POINTER], [`https://status.example.com/?to=${encodeURIComponent(ITEM)}`, POINTER], ['https://status.example.com/?to=op://a/b/c', POINTER],
      [`https://1password.com/?to=${ITEM}`, POINTER], [`https://status.example.com/${'a/'.repeat(2000)}`, ADDRESS],
    ] as const) expect(messages(given(field, bad)), String(bad).slice(0, 80)).toEqual(refused(field, message));
  });
  test.each(LINKS)('%s loses the spaces around it, as other text does', (field) => {
    for (const around of [' https://status.example.com/now', 'https://status.example.com/now\n', '\t https://status.example.com/now ']) {
      expect(parsePatch('vendor', given(field, around)), JSON.stringify(around)).toEqual({ ok: true, value: given(field, 'https://status.example.com/now') });
    }
  });
  test.each(FIELDS)('%s takes the public pages of 1Password itself', (field) => {
    for (const fine of ['https://1password.com/', 'https://status.1password.com', 'https://support.1password.com/contact/']) expect(messages(given(field, fine)), fine).toEqual([]);
  });
  test.each(CONTACTS)('%s takes free text, but no sign-in details, secrets or 1Password links', (field) => {
    for (const fine of ['security@example.com', '555-0100', 'Sam Example, 555-0100\nor the form at https://example.com/report', FULL.securityPage]) expect(messages({ [field]: fine }), fine).toEqual([]);
    for (const [bad, message] of [
      ['https://alex:pw@example.com/form', SIGN_IN], ['The form: https://alex:pw@example.com/form', SIGN_IN], ['http://alex@example.com', SIGN_IN],
      [ITEM, POINTER], [`See ${ITEM}`, POINTER], ['op://a/b/c', POINTER], ['See https://share.1password.com/s#example', SHARE], ['https://share.1password.com/s#example', SHARE], [`ghp_${'A1b2'.repeat(9)}`, SECRET],
      ['a '.repeat(2001), 'Use at most 4,000 characters.'], [1, 'Enter text.'],
    ] as const) expect(messages({ [field]: bad }), String(bad).slice(0, 80)).toEqual([`${field}: ${message}`]);
    expect(parsePatch('vendor', { [field]: ' \n' }), 'blank').toEqual({ ok: true, value: { [field]: null } });
    expect(parsePatch('vendor', { [field]: ' 555-0100 ' }), 'trimmed').toEqual({ ok: true, value: { [field]: '555-0100' } });
  });
  test('a list of status pages says which entry is wrong, or which two are the same', () => {
    const [a, b] = ['https://a.example.com/', 'https://b.example.com/'];
    for (const [name, list, message] of [
      ['the third', [a, b, 'x'], `Entry 3: ${ADDRESS}`], ['two of them: the first is named', ['x', a, 'y'], `Entry 1: ${ADDRESS}`],
      ['a repeat', [a, b, a], 'Entry 3: This is the same as entry 1.'], ['a repeat that is written differently', [b, a, 'HTTPS://A.example.com'.replace('HTTPS', 'https')], 'Entry 3: This is the same as entry 2.'],
      ['not a list', a, 'Enter a list.'], ['null', null, 'Enter a list.'],
      ['51', Array.from({ length: 51 }, (_, i) => `https://s${i}.example.com/`), 'Use at most 50 entries.'],
      ['too long together', Array.from({ length: 9 }, (_, i) => `https://s${i}.example.com/${'a/'.repeat(950)}`), 'Use fewer or shorter entries. A list can hold 16,000 bytes in all.'],
    ] as const) expect(messages({ statusPages: list }), name).toEqual([`statusPages: ${message}`]);
    expect(messages({ statusPages: Array.from({ length: 50 }, (_, i) => `https://s${i}.example.com/`) }), '50').toEqual([]);
    expect(messages({ statusPages: ['https://a.example.com/x', 'https://a.example.com/X'] }), 'two pages of one site').toEqual([]);
  });
});

describe('every address', () => {
  const RULES: [string, Entity, (address: string) => unknown, string][] = [
    ['website', 'vendor', (a) => a, ''], ['securityPage', 'vendor', (a) => a, ''], ['statusPages', 'vendor', (a) => ['https://a.example.com/', a], 'Entry 2: '],
    ['contractLink', 'vendor_use', (a) => a, ''], ['diligenceLink', 'vendor_use', (a) => a, ''],
  ];
  test.each(RULES)('%s takes the good ones and says what to do about the bad ones', (field, entity, make, prefix) => {
    for (const [name, address] of GOOD) expect.soft(parsePatch(entity, { [field]: make(address) }), name).toEqual({ ok: true, value: { [field]: make(address) } });
    for (const [name, address, message] of BAD) {
      const result = parsePatch(entity, { [field]: make(address) });
      expect.soft(result.ok ? 'accepted' : result.errors.map((e) => [e.field, e.message]), name).toEqual([[field, prefix + message]]);
    }
  });
  test('reads two layers of codes, around the address or one in another', () => {
    const inside = (address: string) => [
      `https://a.example.com/x?next=${encodeURIComponent(encodeURIComponent(address))}`, `https://a.example.com/x?next=${encodeURIComponent(`https://b.example.com/y?next=${encodeURIComponent(address)}`)}`,
      `https://a.example.com/x/${encodeURIComponent(encodeURIComponent(address))}`,
    ];
    // Codes for a look-alike @ are not turned into one, not even in one layer.
    const signIns = BAD.filter(([name, , message]) => [USER, TAIL].includes(message) && !name.startsWith('a full-width @'));
    expect(signIns.length).toBeGreaterThan(50);
    for (const [name, address] of signIns) for (const link of inside(address)) {
      expect(linkError(link), `${name}: ${link}`).toBe(TAIL);
      expect(textWithLinksError(`Form: ${link}`), `${name}, in text: ${link}`).toBe(SIGN_IN);
    }
    // Any page of 1Password reads as an item link when it is inside another address.
    for (const [name, address] of GOOD.filter(([, page]) => !page.includes('1password'))) for (const link of inside(address).slice(0, 2)) {
      expect(linkError(link), `${name}: ${link}`).toBeUndefined();
      expect(textWithLinksError(`Form: ${link}`), `${name}, in text: ${link}`).toBeUndefined();
    }
  });
  test('takes little time for an address in an address, many times over', () => {
    let link = 'https://a.example.com/%25';
    for (let i = 0; link.length < 5_000; i++) link = `https://a.example.com/${i % 2 ? '' : '?next='}${encodeURIComponent(link)}`;
    const start = performance.now();
    linkError(link);
    textWithLinksError(`Form: ${link}`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  test('isSafeLink agrees with the field rules', () => {
    for (const [name, address] of GOOD) expect.soft(isSafeLink(address), name).toBe(true);
    for (const [name, address] of BAD) expect.soft(isSafeLink(address), name).toBe(false);
  });
  test('a source, an import, a restore and a restore of history take and refuse the same', async () => {
    const report = (value: string) => post('/api/observations', { source: 'demo-pull', observedAt: '2026-01-04T00:00:00Z', items: [{ entity: 'vendor', entityId: 'parentco', field: 'website', value }] }, 'agent');
    const backup = await readAll();
    const ways: [string, (address: string) => unknown][] = [
      ['import', (address) => toSql({ ...rows, vendor: rows.vendor.map((v) => ({ ...v, website: address })) }, run)],
      ['restore', (address) => backupToSql({ ...backup, rows: { ...backup.rows, vendor: backup.rows.vendor.map((v) => ({ ...v, website: address })) } })],
      ['restore of history', (address) => backupToSql({ ...backup, changes: [...backup.changes, { ...backup.changes[0]!, entity: 'vendor', entityId: 'parentco', version: 2, action: 'edit', fields: [{ field: 'website', old: null, new: address }] }] })],
    ];
    for (const [name, address] of GOOD) {
      expect.soft(await report(address), `a source, ${name}`).toEqual({ ok: true });
      for (const [way, store] of ways) expect.soft(() => store(address), `${way}, ${name}`).not.toThrow();
    }
    for (const [name, address, message] of BAD.filter(([, , text]) => text === TAIL)) {
      expect.soft(await report(address), `a source, ${name}`).toEqual({ ok: false, error: 'invalid', errors: [{ field: 'items', message: `Item 1: ${message}` }] });
      for (const [way, store] of ways) expect.soft(() => store(address), `${way}, ${name}`).toThrow(way === 'restore of history' ? /website|parentco/ : message);
    }
  });
  const TRICK = 'https://status.example.com\u2044path.evil.example/';
  test('a source, an import and a restore refuse one too', async () => {
    const report = (entity: Entity, entityId: string, field: string, value: unknown) => post('/api/observations', { source: 'demo-pull', observedAt: '2026-01-04T00:00:00Z', items: [{ entity, entityId, field, value }] }, 'agent');
    expect.soft(await report('vendor_use', 'example-org:parentco', 'contractLink', TRICK), 'a source, one address').toEqual({ ok: false, error: 'invalid', errors: [{ field: 'items', message: `Item 1: ${PLAIN_HOST}` }] });
    expect.soft(await report('vendor', 'parentco', 'statusPages', [TRICK]), 'a source, a list').toEqual({ ok: false, error: 'invalid', errors: [{ field: 'items', message: `Item 1: Entry 1: ${PLAIN_HOST}` }] });
    const copy = structuredClone(inventory);
    copy.vendors[0]!.contract.document_link = TRICK;
    expect.soft(() => toRows(copy), 'import').toThrow(`contract.document_link: ${PLAIN_HOST}`);
    const backup = await readAll();
    backup.rows.vendor[0]!.website = TRICK;
    expect.soft(() => backupToSql(backup), 'restore').toThrow(`website: ${PLAIN_HOST}`);
    // Both store the text as it was, and a page opens no address with a space.
    copy.vendors[0]!.contract.document_link = 'https://status.example.com/ ';
    expect.soft(() => toRows(copy), 'import, a space at the end').toThrow(`contract.document_link: ${SPACE}`);
    Object.assign(backup.rows.vendor[0]!, { website: null, statusPages: ['https://a.example.com/', ' https://status.example.com/'] });
    expect.soft(() => backupToSql(backup), 'restore, a space at the start').toThrow(`statusPages: Entry 2: ${SPACE}`);
    const old = await readAll();
    old.observations[0] = { ...old.observations[0]!, entity: 'vendor', entityId: 'parentco', field: 'statusPages', value: JSON.stringify([TRICK]) };
    expect.soft(() => backupToSql(old), 'restore of a report').toThrow('This is not a link or reference that the field accepts.');
  });
});

describe('a contact with an address in it', () => {
  const said = (text: string) => messages({ securityContact: text })[0]?.replace('securityContact: ', '') ?? 'accepted';
  test.each(CONTACT_GOOD)('is accepted: %s', (_, text) => expect(said(text)).toBe('accepted'));
  test.each(CONTACT_BAD)('is refused: %s', (_, text, message) => expect(said(text)).toBe(message));
  test('a source, an import and a restore take and refuse the same', async () => {
    const report = (value: string) => post('/api/observations', { source: 'demo-pull', observedAt: '2026-01-04T00:00:00Z', items: [{ entity: 'vendor', entityId: 'parentco', field: 'securityContact', value }] }, 'agent');
    const backup = await readAll();
    /** As the import and a restore store it. The inventory has no contacts, so they go into its rows. */
    const ways: [string, (text: string) => unknown][] = [
      ['import', (text) => toSql({ ...rows, vendor: rows.vendor.map((v) => ({ ...v, securityContact: text })) }, run)],
      ['restore', (text) => backupToSql({ ...backup, rows: { ...backup.rows, vendor: backup.rows.vendor.map((v) => ({ ...v, securityContact: text })) } })],
      ['restore of history', (text) => backupToSql({ ...backup, changes: [...backup.changes, { ...backup.changes[0]!, entity: 'vendor', entityId: 'parentco', version: 2, action: 'edit', fields: [{ field: 'securityContact', old: null, new: text }] }] })],
    ];
    for (const [name, text] of CONTACT_GOOD) {
      expect.soft(await report(text), `a source, ${name}`).toEqual({ ok: true });
      for (const [way, store] of ways) expect.soft(() => store(text), `${way}, ${name}`).not.toThrow();
    }
    for (const [name, text, message] of CONTACT_BAD) {
      expect.soft(await report(text), `a source, ${name}`).toEqual({ ok: false, error: 'invalid', errors: [{ field: 'items', message: `Item 1: ${message}` }] });
      for (const [way, store] of ways) expect.soft(() => store(text), `${way}, ${name}`).toThrow(message);
    }
  });
});

describe('any other text with an address in it', () => {
  const TEXT_FIELDS: [Entity, string][] = [['vendor', 'name'], ['vendor', 'category'], ['vendor_use', 'notes'], ['connection', 'turnOff'], ['connection', 'dataTypes'], ['connection', 'credentialLocation'], ['data_item', 'contents'], ['credential', 'purpose']];
  const given = (field: string, text: string) => ({ [field]: field === 'dataTypes' ? [text] : text });
  test.each(TEXT_FIELDS)('%s.%s takes the good ones, and says what to remove from the bad ones', (entity, field) => {
    for (const [name, text] of TEXT_GOOD) expect.soft(parsePatch(entity, given(field, text)).ok, name).toBe(true);
    for (const [name, text] of TEXT_BAD) {
      const result = parsePatch(entity, given(field, text));
      expect.soft(result.ok ? 'accepted' : result.errors.map((e) => e.message.replace('Entry 1: ', '')), name).toEqual([PASSWORD_IN_ADDRESS]);
    }
  });
  test('a reason, a source, an import and a restore take and refuse the same', async () => {
    const backup = await readAll();
    const edited = { ...backup.changes[0]!, entity: 'vendor_use' as const, entityId: 'example-org:parentco', version: 2, action: 'edit' as const, fields: [] };
    const report = (source: string, value: string) => post<{ ok: boolean }>('/api/observations', { source, observedAt: '2026-01-04T00:00:00Z', items: [{ entity: 'vendor_use', entityId: 'example-org:parentco', field: 'notes', value }] }, 'agent');
    const throws = (store: () => unknown) => { try { store(); return undefined; } catch (error) { return (error as Error).message; } };
    const inBackup = (changes: Partial<Backup>) => throws(() => backupToSql({ ...backup, ...changes }));
    const ways: [string, (text: string) => unknown][] = [
      ['a reason', async (text) => { const r = await post<{ ok: boolean }>('/api/changes', { entity: 'vendor', id: 'nobody', version: 1, patch: { name: 'x' }, reason: text }); return JSON.stringify(r).includes('not-found') ? undefined : JSON.stringify(r); }],
      ['the name of a source', async (text) => { const r = await report(text, 'x'); return r.ok ? undefined : JSON.stringify(r); }],
      ['what a source reports', async (text) => { const r = await report('demo-pull', text); return r.ok ? undefined : JSON.stringify(r); }],
      ['an import', (text) => throws(() => toRows({ ...inventory, vendors: inventory.vendors.map((v) => ({ ...v, notes: text })) }))],
      ['the notes of an import', (text) => throws(() => toSql(rows, { ...run, meta: { ...run.meta, scope: text } }))],
      ['a restore', (text) => inBackup({ rows: { ...backup.rows, vendor_use: backup.rows.vendor_use.map((use) => ({ ...use, notes: text })) } })],
      ['a restore of history', (text) => inBackup({ changes: [...backup.changes, { ...edited, fields: [{ field: 'notes', old: null, new: text }] }] })],
      ['a restore of a reason', (text) => inBackup({ changes: [...backup.changes, { ...edited, reason: text }] })],
      ['a restore of a report', (text) => inBackup({ observations: [{ ...backup.observations[0]!, entity: 'connection', field: 'turnOff', value: text }] })],
      ['a restore of a count', (text) => inBackup({ counts: [{ ...backup.counts[0]!, source: text }] })],
    ];
    for (const [way, problemOf] of ways) {
      for (const [name, text] of TEXT_GOOD) expect.soft(await problemOf(text), `${way}, ${name}`).toBeUndefined();
      for (const [name, text] of TEXT_BAD) {
        const problem = String(await problemOf(text));
        expect.soft(problem, `${way}, ${name}`).toContain(PASSWORD_IN_ADDRESS);
        expect.soft(problem, `${way}, ${name}: not repeated`).not.toMatch(/alex/i);
      }
    }
  });
});

describe('storing', () => {
  test('the import leaves all five empty', async () => {
    for (const vendor of toRows(inventory).vendor) expect(pick(vendor), vendor.id!).toEqual(NONE);
    const { vendors } = await get<MapAnswer>('/api/map');
    expect(vendors).toHaveLength(rows.vendor.length);
    for (const vendor of vendors) expect(pick(vendor), vendor.id!).toEqual(NONE);
  });
  test('an edit sets all five, history has each, and the map and the record return them', async () => {
    expect(await edit(FULL)).toEqual({ ok: true, id: 'parentco', version: 2 });
    const { changes } = await get<HistoryAnswer>('/api/history/vendor/parentco');
    expect(changes[0]!.fields.sort((a, b) => FIELDS.indexOf(a.field as Field) - FIELDS.indexOf(b.field as Field))).toEqual(FIELDS.map((field) => ({ field, old: NONE[field], new: FULL[field] })));
    expect(pick((await get<RecordAnswer<'vendor'>>('/api/record/vendor/parentco')).record), 'record').toEqual(FULL);
    expect(pick((await get<MapAnswer>('/api/map')).vendors.find((v) => v.id === 'parentco')!), 'map').toEqual(FULL);
  });
  test('an edit that leaves everything empty adds nothing to the history', async () => {
    expect(await edit({ ...NONE, securityContact: ' ' })).toEqual({ ok: true, id: 'parentco', version: 1 });
    expect((await get<HistoryAnswer>('/api/history/vendor/parentco')).changes).toHaveLength(1);
  });
  test('a new vendor without them has them empty, in the same form as an imported one', async () => {
    const result = await post<{ id: string }>('/api/changes', { entity: 'vendor', id: null, version: null, patch: { name: 'New', category: 'Backup' } });
    expect(pick((await get<RecordAnswer<'vendor'>>(`/api/record/vendor/${result.id}`)).record)).toEqual(NONE);
    expect(await sql('SELECT status_pages FROM vendor WHERE id = ?', result.id)).toEqual([{ status_pages: '[]' }]);
  });
  test('an older edit gives a conflict that names the list', async () => {
    await edit(FULL);
    expect(await edit({ statusPages: ['https://other.example.com/'] })).toEqual({ ok: false, error: 'conflict', version: 2, changed: [{ field: 'statusPages', theirs: FULL.statusPages }] });
  });
  test('a source can report each field without changing it', async () => {
    const send = (items: object[]) => post('/api/observations', { source: 'demo-pull', observedAt: '2026-01-04T00:00:00Z', items: items.map((item) => ({ entity: 'vendor', entityId: 'parentco', ...item })) }, 'agent');
    expect(await send(FIELDS.map((field) => ({ field, value: FULL[field] })))).toEqual({ ok: true });
    const { record, observations } = await get<RecordAnswer<'vendor'>>('/api/record/vendor/parentco');
    expect(pick(record), 'the record').toEqual(NONE);
    expect(record.version).toBe(1);
    expect(Object.fromEntries(observations.map((o) => [o.field, o.value])), 'the reports').toEqual(FULL);
    for (const field of LINKS) {
      expect(await send([{ field, value: given(field, 'https://alex:pw@example.com/')[field] }]), field)
        .toEqual({ ok: false, error: 'invalid', errors: [{ field: 'items', message: `Item 1: ${field === 'statusPages' ? 'Entry 2: ' : ''}${USER}` }] });
    }
  });
});

describe('a backup', () => {
  const observe = (field: string, value: string) => sql("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'parentco', ?, 'demo-pull', ?, '2026-01-04', 'agent', '2026-01-04')", field, value);
  test.each([true, false])('restores all five, with their history and what sources reported. With password manager details: %s', async (withCredentials) => {
    // Addresses at 1Password itself are kept too, because they are no pointers.
    const own = { ...FULL, website: 'https://1password.com/', statusPages: ['https://status.1password.com/', ...FULL.statusPages], securityContact: 'https://support.1password.com/contact/' };
    expect(await edit(own)).toMatchObject({ ok: true });
    for (const field of FIELDS) await observe(field, field === 'statusPages' ? JSON.stringify(own.statusPages) : String(own[field]));
    const stored = await readAll();
    const { incomplete: _, ...backup } = await post<Backup>('/api/backup', { withCredentials });
    expect(pick(backup.rows.vendor.find((v) => v.id === 'parentco')!), 'in the file').toEqual(own);
    const restored = await restore(backup);
    expect(restored.rows.vendor, 'records').toEqual(stored.rows.vendor);
    expect(restored.changes.filter((c) => c.entity === 'vendor'), 'history').toEqual(stored.changes.filter((c) => c.entity === 'vendor'));
    expect(restored.observations, 'reports').toEqual(stored.observations);
  });
  test('without password manager details, a pointer that something else wrote is left out, and the file restores', async () => {
    await sql('UPDATE vendor SET website = ?1, security_page = ?1, status_pages = ?2, security_contact = ?3 WHERE id = ?4', ITEM, JSON.stringify([ITEM, 'https://status.example.com/']), `See ${ITEM}`, 'parentco');
    await observe('statusPages', JSON.stringify([ITEM, 'https://status.example.com/']));
    const backup = await post<Backup>('/api/backup', { withCredentials: false });
    expect(pick(backup.rows.vendor.find((v) => v.id === 'parentco')!)).toEqual({ ...NONE, statusPages: ['https://status.example.com/'], securityContact: `See ${HIDDEN}` });
    expect(backup.observations.find((o) => o.field === 'statusPages')!.value).toBe(JSON.stringify([HIDDEN, 'https://status.example.com/']));
    expect(JSON.stringify(backup.rows.vendor) + JSON.stringify(backup.observations)).not.toContain('1password');
    const { incomplete: _, ...rest } = backup;
    expect(await restore(backup)).toEqual(rest);
  });
  test('a file with an address that is not allowed is refused, in a record and in history', async () => {
    await edit(FULL);
    const backup = await readAll();
    const change = backup.changes.findIndex((c) => c.entityId === 'parentco' && c.version === 2);
    for (const [name, spoil, message] of [
      ['a record', (b) => { b.rows.vendor[0].statusPages = ['https://a.example.com/', 'javascript:alert(1)']; }, `vendor parentco, statusPages: Entry 2: ${ADDRESS}`],
      ['no list', (b) => { b.rows.vendor[0].statusPages = null; }, 'vendor parentco, statusPages: Enter a list.'],
      ['an old list', (b) => { b.changes[change].fields = [{ field: 'statusPages', old: '["javascript:alert(1)"]', new: '[]' }]; }, 'vendor parentco version 2, old: This is not a link or reference that the field accepts.'],
      ['an old address', (b) => { b.changes[change].fields = [{ field: 'website', old: 'javascript:alert(1)', new: null }]; }, 'vendor parentco version 2, old: This is not a link or reference that the field accepts.'],
      ['an old contact', (b) => { b.changes[change].fields = [{ field: 'supportContact', old: 'https://alex:pw@example.com/', new: null }]; }, `vendor parentco version 2, old: ${SIGN_IN}`],
    ] as [string, (b: any) => void, string][]) {
      const copy = structuredClone(backup);
      spoil(copy);
      expect(() => backupToSql(copy), name).toThrow(message);
    }
  });
});

test('a default backup keeps a public 1Password address of a contract, with its history and reports', async () => {
  const address = 'https://support.1password.com/contract/';
  for (const field of ['contractLink', 'diligenceLink']) await sql("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor_use', 'example-org:parentco', ?, 'demo-pull', ?, '2026-01-04', 'agent', '2026-01-04')", field, address);
  expect(await post('/api/changes', { entity: 'vendor_use', id: 'example-org:parentco', version: 1, patch: { contractLink: address, diligenceLink: address } })).toMatchObject({ ok: true });
  const stored = await readAll();
  const backup = await post<Backup>('/api/backup', { withCredentials: false });
  expect.soft(backup.rows.vendor_use.find((use) => use.id === 'example-org:parentco')).toMatchObject({ contractLink: address, diligenceLink: address });
  expect.soft(backup.changes.find((c) => c.entity === 'vendor_use' && c.version === 2), 'history').toEqual(stored.changes.find((c) => c.entity === 'vendor_use' && c.version === 2));
  expect.soft(backup.observations.filter((o) => o.entity === 'vendor_use'), 'reports').toEqual(stored.observations.filter((o) => o.entity === 'vendor_use'));
});

describe('lookup', () => {
  beforeEach(async () => { expect(await edit(FULL)).toMatchObject({ ok: true }); });
  test('a vendor comes with its own record', async () => {
    const { hits } = await lookup('parentco');
    expect(hits.map((hit) => [hit.end.id, hit.vendor])).toEqual([['parentco', (await get<RecordAnswer<'vendor'>>('/api/record/vendor/parentco')).record]]);
    expect(pick(hits[0]!.vendor!)).toEqual(FULL);
  });
  test('a system comes with the vendor that provides it, or with none', async () => {
    const [desk] = (await lookup('desk')).hits;
    expect([desk!.end.entity, desk!.vendor!.id, pick(desk!.vendor!)]).toEqual(['system', 'parentco', FULL]);
    const mail = (await lookup('mail')).hits.find((hit) => hit.end.id === 'mail')!;
    expect(mail.vendor).toBeNull();
  });
  test('an archived match without current connections has them too', async () => {
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'parentco'");
    await sql("INSERT INTO system (id, name, vendor_id, archived) VALUES ('shelf', 'Shelf', 'parentco', 1), ('loose', 'Loose', NULL, 1)");
    expect((await lookup('shelf')).archived.map((match) => [match.end.id, pick(match.vendor!)]), 'a system').toEqual([['shelf', FULL]]);
    expect((await lookup('loose')).archived.map((match) => match.vendor), 'no vendor').toEqual([null]);
    expect((await lookup('shelf')).archived.map((match) => match.archivedConnections), 'none').toEqual([0]);
    await sql('UPDATE connection SET archived = 1');
    expect((await lookup('parentco')).archived.map((match) => match.archivedConnections), 'awkward-desk, old-desk and docs-reader').toEqual([3]);
    expect((await lookup('parentco')).archived.map((match) => [match.end.id, pick(match.vendor!)]), 'a vendor').toEqual([['parentco', FULL]]);
  });
  test('an archived vendor still has them, as a match and behind a system', async () => {
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'parentco'");
    for (const q of ['parentco', 'desk']) {
      const { vendor } = (await lookup(q)).hits[0]!;
      expect([vendor!.archived, pick(vendor!)], q).toEqual([1, FULL]);
    }
  });
});

describe('vmap', () => {
  const tool = async (args: string[]) => {
    let out = '';
    const outside = {
      request: async (method: string, path: string, body?: unknown) => {
        const response = await call(path, 'agent', { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
        return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() };
      },
      isRead: async () => true, out: (text: string) => { out += text; }, err: (text: string) => { out += text; },
    } as unknown as Outside;
    return { code: await vmap(args, outside), out };
  };
  const set = (...fields: string[]) => tool(['set', 'vendor', 'parentco', ...fields, '--reason', 'Checked']);
  test('set changes all five, with the list as JSON', async () => {
    const { code, out } = await set(...FIELDS.map((field) => `${field}=${field === 'statusPages' ? JSON.stringify(FULL.statusPages) : FULL[field]}`));
    expect(code, out).toBe(0);
    expect(out).toContain(`  statusPages: [] -> ${JSON.stringify(FULL.statusPages)}\n`);
    expect(pick((await get<RecordAnswer<'vendor'>>('/api/record/vendor/parentco')).record)).toEqual(FULL);
    expect((await set('statusPages=[]')).code, 'emptied').toBe(0);
    expect((await set('statusPages=[]')).out, 'again').toContain('Nothing to change.');
  });
  test('set says which entry is wrong, and doesn’t repeat it', async () => {
    const { code, out } = await set('statusPages=["https://a.example.com/","https://alex:pw@b.example.com/"]');
    expect([code, out]).toEqual([2, `statusPages: Entry 2: ${USER}\n`]);
    expect((await set('statusPages=https://a.example.com/')).out, 'plain text').toBe('statusPages: Enter a list.\n');
  });
  const NOT_KNOWN = '  relationship: Not known yet (internal: "unknown", soldToClients: "unknown", clientsUse: "unknown")\n';
  test('find prints them once under each match, with full addresses', async () => {
    await edit(FULL);
    const lines = FIELDS.map((field) => `  ${field}: ${JSON.stringify(FULL[field])}\n`).join('');
    const { out } = await tool(['find', 'parentco']);
    expect(out.split(lines), 'a vendor').toHaveLength(2);
    expect(out.indexOf(lines), 'after the connections').toBeGreaterThan(out.lastIndexOf('  connection '));
    const system = (await tool(['find', 'desk'])).out;
    expect(system.split(`  vendor parentco "ParentCo"\n${NOT_KNOWN}${lines}`), 'a system').toHaveLength(2);
    expect((await tool(['find', 'awkward'])).out, 'none').toContain('  website: (not recorded)\n  statusPages: []\n  securityPage: (not recorded)\n');
    expect(pick(JSON.parse((await tool(['find', 'desk', '--json'])).out).hits[0].vendor), 'JSON').toEqual(FULL);
  });
  test('find prints them for an archived vendor without connections', async () => {
    await edit(FULL);
    await sql('UPDATE connection SET archived = 1');
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'parentco'");
    expect((await tool(['find', 'parentco'])).out).toBe(`vendor parentco "ParentCo", archived, with no current connections\n  Archived connections that are not listed: 3\n${NOT_KNOWN}${FIELDS.map((field) => `  ${field}: ${JSON.stringify(FULL[field])}\n`).join('')}  ifDown: "unknown"\n`);
  });
  test('show does not call the same status pages in another order a difference', async () => {
    await edit(FULL);
    await sql("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'parentco', 'statusPages', 'demo-pull', ?, '2026-01-04', 'agent', '2026-01-04')", JSON.stringify([...FULL.statusPages].reverse().map((page) => page.replace(/com$/, 'com/'))));
    const { out } = await tool(['show', 'vendor', 'parentco']);
    expect(out).toContain('from "demo-pull"');
    expect(out).not.toContain('This differs from the record.');
  });
  test('set refuses an address that opens another site, and doesn’t repeat it', async () => {
    const { code, out } = await set('website=https://status.example.com\u2044path.evil.example/');
    expect([code, out]).toEqual([2, `website: ${PLAIN_HOST}\n`]);
  });
  test('help says how to clear a list', async () => {
    expect((await tool(['set', '--help'])).out.replace(/\s+/g, ' ')).toContain("Clear a list with [], as in statusPages='[]'.");
  });
  test('help lists the fields, and names the list among those that take JSON', async () => {
    const { out } = await tool(['set', '--help']);
    expect(out).toContain('vendor: name, category, website, statusPages, securityPage, securityContact, supportContact');
    expect(out).toMatch(/For dataTypes, flags, statusPages and priority, write JSON/);
  });
});
