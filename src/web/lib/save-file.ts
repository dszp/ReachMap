import type { NamedFile } from './api.ts';

/** Gives a file to the browser to save. */
export function saveFile({ name, file }: NamedFile): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers still read it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
