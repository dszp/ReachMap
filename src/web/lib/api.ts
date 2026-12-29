import { FILE_NAME } from '../../shared/name.ts';
import type { ApiError, AppendResult, ChangeRequest, ChangeResult, CountRequest, ExportRequest, FlowchartAnswer, HistoryAnswer, LookupAnswer, LookupRequest, MapAnswer, RecordAnswer, RecordEntity, SensitiveAnswer, SensitiveRequest, Who } from '../../shared/api.ts';
import type { Entity } from '../../shared/values.ts';

/**
 * Why there is no answer.
 * - signed-out: the sign-in ended. Signing in again is enough.
 * - no-access: this person may not use the app, or no longer.
 * - offline: no answer came. The network or the server can't be reached.
 * - not-found: there is no such record.
 * - failed: the server answered that something went wrong.
 */
export type ProblemKind = 'signed-out' | 'no-access' | 'offline' | 'not-found' | 'failed';

export class ApiProblem extends Error {
  readonly kind: ProblemKind;
  readonly requestId: string | undefined;
  /** What the server said about a request that it refused. Its texts are fixed and never repeat what was sent. */
  readonly said: string | undefined;
  /** False if the server refused the request before doing anything. Otherwise a change may have been saved. */
  readonly mayHaveRun: boolean;
  constructor(kind: ProblemKind, answer: { requestId?: string; said?: string | undefined; mayHaveRun?: boolean } = {}) {
    super(kind);
    this.kind = kind;
    this.requestId = answer.requestId;
    this.said = answer.said;
    this.mayHaveRun = answer.mayHaveRun ?? (kind === 'offline' || kind === 'failed');
  }
}

/** Without a limit, a request on a bad connection looks like loading for minutes. */
const TIMEOUT = 30_000;

async function ask<T>(method: 'GET' | 'POST', path: string, options: { body?: unknown; signal?: AbortSignal | undefined; /** Reads an answer that is a file, and gives nothing for any other. */ toFile?: (response: Response) => Promise<unknown> | undefined } = {}): Promise<T> {
  const { body, signal, toFile } = options;
  const timeout = AbortSignal.timeout(TIMEOUT);
  let response: Response;
  let answer: unknown;
  try {
    response = await fetch(path, {
      method,
      // When a sign-in has ended, Access redirects to a page on another site. Following it would fail
      // like a lost network, so the redirect itself is the answer.
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { accept: 'application/json', ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const isJson = /^application\/json\b/i.test(response.headers.get('content-type') ?? '');
    answer = isJson ? await response.json() : response.ok ? await toFile?.(response) : undefined;
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new ApiProblem('offline');
  }
  const { status } = response;
  // How a write says that it was not done. The caller handles each case.
  if ([400, 404, 409].includes(status) && (answer as { ok?: boolean } | undefined)?.ok === false) return answer as T;
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400) || status === 401) throw new ApiProblem('signed-out');
  // Someone who may not use the app gets plain text. JSON means that only this request was refused.
  if (status === 403 && answer === undefined) throw new ApiProblem('no-access');
  if (status === 404 && answer !== undefined) throw new ApiProblem('not-found');
  if (!response.ok) {
    const { requestId, error } = (answer ?? {}) as Partial<ApiError>;
    const isRefused = status < 500;
    throw new ApiProblem('failed', { ...(requestId && { requestId }), said: isRefused ? error : undefined, mayHaveRun: !isRefused });
  }
  // Every address of the API answers with JSON or a file, so a page can only be a sign-in page.
  if (answer === undefined) throw new ApiProblem('signed-out');
  return answer as T;
}

// One function for each route. The server has checked what it sends, so nothing is checked again.

export const getMe = (signal?: AbortSignal) => ask<Who>('GET', '/api/me', { signal });
/** Every record that is not archived. */
export const getMap = (signal?: AbortSignal) => ask<MapAnswer>('GET', '/api/map', { signal });
/** Every record that is archived. */
export const getArchived = (signal?: AbortSignal) => ask<MapAnswer>('GET', '/api/archived', { signal });
export const getRecord = <E extends RecordEntity>(entity: E, id: string, signal?: AbortSignal) =>
  ask<RecordAnswer<E>>('GET', `/api/record/${entity}/${encodeURIComponent(id)}`, { signal });
export const getHistory = (entity: Entity, id: string, signal?: AbortSignal) =>
  ask<HistoryAnswer>('GET', `/api/history/${entity}/${encodeURIComponent(id)}`, { signal });
export const postLookup = (request: LookupRequest, signal?: AbortSignal) => ask<LookupAnswer>('POST', '/api/lookup', { body: request, signal });
export const postChange = (request: ChangeRequest) => ask<ChangeResult>('POST', '/api/changes', { body: request });
export const postCount = (request: CountRequest) => ask<AppendResult>('POST', '/api/counts', { body: request });
/** Each call is recorded. The caller keeps the answer to itself, never in Query's cache. */
export const postSensitive = (request: SensitiveRequest, signal: AbortSignal) => ask<SensitiveAnswer>('POST', '/api/sensitive', { body: request, signal });

export type NamedFile = { name: string; file: Blob };
const WORKBOOK = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Each call is recorded. */
export const postExport = (request: ExportRequest, signal: AbortSignal) => ask<NamedFile>('POST', '/api/export', {
  body: request, signal,
  toFile: (response) => {
    if (response.headers.get('content-type') !== WORKBOOK) return undefined;
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? `${FILE_NAME}.xlsx`;
    return response.blob().then((file) => ({ name, file }));
  },
});
/** Each call is recorded. The caller keeps the answer to itself, as it does with the details above. */
export const postFlowchart = (signal: AbortSignal) => ask<FlowchartAnswer>('POST', '/api/export/flowchart', { body: {}, signal });
