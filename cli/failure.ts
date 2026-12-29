/** What the exit codes mean. The help lists them. */
export const EXIT = { done: 0, fault: 1, usage: 2, conflict: 3, notFound: 4, refused: 5, unavailable: 6, notConfirmed: 7, notRead: 8 } as const;

/** Ends a command. The message is printed as it is, so whoever makes one must keep tokens and unescaped data out of it. */
export class Failure extends Error {
  readonly code: number;
  /** For a request that changes something: true if it reached the server but the answer did not say what happened. */
  readonly mayBeDone: boolean;
  constructor(code: number, message: string, mayBeDone = false) {
    super(message);
    this.code = code;
    this.mayBeDone = mayBeDone;
  }
}
export const usage = (message: string) => new Failure(EXIT.usage, message);
