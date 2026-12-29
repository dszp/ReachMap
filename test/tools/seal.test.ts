import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { seal } from '../../cli/seal.ts';

const folder = mkdtempSync(join(tmpdir(), 'seal-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const machine = (id: string) => {
  const name = join(folder, `id-${createHash('sha256').update(id).digest('hex').slice(0, 8)}`);
  writeFileSync(name, id);
  return name;
};
const ONE = machine(`${'1a'.repeat(16)}\n`);
const TWO = machine(`${'2b'.repeat(16)}\n`);

describe.each([['open', false], ['private', true]])('%s text', (_, isPrivate) => {
  test('the same text gives the same short code', async () => {
    const code = await seal('text', isPrivate, ONE);
    expect(code).toMatch(/^[0-9a-f]{16}$/);
    expect(await seal('text', isPrivate, ONE)).toBe(code);
  });
  test('any difference gives another code', async () => {
    const codes = await Promise.all(['text', 'text ', 'Text', ''].map((text) => seal(text, isPrivate, ONE)));
    expect(new Set(codes).size).toBe(4);
  });
});

describe('the code of private text', () => {
  test('cannot be worked out from the text alone: another machine gives another code', async () => {
    expect(await seal('text', true, ONE)).not.toBe(await seal('text', true, TWO));
  });
  test('is not a plain or a fast hash', async () => {
    const code = await seal('text', true, ONE);
    expect(code).not.toBe(await seal('text', false, ONE));
    const id = '1a'.repeat(16);
    for (const input of ['text', `${id}text`, `text${id}`]) expect(createHash('sha256').update(input).digest('hex')).not.toContain(code);
    for (const input of ['text', 'vmap apply\ntext']) expect(createHmac('sha256', id).update(input).digest('hex'), 'the slow step is there').not.toContain(code);
  });
  test.each([['no file', join(folder, 'none')], ['an empty file', machine('')], ['a machine that is not set up', machine('uninitialized\n')], ['an ID of zeros', machine('0'.repeat(32))]])('%s: refused, not made without a key', async (_, name) => {
    await expect(seal('text', true, name)).rejects.toMatchObject({ code: 2, message: expect.stringMatching(/vmap set.*vmap add/) });
    expect(await seal('text', false, name), 'open text needs no key').toMatch(/^[0-9a-f]{16}$/);
  });
});
