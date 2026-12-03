import { useRef, useState } from 'react';
import { FileSpreadsheet, Upload, Check } from 'lucide-react';
import type { WorkBook } from 'xlsx';
import { countryFor } from '../domain/country-catalog';
import { labels, qualify, type DirectorySource, type Entry } from '../domain/acquisition-sources';
const columns = {
  name: [
    '公司名称',
    '企业名称',
    '展商名称',
    '会员名称',
    'Member Name',
    'Company Name',
    'Company',
    'Exhibitor',
  ],
  country: ['国家', 'Country', 'Market'],
  product: ['主营业务', '主营产品', '产品', '展品', 'Products', 'Product'],
  role: ['企业角色', '角色', '类型', 'Business Role', 'Role'],
  website: ['官网', '企业官网', 'Website'],
  origin: ['展会名称', '协会名称', '名录名称', 'Association', 'Event'],
  period: ['年份', '届次', 'Year', 'Edition'],
};
type Field = keyof typeof columns;
const fields = Object.keys(columns) as Field[];
export function DirectoryImport({
  source,
  canImport,
  entries,
  onChange,
  onPending,
}: {
  source: DirectorySource;
  canImport: boolean;
  entries: Entry[];
  onChange: (rows: Entry[]) => void;
  onPending: (pending: boolean) => void;
}) {
  const [book, setBook] = useState<WorkBook>(),
    [sheet, setSheet] = useState(''),
    [matrix, setMatrix] = useState<string[][]>([]),
    [mapping, setMapping] = useState<Partial<Record<Field, number>>>({}),
    [file, setFile] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const generation = useRef(0);
  async function selectSheet(b: WorkBook, s: string, token: number) {
    const { utils } = await import('xlsx');
    const rows = utils.sheet_to_json<string[]>(b.Sheets[s], {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
    });
    if (token !== generation.current) return;
    const headers = (rows[0] || []).map((v) => String(v).trim().toLowerCase());
    setMatrix(rows);
    setSheet(s);
    setMapping(
      Object.fromEntries(
        fields.map((f) => [
          f,
          headers.findIndex((h) => columns[f].some((a) => a.toLowerCase() === h)),
        ]),
      ),
    );
    setError(rows.length < 2 ? '工作表没有数据行，请选择其他工作表或文件。' : '');
  }
  async function load(input: File) {
    const token = ++generation.current;
    setBusy(true);
    setError('');
    setBook(undefined);
    setMatrix([]);
    onPending(true);
    try {
      const name = input.name;
      if (!/\.(csv|xlsx)$/i.test(name)) throw Error('请选择 CSV 或 XLSX 文件。');
      if (input.size > 10 * 1024 * 1024) throw Error('请选择不超过 10 MB 的文件。');
      const { read } = await import('xlsx');
      const csv = /\.csv$/i.test(name);
      const b = read(csv ? await input.text() : await input.arrayBuffer(), {
        type: csv ? 'string' : 'array',
        raw: true,
      });
      if (token !== generation.current) return;
      if (!b.SheetNames.length) throw Error('文件中没有工作表。');
      setBook(b);
      setFile(name);
      await selectSheet(b, b.SheetNames[0], token);
    } catch (err) {
      if (token === generation.current) setError((err as Error).message);
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }
  const rows = matrix.slice(1).map((row): Entry => {
    const get = (f: Field) => String(row[mapping[f] ?? -1] ?? '').trim();
    const country = get('country');
    return {
      name: get('name'),
      country: countryFor(country)?.name || country,
      product: get('product'),
      role: get('role'),
      website: get('website'),
      origin: get('origin') || file,
      period: get('period'),
      record: file,
      source,
      file,
    };
  });
  const usable = rows.filter((r) => r.name);
  const pending = usable.filter((r) => qualify(r).startsWith('待核验')).length;
  const cancel = () => {
    generation.current++;
    setBook(undefined);
    setMatrix([]);
    setError('');
    setBusy(false);
    onPending(false);
  };
  return (
    <section className="src-sub" aria-label={labels[source] + '导入'}>
      <h3>
        <FileSpreadsheet size={16} />
        {labels[source]}
      </h3>
      <div className="src-actions">
        <label className="btn secondary src-upload">
          <Upload size={14} />
          选择文件
          <input
            type="file"
            aria-label={labels[source] + '文件'}
            accept=".csv,.xlsx"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void load(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {busy && <p role="status">正在读取文件…</p>}
      {error && <p role="alert">{error}</p>}
      {book && (
        <div className="src-preview">
          <strong>{file}</strong>
          {book.SheetNames.length > 1 && (
            <label>
              工作表
              <select
                value={sheet}
                onChange={(e) => void selectSheet(book, e.target.value, ++generation.current)}
              >
                {book.SheetNames.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <div className="src-map">
            {fields.map((f) => (
              <label key={f}>
                {f === 'origin' ? '名录／展会名称' : columns[f][0]}
                <select
                  value={mapping[f] ?? -1}
                  onChange={(e) => setMapping({ ...mapping, [f]: Number(e.target.value) })}
                >
                  <option value={-1}>未映射</option>
                  {matrix[0]?.map((h, i) => (
                    <option key={i} value={i}>
                      {h || '空列'}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="src-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>公司名称</th>
                  <th>主营产品</th>
                  <th>{canImport ? '导入检查' : '字段检查'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    <td>{r.name || '—'}</td>
                    <td>{r.product || '—'}</td>
                    <td>
                      {!r.name
                        ? '跳过 · 缺公司名称'
                        : canImport
                          ? qualify(r) || '有效'
                          : '已识别公司名称'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            预览前 {Math.min(rows.length, 5)} 行 · {canImport ? '可导入' : '识别到'} {usable.length}{' '}
            行{canImport ? '（含待补充 ' + pending + ' 行）' : '公司名称'} ·{' '}
            {canImport ? '跳过' : '缺公司名称'} {rows.length - usable.length} 行
          </p>
          <div className="src-actions">
            <button
              type="button"
              className="btn primary"
              disabled={!canImport || !usable.length}
              onClick={() => {
                const unique = new Map(
                  [...entries, ...usable].map((row) => [JSON.stringify(row), row]),
                );
                onChange([...unique.values()]);
                cancel();
              }}
            >
              确认加入任务
            </button>
            <button type="button" className="btn secondary" onClick={cancel}>
              取消
            </button>
          </div>
        </div>
      )}
      {!book && error && (
        <button className="btn secondary" type="button" onClick={cancel}>
          取消导入
        </button>
      )}
      {entries.length > 0 && (
        <p className="src-confirm">
          <Check size={14} />
          已加入 {entries.length} 行 · {[...new Set(entries.map((e) => e.file))].join('、')}{' '}
          <button type="button" onClick={() => onChange([])}>
            移除
          </button>
        </p>
      )}
      {!canImport && <p>文件仅在本页预览。名录入库尚未启用。</p>}
    </section>
  );
}
