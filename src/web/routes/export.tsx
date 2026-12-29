import { useQueryClient } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { FULL_NAME } from '../../shared/name.ts';
import { Page } from '../components/page.tsx';
import { Section } from '../components/section.tsx';
import { LoadFailed } from '../components/states.tsx';
import { Button } from '../components/ui/button.tsx';
import { type ApiProblem, postExport } from '../lib/api.ts';
import { checkSignIn } from '../lib/queries.ts';
import { saveFile } from '../lib/save-file.ts';

export const Route = createFileRoute('/export')({ component: ExportPage });

function ExportPage() {
  return (
    <Page kind="Export" title="Export">
      <p className="mt-2">Save or print a copy of {FULL_NAME} for when you can't reach the app. Each export is recorded.</p>
      <Section title="Excel workbook"><Workbook /></Section>
      <Section title="Flowchart">
        <p>An overview of all systems, and a chart for each system with the steps to turn off its connections.</p>
        <p className="mt-3"><Link to="/print" className="link font-medium">Print flowchart</Link></p>
      </Section>
    </Page>
  );
}

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'failed'; problem: ApiProblem } | { kind: 'done'; name: string };

function Workbook() {
  const client = useQueryClient();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [hasFindings, setFindings] = useState(false);
  const request = useRef<AbortController>(undefined);
  useEffect(() => () => { request.current?.abort(); request.current = undefined; }, []);

  const download = async () => {
    if (request.current) return;
    const mine = new AbortController();
    request.current = mine;
    setState({ kind: 'loading' });
    try {
      const file = await postExport({ findings: hasFindings, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, mine.signal);
      if (request.current !== mine) return;
      saveFile(file);
      // Each export with findings is a choice of its own.
      setFindings(false);
      setState({ kind: 'done', name: file.name });
    } catch (problem) {
      if (request.current !== mine) return;
      checkSignIn(client);
      setState({ kind: 'failed', problem: problem as ApiProblem });
    }
    request.current = undefined;
  };
  const isLoading = state.kind === 'loading';
  return (
    <>
      <p>All current vendors, systems, connections, contracts and kinds of data. It has no password manager details.</p>
      <label className="mt-2 flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={hasFindings} disabled={isLoading} onChange={(event) => setFindings(event.target.checked)} />
        Include findings, flags and priorities
      </label>
      {/* Not disabled, which would take the focus away from it. */}
      <Button className="mt-2 aria-disabled:opacity-60" aria-disabled={isLoading} onClick={() => void download()}>Download Excel workbook</Button>
      <p role="status" className="wrap-anywhere not-empty:mt-2">{isLoading ? 'Making the workbook…' : state.kind === 'done' ? `Downloaded ${state.name}.` : ''}</p>
      {state.kind === 'failed' && <LoadFailed what="The workbook didn't download." error={state.problem} onRetry={() => void download()} />}
    </>
  );
}
