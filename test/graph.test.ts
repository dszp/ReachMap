import { describe, expect, test } from 'vitest';
import { type Graph, type GraphLine, type MapData, around, isLineNeutral, isLineOff, nodeId, outsideOverview, overview } from '../src/shared/graph.ts';
import { neverHidden } from '../src/shared/reported.ts';
import { place } from '../src/shared/layout.ts';
import type { Group } from '../src/shared/relationship.ts';
import { ACCESS_LEVELS } from '../src/shared/values.ts';
import { FACTS_OF, counts, manyEnds, rows, NOT_ANSWERED } from './fixture.ts';

type Connection = MapData['connections'][number];
const ALL = { signInOnly: true, disabled: true };
const SWITCHES = [true, false].flatMap((signInOnly) => [true, false].map((disabled) => ({ signInOnly, disabled })));
const say = (o: { signInOnly: boolean; disabled: boolean }) => `sign-in only: ${o.signInOnly}, disabled: ${o.disabled}`;

const NEVER = { signInOnly: new Set<string>(), disabled: new Set<string>() };
const mapOf = (from: typeof rows): MapData => ({
  systems: from.system, vendors: from.vendor, connections: from.connection, neverHidden: NEVER,
  dataItems: from.data_item.map((item) => ({ ...item, counts: counts.filter((c) => c.dataItemId === item.id).reverse() })),
});
const map = mapOf(rows);
const HUB = { kind: 'system', id: 'hub' } as const;
/** "Hub" with n vendors. Every third connection signs in only, and every fourth is disabled, so some are both. */
const many = (n: number): MapData => {
  const all = mapOf(manyEnds(n));
  return { ...all, connections: all.connections.map((c, i) => ({ ...c, accessLevel: i % 3 === 0 ? 'sign-in' : ACCESS_LEVELS[i % ACCESS_LEVELS.length]!, status: i % 4 === 0 ? 'disabled' : 'enabled' })) };
};
const system = (id: string, vendorId: string | null = null) => ({ id, name: id.toUpperCase(), ...NOT_ANSWERED, vendorId });
const vendor = (id: string, group: Group = 'unknown') => ({ id, name: id.toUpperCase(), ...NOT_ANSWERED, ...FACTS_OF[group] });
/** A connection between two ends, each "system:x", "vendor:x" or null. */
const link = (id: string, from: string | null, to: string | null, more: Partial<Connection> = {}): Connection => {
  const [fromKind, fromId = null] = from?.split(':') ?? [];
  const [toKind, toId = null] = to?.split(':') ?? [];
  return {
    id, name: id, vendorId: 'other', flow: 'forward', dataTypes: [], accessLevel: 'read', accessBy: 'from', status: 'enabled',
    fromVendorId: fromKind === 'vendor' ? fromId : null, fromSystemId: fromKind === 'system' ? fromId : null,
    toVendorId: toKind === 'vendor' ? toId : null, toSystemId: toKind === 'system' ? toId : null, ...more,
  };
};
const small = (connections: Connection[]): MapData => ({ systems: [system('a'), system('b'), system('c')], vendors: [vendor('v'), vendor('w')], connections, dataItems: [], neverHidden: NEVER });
const drawn = (graph: Graph) => new Set(graph.lines.flatMap((line) => line.connectionIds));
const lineOf = (graph: Graph, a: string, b: string): GraphLine | undefined => graph.lines.find((line) => (line.a === a && line.b === b) || (line.a === b && line.b === a));

describe('lines', () => {
  test('one line per pair, colored by its highest access, listing every connection', () => {
    const graph = overview(small([
      link('one', 'system:a', 'system:b', { accessLevel: 'read', dataTypes: ['tickets', 'notes'] }),
      link('two', 'system:b', 'system:a', { accessLevel: 'write', dataTypes: ['contacts', 'notes'] }),
      link('three', 'system:a', 'system:b', { accessLevel: 'unknown' }),
      link('four', 'system:a', 'system:c'),
    ]), ALL);
    expect(graph.lines).toHaveLength(2);
    const line = lineOf(graph, 'system:a', 'system:b')!;
    expect(line.level, 'level').toBe('write');
    expect(line.connectionIds, 'connections, highest access first').toEqual(['two', 'three', 'one']);
    expect(line.dataTypes, 'kinds of data, each once').toEqual(['contacts', 'notes', 'tickets']);
  });
  test.each<[string, Connection['flow'][], GraphLine['flow']]>([
    ['forward', ['forward', 'forward'], 'forward'], ['reverse', ['reverse'], 'reverse'], ['forward + reverse', ['forward', 'reverse'], 'both'],
    ['both', ['both', 'forward'], 'both'], ['some unknown', ['unknown', 'forward'], 'forward'], ['all unknown', ['unknown', 'unknown'], 'unknown'],
  ])('the direction follows the data: %s', (_, flows, expected) => {
    const graph = overview(small(flows.map((flow, i) => link(`c${i}`, 'system:a', 'system:b', { flow }))), ALL);
    expect(graph.lines[0]).toMatchObject({ a: 'system:a', b: 'system:b', flow: expected });
  });
  test('the direction is that of the data, whichever end a connection starts from', () => {
    const graph = overview(small([link('one', 'system:a', 'system:b'), link('two', 'system:b', 'system:a', { flow: 'reverse' })]), ALL);
    expect(graph.lines[0]!.flow).toBe('forward');
    expect(lineOf(around(small([link('one', 'system:b', 'system:a')]), { kind: 'system', id: 'a' }, ALL), 'system:a', 'system:b')).toMatchObject({ a: 'system:a', flow: 'reverse' });
  });
});

describe('disabled connections and unknown directions on a line', () => {
  const off = { status: 'disabled' } as const;
  test.each<[string, Partial<Connection>[], Partial<GraphLine>]>([
    ['a disabled one does not set the level', [{ accessLevel: 'admin', ...off }, { accessLevel: 'read' }], { level: 'read', disabled: 1, connectionIds: ['c1', 'c0'] }],
    ['a disabled one does not set the direction', [{ flow: 'reverse', ...off }, { flow: 'forward' }], { flow: 'forward', disabled: 1 }],
    ['nor hides that the direction is unknown', [{ flow: 'forward', ...off }, { flow: 'unknown' }], { flow: 'unknown', hasUnknownFlow: true }],
    ['nor makes one unknown', [{ flow: 'unknown', ...off }, { flow: 'forward' }], { flow: 'forward', hasUnknownFlow: false }],
    ['if all are disabled, all count', [{ accessLevel: 'read', flow: 'reverse', ...off }, { accessLevel: 'admin', flow: 'forward', ...off }], { level: 'admin', flow: 'both', disabled: 2 }],
    ['an unknown status counts as in use', [{ accessLevel: 'admin', flow: 'reverse', status: 'unknown' }, { accessLevel: 'read', flow: 'forward' }], { level: 'admin', flow: 'both', disabled: 0 }],
    ['a known direction beside an unknown one', [{ flow: 'forward' }, { flow: 'unknown' }], { flow: 'forward', hasUnknownFlow: true }],
    ['only known directions', [{ flow: 'forward' }, { flow: 'reverse' }], { flow: 'both', hasUnknownFlow: false }],
  ])('%s', (_, connections, expected) => {
    const data = small(connections.map((more, i) => link(`c${i}`, 'system:a', 'system:b', more)));
    expect(overview(data, ALL).lines[0], 'overview').toMatchObject(expected);
    expect(around(data, { kind: 'system', id: 'a' }, ALL).lines[0], 'around').toMatchObject(expected);
  });
  test('around a center, the highest access in use comes first', () => {
    const data = small([
      link('b-off', 'system:a', 'system:b', { accessLevel: 'admin', ...off }), link('b-on', 'system:a', 'system:b', { accessLevel: 'read' }),
      link('c-on', 'system:a', 'system:c', { accessLevel: 'write' }),
    ]);
    expect(around(data, { kind: 'system', id: 'a' }, ALL).nodes.map(({ id }) => id), 'with disabled ones').toEqual(['system:a', 'system:c', 'system:b']);
    const without = around(data, { kind: 'system', id: 'a' }, { ...ALL, disabled: false });
    expect(without.nodes.map(({ id }) => id), 'without').toEqual(['system:a', 'system:c', 'system:b']);
    expect(lineOf(without, 'system:a', 'system:b')).toMatchObject({ level: 'read', disabled: 0, connectionIds: ['b-on'] });
    expect(without.hidden.disabled).toBe(1);
  });
});

describe('what the switches hide of a line', () => {
  const [off, signIn] = [{ status: 'disabled' } as const, { accessLevel: 'sign-in' } as const];
  const A = { kind: 'system', id: 'a' } as const;
  type Expected = [Partial<GraphLine> | undefined, boolean?];
  /** One disabled admin connection and one that signs in only, with the status given. */
  const pair = (status: Connection['status']) => small([
    link('off', 'system:a', 'system:b', { accessLevel: 'admin', ...off }), link('sso', 'system:b', 'system:a', { ...signIn, status }),
  ]);
  const both: Partial<GraphLine> = { connectionIds: ['sso', 'off'], disabled: 1, hidden: 0, hiddenInUse: 0, level: 'sign-in', flow: 'reverse' };
  const onlyOff: Partial<GraphLine> = { connectionIds: ['off'], disabled: 1, hidden: 1, hiddenInUse: 1, level: 'admin', flow: 'forward' };
  const onlySignIn: Partial<GraphLine> = { connectionIds: ['sso'], disabled: 0, hidden: 1, hiddenInUse: 0, level: 'sign-in', flow: 'reverse' };
  describe.each(['enabled', 'unknown'] as const)('one disabled, and one for sign-in whose status is %s', (status) => {
    test.each<[string, Expected]>([
      ['sign-in only: true, disabled: true', [both, false]], ['sign-in only: false, disabled: true', [onlyOff, false]],
      ['sign-in only: true, disabled: false', [onlySignIn, false]], ['sign-in only: false, disabled: false', [undefined]],
    ])('%s', (switches, [expected, isOff]) => {
      const o = SWITCHES.find((one) => say(one) === switches)!;
      for (const [name, graph] of [['overview', overview(pair(status), o)], ['around', around(pair(status), A, o)]] as const) {
        const [line] = graph.lines;
        if (!expected) {
          expect(line, `${name}: no line`).toBeUndefined();
          expect(graph.hidden, `${name}: counted for the page`).toEqual({ signInOnly: 1, disabled: 1 });
          continue;
        }
        expect(line, name).toMatchObject(expected);
        expect(isLineOff(line!), `${name}: off`).toBe(isOff);
        expect(isLineNeutral(line!), `${name}: neutral`).toBe(expected === onlyOff);
      }
    });
  });
  test('a connection that may do more, or work, as a source reports, is never hidden, and is drawn as recorded', () => {
    const data = { ...small([
      link('sso', 'system:a', 'system:b', signIn), link('off', 'system:a', 'system:c', off), link('both', 'system:b', 'system:c', { ...signIn, ...off }), link('plain', 'system:b', 'system:b', { ...signIn, ...off }),
    ]), neverHidden: neverHidden([
      { entityId: 'sso', field: 'accessLevel', value: 'admin' }, { entityId: 'off', field: 'status', value: 'enabled' }, { entityId: 'both', field: 'status', value: 'unknown' }, { entityId: 'plain', field: 'turnOff', value: 'x' },
      { entityId: 'plain', field: 'status', value: 'disabled' }, { entityId: 'plain', field: 'accessLevel', value: 'sign-in' },
    ]) };
    const ids = (o: typeof ALL) => [...drawn(overview(data, o))].sort();
    expect(ids({ signInOnly: false, disabled: false }), 'both off').toEqual(['off', 'sso']);
    expect(overview(data, { signInOnly: false, disabled: false }).hidden, 'one more access report is needed for "both"').toEqual({ signInOnly: 1, disabled: 1 });
    expect(ids({ signInOnly: true, disabled: false }), 'disabled off').toEqual(['both', 'off', 'sso']);
    expect(ids({ signInOnly: false, disabled: true }), 'sign-in only off').toEqual(['off', 'sso']);
    const lines = overview(data, { signInOnly: false, disabled: false }).lines;
    expect(lines.map(({ level, disabled }) => [level, disabled])).toEqual([['sign-in', 0], ['read', 1]]);
    expect(drawn(around(data, A, { signInOnly: false, disabled: false })), 'around').toEqual(new Set(['off', 'sso']));
  });
  test('a line is off if the hidden ones are disabled too', () => {
    const [line] = overview(small([link('off', 'system:a', 'system:b', off), link('both', 'system:a', 'system:b', { ...signIn, ...off })]), { signInOnly: false, disabled: true }).lines;
    expect(line).toMatchObject({ connectionIds: ['off'], hidden: 1, hiddenInUse: 0 });
    expect(isLineOff(line!), 'off').toBe(true);
    expect(isLineNeutral(line!), 'neutral').toBe(false);
  });
  test('each hidden one counts once on a line, and on both lines of a vendor that only provides it', () => {
    const data = small([
      link('one', 'system:b', 'system:c', { vendorId: 'v' }), link('two', 'system:b', 'system:c', { vendorId: 'v', ...signIn }), link('loop', 'system:b', 'system:b', { vendorId: 'v', ...signIn }),
    ]);
    const graph = around(data, { kind: 'vendor', id: 'v' }, { signInOnly: false, disabled: true });
    expect(lineOf(graph, 'vendor:v', 'system:b'), 'B').toMatchObject({ hidden: 2, hiddenInUse: 2 });
    expect(lineOf(graph, 'vendor:v', 'system:c'), 'C').toMatchObject({ hidden: 1, hiddenInUse: 1 });
    expect(graph.hidden.signInOnly).toBe(2);
  });
  test('in the overview, every label that says what is hidden has room for two numbers of two digits', () => {
    const alone = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((id) => [link(`${id}1`, `system:${id}`, `system:${id}`), link(`${id}2`, `system:${id}`, `system:${id}`, signIn)]);
    for (const links of [alone, [...alone, link('ab', 'system:a', 'system:b'), link('ab2', 'system:a', 'system:b', signIn)]]) {
      const placed = place(overview({ ...small(links), systems: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => system(id)) }, { signInOnly: false, disabled: true }), 'wide');
      expect(placed.lines.length).toBeGreaterThan(2);
      // 188 px of text in the widest usual font, the space beside it and the edges. e2e/chart.spec.ts measures it.
      for (const line of placed.lines) expect(placed.at[line.id]!.w, line.id).toBeGreaterThanOrEqual(214);
      const boxes = Object.entries(placed.at);
      expect(boxes.flatMap(([id, p], i) => boxes.slice(i + 1).filter(([, q]) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map(([other]) => `${id} and ${other}`))).toEqual([]);
      for (const [id, { x, w }] of boxes) expect(x + w, id).toBeLessThanOrEqual(placed.width);
      expect(placed.width, 'a sheet of paper').toBeLessThanOrEqual(1101);
    }
  });
  test('labels that need a line more for it do not overlap anything', () => {
    const data = small([
      ...['b', 'c'].flatMap((id) => [link(`${id}1`, 'system:a', `system:${id}`), link(`${id}2`, 'system:a', `system:${id}`)]),
      link('loop', 'system:a', 'system:a'), link('b3', 'system:a', 'system:b', signIn), link('loop2', 'system:a', 'system:a', signIn),
    ]);
    const o = { signInOnly: false, disabled: true };
    for (const [name, placed] of [
      ['wide', place(around(data, A, o), 'wide', 'system:a')], ['tall', place(around(data, A, o), 'tall', 'system:a')], ['overview', place(overview(data, o), 'wide')], ['tall overview', place(overview(data, o), 'tall')],
    ] as const) {
      const boxes = Object.entries(placed.at);
      const overlaps = boxes.flatMap(([id, p], i) => boxes.slice(i + 1).filter(([, q]) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map(([other]) => `${id} and ${other}`));
      expect(overlaps, name).toEqual([]);
      for (const line of placed.lines) {
        expect(placed.at[line.id]!.h, `${name}: ${line.id}`).toBe(line.id === 'system:a|system:c' ? 60 : 76);
        const { label } = placed.routes[line.id]!;
        if (label) expect(placed.at[label]!.y - placed.at[line.id]!.y, `${name}: ${line.id} touches its box`).toBe(placed.at[line.id]!.h);
      }
      expect(Math.max(...boxes.map(([, { y, h }]) => y + h)), `${name}: inside`).toBeLessThanOrEqual(placed.height);
    }
    const wide = place(around(data, A, o), 'wide', 'system:a');
    const [center, first] = [wide.at['system:a']!, wide.at['system:a|system:b']!];
    expect(first.y - center.y - center.h, 'the space for the lines above the first row').toBe(32);
    expect(wide.at['system:b']!.y, 'the boxes of a row start at the same height').toBe(wide.at['system:c']!.y);
  });
});

describe('nothing is dropped without a count', () => {
  test.each([1, 12, 55, 120])('%i ends: every end is drawn or counted as hidden', (n) => {
    for (const o of SWITCHES) {
      const { nodes, lines, hidden } = around(many(n), HUB, o);
      expect(nodes.length - 1 + hidden.signInOnly + hidden.disabled, `ends, ${say(o)}`).toBe(n);
      expect(lines.length, `lines, ${say(o)}`).toBe(nodes.length - 1);
      if (o.signInOnly) expect(hidden.signInOnly, `sign-in only, ${say(o)}`).toBe(0);
      if (o.disabled) expect(hidden.disabled, `disabled, ${say(o)}`).toBe(0);
    }
  });
  const odd = small([
    link('to-unknown', 'system:a', 'system:nowhere'), link('from-unknown-vendor', 'vendor:nobody', 'system:a'), link('no-end', 'system:a', null),
    link('itself', 'system:a', 'system:a'), link('vendors', 'vendor:v', 'vendor:w'), link('vendor-itself', 'vendor:v', 'vendor:v'),
    link('by-v', 'system:b', 'system:c', { vendorId: 'v' }), link('by-v-once', 'system:b', 'system:b', { vendorId: 'v' }), link('sign-in', 'system:a', 'system:b', { accessLevel: 'sign-in' }), link('off', 'vendor:v', 'system:b', { status: 'disabled' }),
  ]);
  test('in the overview, every connection is on a line, hidden, or outside it because an end is a vendor', () => {
    for (const o of SWITCHES) {
      const graph = overview(odd, o);
      expect(drawn(graph).size + graph.hidden.signInOnly + graph.hidden.disabled + outsideOverview(odd), say(o)).toBe(odd.connections.length);
    }
    expect(outsideOverview(odd)).toBe(4);
  });
  test('around a system: an end that is not loaded, one that is not recorded, and the system itself', () => {
    const graph = around(odd, { kind: 'system', id: 'a' }, ALL);
    expect([...drawn(graph)].sort()).toEqual(['from-unknown-vendor', 'itself', 'no-end', 'sign-in', 'to-unknown']);
    expect(graph.nodes.map(({ id, name }) => [id, name])).toEqual([
      ['system:a', 'A'], ['system:nowhere', 'nowhere'], ['system:b', 'B'], ['vendor:nobody', 'nobody'], ['system:?', 'Not recorded'],
    ]);
    expect(lineOf(graph, 'system:a', 'system:a')?.connectionIds, 'itself').toEqual(['itself']);
  });
  test('what we use or sell comes first, then what is not known, and last what is no concern of ours', () => {
    const groups = [['v-clients', 'clients', 'admin'], ['v-unused', 'unused', 'admin'], ['v-unknown', 'unknown', 'admin'], ['v-sold', 'sold', 'read'], ['v-both', 'both', 'write'], ['v-internal', 'internal', 'read']] as const;
    const data = { ...small(groups.map(([id, , accessLevel]) => link(id, `vendor:${id}`, 'system:a', { vendorId: id, accessLevel }))), vendors: groups.map(([id, group]) => vendor(id, group)) };
    const graph = around({ ...data, connections: [...data.connections, link('own', 'system:a', 'system:b', { accessLevel: 'user-read' })] }, { kind: 'system', id: 'a' }, ALL);
    // In each part, the highest access first, and a system is ours.
    expect(graph.nodes.map(({ id, group }) => [id, group])).toEqual([
      ['system:a', null], ['vendor:v-both', 'both'], ['vendor:v-internal', 'internal'], ['vendor:v-sold', 'sold'], ['system:b', null], ['vendor:v-unknown', 'unknown'], ['vendor:v-unused', 'unused'], ['vendor:v-clients', 'clients'],
    ]);
    const { at } = place(graph, 'tall', 'system:a');
    expect(graph.nodes.map(({ id }) => id).toSorted((a, b) => at[a]!.y - at[b]!.y), 'from top to bottom').toEqual(graph.nodes.map(({ id }) => id));
  });
  test('around a vendor: what it connects to, and both ends of a connection that it only provides', () => {
    const graph = around(odd, { kind: 'vendor', id: 'v' }, ALL);
    expect([...drawn(graph)].sort()).toEqual(['by-v', 'by-v-once', 'off', 'vendor-itself', 'vendors']);
    expect(lineOf(graph, 'vendor:v', 'system:b'), 'data leaves B').toMatchObject({ connectionIds: ['by-v', 'by-v-once', 'off'] });
    expect(lineOf(graph, 'vendor:v', 'system:c'), 'and reaches C').toMatchObject({ connectionIds: ['by-v'], flow: 'forward' });
    expect(lineOf(graph, 'vendor:v', 'vendor:w')?.connectionIds).toEqual(['vendors']);
    expect(lineOf(graph, 'vendor:v', 'vendor:v')?.connectionIds).toEqual(['vendor-itself']);
  });
  test('around a vendor, its own systems belong to its box', () => {
    const graph = around(map, { kind: 'vendor', id: 'parentco' }, ALL);
    expect(graph.nodes.map((node) => node.id)).toEqual(['vendor:parentco', 'vendor:awkward', 'vendor:formula']);
    expect(lineOf(graph, 'vendor:parentco', 'vendor:formula'), 'one from Docs and one to Desk').toMatchObject({ connectionIds: ['docs-reader', 'old-desk'], disabled: 1, flow: 'forward', level: 'read' });
  });
  test('a connection that is disabled and signs in only is counted once', () => {
    const both = small([link('x', 'system:a', 'system:b', { accessLevel: 'sign-in', status: 'disabled' })]);
    expect(overview(both, { signInOnly: false, disabled: false }).hidden).toEqual({ signInOnly: 0, disabled: 1 });
    expect(overview(both, { signInOnly: false, disabled: true }).hidden).toEqual({ signInOnly: 1, disabled: 0 });
  });
  test('a center that is not loaded is still there', () => {
    expect(around(small([]), { kind: 'system', id: 'gone' }, ALL)).toEqual({ nodes: [{ id: 'system:gone', kind: 'system', recordId: 'gone', name: 'gone', dataItems: 0, records: null, group: null, reach: null }], lines: [], hidden: { signInOnly: 0, disabled: 0 } });
  });
});

describe('boxes', () => {
  test('a vendor and a system with the same ID are two boxes', () => {
    const graph = around({ ...small([link('x', 'vendor:same', 'system:same')]), systems: [system('same')], vendors: [vendor('same')] }, { kind: 'system', id: 'same' }, ALL);
    expect(graph.nodes.map((node) => node.id)).toEqual([nodeId('system', 'same'), nodeId('vendor', 'same')]);
  });
  const held = (...latest: (number | undefined)[]) => ({ ...small([]), dataItems: latest.map((count) => ({ vendorId: null, systemId: 'a', counts: count === undefined ? [] : [{ count }, { count: 7 }] })) });
  test.each<[string, (number | undefined)[], number | null]>([
    ['nothing held', [], null], ['the newest count of each kind', [5, 10], 15], ['zero is a count', [0], 0], ['no total while one kind is not counted', [5, undefined], null],
  ])('records: %s', (_, latest, records) => {
    expect(overview(held(...latest), ALL).nodes.find((node) => node.recordId === 'a')).toMatchObject({ dataItems: latest.length, records });
  });
  test('a vendor holds what its systems hold', () => {
    expect(around(map, { kind: 'vendor', id: 'parentco' }, ALL).nodes[0]).toMatchObject({ dataItems: 2 });
  });
  test('the overview has systems only, those without a connection too', () => {
    const graph = overview(map, ALL);
    expect(graph.nodes.map((node) => node.id)).toEqual(['system:desk', 'system:docs', 'system:mail']);
    expect(graph.lines).toEqual([]);
    expect(outsideOverview(map)).toBe(map.connections.length);
  });
});

test('no sensitive marker or finding is in a graph', () => {
  const graphs = [overview(map, ALL), ...rows.vendor.map(({ id }) => around(map, { kind: 'vendor', id: id! }, ALL)), ...rows.system.map(({ id }) => around(map, { kind: 'system', id: id! }, ALL))];
  for (const graph of graphs) {
    const text = JSON.stringify([graph, place(graph, 'tall')]);
    for (const marker of ['LOCATION-MARKER', 'FINDING-MARKER', 'TITLE-MARKER', 'REF-MARKER', 'NOTES-MARKER', 'PAYMENT-MARKER', '1password', 'over-privileged']) expect(text, `${marker} around ${graph.nodes[0]!.id}`).not.toContain(marker);
  }
});

/** 40 systems in a few groups, with circles, a system connected to itself and some with nothing. */
const web: MapData = {
  ...small([]), systems: Array.from({ length: 40 }, (_, i) => ({ ...system(`s${i}`), name: i % 5 ? `System ${i}` : `A system with a name that is much too long for one line, number ${i}` })),
  connections: Array.from({ length: 45 }, (_, i) => link(`c${i}`, `system:s${i % 11}`, `system:s${(i * i + 3) % 30}`, { flow: (['forward', 'reverse', 'both', 'unknown'] as const)[i % 4]! })),
};
const GRAPHS: [string, Graph, string | undefined][] = [
  ...[1, 12, 55, 120].map((n): [string, Graph, string] => [`${n} ends`, around(many(n), HUB, ALL), 'system:hub']),
  ['a system with a connection to itself', around(small([link('self', 'system:a', 'system:a'), link('x', 'system:a', 'system:b')]), { kind: 'system', id: 'a' }, ALL), 'system:a'],
  ['a system alone', around(small([]), { kind: 'system', id: 'a' }, ALL), 'system:a'],
  ['the overview', overview(web, ALL), undefined],
  ['the overview without connections', overview(map, ALL), undefined],
  ['nothing', { nodes: [], lines: [], hidden: { signInOnly: 0, disabled: 0 } }, undefined],
];
describe.each(['wide', 'tall'] as const)('placed %s', (shape) => {
  describe.each(GRAPHS)('%s', (_, graph, centerId) => {
    const placed = place(graph, shape, centerId);
    const boxes = Object.entries(placed.at);
    test('every box and every label has a place, and none overlap', () => {
      expect(boxes.map(([id]) => id).sort()).toEqual([...graph.nodes, ...graph.lines].map(({ id }) => id).sort());
      const overlaps = boxes.flatMap(([id, p], i) => boxes.slice(i + 1).filter(([, q]) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map(([other]) => `${id} and ${other}`));
      expect(overlaps).toEqual([]);
    });
    test('everything is inside', () => {
      for (const [id, { x, y, w, h }] of boxes) expect([x >= 0, y >= 0, x + w <= placed.width, y + h <= placed.height], id).toEqual([true, true, true, true]);
      for (const [id, { shared, own }] of Object.entries(placed.routes)) {
        for (const { x, y } of [...shared, ...own]) expect([x >= 0, y >= 0, x <= placed.width, y <= placed.height], `${id} at ${x}, ${y}`).toEqual([true, true, true, true]);
      }
    });
    test('no line runs behind a box, or behind the label of another line', () => {
      if (centerId) return; // around a center, the lines that go down share their way
      const behind = graph.lines.filter((line) => line.a !== line.b && shape === 'wide').flatMap(({ id }) => {
        const { own } = placed.routes[id]!;
        const points = own.slice(1).flatMap((to, i) => Array.from({ length: 101 }, (_, n) => ({ x: own[i]!.x + ((to.x - own[i]!.x) * n) / 100, y: own[i]!.y + ((to.y - own[i]!.y) * n) / 100 })));
        return boxes.filter(([other, box]) => other !== id && points.some(({ x, y }) => x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h)).map(([other]) => `${id} behind ${other}`);
      });
      expect(behind).toEqual([]);
    });
    test('every line has a route', () => {
      for (const { id } of graph.lines) expect(placed.routes[id]?.own.length, id).toBeGreaterThan(1);
    });
    test('a label that belongs to a box sits on top of it, or on another label that does', () => {
      for (const { id } of graph.lines) {
        const { label } = placed.routes[id]!;
        if (label === null) continue;
        const [mine, box] = [placed.at[id]!, placed.at[label]!];
        const stack = graph.lines.filter((line) => placed.routes[line.id]!.label === label).length;
        expect([mine.x, mine.w], id).toEqual([box.x, box.w]);
        expect(box.y - mine.y, `${id} above its box`).toBeGreaterThanOrEqual(mine.h);
        expect(box.y - mine.y, `${id} next to its box`).toBeLessThanOrEqual(stack * mine.h);
      }
    });
    test('the same graph gives the same result, whatever was placed before', () => {
      place(overview(web, ALL), 'wide');
      expect(place(structuredClone(graph), shape, centerId)).toEqual(placed);
    });
  });
});
test.each([1, 2, 3])('on a screen with room for %i columns, a wide chart is that wide, and no boxes overlap', (columns) => {
  const placed = place(around(many(55), HUB, ALL), 'wide', 'system:hub', columns);
  expect(placed.width).toBeLessThanOrEqual(Math.max(360, columns * 272));
  expect(new Set(placed.nodes.slice(1).map((node) => placed.at[node.id]!.x)).size, 'columns').toBe(columns);
  const boxes = Object.entries(placed.at);
  const overlaps = boxes.flatMap(([id, p], i) => boxes.slice(i + 1).filter(([, q]) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).map(([other]) => `${id} and ${other}`));
  expect(overlaps).toEqual([]);
});
test('the order of the records makes no difference', () => {
  const turned: MapData = { systems: web.systems.toReversed(), vendors: web.vendors.toReversed(), connections: web.connections.toReversed(), dataItems: [], neverHidden: NEVER };
  expect(place(overview(turned, ALL), 'wide')).toEqual(place(overview(web, ALL), 'wide'));
});
test('a phone gets one column that fits 360 px, with the highest access first', () => {
  const placed = place(around(many(120), HUB, ALL), 'tall', 'system:hub');
  expect(placed.width).toBeLessThanOrEqual(328);
  const inOrder = placed.nodes.map((node) => placed.at[node.id]!);
  expect(new Set(inOrder.slice(1).map((box) => box.x)).size, 'one column').toBe(1);
  expect(inOrder.map((box) => box.y), 'from top to bottom').toEqual(inOrder.map((box) => box.y).toSorted((a, b) => a - b));
  const levels = placed.lines.map((line) => ACCESS_LEVELS.indexOf(line.level));
  expect(levels, 'highest first').toEqual(levels.toSorted((a, b) => a - b));
});
test('a wide screen gets rows with the highest access first', () => {
  const placed = place(around(many(55), HUB, ALL), 'wide', 'system:hub');
  expect(placed.width).toBeLessThanOrEqual(1088);
  const inOrder = placed.nodes.slice(1).map((node) => placed.at[node.id]!);
  expect(new Set(inOrder.map((box) => box.x)).size, 'columns').toBeGreaterThan(2);
  const rowsOf = inOrder.map((box) => box.y);
  expect(rowsOf, 'row after row').toEqual(rowsOf.toSorted((a, b) => a - b));
});
