import { env } from 'cloudflare:workers';
import { expect, test, vi } from 'vitest';
// @ts-expect-error Vite gives the text of the file. No type says so.
import text from '../docs/guide-a-person.md?raw';
import { type Outside, run } from '../cli/commands.ts';
import * as values from '../src/shared/values.ts';
import { ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';

const guide = text as string;

// An agent copies what this guide shows, so the three rounds and the reading run here as they are written, on a map with an organization and nothing else.

const json = { 'content-type': 'application/json', origin: ORIGIN };
async function vmap(args: string[], file?: string) {
  let out = '';
  const outside: Outside = {
    async request(method, path, body) {
      const response = await call(path, 'agent', { method, ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });
      return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() };
    },
    read: async () => file!,
    create: () => { throw new Error('Not used'); },
    seal: async (text) => String(text.length),
    isRead: async () => true,
    out: (text) => { out += text; }, err: (text) => { out += text; },
  };
  return { code: await run(args, outside), out };
}

test('the rounds in docs/guide-a-person.md make a map', async () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await resetDatabase();
  await env.DB.prepare("INSERT INTO org (id, name) VALUES ('example-org', 'Example')").run();
  const rounds = [...guide.matchAll(/^```json\n([\s\S]*?)^```/gm)].map(([, block]) => block!);
  const reading = rounds.pop()!;
  expect(rounds).toHaveLength(3);
  const ids: Record<string, string> = { ORG_ID: 'example-org' };
  for (const [i, round] of rounds.entries()) {
    const file = round.replace(/\b[A-Z]+(?:_[A-Z]+)*_ID\b/g, (name) => ids[name] ?? expect.fail(`round ${i + 1} needs ${name}`));
    const preview = await vmap(['apply', '--file', 'round.json'], file);
    expect(preview.code, preview.out).toBe(7);
    const made = await vmap(['apply', '--file', 'round.json', '--yes', /--yes (\w+)/.exec(preview.out)![1]!], file);
    expect(made.code, made.out).toBe(0);
    for (const table of ['vendor', 'system']) {
      for (const { id, name } of (await env.DB.prepare(`SELECT id, name FROM ${table}`).all<{ id: string; name: string }>()).results) ids[`${name.toUpperCase().replaceAll(' ', '_')}_ID`] = id;
    }
  }
  const { out } = await vmap(['find', 'Example Desk']);
  for (const part of ['connection ', '"Ticket attachments", access write', 'data_item ', '"Tickets"', 'vendor_use ']) expect(out).toContain(part);

  const { id } = (await env.DB.prepare('SELECT id FROM connection').first<{ id: string }>())!;
  const sent = await vmap(['observe', '--file', 'reading.json'], reading.replaceAll('CONNECTION_ID', id));
  expect(sent.code, sent.out).toBe(0);
  const record = await vmap(['show', 'connection', id]);
  expect(record.out).toContain('Apps page of Shared Files');
  expect(await env.DB.prepare('SELECT access_level, version FROM connection').first(), 'a reading changes no answer').toEqual({ access_level: 'write', version: 1 });
});

test('the guide names every choice that an agent has to make, and no other', () => {
  const row = (field: string) => [...guide.split('\n').find((line) => line.startsWith(`| \`${field}\` |`))!.split('|')[2]!.matchAll(/`([\w-]+)`/g)].map(([, value]) => value);
  expect(new Set([...row('accessLevel'), 'unknown'])).toEqual(new Set(values.ACCESS_LEVELS));
  expect(new Set(row('flow'))).toEqual(new Set(values.FLOWS));
  expect(new Set(row('sensitivity'))).toEqual(new Set(values.SENSITIVITIES));
  expect(new Set(row('about'))).toEqual(new Set(values.SUBJECTS));
});
