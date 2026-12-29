import { useBlocker, useLocation, useNavigate } from '@tanstack/react-router';
import { type ReactNode, type RefObject, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';

// One form is open at a time, so there is only one place where typed text can be lost. What counts as
// open is the form that is mounted, and not a button that was pressed: a form can also go away
// because its place did, and an answer can arrive for a form that is long gone.

/** A mounted form. Another form in the same place, also one for the same record, is another object. */
type Mounted = { key: string; isUnsaved: boolean; isSent: boolean };

type Editing = {
  /** The key of the form that is mounted. */
  current: string | null;
  /** The form that was asked for on this page. */
  wanted: string | null;
  /** The form that closed last on this page, and what came of it. */
  last: { key: string; text: string } | null;
  open: (key: string) => void;
  mount: (form: Mounted) => () => void;
  update: (form: Mounted, change: Partial<Mounted>) => void;
  close: (form: Mounted, text: string) => boolean;
  ask: () => void;
};
const Context = createContext<Editing | null>(null);
export const useEditing = (): Pick<Editing, 'current' | 'wanted' | 'last' | 'open'> => useContext(Context)!;

/** The state of a link that opens a form on the page it goes to, once the person is there. */
export const opensForm = (key: string) => ({ opensForm: key });

export function EditingProvider({ children }: { children: ReactNode }) {
  const { pathname, state: { opensForm: asked } } = useLocation();
  const navigate = useNavigate();
  const [wanted, setWanted] = useState<{ key: string; pathname: string } | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [last, setLast] = useState<{ key: string; text: string; pathname: string } | null>(null);
  const [asksToClose, setAsksToClose] = useState(false);
  const [isSent, setSent] = useState(false);
  const mounted = useRef<Mounted>(null);

  // Details over the page change only the search part of the address, and the form stays under them.
  const isLeaving = useCallback(({ current: from, next }: { current: { pathname: string }; next: { pathname: string } }) => mounted.current?.isUnsaved === true && from.pathname !== next.pathname, []);
  const blocker = useBlocker({ shouldBlockFn: isLeaving, enableBeforeUnload: false, withResolver: true });
  const here = useRef({ pathname, blocker });
  useLayoutEffect(() => { here.current = { pathname, blocker }; });

  const open = useCallback((key: string) => { setLast(null); setWanted({ key, pathname: here.current.pathname }); }, []);
  const mount = useCallback((form: Mounted) => {
    mounted.current = form;
    setCurrent(form.key);
    setSent(form.isSent);
    return () => {
      if (mounted.current !== form) return;
      mounted.current = null;
      setCurrent(null);
      setAsksToClose(false);
    };
  }, []);
  const update = useCallback((form: Mounted, change: Partial<Mounted>) => {
    Object.assign(form, change);
    if (mounted.current === form) setSent(form.isSent);
  }, []);
  const close = useCallback((form: Mounted, text: string) => {
    if (mounted.current !== form) return false;
    mounted.current = null;
    setCurrent(null);
    setLast({ key: form.key, text, pathname: here.current.pathname });
    setWanted(null);
    setAsksToClose(false);
    // The form was done before the person said whether to leave it, so there is nothing left to ask.
    here.current.blocker.reset?.();
    return true;
  }, []);
  const ask = useCallback(() => {
    const form = mounted.current;
    if (form?.isUnsaved) setAsksToClose(true);
    else if (form) close(form, '');
  }, [close]);

  // A form that was left doesn't open again when someone comes back.
  useEffect(() => {
    setWanted((before) => (before?.pathname === pathname ? before : null));
    setLast((before) => (before?.pathname === pathname ? before : null));
  }, [pathname]);
  useEffect(() => {
    if (!asked) return;
    open(asked);
    // Or it would open again for someone who comes back to this step of the history.
    void navigate({ to: '.', search: true, hash: true, state: {}, replace: true, resetScroll: false });
  }, [asked, open, navigate]);

  // The router's own version of this isn't there for every kind of history.
  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => { if (mounted.current?.isUnsaved) event.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  const wantedHere = wanted?.pathname === pathname ? wanted.key : null;
  const lastHere = last?.pathname === pathname ? last : null;
  const value = useMemo(() => ({ current, wanted: wantedHere, last: lastHere, open, mount, update, close, ask }), [current, wantedHere, lastHere, open, mount, update, close, ask]);
  return (
    <Context value={value}>
      {children}
      <LeaveDialog
        isOpen={asksToClose || blocker.status === 'blocked'} isSent={isSent}
        onStay={() => { setAsksToClose(false); blocker.reset?.(); }}
        onLeave={() => {
          // First, because closing the form takes back the question.
          blocker.proceed?.();
          if (mounted.current) close(mounted.current, '');
        }}
      />
    </Context>
  );
}

const LeaveDialog = ({ isOpen, isSent, onStay, onLeave }: { isOpen: boolean; isSent: boolean; onStay: () => void; onLeave: () => void }) => (
  <AlertDialog open={isOpen} onOpenChange={(open) => { if (!open) onStay(); }}>
    <AlertDialogContent>
      <AlertDialogTitle className="text-lg font-semibold">{isSent ? 'Leave before the app answers?' : 'Leave without saving?'}</AlertDialogTitle>
      <AlertDialogDescription className="mt-2">{isSent ? 'Your change was sent, so it may still be saved.' : 'What you typed will be lost.'}</AlertDialogDescription>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <AlertDialogCancel asChild><Button variant="outline">Stay</Button></AlertDialogCancel>
        {/* Not onOpenChange, which also runs for this button and would mean "stay". */}
        <AlertDialogAction asChild><Button onClick={(event) => { event.preventDefault(); onLeave(); }}>Leave</Button></AlertDialogAction>
      </div>
    </AlertDialogContent>
  </AlertDialog>
);

type OpenForm = {
  /** Closes this form, whatever is in it. `text` says what came of it. False if the form is gone already: then its result is nobody's business on this page. */
  close: (text?: string) => boolean;
  /** Closes the form, but asks first if there is unsaved text. */
  askToClose: () => void;
  update: (change: Partial<Mounted>) => void;
};
const FormContext = createContext<OpenForm | null>(null);

/** The place of one form. It is open for as long as this is mounted. */
export function OpenForm({ formKey, children }: { formKey: string; children: ReactNode }) {
  const { mount, update, close, ask } = useContext(Context)!;
  const [form] = useState<Mounted>(() => ({ key: formKey, isUnsaved: false, isSent: false }));
  useLayoutEffect(() => mount(form), [mount, form]);
  const value = useMemo(() => ({ close: (text = '') => close(form, text), askToClose: ask, update: (change: Partial<Mounted>) => update(form, change) }), [form, close, ask, update]);
  return <FormContext value={value}>{children}</FormContext>;
}

/** For a form inside OpenForm. `isSent` is true while its change was sent and may be saved. */
export function useOpenForm({ isUnsaved, isSent }: { isUnsaved: boolean; isSent: boolean }): Pick<OpenForm, 'close'> {
  const { close, update } = useContext(FormContext)!;
  useEffect(() => { update({ isUnsaved, isSent }); }, [update, isUnsaved, isSent]);
  return { close };
}
export const useAskToClose = () => useContext(FormContext)!.askToClose;

/** Gives back the focus to the control that opened a form, once that form closes. */
export function useFocusAfter<T extends HTMLElement>(key: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  const { last } = useEditing();
  useEffect(() => { if (last?.key === key) ref.current?.focus(); }, [last, key]);
  return ref;
}

/**
 * Keeps what a page shows as it is while a form is open. Otherwise a refresh in the background could
 * take away the record that the form belongs to, and the typed text with it. `isReady` is false
 * while something is still loading.
 */
export function useSteady<T>(value: T, isReady: boolean): T {
  const isEditing = useEditing().current !== null;
  const [held, hold] = useState<{ value: T } | null>(null);
  if (isEditing ? !held && isReady : held) hold(isEditing ? { value } : null);
  return held && isEditing ? held.value : value;
}
