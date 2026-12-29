import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ChangeRequest, HistoryAnswer } from '../../shared/api.ts';
import type { Entity, FieldError } from '../../shared/model.ts';
import { ApiProblem, getHistory, getRecord, postChange } from './api.ts';
import type { StoredRecord } from './draft.ts';
import { checkSignIn, refresh } from './queries.ts';
import { showSaved } from './saved.ts';

// Sends one change and finds out what became of it, also when no answer came. Only the server knows
// that, so the same request is sent again: its ID makes sure that it is stored once.

type Entry = HistoryAnswer['changes'][number];
/** The record as it is now, with its history. A credential has only its version: its values are sensitive. */
export type Current = { record: StoredRecord; changes: Entry[] };

export type Outcome =
  | { kind: 'saved'; id: string }
  /** Nothing was changed. */
  | { kind: 'invalid'; errors: FieldError[] }
  | { kind: 'refused'; problem: ApiProblem }
  /** The record was changed first, by someone else or by the same person in another place. Nothing was saved. */
  | { kind: 'conflict'; current: Current }
  /** The same, but the record as it is now didn't load. */
  | { kind: 'conflict-not-loaded' }
  /** No answer came, so the change may have been saved. `problem` is why the last try had none. */
  | { kind: 'unsure'; problem: ApiProblem };

/** A change, and the record that it was made to, as the person saw it. null: the change adds a record. */
export type Change = { entity: Entity; base: StoredRecord | null; patch: ChangeRequest['patch']; reason: string };
/** A change with what was sent for it. The ID and the version are those of `base`, and each press of a button gives a new request ID. */
type Sent = { change: Change; request: ChangeRequest };

async function loadCurrent(client: QueryClient, entity: Entity, id: string): Promise<Outcome> {
  try {
    const [answer, { changes }] = await Promise.all([entity === 'credential' ? undefined : getRecord(entity, id), getHistory(entity, id)]);
    // The page under the form is out of date. It stays as it is while the form is open.
    refresh(client);
    return { kind: 'conflict', current: { record: answer ? answer.record : { id, version: changes[0]?.version ?? 0 }, changes } };
  } catch {
    checkSignIn(client);
    return { kind: 'conflict-not-loaded' };
  }
}

/** Long enough for a phone that changes from one network to another. */
const PAUSE = 500;

/** `isRepeat` is true for a request that was sent before and had no answer. */
async function sendChange(client: QueryClient, sent: Sent, isRepeat: boolean): Promise<Outcome> {
  const { change, request } = sent;
  try {
    const result = await postChange(request);
    if (result.ok) {
      showSaved(client, change, result);
      return { kind: 'saved', id: result.id };
    }
    if (result.error === 'invalid') return { kind: 'invalid', errors: result.errors };
    if (result.error === 'conflict') return await loadCurrent(client, request.entity, request.id!);
    return { kind: 'invalid', errors: [{ field: '', message: 'There is no such record.' }] };
  } catch (problem) {
    if (!(problem instanceof ApiProblem)) throw problem;
    if (!isRepeat && problem.mayHaveRun) {
      await new Promise((resolve) => { setTimeout(resolve, PAUSE); });
      return sendChange(client, sent, true);
    }
    checkSignIn(client);
    if (!isRepeat) return { kind: 'refused', problem };
    // A refusal of the repeat says nothing about the first copy, which the page may have to show.
    refresh(client);
    return { kind: 'unsure', problem };
  }
}

/** Runs one thing at a time. A second press while it runs does nothing. */
export function useOnce() {
  // Not only the state, which a second press in the same moment would not see yet.
  const isBusy = useRef(false);
  const [isSending, setSending] = useState(false);
  const once = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    if (isBusy.current) return undefined;
    isBusy.current = true;
    setSending(true);
    try {
      return await work();
    } finally {
      isBusy.current = false;
      setSending(false);
    }
  };
  return { isSending, once };
}

/** Sends a change, one at a time. After `unsure` or `conflict-not-loaded`, `again` finds out more. */
export function useSend() {
  const client = useQueryClient();
  const { isSending, once } = useOnce();
  const last = useRef<{ sent: Sent; outcome: Outcome }>(undefined);
  const keep = async (sent: Sent, work: Promise<Outcome>) => {
    const outcome = await work;
    last.current = { sent, outcome };
    return outcome;
  };
  return {
    isSending,
    send: (change: Change) => once(() => {
      const { entity, base, patch, reason } = change;
      const sent = { change, request: { entity, id: base?.id ?? null, version: base?.version ?? null, patch, reason, requestId: crypto.randomUUID() } };
      return keep(sent, sendChange(client, sent, false));
    }),
    again: () => once(() => {
      const { sent, outcome } = last.current!;
      return keep(sent, outcome.kind === 'unsure' ? sendChange(client, sent, true) : loadCurrent(client, sent.request.entity, sent.request.id!));
    }),
  };
}
