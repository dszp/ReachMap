import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Outside, type Reply, run } from '../cli/commands.ts';
import type { HistoryAnswer } from '../src/shared/api.ts';
import { type Backup, FORMAT, backupToSql } from '../src/shared/inventory.ts';
import type { Entity } from '../src/shared/model.ts';
import { type As, ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';
import { rows, seed } from './fixture.ts';

// The tool's commands against the real Worker, in one process. What needs a real process, a file
// or a network connection is in tools/vmap.test.ts.

beforeEach(async () => {
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await seed(env.DB);
});
afterEach(() => void vi.restoreAllMocks());

type Sent = { method: string; path: string; body: any };
type Options = {
  /** Files that the command can read. '-' is standard input. */
  files?: Record<string, string>;
  /** Runs before each request. What it returns, if anything, is the answer. */
  before?: (sent: Sent, number: number) => Promise<Reply | void> | Reply | void;
  /** Whether anything still reads the output, asked each time with what has been printed. */
  isRead?: (out: string) => boolean;
};
const json = { 'content-type': 'application/json' };
async function vmap(args: string[], { files = {}, before, isRead = () => true }: Options = {}) {
  const sent: Sent[] = [];
  const read: string[] = [];
  const made: Record<string, string | null> = {};
  const sealed: { text: string; isPrivate: boolean }[] = [];
  /** Requests and printed text, in the order they happened. */
  const order: string[] = [];
  let out = '';
  let err = '';
  const outside: Outside = {
    async request(method, path, body) {
      const request = { method, path, body: structuredClone(body) };
      sent.push(request);
      order.push(path);
      const answer = await before?.(request, sent.length);
      if (answer) return answer;
      const response = await call(path, 'agent', { method, ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });
      return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() };
    },
    async read(name) {
      read.push(name);
      if (files[name] === undefined) throw new Error('No such file');
      return files[name];
    },
    create(name) {
      made[name] = '';
      return { write: (text) => void (made[name] = text), remove: () => void (made[name] = null) };
    },
    // The real one is tested in tools/seal.test.ts.
    async seal(text, isPrivate) {
      sealed.push({ text, isPrivate });
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
      return Array.from(hash.slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
    },
    isRead: async () => isRead(out),
    out: (text) => { order.push(text); out += text; },
    err: (text) => { order.push(text); err += text; },
  };
  const code = await run(args, outside);
  return { code, out, err, all: out + err, sent, read, made, sealed, order, writes: sent.filter((s) => s.path !== '/api/lookup' && s.method !== 'GET') };
}
const ok = async (args: string[], options?: Options) => {
  const result = await vmap(args, options);
  expect(result.code, `exit code of ${args[0]}: ${result.err}`).toBe(0);
  return result;
};
const sql = async (text: string, ...values: unknown[]) => (await env.DB.prepare(text).bind(...values).all<Record<string, any>>()).results;
const stored = async (entity: Entity, id: string) => (await sql(`SELECT * FROM ${entity} WHERE id = ?`, id))[0]!;
const total = async (table: string) => (await sql(`SELECT count(*) AS n FROM ${table}`))[0]!.n as number;
const events = async () => (await sql('SELECT action, actor, entity, entity_id FROM access_event ORDER BY id'));
const latest = async (entity: Entity, id: string) =>
  (await (await call(`/api/history/${entity}/${id}`, 'main')).json<HistoryAnswer>()).changes[0]!;
/** Another person changes a record. */
const other = async (entity: Entity, id: string, version: number, patch: object, as: As = 'main') =>
  expect((await call('/api/changes', as, { method: 'POST', headers: { ...json, origin: ORIGIN }, body: JSON.stringify({ entity, id, version, patch }) })).status).toBe(200);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WHY = ['--reason', 'Asked the owner'];
const LINK = `https://start.1password.com/open/i?a=${'a'.repeat(26)}&v=${'a'.repeat(26)}&i=${'d'.repeat(26)}&h=example.1password.com`;
const MARKERS = ['LOCATION-MARKER', 'TITLE-MARKER', 'NO-LINK-TITLE', 'REF-MARKER', '1password.com', 'op://'];

describe('find', () => {
  test('lists matches with IDs, and what the other commands need IDs for', async () => {
    const { out } = await ok(['find', 'parentco']);
    for (const text of ['vendor parentco "ParentCo"', 'vendor_use example-org:parentco', 'connection awkward-desk', 'connection old-desk']) expect(out, text).toContain(text);
    expect((await ok(['find', 'Mail'])).out).toContain('system mail "Mail"');
    expect((await ok(['find', 'parentco'])).out, 'a data item of a system that the vendor owns').toContain('data_item desk-tickets "Tickets"');
  });
  test('the search text is not in an address', async () => {
    const { sent } = await ok(['find', 'parentco']);
    for (const { path } of sent) expect(path).not.toContain('parentco');
  });
  test('evidence with a line break cannot look like another line', async () => {
    await sql("UPDATE vendor SET no_security_contact = 'Asked' || char(10) || '  website: https://evil.example.com', security_contact = NULL WHERE id = 'parentco'");
    const { out } = await ok(['find', 'parentco']);
    expect(out).toContain(String.raw`securityContact: "None. Evidence: Asked\n  website: https://evil.example.com"`);
    expect(out).not.toMatch(/^ *website: https:/m);
  });
  test('no match is not an error', async () => expect((await ok(['find', 'zzz'])).out).toBe('No vendor or system matches.\n'));
  test('a match that is archived and has no connections is named, not hidden', async () => {
    await sql("UPDATE connection SET archived = 1 WHERE id = 'mail-read'");
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    expect((await ok(['find', 'level read'])).out).toBe('vendor level-read "Level read", archived, with no current connections\n  Archived connections that are not listed: 1\n  relationship: Not known yet (internal: "unknown", soldToClients: "unknown", clientsUse: "unknown")\n  website: (not recorded)\n  statusPages: []\n  securityPage: (not recorded)\n  securityContact: (not recorded)\n  supportContact: (not recorded)\n  ifDown: "unknown"\n');
    expect(JSON.parse((await ok(['find', 'level read', '--json'])).out)).toMatchObject({ hits: [], archived: [{ vendor: { id: 'level-read' }, title: 'Level read', end: { entity: 'vendor', id: 'level-read', archived: 1 } }] });
  });
  test('a matching system of a matching vendor is listed, an archived one too', async () => {
    await sql("UPDATE system SET name = 'ParentCo Docs', archived = 1 WHERE id = 'docs'");
    const { out } = await ok(['find', 'parentco']);
    expect(out, 'archived').toContain('\n  system docs "ParentCo Docs", archived\n');
    expect(out.match(/^  system /gm), 'each once').toHaveLength(2);
    expect(out, 'current').toContain('\n  system desk "Desk"\n');
    const [hit] = JSON.parse((await ok(['find', 'parentco', '--json'])).out).hits;
    expect(hit.matchingSystems).toEqual([{ id: 'docs', name: 'ParentCo Docs', archived: 1 }]);
    expect(hit.systems.map((s: any) => [s.id, s.archived]), 'systems').toEqual([['desk', 0], ['docs', 1]]);
  });
  test('a system is found by its ID', async () => {
    await sql("INSERT INTO system (id, name) VALUES ('sys-77', 'Phones')");
    expect((await ok(['find', 'sys-77'])).out).toBe('system sys-77 "Phones"\n');
  });
  test('what a source says that differs is under what it is about, in text and in JSON', async () => {
    const observe = (entity: string, id: string, field: string, value: string) => sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
      VALUES (?, ?, ?, 'demo-pull', ?, '2026-01-04T00:00:00.000Z', 'demo-pull', '2026-01-04T00:00:01.000Z')`, entity, id, field, value);
    await observe('connection', 'docs-reader', 'turnOff', 'Delete the app.');
    await observe('connection', 'docs-reader', 'status', 'enabled');
    await observe('vendor', 'parentco', 'supportContact', '555-0199');
    await observe('vendor_use', 'example-org:parentco', 'status', 'canceled');
    const { out } = await ok(['find', 'parentco']);
    const SAYS = ', from "demo-pull" at 2026-01-04T00:00:00.000Z. This differs from the record.\n';
    expect(out).toContain(`access read, enabled\n    accessLevel: "write", from "demo-pull" at 2026-01-03T06:00:00.000Z. This differs from the record.\n    turnOff: "Delete the app."${SAYS}`);
    expect(out, 'contact').toContain(`  supportContact: (not recorded)\n    supportContact: "555-0199"${SAYS}`);
    expect(out, 'contract').toContain(`  vendor_use example-org:parentco, status "paid"\n    status: "canceled"${SAYS}`);
    expect(out, 'one that agrees').not.toContain('status: "enabled"');
    const { reports } = JSON.parse((await ok(['find', 'parentco', '--json'])).out);
    expect(reports.map((r: any) => [r.entity, r.entityId, r.field, r.value])).toEqual([
      ['connection', 'docs-reader', 'accessLevel', 'write'], ['connection', 'docs-reader', 'turnOff', 'Delete the app.'], ['vendor', 'parentco', 'supportContact', '555-0199'], ['vendor_use', 'example-org:parentco', 'status', 'canceled'],
    ]);
  });
  test('--json gives exact values', async () => {
    const { hits } = JSON.parse((await ok(['find', 'awkward', '--json'])).out);
    expect(hits[0].title).toBe(`O'Brien "A" <b>|x]`);
    expect(hits[0].connections.map((c: any) => c.id)).toEqual(['awkward-desk']);
    expect(hits[0].vendorUses.map((u: any) => u.id)).toEqual(['example-org:awkward']);
    expect(hits[0].dataItems).toEqual([]);
  });
});

describe('show', () => {
  test('prints the fields, what sources say and how many credentials there are', async () => {
    const { out } = await ok(['show', 'connection', 'docs-reader']);
    for (const text of ['connection docs-reader, version 1\n', '  accessLevel: "read"\n', '  dataTypes: ["documents"]\n', '  owner: (not recorded)\n', '  finding: ""\n', '  accessLevel: "write", from "demo-pull" at 2026-01-03T06:00:00.000Z. This differs from the record.\n', '0 credentials']) expect(out, text).toContain(text);
  });
  test('prints counts', async () => {
    const { out } = await ok(['show', 'data_item', 'desk-tickets']);
    for (const text of ['  1350 on 2026-01-03, from "demo-pull" (source)\n', '  1200 on 2026-01-02, from "Counted by hand" (person)\n']) expect(out, text).toContain(text);
  });
  test.each<[string, string]>([['connection', 'awkward-desk'], ['vendor_use', 'example-org:parentco']])('%s: no sensitive value without --sensitive, and nothing is recorded', async (entity, id) => {
    for (const extra of [[], ['--json']]) {
      const { all } = await ok(['show', entity, id, ...extra]);
      for (const marker of MARKERS) expect(all, marker).not.toContain(marker);
      expect(await events()).toEqual([]);
    }
  });
  test('--sensitive says that it is recorded before it asks, then prints', async () => {
    const NOTE = 'This request for sensitive details is recorded.\n';
    const result = await ok(['show', 'connection', 'awkward-desk', '--sensitive']);
    expect(result.err).toBe(NOTE);
    expect(result.order.slice(0, 3)).toEqual(['/api/record/connection/awkward-desk', NOTE, '/api/sensitive']);
    for (const text of ['LOCATION-MARKER', 'NO-LINK-TITLE', 'credential awkward-desk:1, version 1', rows.credential[1]!.link!]) expect(result.out, text).toContain(text);
    expect(await events()).toEqual([{ action: 'sensitive', actor: 'agent', entity: 'connection', entity_id: 'awkward-desk' }]);
  });
  test('--sensitive --json', async () => {
    const answer = JSON.parse((await ok(['show', 'vendor_use', 'example-org:parentco', '--sensitive', '--json'])).out);
    expect(answer.record.id).toBe('example-org:parentco');
    expect(answer.sensitive.credentials[0].secretRef).toBe('op://REF-MARKER/item/password');
  });
  test('an unknown record: 4, and no sensitive request', async () => {
    const { code, err, sent } = await vmap(['show', 'connection', 'nope', '--sensitive']);
    expect(code).toBe(4);
    expect(err).toBe('There is no such record.\n');
    expect(sent.map((s) => s.path)).toEqual(['/api/record/connection/nope']);
  });
  test.each([
    ['a credential', ['show', 'credential', 'awkward-desk:1'], /connection or the vendor_use/], ['--sensitive for a vendor', ['show', 'vendor', 'parentco', '--sensitive'], /connection or a vendor_use/],
    ['a wrong entity', ['show', 'zzz', 'parentco'], /Choose one of: vendor, vendor_use/], ['a bad ID', ['show', 'vendor', 'zzz/../me'], /Use only letters/],
  ])('%s: 2, and nothing is sent', async (_, args, message) => {
    const { code, err, sent } = await vmap(args);
    expect(code).toBe(2);
    expect(err).toMatch(message);
    expect(err).not.toContain('zzz');
    expect(sent).toEqual([]);
  });
});

describe('history', () => {
  test('prints who, when, why and both values, newest first', async () => {
    await other('connection', 'awkward-desk', 1, { owner: 'Blair Example', credentialLocation: 'NEW-LOCATION' });
    const { out } = await ok(['history', 'connection', 'awkward-desk']);
    expect(out).toMatch(/^version 2, edit, \S+Z, "a@example\.com" \(person\)\n/);
    expect(out).toContain('  owner: (not recorded) -> "Blair Example"\n');
    expect(out).toContain('  credentialLocation: (hidden) -> (hidden)\n');
    expect(out).not.toContain('LOCATION-MARKER');
    expect(out.indexOf('version 1, create')).toBeGreaterThan(0);
  });
  test('--json', async () => expect(JSON.parse((await ok(['history', 'credential', 'awkward-desk:1', '--json'])).out).changes[0]).toMatchObject({ version: 1, kind: 'import' }));
  test('an unknown record: 4', async () => expect((await vmap(['history', 'vendor', 'nope'])).code).toBe(4));
});

describe('set', () => {
  test('shows old and new, sends only what differs, and is recorded as the agent', async () => {
    const { out, writes } = await ok(['set', 'connection', 'awkward-desk', 'owner=Blair Example', 'accessLevel=admin', 'priority=3', 'dataTypes=["tickets"]', ...WHY]);
    expect(out).toContain('connection awkward-desk, version 1\n');
    expect(out).toContain('  owner: (not recorded) -> "Blair Example"\n');
    expect(out).toContain('  priority: 1 -> 3\n');
    expect(out).toContain(`  dataTypes: ${JSON.stringify(rows.connection[0]!.dataTypes)} -> ["tickets"]\n`);
    expect(out).toContain('Saved. This is now version 2.\n');
    expect(out).not.toContain('accessLevel');
    expect(writes.map((w) => w.body)).toEqual([{ entity: 'connection', id: 'awkward-desk', version: 1, patch: { owner: 'Blair Example', priority: 3, dataTypes: ['tickets'] }, reason: 'Asked the owner', requestId: expect.stringMatching(UUID) }]);
    expect(await latest('connection', 'awkward-desk')).toMatchObject({ version: 2, actor: 'agent', kind: 'agent', reason: 'Asked the owner' });
  });
  test('the change is shown before it is sent', async () => {
    const { order } = await ok(['set', 'vendor', 'parentco', 'category=New', ...WHY]);
    const shown = order.findIndex((entry) => entry.includes('category: "Helpdesk" -> "New"'));
    expect(shown).toBeGreaterThan(-1);
    expect(shown).toBeLessThan(order.indexOf('/api/changes'));
  });
  test('when nothing differs, nothing is sent', async () => {
    const { out, writes } = await ok(['set', 'vendor', 'parentco', 'category=Helpdesk', ...WHY]);
    expect(out).toContain('Nothing to change.\n');
    expect(writes).toEqual([]);
  });

  test.each([
    ['none', []], ['blank', ['--reason', ' ']], ['a secret', ['--reason', `ghp_${'A1b2'.repeat(9)}`]], ['too long', ['--reason', 'zz'.repeat(501)]],
  ])('a reason that is missing or bad (%s): 2, and nothing is sent', async (_, reason) => {
    for (const args of [['set', 'vendor', 'parentco', 'category=New'], ['add', 'vendor', 'name=New', 'category=New'], ['archive', 'vendor', 'parentco'], ['restore', 'vendor', 'parentco']]) {
      const { code, err, sent } = await vmap([...args, ...reason]);
      expect(code, args[0]).toBe(2);
      expect(err, args[0]).toMatch(/reason/);
      expect(err, args[0]).not.toMatch(/ghp_|zz/);
      expect(sent, args[0]).toEqual([]);
    }
  });

  test('a conflict: 3, with the newer values, and nothing is overwritten', async () => {
    const { code, err } = await vmap(['set', 'connection', 'docs-reader', 'owner=Blair Example', 'status=disabled', ...WHY], {
      before: async ({ path }) => { if (path === '/api/changes') await other('connection', 'docs-reader', 1, { owner: 'Casey Example' }); },
    });
    expect(code).toBe(3);
    expect(err).toContain('version 2');
    expect(err).toContain('  owner: "Casey Example"\n');
    expect(err).toContain('  status: "enabled"\n');
    expect((await stored('connection', 'docs-reader')).owner).toBe('Casey Example');
  });
  test('an unknown record: 4', async () => expect(await vmap(['set', 'vendor', 'nope', 'category=x', ...WHY])).toMatchObject({ code: 4, err: 'There is no such record.\n', writes: [] }));
  test('a rule that only the server can check: 2, with its message', async () => {
    const { code, err } = await vmap(['set', 'connection', 'docs-reader', 'vendorId=nope', ...WHY]);
    expect(code).toBe(2);
    expect(err).toContain('vendorId: Choose a vendor that exists and is not archived.\n');
  });

  describe('sensitive fields', () => {
    test.each([
      ['connection', 'awkward-desk', 'credentialLocation'], ['credential', 'awkward-desk:1', 'title'], ['credential', 'awkward-desk:1', 'link'],
      ['credential', 'awkward-desk:1', 'secretRef'], ['credential', 'awkward-desk:1', 'purpose'],
    ])('%s %s %s as an argument: 2, not repeated, nothing sent', async (entity, id, field) => {
      for (const text of [`${field}=ZZZ`, `${field}:="ZZZ"`]) {
        const { code, all, sent } = await vmap(['set', entity, id, text, ...WHY]);
        expect(code, text).toBe(2);
        expect(all, text).toContain(`${field}: Keep this value out of the command. Use ${field}=@FILE or ${field}=-.`);
        expect(all, text).not.toContain('ZZZ');
        expect(sent, text).toEqual([]);
      }
    });
    test('from a file and from standard input, shown as (hidden), always sent', async () => {
      const { out, writes, all } = await ok(['set', 'credential', 'awkward-desk:1', 'link=@link.txt', 'title=-', ...WHY], { files: { 'link.txt': `${LINK}\n`, '-': 'NEW-TITLE\r\n' } });
      expect(out).toContain('  link: (hidden) -> (hidden)\n  title: (hidden) -> (hidden)\n');
      expect(all).not.toMatch(/NEW-TITLE|1password/);
      expect(writes[0]!.body.patch).toEqual({ link: LINK, title: 'NEW-TITLE' });
      expect(writes[0]!.body.version).toBe(1);
      expect(await stored('credential', 'awkward-desk:1')).toMatchObject({ link: LINK, title: 'NEW-TITLE', version: 2 });
      expect(await events(), 'the stored value was not read').toEqual([]);
    });
    test('an equal value is sent too, because the tool cannot know that it is equal', async () => {
      const { writes, out } = await ok(['set', 'connection', 'awkward-desk', 'credentialLocation=-', ...WHY], { files: { '-': 'LOCATION-MARKER' } });
      expect(writes).toHaveLength(1);
      expect(out).toContain('Nothing changed. The record already has these values.\n');
      expect(await events()).toHaveLength(1);
    });
    test('null clears one', async () => {
      await ok(['set', 'credential', 'awkward-desk:1', 'link:=null', ...WHY]);
      expect((await stored('credential', 'awkward-desk:1')).link).toBeNull();
    });
    test('a conflict does not say whether the value was right', async () => {
      const { err, code } = await vmap(['set', 'connection', 'awkward-desk', 'credentialLocation=-', ...WHY], {
        files: { '-': 'LOCATION-MARKER' }, before: async ({ path }) => { if (path === '/api/changes') await other('connection', 'awkward-desk', 1, { owner: 'x' }); },
      });
      expect(code).toBe(3);
      expect(err).toContain('  credentialLocation: (hidden)\n');
    });
    test('only one field can use standard input', async () => {
      const { code, err, sent, read } = await vmap(['set', 'credential', 'awkward-desk:1', 'link=-', 'title=-', ...WHY], { files: { '-': 'x' } });
      expect(code).toBe(2);
      expect(err).toBe('Only one field can use standard input.\n');
      expect(sent).toEqual([]);
      expect(read).toEqual([]);
    });
    test('a bad value is refused without being repeated', async () => {
      const { code, err, sent } = await vmap(['set', 'credential', 'awkward-desk:1', 'link=-', ...WHY], { files: { '-': 'http://zzz.example.com' } });
      expect(code).toBe(2);
      expect(err).toBe('link: Enter a full address that starts with https://.\n');
      expect(sent).toEqual([]);
    });
  });

  describe('how values are written', () => {
    test.each<[string, string, unknown, Record<string, string>?]>([
      ['text is taken as it is', 'notes=a=b "c" null', 'a=b "c" null'], ['the word null is text', 'notes=null', 'null'], ['a number is text in a text field', 'notes=12', '12'],
      ['a value that starts with @', 'notes:="@home"', '@home'], ['a single hyphen', 'notes:="-"', '-'],
      ['from a file, without its last line break', 'notes=@n.txt', '@one\ntwo', { 'n.txt': '@one\ntwo\n' }],
    ])('%s', async (_, text, expected, files) => {
      await ok(['set', 'vendor_use', 'example-org:awkward', text, ...WHY], { files });
      expect((await stored('vendor_use', 'example-org:awkward')).notes).toBe(expected);
    });
    test.each(['notes:=null', 'notes='])('%s clears a text field', async (text) => {
      await ok(['set', 'vendor_use', 'example-org:parentco', text, ...WHY]);
      expect((await stored('vendor_use', 'example-org:parentco')).notes).toBeNull();
    });
    test('an empty value that was imported counts as different from null, as on the server', async () => {
      expect((await stored('vendor_use', 'example-org:awkward')).owner).toBe('');
      expect((await ok(['set', 'vendor_use', 'example-org:awkward', 'owner=', ...WHY])).out, 'sent back as it was read').toContain('Nothing to change.');
      expect((await ok(['set', 'vendor_use', 'example-org:awkward', 'owner:=null', ...WHY])).out).toContain('  owner: "" -> (not recorded)\n');
    });
    test('null clears a date, which cannot be empty text', async () => {
      expect((await vmap(['set', 'vendor_use', 'example-org:parentco', 'renewalDate=', ...WHY]))).toMatchObject({ code: 2, err: 'renewalDate: Enter a date as YYYY-MM-DD.\n', sent: [] });
      await ok(['set', 'vendor_use', 'example-org:parentco', 'renewalDate:=null', ...WHY]);
      expect((await stored('vendor_use', 'example-org:parentco')).renewal_date).toBeNull();
    });
    test('a list and a whole number, both ways', async () => {
      await ok(['set', 'connection', 'docs-reader', 'flags=["a, b"]', 'priority:=2', 'dataTypes:=[]', ...WHY]);
      expect(await stored('connection', 'docs-reader')).toMatchObject({ flags: '["a, b"]', priority: 2, data_types: '[]' });
    });
    test.each([
      ['dataTypes=tickets', 'dataTypes: Enter a list.'], ['priority=high', 'priority: Enter a whole number from 0 to 3.'], ['priority=9', 'priority: Enter a whole number from 0 to 3.'],
      ['priority:=null', 'priority: Enter a whole number from 0 to 3.'], ['accessLevel=ZZZ', 'accessLevel: Choose one of: admin, write, unknown, user-write, read, user-read, sign-in.'],
      ['ZZZ=1', 'unknown field: This field cannot be set here.'], ['__proto__=1', 'unknown field: This field cannot be set here.'], ['version=4', 'version: This field cannot be set here.'],
      ['archived=1', 'archived: This field cannot be set here.'], ['notes:={ZZZ', 'unknown field: This field cannot be set here.'], ['owner:={ZZZ', 'owner: This is not valid JSON.'],
      ['ZZZ', 'Write each field as FIELD=VALUE or FIELD:=JSON.'], ['=ZZZ', 'Write each field as FIELD=VALUE or FIELD:=JSON.'], ['owner=@', 'owner: Name a file after the @.'],
      ['owner=@ZZZ', 'owner: The file cannot be read. It must exist and hold UTF-8 text.'], [`owner=ghp_${'A1b2'.repeat(9)}`, 'owner: This looks like a password, key or token. Keep it in your password manager.'],
    ])('%s: 2, and nothing is sent', async (text, message) => {
      const { code, err, sent } = await vmap(['set', 'connection', 'docs-reader', text, ...WHY]);
      expect(err).toBe(`${message}\n`);
      expect(code).toBe(2);
      expect(sent).toEqual([]);
    });
    test('every problem is listed', async () => expect((await vmap(['set', 'connection', 'docs-reader', 'priority=9', 'flow=x', ...WHY])).err.split('\n')).toHaveLength(3));
    test('a field given twice', async () => expect((await vmap(['set', 'connection', 'docs-reader', 'owner=a', 'owner=b', ...WHY]))).toMatchObject({ code: 2, err: 'owner: Give each field once.\n', sent: [] }));
    test('no field', async () => expect((await vmap(['set', 'connection', 'docs-reader', ...WHY]))).toMatchObject({ code: 2, sent: [] }));
  });
});

describe('add, archive and restore', () => {
  test('add shows the values, says the new ID and is recorded as the agent', async () => {
    const { out } = await ok(['add', 'vendor', 'name=New Vendor', 'category=Backup', ...WHY]);
    expect(out).toContain('  name: "New Vendor"\n');
    const id = /^Added vendor (new-vendor-\w{6})\.$/m.exec(out)![1]!;
    expect(await stored('vendor', id)).toMatchObject({ name: 'New Vendor', version: 1 });
    expect(await latest('vendor', id)).toMatchObject({ action: 'create', actor: 'agent', reason: 'Asked the owner' });
  });
  test('add hides sensitive values', async () => {
    const { all } = await ok(['add', 'credential', 'connectionId=docs-reader', 'title=@t', 'purpose=-', ...WHY], { files: { t: 'NEW-TITLE', '-': 'NEW-PURPOSE' } });
    expect(all).toContain('  title: (hidden)\n');
    expect(all).not.toMatch(/NEW-/);
  });
  test.each([
    [['id=mine', 'name=New', 'category=x'], 'id: This field cannot be set here.'], [['category=x'], 'name: Enter text.'],
  ])('add %j: 2, and nothing is sent', async (fields, message) => expect(await vmap(['add', 'vendor', ...fields, ...WHY])).toMatchObject({ code: 2, err: `${message}\n`, sent: [] }));

  test.each<[Entity, string]>([['connection', 'docs-reader'], ['credential', 'awkward-desk:2']])('archive and restore a %s', async (entity, id) => {
    expect((await ok(['archive', entity, id, ...WHY])).writes[0]!.body.patch).toEqual({ archived: true });
    expect(await stored(entity, id)).toMatchObject({ archived: 1, version: 2 });
    expect(await ok(['archive', entity, id, ...WHY])).toMatchObject({ out: expect.stringContaining('This is already archived.\n'), writes: [] });
    await ok(['restore', entity, id, ...WHY]);
    expect(await stored(entity, id)).toMatchObject({ archived: 0, version: 3 });
    expect(await ok(['restore', entity, id, ...WHY])).toMatchObject({ out: expect.stringContaining('This is not archived.\n'), writes: [] });
  });
  test('archive explains what is in the way', async () => {
    const { code, err } = await vmap(['archive', 'system', 'mail', ...WHY]);
    expect(code).toBe(2);
    expect(err).toMatch(/archived: First archive the 7 connections that refer to this\./);
  });
});

describe('count and observe', () => {
  test.each([[[], 'agent'], [['--automatic'], 'source']])('count %j', async (extra, kind) => {
    await ok(['count', 'desk-contacts', '42', '--on', '2026-01-05', '--source', 'Counted by script', ...extra]);
    expect((await sql('SELECT count, counted_on, source, kind, actor FROM data_count WHERE data_item_id = ?', 'desk-contacts'))).toEqual([{ count: 42, counted_on: '2026-01-05', source: 'Counted by script', kind, actor: 'agent' }]);
  });
  test.each([
    [['desk-tickets', '4.5', '--on', '2026-01-05', '--source', 'x'], /whole number/], [['desk-tickets', '1e3', '--on', '2026-01-05', '--source', 'x'], /whole number/],
    [['desk-tickets', '99999999999999999999', '--on', '2026-01-05', '--source', 'x'], /whole number/], [['desk-tickets', '4', '--source', 'x'], /--on/], [['desk-tickets', '4', '--on', '2026-01-05'], /--source/],
  ])('count %j: 2, and nothing is sent', async (args, message) => {
    const { code, err, sent } = await vmap(['count', ...args]);
    expect(code).toBe(2);
    expect(err).toMatch(message);
    expect(sent).toEqual([]);
  });
  test('count for an unknown data item: 2, with the message of the server', async () =>
    expect(await vmap(['count', 'nope', '4', '--on', '2026-01-05', '--source', 'x'])).toMatchObject({ code: 2, err: 'dataItemId: Choose a kind of data that exists and is not archived.\n' }));

  const items = [{ entity: 'connection', entityId: 'docs-reader', field: 'owner', value: 'Alex Example' }];
  test('observe sends the file as it is', async () => {
    const file = { source: 'demo-pull', observedAt: '2026-01-05T00:00:00Z', items };
    const { out, sent } = await ok(['observe', '--file', 'o.json'], { files: { 'o.json': JSON.stringify(file) } });
    expect(sent.map((s) => s.body)).toEqual([file]);
    expect(out).toBe('Recorded.\n');
    expect(await sql("SELECT value, observed_at FROM observation WHERE field = 'owner'")).toEqual([{ value: 'Alex Example', observed_at: '2026-01-05T00:00:00.000Z' }]);
  });
  test('observe shows which item is wrong', async () => {
    const file = JSON.stringify({ source: 'demo-pull', observedAt: '2026-01-05T00:00:00Z', items: [...items, { ...items[0], entityId: 'nope' }] });
    expect(await vmap(['observe', '--file', '-'], { files: { '-': file } })).toMatchObject({ code: 2, err: 'items: Item 2: There is no such record.\n' });
  });
  test('observe with a field that does not exist: 2, with the message of the server', async () => {
    const file = JSON.stringify({ source: 'demo-pull', observedAt: '2026-01-05T00:00:00Z', items: [...items, { ...items[0], field: 'ZZZ' }] });
    expect(await vmap(['observe', '--file', '-'], { files: { '-': file } })).toMatchObject({ code: 2, err: 'items: Item 2: This record has no such field.\n' });
    expect(await sql("SELECT count(*) AS n FROM observation WHERE source = 'demo-pull' AND observed_at LIKE '2026-01-05%'")).toEqual([{ n: 0 }]);
  });
  test('observe with a file that is not JSON: 2, and nothing is sent', async () =>
    expect(await vmap(['observe', '--file', 'o'], { files: { o: '{ZZZ' } })).toMatchObject({ code: 2, err: 'The file is not valid JSON.\n', sent: [] }));
});

describe('apply', () => {
  const file = (changes: unknown, reason: unknown = 'Yearly review') => ({ files: { 'c.json': JSON.stringify({ reason, changes }) } });
  const apply = (changes: unknown, extra: string[] = [], o: Options = {}) => vmap(['apply', '--file', 'c.json', ...extra], { ...file(changes), ...o });
  const codeIn = (out: string) => /^Nothing was changed\. To make \d+ changes?, run this again with --yes (\S+)\.$/m.exec(out)?.[1];
  /** The preview, then the same command with its code. The options are for the second run. */
  const confirm = async (changes: unknown, o: Options = {}) => {
    const preview = await apply(changes);
    expect(preview.code, `preview: ${preview.err}`).toBe(7);
    return apply(changes, ['--yes', codeIn(preview.out)!], o);
  };
  const CHANGES = [
    { action: 'set', entity: 'connection', id: 'docs-reader', fields: { owner: 'Blair Example', dataTypes: ['documents'], finding: null } },
    { action: 'add', entity: 'vendor', fields: { name: 'New Vendor', category: 'Backup' }, reason: 'Signed today' },
    { action: 'archive', entity: 'connection', id: 'old-desk' },
    { action: 'set', entity: 'credential', id: 'awkward-desk:1', fields: { title: 'NEW-TITLE' } },
  ];

  test('without --yes it shows every change and a code, sends none, and exits 7', async () => {
    const before = await total('change_set');
    const { code, out, writes, all } = await apply(CHANGES);
    expect(code).toBe(7);
    for (const text of ['Change 1: set connection docs-reader, version 1\n', '  owner: (not recorded) -> "Blair Example"\n', 'Change 2: add vendor\n', '  name: "New Vendor"\n', 'Change 3: archive connection old-desk, version 1\n', 'Change 4: set credential awkward-desk:1, version 1\n', '  title: (hidden) -> (hidden)\n', 'Nothing was changed. To make 4 changes, run this again with --yes ']) expect(out, text).toContain(text);
    expect(all).not.toContain('NEW-TITLE');
    expect(writes).toEqual([]);
    expect(await total('change_set')).toBe(before);
    expect((await stored('connection', 'docs-reader')).version).toBe(1);
  });
  test('with the code it makes them all, each with its reason', async () => {
    const { code, out } = await confirm(CHANGES);
    expect(code).toBe(0);
    expect(out).toContain('Made 4 changes.\n');
    expect(await stored('connection', 'docs-reader')).toMatchObject({ owner: 'Blair Example', version: 2 });
    expect(await latest('connection', 'docs-reader')).toMatchObject({ reason: 'Yearly review', actor: 'agent' });
    expect(await stored('connection', 'old-desk')).toMatchObject({ archived: 1 });
    expect((await sql("SELECT id FROM vendor WHERE name = 'New Vendor'"))).toHaveLength(1);
    expect(await sql("SELECT reason FROM change_set WHERE action = 'create' AND kind = 'agent'")).toEqual([{ reason: 'Signed today' }]);
    expect(await stored('credential', 'awkward-desk:1')).toMatchObject({ title: 'NEW-TITLE' });
  });

  /** The second change breaks a rule that only the server knows. */
  const FAILING = [CHANGES[0]!, { action: 'set', entity: 'vendor', id: 'awkward', fields: { name: 'ParentCo' } }, CHANGES[1]!, CHANGES[2]!];
  test('it stops at the first failure and says which changes were made', async () => {
    const { code, err, out } = await confirm(FAILING);
    expect(code).toBe(2);
    expect(err).toContain('name: Another vendor has this name. It may be archived.\n');
    expect(err).toContain('Stopped at change 2 of 4.\nMade: 1.\nNot made: 2, 3, 4.\n');
    expect(out).not.toContain('Made 4');
    expect((await stored('connection', 'docs-reader')).version, 'first').toBe(2);
    expect((await stored('connection', 'old-desk')).archived, 'last').toBe(0);
    expect(await sql("SELECT id FROM vendor WHERE name = 'New Vendor'"), 'third').toEqual([]);
  });
  test('a corrected file can run again: what was made is skipped', async () => {
    const connection = { action: 'add', entity: 'connection', fields: { orgId: 'example-org', vendorId: 'awkward', name: 'Awkward to Mail', fromVendorId: 'awkward', toSystemId: 'mail', flow: 'forward', dataTypes: ['tickets'], accessLevel: 'read', status: 'enabled', credentialLocation: 'NEW-PLACE' } };
    const credential = { action: 'add', entity: 'credential', fields: { connectionId: 'docs-reader', title: 'New key', purpose: 'API key', link: LINK } };
    const first = [connection, credential, CHANGES[2]!, CHANGES[3]!, FAILING[1]!, CHANGES[0]!];
    expect((await confirm(first)).err).toContain('Made: 1, 2, 3, 4.\nNot made: 5, 6.\n');
    const before = { connection: await total('connection'), credential: await total('credential') };
    const corrected = first.with(4, { ...FAILING[1]!, fields: { name: 'Another name' } } as never);
    const { code, out, all } = await confirm(corrected);
    expect(code).toBe(0);
    expect(out).toContain('Made 2 changes.\n');
    expect(all).not.toMatch(/NEW-PLACE|New key/);
    expect({ connection: await total('connection'), credential: await total('credential') }).toEqual(before);
    expect((await stored('connection', 'old-desk')).version, 'archive').toBe(2);
    expect((await stored('credential', 'awkward-desk:1')).version, 'sensitive set').toBe(2);
    expect((await stored('connection', 'docs-reader')).owner, 'last').toBe('Blair Example');
    const again = await confirm(corrected);
    expect(again.code, 'a third time').toBe(0);
    expect(again.out).toContain('Nothing to change.\n');
  });
  test('an add whose sensitive values differ from an equal record is not taken for made', async () => {
    const add = (title: string) => [{ action: 'add', entity: 'credential', fields: { connectionId: 'docs-reader', title, purpose: 'API key' } }];
    await confirm(add('One'));
    await confirm(add('Two'));
    expect(await sql("SELECT title FROM credential WHERE connection_id = 'docs-reader' ORDER BY title")).toEqual([{ title: 'One' }, { title: 'Two' }]);
  });
  test('looking for an equal credential is announced and recorded, also for the preview', async () => {
    const add = [{ action: 'add', entity: 'credential', fields: { connectionId: 'docs-reader', title: 'One', purpose: 'API key' } }];
    expect((await apply(add)).err).toMatch(/recorded/);
    expect(await events()).toEqual([{ action: 'sensitive', actor: 'agent', entity: 'connection', entity_id: 'docs-reader' }]);
  });
  test('a conflict: 3, and the rest is not made', async () => {
    const { code, err } = await confirm(CHANGES, { before: async ({ path, body }) => { if (path === '/api/changes' && body.id === 'old-desk') await other('connection', 'old-desk', 1, { owner: 'x' }); } });
    expect(code).toBe(3);
    expect(err).toContain('Made: 1, 2.\nNot made: 3, 4.\n');
  });
  test('when an answer is lost, it says that the change may have been made, and a second run does not repeat it', async () => {
    const { code, err } = await confirm(CHANGES, {
      before: async ({ path, body }) => {
        if (path !== '/api/changes' || body.entity !== 'vendor') return undefined;
        await call(path, 'agent', { method: 'POST', headers: json, body: JSON.stringify(body) });
        return { status: 500, type: 'application/json', text: '{"error":"Something went wrong."}' };
      },
    });
    expect(code).toBe(6);
    expect(err).toContain('Made: 1.\nChange 2 may have been made.\nNot made: 3, 4.\n');
    expect((await confirm(CHANGES)).code).toBe(0);
    expect(await sql("SELECT id FROM vendor WHERE name = 'New Vendor'")).toHaveLength(1);
  });
  test('a record that does not exist stops it before anything is sent', async () => {
    const { code, err, writes } = await apply([CHANGES[0], { action: 'archive', entity: 'vendor', id: 'nope' }], ['--yes', 'aaaaaaaaaaaaaaaa']);
    expect(code).toBe(4);
    expect(err).toBe('Change 2: There is no such record.\nNothing was changed.\n');
    expect(writes).toEqual([]);
  });

  const set = { action: 'set', entity: 'vendor', id: 'parentco', fields: { category: 'x' } };
  test.each<[string, unknown, string]>([
    ['a bad value', { ...set, fields: { category: '' } }, 'Change 2, category: Enter text.'], ['an unknown field', { ...set, fields: { ZZZ: 1 } }, 'Change 2, unknown field: This field cannot be set here.'],
    ['an ID for a new record', { action: 'add', entity: 'vendor', fields: { id: 'a', name: 'a', category: 'a' } }, 'Change 2, id: This field cannot be set here.'],
    ['an unknown action', { ...set, action: 'ZZZ' }, 'Change 2, action: Choose one of: set, add, archive, restore.'], ['an unknown entity', { ...set, entity: 'ZZZ' }, 'Change 2, entity: Choose one of: vendor, vendor_use, system, connection, data_item, credential.'],
    ['an unknown key', { ...set, ZZZ: 1 }, 'Change 2, unknown field: This field cannot be set here.'], ['no ID', { ...set, id: undefined }, 'Change 2, id: Enter an ID.'], ['a bad ID', { ...set, id: 'ZZZ/' }, 'Change 2, id: Use only letters, digits, dots, hyphens and underscores.'],
    ['no fields', { ...set, fields: undefined }, 'Change 2, fields: Send an object with named fields.'], ['fields for archive', { ...set, action: 'archive' }, 'Change 2, fields: Leave this out for archive.'],
    ['an id for add', { action: 'add', entity: 'vendor', id: 'a', fields: { name: 'a', category: 'a' } }, 'Change 2, id: Leave this out for add.'],
    ['a secret as the reason', { ...set, reason: `ghp_${'A1b2'.repeat(9)}` }, 'Change 2, reason: This looks like a password, key or token. Keep it in your password manager.'], ['text', 'ZZZ', 'Change 2: Send an object with named fields.'],
    ['the same record twice', { action: 'archive', entity: 'connection', id: 'docs-reader' }, 'Change 2: This is for the same record as change 1. Put them in one change, or in two files.'],
  ])('%s: 2, the whole file is refused, and nothing is sent', async (_, change, message) => {
    const { code, err, sent } = await apply([CHANGES[0], change], ['--yes', 'aaaaaaaaaaaaaaaa']);
    expect(err).toBe(`${message}\nNothing was changed.\n`);
    expect(code).toBe(2);
    expect(sent).toEqual([]);
  });
  test('the same new record twice', async () => expect((await apply([CHANGES[1], CHANGES[1]])).err).toContain('Change 2: This is for the same record as change 1.'));
  test('no reason for one change', async () => {
    const { code, err, sent } = await vmap(['apply', '--file', 'c', '--yes', 'aaaaaaaaaaaaaaaa'], { files: { c: JSON.stringify({ changes: [set, { ...CHANGES[1], id: undefined }] }) } });
    expect(code).toBe(2);
    expect(err).toBe('Change 1, reason: Say why you are making this change.\nNothing was changed.\n');
    expect(sent).toEqual([]);
  });
  test.each<[string, string]>([['not JSON', '{ZZZ'], ['a list', '[]'], ['no changes', '{"changes":[]}'], ['another key', '{"changes":[{}],"ZZZ":1}']])('a file that is %s: 2', async (_, text) => {
    const { code, err, sent } = await vmap(['apply', '--file', 'c', '--yes', 'aaaaaaaaaaaaaaaa'], { files: { c: text } });
    expect(code).toBe(2);
    expect(err).not.toContain('ZZZ');
    expect(sent).toEqual([]);
  });
  describe('the same new record twice in one file', () => {
    const item = (fields: object) => ({ action: 'add', entity: 'data_item', fields: { orgId: 'example-org', systemId: 'mail', dataType: 'Mails', sensitivity: 'internal', ...fields } });
    const NEW_VENDOR = { action: 'add', entity: 'vendor', reason: 'Checked', fields: { name: 'New Vendor', category: 'Backup' } };
    const link = { action: 'add', entity: 'connection', fields: { orgId: 'example-org', vendorId: 'awkward', name: 'New', fromVendorId: 'awkward', toSystemId: 'mail', flow: 'forward', dataTypes: ['a'], accessLevel: 'read', status: 'enabled' } };
    test.each<[string, object, object]>([
      ['keys in another order', item({}), { ...item({}), fields: Object.fromEntries(Object.entries(item({}).fields).reverse()) }],
      ['spaces around a value', item({}), item({ dataType: ' Mails ' })], ['null and a missing field', item({}), item({ notes: null, vendorId: null })],
      ['blank and a missing field', item({}), item({ notes: ' ' })], ['spaces in a list', link, { ...link, fields: { ...link.fields, dataTypes: [' a'] } }],
      ['a default and a missing field', link, { ...link, fields: { ...link.fields, flags: [], priority: 0 } }],
      ['the default of a choice', NEW_VENDOR, { ...NEW_VENDOR, fields: { ...NEW_VENDOR.fields, internal: 'unknown' } }],
    ])('%s: refused, and nothing is sent', async (_, one, two) => {
      expect(await apply([one, two])).toMatchObject({ code: 2, sent: [], err: 'Change 2: This is for the same record as change 1. Put them in one change, or in two files.\nNothing was changed.\n' });
    });
    test('records that differ are both added', async () => {
      expect((await confirm([item({ notes: 'One' }), item({ notes: 'Two' }), { ...link, fields: { ...link.fields, priority: 0 } }, { ...link, fields: { ...link.fields, priority: 2 } }])).code).toBe(0);
      expect(await sql("SELECT notes FROM data_item WHERE data_type = 'Mails' ORDER BY notes")).toEqual([{ notes: 'One' }, { notes: 'Two' }]);
    });

    const MORE = 'has all the values of';
    test.each<[string, object, object]>([
      ['notes', item({}), item({ notes: 'n' })], ['null given for them', item({ contents: null }), item({ notes: 'n' })],
      ['the defaults given', { ...link, fields: { ...link.fields, flags: [], priority: 0 } }, { ...link, fields: { ...link.fields, owner: 'x' } }],
      ['a sensitive value', link, { ...link, fields: { ...link.fields, credentialLocation: 'NEW-PLACE' } }],
    ])('one new record with all the values of another and more (%s): refused in both orders, and nothing is sent', async (_, less, more) => {
      for (const [changes, least, most] of [[[less, more], 1, 2], [[more, less], 2, 1]] as const) {
        const { code, err, all, sent } = await apply(changes);
        expect(code, `${least} ${most}`).toBe(2);
        expect(err, `${least} ${most}`).toBe(`Change 2: Change ${most} ${MORE} change ${least}, so vmap could take one of the new records for the other. Put them in two files, and apply the one with change ${least} first.\nNothing was changed.\n`);
        expect(all).not.toContain('NEW-PLACE');
        expect(sent).toEqual([]);
      }
    });
    test('and it is still refused after the first of them was added', async () => {
      const [less, more] = [item({}), item({ notes: 'n' })];
      expect((await confirm([more])).code).toBe(0);
      for (const changes of [[more, less], [less, more]]) for (const extra of [[], ['--yes', 'aaaaaaaaaaaaaaaa']]) expect(await apply(changes, extra)).toMatchObject({ code: 2, sent: [] });
    });
    test('in two files, in the order that the message gives, both are added', async () => {
      expect((await confirm([item({})])).code).toBe(0);
      expect((await confirm([item({ notes: 'n' })])).code).toBe(0);
      expect(await sql("SELECT notes FROM data_item WHERE data_type = 'Mails' ORDER BY notes")).toEqual([{ notes: null }, { notes: 'n' }]);
    });

    test('one record that is there already never counts for two new ones', async () => {
      const [one, two] = [item({ notes: 'n' }), item({ contents: 'c' })];
      await ok(['add', 'data_item', 'orgId=example-org', 'systemId=mail', 'dataType=Mails', 'sensitivity=internal', 'notes=n', 'contents=c', ...WHY]);
      const [{ id }] = await sql("SELECT id FROM data_item WHERE data_type = 'Mails'") as [{ id: string }];
      for (const changes of [[one, two], [two, one]]) {
        const { code, err, out, writes } = await apply(changes);
        expect(code).toBe(2);
        expect(err).toBe(`Change 2: data_item ${id} already has all the values of this new record and of change 1, but can stand for only one of them. Take both changes out of the file, and add each one that is missing with vmap add.\nNothing was changed.\n`);
        expect(out, 'nothing is shown').toBe('');
        expect(writes, 'nothing is written').toEqual([]);
      }
      // What the message says to do.
      await ok(['add', 'data_item', 'orgId=example-org', 'systemId=mail', 'dataType=Mails', 'sensitivity=internal', 'notes=n', ...WHY]);
      await ok(['add', 'data_item', 'orgId=example-org', 'systemId=mail', 'dataType=Mails', 'sensitivity=internal', 'contents=c', ...WHY]);
      expect(await sql("SELECT notes, contents FROM data_item WHERE data_type = 'Mails' ORDER BY rowid")).toEqual([
        { notes: 'n', contents: 'c' }, { notes: 'n', contents: null }, { notes: null, contents: 'c' },
      ]);
    });
    test('nor does a credential, whose values are not shown', async () => {
      await ok(['add', 'credential', 'connectionId=docs-reader', 'title=@t', 'purpose=@p', 'link=@l', 'lastRotated=@d', ...WHY], { files: { t: 'NEW-TITLE', p: 'NEW-PURPOSE', l: LINK, d: '2026-01-02' } });
      const add = (fields: object) => ({ action: 'add', entity: 'credential', fields: { connectionId: 'docs-reader', title: 'NEW-TITLE', purpose: 'NEW-PURPOSE', ...fields } });
      const { code, all } = await apply([add({ link: LINK }), add({ lastRotated: '2026-01-02' })]);
      expect(code).toBe(2);
      expect(all).toMatch(/Change 2: credential \S+ already has all the values/);
      expect(all).not.toMatch(/NEW-|1password\.com/);
    });
    test('two new records that were both added are both skipped on the next run', async () => {
      const both = [item({ notes: 'n' }), item({ contents: 'c' })];
      expect((await confirm(both)).code).toBe(0);
      expect(await apply(both)).toMatchObject({ code: 0, writes: [], out: expect.stringContaining('Nothing to change.\n') });
    });
  });

  describe('a new record that is equal to one that the same file changes', () => {
    const contacts = { orgId: 'example-org', systemId: 'desk', dataType: 'Contacts', sensitivity: 'internal' };
    const add = { action: 'add', entity: 'data_item', fields: contacts };
    const on = (action: string, fields?: object) => ({ action, entity: 'data_item', id: 'desk-contacts', ...(fields && { fields }) });
    const rename = on('set', { dataType: 'Old contacts' });
    const refused = async (changes: object[], addAt: number) => {
      const { code, err, out, writes } = await apply(changes);
      const [n, m] = [addAt + 1, 2 - addAt];
      expect(err).toBe(`Change ${n}: Change ${m} is about data_item desk-contacts, which has the same values as this new record before or after that change. Put the two changes in two files.\nNothing was changed.\n`);
      expect(code).toBe(2);
      expect(out).toBe('');
      expect(writes).toEqual([]);
      // Nor does a code for something else help.
      expect((await apply(changes, ['--yes', 'aaaaaaaaaaaaaaaa'])).writes).toEqual([]);
    };
    test('rename, then add', () => refused([rename, add], 1));
    test('add, then rename', () => refused([add, rename], 0));
    test('archive, then add', () => refused([on('archive'), add], 1));
    test('add, then archive', () => refused([add, on('archive')], 0));
    test('restore, then add, and the other way', async () => {
      await ok(['archive', 'data_item', 'desk-contacts', ...WHY]);
      await refused([on('restore'), add], 1);
      await refused([add, on('restore')], 0);
    });
    test('a change that makes a record equal to the new one', async () => {
      const other = { ...add, fields: { ...contacts, dataType: 'Old contacts' } };
      await refused([rename, other], 1);
      await refused([other, rename], 0);
    });
    test('a vendor', async () => {
      const { code, err } = await apply([{ action: 'set', entity: 'vendor', id: 'parentco', fields: { name: 'OldCo' } }, { action: 'add', entity: 'vendor', fields: { name: 'ParentCo', category: 'Helpdesk' } }]);
      expect(code).toBe(2);
      expect(err).toContain('Change 2: Change 1 is about vendor parentco');
    });
    test('a credential, whose values are compared but not shown', async () => {
      const same = { action: 'add', entity: 'credential', fields: { connectionId: 'awkward-desk', title: 'NO-LINK-TITLE', purpose: 'Recovery codes' } };
      for (const change of [{ action: 'archive' }, { action: 'set', fields: { title: 'Another' } }]) {
        const { code, all } = await apply([{ entity: 'credential', id: 'awkward-desk:2', ...change }, same]);
        expect(code, change.action).toBe(2);
        expect(all, change.action).toContain('Change 2: Change 1 is about credential awkward-desk:2');
        expect(all, change.action).not.toMatch(/NO-LINK|Recovery/);
      }
      const newKey = { ...same, fields: { ...same.fields, title: 'New key' } };
      expect((await confirm([{ action: 'archive', entity: 'credential', id: 'awkward-desk:2' }, newKey])).code, 'archive the old key, add a new one').toBe(0);
    });
    test('in two files it works', async () => {
      expect((await confirm([rename])).code).toBe(0);
      expect((await confirm([add])).code).toBe(0);
      expect(await sql("SELECT data_type FROM data_item WHERE archived = 0 AND data_type LIKE '%ontacts' ORDER BY data_type")).toEqual([{ data_type: 'Contacts' }, { data_type: 'Old contacts' }]);
    });
    test('a file that stopped halfway runs again, though it changes and adds the same kind of record', async () => {
      const file = [on('set', { notes: 'Checked' }), { ...add, fields: { ...contacts, dataType: 'Calls' } }, { action: 'set', entity: 'vendor', id: 'awkward', fields: { name: 'ParentCo' } }];
      expect((await confirm(file)).err).toContain('Made: 1, 2.\nNot made: 3.\n');
      const { code, out } = await confirm(file.with(2, { action: 'set', entity: 'vendor', id: 'awkward', fields: { name: 'Another' } } as never));
      expect(code).toBe(0);
      expect(out).toContain('Made 1 change.\n');
      expect(await sql("SELECT id FROM data_item WHERE data_type = 'Calls'")).toHaveLength(1);
    });
  });

  describe('the code', () => {
    const code = async (changes: unknown) => codeIn((await apply(changes)).out);
    const [setOwner, addVendor, archiveOld, setTitle] = CHANGES as [any, any, any, any];
    test('is the same as long as nothing differs', async () => {
      const first = await code(CHANGES);
      expect(first).toMatch(/^[0-9a-f]{16}$/);
      expect(await code(CHANGES)).toBe(first);
    });
    test.each<[string, unknown[]]>([
      ['a new value', [{ ...setOwner, fields: { ...setOwner.fields, owner: 'Casey Example' } }, addVendor, archiveOld, setTitle]],
      ['a sensitive value', [setOwner, addVendor, archiveOld, { ...setTitle, fields: { title: 'NEW-TITLE.' } }]],
      ['a reason', [{ ...setOwner, reason: 'Another' }, addVendor, archiveOld, setTitle]],
      ['the order', [addVendor, setOwner, archiveOld, setTitle]], ['one change less', [setOwner, addVendor, archiveOld]],
      ['an entry that is skipped', [...CHANGES, { action: 'restore', entity: 'vendor', id: 'awkward' }]],
      ['the kind of record', [setOwner, addVendor, { ...archiveOld, entity: 'vendor', id: 'awkward' }, setTitle]], ['the record', [setOwner, addVendor, { ...archiveOld, id: 'awkward-desk' }, setTitle]],
    ])('is another one if the file differs in %s, and the first one then changes nothing', async (_, changed) => {
      const first = await code(CHANGES);
      const { code: exit, out, writes } = await apply(changed, ['--yes', first!]);
      expect(exit).toBe(7);
      expect(out).toContain('That code is not for what is shown here');
      expect(codeIn(out)).toMatch(/^[0-9a-f]{16}$/);
      expect(codeIn(out)).not.toBe(first);
      expect(writes).toEqual([]);
    });
    test.each<[string, () => Promise<unknown>]>([
      ['the old value', () => other('connection', 'docs-reader', 1, { owner: 'Casey Example' })], ['only the version', () => other('connection', 'docs-reader', 1, { signIn: 'Another way' })],
      ['a record that is changed already', () => other('connection', 'old-desk', 1, { archived: true })], ['a record that is added already', () => ok(['add', 'vendor', 'name=New Vendor', 'category=Backup', ...WHY])],
      ['the version of a credential', () => other('credential', 'awkward-desk:1', 1, { purpose: 'x' })],
    ])('no longer works if the map differs in %s; the new one does', async (_, change) => {
      const first = await code(CHANGES);
      await change();
      const second = await apply(CHANGES, ['--yes', first!]);
      expect(second.code).toBe(7);
      expect(second.writes).toEqual([]);
      expect(second.out, 'the new preview').toContain('Change 1: set connection docs-reader');
      expect((await apply(CHANGES, ['--yes', codeIn(second.out)!])).code).toBe(0);
    });
    test('covers everything that is printed about the changes, and everything that would be sent', async () => {
      const { out, sealed } = await apply(CHANGES);
      expect(sealed).toHaveLength(1);
      const covered = JSON.stringify(JSON.parse(sealed[0]!.text));
      for (const line of out.split('\n').filter(Boolean).slice(0, -1)) expect(covered, line).toContain(JSON.stringify(line.replace(/^Change \d+: /, '')).slice(1, -1));
      const { writes } = await apply(CHANGES, ['--yes', codeIn(out)!]);
      expect(writes).toHaveLength(4);
      for (const { body: { requestId, ...body } } of writes) {
        expect(covered, body.entity).toContain(JSON.stringify(body));
        // New in each run, so the code can't cover it.
        expect(requestId, body.entity).toMatch(UUID);
      }
    });
    test('the reason is shown, so that the code covers nothing unseen but sensitive values', async () => {
      const { out } = await apply(CHANGES);
      expect(out).toContain('Change 2: add vendor\n  name: "New Vendor"\n  category: "Backup"\n  Reason: "Signed today"\n');
      expect(out.match(/ {2}Reason: "Yearly review"\n/g)).toHaveLength(3);
    });
    test('is marked private if any field is sensitive, and only then', async () => {
      const add = { action: 'add', entity: 'credential', fields: { connectionId: 'docs-reader', title: 'One', purpose: 'API key' } };
      expect((await apply([setTitle])).sealed.map((s) => s.isPrivate), 'set').toEqual([true]);
      expect((await apply([setOwner, add])).sealed.map((s) => s.isPrivate), 'add').toEqual([true]);
      expect((await apply([setOwner, addVendor, archiveOld])).sealed.map((s) => s.isPrivate), 'none').toEqual([false]);
    });
    test('each change is sent with the version that was shown', async () => {
      await other('connection', 'docs-reader', 1, { signIn: 'x' });
      const { out, writes } = await confirm(CHANGES);
      expect(out).toContain('set connection docs-reader, version 2\n');
      expect(writes.map((w) => w.body.version)).toEqual([2, null, 1, 1]);
    });
    test.each([[['--yes']], [['--yes=']]])('%j without a code: 2, says to run it without --yes first, and sends nothing', async (extra) => {
      expect(await apply(CHANGES, extra)).toMatchObject({ code: 2, sent: [], out: '', err: '--yes needs the code from a preview. Run the same command without --yes first.\n' });
      expect((await vmap(['apply', '--yes', '--file', 'c.json'], file(CHANGES))).err).toMatch(/without --yes first/);
    });
    test('a wrong code: 7, not repeated', async () => {
      const { code: exit, all, writes } = await apply(CHANGES, ['--yes', 'ZZZ']);
      expect(exit).toBe(7);
      expect(all).not.toContain('ZZZ');
      expect(writes).toEqual([]);
    });
    test('after a stop, the old code no longer works and a new preview gives a new one', async () => {
      const preview = await apply(FAILING);
      const stopped = await apply(FAILING, ['--yes', codeIn(preview.out)!]);
      expect(stopped.err).toContain('Correct the file if you need to, and run it without --yes for a new preview and code. vmap skips what is already so.\n');
      expect(await apply(FAILING, ['--yes', codeIn(preview.out)!])).toMatchObject({ code: 7, writes: [] });
    });
  });

  test('when nothing reads the output any more, it stops before the next change and says what was made', async () => {
    const { code, err, writes } = await confirm(CHANGES, { isRead: (out) => !out.includes('Change 2: Added') });
    expect(writes).toHaveLength(2);
    expect(code).toBe(8);
    expect(err).toContain('Nothing reads the output any more.\nStopped at change 3 of 4.\nMade: 1, 2.\nNot made: 3, 4.\n');
  });
  test('when every change is already made: 0, even without --yes', async () =>
    expect(await apply([{ ...set, fields: { category: 'Helpdesk' } }])).toMatchObject({ code: 0, out: expect.stringContaining('Nothing to change.\n') }));
});

describe('backup', () => {
  test('leaves out links and references unless asked, says so, and still restores', async () => {
    const { out, made } = await ok(['backup', '--out', 'b.json']);
    expect(out).toMatch(/incomplete.*left out.*Notes, reasons and other text are kept as written.*two lines.*--with-credentials/s);
    for (const marker of ['TITLE-MARKER', 'LOCATION-MARKER', '1password.com', 'op://']) expect(made['b.json'], marker).not.toContain(marker);
    const backup = JSON.parse(made['b.json']!) as Backup;
    expect(backup.incomplete).toMatch(/left out/);
    await resetDatabase();
    await env.DB.batch(backupToSql(backup).map((q) => env.DB.prepare(q)));
    expect(await total('connection')).toBe(rows.connection.length);
  });
  test('with --with-credentials it has them, and says to keep the file private', async () => {
    const { out, made } = await ok(['backup', '--out', 'b.json', '--with-credentials']);
    expect(made['b.json']).toContain(rows.credential[0]!.link);
    expect(out).toMatch(/private/);
    expect(out).not.toMatch(/incomplete/);
  });
  test('the earlier name of the option still works', async () => {
    const { made } = await ok(['backup', '--out', 'b.json', '--with-1password']);
    expect(made['b.json']).toContain(rows.credential[0]!.link);
  });
  test('the file is made before the request, so a name that is taken records nothing', async () => {
    const { made } = await vmap(['backup', '--out', 'b.json'], { before: () => ({ status: 507, type: 'application/json', text: '{"error":"The map is too large."}' }) });
    expect(made).toEqual({ 'b.json': null });
  });
  test.each<[string, Reply, number]>([
    ['an error', { status: 500, type: 'application/json', text: '{"error":"x"}' }, 6], ['half an answer', { status: 200, type: 'application/json', text: '{"format":1,"orgs":[' }, 6],
    ['another answer', { status: 200, type: 'application/json', text: '{"ok":true}' }, 6], ['a sign-in page', { status: 200, type: 'text/html', text: '<html>' }, 5],
    ['a full backup that was not asked for', { status: 200, type: 'application/json', text: `{"format":${FORMAT},"orgs":[],"rows":{}}` }, 6],
  ])('%s leaves no file', async (_, reply, code) => expect(await vmap(['backup', '--out', 'b.json'], { before: () => reply })).toMatchObject({ code, made: { 'b.json': null } }));
});

describe('what comes from the map is data', () => {
  // A screen wipe, a title change, a C1 control, a delete, a bidirectional override, an isolate, a line separator, a tag character and a line break.
  const EVIL = 'Evil\u001b[2J\u001b]0;x\u0007\u009b31m\u007f\u202emoc\u2066\u2028\u{e0041}\nvendor fake "Fake"';
  const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]/u;
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('UPDATE vendor SET name = ? WHERE id = ?').bind(EVIL, 'parentco'),
      env.DB.prepare('UPDATE vendor_use SET notes = ? WHERE id = ?').bind(EVIL, 'example-org:parentco'),
      env.DB.prepare('UPDATE connection SET name = ?1, credential_location = ?1, data_types = ?2 WHERE id = ?3').bind(EVIL, JSON.stringify([EVIL]), 'awkward-desk'),
      env.DB.prepare('UPDATE data_item SET data_type = ? WHERE id = ?').bind(EVIL, 'desk-contacts'),
      env.DB.prepare("UPDATE credential SET title = ? WHERE id = 'awkward-desk:1'").bind(EVIL),
      env.DB.prepare("INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'parentco', 'name', ?1, ?1, ?1, ?1, ?1)").bind(EVIL),
      env.DB.prepare("INSERT INTO data_count (data_item_id, count, counted_on, source, kind, actor, recorded_at) VALUES ('desk-tickets', 1, ?1, ?1, 'agent', ?1, ?1)").bind(EVIL),
      env.DB.prepare("INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES ('vendor', 'parentco', 2, 'edit', ?1, 'person', ?1, ?1)").bind(EVIL),
      env.DB.prepare("INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('vendor', 'parentco', 2, 'name', ?1, ?1)").bind(EVIL),
    ]);
  });
  const commands: string[][] = [
    ['find', 'evil'], ['show', 'vendor', 'parentco'], ['show', 'vendor_use', 'example-org:parentco'], ['show', 'connection', 'awkward-desk', '--sensitive'],
    ['show', 'data_item', 'desk-tickets'], ['history', 'vendor', 'parentco'], ['set', 'vendor', 'parentco', 'name=x', ...WHY],
  ];
  test.each(commands)('%s %s %s prints no control or direction character, and no line of its own', async (...args) => {
    const { all } = await vmap(args.filter(Boolean));
    expect(all).toContain('Evil\\u001b[2J');
    expect(all).not.toMatch(UNSAFE);
    expect(all).not.toMatch(/^\s*vendor fake/m);
  });
  test.each(commands.slice(0, 6))('%s %s %s --json is exact, and safe too', async (...args) => {
    const { out } = await ok([...args.filter(Boolean), '--json']);
    expect(out).not.toMatch(UNSAFE);
    expect(JSON.stringify(JSON.parse(out))).toContain(JSON.stringify(EVIL).slice(1, -1));
  });
  test('text that reads like the words of the tool is told apart by its quotes', async () => {
    await env.DB.prepare("UPDATE vendor_use SET owner = '(not recorded)', notes = '' WHERE id = 'example-org:parentco'").run();
    const { out } = await ok(['show', 'vendor_use', 'example-org:parentco']);
    expect(out).toContain('  owner: "(not recorded)"\n');
    expect(out).toContain('  notes: ""\n');
  });
  test('a message from the server is cleaned', async () => {
    const { err } = await vmap(['show', 'vendor', 'parentco'], { before: () => ({ status: 500, type: 'application/json', text: JSON.stringify({ error: EVIL, requestId: EVIL }) }) });
    expect(err).not.toMatch(UNSAFE);
    expect(err.trimEnd().split('\n')).toHaveLength(1);
  });
});

describe('answers that are not from the app', () => {
  const REFUSED = /^Access refused this request\. Check the token in VMAP_CLIENT_ID and VMAP_CLIENT_SECRET, and check VMAP_URL\./;
  test.each<[string, Reply]>([
    ['a sign-in page', { status: 200, type: 'text/html; charset=utf-8', text: '<html>ZZZ' }], ['a redirect', { status: 302, type: 'text/html', text: '' }], ['a redirect that says it is JSON', { status: 307, type: 'application/json', text: '{"record":{},"observations":[]}' }], ['401', { status: 401, type: 'application/json', text: '{}' }],
    ['403 as HTML', { status: 403, type: 'text/html', text: '<html>ZZZ' }], ["the app's own 403", { status: 403, type: 'text/plain', text: "You don't have access to this app." }],
  ])('%s: 5, and says to check the token', async (_, reply) => {
    const { code, err, sent } = await vmap(['show', 'vendor', 'parentco'], { before: () => reply });
    expect(code).toBe(5);
    expect(err).toMatch(REFUSED);
    expect(err).not.toMatch(/ZZZ|JSON/);
    expect(sent).toHaveLength(1);
  });
  test('a 403 with a message from the app shows it too', async () =>
    expect((await vmap(['observe', '--file', 'o'], { files: { o: '{}' }, before: () => ({ status: 403, type: 'application/json', text: '{"error":"Only the agent can send observations."}' }) })).err).toMatch(/Only the agent can send observations\./));
  test.each<[string, Reply, RegExp]>([
    ["Cloudflare's error page", { status: 522, type: 'text/html', text: '<html>ZZZ' }, /status 522/], ['a server error', { status: 500, type: 'application/json', text: '{"error":"Something went wrong.","requestId":"abc-1"}' }, /Something went wrong\. .*abc-1/],
    ['JSON that stops in the middle', { status: 200, type: 'application/json', text: '{"record":{"ZZZ' }, /cut short/], ['JSON of another shape', { status: 200, type: 'application/json', text: '[]' }, /not what vmap expects/],
  ])('%s: 6', async (_, reply, message) => {
    const { code, err } = await vmap(['show', 'vendor', 'parentco'], { before: () => reply });
    expect(code).toBe(6);
    expect(err).toMatch(message);
    expect(err).not.toContain('ZZZ');
  });
  test('413 says to send less: 2', async () =>
    expect(await vmap(['observe', '--file', 'o'], { files: { o: JSON.stringify({ x: 'x'.repeat(600_000) }) } })).toMatchObject({ code: 2, err: 'This request is too large. Send less at once.\n' }));
  describe('a change whose answer is lost', () => {
    const ADD = ['add', 'vendor', 'name=New vendor', 'category=Backup', ...WHY];
    /** Sends each change to the Worker, but gives the answer back only from number `n` on. */
    const loseUntil = (n: number, answer: () => Reply | never): NonNullable<Options['before']> => {
      let number = 0;
      return async ({ path, body }) => {
        if (path !== '/api/changes' || ++number >= n) return;
        await call(path, 'agent', { method: 'POST', headers: json, body: JSON.stringify(body) });
        return answer();
      };
    };
    const FAILED: Reply = { status: 500, type: 'application/json', text: '{"error":"Something went wrong."}' };
    test.each<[string, string[], string]>([
      ['add', ADD, "SELECT count(*) AS n FROM vendor WHERE name = 'New vendor'"], ['set', ['set', 'system', 'desk', 'notes=Moved', ...WHY], "SELECT count(*) AS n FROM change_set WHERE entity = 'system' AND version > 1"],
      ['archive', ['archive', 'connection', 'old-desk', ...WHY], "SELECT count(*) AS n FROM change_set WHERE entity = 'connection' AND version > 1"],
    ])('%s: it is sent again with the same request ID, and is made once', async (_, args, count) => {
      const { writes, out } = await ok(args, { before: loseUntil(2, () => FAILED) });
      expect(writes).toHaveLength(2);
      expect(writes[0]!.body.requestId).toMatch(UUID);
      expect(writes[1]!.body, 'the same request').toEqual(writes[0]!.body);
      expect((await sql(count))[0]!.n).toBe(1);
      expect(out).toMatch(/Added vendor new-vendor-\w{6}\.|This is now version 2\./);
    });
    test('each change has its own request ID', async () => {
      const [first, second] = [await ok(['set', 'system', 'desk', 'notes=a', ...WHY]), await ok(['set', 'system', 'docs', 'notes=a', ...WHY])];
      expect(first.writes[0]!.body.requestId).not.toBe(second.writes[0]!.body.requestId);
    });
    test('it is sent twice at most, and then may have been made', async () => {
      const { code, err, writes } = await vmap(ADD, { before: loseUntil(9, () => FAILED) });
      expect([code, writes.length]).toEqual([6, 2]);
      expect(err).toContain('The change may have been made. Check before you try again.\n');
    });
    test('a refusal of the second try says nothing about the first', async () => {
      let number = 0;
      const { err, writes } = await vmap(ADD, { before: ({ path }) => (path !== '/api/changes' ? undefined : ++number === 1 ? FAILED : { status: 403, type: 'application/json', text: '{"error":"No."}' }) });
      expect(writes).toHaveLength(2);
      expect(err).toContain('The change may have been made. Check before you try again.\n');
    });
    test('a clear answer is not asked for again', async () => {
      for (const answer of [{ status: 403, text: '{"error":"No."}' }, { status: 400, text: '{"error":"invalid","errors":[]}' }, { status: 404, text: '{"error":"not-found"}' }]) {
        const { err, writes } = await vmap(ADD, { before: ({ path }) => (path === '/api/changes' ? { type: 'application/json', ...answer } : undefined) });
        expect(writes, String(answer.status)).toHaveLength(1);
        expect(err, String(answer.status)).not.toContain('may have been made');
      }
    });
  });
  test('a write whose answer is lost says that it may have been made', async () => {
    for (const args of [['set', 'vendor', 'parentco', 'category=x', ...WHY], ['add', 'vendor', 'name=x', 'category=x', ...WHY]]) {
      const { code, err } = await vmap(args, { before: ({ path }) => (path === '/api/changes' ? { status: 502, type: 'text/html', text: '' } : undefined) });
      expect(code, args[0]).toBe(6);
      expect(err, args[0]).toContain('The change may have been made. Check before you try again.\n');
    }
  });
});

describe('arguments', () => {
  test.each<[string, string[], RegExp]>([
    ['nothing', [], /vmap find TEXT/], ['an unknown command', ['ZZZ'], /not a command/], ['an unknown option', ['find', 'x', '--ZZZ=1'], /option/], ['a token as an option', ['find', 'x', '--client-secret', 'ZZZ'], /option/],
    ['a short option', ['find', '-ZZZ'], /option/], ['too much text', ['find', 'a', 'ZZZ'], /vmap find TEXT/], ['too little', ['show', 'vendor'], /vmap show ENTITY ID/], ['an option without its value', ['set', 'vendor', 'parentco', 'category=x', '--reason'], /--reason needs a value/],
    ['an option in place of a value', ['apply', '--file', '--yes'], /--file needs a value/], ['an option twice', ['apply', '--file', 'a', '--file', 'ZZZ'], /--file once/], ['a value for a flag', ['backup', '--out', 'a', '--with-credentials=ZZZ'], /--with-credentials takes no value/],
    ['no file', ['apply'], /--file/], ['no output', ['backup'], /--out/], ['--json on a write', ['add', 'vendor', '--json'], /option/],
  ])('%s: 2, in a few words, and nothing is sent', async (_, args, message) => {
    const { code, err, sent, out } = await vmap(args);
    expect(code).toBe(2);
    expect(err).toMatch(message);
    expect(err).not.toContain('ZZZ');
    expect(out).toBe('');
    expect(sent).toEqual([]);
  });
  test('--reason=TEXT and -- let a value start with a hyphen', async () => {
    await ok(['set', 'vendor', 'parentco', 'category=x', '--reason=--yes']);
    expect((await latest('vendor', 'parentco')).reason).toBe('--yes');
    expect((await ok(['find', '--', '--json'])).out).toBe('No vendor or system matches.\n');
  });

  const names = ['find', 'show', 'history', 'set', 'add', 'archive', 'restore', 'count', 'observe', 'apply', 'backup'];
  test('--help lists every command, the settings and the exit codes', async () => {
    for (const args of [['--help'], ['help'], ['-h']]) {
      const { out, sent } = await ok(args);
      for (const text of [...names.map((name) => `vmap ${name}`), 'VMAP_URL', 'VMAP_CLIENT_ID', 'VMAP_CLIENT_SECRET', 'https://localhost:8788']) expect(out, text).toContain(text);
      for (const code of [0, 1, 2, 3, 4, 5, 6, 7, 8]) expect(out, `code ${code}`).toMatch(new RegExp(`^  ${code}  \\S`, 'm'));
      expect(sent).toEqual([]);
    }
  });
  test.each(names)('%s --help', async (name) => {
    const { out, sent } = await ok([name, '--help']);
    expect(out).toContain(`vmap ${name}`);
    expect(sent).toEqual([]);
  });
  test('help says what is easy to get wrong', async () => {
    const help = async (name: string) => (await ok([name, '--help'])).out;
    expect(await help('set'), 'clear').toContain(':=null');
    expect(await help('set'), 'literal @').toContain(`:='"@`);
    expect(await help('set'), 'fields').toMatch(/connection: .*accessLevel/);
    expect(await help('observe'), 'time').toMatch(/observedAt.*time of the reading/s);
    expect(await help('apply'), 'format').toContain('"action": "set"');
    for (const text of ['--yes CODE', 'two files', 'new preview', 'all the values of another', 'with vmap add']) expect(await help('apply'), text).toContain(text);
    expect(await help('backup'), 'free text').toMatch(/kept\s+as\s+written[^]*two\s+lines/);
    expect(await help('backup'), 'restore').toContain('README.md');
  });
});
