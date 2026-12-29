import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { DEMO_PAGES } from '../../demo/pages.ts';
import { ENTITIES, columns } from '../../src/shared/model.ts';
import { GROUPS, type Facts, groupOf } from '../../src/shared/relationship.ts';
import { ACCESS_ANSWERS, ACCESS_ENDS, ACCESS_LEVELS, ANSWERS, FLOWS, IF_DOWN, SENSITIVITIES, STATUSES, SUBJECTS, TOP_CALLS, defaultOf } from '../../src/shared/values.ts';
import { demoBackup, demoSql, readDemo } from '../../tools/demo.ts';
import { MIGRATIONS, createDatabase } from '../../tools/local-db.ts';

const demo = readDemo();
const { rows } = demoBackup(demo);
const valuesOf = (entity: (typeof ENTITIES)[number], column: string) => (rows[entity] as Record<string, unknown>[]).map((row) => row[column]);

test('the demo loads into an empty database, and is refused by one with records', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATIONS);
  const sql = `BEGIN;${demoSql()}COMMIT;`;
  db.exec(sql);
  for (const entity of ENTITIES) expect(db.prepare(`SELECT count(*) AS n FROM ${entity}`).get(), entity).toEqual({ n: rows[entity].length });
  expect(() => db.exec(sql)).toThrow('NOT NULL constraint failed: org.id');
});

test('a mistake in the demo is refused', () => {
  const wrong = structuredClone(demo);
  wrong.connections[0]!.accessLevel = 'everything';
  expect(() => demoSql(wrong)).toThrow('remote-computers');
  const extra = structuredClone(demo);
  extra.vendors[0]!.nickname = 'x';
  expect(() => demoSql(extra)).toThrow('microsoft');
});

test('it never touches a folder that has something in it, and has no option for a database at Cloudflare', () => {
  const folder = mkdtempSync(join(tmpdir(), 'reachmap-test-'));
  try {
    writeFileSync(join(folder, 'mine'), 'kept');
    expect(() => createDatabase(folder, demoSql())).toThrow('not empty');
    expect(readdirSync(folder)).toEqual(['mine']);
  } finally {
    rmSync(folder, { recursive: true });
  }
  const { status, stderr } = spawnSync(process.execPath, ['tools/demo.ts', '--remote'], { encoding: 'utf8' });
  expect(status).toBe(1);
  expect(stderr).toContain('Usage: pnpm demo');
});

// These fail when the app gets a new page, column or choice that the demo doesn't have yet.

test('every page of the app is in the demo, with a picture for a phone and a computer in the docs', () => {
  const routes = readdirSync('src/web/routes').filter((name) => name.endsWith('.tsx') && name !== '__root.tsx');
  expect([...new Set(DEMO_PAGES.map(({ route }) => route))].toSorted()).toEqual(routes.toSorted());
  const docs = readFileSync('docs/screenshots.md', 'utf8');
  const wanted = DEMO_PAGES.flatMap(({ name }) => [`${name}-desktop.png`, `${name}-phone.png`]).toSorted();
  expect(readdirSync('docs/screenshots').toSorted()).toEqual(wanted);
  expect([...docs.matchAll(/screenshots\/([\w-]+\.png)/g)].map(([, name]) => name).toSorted()).toEqual(wanted);
});

test('every column has a value somewhere', () => {
  // Links and references to 1Password: a made-up one would open nothing.
  const NOT_SHOWN = ['credential.link', 'credential.secretRef'];
  const isFilled = (column: string) => (value: unknown) => JSON.stringify(value) !== JSON.stringify(defaultOf(column));
  const missing = ENTITIES.flatMap((entity) => columns[entity].filter((column) => column !== 'archived' && !valuesOf(entity, column).some(isFilled(column))).map((column) => `${entity}.${column}`));
  expect(missing.toSorted()).toEqual(NOT_SHOWN.toSorted());
});

test.each([
  ['connection', 'accessLevel', ACCESS_LEVELS], ['connection', 'accessBy', ACCESS_ENDS], ['connection', 'flow', FLOWS], ['connection', 'status', STATUSES],
  ['vendor', 'internal', ANSWERS], ['vendor', 'soldToClients', ANSWERS], ['vendor', 'clientsUse', ANSWERS], ['vendor', 'ifDown', IF_DOWN], ['vendor', 'topCall', TOP_CALLS],
  ['vendor_use', 'hasContract', ANSWERS], ['data_item', 'sensitivity', SENSITIVITIES], ['data_item', 'about', SUBJECTS],
] as const)('%s.%s has every choice', (entity, column, choices) => {
  expect([...new Set(valuesOf(entity, column))].toSorted()).toEqual([...choices].toSorted());
});
test('there is a vendor in every group, and an answer of each kind that is recorded and not worked out', () => {
  expect([...new Set(rows.vendor.map((vendor) => groupOf(vendor as Facts)))].toSorted()).toEqual([...GROUPS].toSorted());
  const answers = (column: string) => new Set([...valuesOf('vendor', column), ...valuesOf('system', column)]);
  for (const column of ['isConnected', 'holdsData']) expect([...answers(column)].toSorted(), column).toEqual([...ANSWERS].toSorted());
  for (const answer of answers('canAccess')) expect(ACCESS_ANSWERS).toContain(answer);
});

test('only the invented vendor is shown with a breach, and every address is an example', () => {
  const breached = demo.vendors.filter((vendor) => /breach/i.test(JSON.stringify(vendor))).map(({ id }) => id);
  expect(breached).toEqual(['example-remote-tools']);
  expect(demo.notice).toContain('fictional');
  const text = JSON.stringify(demo);
  for (const [, host] of text.matchAll(/(?:https:\/\/|@)([\w.-]+)/g)) expect(host).toMatch(/(^|\.)example\.com$/);
  // A person reviewed these names. Ask before you add another real company.
  expect(demo.vendors.map(({ name }) => name).toSorted()).toEqual([
    'AWS', 'Acronis', 'Adobe', 'Barracuda', 'Cofense', 'ConnectWise', 'CrowdStrike', 'Dashlane', 'DocuSign', 'Dropbox', 'Example Remote Tools', 'HaloPSA', 'HubSpot', 'Kaseya', 'Microsoft', 'N-able', 'Okta',
    'Proofpoint', 'RingCentral', 'Salesforce', 'Slack', 'SonicWall', 'Sophos', 'Stripe', 'TD SYNNEX', 'Xero',
  ]);
});
