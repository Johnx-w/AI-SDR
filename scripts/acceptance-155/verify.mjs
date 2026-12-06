import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { acceptanceInputs } from './inputs.mjs';

const inputs = await acceptanceInputs(process.argv[2]);
const root = resolve('.codex-tmp/acceptance-155');
await mkdir(root, { recursive: true });
const evidence = await mkdtemp(join(root, 'verification-'));
const materialSamples = join(evidence, 'non-excel-samples');
await mkdir(materialSamples);
for (const kind of ['factory', 'company', 'blocked']) {
  const name = inputs.names[kind];
  const bytes = await inputs.verify(name);
  await writeFile(join(materialSamples, name), bytes);
}
for (const filename of [
  'two-track-regions.png',
  'track-notes-utf16be.txt',
  'unreadable-encoding.txt',
  'track-markdown.md',
  'fitting.png',
])
  await copyFile(join(inputs.directory, filename), join(materialSamples, filename));

const checks = [
  ['inbox', ['scripts/acceptance-155/verify-inbox.mjs', inputs.directory]],
  [
    'review',
    [
      'scripts/verify-supplier-quote-review-browser.mjs',
      join(inputs.directory, 'supplier-S-v1.xlsx'),
    ],
  ],
  ['revision', ['scripts/verify-supplier-quote-revision-browser.mjs', inputs.directory]],
  ['fixed-catalog', ['--test', 'tests/price-catalog.test.mjs']],
  ['legacy-xls', ['scripts/acceptance-155/verify-legacy.mjs', inputs.directory]],
  ['pdf-docx', ['scripts/verify-document-review-browser.mjs']],
  [
    'image-txt-markdown-mp4',
    ['scripts/verify-material-source-review-browser.mjs', materialSamples],
  ],
];
const failed = [];
for (const [label, args] of checks) {
  console.log('\n=== ' + label + ' ===');
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const output = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      output.push(chunk);
      process.stdout.write(chunk);
    });
  }
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  await writeFile(join(evidence, label + '.log'), Buffer.concat(output));
  if (status !== 0) failed.push(label);
}
console.log('\n验收记录', evidence);
if (failed.length) {
  console.error('未通过', failed.join('、'));
  process.exitCode = 1;
}
