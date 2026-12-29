import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type Backup, type Inventory, backupToSql, toRows, toSql } from '../src/shared/inventory.ts';

const USAGE = `Reads JSON on standard input and prints SQL for an empty database.
Usage:
  node tools/import.ts --org ID=NAME [--org ID=NAME ...] < inventory.json > import.sql
  node tools/import.ts < backup.json > restore.sql
The inventory belongs to the first --org.
Then run: pnpm wrangler d1 execute DB --local --file import.sql
After a restore, close or reload every open tab of the app.
"NOT NULL constraint failed: org.id" means the database already has records. Nothing was changed.`;

function main(): string[] {
  const orgs = readOrgs();
  const source = readFileSync(0);
  const input = parse(source);
  if (typeof input === 'object' && input !== null && 'format' in input) {
    if (orgs.length) throw new Error('Leave out --org. A backup has its own companies.');
    const sql = backupToSql(input as Backup);
    // A tab can hold a newer version of a record than the backup. Once later edits reach that number, a save from it would replace them without a conflict.
    console.error('After the restore, close or reload every open tab of the app. An old tab could replace newer data.');
    if ('incomplete' in input) console.error('This backup is incomplete: it was made without password manager details. The restored map will not have them.');
    return sql;
  }
  if (!orgs[0]) throw new Error(`An inventory needs --org.\n${USAGE}`);
  const inventory = input as Inventory;
  const rows = toRows(inventory, orgs[0].id);
  return toSql(rows, {
    importedAt: new Date().toISOString(), collected: inventory.meta.collected,
    sourceSha256: createHash('sha256').update(source).digest('hex'), meta: inventory.meta, orgs,
  });
}

function readOrgs(): { id: string; name: string }[] {
  let given: string[];
  try {
    given = parseArgs({ options: { org: { type: 'string', multiple: true } } }).values.org ?? [];
  } catch {
    throw new Error(USAGE); // parseArgs would repeat what was typed
  }
  const orgs = given.map((text) => {
    const [, id, name] = /^([\w.-]+)=(.*\S.*)$/.exec(text) ?? [];
    if (!id || !name) throw new Error('Write --org as ID=NAME. An ID has only letters, digits, dots, hyphens and underscores.');
    return { id, name };
  });
  if (new Set(orgs.map((org) => org.id)).size < orgs.length) throw new Error('Two --org options have the same ID.');
  return orgs;
}

function parse(source: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source));
  } catch {
    throw new Error('Standard input is not valid JSON.'); // JSON.parse would repeat part of the input
  }
}

try {
  process.stdout.write(main().map((sql) => `${sql};\n`).join(''));
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
