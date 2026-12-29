import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { FlowchartAnswer } from '../src/shared/api.ts';
import { chartsOf } from '../src/shared/flowchart.ts';
import { momentForFile } from '../src/shared/format.ts';
import { printSvg, sheetsOf } from '../src/shared/printSvg.ts';
import { ENTITIES, CLASSES, FINDINGS, LISTS } from '../src/shared/model.ts';
import { COLUMNS, MAX_EXPORT } from '../src/server/export.ts';
import { withPrintTitles } from '../src/server/exportXlsx.ts';
import { type As, ORIGIN, call } from './call.ts';
import { resetDatabase } from './database.ts';
import { FACTS_OF, ID_LINK, NOT_ANSWERED, seed } from './fixture.ts';
import { type ReadSheet, childrenOf, dayOf, readWorkbook, textOf } from './xlsx.ts';

const SHEETS = ['About', 'Data and access', 'Systems', 'Connections', 'Flow', 'Data held', 'Vendors', 'If it is down', 'Contracts'];
/** The sheets whose columns need two pages beside each other. */
const TWO_PAGES = ['Connections', 'Data held', 'Vendors', 'Contracts'];
const SENSITIVE = ['TITLE-MARKER', 'REF-MARKER', 'LOCATION-MARKER', 'NO-LINK-TITLE', 'start.1password.com', 'op://', 'Recovery codes'];
const ZONE = 'America/New_York';
const REMOVED = '[password manager link removed]';

const post = (path: string, body: unknown, as: As = 'main', headers: Record<string, string> = {}) =>
  call(path, as, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const sql = (text: string) => env.DB.prepare(text).run();
const events = async () => (await env.DB.prepare('SELECT actor, method, action, entity, entity_id FROM access_event ORDER BY id').all()).results;
const workbook = async (body: object = {}) => {
  const response = await post('/api/export', { timeZone: ZONE, ...body });
  expect(response.status).toBe(200);
  return readWorkbook(await response.arrayBuffer());
};
const flowchart = async () => {
  const response = await post('/api/export/flowchart', {});
  expect(response.status).toBe(200);
  return response.json<FlowchartAnswer>();
};
const valueOf = (sheet: ReadSheet, first: string, column: string) => sheet.records.find((record) => Object.values(record)[0]?.value === first)?.[column]?.value;
const about = (sheet: ReadSheet) => {
  let label = '';
  return sheet.rows.map(([head, text]) => { label = String(head?.value ?? label); return `${label}: ${text?.value ?? ''}`; });
};

/** Characters that nobody sees. XML can't hold the first four, so an export drops them. */
const UNSEEN = ['\u0001', '\x0b', '\x1f', '\ufffe', '\x7f', '\x85', '\u00ad', '\u034f', '\u200b', '\u200e', '\u202e', '\u2060', '\ufe0f', '\ufeff', '\u2028', '\u2029', '\u2800', '\ufffc'];
const withoutUnseen = (text: string) => UNSEEN.reduce((rest, char) => rest.replaceAll(char, ''), text);
/** References and links with an unseen character inside, at each place where one could break them up. */
const broken = (char: string) => [
  ...[1, 2, 3, 4].map((at) => `${'op://'.slice(0, at)}${char}${'op://'.slice(at)}REF-MARKER/item/password`), `o${char}p%${char}3A%2${char}F%2FREF-MARKER%2Fitem`,
  ID_LINK.replace('1password', `1pass${char}word`), ID_LINK.replace('.com', `${char}.com`), `onepassword:${char}//view-item/?i=REF-MARKER`,
].join('\n');
const hasPointer = (text: string) => /op(?::|%3a)|1password\.com|onepassword:|REF-MARKER/i.test(withoutUnseen(text));

beforeEach(async () => {
  await resetDatabase();
  await seed(env.DB);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-02T20:04:05Z') });
});
afterEach(() => { vi.useRealTimers(); });

describe('the workbook', () => {
  test('has its sheets in order, each with the date in print', async () => {
    const { sheets } = await workbook();
    expect(sheets.map(({ name }) => name)).toEqual(SHEETS);
    for (const { name, header, footer, xml } of sheets) {
      expect(header, name).toBe(`&LReachMap: ${name}&RMade 2 Jan 2026, 15:04 EST`);
      expect(footer, name).toBe('&CPage &P of &N');
      if (!TWO_PAGES.includes(name)) expect(xml, `${name}: one page wide`).toContain('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
      expect(xml, `${name}: landscape Letter`).toMatch(/<pageSetup paperSize="1" [^>]*orientation="landscape"/);
      if (name !== 'About') expect(xml, `${name}: the first row stays`).toMatch(/<pane [^>]*ySplit="1"[^>]*state="frozen"/);
    }
  });

  test('is made of parts in the order that Excel wants, each once', async () => {
    const WORKBOOK = ['workbookPr', 'bookViews', 'sheets', 'definedNames', 'calcPr'];
    const WORKSHEET = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'colBreaks'];
    for (const findings of [false, true]) {
      const { files, sheets } = await workbook({ findings });
      expect(childrenOf(files.get('xl/workbook.xml')!), `findings: ${findings}`).toEqual(WORKBOOK);
      const names = [...files.get('xl/workbook.xml')!.matchAll(/<definedName name="_xlnm\.Print_Titles" localSheetId="(\d)">([^<]*)</g)].map(([, i, area]) => [Number(i), area]);
      expect(names, `findings: ${findings}`).toEqual(SHEETS.slice(1).map((name, i) => [i + 1, TWO_PAGES.includes(name) ? `'${name}'!$A:$A,'${name}'!$1:$1` : `'${name}'!$1:$1`]));
      for (const { name, xml } of sheets) {
        const parts = childrenOf(xml);
        expect(parts, `${name}, findings: ${findings}`).toEqual(WORKSHEET.filter((part) => parts.includes(part)));
        for (const part of ['dimension', 'sheetData', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter']) expect(parts, name).toContain(part);
      }
    }
  });

  test.each([['none', '<workbook><sheets/><calcPr/></workbook>'], ['two', '<workbook><sheets/><definedNames/><definedNames/></workbook>'], ['one with names', '<workbook><sheets/><definedNames><definedName name="a">b</definedName></definedNames></workbook>'], ['an empty one and one with names', '<workbook><sheets/><definedNames/><definedNames></definedNames></workbook>']])('fails rather than write a broken file, if the library leaves %s for the names', (_, xml) => {
    expect(() => withPrintTitles(xml, [{ sheet: 'About' }, { sheet: 'Systems' }])).toThrow('write-excel-file');
  });

  test.each([[false], [true]])('every sheet prints at 8 points or more, findings: %s', async (findings) => {
    const { sheets } = await workbook({ findings });
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    for (const { name, xml, rows } of sheets) {
      const widths = [...xml.matchAll(/<col [^>]*width="([\d.]+)"/g)].map(([, width]) => Number(width));
      const last = Number(/<colBreaks count="1" manualBreakCount="1"><brk id="(\d+)" max="1048575" man="1"\/><\/colBreaks>/.exec(xml)?.[1] ?? 0);
      expect(last > 0, `${name}: two pages wide`).toBe(TWO_PAGES.includes(name));
      // 998 pixels of paper at 73%, which makes 8 points of 11. LibreOffice takes about 7.5 pixels for a character, and Excel 7.
      const pages = last ? [widths.slice(0, last), [widths[0]!, ...widths.slice(last)]] : [widths];
      for (const [i, page] of pages.entries()) expect(sum(page), `${name}, page ${i + 1}`).toBeLessThanOrEqual(180);
      if (!last) { expect(xml, name).toContain('<pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'); continue; }
      expect(xml, name).toContain('<pageSetup paperSize="1" scale="73" pageOrder="overThenDown" orientation="landscape"/>');
      expect(xml, `${name}: a page break counts only without this`).not.toContain('fitToPage');
      expect(rows[0]!.at(-1)!.value, name).toBe('A source disagrees');
      if (name === 'Connections') expect(rows[0]!.some((cell) => cell!.value === 'Findings')).toBe(findings);
    }
  });

  test('keeps the text of a cell away from the cell before it', async () => {
    const { files } = await workbook();
    const styles = /<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(files.get('xl/styles.xml')!)![1]!.split('<xf ').slice(1);
    const used = new Set([...files].flatMap(([name, xml]) => (name.startsWith('xl/worksheets/') ? [...xml.matchAll(/<c [^>]*\bs="(\d+)"[^>]*t="s"/g)].map(([, style]) => Number(style)) : [])));
    expect(used.size).toBeGreaterThan(0);
    for (const style of used) expect(styles[style], `style ${style}`).toMatch(/horizontal="left"[^>]*indent="1"|indent="1"[^>]*horizontal="left"/);
  });

  test('a sheet shows every column that the workbook reads, except IDs', async () => {
    const records = { vendor: 'parentco', vendor_use: 'example-org:parentco', system: 'desk', connection: 'awkward-desk', data_item: 'desk-tickets' };
    const read = Object.entries({ ...COLUMNS.workbook, connection: [...COLUMNS.workbook.connection, ...FINDINGS] })
      .flatMap(([entity, fields]) => fields.filter((field) => field !== 'id').map((field) => [entity as keyof typeof records, field] as const));
    // A sheet names a source only if it differs in one of the fields of its columns. So each field gets a source of its own.
    await env.DB.batch(read.map(([entity, field]) => env.DB.prepare(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at)
      VALUES (?, ?, ?, ?, ?, '2026-01-02T00:00:00.000Z', 'agent', '2026-01-02T00:00:00.000Z')`).bind(entity, records[entity], field, `<${entity}.${field}>`, LISTS.includes(field) ? '["something else"]' : 'something else')));
    // A long text goes on in the row below, so the rows are joined and spaces don't count.
    const text = (await workbook({ findings: true })).sheets.flatMap((sheet) => sheet.records.map((record) => String(record['A source disagrees']?.value ?? ''))).join('').replace(/\s/g, '');
    expect(read.filter(([entity, field]) => !text.includes(`<${entity}.${field}>reported:`)).map((column) => column.join('.')), 'columns that no sheet shows').toEqual([]);
    expect(read.length).toBeGreaterThan(40);
  });

  test('says once that neither source nor confidence is recorded', async () => {
    const text = async (source: string | null, confidence: string | null) => {
      await env.DB.prepare("UPDATE connection SET source = ?, confidence = ? WHERE id = 'docs-reader'").bind(source, confidence).run();
      return valueOf((await workbook()).sheet('Connections'), 'Docs to =1+1', 'Source and confidence');
    };
    expect(await text(null, null)).toBe('Not recorded');
    expect(await text('A list', null)).toBe('A list\nConfidence: Not recorded');
    expect(await text(null, 'high')).toBe('Not recorded\nConfidence: High');
  });

  test('is a file with the date in its name, and is never kept', async () => {
    const { headers } = await post('/api/export', { timeZone: ZONE });
    expect(headers.get('content-disposition')).toBe('attachment; filename="reachmap-2026-01-02-1504.xlsx"');
    expect(headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(headers.get('cache-control')).toBe('no-store');
    expect(momentForFile('2026-01-03T01:04:00Z', ZONE), 'the day where the reader is').toBe('2026-01-02-2004');
  });

  test('"About" says when, by whom, and what is left out', async () => {
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    await sql("UPDATE connection SET archived = 1 WHERE id IN ('mail-read', 'old-desk')");
    const lines = about((await workbook()).sheet('About'));
    for (const line of [
      'Made: 2 Jan 2026, 15:04 EST (America/New_York)', 'Made by: a@example.com', 'Data collected: 2 Jan 2026', 'Findings: Not included', 'Rows in each sheet: Systems: 3 rows', 'Rows in each sheet: Connections: 8 rows',
      'Left out: Password manager details (3 items)', 'Left out: Where credentials are kept (1 connection)', 'Left out: Findings, flags and priorities (1 connection)', 'Left out: Archived records (1 vendor, 2 connections)',
      'Left out: Password manager links in other text (0 removed)', 'Left out: Text over the limit of a cell (0 texts cut)', 'Left out: Record IDs and history',
    ]) expect(lines, line).toContain(line);
    const included = about((await workbook({ findings: true })).sheet('About'));
    expect(included).toContain('Findings: Included');
    expect(included.filter((line) => line.startsWith('Left out: Findings'))).toEqual([]);
  });

  test.each([false, true])('has nothing sensitive in any sheet, findings: %s', async (findings) => {
    await sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES
      ('connection', 'awkward-desk', 'credentialLocation', 'demo-pull', 'LOCATION-MARKER', '2026-01-02T00:00:00Z', 'x', '2026-01-02T00:00:00Z'),
      ('connection', 'awkward-desk', 'finding', 'demo-pull', 'FINDING-MARKER by a source', '2026-01-02T00:00:00Z', 'x', '2026-01-02T00:00:00Z')`);
    const { sheets, files } = await workbook({ findings });
    for (const sheet of sheets) {
      for (const marker of SENSITIVE) expect(textOf(sheet), `${marker} in ${sheet.name}`).not.toContain(marker);
      expect(textOf(sheet).includes('FINDING-MARKER'), `a finding in ${sheet.name}`).toBe(findings && sheet.name === 'Connections');
      expect(textOf(sheet).includes('over-privileged'), `a flag in ${sheet.name}`).toBe(findings && sheet.name === 'Connections');
    }
    for (const [name, text] of files) for (const marker of SENSITIVE) expect(text, `${marker} in the file ${name}`).not.toContain(marker);
  });

  test('takes 1Password links and references out of every text, and counts them', async () => {
    const texts: [table: string, column: string, id: string][] = [
      ['vendor', 'category', 'parentco'], ['vendor_use', 'owner', 'example-org:parentco'], ['vendor_use', 'notes', 'example-org:parentco'], ['vendor_use', 'contract_term', 'example-org:parentco'], ['vendor_use', 'cost', 'example-org:parentco'],
      ['vendor_use', 'payment_evidence', 'example-org:parentco'], ['vendor_use', 'notice_period', 'example-org:parentco'], ['vendor_use', 'status', 'example-org:parentco'], ['system', 'notes', 'desk'],
      ['connection', 'turn_off', 'docs-reader'], ['connection', 'access_detail', 'docs-reader'], ['connection', 'sign_in', 'docs-reader'], ['connection', 'owner', 'docs-reader'], ['connection', 'last_used', 'docs-reader'], ['connection', 'last_used_evidence', 'docs-reader'],
      ['connection', 'source', 'docs-reader'], ['connection', 'confidence', 'docs-reader'], ['connection', 'name', 'docs-reader'], ['connection', 'finding', 'docs-reader'], ['data_item', 'contents', 'desk-tickets'], ['data_item', 'notes', 'desk-tickets'], ['data_item', 'data_type', 'desk-tickets'],
      ['vendor', 'security_contact', 'parentco'], ['vendor', 'support_contact', 'parentco'], ['vendor', 'name', 'parentco'], ['system', 'name', 'desk'],
    ];
    for (const [i, [table, column, id]] of texts.entries()) await sql(`UPDATE ${table} SET ${column} = 'before ${i} ${i % 2 ? ID_LINK : 'op://REF-MARKER/item/password'}' WHERE id = '${id}'`);
    await sql(`UPDATE connection SET data_types = '["files ${ID_LINK}"]', flags = '["flag ${ID_LINK}"]' WHERE id = 'docs-reader'`);
    await sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('system', 'docs', 'notes', 'demo-pull', 'said ${ID_LINK}', '2026-01-02T00:00:00Z', 'x', '2026-01-02T00:00:00Z')`);
    const { sheets, sheet, files } = await workbook({ findings: true });
    for (const one of sheets) for (const marker of SENSITIVE) expect(textOf(one), `${marker} in ${one.name}`).not.toContain(marker);
    expect(files.get('xl/sharedStrings.xml'), 'an ID of 1Password').not.toContain('a'.repeat(26));
    const all = sheets.map(textOf).join('\n');
    for (const i of texts.keys()) expect(all, texts[i]!.join()).toContain(`before ${i} ${REMOVED}`);
    expect(textOf(sheet('Systems'))).toContain(`Notes: demo-pull reported: said ${REMOVED}`);
    expect(about(sheet('About'))).toContain(`Left out: Password manager links in other text (${texts.length + 3} removed)`);
  });

  test.each(UNSEEN.map((char) => [`U+${char.charCodeAt(0).toString(16)}`, char]))('a pointer broken up by %s is taken out of every sheet, the flowchart and its charts, and is counted', async (_, char) => {
    const text = broken(char);
    for (const [table, column, id] of [['connection', 'turn_off', 'docs-reader'], ['connection', 'name', 'docs-reader'], ['system', 'notes', 'desk'], ['data_item', 'contents', 'desk-tickets'], ['vendor', 'support_contact', 'parentco'], ['vendor_use', 'notes', 'example-org:parentco']] as const) {
      await env.DB.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).bind(text, id).run();
    }
    for (const id of ['desk', 'docs']) await env.DB.prepare('UPDATE system SET name = ? WHERE id = ?').bind(`${id}${char} ${text}`, id).run();
    await env.DB.prepare(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('connection', 'docs-reader', 'status', 'demo-pull', ?, '2026-01-02T00:00:00Z', 'x', '2026-01-02T00:00:00Z')`).bind(text).run();
    const { sheets, sheet } = await workbook();
    for (const one of sheets) for (const cell of one.rows.flat()) expect(hasPointer(String(cell?.value ?? '')), `${one.name}: ${cell?.value}`).toBe(false);
    const answer = await flowchart();
    expect(hasPointer(JSON.stringify(answer).replaceAll('\\n', '\n').replace(/\\u([0-9a-f]{4})/g, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)))), 'the answer').toBe(false);
    expect(JSON.stringify(answer), 'only what XML can hold').not.toMatch(/\\u00[01]|\ufffe/);
    for (const { title, graph, centerId, leftOut } of chartsOf(answer, { signInOnly: true, disabled: true })) {
      if (!graph) continue;
      const info = { title, at: '', by: '', leftOut, centerId };
      const plain = (svg: string) => svg.replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)));
      for (const placed of sheetsOf(graph, info)) expect(hasPointer(plain(printSvg(placed, info))), title).toBe(false);
    }
    // Eight pointers in each of 9 texts.
    expect(about(sheet('About'))).toContain('Left out: Password manager links in other text (72 removed)');
  });

  test('a pointer behind two layers of codes is taken out of the workbook and the flowchart too', async () => {
    const twice = (text: string) => encodeURIComponent(encodeURIComponent(text));
    const text = ['op://Demo/REF-MARKER/password', ID_LINK, 'https://share.1password.com/s#REF-MARKER'].map((pointer) => `See https://x.example.com/?u=${twice(pointer)}`).join('\n');
    await env.DB.prepare("UPDATE connection SET turn_off = ? WHERE id = 'docs-reader'").bind(text).run();
    const { sheet } = await workbook();
    expect(valueOf(sheet('Connections'), 'Docs to =1+1', 'How to turn it off')).toBe(`See https://x.example.com/?u=${REMOVED}\nSee ${REMOVED}\nSee ${REMOVED}`);
    expect(about(sheet('About'))).toContain('Left out: Password manager links in other text (3 removed)');
    expect((await flowchart()).connections.find(({ id }) => id === 'docs-reader')!.turnOff).toBe(`See https://x.example.com/?u=${REMOVED}\nSee ${REMOVED}\nSee ${REMOVED}`);
  });

  test('stores what someone wrote as text, whatever it starts with', async () => {
    const formulas = ['=1+1', '+1 555-0100', '-1', '@SUM(A1)', '\t=1+1', '=HYPERLINK("https://x.example.com")'];
    for (const [i, text] of formulas.entries()) await env.DB.prepare('INSERT INTO system (id, name, notes) VALUES (?, ?, ?)').bind(`f${i}`, `F ${i}`, text).run();
    const { sheets, sheet, files } = await workbook();
    expect(sheet('Vendors').records.map((record) => record.Vendor)).toContainEqual({ value: '=1+1', kind: 's', isFormula: false, format: '@' });
    for (const [i, text] of formulas.entries()) expect(sheet('Systems').records.find((record) => record.System!.value === `F ${i}`)!.Notes, text).toEqual({ value: text, kind: 's', isFormula: false, format: '@' });
    for (const one of sheets) {
      expect(one.rows.flat().filter((cell) => cell?.isFormula), one.name).toEqual([]);
      expect(one.xml, one.name).not.toMatch(/<f[ >]|<hyperlink/);
    }
    expect([...files.keys()].filter((name) => /external|macro|vba/i.test(name))).toEqual([]);
  });

  test('takes awkward text, and leaves out only what XML cannot hold', async () => {
    await env.DB.prepare('UPDATE system SET notes = ? WHERE id = ?').bind('a\u0001b\u001b \u{1f642} <b>&amp; _x0041_ ]]> \r\nnext', 'desk').run();
    const { sheet } = await workbook();
    expect(valueOf(sheet('Systems'), 'Desk', 'Notes')).toBe('ab \u{1f642} <b>&amp; _x005F_x0041_ ]]> \nnext');
    expect(sheet('Vendors').records.map((record) => record.Vendor!.value)).toContain(`O'Brien "A" <b>|x]`);
  });

  test('cuts a text that Excel could not take, says so in the cell, and counts it', async () => {
    // Too long for any form, so only a source with a list can have it.
    await env.DB.prepare('UPDATE system SET notes = ? WHERE id = ?').bind(`${'long '.repeat(6600)}THE-END`, 'desk').run();
    const { sheet } = await workbook();
    const cells = sheet('Systems').records.map((record) => record.Notes?.value ?? '').join('');
    expect(cells).toMatch(/long lo?n?g?… \[cut here: Excel takes no more in one cell\]/);
    expect(cells).not.toContain('THE-END');
    expect(about(sheet('About'))).toContain('Left out: Text over the limit of a cell (1 text cut)');
  });

  test('goes on in the next row with a text that is too high for one', async () => {
    const steps = Array.from({ length: 60 }, (_, i) => `${i + 1}. Open the page number ${i + 1}, and remove the key there.`).join('\n');
    await env.DB.prepare("UPDATE connection SET turn_off = ? WHERE id = 'docs-reader'").bind(steps).run();
    const rows = (await workbook()).sheet('Connections').records.filter((record) => String(record.Connection!.value).startsWith('Docs to =1+1'));
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.slice(1).map((record) => record.Connection!.value)).toEqual(rows.slice(1).map(() => 'Docs to =1+1 (continued)'));
    // A row ends where a line does, which can be at a space.
    const words = (text: string) => text.split(/\s+/);
    expect(words(rows.map((record) => record['How to turn it off']!.value).join('\n')), 'nothing is lost').toEqual(words(steps));
    expect(rows[1]!.Status, 'the rest is in the first row').toBeUndefined();
  });

  test('counts a wide character as two, so that paper has all of it', async () => {
    const steps = '漢'.repeat(1200);
    await env.DB.prepare("UPDATE connection SET turn_off = ? WHERE id = 'docs-reader'").bind(steps).run();
    const { records, xml } = (await workbook()).sheet('Connections');
    const width = [...xml.matchAll(/<col [^>]*width="([\d.]+)"/g)].map(([, w]) => Number(w))[Object.keys(records[0]!).indexOf('How to turn it off')]!;
    const parts = records.filter((record) => String(record.Connection!.value).startsWith('Docs to =1+1')).map((record) => String(record['How to turn it off']!.value));
    expect(parts.join('')).toBe(steps);
    for (const part of parts) expect(part.length * 2 / width, 'lines of 15 points in a row of 409').toBeLessThanOrEqual(27);
  });

  test('tells the connections of two organizations apart, and lists what works first', async () => {
    await sql("INSERT INTO org (id, name) VALUES ('other-org', 'Other Org')");
    await sql("INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_vendor_id, flow, data_types, access_level, turn_off, status) VALUES ('docs-reader-2', 'other-org', 'formula', 'Docs to =1+1', 'docs', 'formula', 'forward', '[]', 'read', 'Other steps', 'disabled')");
    await sql("INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_vendor_id, flow, data_types, access_level, turn_off, status) VALUES ('aaa', 'other-org', 'formula', 'AAA', 'docs', 'formula', 'forward', '[]', 'read', 'x', 'disabled')");
    const { records } = (await workbook()).sheet('Connections');
    const same = records.filter((record) => record.Connection!.value === 'Docs to =1+1');
    expect(same.map((record) => [record.Organization!.value, record['From and to']!.value, record.Status!.value])).toEqual([['example-org', 'From: Docs\nTo: =1+1', 'Enabled'], ['other-org', 'From: Docs\nTo: =1+1', 'Disabled']]);
    const read = records.filter((record) => record['Access level']!.value.toString().startsWith('Can read data')).map((record) => record.Status!.value);
    expect(read, 'enabled before disabled').toEqual([...read].sort((a, b) => Number(a === 'Disabled') - Number(b === 'Disabled')));
    expect((await flowchart()).connections.filter(({ name }) => name === 'Docs to =1+1').map(({ orgId }) => orgId).sort()).toEqual(['example-org', 'other-org']);
  });

  test('has both counts of a kind of data, with source and date, as a number and a date', async () => {
    const { sheet } = await workbook();
    const tickets = sheet('Data held').records.filter((record) => record['Kind of data']!.value === 'Tickets');
    expect(tickets.map((record) => [record.Records, dayOf(record['Counted on']), record['Source of the count']!.value])).toEqual([
      [{ value: 1200, kind: 'n', isFormula: false, format: '1' }, '2026-01-02', 'Counted by hand (counted by a person)'],
      [{ value: 1350, kind: 'n', isFormula: false, format: '1' }, '2026-01-03', 'From demo-pull'],
    ].map(([cell, ...rest]) => [{ ...(cell as object), format: expect.any(String) }, ...rest]));
    expect(tickets[0]!['Counted on']!.format).toBe('d mmm yyyy');
    for (const record of tickets) expect(record['A source disagrees']!.value).toBe('The counts differ.');
    expect(valueOf(sheet('Data held'), 'Contacts', 'Records')).toBe('Not recorded');
  });

  test('shows what a source reports beside what is recorded, on the sheets that have the field', async () => {
    await sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES
      ('connection', 'docs-reader', 'fromSystemId', 'demo-pull', 'desk', '2026-01-03T02:00:00Z', 'x', '2026-01-03T02:00:00Z'), ('connection', 'docs-reader', 'owner', 'demo-pull', 'Alex Example', '2026-01-03T02:00:00Z', 'x', '2026-01-03T02:00:00Z'),
      ('vendor', 'parentco', 'website', 'demo-pull', 'https://parentco.example.com', '2026-01-03T02:00:00Z', 'x', '2026-01-03T02:00:00Z'), ('vendor', 'formula', 'website', 'demo-pull', 'https://x.example.com/', '2026-01-03T02:00:00Z', 'x', '2026-01-03T02:00:00Z')`);
    await sql("UPDATE vendor SET website = 'https://PARENTCO.example.com/' WHERE id = 'parentco'");
    const { sheet } = await workbook();
    const LEVEL = 'Access level: demo-pull reported: Can change data, on 3 Jan 2026';
    expect(valueOf(sheet('Connections'), 'Docs to =1+1', 'A source disagrees')).toBe(`${LEVEL}\nFrom (system): demo-pull reported: Desk, on 2 Jan 2026\nOwner: demo-pull reported: Alex Example, on 2 Jan 2026`);
    expect(valueOf(sheet('Connections'), 'Docs to =1+1', 'Access level'), 'the recorded one stays').toBe('Can read data\nHeld by: =1+1');
    expect(valueOf(sheet('Flow'), 'Docs to =1+1', 'A source disagrees')).toBe(`${LEVEL}\nFrom (system): demo-pull reported: Desk, on 2 Jan 2026`);
    expect(valueOf(sheet('Vendors'), 'ParentCo', 'A source disagrees'), 'another form of the same address').toBe('No');
    expect(valueOf(sheet('Vendors'), '=1+1', 'A source disagrees')).toBe('Website: demo-pull reported: https://x.example.com/, on 2 Jan 2026');
  });

  test('leaves archived records out, and marks an archived end of a current connection', async () => {
    await sql("UPDATE system SET archived = 1 WHERE id = 'docs'");
    await sql("UPDATE connection SET archived = 1 WHERE id = 'old-desk'");
    const { sheet } = await workbook();
    expect(sheet('Systems').records.map((record) => record.System!.value)).toEqual(['Desk', 'Mail']);
    expect(valueOf(sheet('Flow'), 'Docs to =1+1', 'From')).toBe('Docs (archived)');
    for (const name of ['Connections', 'Flow']) expect(textOf(sheet(name)), name).not.toContain('=1+1 to Desk');
    expect(about(sheet('About'))).toContain('Left out: Archived records (1 system, 1 connection)');
  });

  test('has every current vendor, with what it is to us and where to check', async () => {
    await sql(`UPDATE vendor SET internal = 'no', sold_to_clients = 'no', sold_evidence = 'Not in the price list of 2026-01-02', clients_use = 'yes', status_pages = '["https://a.example.com/","https://b.example.com/"]', security_contact = '+1 555-0100\nday and night' WHERE id = 'formula'`);
    await sql("INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use) VALUES ('only', 'Only Example', 'Backup', 'no', 'no', 'yes'), ('old', 'Old Example', 'Backup', 'no', 'no', 'no')");
    await sql("UPDATE vendor SET internal = 'yes', internal_evidence = 'On an invoice' WHERE id = 'level-user-read'");
    const { sheet } = await workbook();
    expect(sheet('Vendors').records).toHaveLength(12);
    expect(valueOf(sheet('Vendors'), '=1+1', 'Relationship')).toBe('Marked as clients only\nMarked as used only by clients, but connected to our systems, and we have a contract with it.');
    expect(valueOf(sheet('Vendors'), 'Only Example', 'Relationship')).toBe('Clients only\nOnly clients use this vendor.');
    await sql(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'only', 'internal', 'demo-pull', 'yes', '2026-01-03T12:00:00Z', 'x', '2026-01-03T12:00:00Z')`);
    const disputed = (await workbook()).sheet('Vendors');
    expect(['Relationship', 'A source disagrees'].map((label) => valueOf(disputed, 'Only Example', label)), 'a source reports otherwise').toEqual([
      'Marked as clients only\nMarked as used only by clients, but a source reports otherwise.', 'We use it: demo-pull reported: Yes, on 3 Jan 2026',
    ]);
    expect(['We use it', 'We sell it to clients', 'Clients use it'].map((label) => valueOf(sheet('Vendors'), '=1+1', label))).toEqual(['No\nEvidence: Not recorded', 'No\nEvidence: Not in the price list of 2026-01-02', 'Yes\nEvidence: Not recorded']);
    expect(['Relationship', 'We use it'].map((label) => valueOf(sheet('Vendors'), 'ParentCo', label))).toEqual(['Not known yet', 'Unknown']);
    expect(['Relationship', 'We use it'].map((label) => valueOf(sheet('Vendors'), 'Level user-read', label))).toEqual(['Internal', 'Yes\nEvidence: On an invoice']);
    const names = sheet('Vendors').records.map((record) => record.Vendor!.value);
    expect([names[0], ...names.slice(-3)], 'what we use or sell first, and what only clients use last').toEqual(['Level user-read', 'Old Example', '=1+1', 'Only Example']);
    expect(names.slice(1, -3), 'by name in each part').toEqual([...names.slice(1, -3)].sort((a, b) => String(a).localeCompare(String(b))));
    const contracts = sheet('Contracts').records.map((record) => record.Vendor!.value);
    expect([contracts[0], contracts.at(-1)], 'contracts too').toEqual(['Level user-read', '=1+1']);
    expect(valueOf(sheet('Vendors'), '=1+1', 'Status pages')).toBe('https://a.example.com/\nhttps://b.example.com/');
    expect(valueOf(sheet('Vendors'), '=1+1', 'Security contact')).toBe('+1 555-0100\nday and night');
    expect(valueOf(sheet('Vendors'), 'ParentCo', 'Support contact')).toBe('Not recorded');
  });

  test('has the notice of the latest import in both exports', async () => {
    await sql(`UPDATE import_run SET meta = '{"notice":"Demo data. All of it is made up."}'`);
    expect(about((await workbook()).sheet('About'))).toContain('Notice: Demo data. All of it is made up.');
    expect((await flowchart()).notice).toBe('Demo data. All of it is made up.');
  });

  test('works without any record', async () => {
    await resetDatabase();
    const { sheets, sheet } = await workbook();
    expect(sheets.map(({ name }) => name)).toEqual(SHEETS);
    expect(about(sheet('About'))).toContain('Data collected: Collection date not recorded');
  });
});

describe('the flowchart', () => {
  test('has the fields that a chart needs, and no others', async () => {
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'formula'");
    await sql("UPDATE vendor SET archived = 1 WHERE id = 'level-read'");
    await sql("UPDATE connection SET archived = 1 WHERE id = 'mail-read'");
    await sql(`UPDATE connection SET turn_off = 'See op://REF-MARKER/item/password' WHERE id = 'docs-reader'`);
    const answer = await flowchart();
    expect(Object.keys(answer).sort()).toEqual(['at', 'by', 'collected', 'connections', 'dataItems', 'leftOut', 'notice', 'reports', 'systems', 'vendors']);
    expect(answer).toMatchObject({ at: '2026-01-02T20:04:05.000Z', by: 'a@example.com', collected: '2026-01-02' });
    expect(answer.leftOut).toEqual({ items: 3, locations: 1, findings: 1, links: 1, archived: { vendor: 2, vendor_use: 0, system: 0, connection: 1, data_item: 0 } });
    for (const connection of answer.connections) expect(Object.keys(connection), connection.name).toEqual([...COLUMNS.flowchart.connection]);
    expect(answer.connections.find(({ id }) => id === 'docs-reader')!.turnOff).toBe(`See ${REMOVED}`);
    expect(answer.vendors.filter(({ archived }) => archived), 'an archived vendor is only there if something current refers to it').toEqual([{ id: 'formula', name: '=1+1', ...FACTS_OF.unknown, ...NOT_ANSWERED, holdsData: 'no', archived: 1 }]);
    const text = JSON.stringify(answer);
    for (const marker of [...SENSITIVE, 'FINDING-MARKER', 'NOTES-MARKER', 'PAYMENT-MARKER']) expect(text, marker).not.toContain(marker);
  });
});

describe('what a source reports, in the flowchart', () => {
  test('has what differs from a field that paper shows, and nothing else', async () => {
    const add = (field: string, value: string, id = 'old-desk') => env.DB.prepare(`INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('connection', ?, ?, 'demo-pull', ?, '2026-01-02T00:00:00Z', 'x', '2026-01-02T00:00:00Z')`).bind(id, field, value).run();
    await sql("INSERT INTO system (id, name, archived) VALUES ('old', 'Old System', 1)");
    for (const [field, value] of [['status', 'enabled'], ['accessLevel', 'write'], ['flow', 'both'], ['toSystemId', 'old'], ['owner', 'Alex Example'], ['finding', 'FINDING-MARKER'], ['credentialLocation', 'LOCATION-MARKER'], ['turnOff', 'op://REF-MARKER/a/b']] as const) await add(field, value);
    await add('status', 'enabled', 'gone');
    const { reports, systems, connections } = await flowchart();
    expect(connections.find(({ id }) => id === 'old-desk')!.accessLevel, 'the same, so not in the list').toBe('write');
    expect(reports.filter(({ entityId }) => entityId === 'old-desk')).toEqual([['flow', 'both'], ['status', 'enabled'], ['toSystemId', 'old'], ['turnOff', REMOVED]].map(([field, value]) => ({ entityId: 'old-desk', field, value, source: 'demo-pull', observedAt: '2026-01-02T00:00:00Z' })));
    expect(reports.map(({ entityId }) => entityId)).not.toContain('gone');
    expect(systems.find(({ id }) => id === 'old')?.name, 'for the name of the end that the source reports').toBe('Old System');
  });
});

describe('every export', () => {
  const WAYS: [name: string, path: string, body: object, entity: string, id: string | null][] = [
    ['workbook', '/api/export', { timeZone: ZONE }, 'workbook', null], ['workbook with findings', '/api/export', { findings: true }, 'workbook', 'with-findings'], ['flowchart', '/api/export/flowchart', {}, 'flowchart', null],
  ];
  test.each(WAYS)('%s: is recorded, with what was in it', async (_, path, body, entity, entity_id) => {
    expect((await post(path, body)).status).toBe(200);
    expect(await events()).toEqual([{ actor: 'a@example.com', method: 'main', action: 'export', entity, entity_id }]);
  });
  test.each(WAYS)('%s: nothing is exported if that fails', async (_, path, body) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await sql("CREATE TRIGGER broken BEFORE INSERT ON access_event BEGIN SELECT RAISE(ABORT, 'no'); END");
    const response = await post(path, body);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Something went wrong.', requestId: expect.any(String) });
    log.mockRestore();
  });
  test.each(WAYS)('%s: is only for a person who may use the app, from the app', async (_, path, body) => {
    const cases: [string, Promise<Response>, number][] = [
      ['nobody', post(path, body, 'none'), 403], ['the agent', post(path, body, 'agent'), 403], ['another website', post(path, body, 'main', { origin: 'https://evil.example.com' }), 403],
      ['no JSON', post(path, body, 'main', { 'content-type': 'text/plain' }), 415], ['GET', call(path, 'main'), 405], ['too large', post(path, { x: 'x'.repeat(520_000) }), 413],
      ['a field that is not known', post(path, { ...body, all: true }), 400], ['no object', post(path, []), 400],
    ];
    for (const [name, answer, status] of cases) expect((await answer).status, name).toBe(status);
    expect(await events(), 'no export was made').toEqual([]);
    expect((await post(path, body, 'backup')).status, 'the backup sign-in').toBe(200);
  });
  test('a time zone that nobody has is refused', async () => {
    for (const timeZone of ['Nowhere/Else', '', 5, 'x'.repeat(200)]) expect((await post('/api/export', { timeZone })).status, String(timeZone)).toBe(400);
  });
  test('too much text gives an error, not half a file', async () => {
    const each = 100_000;
    await env.DB.prepare('INSERT INTO system (id, name, notes) SELECT value, value, hex(zeroblob(?)) FROM generate_series(1, ?)').bind(each / 2, MAX_EXPORT / each + 1).run()
      .catch(() => env.DB.prepare('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i <= ?2) INSERT INTO system (id, name, notes) SELECT i, i, hex(zeroblob(?1)) FROM n').bind(each / 2, MAX_EXPORT / each + 1).run());
    const response = await post('/api/export', {});
    expect(response.status).toBe(507);
    expect(await response.json()).toEqual({ error: expect.stringContaining('too large to export') });
  });
  test('every column is in the workbook, or left out on purpose', () => {
    for (const entity of ENTITIES) {
      if (entity === 'credential') continue;
      const exported: string[] = [...COLUMNS.workbook[entity], ...(entity === 'connection' ? FINDINGS : [])];
      expect([...exported, 'version', 'archived'].sort(), entity).toEqual([...CLASSES[entity].ordinary].sort());
    }
  });
});
