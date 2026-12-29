import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { ChangeRequest } from '../../src/shared/api.ts';
import { type Page, json, open } from './open.tsx';
import { topMap } from './top-map.ts';

const show = (more: Parameters<typeof open>[1] = {}) => open('/top', { '/api/map': () => json(topMap()), ...more });
const sent = (page: Page) => page.server.requests.filter(({ path }) => path === '/api/changes').map(({ body }) => body as ChangeRequest);
const namesIn = (list: HTMLElement) => within(list).getAllByRole('button').filter((button) => button.hasAttribute('aria-expanded')).map((button) => button.querySelector('b')!.textContent);
const top = () => screen.findByRole('list', { name: 'Top 10 vendors' });
const row = (name: string) => screen.getByText(name, { selector: 'button b' }).closest('li')!;

describe('Top vendors', () => {
  test('lists what is put at the top, then the points, and what is kept out under it', async () => {
    show();
    expect(namesIn(await top())).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(namesIn(screen.getByRole('list', { name: 'Kept out by you' }))).toEqual(['Delta']);
    expect(within(row('Gamma')).getByText('“We bill with it.”')).toBeTruthy();
    expect(within(row('Gamma')).getByText(/By points it is number \d of 4\.$/)).toBeTruthy();
    expect(within(row('Alpha')).getByText('If it is down: work stops. Phones')).toBeTruthy();
    expect(within(row('Beta')).getByText('If it is down: not confirmed')).toBeTruthy();
    expect(row('Alpha').textContent).toContain('Whose data: not confirmed');
  });
  test('a selected vendor says what gives its points, what is not confirmed, and who can do what', async () => {
    const page = show();
    await top();
    await page.user.click(within(row('Beta')).getByRole('button'));
    const beta = row('Beta');
    expect(within(beta).getByRole('heading', { name: 'Why it is here: 4 of 12' })).toBeTruthy();
    expect(within(beta).getByText('Not confirmed: whether it holds data')).toBeTruthy();
    expect(within(beta).getByText('2 vendors')).toBeTruthy();
    expect(within(beta).getByText('Data moves from Alpha.')).toBeTruthy();
    for (const place of [beta, row('Alpha')]) expect(place.textContent).toContain('Alpha can do almost anything in Beta Desk.');
    await page.user.click(within(beta).getAllByRole('button')[0]!);
    expect(row('Alpha').textContent, 'only while the other is selected').not.toContain('can do almost anything');
  });
  test('a call needs a reason, is saved on the vendor, and can be undone', async () => {
    const page = show();
    await top();
    await page.user.click(within(row('Alpha')).getByRole('button'));
    await page.user.click(screen.getByRole('radio', { name: 'Keep out of the list' }));
    await page.user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(screen.getByText('Say why.')).toBeTruthy();
    expect(sent(page)).toEqual([]);
    await page.user.type(screen.getByLabelText('Why'), 'Replaced soon');
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'alpha', version: 2 });
    await page.user.click(screen.getByRole('button', { name: /^Save/ }));
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(sent(page)[0]).toMatchObject({ entity: 'vendor', id: 'alpha', version: 1, patch: { topCall: 'out', topReason: 'Replaced soon' }, reason: 'Top vendors: Keep out of the list. Replaced soon' });
    await waitFor(() => expect(namesIn(screen.getByRole('list', { name: 'Kept out by you' }))).toContain('Alpha'));
    page.server.answers['/api/changes'] = () => json({ ok: true, id: 'alpha', version: 3 });
    await page.user.click(undo);
    await screen.findByText('Undone. The points decide about Alpha.');
    expect(sent(page)[1]).toMatchObject({ version: 2, patch: { topCall: 'points', topReason: null } });
  });
  test('letting the points decide needs no reason, and clears the old one', async () => {
    const page = show();
    await top();
    await page.user.click(within(row('Gamma')).getByRole('button'));
    await page.user.click(screen.getByRole('radio', { name: 'Let the points decide' }));
    expect(screen.queryByLabelText('Why')).toBeNull();
    await page.user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(sent(page)[0]).toMatchObject({ patch: { topCall: 'points', topReason: null } }));
  });
  test('what was typed stays if the change is refused', async () => {
    const page = show({ '/api/changes': () => json({ ok: false, error: 'invalid', errors: [{ field: 'topReason', message: 'This looks like a password.' }] }, 400) });
    await top();
    await page.user.click(within(row('Alpha')).getByRole('button'));
    await page.user.click(screen.getByRole('radio', { name: 'Always at the top' }));
    await page.user.type(screen.getByLabelText('Why'), 'My reason');
    await page.user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(await screen.findByText('This looks like a password.')).toBeTruthy();
    expect((screen.getByLabelText('Why') as HTMLInputElement).value).toBe('My reason');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});
