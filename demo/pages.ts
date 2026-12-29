/**
 * Every page of the app with something from the demo to show. `pnpm e2e` opens each one, and `pnpm screenshots` also takes
 * the pictures in docs/. A page that is missing here fails test/tools/demo.test.ts, so a new page needs demo data too.
 */
export const DEMO_PAGES: {
  name: string;
  /** The file in src/web/routes. */
  route: string;
  path: string;
  /** Text that is there only if the demo has data for the page. */
  shows: string[];
  /** What to look up before the picture. */
  search?: string;
  /** Whether to zoom out until all of the chart is in the picture. */
  isWhole?: true;
  /** The heading that the picture starts at, for a part further down a page. */
  from?: string;
}[] = [
  { name: 'vendors', route: 'index.tsx', path: '/', shows: ['24 vendors', 'Example Remote Tools'] },
  { name: 'top-vendors', route: 'top.tsx', path: '/top', shows: ['Dashlane', 'DocuSign', 'We stop using it in March.'] },
  { name: 'clients-data', route: 'clients.tsx', path: '/clients', shows: ['Internal and sold to clients', 'Salesforce'] },
  { name: 'systems', route: 'systems.index.tsx', path: '/systems', shows: ['10 systems', 'Client computers'] },
  { name: 'map', route: 'map.tsx', path: '/map', isWhole: true, shows: ['HaloPSA tickets', 'Entra ID'] },
  { name: 'breach-lookup', route: 'lookup.tsx', path: '/lookup', search: 'remote', shows: ['Remote control of client computers', 'Run the job'] },
  { name: 'breach-turn-off', route: 'lookup.tsx', path: '/lookup', search: 'remote', from: '3. Turn off its connections', shows: ['Run the job'] },
  { name: 'to-fill-in', route: 'fill-in.tsx', path: '/fill-in', shows: ['Barracuda'] },
  { name: 'vendor', route: 'vendors.$id.tsx', path: '/vendors/example-remote-tools', shows: ['Session recordings', 'In use, breach reported on 2026-01-14'] },
  { name: 'system', route: 'systems.$id.tsx', path: '/systems/tickets', shows: ['Alerts to tickets', '8,240'] },
  { name: 'connection', route: 'connections.$id.tsx', path: '/connections/remote-computers', shows: ['Staff can control a computer without anyone there.', 'Yearly review'] },
  { name: 'export', route: 'export.tsx', path: '/export', shows: ['Excel workbook'] },
  { name: 'print', route: 'print.tsx', path: '/print', shows: ['HaloPSA tickets'] },
];
