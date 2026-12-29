import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Read here, in Node: test files run inside workerd and cannot see the project's files.
const migrations = await readD1Migrations('./migrations');

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            main: './test/idle.ts',
            wrangler: { configPath: './wrangler.jsonc' },
            miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
          }),
        ],
        test: { name: 'workers', testTimeout: 15_000, include: ['test/*.test.ts'], setupFiles: ['./test/setup.ts'] },
      },
      {
        // The same tests of the server, in Node and on the database that a container uses.
        resolve: { alias: { 'cloudflare:test': resolve('test/node/cloudflare.ts'), 'cloudflare:workers': resolve('test/node/cloudflare.ts') } },
        test: { name: 'node', testTimeout: 15_000, include: ['test/*.test.ts', 'test/node/**/*.test.ts'], environment: 'node', setupFiles: ['./test/setup.ts'] },
      },
      {
        test: { name: 'tools', testTimeout: 15_000, include: ['test/tools/**/*.test.ts'], environment: 'node' },
      },
      {
        plugins: [react()],
        resolve: { alias: { '@': resolve('src/web') } },
        test: { name: 'web', include: ['test/web/**/*.test.{ts,tsx}'], environment: 'jsdom', env: { TZ: 'America/New_York' }, setupFiles: ['./test/web/setup.ts'] },
      },
    ],
  },
});
