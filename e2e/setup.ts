import { seed } from '../test/fixture.ts';
import { serveCopy } from '../tools/local-db.ts';

/** What a vendor with a page for each product has. */
const LONG_PAGES = ['remote-monitoring', 'backup-and-recovery', 'identity-and-access-management', 'ticketing', 'documentation'].map((name) =>
  `https://status.averyveryverylongvendorname.example.com/products/${name}/regions/north-america/current-status?view=all#incidents`);
/** An archived vendor with its connection, and one with long words and an archived second contract, which the fixture doesn't have. */
const MORE = `
INSERT INTO vendor (id, name, category, archived) VALUES ('gone', 'Gone Example', 'Backup', 1), ('long', 'Averyveryverylongvendornamewithoutanyspaces International Holdings', 'Monitoring and remote management', 0);
INSERT INTO vendor_use (id, org_id, vendor_id, status, owner) VALUES
  ('example-org:long', 'example-org', 'long', 'Paid for by another company until the contract ends, then up for review with averyveryverylongreasonwithoutanyspaces', 'Averyveryverylongownernamewithoutanyspaces Example');
INSERT INTO org (id, name) VALUES ('other-org', 'Other Org');
INSERT INTO vendor_use (id, org_id, vendor_id, status, archived) VALUES ('other-org:long', 'other-org', 'long', 'trial', 1);
UPDATE vendor_use SET status = 'Paid by the parent company until the next yearly review, then to be decided by whoever owns the budget for the shared tools', owner = 'Alex Example' WHERE vendor_id = 'level-read';
UPDATE connection SET turn_off = NULL WHERE id = 'docs-reader';
UPDATE vendor SET website = 'https://parentco.example.com/', status_pages = '["https://status.example.com/"]', security_page = 'https://parentco.example.com/security',
  security_contact = 'security@example.com', support_contact = '555-0100, day and night' WHERE id = 'parentco';
UPDATE vendor SET website = 'https://averyveryverylongvendorname.example.com/', status_pages = '${JSON.stringify(LONG_PAGES)}',
  security_page = 'https://averyveryverylongvendorname.example.com/trust/security/advisories/current/all-products/overview',
  security_contact = 'https://averyveryverylongvendorname.example.com/trust/report-a-security-incident/form',
  support_contact = 'averyveryverylongaddress@averyveryverylongvendorname.example.com
555-0100, extension 12, Monday to Friday' WHERE id = 'long';
UPDATE vendor SET status_pages = '["https://status.example.com/gone"]', support_contact = '555-0199' WHERE id = 'gone';
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, turn_off, status, archived) VALUES
  ('gone-desk', 'example-org', 'gone', 'Gone Example to Desk', 'gone', 'desk', 'forward', '["tickets"]', 'read', 'Remove the key.', 'disabled', 1),
  ('long-desk', 'example-org', 'long', 'Averyveryverylongvendornamewithoutanyspaces International Holdings to Desk', 'long', 'desk', 'both', '["tickets","averyveryverylongkindofdatawithoutanyspaces"]', 'user-write', 'Open Admin > Integrations > API keys.
Remove the key named "averyveryverylongkeynamewithoutanyspaces-0001".', 'enabled', 0);
INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use) VALUES ('clientco', 'ClientCo Example', 'Backup', 'no', 'no', 'yes'), ('clientapp', 'Client App Example', 'Scheduling', 'no', 'no', 'yes'),
  ('mismatch', 'Mismatch Example', 'Reports', 'no', 'no', 'yes'), ('shared', 'Shared Example', 'Signatures', 'yes', 'yes', 'yes'), ('contracted', 'Contracted Example', 'Payroll', 'no', 'no', 'yes'),
  ('retired', 'Retired Example', 'Surveys', 'no', 'no', 'no'), ('leftover', 'Leftover Example', 'Forms', 'no', 'no', 'no'),
  ('disputed', 'Disputed Example', 'Storage', 'no', 'no', 'yes');
INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'disputed', 'internal', 'demo-pull', 'yes', '2026-01-04T12:00:00Z', 'demo-pull', '2026-01-04T12:00:00Z');
UPDATE vendor SET internal = 'yes', internal_evidence = 'On the invoice of 2026-01-15', sold_to_clients = 'no', sold_evidence = 'Not in the price list of 2026-02-01' WHERE id = 'parentco';
UPDATE vendor SET sold_to_clients = 'yes', sold_evidence = 'In the price list of 2026-02-01, under averyveryverylongproductnamewithoutanyspaces', clients_use = 'yes' WHERE id = 'long';
INSERT INTO vendor_use (id, org_id, vendor_id, status) VALUES ('example-org:contracted', 'example-org', 'contracted', 'paid');
INSERT INTO data_item (id, org_id, vendor_id, data_type, sensitivity) VALUES ('contracted-files', 'example-org', 'contracted', 'Files', 'internal');
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, turn_off, status, archived) VALUES
  ('mismatch-mail', 'example-org', 'mismatch', 'Mismatch Example to Mail', 'mismatch', 'mail', 'forward', '["tickets"]', 'read', 'Remove the key.', 'disabled', 0),
  ('leftover-mail', 'example-org', 'leftover', 'Leftover Example to Mail', 'leftover', 'mail', 'forward', '["tickets"]', 'read', 'Remove the key.', 'enabled', 0);
UPDATE connection SET access_by = 'from' WHERE from_vendor_id IS NOT NULL AND id <> 'leftover-mail';
UPDATE data_item SET about = 'clients', evidence = 'Counted in the system itself on 2026-01-02' WHERE id = 'desk-tickets';
INSERT INTO vendor (id, name, category, internal, sold_to_clients, sold_evidence, clients_use, is_connected, connected_evidence, holds_data, holds_evidence, can_access, access_evidence, no_status_page) VALUES
  ('mailer', 'Mailer Example', 'Email', 'yes', 'yes', 'In the price list of 2026-02-01', 'yes', 'unknown', NULL, 'unknown', NULL, 'unknown', NULL, NULL),
  ('planner', 'Planner Example', 'Scheduling', 'yes', 'no', 'Not in the price list of 2026-02-01', 'unknown', 'unknown', NULL, 'no', 'Vendor documentation: https://docs.example.com/planner/storage, 2 Jan 2026', 'unknown', NULL, NULL),
  ('notebook', 'Notebook Example', 'Documentation', 'yes', 'unknown', NULL, 'unknown', 'no', 'Answered. alex@example.com, 2 Jan 2026', 'unknown', NULL, 'no', 'Answered. alex@example.com, 2 Jan 2026', 'Answered. alex@example.com, 2 Jan 2026');
INSERT INTO vendor_use (id, org_id, vendor_id, status, payment_evidence, has_contract, contract_evidence) VALUES ('example-org:notebook', 'example-org', 'notebook', 'paid', 'Last payment seen on 2026-01-01', 'no', 'Answered. alex@example.com, 2 Jan 2026');
INSERT INTO data_item (id, org_id, vendor_id, data_type, contents, sensitivity, about, evidence) VALUES
  ('mailer-email', 'example-org', 'mailer', 'Email', 'Copies of messages and attachments', 'confidential', 'both', 'Vendor documentation: https://docs.example.com/mailer/storage, 2 Jan 2026');
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, access_by, turn_off, status, last_used, archived) VALUES
  ('mailer-desk', 'example-org', 'mailer', 'Mailer Example to Desk', 'mailer', 'desk', 'forward', '["tickets"]', 'user-write', 'from', 'Remove the app under Integrations.', 'enabled', '2025-12-30', 0),
  ('planner-desk', 'example-org', 'planner', 'Planner Example sign-in', 'planner', 'desk', 'reverse', '["names","email addresses"]', 'sign-in', 'from', 'Remove the sign-in app.', 'enabled', NULL, 0);
INSERT INTO observation (entity, entity_id, field, source, value, observed_at, actor, recorded_at) VALUES ('vendor', 'notebook', 'holdsData', 'vendor pages', 'yes', '2026-01-04T12:00:00Z', 'demo-pull', '2026-01-04T12:00:00Z');
`;

/** More than a page has room for. */
const LONG_STEPS = `${Array.from({ length: 70 }, (_, i) => `${i + 1}. Open the settings page ${i + 1}.`).join('\n')}\nLAST-STEP`;
const n = (count: number, row: (i: number) => string) => Array.from({ length: count }, (_, i) => row(i)).join(',\n');
/** One vendor in six is in each group: both, internal, sold, not known, not in use and clients only. */
const FACTS = [['yes', 'yes', 'yes'], ['yes', 'no', 'no'], ['no', 'yes', 'yes'], ['unknown', 'no', 'yes'], ['no', 'no', 'no'], ['no', 'no', 'yes']];
const LEVELS = ['admin', 'write', 'unknown', 'user-write', 'sign-in', 'read', 'user-read'];
const FLOWS = ['forward', 'reverse', 'both', 'unknown'];
/** A system with 55 vendors at its connections, one with 100, one with a single connection, and a few systems that are connected to each other. */
const CHARTS = `
INSERT INTO system (id, name) VALUES ('busy', 'Busy Hub'), ('single', 'Single'), ('files', 'Files'), ('phones', 'Phones'),
  ('reports', 'Reports and dashboards for every team, with a long name'), ('backup', 'Backup');
INSERT INTO vendor (id, name, category) VALUES ${n(55, (i) => `('many-${i}', '${i === 3 ? 'Example Vendor with a name that needs more than the two lines of a box on a phone, so it is cut off' : `Example Vendor ${i}`}', 'Integration')`)};
${FACTS.map(([internal, sold, use], i) => `UPDATE vendor SET internal = '${internal}', sold_to_clients = '${sold}', clients_use = '${use}' WHERE id GLOB 'many-*' AND CAST(substr(id, 6) AS INTEGER) % 6 = ${i};`).join('\n')}
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, turn_off, status, last_used, archived) VALUES
  ${n(55, (i) => `('many-${i}', 'example-org', 'many-${i}', 'Example Vendor ${i} to Busy Hub', 'many-${i}', 'busy', '${FLOWS[i % 4]}', '["tickets"]', '${i % 5 === 4 ? 'sign-in' : LEVELS[[0, 1, 2, 3, 5, 6][i % 6]!]}', 'Remove the key.', '${i % 7 === 6 ? 'disabled' : 'enabled'}', NULL, 0)`)},
  ('many-again', 'example-org', 'many-0', 'Example Vendor 0 reads Busy Hub', 'many-0', 'busy', 'reverse', '["contacts"]', 'read', 'Remove the second key.', 'enabled', NULL, 0),
  ('one-single', 'example-org', 'many-1', 'Example Vendor 1 to Single', 'many-1', 'single', 'forward', '["tickets"]', 'admin', 'Remove the key.', 'enabled', NULL, 0);
INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_system_id, flow, data_types, access_level, turn_off, status, archived) VALUES
  ${[['files', 'reports', 'forward', 'read'], ['files', 'reports', 'reverse', 'write'], ['phones', 'reports', 'forward', 'admin'], ['reports', 'backup', 'both', 'unknown'], ['files', 'backup', 'unknown', 'user-read'], ['busy', 'busy', 'forward', 'write'], ['phones', 'busy', 'forward', 'sign-in'],
    ['reports', 'phones', 'forward', 'read'], ['phones', 'reports', 'unknown', 'read'], ['files', 'backup', 'forward', 'admin'], ['backup', 'single', 'forward', 'user-write'], ['single', 'backup', 'unknown', 'user-read'],
    ['files', 'backup', 'reverse', 'sign-in'], ['files', 'backup', 'reverse', 'sign-in']]
    .map(([from, to, flow, level], i) => `('between-${i}', 'example-org', 'many-2', 'Between ${from} and ${to} ${i}', '${from}', '${to}', '${flow}', '["files"]', '${level}', 'Remove the link in Admin.', '${[2, 4, 9, 13].includes(i) ? 'disabled' : 'enabled'}', 0)`).join(',\n  ')};
INSERT INTO system (id, name) VALUES ('hundred', 'Hundred Hub');
INSERT INTO vendor (id, name, category) VALUES ${n(45, (i) => `('more-${i}', 'Another Vendor ${i}', 'Integration')`)};
INSERT INTO connection (id, org_id, vendor_id, name, from_system_id, to_vendor_id, flow, data_types, access_level, turn_off, status, archived) VALUES
  ${n(100, (i) => `('hundred-${i}', 'example-org', '${i < 55 ? `many-${i}` : `more-${i - 55}`}', 'Hundred Hub to vendor ${i}', 'hundred', '${i < 55 ? `many-${i}` : `more-${i - 55}`}', '${FLOWS[i % 4]}', '["tickets"]', '${LEVELS[i % 7]}', '${i === 0 ? LONG_STEPS : `Remove key ${i}.`}', '${i % 10 === 9 ? 'disabled' : 'enabled'}', 0)`)};
`;

/** Tools that are connected to each other, for Top vendors: with data, a call for each choice, and answers about being down. The names are made up. */
const TOOLS = ['Hazel Remote', 'Cedar Service', 'Maple Voice', 'Juniper Monitoring', 'Quince Sign-in', 'Birch Backup', 'Willow Documents', 'Aspen Mail', 'Rowan Security', 'Elm Billing', 'Iris Invoices', 'Poplar Forms', 'Alder Reports', 'Sorrel Scheduling'];
const toolId = (name: string) => name.toLowerCase().replaceAll(' ', '-');
const ANSWERS = [['yes', 'yes', 'yes'], ['yes', 'no', 'yes'], ['yes', 'yes', 'yes'], ['yes', 'unknown', 'unknown']];
/** Who has access to what: the level, which way data moves, and the status. */
const LINKS: [string, string, string, string, string?][] = [
  ['Hazel Remote', 'requests', 'admin', 'both'], ['Hazel Remote', 'documents', 'write', 'forward'], ['Juniper Monitoring', 'requests', 'write', 'forward'], ['Juniper Monitoring', 'remote-control', 'admin', 'both'],
  ['Cedar Service', 'remote-control', 'read', 'reverse'], ['Cedar Service', 'documents', 'read', 'reverse'], ['Cedar Service', 'sign-in', 'unknown', 'unknown'], ['Maple Voice', 'requests', 'user-write', 'both'],
  ['Birch Backup', 'mailboxes', 'admin', 'reverse'], ['Birch Backup', 'requests', 'write', 'forward'], ['Willow Documents', 'requests', 'read', 'reverse'], ['Willow Documents', 'remote-control', 'read', 'reverse'],
  ['Rowan Security', 'mailboxes', 'admin', 'both'], ['Rowan Security', 'remote-control', 'write', 'both'], ['Rowan Security', 'requests', 'write', 'forward'], ['Elm Billing', 'requests', 'read', 'reverse'],
  ['Quince Sign-in', 'mailboxes', 'write', 'both'], ['Quince Sign-in', 'requests', 'sign-in', 'forward'], ['Aspen Mail', 'requests', 'user-read', 'reverse'], ['Iris Invoices', 'requests', 'admin', 'reverse'],
  ['Alder Reports', 'requests', 'read', 'reverse'], ['Sorrel Scheduling', 'requests', 'write', 'both', 'disabled'], ['Hazel Remote', 'requests', 'read', 'reverse'],
];
const DATA: [string, string, string, string][] = [
  ['Hazel Remote', 'Passwords', 'restricted', 'both'], ['Hazel Remote', 'Devices', 'internal', 'both'], ['Cedar Service', 'Tickets', 'confidential', 'both'], ['Cedar Service', 'Contacts', 'confidential', 'clients'], ['Cedar Service', 'Passwords', 'restricted', 'unknown'],
  ['Cedar Service', 'Invoices', 'confidential', 'us'], ['Cedar Service', 'Files', 'internal', 'both'], ['Maple Voice', 'Recordings', 'confidential', 'both'], ['Juniper Monitoring', 'Devices', 'internal', 'both'], ['Quince Sign-in', 'Names', 'confidential', 'both'],
  ['Birch Backup', 'Copies of messages', 'restricted', 'both'], ['Willow Documents', 'Passwords', 'restricted', 'both'], ['Aspen Mail', 'Messages', 'restricted', 'both'], ['Rowan Security', 'Sign-in logs', 'confidential', 'unknown'], ['Elm Billing', 'Invoices', 'confidential', 'us'], ['Iris Invoices', 'Invoices', 'confidential', 'us'],
];
const TOP = `
INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use) VALUES ${TOOLS.map((name, i) => `('${toolId(name)}', '${name}', 'Tools', ${ANSWERS[i % 4]!.map((answer) => `'${answer}'`).join(', ')})`).join(',\n  ')};
INSERT INTO system (id, name, vendor_id) VALUES ('requests', 'Requests', 'cedar-service'), ('remote-control', 'Remote control', 'hazel-remote'), ('documents', 'Shared documents', 'willow-documents'), ('mailboxes', 'Mailboxes', 'aspen-mail'), ('sign-in', 'Sign-in service', 'quince-sign-in');
INSERT INTO data_item (id, org_id, vendor_id, data_type, sensitivity, about) VALUES ${DATA.map(([name, type, sensitivity, about], i) => `('tool-data-${i}', 'example-org', '${toolId(name)}', '${type}', '${sensitivity}', '${about}')`).join(',\n  ')};
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, access_by, turn_off, status, archived) VALUES
  ${LINKS.map(([name, system, level, flow, status = 'enabled'], i) => `('tool-${i}', 'example-org', '${toolId(name)}', '${name} to ${system} ${i}', '${toolId(name)}', '${system}', '${flow}', '["tickets"]', '${level}', 'from', 'Remove the key.', '${status}', 0)`).join(',\n  ')};
UPDATE vendor SET top_call = 'top', top_reason = 'Nobody can sign in to anything without it.', if_down = 'stops', what_stops = 'Every sign-in' WHERE id = 'quince-sign-in';
UPDATE vendor SET top_call = 'out', top_reason = 'We leave it in January.', if_down = 'nothing', if_down_evidence = 'Answered. alex@example.com, 2 Jan 2026' WHERE id = 'iris-invoices';
UPDATE vendor SET if_down = 'stops', what_stops = 'Remote help and updates' WHERE id = 'hazel-remote';
UPDATE vendor SET if_down = 'slows', what_stops = 'New tickets come in by phone only' WHERE id = 'cedar-service';
INSERT INTO change_set (entity, entity_id, version, action, actor, kind, reason, at) VALUES ('vendor', 'quince-sign-in', 1, 'create', 'alex@example.com', 'person', NULL, '2026-01-02T15:00:00.000Z'), ('vendor', 'iris-invoices', 1, 'create', 'alex@example.com', 'person', NULL, '2026-01-02T15:00:00.000Z');
INSERT INTO change_field (entity, entity_id, version, field, old, new) VALUES ('vendor', 'quince-sign-in', 1, 'topCall', NULL, 'top'), ('vendor', 'iris-invoices', 1, 'topCall', NULL, 'out');
`;

/** For Clients’ data: a system that has it, one vendor that keeps only our own, one that keeps nothing, and one that is out of use and still has a copy. */
const CLIENTS = `
INSERT INTO vendor (id, name, category, internal, sold_to_clients, clients_use, holds_data, holds_evidence, can_access, access_evidence, is_connected, connected_evidence) VALUES
  ('moss-payroll', 'Moss Payroll', 'Tools', 'yes', 'no', 'no', 'unknown', NULL, 'no', 'Asked on 2026-01-02', 'no', 'Asked on 2026-01-02'),
  ('reed-lookup', 'Reed Lookup', 'Tools', 'yes', 'no', 'no', 'no', 'Asked on 2026-01-02', 'unknown', NULL, 'unknown', NULL),
  ('fern-surveys', 'Fern Surveys', 'Tools', 'no', 'no', 'no', 'unknown', NULL, 'no', 'Asked on 2026-01-02', 'no', 'Asked on 2026-01-02');
INSERT INTO data_item (id, org_id, vendor_id, data_type, sensitivity, about) VALUES ('moss-pay', 'example-org', 'moss-payroll', 'Payroll', 'restricted', 'us'), ('fern-answers', 'example-org', 'fern-surveys', 'Contacts', 'confidential', 'clients');
INSERT INTO data_item (id, org_id, system_id, data_type, sensitivity, about) VALUES ('requests-tickets', 'example-org', 'requests', 'Tickets', 'confidential', 'both');
INSERT INTO connection (id, org_id, vendor_id, name, from_vendor_id, to_system_id, flow, data_types, access_level, access_by, turn_off, status, archived) VALUES
  ('reed-requests', 'example-org', 'reed-lookup', 'Reed Lookup to requests', 'reed-lookup', 'requests', 'reverse', '["tickets"]', 'read', 'from', 'Remove the key.', 'enabled', 0);
`;

/** As in real data: what someone recorded as "no" says what shows it. */
const EVIDENCE = [['internal', 'internal_evidence'], ['sold_to_clients', 'sold_evidence'], ['clients_use', 'clients_use_evidence']]
  .map(([fact, evidence]) => `UPDATE vendor SET ${evidence} = 'Checked on 2026-01-02' WHERE ${fact} = 'no' AND ${evidence} IS NULL;\n`).join('');

/** Returns what Playwright runs after the last test. */
export default async function setup() {
  let sql = '';
  await seed({ prepare: (text) => text, batch: async (all: string[]) => { sql = all.map((s) => `${s};\n`).join(''); } });
  return serveCopy(`${sql}${MORE}${CHARTS}${TOP}${CLIENTS}${EVIDENCE}`);
}
