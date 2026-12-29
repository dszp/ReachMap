/**
 * What the app needs from a database. D1 has this form already, and hosts/node/sqlite.ts gives it to
 * SQLite in Node. Values are text, numbers and null, at most 100 for each statement (D1's limit).
 */
export interface Database {
  prepare(sql: string): Statement;
  /** Runs the statements in one transaction: all of it is stored or none, and what they read agrees. */
  batch<T = Record<string, unknown>>(statements: Statement[]): Promise<Result<T>[]>;
}
export interface Statement {
  bind(...values: unknown[]): Statement;
  /** One column of the first row, or null if there is no row. */
  first<T>(column: string): Promise<T | null>;
  first<T>(): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<Result<T>>;
}
export interface Result<T = Record<string, unknown>> { results: T[] }
