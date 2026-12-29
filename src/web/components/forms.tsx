import { type ComponentProps, type FormEvent, type ReactNode, createContext, useContext, useEffect, useId, useRef } from 'react';
import type { FieldError } from '../../shared/model.ts';
import type { Outcome } from '../lib/change.ts';
import { useMay } from '../lib/may.ts';
import { OpenForm, useAskToClose, useEditing, useFocusAfter } from '../lib/editing.tsx';
import { useLocation } from '@tanstack/react-router';
import { Button } from './ui/button.tsx';
import { Input } from './ui/input.tsx';

// What every form has: the button that opens it, its frame, its reason and what it says when something went wrong.

/** `of` is the rest of the button's name for a screen reader. On screen, the button stands beside the record that it is about. */
export type FormOpener = { key: string; button: string; of?: string; /** Without one, the form opens in another place. */ form?: () => ReactNode; onOpen?: () => void };

const OpenButton = ({ opener: { key, button, of, onOpen } }: { opener: FormOpener }) => {
  const { open } = useEditing();
  return <Button ref={useFocusAfter<HTMLButtonElement>(key)} variant="outline" onClick={() => { onOpen?.(); open(key); }}>{button}<Unseen>{of}</Unseen></Button>;
};
/** For a screen reader only. The name of a button must start with the text that people see. */
export const Unseen = ({ children }: { children?: string | undefined }) => children && <>{' '}<span className="sr-only">{children}</span></>;

/** Buttons, and the form that one of them opened in their place. While any form of the page is open, there are no buttons. Someone who can't change records gets nothing. */
export function Forms({ openers, className = 'mt-3' }: { openers: FormOpener[]; className?: string }) {
  const { current, wanted, last } = useEditing();
  const canEdit = useMay('edit');
  const active = openers.find(({ key, form }) => form && key === wanted);
  if (!canEdit) return null;
  return (
    <div className={`${className} print:hidden`}>
      {active ? <OpenForm key={active.key} formKey={active.key}>{active.form!()}</OpenForm> : current === null && (
        <div className="flex flex-wrap gap-3">{openers.map((opener) => <OpenButton key={opener.key} opener={opener} />)}</div>
      )}
      {/* Always there, so that a screen reader notices when its text changes. */}
      <p role="status" className="font-medium not-empty:mt-2">{openers.some(({ key }) => key === last?.key) ? last!.text : ''}</p>
    </div>
  );
}

const LockedContext = createContext(false);
/**
 * True while the fields of a form can't be changed. Text fields are then read-only and not disabled:
 * the Tab key still reaches them, so that anyone can read and copy what they typed. Other controls
 * have no such state, and are disabled.
 */
export const useLocked = () => useContext(LockedContext);
/** A button among the fields. */
export const FieldButton = ({ className = '', ...props }: ComponentProps<typeof Button>) =>
  <Button variant="outline" disabled={useLocked()} className={`disabled:opacity-60 ${className}`} {...props} />;

/** The frame of a form. Everything in it is off while `isSending`. */
export function FormFrame({ title, isSending, isLocked = false, submit, notice, children, onSubmit }: {
  title: string; isSending: boolean; submit: string;
  /** True while nobody knows whether the change was saved. What was sent stays in view, and can't be changed or sent as something new. */
  isLocked?: boolean;
  /** What came of the last press. Its buttons work while the fields are locked. */
  notice?: ReactNode;
  children: ReactNode; onSubmit: () => void;
}) {
  const id = useId();
  const heading = useRef<HTMLParagraphElement>(null);
  const askToClose = useAskToClose();
  // The button that opened the form is gone. From here, the Tab key and a screen reader go on into the form.
  useEffect(() => heading.current?.focus(), []);
  const send = (event: FormEvent) => {
    event.preventDefault();
    // The sheet over a page is inside the page for React, and so are its events.
    event.stopPropagation();
    if (!isLocked) onSubmit();
  };
  return (
    <form aria-labelledby={id} noValidate autoComplete="off" className="card scroll-mt-20" onSubmit={send}>
      <p ref={heading} id={id} tabIndex={-1} className="text-lg font-semibold wrap-anywhere outline-none">{title}</p>
      <fieldset disabled={isSending} className="mt-4 grid min-w-0 grid-cols-1 gap-5">
        {notice}
        <LockedContext value={isLocked}>{children}</LockedContext>
        <div className="flex flex-wrap items-center gap-3">
          {!isLocked && <Button type="submit" className="disabled:opacity-60">{submit}</Button>}
          <Button variant="outline" className="disabled:opacity-60" onClick={askToClose}>Cancel</Button>
        </div>
      </fieldset>
      <p role="status" className="not-empty:mt-3">{isSending ? 'Saving…' : ''}</p>
    </form>
  );
}

/** Everything that is wrong with some fields, a line for each. */
export const errorOf = (errors: FieldError[], ...fields: string[]): string | undefined =>
  [...new Set(errors.filter(({ field }) => fields.includes(field)).map(({ message }) => message))].join('\n') || undefined;

/** Says beside a field what to enter and what is wrong. */
export const Hints = ({ id, hint, error }: { id: string; hint?: ReactNode; error?: string | undefined }) => (
  <>
    {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">{hint}</p>}
    {error && <p id={`${id}-error`} className="mt-1 text-sm font-medium whitespace-pre-line wrap-anywhere text-destructive">{error}</p>}
  </>
);
/** The attributes that link a control to its Hints. */
export const linked = (id: string, hint: unknown, error: string | undefined) => ({
  'aria-invalid': error ? true as const : undefined,
  'aria-describedby': [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined,
});

/** One line of text with its label. `name` is how a form finds the first field with a problem. */
export function LineField({ name, label, hint, error, value, onType, ...more }: {
  name: string; label: string; hint?: ReactNode; error?: string | undefined; value: string; onType: (text: string) => void;
  type?: 'text' | 'date'; inputMode?: 'numeric' | 'url'; spellCheck?: boolean; autoCapitalize?: string; max?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      <Input id={id} name={name} value={value} readOnly={useLocked()} autoComplete="off" {...linked(id, hint, error)} {...more} onChange={(event) => onType(event.target.value)} />
      <Hints id={id} hint={hint} error={error} />
    </div>
  );
}

export const ReasonField = ({ value, error, onType }: { value: string; error?: string | undefined; onType: (text: string) => void }) => (
  <LineField name="reason" label="Reason for this change (required)" hint="The history shows it." value={value} error={error} onType={onType} />
);

/** Something that the person must know before they go on. It gets the focus, because the button that had it was off for a moment. */
export function Notice({ children, about }: { children: ReactNode; /** What it tells about. Something new gets the focus again. */ about?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [about]);
  return <div ref={ref} role="alert" tabIndex={-1} className="grid grid-cols-1 justify-items-start gap-2 rounded-lg border-2 border-notice bg-notice-surface px-4 py-3 wrap-anywhere">{children}</div>;
}

/** Moves the focus to the first control with a problem, in the order of the page. In a group, that is the wrong entry, if one is marked. */
export const focusFirstProblem = (form: HTMLElement | null) => {
  const first = form?.querySelector<HTMLElement>('[aria-invalid=true]');
  const within = first?.matches('[role=group]') ? first.querySelector<HTMLElement>('[aria-invalid=true]') ?? first.querySelector<HTMLElement>('input, button') : first;
  within?.focus();
};

/** What to say, and to offer, when a change was not simply saved, refused or in conflict. `onAgain` finds out more. */
export function OutcomeNotice({ outcome, onAgain }: { outcome: Outcome | undefined; onAgain?: () => void }) {
  // Without the search part and the fragment: the new tab is only for signing in.
  const { pathname } = useLocation();
  const signIn = <a href={pathname} target="_blank" rel="noopener noreferrer" className="link">Sign in again</a>;
  switch (outcome?.kind) {
    case 'refused': {
      const { kind, said, requestId } = outcome.problem;
      if (kind === 'signed-out') return <Notice><p>Not saved, because your sign-in ended. What you typed is still here. {signIn}, then come back and save.</p></Notice>;
      return <Notice><p>{`Not saved. ${said ?? 'The app refused the change.'}`}</p>{requestId && <p className="text-sm break-all">{`Request ID: ${requestId}`}</p>}</Notice>;
    }
    case 'unsure': return (
      <Notice about={outcome}>
        <p>No answer came, so the change may have been saved. Send it again to find out. It is saved only once.</p>
        {outcome.problem.kind === 'signed-out' && <p>Your sign-in ended. {signIn} first, then come back.</p>}
        <Button variant="outline" onClick={onAgain}>Send again</Button>
      </Notice>
    );
    case 'conflict-not-loaded': return (
      <Notice about={outcome}>
        <p>Not saved, because this record was changed after you opened it. The current values didn't load.</p>
        <Button variant="outline" onClick={onAgain}>Load them again</Button>
      </Notice>
    );
    default: return null;
  }
}
