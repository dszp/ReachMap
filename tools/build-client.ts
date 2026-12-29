import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';

// Puts the browser app inside the server's own code. Workers static assets would be simpler, but
// with them Cloudflare doesn't pass ctx.access, and files would be served before the access check.

export type Files = Record<string, { type: string; body: string; base64?: true }>;

const TEXT: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain',
};
const BINARY: Record<string, string> = { '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

/** Reads every file in a folder. An unknown type is an error, so that a source map can't slip in. */
export function embed(folder: string): Files {
  const names = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  return Object.fromEntries(names.map((name) => {
    const bytes = readFileSync(name);
    const extension = extname(name);
    const path = name.slice(folder.length).replaceAll(sep, '/');
    if (TEXT[extension]) return [path, { type: `${TEXT[extension]}; charset=utf-8`, body: bytes.toString('utf8') }];
    if (BINARY[extension]) return [path, { type: BINARY[extension], body: bytes.toString('base64'), base64: true as const }];
    throw new Error(`Add the file type ${extension} to tools/build-client.ts.`);
  }));
}

export const toModule = (files: Files) => `// Written by tools/build-client.ts. Don't edit.
export const files: Record<string, { type: string; body: string; base64?: true }> = ${JSON.stringify(files, null, 2)};
`;

/** Builds the browser app with vite.config.ts. */
async function buildClient(): Promise<Files> {
  // Vite keeps a value that is already set, and React then adds its slower code for development.
  process.env.NODE_ENV = 'production';
  const folder = mkdtempSync(join(tmpdir(), 'vendor-map-client-'));
  try {
    await build({ root: join(import.meta.dirname, '..'), logLevel: 'warn', build: { outDir: folder, emptyOutDir: true } });
    return embed(folder);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { 'if-missing': { type: 'boolean' }, out: { type: 'string', default: 'src/server/client.gen.ts' } },
  });
  if (!values['if-missing'] || !existsSync(values.out)) {
    // Renamed into place, so that a test run started at the same time never reads half a file.
    const partial = `${values.out}.${process.pid}`;
    writeFileSync(partial, toModule(await buildClient()));
    renameSync(partial, values.out);
  }
}
