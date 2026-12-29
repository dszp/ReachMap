import type { MapAnswer } from '../../src/shared/api.ts';
import { FACTS_OF } from '../fixture.ts';
import { mapAnswer } from './open.tsx';

/** Four vendors for Top vendors: Alpha has access to Beta's desk, Gamma is always at the top, and Delta is kept out. Nothing about Beta's data is known. */
export function topMap(): MapAnswer {
  const map = mapAnswer();
  const [vendor, system, connection, item] = [map.vendors[0]!, map.systems[0]!, map.connections[0]!, map.dataItems[0]!];
  const add = (id: string, more: Partial<typeof vendor>) => ({ ...vendor, ...FACTS_OF.both, id, name: `${id[0]!.toUpperCase()}${id.slice(1)}`, version: 1, holdsData: 'no', holdsEvidence: 'Asked', canAccess: 'no', accessEvidence: 'Asked', topCall: 'points', topReason: null, ...more }) as typeof vendor;
  const link = (id: string, from: string, level: typeof connection.accessLevel) => ({
    ...connection, id, name: id, vendorId: from, fromVendorId: from, fromSystemId: null, toVendorId: null, toSystemId: 'beta-desk', accessLevel: level, accessBy: 'from', status: 'enabled', flow: 'forward',
  }) as typeof connection;
  return {
    ...map, reports: [],
    vendors: [add('alpha', { ifDown: 'stops', whatStops: 'Phones' }), add('beta', { holdsData: 'unknown' }), add('gamma', { topCall: 'top', topReason: 'We bill with it.' }), add('delta', { topCall: 'out', topReason: 'It ends in March.' })],
    systems: [{ ...system, id: 'beta-desk', name: 'Beta Desk', vendorId: 'beta' }],
    connections: [link('one', 'alpha', 'admin'), link('two', 'gamma', 'read')],
    dataItems: [{ ...item, id: 'alpha-data', vendorId: 'alpha', systemId: null, dataType: 'Passwords', sensitivity: 'restricted', about: 'unknown' }], vendorUses: [],
  };
}
