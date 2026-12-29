import { describe, expect, test } from 'vitest';
import type { ExportedConnection, FlowchartAnswer } from '../../src/shared/api.ts';
import { chartsOf, disagreeing } from '../../src/shared/flowchart.ts';
import { ACCESS_LABELS } from '../../src/shared/format.ts';
import type { Placed } from '../../src/shared/layout.ts';
import { SHEET, type SheetInfo, printSvg, sheetsOf } from '../../src/shared/printSvg.ts';
import { GROUPS, type Group } from '../../src/shared/relationship.ts';
import { ACCESS_LEVELS, FLOWS } from '../../src/shared/values.ts';
import { FACTS_OF, NOT_ANSWERED } from '../fixture.ts';

// Here and not in the Worker's tests, because those have no DOMParser.

const AWKWARD = `O'Brien "A" <b>|x]&amp; <script>alert(1)</script> \u0001`;
const ALL = { signInOnly: true, disabled: true };
const connection = (id: string, more: Partial<ExportedConnection> = {}): ExportedConnection => ({
  id, orgId: 'example-org', vendorId: 'v0', name: id, fromVendorId: null, fromSystemId: 'hub', toVendorId: 'v0', toSystemId: null, flow: 'forward', dataTypes: [], accessLevel: 'read', accessBy: 'to', status: 'enabled', turnOff: null, ...more,
});
const answerOf = (connections: ExportedConnection[], names: Record<string, string> = {}, groups: Record<string, Group> = {}): FlowchartAnswer => {
  const [vendors, systems] = [new Set(connections.flatMap((c) => [c.vendorId, c.fromVendorId, c.toVendorId])), new Set(['hub', ...connections.flatMap((c) => [c.fromSystemId, c.toSystemId])])];
  const ids = (set: Set<string | null>) => [...set].filter((id) => id !== null).map((id) => ({ id, name: names[id] ?? `Example ${id}`, archived: 0 as const, ...NOT_ANSWERED }));
  return {
    at: '2026-01-02T20:04:00Z', by: 'a@example.com', collected: '2026-01-02', notice: null, vendors: ids(vendors).map((v) => ({ ...v, ...FACTS_OF[groups[v.id] ?? 'unknown'] })), systems: ids(systems).map((s) => ({ ...s, vendorId: null })), connections, dataItems: [], reports: [],
    leftOut: { items: 3, locations: 1, findings: 2, links: 1, archived: { vendor: 1, vendor_use: 0, system: 0, connection: 2, data_item: 0 } },
  };
};
/** A system with `n` vendors, with every level, direction and status. */
const hub = (n: number) => answerOf(Array.from({ length: n }, (_, i) => connection(`c${i}`, {
  vendorId: `v${i}`, toVendorId: `v${i}`, accessLevel: ACCESS_LEVELS[i % ACCESS_LEVELS.length]!, flow: FLOWS[i % 4]!, status: i % 9 === 8 ? 'disabled' : 'enabled',
})), { v3: 'A vendor whose name is so long that it needs more than the two lines that a box has for it on any sheet' });
const INFO = { at: '2 Jan 2026, 15:04 EST', by: 'a@example.com', collected: 'Data collected 2 Jan 2026' };

const sheets = (answer: FlowchartAnswer, id: string, switches = ALL) => {
  const chart = chartsOf(answer, switches).find((c) => c.id === id)!;
  const info = { title: chart.title, leftOut: chart.leftOut, centerId: chart.centerId, disagrees: disagreeing(answer), ...INFO };
  const placed = sheetsOf(chart.graph!, info);
  return placed.map((p, i) => ({ placed: p, svg: printSvg(p, { ...info, sheet: { number: i + 1, of: placed.length } }) }));
};
const parse = (svg: string) => {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(document.querySelector('parsererror')?.textContent, 'it is XML').toBeUndefined();
  return document.documentElement;
};
const textsOf = (root: Element) => [...root.querySelectorAll('text')].map((t) => t.textContent!);
const number = (element: Element, name: string) => Number(element.getAttribute(name) ?? 0);

describe('one sheet', () => {
  test('is XML with an awkward name, and says the whole name in a title', () => {
    const root = parse(sheets(answerOf([connection('c')], { v0: AWKWARD }), 'system-hub')[0]!.svg);
    const titles = [...root.querySelectorAll('title')].map((t) => t.textContent);
    expect(titles).toContain(`${AWKWARD.replace('\u0001', '')}, vendor, relationship not known yet, connected, holds data: not confirmed, can read data elsewhere`);
    expect(root.querySelector('script, b')).toBeNull();
  });
  test('a long name is shortened, with all of it in the title', () => {
    const root = parse(sheets(hub(8), 'system-hub')[0]!.svg);
    const box = [...root.querySelectorAll('g')].find((g) => g.firstElementChild?.textContent?.startsWith('A vendor whose name'))!;
    expect(box.firstElementChild!.textContent).toContain('for it on any sheet, vendor');
    expect(textsOf(box), 'two of the name, the relationship and the three facts').toHaveLength(6);
    expect(textsOf(box)[1]).toMatch(/…$/);
  });
  test('says in words what each vendor is to us, and shows with its edge which matter most', () => {
    const groups = Object.fromEntries(GROUPS.map((group) => [`v-${group}`, group]));
    const answer = answerOf(GROUPS.toReversed().map((group) => connection(group, { vendorId: `v-${group}`, toVendorId: `v-${group}` })), {}, groups);
    const root = parse(sheets(answer, 'system-hub')[0]!.svg);
    const boxes = [...root.querySelectorAll('g')].filter((g) => /, vendor, /.test(g.firstElementChild?.textContent ?? ''));
    const WORDS = { both: 'Internal and sold to clients', internal: 'Internal', sold: 'Sold to clients', unknown: 'Relationship not known yet', unused: 'Marked as not in use', clients: 'Marked as clients only' };
    expect(boxes.map((box) => box.firstElementChild!.textContent).sort()).toEqual(GROUPS.map((group) => `Example v-${group}, vendor, ${WORDS[group].toLowerCase()}, connected, holds data: not confirmed, can read data elsewhere`).sort());
    for (const group of GROUPS) {
      const box = boxes.find((g) => g.firstElementChild!.textContent!.startsWith(`Example v-${group},`))!;
      expect(textsOf(box), group).toContain(WORDS[group]);
      expect(box.querySelectorAll('rect'), `${group}: a double edge`).toHaveLength(['both', 'internal', 'sold'].includes(group) ? 2 : 1);
    }
    const top = (group: string) => number(boxes.find((g) => g.firstElementChild!.textContent!.startsWith(`Example v-${group},`))!.querySelector('rect')!, 'y');
    expect(top('both'), 'first').toBeLessThan(top('clients'));
    const words = textsOf(root).join(' ');
    for (const text of ['Double edge', 'Gray edge']) expect(words, 'the legend').toContain(text);
  });
  test('stands alone: no script, event, address, font or style from elsewhere', () => {
    const { svg } = sheets(answerOf([connection('c', { name: 'https://x.example.com' })], { v0: `" onload="alert(1)` }), 'system-hub')[0]!;
    const root = parse(svg);
    for (const element of [root, ...root.querySelectorAll('*')]) {
      expect(['svg', 'g', 'title', 'rect', 'path', 'text'], element.tagName).toContain(element.tagName);
      for (const { name, value } of element.attributes) {
        expect(name, `an attribute of ${element.tagName}`).not.toMatch(/^on|href|src|style/i);
        if (name !== 'xmlns') expect(value, name).not.toMatch(/url\(|:\/\//);
      }
    }
    expect(svg).not.toMatch(/<\?xml-stylesheet|<!DOCTYPE|<!ENTITY|@import/);
  });
  test('has the title, the date, who made it, the sheet number and what is left out', () => {
    const texts = textsOf(parse(sheets(hub(3), 'system-hub')[0]!.svg));
    for (const text of ['Connections of Example hub', 'Sheet 1 of 1', 'Made 2 Jan 2026, 15:04 EST by a@example.com · Data collected 2 Jan 2026']) expect(texts, text).toContain(text);
    const all = texts.join(' ');
    for (const text of ['Password manager details (3 items)', 'Where credentials are kept (1 connection)', 'Findings, flags and priorities (2 connections)', 'Archived records (1 vendor, 2 connections)', 'Password manager links in other text (1 removed)', 'The data, access detail, sign-in, owner, last use and last review of each connection', 'Contracts, contacts and notes']) expect(all, text).toContain(text);
  });
  test('has the notice on each sheet', () => {
    const { graph, title, leftOut } = chartsOf(hub(8), { signInOnly: true, disabled: true }).find(({ id }) => id === 'system-hub')!;
    const info: SheetInfo = { ...INFO, title, leftOut, notice: 'Demo data. All of it is made up.' };
    for (const sheet of sheetsOf(graph!, info)) expect(textsOf(parse(printSvg(sheet, info))).join(' ')).toContain('Demo data. All of it is made up.');
  });
  test('says the access level and the direction of each line in words', () => {
    const { svg, placed } = sheets(hub(8), 'system-hub')[0]!;
    const labels = [...parse(svg).querySelectorAll('g')].filter((g) => /connection/.test(g.firstElementChild?.textContent ?? '') && g.firstElementChild?.tagName === 'title');
    expect(labels).toHaveLength(8);
    for (const [i, line] of placed.lines.entries()) {
      const texts = textsOf(labels[i]!);
      expect(texts[0], line.id).toBe(ACCESS_LABELS[line.level]);
      expect(texts[1], line.id).toBe('1 connection');
      expect(texts[2], line.id).toMatch({ forward: /^From Example hub/, reverse: /^To Example hub/, both: /^Both ways with/, unknown: /^Direction unknown/ }[line.flow]);
    }
  });
  test('a line is dashed if all are disabled, and gray if others are left out', () => {
    const way = (connections: ExportedConnection[], switches = ALL) => {
      const { svg, placed } = sheets(answerOf(connections), 'system-hub', switches)[0]!;
      const drawn = placed.routes[placed.lines[0]!.id]!.own.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
      const path = parse(svg).querySelector(`path[d="${drawn}"]`)!;
      return [path.getAttribute('stroke'), path.hasAttribute('stroke-dasharray')];
    };
    const [on, off, signIn] = [connection('on'), connection('off', { status: 'disabled' }), connection('sign-in', { accessLevel: 'sign-in' })];
    expect(way([on, off]), 'one works').toEqual(['#000000', false]);
    expect(way([off]), 'none works').toEqual(['#000000', true]);
    expect(way([off, signIn], { signInOnly: false, disabled: true }), 'one that is left out works').toEqual(['#8c8c8c', false]);
  });
  test('the legend explains each of them', () => {
    const texts = textsOf(parse(sheets(hub(3), 'system-hub')[0]!.svg));
    for (const start of ['The center', 'Data moves the way', 'No arrow', 'Dashed', 'Gray', 'Thin']) expect(texts.some((text) => text.startsWith(start)), start).toBe(true);
    expect(textsOf(parse(sheets(hub(3), 'overview')[0]!.svg)).some((text) => text.startsWith('The center')), 'an overview has no center').toBe(false);
  });
  const MARK = '* A source disagrees with what this chart shows. The table of the chart has what it reported.';
  const reported = (entityId: string, field: string, value: string) => ({ entityId, field, value, source: 'demo-pull', observedAt: '2026-01-03T06:00:00Z' });
  test.each([['accessLevel', 'write'], ['status', 'enabled'], ['flow', 'both'], ['toSystemId', 'other']])('marks the label if a source disagrees about %s, and explains the mark', (field, value) => {
    const answer = answerOf([connection('on'), connection('off', { status: 'disabled', vendorId: 'v1', toVendorId: 'v1' })]);
    const labels = (root: Element) => [...root.querySelectorAll('g')].filter((g) => /\d connection/.test(g.querySelector(':scope > title')?.textContent ?? '')).map((g) => [g.querySelector('title')!.textContent!.endsWith(', a source disagrees'), textsOf(g)[0]!]);
    const before = parse(sheets(answer, 'system-hub')[0]!.svg);
    expect(labels(before)).toEqual([[false, 'Can read data'], [false, 'Can read data']]);
    expect(textsOf(before), 'only where it is needed').not.toContain(MARK);
    answer.reports = [reported('off', field, value)];
    const after = parse(sheets(answer, 'system-hub')[0]!.svg);
    expect(labels(after)).toEqual([[false, 'Can read data'], [true, '* Can read data']]);
    expect(textsOf(after)).toContain(MARK);
  });
  test('works without any system', () => {
    expect(textsOf(parse(sheets({ ...answerOf([]), systems: [] }, 'overview')[0]!.svg))).toContain('There is nothing to draw.');
  });
  test('a chart that is too large makes the sheet larger, and never the text smaller', () => {
    const { placed } = sheets(hub(4), 'system-hub')[0]!;
    const root = parse(printSvg({ ...placed, height: 5000 } as Placed, { title: 'x', leftOut: [], ...INFO } as SheetInfo));
    expect(number(root, 'height')).toBeGreaterThan(4400);
  });
});

describe('several sheets', () => {
  /** Chains, stars and boxes without a line. */
  const wide = () => answerOf([
    ...Array.from({ length: 12 }, (_, i) => connection(`chain${i}`, { fromSystemId: `s${i}`, toSystemId: `s${i + 1}`, toVendorId: null })),
    ...Array.from({ length: 20 }, (_, i) => connection(`star${i}`, { fromSystemId: 'hub', toSystemId: `t${i}`, toVendorId: null, flow: FLOWS[i % 4]! })),
    connection('self', { fromSystemId: 'hub', toSystemId: 'hub', toVendorId: null }),
    ...Array.from({ length: 30 }, (_, i) => connection(`v${i}`, { fromSystemId: `alone${i}`, vendorId: `v${i}`, toVendorId: `v${i}` })),
  ]);
  test.each([['55 neighbors', () => sheets(hub(55), 'system-hub'), 55, true], ['100 neighbors', () => sheets(hub(100), 'system-hub'), 100, true], ['an overview', () => sheets(wide(), 'overview'), 33, false]] as const)('%s: every line is on one sheet, and nothing is cut or too small', (_, make, lines, hasCenter) => {
    const all = make();
    expect(all.length).toBeGreaterThan(1);
    expect(all.flatMap(({ placed }) => placed.lines.map((line) => line.id)).length, 'lines').toBe(lines);
    expect(new Set(all.flatMap(({ placed }) => placed.lines.map((line) => line.id))).size, 'different lines').toBe(lines);
    for (const [i, { placed, svg }] of all.entries()) {
      const name = `sheet ${i + 1}`;
      const root = parse(svg);
      expect([number(root, 'width'), number(root, 'height')], name).toEqual([SHEET.w, SHEET.h]);
      expect(textsOf(root), name).toContain(`Sheet ${i + 1} of ${all.length}`);
      expect(textsOf(root), name).toContain(INFO.collected ? 'Made 2 Jan 2026, 15:04 EST by a@example.com · Data collected 2 Jan 2026' : '');
      if (hasCenter) expect(placed.nodes[0]!.id, name).toBe('system:hub');
      const chart = [...root.querySelectorAll('g')].find((g) => g.getAttribute('transform')?.includes('scale'))!;
      const [, top, scale] = /translate\(0 (\d+)\) scale\(([\d.]+)\)/.exec(chart.getAttribute('transform')!)!.map(Number);
      const foot = Number(/translate\(0 (\d+)\)/.exec(root.lastElementChild!.getAttribute('transform')!)![1]);
      for (const text of root.querySelectorAll('text')) {
        const size = number(text, 'font-size') * (chart.contains(text) ? scale! : 1) * 0.75;
        expect(size, `${name}: points of "${text.textContent}"`).toBeGreaterThanOrEqual(8);
      }
      for (const [id, { x, y, w, h }] of Object.entries(placed.at)) {
        expect(Math.min(x, y), `${name}: ${id}`).toBeGreaterThanOrEqual(0);
        expect((x + w) * scale!, `${name}: ${id}, right`).toBeLessThanOrEqual(SHEET.w);
        expect(top! + (y + h) * scale!, `${name}: ${id}, above the legend`).toBeLessThanOrEqual(foot);
      }
      for (const [id, { shared, own }] of Object.entries(placed.routes)) for (const { x, y } of [...shared, ...own]) {
        expect(x >= 0 && x * scale! <= SHEET.w && y >= 0 && top! + y * scale! <= foot, `${name}: the line ${id}`).toBe(true);
      }
    }
  });
  test('every box is on a sheet, also one without a line', () => {
    const answer = wide();
    const drawn = new Set(sheets(answer, 'overview').flatMap(({ placed }) => placed.nodes.map((node) => node.recordId)));
    for (const { id } of answer.systems) expect(drawn.has(id), id).toBe(true);
  });
});

describe('the charts', () => {
  test('there is an overview, one for each system with connections, and a list of what is between vendors', () => {
    const answer = answerOf([connection('a'), connection('b', { fromSystemId: null, fromVendorId: 'v1' }), connection('c', { fromSystemId: 'other', toSystemId: 'hub', toVendorId: null })]);
    answer.systems.push({ id: 'alone', name: 'Alone', ...NOT_ANSWERED, vendorId: null, archived: 0 }, { id: 'old', name: 'Old', ...NOT_ANSWERED, vendorId: null, archived: 1 });
    const charts = chartsOf(answer, ALL);
    expect(charts.map(({ id, connections }) => [id, connections.map((c) => c.id).sort()])).toEqual([['overview', ['c']], ['system-hub', ['a', 'c']], ['system-other', ['c']], ['vendors', ['b']]]);
    expect(charts[0]!.leftOut).toContain('A chart of their own for 1 system without connections');
    expect(charts[0]!.leftOut).toContain('2 connections with a vendor at one or both ends, which the overview doesn’t draw');
    expect(charts[0]!.graph!.nodes.map((node) => node.recordId), 'an archived system without a connection').not.toContain('old');
  });
  test('each connection is in one or more of them, and the table has those of the chart', () => {
    const answer = hub(100);
    const seen = new Set<string>();
    for (const { graph, connections, id } of chartsOf(answer, ALL)) {
      if (graph) expect(connections.map((c) => c.id).sort(), id).toEqual(graph.lines.flatMap((line) => line.connectionIds).sort());
      for (const c of connections) seen.add(c.id);
    }
    expect(seen.size).toBe(100);
  });
  test('has the highest access first, and what is disabled after the rest', () => {
    const answer = answerOf([connection('a', { status: 'disabled' }), connection('b'), connection('c', { accessLevel: 'admin', status: 'disabled' }), connection('d', { status: 'unknown' }), connection('e', { accessLevel: 'admin' })]);
    expect(chartsOf(answer, ALL)[1]!.connections.map(({ id }) => id)).toEqual(['e', 'c', 'b', 'd', 'a']);
    for (const c of answer.connections) Object.assign(c, { fromSystemId: null, fromVendorId: 'v1' });
    expect(chartsOf(answer, ALL).at(-1)!.connections.map(({ id }) => id), 'between vendors').toEqual(['e', 'c', 'b', 'd', 'a']);
  });
  test('says if a source disagrees about a connection that a switch hides', () => {
    const answer = answerOf([connection('a'), connection('b', { status: 'disabled' }), connection('c', { status: 'disabled' })]);
    answer.reports = [{ entityId: 'b', field: 'turnOff', value: 'Delete the app.', source: 'demo-pull', observedAt: '2026-01-03T06:00:00Z' }];
    expect(chartsOf(answer, { signInOnly: true, disabled: false })[1]!.leftOut[0]).toBe('2 disabled connections (a source disagrees about 1)');
  });
  test('keeps what may work or do more, as a source reports, in the chart and the table', () => {
    const answer = answerOf([connection('a'), connection('b', { status: 'disabled' }), connection('c', { status: 'disabled' }), connection('d', { accessLevel: 'sign-in' }), connection('e', { accessLevel: 'sign-in' })]);
    const report = (entityId: string, field: string, value: string) => ({ entityId, field, value, source: 'demo-pull', observedAt: '2026-01-03T06:00:00Z' });
    answer.reports = [report('b', 'status', 'enabled'), report('d', 'accessLevel', 'admin')];
    const chart = chartsOf(answer, { signInOnly: false, disabled: false })[1]!;
    expect(chart.connections.map(({ id }) => id).sort(), 'table').toEqual(['a', 'b', 'd']);
    expect(chart.graph!.lines.flatMap((line) => line.connectionIds).sort(), 'chart').toEqual(['a', 'b', 'd']);
    expect(chart.leftOut.slice(0, 2)).toEqual(['1 sign-in-only connection', '1 disabled connection']);
  });
  test('says with a number what the switches leave out, on each chart', () => {
    const answer = answerOf([connection('a'), connection('b', { status: 'disabled' }), connection('c', { accessLevel: 'sign-in' }), connection('d', { accessLevel: 'sign-in' }), connection('e', { status: 'disabled', fromSystemId: null, fromVendorId: 'v0' })]);
    const [, system, vendors] = chartsOf(answer, { signInOnly: false, disabled: false });
    expect(system!.leftOut.slice(0, 2)).toEqual(['2 sign-in-only connections', '1 disabled connection']);
    expect(system!.connections.map((c) => c.id)).toEqual(['a']);
    expect(vendors!.leftOut[0]).toBe('1 disabled connection');
    expect(chartsOf(answer, ALL)[1]!.leftOut.some((text) => /disabled|sign-in-only/.test(text)), 'nothing is left out by default').toBe(false);
  });
});
