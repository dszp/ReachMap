import type { Who } from '../shared/api.ts';
import type { Right } from '../shared/roles.ts';
import { appendRoutes } from './append.ts';
import { backupRoute } from './backup.ts';
import type { Database } from './database.ts';
import { exportRoutes } from './export.ts';
import { readRoutes } from './read.ts';
import { changeRoute } from './write.ts';

export interface RouteContext {
  /** The JSON that was sent, or undefined if there was none. It is not checked. */
  body: unknown;
  db: Database;
  who: Who;
  /** Decoded values of the pattern's `:name` parts. They come from the sender and are not checked. */
  params: Record<string, string>;
}

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Starts with /api/. A part such as `:id` matches one part of the path. Logs show this, never the address. */
  pattern: string;
  /** What a role must be allowed to do. handle.ts refuses everyone else before the route runs. */
  needs: Right;
  handle(context: RouteContext): Response | Promise<Response>;
}

/**
 * Every API address. handle.ts has already checked access, and for anything but GET and HEAD the
 * Origin and the JSON content type. A GET must not change records, because it skips those two.
 */
export const routes: Route[] = [
  { method: 'GET', pattern: '/api/me', needs: 'read', handle: ({ who }) => Response.json(who) },
  ...readRoutes,
  changeRoute,
  ...appendRoutes,
  backupRoute,
  ...exportRoutes,
];
