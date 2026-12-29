import { noneText } from '../src/shared/fields.ts';
import { z } from 'zod';
import type { ChangeRequest, ChangeResult, HistoryAnswer, LookupAnswer, MapAnswer, RecordAnswer, RecordEntity, SensitiveAnswer, SourceReport } from '../src/shared/api.ts';
import { type Backup, FORMAT } from '../src/shared/inventory.ts';
import { ENTITIES, type Entity, type FieldError, REASON, columns, defaultOf, idError, isDate, isOrdinary, parse, parseAdded, parsePatch, recordErrors } from '../src/shared/model.ts';
import { differingFrom } from '../src/shared/reported.ts';
import { FACTS } from '../src/shared/values.ts';
import { type Facts, type Ties, groupOf, notOursNotice, relationshipOf } from '../src/shared/relationship.ts';
import { type Args, fail, parseArgs, readFields } from './args.ts';
import { EXIT, Failure, usage } from './failure.ts';
import { COMMANDS, HELP, commandHelp } from './help.ts';
import { json, oneLine, shown, shownField, withoutUnseen, word } from './text.ts';

// What each command does. Nothing here needs Node, so that the tests can run it against the real
// Worker in one process.

export interface Reply { status: number; type: string; text: string }
export interface NewFile { write(text: string): void; remove(): void }
/** What a command needs from outside. vmap.ts has the real ones. */
export interface Outside {
  /** Rejects with a Failure if there is no whole answer. */
  request(method: string, path: string, body?: unknown): Promise<Reply>;
  /** The text of a file, or of standard input for '-'. Rejects if it isn't UTF-8. */
  read(name: string): Promise<string>;
  /** Throws a Failure if there is anything with that name. */
  create(name: string): NewFile;
  /**
   * A short code for a text, which changes with the text. With `isPrivate`, the code must not help
   * anyone to guess the text.
   */
  seal(text: string, isPrivate: boolean): Promise<string>;
  /** False once nothing reads the output any more. */
  isRead(): Promise<boolean>;
  out(text: string): void;
  err(text: string): void;
}

type Values = Record<string, unknown>;
const isObject = (value: unknown): value is Values => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const NO_RECORD = 'There is no such record.';

/** Runs one command and returns its exit code. */
export async function run(args: string[], outside: Outside): Promise<number> {
  // Each value is escaped where it is printed. This is for one that was missed.
  const io: Outside = { ...outside, out: (text) => outside.out(withoutUnseen(text)), err: (text) => outside.err(withoutUnseen(text)) };
  try {
    const [name, ...rest] = args;
    if (name === undefined) throw usage(HELP.trimEnd());
    if (['help', '--help', '-h'].includes(name)) {
      io.out(HELP);
      return EXIT.done;
    }
    const command = Object.hasOwn(commands, name) ? commands[name]! : undefined;
    if (!command) throw usage('That is not a command. Run vmap --help.');
    const end = rest.indexOf('--');
    if (rest.slice(0, end < 0 ? undefined : end).some((arg) => arg === '--help' || arg === '-h')) {
      io.out(commandHelp(name));
      return EXIT.done;
    }
    const given = parseArgs(rest, command.options);
    const [least, most = least] = command.takes;
    if (given.positionals.length < least || given.positionals.length > most) throw usage(`Usage: ${COMMANDS[name]!.usage}`);
    return await command.run(given, io) ?? EXIT.done;
  } catch (error) {
    io.err(error instanceof Failure ? `${error.message}\n` : `vmap itself failed (${error instanceof Error ? word(error.name) : 'unknown'}).\n`);
    return error instanceof Failure ? error.code : EXIT.fault;
  }
}

type Command = { options: Parameters<typeof parseArgs>[1]; takes: [least: number, most?: number]; run(args: Args, io: Outside): Promise<number | void> };
const commands: Record<string, Command> = {
  find: { options: { json: 'flag' }, takes: [1], run: find },
  show: { options: { sensitive: 'flag', json: 'flag' }, takes: [2], run: show },
  history: { options: { json: 'flag' }, takes: [2], run: history },
  set: { options: { reason: 'text' }, takes: [3, Infinity], run: set },
  add: { options: { reason: 'text' }, takes: [2, Infinity], run: add },
  archive: { options: { reason: 'text' }, takes: [2], run: (args, io) => archive('archive', args, io) },
  restore: { options: { reason: 'text' }, takes: [2], run: (args, io) => archive('restore', args, io) },
  count: { options: { on: 'text', source: 'text', automatic: 'flag' }, takes: [2], run: count },
  observe: { options: { file: 'text' }, takes: [0], run: observe },
  apply: { options: { file: 'text', yes: { needs: '--yes needs the code from a preview. Run the same command without --yes first.' } }, takes: [0], run: apply },
  backup: { options: { out: 'text', 'with-credentials': 'flag', 'with-1password': 'flag' }, takes: [0], run: backup },
};

// Requests

/**
 * Sends a request and returns the answer if it is JSON with all of `keys`. Everything else is a
 * Failure, except a conflict, which the caller explains.
 */
async function ask<T>(io: Outside, keys: string[], method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const { status, type, text } = await io.request(method, path, body);
  const isJson = /^application\/json\b/i.test(type);
  const answer = isJson ? parseJson(text) : undefined;
  const message = isObject(answer) && typeof answer.error === 'string' ? oneLine(answer.error) : '';

  if ((status >= 300 && status < 400) || status === 401 || status === 403 || (!isJson && status < 500)) {
    throw new Failure(EXIT.refused, `Access refused this request. Check the token in VMAP_CLIENT_ID and VMAP_CLIENT_SECRET, and check VMAP_URL.${message && ` The answer was: ${message}`}`);
  }
  if (status >= 500) {
    const id = isObject(answer) && typeof answer.requestId === 'string' ? ` Request ID: ${oneLine(answer.requestId)}` : '';
    throw new Failure(EXIT.unavailable, `The server failed (status ${status}). ${message}${id}`.trimEnd(), true);
  }
  if (answer === undefined) throw new Failure(EXIT.unavailable, 'The answer was cut short.', true);
  if (status === 404) throw new Failure(EXIT.notFound, NO_RECORD);
  if (status === 400 && isObject(answer) && Array.isArray(answer.errors)) {
    throw fail((answer.errors as FieldError[]).map((e) => ({ field: oneLine(String(e.field)), message: oneLine(String(e.message)) })));
  }
  if (status === 400 || status === 413) throw usage(message);
  if ((status !== 200 && status !== 409) || !isObject(answer) || !keys.every((key) => key in answer)) {
    throw new Failure(EXIT.unavailable, 'The answer is not what vmap expects. Check VMAP_URL, and that vmap and the map have the same version.', true);
  }
  return answer as T;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const pathOf = (entity: Entity, id: string) => `${entity}/${encodeURIComponent(id)}`;
const readHistory = (io: Outside, entity: Entity, id: string) => ask<HistoryAnswer>(io, ['changes'], 'GET', `/api/history/${pathOf(entity, id)}`);
const readRecord = (io: Outside, entity: RecordEntity, id: string) => ask<RecordAnswer<RecordEntity>>(io, ['record', 'observations'], 'GET', `/api/record/${pathOf(entity, id)}`);
const readMap = (io: Outside) => ask<MapAnswer>(io, ['systems', 'vendors', 'vendorUses', 'connections', 'dataItems', 'reports'], 'GET', '/api/map');
const readSensitive = (io: Outside, entity: string, id: string) => ask<SensitiveAnswer>(io, ['credentials', 'observations'], 'POST', '/api/sensitive', { entity, id });

// Arguments that several commands take

function toEntity(text: string | undefined): Entity {
  const entity = ENTITIES.find((name) => name === text);
  if (!entity) throw usage(`Choose one of: ${ENTITIES.join(', ')}.`);
  return entity;
}
function toTarget([entity, id]: string[]): { entity: Entity; id: string } {
  const target = { entity: toEntity(entity), id: id! };
  const error = idError(id);
  if (error) throw fail([{ field: 'ID', message: error }]);
  return target;
}
function needed({ text }: Args, option: string): string {
  const value = text[option];
  if (!value) throw usage(`Give --${option} a value.`);
  return value;
}
async function readJsonFile(args: Args, io: Outside): Promise<unknown> {
  const name = needed(args, 'file');
  let text: string;
  try {
    text = await io.read(name);
  } catch {
    throw usage('The file cannot be read. It must exist and hold UTF-8 text.');
  }
  const value = parseJson(text);
  if (value === undefined) throw usage('The file is not valid JSON.');
  return value;
}

// Reads

/** Where to check, and whom to call. */
const CONTACT_FIELDS = ['website', 'statusPages', 'securityPage', 'securityContact', 'supportContact'] as const;

type Match = Pick<LookupAnswer['archived'][number], 'end' | 'vendor' | 'vendorTies'>;
const relationshipLine = (vendor: Facts, ties?: Ties) => `  relationship: ${relationshipOf(vendor, ties)} (${FACTS.map(([fact]) => `${fact}: ${shown(vendor[fact])}`).join(', ')})`;
/** Under the line that names the vendor. `reports` is empty where they are listed anyway. */
const relationshipLines = ({ vendor, vendorTies }: Match, reports: SourceReport[]): string[] => {
  const notice = vendor && notOursNotice(vendor, vendorTies);
  return vendor ? [relationshipLine(vendor, vendorTies), ...(notice ? [`  ${notice}`] : []), ...FACTS.flatMap(([fact]) => reportLines(reports, 'vendor', vendor.id!, '  ', fact))] : [];
};
/** What sources say that differs, under the record or the field that it is about. */
const reportLines = (reports: SourceReport[], entity: SourceReport['entity'], id: string, indent: string, field?: string): string[] =>
  reports.filter((o) => o.entity === entity && o.entityId === id && (!field || o.field === field)).map((o) => `${indent}${reported(o)}. This differs from the record.`);
/** A system's lines also name the vendor. */
const contactLines = ({ end, vendor, vendorTies }: Match, reports: SourceReport[]): string[] => (vendor ? [
  ...(end.entity === 'system' ? [`  vendor ${word(vendor.id!)} ${json(vendor.name)}${vendor.archived ? ', archived' : ''}`, ...relationshipLines({ end, vendor, vendorTies }, reports)] : []),
  ...CONTACT_FIELDS.flatMap((field) => [`  ${field}: ${shown(noneText(vendor, field) ?? vendor[field])}`, ...reportLines(reports, 'vendor', vendor.id!, '  ', field)]),
  `  ifDown: ${shown(vendor.ifDown)}${vendor.whatStops === null ? '' : `, whatStops: ${shown(vendor.whatStops)}`}`, ...reportLines(reports, 'vendor', vendor.id!, '  ', 'ifDown'),
] : []);

/** So that nobody who reads the JSON has to work it out again. */
const withGroup = <T extends Match>(match: T) => ({ ...match, group: match.vendor && groupOf(match.vendor) });

/** The same search as in find. The record alone doesn't tell what we have with the vendor. */
const search = (io: Outside, q: string) => ask<LookupAnswer>(io, ['hits', 'archived', 'reports'], 'POST', '/api/lookup', { q });

async function find({ positionals: [q], flags }: Args, io: Outside): Promise<void> {
  const { hits, archived, reports: differing } = await search(io, q!);
  // The search gives only connections. These have IDs that other commands need.
  const map = hits.length ? await readMap(io) : undefined;
  const found = hits.map((hit) => {
    const { entity, id } = hit.end;
    // The map has only current systems, so the archived ones come from the search.
    const systems = [...map!.systems.filter((s) => entity === 'vendor' && s.vendorId === id), ...hit.matchingSystems.filter((s) => s.archived)];
    const inSystems = new Set<string | null>(entity === 'system' ? [id] : systems.map((s) => s.id!));
    return {
      ...hit, systems,
      vendorUses: map!.vendorUses.filter((use) => entity === 'vendor' && use.vendorId === id),
      dataItems: map!.dataItems.filter((item) => (entity === 'vendor' && item.vendorId === id) || inSystems.has(item.systemId ?? '')),
    };
  });
  // The search has no contracts, so what sources say about those comes from the map, which also has what agrees.
  const uses = new Map(found.flatMap((hit) => hit.vendorUses).map((use) => [use.id, use]));
  const reports = [...differing, ...differingFrom(map?.reports ?? [], ({ entity, entityId }) => (entity === 'vendor_use' ? uses.get(entityId) : undefined))];
  if (flags.has('json')) return io.out(`${json({ hits: found.map(withGroup), archived: archived.map(withGroup), reports }, 2)}\n`);
  if (!found.length && !archived.length) return io.out('No vendor or system matches.\n');
  const lines = found.flatMap((hit) => [
    `${hit.end.entity} ${word(hit.end.id)} ${json(hit.title)}${hit.end.archived ? ', archived' : ''}`,
    ...(hit.end.entity === 'vendor' ? relationshipLines(hit, reports) : []),
    ...hit.systems.map((s) => `  system ${word(s.id!)} ${json(s.name)}${s.archived ? ', archived' : ''}`),
    ...hit.vendorUses.flatMap((use) => [`  vendor_use ${word(use.id!)}, status ${json(use.status)}`, ...reportLines(reports, 'vendor_use', use.id!, '  ')]),
    ...hit.dataItems.map((item) => `  data_item ${word(item.id!)} ${json(item.dataType)}`),
    ...hit.connections.flatMap((c) => [`  connection ${word(c.id!)} ${json(c.name)}, access ${word(c.accessLevel)}, ${word(c.status)}`, ...reportLines(reports, 'connection', c.id!, '  ')]),
    ...archivedLines(hit),
    ...contactLines(hit, reports),
  ]);
  lines.push(...archived.flatMap((match) => [`${match.end.entity} ${word(match.end.id)} ${json(match.title)}, archived, with no current connections`, ...archivedLines(match), ...(match.end.entity === 'vendor' ? relationshipLines(match, reports) : []), ...contactLines(match, reports)]));
  io.out(`${lines.join('\n')}\n`);
}

const NOT_FIELDS = ['id', 'version', 'archived', 'observations'];
const archivedLines = ({ archivedConnections: n }: { archivedConnections: number }) => (n ? [`  Archived connections that are not listed: ${n}`] : []);
const heading = (entity: string, record: Values) => `${entity} ${word(String(record.id))}, version ${String(record.version)}${record.archived ? ', archived' : ''}`;
const fieldLines = (record: Values) => Object.entries(record).filter(([field]) => !NOT_FIELDS.includes(field)).map(([field, value]) => `  ${word(field)}: ${shown(value)}`);
const reported = (o: Pick<SourceReport, 'field' | 'source' | 'value' | 'observedAt'>) => `  ${word(o.field)}: ${shown(o.value)}, from ${json(o.source)} at ${word(o.observedAt)}`;

/** What the vendor is to us, from the check that find makes. If the search no longer has the vendor, nothing was checked, and the words say so. */
async function aboutVendor(io: Outside, id: string, vendor: Facts): Promise<string[]> {
  const { hits, archived } = await search(io, id);
  const match = [...hits, ...archived].find(({ end }) => end.entity === 'vendor' && end.id === id);
  return match ? relationshipLines(match, []) : [relationshipLine(vendor)];
}

async function show({ positionals, flags }: Args, io: Outside): Promise<void> {
  const { entity, id } = toTarget(positionals);
  if (entity === 'credential') throw usage('Show the connection or the vendor_use that the credential belongs to, with --sensitive.');
  const withSensitive = flags.has('sensitive');
  if (withSensitive && entity !== 'connection' && entity !== 'vendor_use') throw usage('Only a connection or a vendor_use has sensitive details. Leave out --sensitive.');

  const answer = await readRecord(io, entity, id) as RecordAnswer<RecordEntity> & Partial<RecordAnswer<'data_item'> & RecordAnswer<'connection'>>;
  if (withSensitive) io.err('This request for sensitive details is recorded.\n');
  const sensitive = withSensitive ? await readSensitive(io, entity, id) : undefined;
  if (flags.has('json')) return io.out(`${json({ ...answer, ...(sensitive && { sensitive }) }, 2)}\n`);

  const record = answer.record as Values;
  const differs = new Set(differingFrom(answer.observations, () => record));
  const lines = [heading(entity, record), ...(entity === 'vendor' ? await aboutVendor(io, id, record as Facts) : []), ...fieldLines(record)];
  if (answer.observations.length) lines.push('What sources say:', ...answer.observations.map((o) => `${reported(o)}.${differs.has(o) ? ' This differs from the record.' : ''}`));
  if (answer.counts?.length) lines.push('Counts:', ...answer.counts.map((c) => `  ${c.count} on ${word(c.countedOn)}, from ${json(c.source)} (${word(c.kind)})`));
  if (sensitive) {
    if (entity === 'connection') lines.push(`credentialLocation: ${shown(sensitive.credentialLocation)}`);
    for (const credential of sensitive.credentials) lines.push(heading('credential', credential), ...fieldLines(credential), ...credential.observations.map(reported));
    if (sensitive.observations.length) lines.push('What sources say about sensitive fields:', ...sensitive.observations.map(reported));
  } else if (answer.credentialCount !== undefined) {
    lines.push(`${answer.credentialCount} credentials. To see them, add --sensitive.`);
  }
  io.out(`${lines.join('\n')}\n`);
}

async function history({ positionals, flags }: Args, io: Outside): Promise<void> {
  const { entity, id } = toTarget(positionals);
  const { changes } = await readHistory(io, entity, id);
  if (flags.has('json')) return io.out(`${json({ changes }, 2)}\n`);
  const lines = changes.flatMap((c) => [
    `version ${c.version}, ${word(c.action)}, ${word(c.at)}, ${json(c.actor)} (${word(c.kind)})${c.reason === null ? '' : `: ${json(c.reason)}`}`,
    ...c.fields.map((f) => `  ${word(f.field)}: ${shownField(entity, f.field, f.old)} -> ${shownField(entity, f.field, f.new)}`),
  ]);
  io.out(`${lines.join('\n')}\n`);
}

// Changes. A single command and each entry of a file go through the same three steps: check, prepare, save.

const ACTIONS = ['set', 'add', 'archive', 'restore'] as const;
type Change = { action: (typeof ACTIONS)[number]; entity: Entity; id: string | null; fields: Values; reason: string };

/** The fields as they will be stored, or what is wrong with them. */
const parseFields = ({ action, entity, fields }: Pick<Change, 'action' | 'entity' | 'fields'>) =>
  (action === 'add' ? parseAdded(entity, fields) : action === 'set' ? parsePatch(entity, fields) : { ok: true as const, value: {} });

function reasonErrors(reason: unknown): FieldError[] {
  const result = REASON.safeParse(reason);
  const message = !result.success ? result.error.issues[0]!.message : result.data ? undefined : 'Say why you are making this change.';
  return message ? [{ field: 'reason', message }] : [];
}

type Step = {
  title: string;
  lines: string[];
  /** Set if there is nothing to send. */
  skip?: string;
  request: ChangeRequest;
};
/** A record that a change is about, and the values that the change gives it. There is no `record` for a credential. */
type Target = { record?: Values | undefined; values: Values };
/** Answers that several entries of a file need. */
type Known = { map?: Promise<MapAnswer>; sensitive: Map<string, Promise<SensitiveAnswer>> };

/** Reads what the change is about, and says what it would do. Changes nothing. */
async function prepare(io: Outside, change: Change): Promise<Step & Target> {
  const { action, entity, id, fields, reason } = change;
  const parsed = parseFields(change);
  if (!parsed.ok) throw fail(parsed.errors);
  if (id === null) {
    return {
      title: `add ${entity}`, lines: Object.entries(parsed.value).map(([field, value]) => `  ${field}: ${shownField(entity, field, value)}`),
      request: { entity, id, version: null, patch: fields, reason }, values: parsed.value,
    };
  }

  const { version, archived, record } = await readCurrent(io, entity, id);
  const title = `${action} ${entity} ${id}, version ${version}`;
  if (action !== 'set') {
    const isSo = archived === (action === 'archive');
    return {
      title, lines: [], request: { entity, id, version, patch: { archived: action === 'archive' }, reason }, record, values: {},
      ...(isSo && { skip: action === 'archive' ? 'This is already archived.' : 'This is not archived.' }),
    };
  }
  // The server's own rule: a value counts as unchanged if it equals the stored one before or after the field rules.
  const differs = (field: string) => !isOrdinary(entity, field) || !(same(parsed.value[field], record?.[field]) || same(fields[field], record?.[field]));
  const names = Object.keys(fields).filter(differs);
  const problems = record ? recordErrors(entity, { ...record, ...Object.fromEntries(names.map((name) => [name, parsed.value[name]])) }) : [];
  if (names.length && problems.length) throw fail(problems);
  return {
    title, lines: names.map((name) => `  ${name}: ${shownField(entity, name, record?.[name])} -> ${shownField(entity, name, parsed.value[name])}`),
    request: { entity, id, version, patch: Object.fromEntries(names.map((name) => [name, fields[name]])), reason }, record, values: parsed.value,
    ...(!names.length && { skip: 'Nothing to change.' }),
  };
}

async function readCurrent(io: Outside, entity: Entity, id: string): Promise<{ version: number; archived: boolean; record?: Values }> {
  if (entity !== 'credential') {
    const record = (await readRecord(io, entity, id)).record as Values;
    return { version: record.version as number, archived: record.archived === 1, record };
  }
  // Only /api/sensitive returns a credential. Its history has the version, without its values.
  const { changes } = await readHistory(io, entity, id);
  if (!changes[0]) throw new Failure(EXIT.unavailable, 'This credential has no history, so its version is not known.');
  return { version: changes[0].version, archived: changes.find((c) => c.action !== 'edit')?.action === 'archive' };
}

type Answer = Extract<ChangeResult, { ok: true } | { error: 'conflict' }>;
/** Long enough for a connection that drops and comes back. */
const PAUSE = 500;
/**
 * Sends a change. If no answer says what became of it, sends it once more, as a page does: with the
 * same request ID the server stores it once, and answers the second one as it did the first.
 */
async function send(io: Outside, request: ChangeRequest, isRepeat = false): Promise<Answer> {
  try {
    return await ask<Answer>(io, ['ok', 'version'], 'POST', '/api/changes', request);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    // A refusal of the second one says nothing about the first.
    if (isRepeat) throw new Failure(error.code, error.message, error.mayBeDone || error.code === EXIT.refused || error.code === EXIT.unavailable);
    if (!error.mayBeDone) throw error;
    await new Promise((resolve) => { setTimeout(resolve, PAUSE); });
    return send(io, request, true);
  }
}

/** Sends a prepared change. Returns what to print, and whether anything was changed. */
async function save(io: Outside, { request }: Step): Promise<{ changed: boolean; text: string }> {
  const { entity, version } = request;
  // Not in the step itself, because the code that confirms a file is made from the steps, and must be the same in each run.
  const result = await send(io, { ...request, requestId: crypto.randomUUID() });
  if (!result.ok) {
    const now = result.changed.map(({ field, theirs }) => `  ${word(field)}: ${shownField(entity, field, theirs)}`);
    throw new Failure(EXIT.conflict, [
      `Not saved. Someone else changed this record: it is now version ${result.version}.`, ...(now.length ? ['Its values now:', ...now] : []), 'Check them, then run the command again.',
    ].join('\n'));
  }
  if (version === null) return { changed: true, text: `Added ${entity} ${word(result.id)}.` };
  if (result.version === version) return { changed: false, text: 'Nothing changed. The record already has these values.' };
  return { changed: true, text: `Saved. This is now version ${result.version}.` };
}

async function changeOne(io: Outside, change: Change): Promise<void> {
  const step = await prepare(io, change);
  io.out(`${[step.title, ...step.lines].join('\n')}\n`);
  if (step.skip) return io.out(`${step.skip}\n`);
  try {
    io.out(`${(await save(io, step)).text}\n`);
  } catch (error) {
    if (error instanceof Failure && error.mayBeDone) throw new Failure(error.code, `${error.message}\nThe change may have been made. Check before you try again.`);
    throw error;
  }
}

function readReason({ text }: Args): string {
  const errors = reasonErrors(text.reason ?? null);
  if (errors.length) throw fail(errors);
  return text.reason!;
}

async function set(args: Args, io: Outside): Promise<void> {
  const target = toTarget(args.positionals);
  const reason = readReason(args);
  await changeOne(io, { action: 'set', ...target, reason, fields: await readFields(target.entity, args.positionals.slice(2), io.read) });
}
async function add(args: Args, io: Outside): Promise<void> {
  const entity = toEntity(args.positionals[0]);
  const reason = readReason(args);
  await changeOne(io, { action: 'add', entity, id: null, reason, fields: await readFields(entity, args.positionals.slice(1), io.read) });
}
async function archive(action: 'archive' | 'restore', args: Args, io: Outside): Promise<void> {
  await changeOne(io, { action, ...toTarget(args.positionals), reason: readReason(args), fields: {} });
}

// Many changes from a file

const fileSchema = z.strictObject({ reason: z.unknown().optional(), changes: z.array(z.unknown(), { error: 'Send a list of changes.' }).min(1, { error: 'Send at least one change.' }) });
const entrySchema = z.strictObject({
  action: z.enum(ACTIONS, { error: `Choose one of: ${ACTIONS.join(', ')}.` }),
  entity: z.enum(ENTITIES, { error: `Choose one of: ${ENTITIES.join(', ')}.` }),
  id: z.string({ error: 'Enter an ID.' }).optional(),
  // Not z.record, which can drop a key.
  fields: z.custom<Values>(isObject, { error: 'Send an object with named fields.' }).optional(),
  reason: z.unknown().optional(),
});

function checkEntry(input: unknown, fileReason: unknown): Change | FieldError[] {
  const entry = parse(entrySchema, input);
  if (!entry.ok) return entry.errors;
  const { action, entity, id, fields, reason = fileReason ?? null } = entry.value;
  const errors: FieldError[] = [];
  const leaveOut = (field: string) => errors.push({ field, message: `Leave this out for ${action}.` });
  const takesFields = action === 'set' || action === 'add';
  if (action === 'add') {
    if (id !== undefined) leaveOut('id');
  } else {
    const message = id === undefined ? 'Enter an ID.' : idError(id);
    if (message) errors.push({ field: 'id', message });
  }
  if (!takesFields && fields) leaveOut('fields');
  if (takesFields && !fields) errors.push({ field: 'fields', message: 'Send an object with named fields.' });
  const parsed = parseFields({ action, entity, fields: fields ?? {} });
  if (fields && !parsed.ok) errors.push(...parsed.errors);
  errors.push(...reasonErrors(reason));
  return errors.length ? errors : { action, entity, id: id ?? null, fields: fields ?? {}, reason: reason as string };
}

/** The values that an `add` gives, and the whole record that the server makes of them. */
type Added = { entity: Entity; given: [string, unknown][]; record: Values };
function toAdded(change: Change): Added {
  const { entity } = change;
  const parsed = parseFields(change);
  if (!parsed.ok) throw fail(parsed.errors); // checkEntry has checked them
  // What the database has for a field that is left out.
  const empty = columns[entity].map((column) => [column, defaultOf(column)]);
  return { entity, given: Object.entries(parsed.value), record: { ...Object.fromEntries(empty), ...parsed.value } };
}
/** True if a record has every value that an `add` gives. */
const hasAll = (record: Values, given: [string, unknown][]) => given.every(([field, value]) => same(record[field], value));

const sameRecord = (n: number) => `This is for the same record as change ${n}. Put them in one change, or in two files.`;

/** What is wrong with change `i`, an `add`, if a rerun could take its record for that of change `n`, or the other way round. */
function mixedUp(i: number, later: Added, n: number, earlier: Added): string | undefined {
  if (later.entity !== earlier.entity) return undefined;
  if (same(earlier.record, later.record)) return sameRecord(n);
  const [less, more] = hasAll(later.record, earlier.given) ? [n, i] : hasAll(earlier.record, later.given) ? [i, n] : [];
  if (less === undefined) return undefined;
  return `Change ${more} has all the values of change ${less}, so vmap could take one of the new records for the other. Put them in two files, and apply the one with change ${less} first.`;
}

/** Checks the whole file before anything is sent. */
function checkFile(input: unknown): Change[] {
  const file = parse(fileSchema, input);
  if (!file.ok) throw fail(file.errors);
  const entries = file.value.changes.map((entry) => checkEntry(entry, file.value.reason));
  const lines = entries.flatMap((entry, i) => (Array.isArray(entry) ? entry.map(({ field, message }) => `Change ${i + 1}${field && `, ${field}`}: ${message}`) : []));
  const seen = new Map<string, number>();
  const added: [number: number, Added][] = [];
  for (const [i, entry] of entries.entries()) {
    if (Array.isArray(entry)) continue;
    const number = i + 1;
    let problem: string | undefined;
    if (entry.id === null) {
      const later = toAdded(entry);
      for (const [n, earlier] of added) problem ??= mixedUp(number, later, n, earlier);
      added.push([number, later]);
    } else {
      // The version of a record is read once, so a second change to it would always be a conflict.
      const key = entityAndId(entry.entity, entry.id);
      const first = seen.get(key);
      if (first) problem = sameRecord(first);
      else seen.set(key, number);
    }
    if (problem) lines.push(`Change ${number}: ${problem}`);
  }
  if (lines.length) throw usage(`${lines.join('\n')}\nNothing was changed.`);
  return entries as Change[];
}

/** Where /api/map has the records of each entity. */
const IN_MAP = { vendor: 'vendors', vendor_use: 'vendorUses', system: 'systems', connection: 'connections', data_item: 'dataItems' } as const satisfies Record<RecordEntity, keyof MapAnswer>;

/**
 * Finds the current records that have every value of an `add`, so that a file can run again after it
 * stopped halfway or an answer was lost. Sensitive values can be compared only by reading them,
 * which the server records.
 *
 * A record that the same file changes can't answer that: it can be equal only until the change is
 * made, or only from then on. Such a file is refused, on every run.
 */
async function findAdded(io: Outside, { entity, fields }: Change, known: Known, targets: Map<string, Target & { number: number }>): Promise<string[]> {
  const parsed = parseAdded(entity, fields);
  if (!parsed.ok) throw fail(parsed.errors);
  const given = Object.entries(parsed.value);
  const targetOf = (record: Values) => targets.get(entityAndId(entity, record.id as string));
  /** The record as it is and, if the file changes it, as it will be. */
  const states = (record: Values) => [record, { ...record, ...targetOf(record)?.values }];
  const details = (parent: string, id: string) => {
    const key = `${parent} ${id}`;
    if (!known.sensitive.has(key)) {
      io.err(`To see whether a record is already there, vmap reads the sensitive details of ${key}. That request is recorded.\n`);
      known.sensitive.set(key, readSensitive(io, parent, id));
    }
    return known.sensitive.get(key)!;
  };

  let records: Values[];
  if (entity === 'credential') {
    const { vendorUseId, connectionId } = parsed.value;
    records = (vendorUseId ? await details('vendor_use', vendorUseId as string) : await details('connection', connectionId as string)).credentials;
  } else {
    const ordinary = given.filter(([field]) => isOrdinary(entity, field));
    // The map has no archived records, but the file can be about one.
    const map = (await (known.map ??= readMap(io)))[IN_MAP[entity]] as Values[];
    const archived = [...targets].flatMap(([key, { record }]) => (record?.archived && key === entityAndId(entity, record.id as string) ? [record] : []));
    records = [...map, ...archived].filter((record) => states(record).some((state) => hasAll(state, ordinary)));
    if (ordinary.length < given.length) records = await Promise.all(records.map(async (record) => ({ ...record, ...await details(entity, record.id as string) })));
  }
  for (const record of records) {
    const target = targetOf(record);
    if (target && states(record).some((state) => hasAll(state, given))) {
      throw usage(`Change ${target.number} is about ${entityAndId(entity, record.id as string)}, which has the same values as this new record before or after that change. Put the two changes in two files.`);
    }
  }
  return records.filter((record) => !record.archived && hasAll(record, given)).map((record) => record.id as string);
}

/** Reads all that the changes are about, and says what each would do. Changes nothing. */
async function prepareAll(io: Outside, changes: Change[]): Promise<Step[]> {
  const about = async <T>(i: number, work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      if (error instanceof Failure) throw new Failure(error.code, `Change ${i + 1}: ${error.message}\nNothing was changed.`);
      throw error;
    }
  };
  const steps: Step[] = [];
  const targets = new Map<string, Target & { number: number }>();
  for (const [i, change] of changes.entries()) {
    const { record, values, ...step } = await about(i, prepare(io, change));
    if (change.id !== null) targets.set(entityAndId(change.entity, change.id), { number: i + 1, record, values });
    steps.push(step);
  }
  const known: Known = { sensitive: new Map() };
  /** The change that each record was found for. */
  const standsFor = new Map<string, number>();
  for (const [i, change] of changes.entries()) {
    if (change.action !== 'add') continue;
    const found = (await about(i, findAdded(io, change, known, targets))).map((id) => entityAndId(change.entity, id));
    for (const record of found) {
      const first = standsFor.get(record);
      if (first) await about(i, Promise.reject(usage(`${record} already has all the values of this new record and of change ${first}, but can stand for only one of them. Take both changes out of the file, and add each one that is missing with vmap add.`)));
      standsFor.set(record, i + 1);
    }
    if (found[0]) steps[i]!.skip = `This is already there: ${found[0]}.`;
  }
  return steps.map((step) => ({ ...step, lines: [...step.lines, step.skip ? `  ${step.skip}` : `  Reason: ${shown(step.request.reason)}`] }));
}

async function apply(args: Args, io: Outside): Promise<number> {
  const changes = checkFile(await readJsonFile(args, io));
  const steps = await prepareAll(io, changes);
  // All that is shown and all that would be sent, so the code fits only if both are what was confirmed.
  const code = await io.seal(JSON.stringify(steps), changes.some(({ entity, fields }) => Object.keys(fields).some((field) => !isOrdinary(entity, field))));
  io.out(steps.map(({ title, lines }, i) => `${[`Change ${i + 1}: ${title}`, ...lines].join('\n')}\n`).join(''));

  const open = steps.filter((step) => !step.skip).length;
  if (!open) {
    io.out('Nothing to change.\n');
    return EXIT.done;
  }
  if (args.text.yes !== code) {
    if (args.text.yes !== undefined) io.out('That code is not for what is shown here: the file, the map or VMAP_URL has changed since.\n');
    io.out(`Nothing was changed. To make ${plural(open)}, run this again with --yes ${code}.\n`);
    return EXIT.notConfirmed;
  }

  const made: number[] = [];
  const already: number[] = [];
  for (const [i, step] of steps.entries()) {
    try {
      if (!await io.isRead()) throw new Failure(EXIT.notRead, 'Nothing reads the output any more.');
      const { changed, text } = step.skip ? { changed: false, text: '' } : await save(io, step);
      (changed ? made : already).push(i + 1);
      if (text) io.out(`Change ${i + 1}: ${text}\n`);
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      const rest = steps.map((_, n) => n + 1).slice(error.mayBeDone ? i + 1 : i);
      throw new Failure(error.code, [
        error.message,
        `Stopped at change ${i + 1} of ${steps.length}.`,
        `Made: ${made.join(', ') || 'none'}.`,
        ...(already.length ? [`Already so before: ${already.join(', ')}.`] : []),
        ...(error.mayBeDone ? [`Change ${i + 1} may have been made.`] : []),
        `Not made: ${rest.join(', ') || 'none'}.`,
        'Correct the file if you need to, and run it without --yes for a new preview and code. vmap skips what is already so.',
      ].join('\n'));
    }
  }
  io.out(made.length ? `Made ${plural(made.length)}.\n` : 'Nothing to change.\n');
  return EXIT.done;
}
const plural = (n: number) => `${n} change${n === 1 ? '' : 's'}`;
const entityAndId = (entity: Entity, id: string) => `${entity} ${word(id)}`;

// Counts, observations and the backup

async function count(args: Args, io: Outside): Promise<void> {
  const [dataItemId, number] = args.positionals as [string, string];
  const value = Number(number);
  if (!/^\d+$/.test(number) || !Number.isSafeInteger(value)) throw usage('NUMBER: Enter a whole number from 0 up.');
  const [countedOn, source] = [needed(args, 'on'), needed(args, 'source')];
  if (!isDate(countedOn)) throw usage('--on: Enter a date as YYYY-MM-DD.');
  await ask(io, ['ok'], 'POST', '/api/counts', { dataItemId, count: value, countedOn, source, ...(args.flags.has('automatic') && { automatic: true }) });
  io.out('Recorded.\n');
}

async function observe(args: Args, io: Outside): Promise<void> {
  await ask(io, ['ok'], 'POST', '/api/observations', await readJsonFile(args, io));
  io.out('Recorded.\n');
}

async function backup(args: Args, io: Outside): Promise<void> {
  const withCredentials = args.flags.has('with-credentials') || args.flags.has('with-1password'); // the second is its earlier name
  // The file comes first, so that a name that can't be used is found before the server records a backup.
  const file = io.create(needed(args, 'out'));
  let answer: Backup;
  try {
    answer = await ask<Backup>(io, ['format', 'orgs', 'rows', 'counts', 'observations', 'changes', 'importRuns'], 'POST', '/api/backup', { withCredentials });
    if (answer.format !== FORMAT || (typeof answer.incomplete === 'string') === withCredentials) throw new Failure(EXIT.unavailable, 'The answer is not the backup that vmap asked for.');
    file.write(`${json(answer, 1)}\n`);
  } catch (error) {
    file.remove();
    throw error;
  }
  io.out(withCredentials
    ? 'Saved. The file has credential titles, locations and password manager links, so keep it private.\n'
    : `Saved. This backup is incomplete. ${oneLine(answer.incomplete!)} To include everything, add --with-credentials.\n`);
}
