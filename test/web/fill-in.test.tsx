import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { ChangeRequest, MapAnswer } from '../../src/shared/api.ts';
import { recordErrors } from '../../src/shared/model.ts';
import { QUESTION_KINDS, type QuestionData, answerPatch, questionsOf } from '../../src/shared/questions.ts';
import { reachesOf } from '../../src/shared/reach.ts';
import { FACTS_OF } from '../fixture.ts';
import { type Page, json, mapAnswer, open } from './open.tsx';

const toData = (map: MapAnswer): QuestionData => ({ ...map, reachOf: reachesOf(map, new Set()) });
const WHO = { by: 'alex@example.com', day: '2 Jan 2026' };
const ask = (map: MapAnswer) => questionsOf(toData(map));
const mapWith = (change: (map: MapAnswer) => void) => { const map = mapAnswer(); change(map); return map; };
const vendor = (map: MapAnswer, id: string) => map.vendors.find((v) => v.id === id)!;

describe('the questions', () => {
  test('there is one for each fact that nobody answered, and none for a recorded no', () => {
    const kinds = (map: MapAnswer) => ask(map).filter(({ vendor: about, entity }) => about?.id === 'parentco' && entity === 'vendor').map(({ kind }) => kind);
    expect(kinds(mapAnswer())).toEqual(['internal', 'soldToClients', 'clientsUse', 'canAccess']);
    const answered = mapWith((map) => Object.assign(vendor(map, 'parentco'), FACTS_OF.clients, { canAccess: 'no', accessEvidence: 'Asked on 2026-01-02' }));
    expect(kinds(answered)).toEqual([]);
  });
  test('pages and contacts are asked only for what we use or sell, and not if someone found none', () => {
    const ours = mapWith((map) => Object.assign(vendor(map, 'parentco'), FACTS_OF.internal));
    const contacts = (map: MapAnswer) => ask(map).filter(({ kind }) => ['statusPages', 'securityContact', 'hasContract'].includes(kind)).map(({ id }) => id);
    expect(contacts(mapAnswer())).toEqual([]);
    expect(contacts(ours)).toEqual(['vendor_use/example-org:parentco/hasContract', 'vendor/parentco/statusPages', 'vendor/parentco/securityContact']);
    vendor(ours, 'parentco').noStatusPage = 'Asked on 2026-01-02';
    expect(contacts(ours)).not.toContain('vendor/parentco/statusPages');
  });
  test('what we use or sell comes first, then the most sensitive, clients-only last, and what was put off after all', () => {
    const map = mapWith((m) => { Object.assign(vendor(m, 'level-read'), FACTS_OF.internal); Object.assign(vendor(m, 'awkward'), FACTS_OF.clients); });
    const order = () => [...new Set(ask(map).map((q) => q.vendor?.id))];
    expect(order()[0]).toBe('level-read');
    expect(order().at(-1)).toBe('awkward');
    expect(order()[1], 'it holds confidential data').toBe('parentco');
    vendor(map, 'level-read').holdsEvidence = 'Not sure yet. alex@example.com, 2 Jan 2026';
    expect(ask(map).at(-1)!.id).toBe('vendor/level-read/holdsData');
  });
  test('a report of a source is a suggestion, and changes nothing by itself', () => {
    const map = mapWith((m) => { m.reports = [{ entity: 'vendor', entityId: 'awkward', field: 'holdsData', source: 'demo-pull', value: 'yes', observedAt: '2026-01-03T06:00:00Z' }]; });
    const question = ask(map).find(({ id }) => id === 'vendor/awkward/holdsData')!;
    expect(question.suggestion).toEqual({ label: 'Yes', why: 'demo-pull reported it on 3 Jan 2026.' });
    expect(question.evidence).toContain('demo-pull reported: Yes, on 3 Jan 2026');
  });
  test('a source that found no page is a suggestion to say no', () => {
    const map = mapWith((m) => {
      Object.assign(vendor(m, 'parentco'), FACTS_OF.internal);
      m.reports = [{ entity: 'vendor', entityId: 'parentco', field: 'noStatusPage', source: 'vendor-pages', value: 'None found on its site', observedAt: '2026-01-03T06:00:00Z' }];
    });
    const question = ask(map).find(({ id }) => id === 'vendor/parentco/statusPages')!;
    expect(question.suggestion?.label).toBe('No');
    expect(question.evidence).toContain('vendor-pages reported: None found on its site, on 3 Jan 2026');
  });
  test('every answer to every question is one that the server accepts, with who gave it and when', () => {
    const map = mapWith((m) => {
      m.vendors.push({ ...vendor(m, 'parentco'), id: 'lone', name: 'Lone' });
      for (const v of m.vendors) if (v.id !== 'awkward') v.internal = 'yes';
      m.connections.find(({ id }) => id === 'mail-read')!.accessBy = 'unknown';
    });
    const all = ask(map);
    expect(Object.keys(QUESTION_KINDS).filter((kind) => !all.some((question) => question.kind === kind)), 'kinds that this test leaves out').toEqual([]);
    for (const question of all) {
      for (const option of question.options) {
        const patch = answerPatch(question, { option }, { note: 'A note', ...WHO })!;
        expect(String(patch[question.evidenceField]), question.id).toMatch(/Answered\. alex@example\.com, 2 Jan 2026.*A note$/);
        expect(recordErrors(question.entity, { ...question.record, ...patch }), `${question.id}: ${option.label}`).toEqual([]);
      }
    }
  });
  test('what stops if it is down is asked only for what we use or sell, before contracts and pages', () => {
    const map = mapWith((m) => { Object.assign(vendor(m, 'parentco'), FACTS_OF.internal); Object.assign(vendor(m, 'awkward'), FACTS_OF.clients); });
    expect(ask(map).filter(({ kind }) => kind === 'ifDown').map(({ id }) => id)).toEqual(['vendor/parentco/ifDown']);
    const kinds = ask(map).filter((q) => q.vendor?.id === 'parentco').map(({ kind }) => kind);
    expect(kinds.indexOf('ifDown')).toBeLessThan(kinds.indexOf('hasContract'));
  });
  test('what stops goes with the answer, and with “Nothing stops” the server refuses it', () => {
    const question = ask(mapWith((m) => Object.assign(vendor(m, 'parentco'), FACTS_OF.internal))).find(({ kind }) => kind === 'ifDown')!;
    const patchOf = (i: number, details: string) => answerPatch(question, { option: question.options[i]! }, { note: '', details, ...WHO })!;
    expect(patchOf(0, ' Phones ')).toMatchObject({ ifDown: 'stops', whatStops: 'Phones' });
    expect(patchOf(2, '')).toMatchObject({ ifDown: 'nothing', whatStops: null });
    expect(recordErrors('vendor', { ...question.record, ...patchOf(2, 'Phones') }).map(({ field }) => field)).toContain('whatStops');
    expect(answerPatch(question, 'not-sure', { note: '', details: 'Phones', ...WHO })).toMatchObject({ whatStops: 'Phones', ifDownEvidence: expect.stringContaining('Not sure yet.') });
  });
  test('not sure stays unknown, keeps a note, and does not pile up', () => {
    const question = ask(mapAnswer()).find(({ id }) => id === 'vendor/parentco/internal')!;
    const first = answerPatch(question, 'not-sure', { note: '', ...WHO })!;
    expect(first).toEqual({ internalEvidence: 'Not sure yet. alex@example.com, 2 Jan 2026' });
    const again = { ...question, record: { ...question.record, ...first } as typeof question.record };
    expect(answerPatch(again, 'not-sure', { note: 'Ask Sam', ...WHO })).toEqual({ internalEvidence: 'Not sure yet. alex@example.com, 2 Jan 2026. Ask Sam' });
  });
});

describe('the page', () => {
  const sent = (page: Page) => page.server.requests.filter(({ path }) => path === '/api/changes').map(({ body }) => body as ChangeRequest);
  const question = async () => (await screen.findByRole('heading', { level: 2 })).textContent!;
  const left = () => Number(/^(\d+) questions? left/.exec(screen.getByText(/questions? left/).textContent!)![1]);
  const only = async (page: Page, kind: string, name: string) => {
    await page.user.selectOptions(await screen.findByLabelText('Question'), kind);
    await page.user.selectOptions(screen.getByLabelText('Vendor'), name);
  };
  test('asks one question, saves the answer with who and when, goes on, and can undo it', async () => {
    const page = open('/fill-in');
    await only(page, 'We use it', 'ParentCo');
    expect(await question()).toBe('Do we use ParentCo ourselves?');
    expect(left()).toBe(1);
    await page.user.type(screen.getByLabelText('Note (optional)'), 'Replaced last year');
    await page.user.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() => expect(screen.getByText('No question matches these filters.')).toBeTruthy());
    expect(sent(page)[0]).toMatchObject({ entity: 'vendor', id: 'parentco', version: 1, patch: { internal: 'no', internalEvidence: expect.stringMatching(/^Answered\. alex@example\.com, \d+ \w+ \d{4}\. Replaced last year$/) }, reason: 'To fill in: Do we use ParentCo ourselves?' });
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 3 });
    await page.user.click(screen.getByRole('button', { name: 'Undo the last answer' }));
    await waitFor(async () => expect(await question()).toBe('Do we use ParentCo ourselves?'));
    expect(sent(page)[1]).toMatchObject({ id: 'parentco', version: 2, patch: { internal: 'unknown', internalEvidence: null } });
    expect(screen.queryByRole('button', { name: 'Undo the last answer' })).toBeNull();
  });
  test('not sure yet moves the question to the end', async () => {
    const page = open('/fill-in');
    await page.user.selectOptions(await screen.findByLabelText('Vendor'), 'ParentCo');
    const [first, before] = [await question(), left()];
    await page.user.click(screen.getByRole('button', { name: 'Not sure yet' }));
    await waitFor(async () => expect(await question()).not.toBe(first));
    expect(left(), 'it still counts').toBe(before);
    expect(document.activeElement, 'the focus is on the next one').toBe(screen.getByRole('heading', { level: 2 }));
  });
  test('an address is typed, checked, and stored as such', async () => {
    const page = open('/fill-in', { '/api/map': () => json(mapWith((map) => Object.assign(vendor(map, 'parentco'), FACTS_OF.internal))) });
    await only(page, 'Status page', 'ParentCo');
    await page.user.click(await screen.findByRole('button', { name: 'Yes' }));
    await page.user.type(screen.getByLabelText('Address of the status page'), 'https://status.example.com/');
    await page.user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent(page)[0]).toMatchObject({ patch: { statusPages: ['https://status.example.com/'] } }));
  });
  test('asks what stops if a vendor is down, and undo takes back both the answer and the text', async () => {
    const page = open('/fill-in', { '/api/map': () => json(mapWith((map) => Object.assign(vendor(map, 'parentco'), FACTS_OF.internal))) });
    await only(page, 'If it is down', 'ParentCo');
    expect(await question()).toBe('What happens to our work if ParentCo is down?');
    await page.user.type(screen.getByLabelText('What stops (optional)'), 'Phones');
    await page.user.click(screen.getByRole('button', { name: 'Work stops' }));
    await waitFor(() => expect(sent(page)[0]).toMatchObject({ patch: { ifDown: 'stops', whatStops: 'Phones' } }));
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'parentco', version: 3 });
    await page.user.click(await screen.findByRole('button', { name: 'Undo the last answer' }));
    await waitFor(() => expect(sent(page)[1]).toMatchObject({ version: 2, patch: { ifDown: 'unknown', whatStops: null, ifDownEvidence: null } }));
  });
  test('nothing is lost if the change is refused', async () => {
    const page = open('/fill-in', { '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'internalEvidence', message: 'This looks like a password.' }] }, 400) });
    await only(page, 'We use it', 'ParentCo');
    await page.user.type(await screen.findByLabelText('Note (optional)'), 'My note');
    await page.user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(await screen.findByText('This looks like a password.')).toBeTruthy();
    expect((screen.getByLabelText('Note (optional)') as HTMLInputElement).value).toBe('My note');
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Undo the last answer' })).toBeNull();
  });
});
