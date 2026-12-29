const WAIT = 2000;

export class TimedOut extends Error {}

/** Waits at most 2 seconds for the database to record an access event. Rejects with TimedOut after that. */
export async function withinLimit<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimedOut()), WAIT); });
    return await Promise.race([work, limit]); // race also handles a rejection that arrives after the limit
  } finally {
    if (timer) clearTimeout(timer);
  }
}
