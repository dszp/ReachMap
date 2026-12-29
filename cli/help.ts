import { FULL_NAME } from '../src/shared/name.ts';
import { CLASSES, ENTITIES, type Entity, LISTS, columns, fields } from '../src/shared/model.ts';

const list = (names: string[], entity: Entity) => names.map((name) => ((CLASSES[entity].sensitive as readonly string[]).includes(name) ? `${name}*` : name)).join(', ');
const editable = ENTITIES.map((entity) => `  ${entity}: ${list(Object.keys(fields[entity].shape), entity)}`).join('\n');
const onlyOnAdd = ENTITIES.flatMap((entity) => {
  const names = columns[entity].filter((name) => !(name in fields[entity].shape) && !['id', 'version', 'archived'].includes(name));
  return names.length ? [`  ${entity}: ${list(names, entity)}`] : [];
}).join('\n');

const VALUES = `How to write a value:
  FIELD=TEXT      the text as it is. For ${LISTS.join(', ')} and priority, write JSON, such
                  as dataTypes='["tickets","contacts"]' or priority=2.
  FIELD=@FILE     the text in a file, without its last line break
  FIELD=-         the same from standard input, for one field only
  FIELD:=JSON     any JSON value:
                    owner:=null        clears a field
                    notes:='"@home"'   text that starts with @
                    notes:='"-"'       a single hyphen
  FIELD= sends empty text. Most text fields store it as not recorded. A date, a link or an ID
  refuses it, so clear those with :=null. Clear a list with [], as in statusPages='[]'.

Fields (* is sensitive: only @FILE, - or :=null, and shown as (hidden)):
${editable}`;

const REASON = '  --reason TEXT   why you make the change. The history shows it.';

/** The usage line of each command, and the rest of its help. */
export const COMMANDS: Record<string, { usage: string; summary: string; more: string }> = {
  find: {
    usage: 'vmap find TEXT [--json]', summary: 'Lists vendors and systems whose name matches, with IDs.',
    more: `Under each match are its connections, the vendor_use and data_item records that the other commands
need IDs for, and where to check: the web pages and contacts of the vendor. What a source says that
differs from the record is under it. Put text with spaces in quotes.`,
  },
  show: {
    usage: 'vmap show ENTITY ID [--sensitive] [--json]', summary: 'Shows one record, what sources say about it, and its counts.',
    more: `  --sensitive   also shows the credentials of a connection or a vendor_use, and a connection's
                credentialLocation. The server records each such request.

A credential has no page of its own. Show the connection or the vendor_use it belongs to.`,
  },
  history: { usage: 'vmap history ENTITY ID [--json]', summary: 'Shows who changed a record, when, why and how. The newest change is first.', more: 'Sensitive values are shown as (hidden).' },
  set: {
    usage: 'vmap set ENTITY ID FIELD=VALUE... --reason TEXT', summary: 'Changes fields of a record. Shows the old and new values, then saves.',
    more: `${REASON}

vmap sends only the fields that differ, and every sensitive field that you give. If someone else
changes the record in the meantime, nothing is saved.

${VALUES}`,
  },
  add: {
    usage: 'vmap add ENTITY FIELD=VALUE... --reason TEXT', summary: 'Adds a record and prints its new ID.',
    more: `${REASON}

${VALUES}

Fields that only a new record can set:
${onlyOnAdd}`,
  },
  archive: { usage: 'vmap archive ENTITY ID --reason TEXT', summary: 'Hides a record without deleting it.', more: `${REASON}\n\nArchive the records that refer to it first.` },
  restore: { usage: 'vmap restore ENTITY ID --reason TEXT', summary: 'Brings back an archived record.', more: REASON },
  count: {
    usage: 'vmap count DATA-ITEM-ID NUMBER --on DATE --source NAME [--automatic]', summary: 'Records how many there are of a data item.',
    more: `  --on DATE       the day of the count, as YYYY-MM-DD
  --source NAME   where the number comes from
  --automatic     a source reported the number. Leave it out if you counted.`,
  },
  observe: {
    usage: 'vmap observe --file FILE', summary: 'Records what a source says about fields. No record is changed.',
    more: `FILE is JSON, or - for standard input:
  { "source": "example-pull", "observedAt": "2026-01-02T03:04:05Z",
    "items": [{ "entity": "connection", "entityId": "example", "field": "status", "value": "enabled" }] }

observedAt is the time of the reading: when the source was read, not when you send the file. The
newest reading counts as current, so a wrong time can hide a newer one. Send at most 500 items at
once. Sending the same file again adds nothing.`,
  },
  apply: {
    usage: 'vmap apply --file FILE [--yes CODE]', summary: 'Makes many changes: shows them with a code first, and makes them when you give that code.',
    more: `FILE is JSON, or - for standard input:
  { "reason": "Yearly review",
    "changes": [
      { "action": "set", "entity": "connection", "id": "example", "fields": { "owner": "Alex Example", "finding": null } },
      { "action": "add", "entity": "vendor", "fields": { "name": "Example", "category": "Backup" }, "reason": "Signed today" },
      { "action": "archive", "entity": "connection", "id": "old-example" },
      { "action": "restore", "entity": "system", "id": "example-desk" } ] }

Values are JSON: null clears a field. Each change needs a reason, its own or the one for the file.
A file can name each record once, and can't refer to a record that it adds. It can't add a record that
has all the values of another one it adds: put those in two files, the one with fewer values first.

1. Run it without --yes. vmap shows every change and prints a code. Nothing is changed.
2. Run it again with --yes CODE. If the file, a record or VMAP_URL has changed in the meantime, vmap
   changes nothing and shows a new preview with a new code.

The code covers everything that the preview shows and everything that will be sent, sensitive values
too. It does not help anyone to guess those, and with them it works only on the machine that made it.

If any change is invalid, vmap refuses the whole file. If a change fails, vmap stops there and says
which were made. Then correct the file and start again at step 1: what was made changes the preview,
so the old code no longer works, and vmap skips what is already so.

vmap skips an add if a current record already has all of its values. It refuses the file if that
record would count for two adds: add the missing ones with vmap add. It also refuses the file if the
same file changes, archives or restores that record: put the two changes in two files. To compare sensitive values vmap must read them, for the preview too, and the
server records that.`,
  },
  backup: {
    usage: 'vmap backup --out FILE [--with-credentials]', summary: 'Saves everything but the log of who read what to a new file that only you can read.',
    more: `  --with-credentials   includes credentials in full: titles, password manager links and references,
                       purposes, rotation dates and locations. Without it the file is incomplete, and
                       says so in "incomplete". It then has no password manager links or references
                       that the app recognizes in any text, but notes, reasons and other text are
                       otherwise kept as written. A link or reference that is broken over two lines
                       may keep its second part.

The server records each backup. To restore one into an empty database, see README.md.`,
  },
};

export const commandHelp = (name: string) => `${COMMANDS[name]!.summary}\n\n  ${COMMANDS[name]!.usage}\n\n${COMMANDS[name]!.more}\n`;

export const HELP = `vmap reads and changes ${FULL_NAME}.

${Object.values(COMMANDS).map(({ usage, summary }) => `  ${usage}\n      ${summary}`).join('\n')}

ENTITY is one of: ${ENTITIES.join(', ')}.
For the details of a command, run it with --help.

Printed text is in quotes, with unusual characters escaped as in JSON. --json prints exact values.

Settings, from the environment only:
  VMAP_URL             the address of the map. Without it: https://localhost:8788, which
                       "pnpm dev:agent" starts.
  VMAP_CLIENT_ID       the Access service token. Any address but localhost and 127.0.0.1 needs both,
  VMAP_CLIENT_SECRET   and those two never get it.

Exit codes:
  0  done, or nothing to do
  1  a fault in vmap
  2  wrong arguments or invalid input
  3  conflict: the record changed after vmap read it
  4  not found
  5  refused or not signed in
  6  network or server error
  7  nothing was changed: run it again with --yes and the code
  8  apply stopped because nothing reads its output any more
`;
