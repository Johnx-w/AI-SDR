import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const sampleDirectory = (path) =>
  path ? resolve(path) : fileURLToPath(new URL('./samples/', import.meta.url));
export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

export async function acceptanceInputs(path) {
  const directory = sampleDirectory(path);
  const read = (name) => readFile(resolve(directory, name));
  const manifest = JSON.parse(await read('expected.json'));
  const names = {
    factory: 'curtain-production.mp4',
    company: 'company-profile.mp4',
    blocked: 'company-profile-over-limit.mp4',
    private: 'blocked-by-permission.mp4',
  };
  async function bytes(name) {
    if (name !== names.blocked && name !== names.private) return read(name);
    const original = await read(names.company);
    const padding = Buffer.alloc(
      name === names.private ? 16 : 10 * 1024 ** 2 + 1 - original.length,
    );
    padding.writeUInt32BE(padding.length);
    padding.write('free', 4, 'ascii');
    return Buffer.concat([original, padding]);
  }
  async function verify(name) {
    const value = await bytes(name);
    const expected = manifest.testedMaterials[name];
    assert.equal(value.length, expected.bytes, name);
    assert.equal(sha256(value), expected.sha256, name);
    return value;
  }
  return { directory, manifest, names, bytes, verify };
}
