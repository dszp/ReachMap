import { type ReactNode, createContext, useCallback, useContext, useState } from 'react';

const Kept = createContext<Map<string, unknown>>(new Map());

/** Holds what useKept remembers. With another `key` it starts empty. */
export function KeptProvider({ children }: { children: ReactNode }) {
  const [values] = useState(() => new Map<string, unknown>());
  return <Kept value={values}>{children}</Kept>;
}

/**
 * State that is still there when someone comes back to a page. It is only in memory: search text can
 * name a vendor, so it belongs neither in the address nor in the browser's storage.
 */
export function useKept<T extends object>(name: string, initial: T): [T, (change: Partial<T>) => void] {
  const kept = useContext(Kept);
  const [value, setValue] = useState<T>(() => (kept.get(name) as T | undefined) ?? initial);
  const change = useCallback((part: Partial<T>) => setValue((before) => {
    const after = { ...before, ...part };
    kept.set(name, after);
    return after;
  }), [kept, name]);
  return [value, change];
}
