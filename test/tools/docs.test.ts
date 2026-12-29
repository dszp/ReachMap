import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { MIGRATIONS } from './migrations.ts';

test('SECURITY.md lists every route', () => {
  const source = readdirSync('src/server').filter((name) => name.endsWith('.ts') && name !== 'client.gen.ts').map((name) => readFileSync(`src/server/${name}`, 'utf8')).join('\n');
  const routes = [...source.matchAll(/\{ method: '([A-Z]+)', pattern: '([^']+)'/g)].map(([, method, pattern]) => `\`${method} ${pattern}\``);
  expect(routes.length).toBeGreaterThan(10);
  const listed = [...readFileSync('SECURITY.md', 'utf8').matchAll(/^\| (`[A-Z]+ \/api\/[^`]+`) \|/gm)].map(([, route]) => route);
  expect(listed.toSorted()).toEqual(routes.toSorted());
});

test('the files that README.md and SECURITY.md name exist', () => {
  for (const [file, few] of [['README.md', 5], ['SECURITY.md', 5], ['AGENTS.md', 0]] as const) {
    const names = [...readFileSync(file, 'utf8').matchAll(/`((?:src|test|cli|tools|migrations|e2e)\/[\w./$-]+\.\w+)`/g)].map(([, name]) => name!);
    expect(names.length, file).toBeGreaterThan(few);
    for (const name of names) expect(() => readFileSync(name), `${file}: ${name}`).not.toThrow();
  }
});

test('every link between the documents leads somewhere', () => {
  const files = ['README.md', 'SECURITY.md', 'AGENTS.md', ...readdirSync('docs').filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];
  // As GitHub makes the address of a heading.
  const anchors = (file: string) => [...readFileSync(file, 'utf8').replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#+ (.+)$/gm)].map(([, text]) => text!.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));
  const broken = files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]+))?\)/g)].filter(([, path, anchor]) => {
    const target = path ? join(dirname(file), path) : file;
    return !existsSync(target) || (anchor !== undefined && !anchors(target).includes(anchor));
  }).map(([link]) => `${file}: ${link}`));
  expect(broken).toEqual([]);
});

test('the queries in SECURITY.md find everything that the agent did since a time', () => {
  const text = readFileSync('SECURITY.md', 'utf8');
  const queries = [...text.matchAll(/--command "([^"]+)"|```sql\n([^`]+)```/g)].flatMap(([, command, block]) => (command ?? block)!.split(';')).map((query) => query.trim()).filter(Boolean);
  const db = new DatabaseSync(':memory:');
  db.exec(`${MIGRATIONS}
    INSERT INTO org (id, name) VALUES ('example-org', 'Example');
    INSERT INTO system (id, name) VALUES ('desk', 'Desk');
    INSERT INTO data_item (id, org_id, system_id, data_type, sensitivity) VALUES ('tickets', 'example-org', 'desk', 'tickets', 'internal');`);
  // 60 of each since the time in the queries, more than a page of them, and one from before it. A person did as much.
  for (const [actor, kind, method] of [['agent', 'agent', 'token'], ['alex@example.com', 'person', 'main']] as const) {
    for (let i = 0; i <= 60; i++) {
      const at = i ? `2026-01-02T00:${String(i - 1).padStart(2, '0')}:00.000Z` : '2026-01-01T23:59:59.999Z';
      const [id, version] = [`${kind}-${i}`, 2];
      db.prepare('INSERT INTO access_event (at, actor, method, action, entity, entity_id) VALUES (?, ?, ?, ?, ?, ?)').run(at, actor, method, 'sensitive', 'vendor_use', id);
      db.prepare('INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('system', id, version, 'edit', actor, kind, 'Checked', at);
      db.prepare('INSERT INTO data_count (data_item_id, count, counted_on, source, kind, actor, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('tickets', i, '2026-01-01', 'demo', kind === 'agent' && i % 2 ? 'source' : kind, actor, at);
      db.prepare('INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('system', id, 'name', 'demo', 'x', '2026-01-01T00:00:00.000Z', actor, at);
    }
  }
  const found = queries.map((query) => [/ FROM (\w+)/.exec(query)![1], query.includes(' WHERE '), db.prepare(query).all().length]);
  expect(found).toEqual([
    ['access_event', true, 60], ['change_set', true, 60], ['observation', true, 60], ['data_count', true, 60],
    ...['access_event', 'change_set', 'change_field', 'observation', 'data_count'].map((table) => [table, false, table === 'change_field' ? 0 : 122]),
  ]);
});
