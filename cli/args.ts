import { type Entity, type FieldError, LISTS, columns, isOrdinary } from '../src/shared/model.ts';
import { usage } from './failure.ts';

// Reads the command line. No message repeats an argument: someone could have typed a secret.

/** `needs` is for an option with a value that is easy to leave out: the message then. */
type Options = Record<string, 'text' | 'flag' | { needs: string }>;
export interface Args { positionals: string[]; text: Record<string, string | undefined>; flags: Set<string> }

export function parseArgs(args: string[], options: Options): Args {
  const result: Args = { positionals: [], text: {}, flags: new Set() };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      result.positionals.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      result.positionals.push(arg);
      continue;
    }
    const [, name = '', inline] = /^--([^=]*)(?:=([\s\S]*))?$/.exec(arg) ?? [];
    if (!Object.hasOwn(options, name)) throw usage('This command does not have that option.');
    if (result.flags.has(name) || result.text[name] !== undefined) throw usage(`Give --${name} once.`);
    const option = options[name]!;
    if (option === 'flag') {
      if (inline !== undefined) throw usage(`--${name} takes no value.`);
      result.flags.add(name);
      continue;
    }
    const value = inline ?? args[++i];
    if (typeof option === 'object' && (!value || (inline === undefined && value.startsWith('--')))) throw usage(option.needs);
    if (value === undefined || (inline === undefined && value.startsWith('--'))) throw usage(`--${name} needs a value. If the value starts with a hyphen, write --${name}=VALUE.`);
    result.text[name] = value;
  }
  return result;
}

export const fail = (errors: FieldError[]) => usage(errors.map(({ field, message }) => (field ? `${field}: ${message}` : message)).join('\n'));
const wrong = (field: string, message: string) => fail([{ field, message }]);

/** Their values are never plain text, so FIELD=VALUE reads them as JSON. */
const JSON_FIELDS = [...LISTS, 'priority'];

/**
 * Reads FIELD=VALUE and FIELD:=JSON. A field that the entity doesn't have gets null, and the field
 * rules then refuse it with the same message as the server.
 */
export async function readFields(entity: Entity, args: string[], read: (name: string) => Promise<string>): Promise<Record<string, unknown>> {
  const given = args.map((arg) => {
    const [, name, colon, value] = /^([^=:]+)(:?)=([\s\S]*)$/.exec(arg) ?? [];
    if (name === undefined || value === undefined) throw usage('Write each field as FIELD=VALUE or FIELD:=JSON.');
    return { name, isJson: colon === ':', value, isKnown: columns[entity].includes(name) };
  });
  const known = given.filter((field) => field.isKnown);
  for (const [i, { name, isJson, value }] of known.entries()) {
    if (known.findIndex((field) => field.name === name) !== i) throw wrong(name, 'Give each field once.');
    if (isOrdinary(entity, name) || (isJson ? value.trim() === 'null' : value === '-' || value.startsWith('@'))) continue;
    throw wrong(name, `Keep this value out of the command. Use ${name}=@FILE or ${name}=-.`);
  }
  if (known.filter((field) => !field.isJson && field.value === '-').length > 1) throw usage('Only one field can use standard input.');

  const fields: [string, unknown][] = [];
  for (const { name, isJson, value, isKnown } of given) fields.push([name, !isKnown ? null : isJson ? parseJson(value, name) : await readValue(name, value, read)]);
  return Object.fromEntries(fields);
}

async function readValue(name: string, value: string, read: (name: string) => Promise<string>): Promise<unknown> {
  if (value === '@') throw wrong(name, 'Name a file after the @.');
  const isSource = value === '-' || value.startsWith('@');
  let text = value;
  if (isSource) {
    try {
      text = (await read(value === '-' ? '-' : value.slice(1))).replace(/\r?\n$/, '');
    } catch {
      throw wrong(name, 'The file cannot be read. It must exist and hold UTF-8 text.');
    }
  }
  if (!JSON_FIELDS.includes(name)) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text; // the field rules say what is expected
  }
}

function parseJson(text: string, name: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw wrong(name, 'This is not valid JSON.');
  }
}
