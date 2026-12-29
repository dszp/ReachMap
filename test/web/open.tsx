import { type RenderResult, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { createMemoryHistory } from '@tanstack/react-router';
import { vi } from 'vitest';
import type { ChangeRequest, FlowchartAnswer, LookupAnswer, MapAnswer, RecordEntity, SensitiveAnswer, SensitiveRequest, SourceReport, Who } from '../../src/shared/api.ts';
import { byAccess } from '../../src/shared/ends.ts';
import { CLASSES } from '../../src/shared/model.ts';
import { App } from '../../src/web/app.tsx';
import { FACTS_OF, NO_EVIDENCE, counts, observations, rows, run } from '../fixture.ts';

// A stand-in for the Worker. test/read.test.ts tests the real answers; the types keep the two alike.

type Values = Record<string, unknown>;
const ordinary = <T,>(entity: RecordEntity, archived: 0 | 1) => (rows[entity] as Values[]).filter((row) => row.archived === archived)
  .map((row) => Object.fromEntries(CLASSES[entity].ordinary.map((field) => [field, row[field]]))) as T[];
const newestFirst = (id: string) => counts.filter((c) => c.dataItemId === id).map(({ dataItemId: _, ...count }) => count).reverse();

export const mapAnswer = (archived: 0 | 1 = 0): MapAnswer => ({
  systems: ordinary('system', archived), vendors: ordinary('vendor', archived), vendorUses: ordinary('vendor_use', archived), connections: ordinary('connection', archived),
  dataItems: ordinary<MapAnswer['dataItems'][number]>('data_item', archived).map((item) => ({ ...item, counts: newestFirst(item.id) })),
  reports: archived ? [] : (observations as SourceReport[]).map(({ entity, entityId, field, source, value, observedAt }) => ({ entity, entityId, field, source, value, observedAt })),
  collected: run.collected, notice: null,
});
/** What a vendor has if nobody recorded what it is to us, or where to check. */
export const NO_CONTACTS = { ...FACTS_OF.unknown, ...NO_EVIDENCE, website: null, statusPages: [], securityPage: null, securityContact: null, supportContact: null };
export const connection = (id: string) => mapAnswer().connections.find((c) => c.id === id)!;

export const PERSON: Who = { kind: 'person', role: 'admin', actor: 'alex@example.com', method: 'main' };
export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const refused = () => new Response("You don't have access to this app.", { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
export const broken = () => json({ error: 'Something went wrong.', requestId: 'request-1' }, 500);
/** What the browser gives for a redirect that it was told not to follow. A test can't create one with `new Response`. */
export const redirected = () => Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, status: { value: 0 }, ok: { value: false } });
export const unreachable = () => { throw new TypeError('Failed to fetch'); };
export const never = () => new Promise<Response>(() => {});

export type Answer = (body: unknown) => Response | Promise<Response>;
export type Server = {
  /** Answers that replace the usual ones, by address. '*' replaces all of them. Tests change it while a page is open. */
  answers: Record<string, Answer>;
  requests: { method: string; path: string; body: unknown }[];
};

const record = (entity: RecordEntity, id: string) => {
  const row = [...ordinary<Values>(entity, 0), ...ordinary<Values>(entity, 1)].find((r) => r.id === id);
  if (!row) return json({ error: 'Not found.' }, 404);
  return json({
    record: row,
    observations: observations.filter((o) => o.entity === entity && o.entityId === id).map(({ entity: _, entityId: __, ...o }) => o),
    ...(entity === 'data_item' && { counts: newestFirst(id) }),
    ...(entity === 'connection' && { credentialCount: rows.credential.filter((c) => c.connectionId === id).length }),
    ...(entity === 'vendor_use' && { credentialCount: rows.credential.filter((c) => c.vendorUseId === id).length }),
  });
};
const imported = { changes: [{ version: 1, action: 'create', actor: 'import', kind: 'import', reason: null, at: run.importedAt, fields: [] }] };
export const PARENTCO: LookupAnswer = {
  hits: [{
    title: 'ParentCo', end: { entity: 'vendor', id: 'parentco', archived: 0 }, archivedConnections: 0, matchingSystems: [], vendorTies: { connections: 'yes', hasSystem: true, hasContract: true, hasData: true, isDisputed: false, isComplete: true },
    vendor: mapAnswer().vendors.find((v) => v.id === 'parentco')!,
    connections: ['awkward-desk', 'old-desk', 'docs-reader'].map(connection).sort(byAccess),
  }],
  archived: [],
  reports: mapAnswer().reports,
};
/** What POST /api/sensitive gives for a connection or a vendor use. */
export const sensitiveAnswer = (entity: string, id: string): SensitiveAnswer => ({
  credentialLocation: entity === 'connection' ? rows.connection.find((c) => c.id === id)!.credentialLocation : null,
  credentials: rows.credential.filter((c) => (entity === 'connection' ? c.connectionId : c.vendorUseId) === id).map((c) => ({ ...c, observations: [] })),
  observations: [],
});
/** What POST /api/export/flowchart gives. */
export const flowchartAnswer = (): FlowchartAnswer => {
  const { vendors, systems, connections, dataItems, collected } = mapAnswer();
  return {
    at: '2026-01-02T20:04:05.000Z', by: PERSON.actor, collected, notice: null, dataItems,
    vendors: vendors.map(({ id, name, internal, soldToClients, clientsUse, isConnected, holdsData, canAccess }) => ({ id: id!, name, internal, soldToClients, clientsUse, isConnected, holdsData, canAccess, archived: 0 })), systems: systems.map(({ id, name, vendorId, isConnected, holdsData, canAccess }) => ({ id: id!, name, vendorId, isConnected, holdsData, canAccess, archived: 0 })),
    connections: connections.map((c) => ({ id: c.id!, orgId: c.orgId, vendorId: c.vendorId, name: c.name, fromVendorId: c.fromVendorId, fromSystemId: c.fromSystemId, toVendorId: c.toVendorId, toSystemId: c.toSystemId, flow: c.flow, dataTypes: c.dataTypes, accessLevel: c.accessLevel, accessBy: c.accessBy, status: c.status, turnOff: c.turnOff })),
    reports: [],
    leftOut: { items: 3, locations: 1, findings: 1, links: 0, archived: { vendor: 0, vendor_use: 0, system: 0, connection: 0, data_item: 0 } },
  };
};
export const workbookFile = () => new Response('the workbook', { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="reachmap-2026-01-02-1504.xlsx"' } });
const usual = (path: string, body: unknown): Response => {
  const [, , route, entity, id] = path.split('/').map(decodeURIComponent);
  if (route === 'me') return json(PERSON);
  if (route === 'map') return json(mapAnswer());
  if (route === 'archived') return json(mapAnswer(1));
  if (route === 'record') return record(entity as RecordEntity, id!);
  if (route === 'history') return json(imported);
  if (route === 'lookup') return json(PARENTCO);
  if (route === 'changes') {
    const change = body as ChangeRequest;
    return json({ ok: true, id: change.id ?? 'new-record', version: (change.version ?? 0) + 1 });
  }
  if (path === '/api/export/flowchart') return json(flowchartAnswer());
  if (path === '/api/export') return workbookFile();
  if (route === 'counts') return json({ ok: true });
  if (route === 'sensitive') return json(sensitiveAnswer((body as SensitiveRequest).entity, (body as SensitiveRequest).id));
  throw new Error(`No answer for ${path}`);
};

export type Page = RenderResult & { server: Server; user: UserEvent; address: () => string; history: ReturnType<typeof createMemoryHistory> };

/** Opens the app at an address. */
export function open(path: string, answers: Server['answers'] = {}): Page {
  const server: Server = { answers: { ...answers }, requests: [] };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    server.requests.push({ method: init.method ?? 'GET', path: input, body });
    const answer = server.answers[input] ?? server.answers['*'];
    return answer ? answer(body) : usual(input, body);
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  const user = userEvent.setup();
  return Object.assign(render(<App history={history} />), { server, user, history, address: () => history.location.href });
}

/** What happens when someone returns to the tab: Query loads again what is out of date. */
export const returnToTab = () => window.dispatchEvent(new Event('visibilitychange'));
export const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
/** The value beside a label. */
export const valueOf = (label: string, within: HTMLElement = document.body): string => {
  const term = [...within.querySelectorAll('dt')].find((dt) => dt.textContent === label);
  if (!term) throw new Error(`No field "${label}"`);
  return term.nextElementSibling!.textContent!;
};
