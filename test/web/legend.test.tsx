import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import type { GraphLine, GraphNode } from '../../src/shared/graph.ts';
import { CATEGORIES } from '../../src/shared/clients.ts';
import { LEGEND, SIGNS, TOP_LEGEND, signsOf } from '../../src/shared/legend.ts';
import { CategorySign } from '../../src/web/components/clients-signs.tsx';
import { ACCESS, CONNECTED, HOLDS } from '../../src/shared/reach.ts';
import { GROUPS } from '../../src/shared/relationship.ts';
import { ACCESS_LEVELS, FLOWS } from '../../src/shared/values.ts';
import { ChartLegend } from '../../src/web/components/ChartLegend.tsx';
import { ChartBox, ChartLabel, LineDrawing } from '../../src/web/components/ChartNode.tsx';
import { PossibleMark } from '../../src/web/components/PossibleMark.tsx';
import { ROW_EDGES, SideLine, CallTag, Dots, OpenMark } from '../../src/web/components/top-signs.tsx';
import { json, open } from './open.tsx';
import { topMap } from './top-map.ts';

afterEach(cleanup);
const LINE: GraphLine = { id: 'a|b', a: 'a', b: 'b', connectionIds: ['1', '2'], disabled: 0, hidden: 0, hiddenInUse: 0, level: 'read', flow: 'forward', hasUnknownFlow: false, dataTypes: [] };
const NODE: GraphNode = { id: 'vendor:v', kind: 'vendor', recordId: 'v', name: 'Example', dataItems: 0, records: null, group: 'unknown', reach: { connected: 'yes', holds: 'unknown', access: 'unknown' } };
const LINES: GraphLine[] = ACCESS_LEVELS.flatMap((level) => FLOWS.flatMap((flow) => [false, true].flatMap((hasUnknownFlow) => [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [2, 1, 1], [0, 1, 1]].map(([disabled, hidden, hiddenInUse]) =>
  ({ ...LINE, level, flow, hasUnknownFlow, disabled: disabled!, hidden: hidden!, hiddenInUse: hiddenInUse! })))));
const BOXES = [
  ...CONNECTED.flatMap((connected) => HOLDS.flatMap((holds) => ACCESS.map((access) => ({ node: { ...NODE, reach: { connected, holds, access } }, isArchived: false, isCenter: false })))),
  ...[...GROUPS, null].flatMap((group) => [false, true].flatMap((isArchived) => [false, true].map((isCenter) => ({ node: { ...NODE, group, kind: group ? 'vendor' as const : 'system' as const }, isArchived, isCenter })))),
];
/** What Top vendors draws beside the signs of a chart. A row has its edge itself, so it is drawn by the page: see its test below. */
const TopSigns = () => (
  <>
    <Dots points={1} most={2} /><OpenMark /><CallTag call="top" /><CallTag call="out" />{(['chosen', 'related'] as const).map((edge) => <p key={edge} data-sign={`row/${edge}`} className={ROW_EDGES[edge]} />)}
    <svg data-lines><SideLine from={0} to={9} depth={9} />{[[true, true], [false, true], [true, false], [false, false]].map(([atFrom, atTo], i) => <SideLine key={i} from={0} to={9} depth={9} chosen={{ level: 'read', atFrom: atFrom!, atTo: atTo! }} />)}</svg>
  </>
);
/** Everything that a page can draw, in every combination. */
const drawAll = () => render(
  <ReactFlowProvider>
    {BOXES.map((data, i) => <ChartBox key={i} {...({ id: `box-${i}`, data: { ...data, onSelect: () => {} } } as unknown as ComponentProps<typeof ChartBox>)} />)}
    {LINES.flatMap((line, i) => [false, true].map((isDoubted) => <ChartLabel key={`${i}/${isDoubted}`} {...({ id: `label-${i}`, data: { line, names: { a: 'A', b: 'B' }, at: 'a', isDoubted, onSelect: () => {} } } as unknown as ComponentProps<typeof ChartLabel>)} />))}
    <svg data-lines>{LINES.map((line, i) => <LineDrawing key={i} line={line} route={{ shared: [{ x: 0, y: 0 }, { x: 0, y: 9 }], own: [{ x: 0, y: 9 }, { x: 40, y: 9 }] }} />)}</svg>
    <PossibleMark />
    <TopSigns />
    {CATEGORIES.map((category) => <CategorySign key={category} category={category} />)}
  </ReactFlowProvider>,
).container;
const signsIn = (root: Element) => new Set([...root.querySelectorAll('[data-sign]')].map((element) => element.getAttribute('data-sign')!));

describe('the legend', () => {
  test('has an entry for everything that a chart draws, and nothing that no chart draws', () => {
    const drawn = signsIn(drawAll());
    expect([...drawn].filter((sign) => !SIGNS.has(sign)), 'without an entry').toEqual([]);
    expect([...SIGNS].filter((sign) => !drawn.has(sign)), 'never drawn').toEqual([]);
  });
  test('no icon or line is drawn without the name of its entry', () => {
    const root = drawAll();
    // A sign can be around it. The button of a box or a label has one too, for its edge, so that doesn't count.
    const unnamed = [...root.querySelectorAll('svg:not([data-lines]), path')].filter((shape) => !shape.closest('svg[data-lines]') ? !shape.closest('[data-sign]:not(button)') : !shape.closest('[data-sign]'));
    expect(unnamed.map((shape) => shape.outerHTML.slice(0, 120))).toEqual([]);
  });
  test('draws each sign as the chart does', () => {
    const chart = drawAll();
    const look = (root: Element, sign: string) => {
      const element = root.querySelector(`[data-sign="${sign}"]`)!;
      const icon = element.querySelector('svg') ?? element;
      // For a line, what matters is how it is drawn, not where.
      return [icon.getAttribute('class'), icon.getAttribute('stroke-dasharray'), icon.getAttribute('stroke-width'), icon.getAttribute('stroke'), element.querySelectorAll('[fill="var(--hue)"]').length];
    };
    const kinds = ['level', 'connected', 'holds', 'access', 'line', 'flow'] as const;
    const wanted = kinds.flatMap((kind) => signsOf(kind).map(({ sign }) => [sign, look(chart, sign)] as const));
    cleanup();
    const legend = render(<ChartLegend />).container;
    for (const [sign, chartLook] of wanted) expect(look(legend, sign), sign).toEqual(chartLook);
  });
  test('has an entry for everything that Top vendors draws, in the legend of that page', async () => {
    const page = open('/top', { '/api/map': () => json(topMap()) });
    const beta = (await screen.findByText('Beta', { selector: 'button b' })).closest('button')!;
    // Every line here ends at Beta, so the thin ones are there only before it is selected.
    const before = signsIn(screen.getByRole('main'));
    await page.user.click(beta);
    const signs = new Set(TOP_LEGEND.flatMap(({ kinds }) => kinds.flatMap((kind) => signsOf(kind).map(({ sign }) => sign))));
    const drawn = [...new Set([...before, ...signsIn(screen.getByRole('main'))])];
    expect(drawn.filter((sign) => !signs.has(sign)), 'without an entry').toEqual([]);
    for (const kind of ['point', 'row', 'side'] as const) expect(signsOf(kind).map(({ sign }) => sign).filter((sign) => !drawn.includes(sign)), `${kind}: in the legend, but not on the page`).toEqual([]);
    // The edge of a row is a sign of its own, so it doesn't name what is in it.
    const shapes = [...screen.getByRole('main').querySelectorAll('svg, path')].filter((shape) => !shape.closest('[data-sign]:not(li)') && !shape.querySelector('[data-sign]'));
    expect(shapes.map((shape) => shape.outerHTML.slice(0, 120)), 'without the name of its entry').toEqual([]);
    await page.user.click(screen.getByText('Legend'));
    for (const { title } of TOP_LEGEND) expect(await screen.findByRole('heading', { name: title }), title).toBeTruthy();
  });
  test('gives each sign a name of its own and one short meaning, and marks unknown and no differently', () => {
    const all = [...LEGEND, ...TOP_LEGEND.filter((part) => part.kinds.some((kind) => ['point', 'row', 'side'].includes(kind)))].flatMap(({ kinds }) => kinds.flatMap(signsOf));
    expect(new Set(all.map(({ name }) => name)).size).toBe(all.length);
    for (const { name, meaning } of all) {
      expect(name.length, name).toBeLessThan(35);
      expect(meaning.length, name).toBeLessThan(150);
      expect(meaning, name).toMatch(/\.$/);
    }
    const root = render(<ChartLegend />).container;
    const icon = (sign: string) => root.querySelector(`[data-sign="${sign}"] svg`)!.innerHTML;
    for (const kind of ['connected', 'holds', 'access']) expect(icon(`${kind}/no`), kind).not.toBe(icon(`${kind}/unknown`));
  });
  test('has an entry for everything that the flowchart of Breach lookup draws', async () => {
    const page = open('/lookup');
    await page.user.type(await screen.findByRole('searchbox'), 'parentco{Enter}');
    await screen.findByRole('list', { name: 'Flowchart of ParentCo' });
    const drawn = [...signsIn(document.body)];
    expect(drawn.length).toBeGreaterThan(8);
    expect(drawn.filter((sign) => !SIGNS.has(sign)), 'without an entry').toEqual([]);
    const shapes = [...document.querySelectorAll('.breach-chart svg, .breach-chart path')].filter((shape) => !shape.closest('[data-sign]') && !shape.querySelector('[data-sign]'));
    expect(shapes.map((shape) => shape.outerHTML.slice(0, 120)), 'without the name of its entry').toEqual([]);
    await page.user.click(screen.getByRole('button', { name: 'Legend' }));
    expect(within(await screen.findByRole('dialog', { name: 'Legend' })).getByText(signsOf('mark').find(({ key }) => key === 'possible')!.meaning)).toBeTruthy();
    await page.user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  test('opens beside the chart, and closing it gives the chart back', async () => {
    const page = open('/systems/desk');
    const button = await screen.findByRole('button', { name: 'Legend' });
    await page.user.click(button);
    const sheet = await screen.findByRole('dialog', { name: /legend/i });
    for (const { title } of LEGEND) expect(within(sheet).getByRole('heading', { name: title }), title).toBeTruthy();
    await page.user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('group', { name: /^Chart of/ })).toBeTruthy();
  });
  test('the details of a line say what its signs mean, in the same words', async () => {
    const page = open('/systems/desk');
    await page.user.click(within(await screen.findByRole('group', { name: /^Chart of/ })).getByRole('button', { name: /full or admin access/ }));
    const sheet = await screen.findByRole('dialog');
    for (const sign of ['level/admin', 'flow/both']) {
      const [kind] = sign.split('/') as ['level' | 'flow'];
      expect(sheet.textContent, sign).toContain(signsOf(kind).find((one) => one.sign === sign)!.meaning);
    }
    expect(sheet.textContent).toContain('can do almost anything in Desk.');
  });
});
