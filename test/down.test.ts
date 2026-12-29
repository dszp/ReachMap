import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChangeResult, HistoryAnswer, MapAnswer } from '../src/shared/api.ts';
import { type Inventory, backupQueries, backupToSql, toBackup, toInventory, toRows } from '../src/shared/inventory.ts';
import { recordErrors } from '../src/shared/model.ts';
import { ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';
import { inventory, seed } from './fixture.ts';

// What stops if a vendor is down, and its place in Top vendors: what the server takes, and what a backup keeps.

const ANSWER = { ifDown: 'stops', whatStops: 'Phones', ifDownEvidence: 'Asked on 2026-01-02' };
const CALL = { topCall: 'top', topReason: 'We bill with it.' };

beforeEach(async () => {
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await seed(env.DB);
});
const get = async <T>(path: string) => (await call(path, 'main')).json<T>();
const edit = async (patch: object, version = 1) =>
  (await call('/api/changes', 'main', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ entity: 'vendor', id: 'parentco', version, patch }) })).json<ChangeResult>();
const parentco = async () => (await get<MapAnswer>('/api/map')).vendors.find(({ id }) => id === 'parentco');
const readAll = async () => toBackup((await env.DB.batch<Record<string, unknown>>(backupQueries.map((q) => env.DB.prepare(q)))).map((r) => r.results));

describe('the rules', () => {
  test.each<[string, Record<string, unknown>, string[]]>([
    ['nothing at all', {}, []], ['work stops, without evidence', { ifDown: 'stops' }, []], ['what stops, with no answer yet', { ifDown: 'unknown', whatStops: 'Phones' }, []],
    ['nothing stops, without evidence', { ifDown: 'nothing' }, ['ifDownEvidence']], ['nothing stops, with evidence', { ifDown: 'nothing', ifDownEvidence: 'Asked' }, []],
    ['nothing stops, and what stops', { ifDown: 'nothing', ifDownEvidence: 'Asked', whatStops: 'Phones' }, ['whatStops']],
    ['the points decide, without a reason', { topCall: 'points' }, []], ['at the top, without a reason', { topCall: 'top' }, ['topReason']], ['kept out, without a reason', { topCall: 'out', topReason: '' }, ['topReason']],
    ['kept out, with a reason', { topCall: 'out', topReason: 'Replaced in March' }, []],
  ])('%s', (_, record, wrong) => expect(recordErrors('vendor', record).map(({ field }) => field)).toEqual(wrong));
  test('the server checks the whole record, not only what was sent', async () => {
    expect(await edit({ ifDown: 'nothing' })).toMatchObject({ ok: false, errors: [{ field: 'ifDownEvidence', message: 'Say who or what shows that the answer is “Nothing stops”, and the date.' }] });
    expect(await edit({ topCall: 'top' })).toMatchObject({ ok: false, errors: [{ field: 'topReason' }] });
    expect(await edit(CALL)).toMatchObject({ ok: true });
    expect(await edit({ topReason: null }, 2)).toMatchObject({ ok: false, errors: [{ field: 'topReason' }] });
    expect(await edit({ topCall: 'points', topReason: null }, 2)).toMatchObject({ ok: true });
  });
});

describe('storing', () => {
  test('nothing is known until someone answers, and history has who said what', async () => {
    expect(await parentco()).toMatchObject({ ifDown: 'unknown', whatStops: null, ifDownEvidence: null, topCall: 'points', topReason: null });
    expect(await edit({ ...ANSWER, ...CALL })).toMatchObject({ ok: true });
    expect(await parentco()).toMatchObject({ ...ANSWER, ...CALL });
    const [change] = (await get<HistoryAnswer>('/api/history/vendor/parentco')).changes;
    expect(change).toMatchObject({ actor: 'a@example.com', kind: 'person' });
    expect(change!.fields).toEqual(expect.arrayContaining([{ field: 'ifDown', old: 'unknown', new: 'stops' }, { field: 'topCall', old: 'points', new: 'top' }, { field: 'topReason', old: null, new: 'We bill with it.' }]));
  });
  test('a backup restores them, with their history', async () => {
    await edit({ ...ANSWER, ...CALL });
    const backup = await readAll();
    await resetDatabase();
    await env.DB.batch(backupToSql(backup).map((q) => env.DB.prepare(q)));
    expect(await readAll()).toEqual(backup);
    expect(await parentco()).toMatchObject({ ...ANSWER, ...CALL });
  });
  test('an inventory file has them only where something is recorded', () => {
    const more = { if_down: { value: 'slows', what_stops: 'Billing', evidence: 'Asked' }, top_call: { value: 'out', reason: 'Replaced' } };
    const full = { ...inventory, vendors: inventory.vendors.map((v) => (v.id === 'parentco' ? { ...v, ...more } : v)) } as Inventory;
    const rows = toRows(full);
    expect(rows.vendor.find(({ id }) => id === 'parentco')).toMatchObject({ ifDown: 'slows', whatStops: 'Billing', ifDownEvidence: 'Asked', topCall: 'out', topReason: 'Replaced' });
    expect(toInventory(rows)).toEqual(full);
    expect(JSON.stringify(toInventory(toRows(inventory)))).not.toMatch(/if_down|top_call/);
  });
});
