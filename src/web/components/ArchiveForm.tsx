import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { FieldError } from '../../shared/model.ts';
import type { Entity } from '../../shared/values.ts';
import { getArchived, getMap } from '../lib/api.ts';
import { type Outcome, useSend } from '../lib/change.ts';
import { type StoredRecord, reasonErrors } from '../lib/draft.ts';
import { useOpenForm } from '../lib/editing.tsx';
import { formatMoment } from '../../shared/format.ts';
import { mapQuery } from '../lib/queries.ts';
import { type Records, toRecords } from '../lib/records.ts';
import { FormFrame, Notice, OutcomeNotice, ReasonField, focusFirstProblem } from './forms.tsx';

type Blocker = { id: string; name: string; to?: '/vendors/$id' | '/systems/$id' | '/connections/$id' };
type Refusal = { errors: FieldError[]; blockers: Blocker[] };

/** Archives a record, or restores one that is archived. Nothing can be deleted. */
export function ArchiveForm({ entity, record, name, isArchived, onDone }: {
  entity: Entity; record: StoredRecord; name: string; isArchived: boolean;
  /** After the record was archived or restored, by this person or by someone else. */
  onDone?: (() => void) | undefined;
}) {
  const client = useQueryClient();
  const id = record.id!;
  const { isSending, send, again } = useSend();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();
  const [current, setCurrent] = useState({ record, changedBy: undefined as string | undefined });
  const [refusal, setRefusal] = useState<Refusal>();
  const [outcome, setOutcome] = useState<Outcome>();
  const frame = useRef<HTMLDivElement>(null);
  const verb = isArchived ? 'Restore' : 'Archive';
  const isUnsure = outcome?.kind === 'unsure';
  const { close } = useOpenForm({ isUnsaved: reason.trim() !== '', isSent: isSending || isUnsure });
  const finish = (text: string) => { if (close(text)) onDone?.(); };
  useEffect(() => { if (reasonError) focusFirstProblem(frame.current); }, [reasonError]);

  const settle = async (result: Outcome | undefined) => {
    if (!result) return undefined;
    setOutcome(undefined);
    if (result.kind === 'saved') return finish(isArchived ? 'Restored.' : 'Archived.');
    if (result.kind === 'invalid') {
      // What is in the way can be newer than this page, so it is loaded again. Not through Query: the answer to an earlier
      // save cancels its requests, and it would then give the old map. Without it, the message still says how many there are.
      const records = await Promise.all([getMap(), ...(isArchived ? [getArchived()] : [])]).then((maps) => toRecords(maps), () => undefined);
      // The page under the form is out of date too.
      void client.invalidateQueries({ queryKey: mapQuery.queryKey });
      return setRefusal({ errors: result.errors, blockers: records ? (isArchived ? archivedParentsOf(entity, id, records) : childrenOf(entity, id, records)) : [] });
    }
    if (result.kind === 'conflict') {
      const [latest] = result.current.changes;
      if (latest?.action === (isArchived ? 'restore' : 'archive')) return finish(`Already ${isArchived ? 'restored' : 'archived'} by ${latest.actor}.`);
      return setCurrent({ record: result.current.record, changedBy: latest && `${latest.actor} changed this record on ${formatMoment(latest.at)}. Select ${verb} again if you still want to.` });
    }
    return setOutcome(result);
  };
  const submit = async () => {
    setRefusal(undefined);
    const [error] = reasonErrors(reason);
    setReasonError(error?.message);
    if (!error) await settle(await send({ entity, base: current.record, patch: { archived: !isArchived }, reason: reason.trim() }));
  };
  return (
    <div ref={frame}>
      <FormFrame title={`${verb} ${name}?`} isSending={isSending} submit={verb} isLocked={isUnsure} notice={<OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />} onSubmit={() => void submit()}>
        {current.changedBy && <Notice key={current.record.version}><p>{current.changedBy}</p></Notice>}
        {refusal && (
          <Notice>
            {refusal.errors.map(({ field, message }) => <p key={field + message}>{message}</p>)}
            {refusal.blockers.length > 0 && <ul aria-label="In the way">{refusal.blockers.map((blocker) => <li key={blocker.id}>{blocker.to ? <Link to={blocker.to} params={{ id: blocker.id }} className="link">{blocker.name}</Link> : blocker.name}</li>)}</ul>}
          </Notice>
        )}
        <p>{isArchived ? 'It returns to the lists, with everything that was recorded.' : 'It leaves the lists, but nothing is deleted. You can restore it later.'}</p>
        <ReasonField value={reason} error={reasonError} onType={(text) => { setReason(text); setReasonError(undefined); }} />
      </FormFrame>
    </div>
  );
}

const linkTo = (to: NonNullable<Blocker['to']>) => ({ id, name }: { id?: string | undefined; name: string }): Blocker => ({ id: id!, name, to });

/** The records that refer to this one and are not archived. The same as childRules() in the Worker, but for credentials, whose titles are sensitive. */
function childrenOf(entity: Entity, id: string, records: Records): Blocker[] {
  const isVendor = entity === 'vendor';
  if (!isVendor && entity !== 'system') return [];
  return [
    ...(isVendor ? records.usesOfVendor.get(id) ?? [] : []).map((use) => ({ id: use.id!, name: `Contract of ${use.orgId}, on this page` })),
    ...(isVendor ? records.systemsOfVendor.get(id) ?? [] : []).map(linkTo('/systems/$id')),
    // Not those that only end at a system of the vendor.
    ...((isVendor ? records.connectionsOfVendor : records.connectionsOfSystem).get(id) ?? []).filter((c) => !isVendor || [c.vendorId, c.fromVendorId, c.toVendorId].includes(id)).map(linkTo('/connections/$id')),
    ...((isVendor ? records.dataOfVendor : records.dataOfSystem).get(id) ?? []).map((item) => ({ id: item.id!, name: `${item.dataType}, on this page` })),
  ];
}

/** The archived records that this one refers to. */
function archivedParentsOf(entity: Entity, id: string, records: Records): Blocker[] {
  const uses = [...records.usesOfVendor.values()].flat();
  const items = [...records.dataOfVendor.values(), ...records.dataOfSystem.values()].flat();
  const record: Record<string, unknown> = { ...(entity === 'system' ? records.systems.get(id) : entity === 'connection' ? records.connections.get(id) : entity === 'vendor_use' ? uses.find((use) => use.id === id) : entity === 'data_item' ? items.find((item) => item.id === id) : undefined) };
  const found = (map: Map<string, { id?: string | undefined; name: string; archived: 0 | 1 }>, fields: string[]) =>
    [...new Set(fields.map((field) => record[field]))].flatMap((parent) => (typeof parent === 'string' ? map.get(parent) ?? [] : [])).filter((parent) => parent.archived);
  return [
    ...found(records.vendors, ['vendorId', 'fromVendorId', 'toVendorId']).map(linkTo('/vendors/$id')),
    ...found(records.systems, ['systemId', 'fromSystemId', 'toSystemId']).map(linkTo('/systems/$id')),
  ];
}
