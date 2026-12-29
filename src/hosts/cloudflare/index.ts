import { authenticate } from '../../server/auth.ts';
import { handle } from '../../server/handle.ts';
import { fetchKeys } from './keys.ts';

export default {
  fetch(request, env, ctx): Promise<Response> {
    return handle(request, {
      db: env.DB,
      signIn: async ({ headers }) => authenticate(ctx.access, env, headers.get('cf-access-jwt-assertion'), fetchKeys),
    });
  },
} satisfies ExportedHandler<Env>;
