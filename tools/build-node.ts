import { cpSync, existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { build } from 'vite';

// Makes the server for a container: one file with all of its code, the migrations, and the licenses of what is in it.
// Run tools/build-client.ts first.

const OUT = 'dist/node';
rmSync(OUT, { recursive: true, force: true });
await build({
  configFile: false, logLevel: 'warn', publicDir: false,
  ssr: { noExternal: true },
  build: { ssr: 'src/hosts/node/main.ts', outDir: OUT, target: 'node24', minify: false, rolldownOptions: { output: { entryFileNames: 'server.js' } } },
});
cpSync('migrations', `${OUT}/migrations`, { recursive: true });
writeFileSync(`${OUT}/LICENSES.txt`, licenses());

/** Every package that the app can use, with its license. A few may not be in the built files, which does no harm. */
function licenses(): string {
  type Package = { name: string; version: string; license?: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
  const found = new Map<string, string>();
  const visit = (name: string, from: string, isOptional: boolean) => {
    let folder = from;
    while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
      if (folder === dirname(folder)) {
        if (isOptional) return;
        throw new Error(`${name} is not installed.`);
      }
      folder = dirname(folder);
    }
    // pnpm links each package to its own folder, where its dependencies are beside it.
    const own = realpathSync(join(folder, 'node_modules', name));
    const { version, license, dependencies = {}, peerDependencies = {} } = JSON.parse(readFileSync(join(own, 'package.json'), 'utf8')) as Package;
    const id = `${name} ${version}`;
    if (found.has(id)) return;
    const file = readdirSync(own).find((entry) => /^(licen[cs]e|copying|unlicense)/i.test(entry));
    found.set(id, `${id} (${license ?? 'see below'})\n\n${file ? readFileSync(join(own, file), 'utf8').trim() : 'The package has no license file.'}`);
    for (const other of Object.keys(dependencies)) visit(other, own, false);
    for (const other of Object.keys(peerDependencies)) visit(other, own, true);
  };
  const { dependencies = {} } = JSON.parse(readFileSync('package.json', 'utf8')) as Package;
  for (const name of Object.keys(dependencies)) visit(name, process.cwd(), false);
  const line = `\n\n${'-'.repeat(80)}\n\n`;
  return ['ReachMap\n\n' + readFileSync('LICENSE', 'utf8').trim(), readFileSync('THIRD-PARTY.md', 'utf8').trim(), ...[...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, text]) => text)].join(line) + '\n';
}
