import type { ReactNode } from 'react';
import { ACCESS_FACTS, CONNECTED_FACTS, HOLDS_FACTS, NOT_PROOF } from '../../shared/legend.ts';
import { NOT_CONFIRMED, NOT_RECORDED, countOf, describe, formatDate } from '../../shared/format.ts';
import { CAN_IN, type Reach, targetsOf } from '../../shared/reach.ts';
import { type Connection, type DataItem, type Records, type Vendor, endOf } from '../lib/records.ts';
import { FactLine } from './access-badge.tsx';
import { EndLink } from './end-link.tsx';
import { Entry } from './field-list.tsx';
import { Explained } from './explained.tsx';

/** Connected to, holds data and can access data, each with what stands behind it. `connections` and `held` are the current ones. */
export function ReachFacts({ kind, record, reach, records, connections, held }: {
  kind: 'vendor' | 'system'; record: Pick<Vendor, 'id' | 'holdsData' | 'connectedEvidence' | 'holdsEvidence' | 'accessEvidence'>; reach: Reach; records: Records; connections: Connection[]; held: DataItem[];
}) {
  const reached = targetsOf(connections, kind, record.id!, records.ownerOf, records.doubtedStatus);
  const disabled = connections.filter((c) => c.status === 'disabled').length;
  const evidence = (text: string | null) => text !== null && <p className="mt-1 text-sm wrap-anywhere">{`Evidence: ${text}`}</p>;
  const fact = (which: keyof Reach, key: string, text: string, meaning: string, more: ReactNode) => (
    <div><div className="font-semibold"><FactLine kind={which} fact={key} text={text} /></div>{more}<Explained meaning={meaning} /></div>
  );
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-5">
      {fact('connected', reach.connected, CONNECTED_FACTS[reach.connected].name, CONNECTED_FACTS[reach.connected].meaning,
        <>{connections.length > 0 && <p className="mt-1">{`${countOf(connections.length, 'connection')}${disabled ? `, ${disabled} disabled` : ''}`}</p>}{evidence(record.connectedEvidence)}</>)}
      {fact('holds', reach.holds, HOLDS_FACTS[reach.holds].name, held.length ? 'It keeps its own copy. The evidence is below, with each kind of data.' : HOLDS_FACTS[reach.holds].meaning, (
        <>
          {held.length > 0 && <ul className="mt-1 list-disc pl-5">{held.map((item) => <li key={item.id} className="wrap-anywhere">{`${item.dataType} (${describe('sensitivity', item.sensitivity).toLowerCase()}, whose: ${describe('about', item.about).toLowerCase()})`}</li>)}</ul>}
          {!held.length && record.holdsData === 'yes' && <p className="mt-1">Which data is not confirmed.</p>}
          {evidence(record.holdsEvidence)}
        </>
      ))}
      {fact('access', reach.access, ACCESS_FACTS[reach.access].name, `${ACCESS_FACTS[reach.access].meaning} ${NOT_PROOF}`, (
        <><dl className="mt-1 grid gap-2">
          {CAN_IN.map(([can, label]) => reached.has(can) && (
            <Entry key={can} label={label}>
              <ul>{reached.get(can)!.map((target) => (
                <li key={`${target.kind}:${target.id}`}><EndLink end={target.id === null ? { entity: target.kind, id: '', name: NOT_RECORDED, archived: false } : endOf(records, target.kind, target.id)} /><span className="text-sm">{target.lastUsed ? `, last used ${formatDate(target.lastUsed)}` : `, use ${NOT_CONFIRMED.toLowerCase()}`}</span></li>
              ))}</ul>
            </Entry>
          ))}
        </dl>{evidence(record.accessEvidence)}</>
      ))}
    </div>
  );
}
