import { useQueryClient } from '@tanstack/react-query';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { CredentialParent, ObservationEntry, SensitiveAnswer } from '../../shared/api.ts';
import { itemLinkError } from '../../shared/links.ts';
import { isSecretRef } from '../../shared/onepassword.ts';
import { type ApiProblem, postSensitive } from '../lib/api.ts';
import { type StoredRecord, withoutSensitive } from '../lib/draft.ts';
import { OpenForm, useEditing, useFocusAfter } from '../lib/editing.tsx';
import { labelOf } from '../../shared/fields.ts';
import { describe, formatDay } from '../../shared/format.ts';
import { useProblem } from '../lib/problem.ts';
import { checkSignIn } from '../lib/queries.ts';
import { ArchiveForm } from './ArchiveForm.tsx';
import { ArchivedMark } from './end-link.tsx';
import { Entry, FieldList } from './field-list.tsx';
import { Unseen } from './forms.tsx';
import { HistoryOnDemand } from './History.tsx';
import { archiveKey, editKey, RecordActions } from './record-actions.tsx';
import { RecordForm } from './RecordForm.tsx';
import { LoadFailed, Loading } from './states.tsx';
import { Button } from './ui/button.tsx';
import { NotRecorded, Value } from './value.tsx';

const LONGEST = 5 * 60_000;
/** Long enough to look something up in another app and come back. */
const LONGEST_HIDDEN = 60_000;

type State =
  | { kind: 'closed'; isExpired: boolean }
  | { kind: 'loading' }
  | { kind: 'failed'; problem: ApiProblem }
  | { kind: 'open'; answer: SensitiveAnswer; since: number };
const CLOSED: State = { kind: 'closed', isExpired: false };

/**
 * The details of one connection or contract, from the moment someone asks for them until they close
 * them, leave, or a few minutes have passed. They are in this component's state and nowhere else.
 */
function useDetails(entity: CredentialParent, id: string) {
  const client = useQueryClient();
  const [state, setState] = useState<State>(CLOSED);
  const request = useRef<AbortController>(undefined);
  const isSignedOut = useProblem().problem?.kind === 'signed-out';

  const drop = useCallback((isExpired = false) => {
    request.current?.abort();
    request.current = undefined;
    setState({ kind: 'closed', isExpired });
  }, []);
  const show = async () => {
    const mine = new AbortController();
    request.current?.abort();
    request.current = mine;
    setState({ kind: 'loading' });
    // From before the request, so that a slow answer doesn't add to the time.
    const since = Date.now();
    try {
      const answer = await postSensitive({ entity, id }, mine.signal);
      if (request.current === mine) setState({ kind: 'open', answer, since });
    } catch (problem) {
      if (request.current !== mine) return;
      checkSignIn(client);
      setState({ kind: 'failed', problem: problem as ApiProblem });
    }
  };

  useEffect(() => () => { request.current?.abort(); request.current = undefined; }, []);
  useEffect(() => { if (isSignedOut) drop(); }, [isSignedOut, drop]);
  const since = state.kind === 'open' ? state.since : undefined;
  useEffect(() => {
    if (since === undefined) return;
    let hiddenSince = document.visibilityState === 'hidden' ? Date.now() : undefined;
    // Phones pause timers, so each check looks at the clock. A clock that was set back proves nothing.
    const isOver = (start: number, longest: number) => { const time = Date.now() - start; return time >= longest || time < 0; };
    const check = () => { if (isOver(since, LONGEST) || (hiddenSince !== undefined && isOver(hiddenSince, LONGEST_HIDDEN))) drop(true); };
    const onVisibility = () => {
      check();
      hiddenSince = document.visibilityState === 'hidden' ? Date.now() : undefined;
    };
    // The browser can keep a page that was left, to show it again.
    const onLeave = () => drop(true);
    const timer = setInterval(check, 1000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', onLeave);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', onLeave);
    };
  }, [since, drop]);
  return { state, show: () => void show(), drop };
}

type Credential = StoredRecord & { archived: 0 | 1 };
type Open = (credential: SensitiveAnswer['credentials'][number], action: 'edit' | 'archive') => void;

/** Shows the password manager details of a connection or a contract when someone asks for them. Give it a key for each record. */
export function SensitiveDetails({ entity, id, isReadOnly }: { entity: CredentialParent; id: string; /** True where no form belongs. */ isReadOnly: boolean }) {
  const { state, show, drop } = useDetails(entity, id);
  const { wanted } = useEditing();
  /** The credential that a form is about, without its values. So the form can stay open after the details are gone. */
  const [chosen, setChosen] = useState<{ credential: Credential; key: string }>();
  const button = useFocusAfter<HTMLButtonElement>(chosen?.key ?? '');
  const open: Open = (row, action) => {
    const credential = withoutSensitive('credential', row) as Credential;
    setChosen({ credential, key: (action === 'edit' ? editKey : archiveKey)('credential', row.id!) });
    // The form to edit says of each value whether it is stored. Beside the values, that would only confuse.
    if (action === 'edit') drop();
  };
  // The title is as sensitive as the rest, so a form has it only while the details are there.
  const title = state.kind === 'open' ? state.answer.credentials.find((credential) => credential.id === chosen?.credential.id)?.title : undefined;
  return (
    <div className="mt-3 print:hidden">
      {state.kind === 'closed' && <Closed button={button} isExpired={state.isExpired} onShow={show} />}
      {state.kind === 'failed' && <LoadFailed what="The password manager details didn't load." error={state.problem} onRetry={show} />}
      {state.kind === 'loading' && <Loading>Loading the password manager details…</Loading>}
      {(state.kind === 'loading' || state.kind === 'open') && <Button variant="outline" onClick={() => drop()}>Hide password manager details</Button>}
      {state.kind === 'open' && <Details entity={entity} answer={state.answer} onOpen={isReadOnly ? undefined : open} />}
      {/* Beside the details and not in them: they can go at any moment, and typed text must not go with them. */}
      {chosen && wanted === chosen.key && (
        <div className="mt-3">
          <OpenForm key={chosen.key} formKey={chosen.key}>
            {chosen.key === editKey('credential', chosen.credential.id!) ? <RecordForm entity="credential" record={chosen.credential} name="credential" /> : (
              <ArchiveForm
                entity="credential" record={chosen.credential} name={title ?? 'credential'} isArchived={chosen.credential.archived === 1}
                // The details are from before the change.
                onDone={() => drop()}
              />
            )}
          </OpenForm>
        </div>
      )}
      <SavedText formKey={chosen?.key} />
    </div>
  );
}

const Closed = ({ button, isExpired, onShow }: { button: RefObject<HTMLButtonElement | null>; isExpired: boolean; onShow: () => void }) => (
  <>
    {isExpired && <p role="status" className="mb-2">The details were hidden again. Show them again if you still need them.</p>}
    <div className="flex flex-wrap items-center gap-3"><Button ref={button} variant="outline" onClick={onShow}>Show password manager details</Button><span className="text-sm text-muted-foreground">Viewing is recorded.</span></div>
  </>
);
function SavedText({ formKey }: { formKey: string | undefined }) {
  const { last } = useEditing();
  return <p role="status" className="font-medium not-empty:mt-2">{last && last.key === formKey ? last.text : ''}</p>;
}

function Details({ entity, answer: { credentialLocation, credentials, observations }, onOpen }: { entity: CredentialParent; answer: SensitiveAnswer; onOpen: Open | undefined }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section ref={ref} aria-label="Password manager details" tabIndex={-1} className="mt-3 grid gap-3 outline-none">
      {entity === 'connection' && (
        <dl className="card"><Entry label={labelOf('connection', 'credentialLocation')}><Value field="credentialLocation" value={credentialLocation} /><Reported field="credentialLocation" observations={observations} /></Entry></dl>
      )}
      {credentials.length ? <ul className="grid gap-3">{credentials.map((credential) => <CredentialCard key={credential.id} credential={credential} onOpen={onOpen} />)}</ul> : <p>No credentials are recorded.</p>}
    </section>
  );
}

function CredentialCard({ credential, onOpen }: { credential: SensitiveAnswer['credentials'][number]; onOpen: Open | undefined }) {
  const { id, title, link, secretRef, archived, observations } = credential;
  const isOpenable = link !== null && itemLinkError(link) === undefined;
  const field = (name: 'purpose' | 'lastRotated') => <Entry label={labelOf('credential', name)}><Value field={name} value={credential[name]} /><Reported field={name} observations={observations} /></Entry>;
  return (
    <li className="card">
      <h3 className="font-semibold wrap-anywhere">
        {isOpenable ? <a href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="link">{title}</a> : title}
        {archived === 1 && <ArchivedMark />}
      </h3>
      {/* It can be any site, so people see where it leads before they sign in there. */}
      {isOpenable && <p className="mt-1 text-sm wrap-anywhere">{`Opens ${new URL(link).host}`}</p>}
      {!isOpenable && <p className="mt-1 wrap-anywhere">{`Search your password manager for "${title}"`}</p>}
      {link !== null && !isOpenable && <p className="mt-1 text-sm">The stored link is not one that the app opens.</p>}
      <Reported field="title" observations={observations} />
      {observations.some(({ field: name, value }) => name === 'link' && value !== link) && <p className="mt-1 text-sm">A source reported another link.</p>}
      <div className="mt-3">
        <FieldList>
          {field('purpose')}
          <Entry label={labelOf('credential', 'secretRef')}>{secretRef === null ? <NotRecorded /> : <Reference text={secretRef} />}<Reported field="secretRef" observations={observations} /></Entry>
          {field('lastRotated')}
        </FieldList>
      </div>
      {onOpen && <RecordActions entity="credential" record={withoutSensitive('credential', credential) as Credential} name={title} onOpen={(action) => onOpen(credential, action)} />}
      <HistoryOnDemand entity="credential" id={id!} name={title} />
    </li>
  );
}

/** What sources reported. Someone who wants to take it over edits the credential. */
const Reported = ({ field, observations }: { field: string; observations: ObservationEntry[] }) =>
  observations.filter((report) => report.field === field).map((report) => <p key={report.id} className="mt-1 text-sm">{`${report.source} reported: ${describe(field, report.value)}, on ${formatDay(report.observedAt)}`}</p>);

/** A secret reference as text. It is an address for a program, not for a browser, so it is never a link. */
function Reference({ text }: { text: string }) {
  const [message, setMessage] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Copied.');
    } catch {
      setMessage("Couldn't copy. Select the reference and copy it.");
    }
  };
  if (!isSecretRef(text)) return <span>The stored text is not a secret reference.</span>;
  return (
    <>
      <code className="block break-all select-all">{text}</code>
      <Button variant="outline" className="mt-2" onClick={() => void copy()}>Copy<Unseen>the secret reference</Unseen></Button>
      <p role="status" className="not-empty:mt-1">{message}</p>
    </>
  );
}
