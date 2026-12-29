import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { embed, toModule } from '../../tools/build-client.ts';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'vendor-map-')); });
afterEach(() => rmSync(folder, { recursive: true }));

test('text and binary files survive being embedded', async () => {
  const text = 'const a = `${1}`; // "é" \u2028 </script> \\';
  mkdirSync(join(folder, 'assets'));
  writeFileSync(join(folder, 'index.html'), '<!doctype html>');
  writeFileSync(join(folder, 'assets/app.js'), text);
  writeFileSync(join(folder, 'assets/font.woff2'), Uint8Array.of(0, 255, 128));
  const files = embed(folder);
  expect(files).toEqual({
    '/assets/app.js': { type: 'text/javascript; charset=utf-8', body: text },
    '/assets/font.woff2': { type: 'font/woff2', body: 'AP+A', base64: true },
    '/index.html': { type: 'text/html; charset=utf-8', body: '<!doctype html>' },
  });
  writeFileSync(join(folder, 'out.ts'), toModule(files));
  expect((await import(pathToFileURL(join(folder, 'out.ts')).href)).files).toEqual(files);
});
test('a file type that is not known stops the build', () => {
  writeFileSync(join(folder, 'app.js.map'), '{}');
  expect(() => embed(folder)).toThrow('.map');
});
test('--if-missing builds the app once and leaves an existing file alone', async () => {
  const out = join(folder, 'client.gen.ts');
  const build = () => spawnSync(process.execPath, [resolve('tools/build-client.ts'), '--if-missing', '--out', out], { encoding: 'utf8' });
  expect(build()).toMatchObject({ status: 0, stderr: '' });
  expect(readFileSync(out, 'utf8')).toContain('/index.html');
  expect(readFileSync(out, 'utf8'), "React's code for development").not.toContain('react-dom-client.development');
  // One script, so that a page left open still works after a new version is deployed. A phone loads all of it at once.
  const { files } = await import(pathToFileURL(out).href) as { files: Record<string, { body: string }> };
  const scripts = Object.keys(files).filter((path) => path.endsWith('.js'));
  expect(scripts, 'one script').toHaveLength(1);
  expect(gzipSync(files[scripts[0]!]!.body).length, 'its size with gzip').toBeLessThan(380_000);
  writeFileSync(out, 'kept');
  expect(build()).toMatchObject({ status: 0, stderr: '' });
  expect(readFileSync(out, 'utf8')).toBe('kept');
}, 30_000);
