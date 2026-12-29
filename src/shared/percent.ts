/** Unlike decodeURIComponent, skips malformed codes instead of throwing. Enough for ASCII. */
export function percentDecode(s: string): string {
  return s.replace(/%[0-9a-f]{2}/gi, (code) => String.fromCharCode(Number.parseInt(code.slice(1), 16)));
}

/** The text as it is, and with its percent codes read once and twice. */
export function readings(s: string): string[] {
  const once = percentDecode(s);
  return [s, once, percentDecode(once)];
}
