import { createHash, createHmac, scrypt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { usage } from './failure.ts';

const LENGTH = 16; // hex digits

/**
 * A short code for a text: the same text gives the same code, and any other text another one.
 *
 * The code is printed and can end up in a chat. For text with nothing secret in it a plain hash is
 * enough. With `isPrivate`, most of the text can be on the screen beside the code, so whoever sees
 * both could try values for the rest until the code fits. That takes a key they don't have, and
 * nothing is stored between two runs. So the key is this machine's own random ID, which is used as
 * its manual says: hashed with a key, never shown. scrypt makes each try slow for someone who does
 * have the ID, such as another user of the machine.
 */
export async function seal(text: string, isPrivate: boolean, machineId = '/etc/machine-id'): Promise<string> {
  if (!isPrivate) return createHash('sha256').update(text).digest('hex').slice(0, LENGTH);
  const keyed = createHmac('sha256', readMachineId(machineId)).update('vmap apply\n').update(text).digest();
  const slow = await promisify<Buffer, string, number, object, Buffer>(scrypt)(keyed, 'vmap apply', LENGTH / 2, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 });
  return slow.toString('hex');
}

function readMachineId(name: string): string {
  let id = '';
  try {
    id = readFileSync(name, 'utf8').trim();
  } catch { /* refused below */ }
  if (/^[0-9a-f]{32}$/.test(id) && !/^0+$/.test(id)) return id;
  throw usage('This machine has no ID in /etc/machine-id, and without one the code could give sensitive values away. Take them out of the file and use vmap set or vmap add for them.\nNothing was changed.');
}
