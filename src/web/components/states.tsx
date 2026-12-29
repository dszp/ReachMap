import type { ReactNode } from 'react';
import type { ApiProblem } from '../lib/api.ts';
import { Button } from './ui/button.tsx';

export const Loading = ({ children = 'Loading…' }: { children?: ReactNode }) => <p role="status" className="py-6 text-muted-foreground">{children}</p>;

/** Stands where data would be. `what` is a sentence that says what is missing. */
export function LoadFailed({ what, error, onRetry }: { what: string; error?: ApiProblem | null; onRetry: () => void }) {
  return (
    <div role="group" aria-label="Problem" className="my-4 rounded-lg border border-border bg-card p-4">
      <p className="font-medium">{what}</p>
      {error?.kind === 'offline' && <p className="mt-1">Check your network.</p>}
      {error?.requestId && <p className="mt-1 text-sm break-all text-muted-foreground">{`Request ID: ${error.requestId}`}</p>}
      <Button variant="outline" className="mt-3 print:hidden" onClick={onRetry}>Try again</Button>
    </div>
  );
}
