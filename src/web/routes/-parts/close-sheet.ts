import { useNavigate, useRouter } from '@tanstack/react-router';
import type { Sheets } from './connection-search.ts';

/** Closes one sheet over the page, and leaves another one under it open. */
export function useCloseSheet(which: keyof Sheets): () => void {
  const router = useRouter();
  const navigate = useNavigate();
  return () => {
    // Going back leaves no extra step in the history. If the page was opened with the sheet, there is nothing to go back to.
    if (router.state.location.state.openedHere) router.history.back();
    else void navigate({ to: '.', search: (before: Sheets) => ({ ...before, [which]: undefined }), replace: true });
  };
}
