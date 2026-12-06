import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { CFB } from 'xlsx/xlsx.mjs';

export const legacyWorkbookType = 'application/vnd.ms-excel';
const exec = promisify(execFile);
let pending = Promise.resolve();

export function convertLegacyWorkbook(bytes, { XLS_CONVERTER } = {}) {
  // LibreOffice has a temporary profile per conversion. A failed conversion
  // leaves the caller's original untouched.
  const job = pending.then(async () => {
    const office =
      process.platform === 'win32'
        ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
            .filter(Boolean)
            .map((root) => join(root, 'LibreOffice', 'program', 'soffice.com'))
            .find(existsSync)
        : null;
    let root;
    try {
      // LibreOffice can otherwise import a broken OLE container as text.
      const compound = CFB.read(bytes, { type: 'buffer' });
      const stream = CFB.find(compound, 'Workbook') ?? CFB.find(compound, 'Book');
      if (stream?.content?.[0] !== 9 || ![0, 2, 4, 8].includes(stream.content[1]))
        throw new Error('BIFF workbook stream missing.');
      root = await mkdtemp(join(tmpdir(), 'shadeflow-xls-'));
      const profile = join(root, 'profile');
      const input = join(root, 'workbook.xls');
      await writeFile(input, bytes);
      await exec(
        XLS_CONVERTER || process.env.XLS_CONVERTER || office || 'soffice',
        [
          '-env:UserInstallation=' + pathToFileURL(profile).href,
          '--headless',
          '--nologo',
          '--norestore',
          '--convert-to',
          'xlsx:Calc MS Excel 2007 XML',
          '--outdir',
          root,
          input,
        ],
        { windowsHide: true, timeout: 90000, maxBuffer: 128 * 1024 },
      );
      const converted = await readFile(join(root, 'workbook.xlsx'));
      if (converted.length > 50 * 1024 ** 2) throw new Error('Converted workbook exceeds limit.');
      return converted;
    } catch (cause) {
      throw Object.assign(new Error('无法转换旧版 Excel。请在 Excel 中另存为 .xlsx 后重新上传。'), {
        status: 422,
        cause,
      });
    } finally {
      if (root) await rm(root, { recursive: true, force: true });
    }
  });
  pending = job.catch(() => {});
  return job;
}
