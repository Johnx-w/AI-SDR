import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startIssue146Acceptance } from '../tests/helpers/issue-146-preview.mjs';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '14546' },
    'ocr-fail-once': { type: 'boolean' },
    'ocr-unconfigured': { type: 'boolean' },
    'tracking-disabled': { type: 'boolean' },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('请选择有效的本机端口');

const preview = await startIssue146Acceptance({
  port,
  tracking: !values['tracking-disabled'],
  ocrFailOnce: values['ocr-fail-once'],
  ocrUnconfigured: values['ocr-unconfigured'],
});
const dir = new URL('../.codex-tmp/issue-146/samples/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const extension of ['xlsx', 'xls', 'csv', 'pdf', 'png'])
  await writeFile(
    new URL(extension === 'png' ? 'ocr-sample.png' : 'import-sample.' + extension, dir),
    preview.samples[extension],
  );
console.log('READY', preview.origin, fileURLToPath(dir));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void preview.close().then(() => process.exit(0)));
