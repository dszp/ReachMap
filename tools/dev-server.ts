import { parseArgs } from 'node:util';
import { unstable_startWorker } from 'wrangler';

// Used instead of `wrangler dev`, which always opens a debugger port that accepts any website: the
// website can then read the Worker's code and pause it. Only this function can turn that port off.
// Cloudflare marks it deprecated in favor of its Vite plugin, which would add static assets.

/** The configs that sign in everyone who reaches the server: as a person, or as the agent for the `vmap` tool. */
export const LOCAL_CONFIGS = { person: 'wrangler.dev.jsonc', agent: 'wrangler.agent.jsonc' };

/** Starts the server that one of these configs describes. */
export async function start(options: { agent?: boolean; port?: number; persist?: string }) {
  // Wrangler reads these when it starts a server. Its explorer reads the database without the
  // access check, and its traces keep every address.
  process.env.X_LOCAL_EXPLORER = process.env.X_LOCAL_OBSERVABILITY = 'false';
  const server = await unstable_startWorker({
    config: options.agent ? LOCAL_CONFIGS.agent : LOCAL_CONFIGS.person,
    dev: { inspector: false, persist: options.persist, server: { port: options.port } },
  });
  // When the server can't start, only this event says so: `ready` and `dispose` would wait forever.
  const failed = new Promise<never>((_, reject) => {
    server.raw.once('error', (event) => reject(event instanceof Error ? event : event.cause));
  });
  try {
    await Promise.race([server.ready, failed]);
  } catch (error) {
    await server.raw.teardown();
    throw error;
  }
  return { url: await server.url, inspectorUrl: await server.inspectorUrl, failed, stop: () => server.dispose() };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { agent: { type: 'boolean' }, port: { type: 'string' }, 'persist-to': { type: 'string' } } });
  try {
    const { failed } = await start({ agent: values.agent, port: values.port ? Number(values.port) : undefined, persist: values['persist-to'] });
    await failed;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
