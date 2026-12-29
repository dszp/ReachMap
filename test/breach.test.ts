import { describe, expect, test } from 'vitest';
import { type BreachData, breachOf, chartOf, isSecret } from '../src/shared/breach.ts';
import { type End, type MapData, nodeId } from '../src/shared/graph.ts';
import type { AccessLevel } from '../src/shared/format.ts';
import type { Reach } from '../src/shared/reach.ts';
import { ACCESS_LEVELS } from '../src/shared/values.ts';
import { FACTS_OF, NOT_ANSWERED } from './fixture.ts';

type Connection = BreachData['connections'][number] & { name: string };
type Item = BreachData['dataItems'][number];
const at = (end: string | null, kind: End['kind']) => (end?.startsWith(`${kind}:`) ? end.slice(kind.length + 1) : null);
/** From one end to another, each "vendor:x", "system:x" or null. The first end has the access. */
const link = (id: string, from: string | null, to: string | null, accessLevel: AccessLevel = 'read', more: Partial<Connection> = {}): Connection => ({
  id, name: id, vendorId: at(from, 'vendor') ?? 'other', fromVendorId: at(from, 'vendor'), fromSystemId: at(from, 'system'), toVendorId: at(to, 'vendor'), toSystemId: at(to, 'system'),
  flow: 'forward', dataTypes: [], accessLevel, accessBy: 'from', status: 'enabled', ...more,
});
const item = (id: string, end: string, dataType: string, more: Partial<Item> = {}): Item =>
  ({ id, vendorId: at(end, 'vendor'), systemId: at(end, 'system'), dataType, contents: null, sensitivity: 'internal', about: 'unknown', ...more });
const APP: End = { kind: 'vendor', id: 'app' };
/** "portal" belongs to the breached vendor. */
const OWNERS = new Map([['portal', 'app'], ['desk', 'deskco'], ['mail', null], ['files', null]]);
const UNKNOWN: Reach = { connected: 'unknown', holds: 'unknown', access: 'unknown' };
const breach = (connections: Connection[], more: Partial<BreachData<Connection>> = {}, own = connections.filter((c) => JSON.stringify(c).includes('"app"') || JSON.stringify(c).includes('"portal"'))) =>
  breachOf(own, APP, { connections, dataItems: [], ownerOf: OWNERS, doubted: new Set(), levelsOf: () => [], reachOf: () => UNKNOWN, ...more });
const say = ({ kind, id }: End) => nodeId(kind, id);
const first = (...args: Parameters<typeof breach>) => {
  const { live, off } = breach(...args);
  const { stop, next } = [...live, ...off][0]!;
  return stop ?? next!.map(({ end, level, isSure }) => `${say(end)} ${level}${isSure ? '' : '?'}`);
};
/** Desk can change data in Mail. */
const DESK_MAIL = link('desk-mail', 'system:desk', 'system:mail', 'write');

describe('where someone could go next', () => {
  test.each<[AccessLevel, string | string[]]>([
    ['admin', ['system:mail write']], ['write', ['system:mail write']], ['user-write', ['system:mail write']], ['unknown', ['system:mail write']],
    ['read', 'reads'], ['user-read', 'reads'], ['sign-in', 'signs-in'],
  ])('from a place where it has %s', (level, expected) => {
    expect(first([link('c', 'vendor:app', 'system:desk', level), DESK_MAIL])).toEqual(expected);
  });
  test('every level is one of those above', () => { expect(ACCESS_LEVELS).toHaveLength(7); });
  test('a higher level that a source reports counts, there and further on', () => {
    const connections = [link('c', 'vendor:app', 'system:desk', 'read'), link('d', 'system:desk', 'system:mail', 'read')];
    expect(first(connections, { levelsOf: () => ['write'] })).toEqual(['system:mail write']);
    expect(first([link('c', 'vendor:app', 'system:desk', 'write'), DESK_MAIL], { levelsOf: () => ['read'] }), 'a lower one does not').toEqual(['system:mail write']);
  });
  test('nothing goes on from a disabled connection, unless a source reports another status', () => {
    const connections = [link('c', 'vendor:app', 'system:desk', 'admin', { status: 'disabled' }), DESK_MAIL];
    expect(first(connections)).toBe('off');
    expect(breach(connections).live).toEqual([]);
    expect(first(connections, { doubted: new Set(['c']) })).toEqual(['system:mail write']);
  });
  test('a disabled connection further on leads nowhere, and an unknown status may', () => {
    const connections = (status: 'disabled' | 'unknown') => [link('c', 'vendor:app', 'system:desk', 'admin'), { ...DESK_MAIL, status }];
    expect(first(connections('disabled'))).toBe('nothing');
    expect(first(connections('disabled'), { doubted: new Set(['desk-mail']) })).toEqual(['system:mail write']);
    expect(first(connections('unknown'))).toEqual(['system:mail write']);
  });
  test('the end that has the access decides, not the way that data moves', () => {
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin', { accessBy: 'to' }), DESK_MAIL])).toBe('acted-on');
    expect(first([link('c', 'system:desk', 'vendor:app', 'admin', { accessBy: 'to' }), DESK_MAIL])).toEqual(['system:mail write']);
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin', { accessBy: 'unknown' }), DESK_MAIL]), 'nobody has said which').toEqual(['system:mail write']);
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin'), { ...DESK_MAIL, accessBy: 'unknown' }]), 'nor further on').toEqual(['system:mail write?']);
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin'), { ...DESK_MAIL, accessBy: 'to' }])).toBe('nothing');
  });
  test('people who sign in with it, or with a place that it can change, are not left out', () => {
    expect(first([link('c', 'system:desk', 'vendor:app', 'sign-in')])).toBe('signs-in-with-it');
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin'), link('d', 'system:mail', 'system:desk', 'sign-in')])).toEqual(['system:mail sign-in']);
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin'), link('d', 'system:desk', 'system:mail', 'sign-in')]), 'Desk signs in with Mail').toBe('nothing');
  });
  test('it is never one of the next places, and neither are its own systems', () => {
    expect(first([link('c', 'vendor:app', 'system:desk', 'admin'), link('d', 'system:desk', 'system:portal', 'admin'), link('e', 'system:desk', 'vendor:app', 'admin')])).toBe('nothing');
  });
  test('a connection of one of its systems counts, and one between them goes nowhere', () => {
    expect(first([link('c', 'system:portal', 'system:desk', 'admin'), DESK_MAIL])).toEqual(['system:mail write']);
    expect(first([link('c', 'system:portal', 'vendor:app', 'admin')])).toBe('own');
  });
  test('what it provides between two others can lead on from both', () => {
    const { live, possible } = breach([link('c', 'system:desk', 'system:files', 'write', { vendorId: 'app' }), DESK_MAIL]);
    expect(live[0]!.role).toBe('provides');
    expect(live[0]!.ends.map(say)).toEqual(['system:desk', 'system:files']);
    expect(possible.map(({ end }) => say(end))).toContain('system:mail');
  });
  test('a recorded no differs from nothing recorded, and from an end that is missing', () => {
    const connections = [link('c', 'vendor:app', 'system:mail', 'admin')];
    expect(first(connections)).toBe('nothing');
    expect(first(connections, { reachOf: () => ({ ...UNKNOWN, access: 'no' }) })).toBe('no-access');
    expect(first([link('c', 'vendor:app', null, 'admin')], { reachOf: () => ({ ...UNKNOWN, access: 'no' }) })).toBe('no-end');
  });
  test('passwords in a place that it can only read are pointed out', () => {
    const connections = [link('c', 'vendor:app', 'system:desk', 'read')];
    expect(first(connections, { dataItems: [item('p', 'system:desk', 'Passwords')] })).toBe('reads-secrets');
    expect(breach(connections, { dataItems: [item('p', 'system:desk', 'Notes', { contents: 'Has API keys' })] }).hasSecrets).toBe(true);
    expect(breach(connections, { dataItems: [item('p', 'system:mail', 'Passwords')] }).hasSecrets, 'in a place that it does not reach').toBe(false);
  });
  test('each next place is there once, with the highest level and every way there', () => {
    const { possible } = breach([
      link('c', 'vendor:app', 'system:desk', 'admin'), link('d', 'vendor:app', 'system:files', 'unknown'), link('e', 'vendor:app', 'system:mail', 'read'),
      link('f', 'system:desk', 'system:mail', 'read'), link('g', 'system:files', 'system:mail', 'admin'),
    ]);
    expect(possible.map(({ end, level, through, isDirect }) => [say(end), level, through.map(say), isDirect])).toEqual([['system:mail', 'admin', ['system:desk', 'system:files'], true]]);
  });
});

describe('what to turn off', () => {
  test('what it can do comes before what others can do to it, and what is disabled is apart', () => {
    const { live, off } = breach([
      link('to-it', 'vendor:app', 'system:desk', 'admin', { accessBy: 'to' }), link('off', 'vendor:app', 'system:desk', 'admin', { status: 'disabled' }), link('reads', 'vendor:app', 'system:mail', 'read'),
      link('open', 'vendor:app', 'system:mail', 'read', { status: 'unknown' }),
    ]);
    expect(live.map(({ connection }) => connection.id)).toEqual(['reads', 'open', 'to-it']);
    expect(off.map(({ connection }) => connection.id)).toEqual(['off']);
  });
});

describe('what to treat as exposed', () => {
  test('what it and its systems keep, the most sensitive first', () => {
    const dataItems = [item('a', 'vendor:app', 'Names'), item('b', 'system:portal', 'Files', { sensitivity: 'restricted' }), item('c', 'system:desk', 'Tickets')];
    expect(breach([], { dataItems }).kept.map(({ id }) => id)).toEqual(['b', 'a']);
  });
  test('what comes in, but not what goes out', () => {
    const { received } = breach([
      link('in', 'system:desk', 'vendor:app', 'read', { dataTypes: ['Tickets'] }), link('out', 'vendor:app', 'system:desk', 'read', { dataTypes: ['Alerts'] }), link('both', 'vendor:app', 'system:mail', 'read', { flow: 'both', dataTypes: ['tickets'] }),
      link('unknown', 'vendor:app', 'system:mail', 'read', { flow: 'unknown', dataTypes: ['Mail'] }), link('was', 'vendor:app', 'system:mail', 'read', { flow: 'reverse', status: 'disabled', dataTypes: ['Old'] }),
      link('between', 'system:desk', 'system:mail', 'read', { vendorId: 'app', dataTypes: ['Notes'] }),
    ]);
    expect(received.map(({ type, ends, isSure, isOff }) => [type, ends.map(say), isSure, isOff])).toEqual([
      ['Tickets', ['system:desk', 'system:mail'], true, false], ['Notes', ['system:desk', 'system:mail'], false, false], ['Mail', ['system:mail'], false, false], ['Old', ['system:mail'], true, true],
    ]);
  });
  test('what it can read or change elsewhere, and which places have nothing recorded', () => {
    const connections = [link('a', 'vendor:app', 'system:desk', 'read'), link('b', 'vendor:app', 'system:mail', 'admin'), link('c', 'vendor:app', 'system:files', 'sign-in'), link('d', 'vendor:app', 'vendor:x', 'unknown')];
    const { reachable, notListed } = breach(connections, { dataItems: [item('t', 'system:desk', 'Tickets'), item('m', 'system:mail', 'tickets'), item('f', 'system:files', 'Files')] });
    expect(reachable.map(({ type, items, can }) => [type, items.map(({ end }) => say(end)), can])).toEqual([['tickets', ['system:mail', 'system:desk'], 'change']]);
    expect(notListed.map(say)).toEqual(['vendor:x']);
    expect(breach(connections, { reachOf: () => ({ ...UNKNOWN, holds: 'no' }) }).notListed, 'a recorded no').toEqual([]);
  });
  test.each([['Passwords', true], ['API keys', true], ['Access tokens', true], ['Client secrets', true], ['Tickets', false], [null, false]])('%s opens other things: %s', (text, expected) => {
    expect(isSecret(text)).toBe(expected);
  });
});

describe('the flowchart', () => {
  const NEVER = { signInOnly: new Set<string>(), disabled: new Set<string>() };
  const mapOf = (connections: Connection[]): MapData => ({
    systems: [...OWNERS].map(([id, vendorId]) => ({ id, name: id, vendorId, ...NOT_ANSWERED })), vendors: ['app', 'deskco', 'x'].map((id) => ({ id, name: id, ...NOT_ANSWERED, ...FACTS_OF.unknown })), connections, dataItems: [], neverHidden: NEVER,
  });
  const drawn = (connections: Connection[]) => {
    const { center, rows } = chartOf(mapOf(connections), APP);
    return [center, ...rows].map(({ node, links }) => [node.id, links.map(({ id, line, near }) => `${id} ${line.flow} ${say(near)}${line.disabled ? ' off' : ''}`)]);
  };
  test('has every connection, each with its own level, status and arrow', () => {
    expect(drawn([
      link('a', 'vendor:app', 'system:desk', 'admin'), link('b', 'system:desk', 'system:portal', 'sign-in'), link('c', 'vendor:app', 'system:desk', 'read', { status: 'disabled', flow: 'both' }),
      link('d', null, 'vendor:app', 'read', { flow: 'unknown' }), link('e', 'system:portal', 'vendor:app'), link('f', 'system:mail', 'system:files', 'read', { vendorId: 'app' }), link('g', 'system:mail', 'system:files'),
    ])).toEqual([
      ['vendor:app', ['e forward system:portal']],
      ['system:desk', ['a forward vendor:app', 'b reverse system:portal', 'c both vendor:app off']],
      ['system:files', ['f forward system:mail']], ['system:mail', ['f reverse system:files']],
      ['system:?', ['d unknown vendor:app']],
    ]);
  });
  test('has only the breached one if nothing is connected', () => { expect(drawn([])).toEqual([['vendor:app', []]]); });
});
