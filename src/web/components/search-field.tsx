import { useId } from 'react';
import { Input } from './ui/input.tsx';

/** Text to search for. The browser doesn't remember, correct or complete it. */
export function SearchField({ label, value, error, onType }: { label: string; value: string; error?: string | undefined; onType: (text: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1 basis-56">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <Input
        id={id} type="search" value={value} maxLength={200} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} onChange={(event) => onType(event.target.value)}
      />
      {error && <p id={`${id}-error`} className="mt-1 text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}
