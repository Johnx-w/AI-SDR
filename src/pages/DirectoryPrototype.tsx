import { SearchableLocation } from '../components/SearchableLocation';
import { useWorkspace } from '../app/WorkspaceProvider';
import './DirectoryPrototype.css';
import { useRef, useState } from 'react';
import { ListChecks, Plus } from 'lucide-react';
import { Badge, Modal } from '../components/ui';
import {
  sampleDirectories,
  eligibleDirectory,
  markets,
  products,
  readDirectoryFiles,
} from './directoryPrototypeModel';
import type { Directory } from './directoryPrototypeModel';

function ImportDirectory({
  directories,
  onApply,
  onClose,
}: {
  directories: Directory[];
  onApply: (added: Directory[]) => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<Directory[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  async function read(files: File[]) {
    const version = ++revision.current;
    setPreview([]);
    setError('');
    setReading(files.length > 0);
    if (!files.length) return;
    try {
      const items = await readDirectoryFiles(files, directories);
      if (revision.current === version) setPreview(items);
    } catch (cause) {
      if (revision.current === version)
        setError(
          cause instanceof SyntaxError
            ? 'JSON 格式有误，请检查文件后重新选择。'
            : cause instanceof Error
              ? cause.message
              : '文件读取失败。',
        );
    } finally {
      if (revision.current === version) setReading(false);
    }
  }
  return (
    <div className="modal-body directory-import">
      <label htmlFor="directory-import-file">
        选择名录文件 <small>CSV / JSON · 可多选 · 每个最大 4 MiB</small>
      </label>
      <input
        id="directory-import-file"
        type="file"
        multiple
        accept=".csv,.json,text/csv,application/json"
        onChange={(event) => void read(Array.from(event.target.files ?? []))}
      />
      <p className="directory-file-hint">
        每行一家客户，至少包含企业名称，可附独立官网和经营角色。导入后可修改名录名称和分类。
      </p>
      {reading && <p role="status">正在读取文件…</p>}
      {error && (
        <p className="acqp-error" role="alert">
          {error}
        </p>
      )}
      {!!preview.length && (
        <div className="table-scroll">
          <table className="acqp-table">
            <caption>
              待导入 {preview.length} 份名录 ·{' '}
              {preview.reduce((total, d) => total + d.entries.length, 0)} 家客户
            </caption>
            <thead>
              <tr>
                <th>名称</th>
                <th>市场</th>
                <th>授权</th>
                <th>企业条目</th>
              </tr>
            </thead>
            <tbody>
              {preview.map((item) => (
                <tr key={item.id}>
                  <th scope="row">
                    {item.name}
                    <small>{item.sourceFile}</small>
                  </th>
                  <td>{markets[item.country] || '待归类'}</td>
                  <td>{item.permission === 'approved' ? '已确认' : '待确认'}</td>
                  <td>{item.entries.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="modal-actions">
        <button className="btn secondary" onClick={onClose}>
          取消
        </button>
        <button
          className="btn primary"
          disabled={!preview.length || reading}
          onClick={() => onApply(preview)}
        >
          确认导入
        </button>
      </div>
    </div>
  );
}

function DirectoryForm({
  current,
  onSave,
  onClose,
}: {
  current: Directory;
  onSave: (item: Directory) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(current.name);
  const [country, setCountry] = useState(current.country);
  const [selection, setSelection] = useState(current.products);
  const [page, setPage] = useState(0);
  const pageSize = 20;
  return (
    <form
      className="modal-body directory-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onSave({ ...current, name: name.trim(), country, products: selection });
      }}
    >
      <div className="directory-editor-fields">
        <div className="directory-grid">
          <label>
            名录名称
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
            />
          </label>
          <label>
            目标市场
            <select
              aria-label="目标市场"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            >
              <option value="">待归类</option>
              {Object.entries(markets)
                .filter(([id]) => id !== 'worldwide')
                .map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="directory-product-field">
          <label htmlFor="directory-products">适用产品</label>
          <SearchableLocation
            id="directory-products"
            placeholder="搜索并选择产品"
            label="适用产品"
            multiple
            options={Object.entries(products)
              .filter(([id]) => id !== 'all')
              .map(([value, label]) => ({ value, label, keywords: value }))}
            value={selection}
            onChange={setSelection}
          />
        </div>
        <section aria-label="文件中的客户" className="directory-customers">
          <h3>
            文件中的客户 <small>{current.entries.length} 家</small>
          </h3>
          {current.sourceFile && <p>来源文件 · {current.sourceFile}</p>}
          {current.entries.length ? (
            <>
              <div className="table-scroll">
                <table className="acqp-table">
                  <thead>
                    <tr>
                      <th>企业名称</th>
                      <th>独立官网</th>
                      <th>经营角色</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.entries.slice(page * pageSize, (page + 1) * pageSize).map((row, i) => (
                      <tr key={page * pageSize + i}>
                        <th scope="row">{row.name}</th>
                        <td>{row.website || '—'}</td>
                        <td>{row.role || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {current.entries.length > pageSize && (
                <div className="directory-pagination">
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={page === 0}
                    onClick={() => setPage(page - 1)}
                  >
                    上一页
                  </button>
                  <span>
                    {page + 1} / {Math.ceil(current.entries.length / pageSize)}
                  </span>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={(page + 1) * pageSize >= current.entries.length}
                    onClick={() => setPage(page + 1)}
                  >
                    下一页
                  </button>
                </div>
              )}
            </>
          ) : (
            <p>这份名录暂无客户。</p>
          )}
        </section>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn secondary" onClick={onClose}>
          取消
        </button>
        <button type="submit" className="btn primary" disabled={!name.trim()}>
          保存名录
        </button>
      </div>
    </form>
  );
}

let sessionDirectories = sampleDirectories;
export default function DirectoryPrototype() {
  const { notify } = useWorkspace();
  const [directories, setDirectories] = useState(sessionDirectories);
  function onChange(items: Directory[]) {
    sessionDirectories = items;
    setDirectories(items);
  }
  const [filter, setFilter] = useState('all');
  const [editor, setEditor] = useState<Directory | null>();
  const [remove, setRemove] = useState<Directory>();
  const visible = directories.filter(({ country }) => filter === 'all' || country === filter);
  return (
    <div className="directory-page">
      <section className="panel acqp-panel" aria-labelledby="acqp-directories">
        <header className="acqp-toolbar">
          <div>
            <h2 id="acqp-directories">名录与授权</h2>
            <p>批量导入客户名单，按市场和产品归类。</p>
          </div>
          <button
            className="btn primary"
            onClick={() => {
              setEditor(null);
            }}
          >
            <Plus size={15} /> 添加名录
          </button>
        </header>
        <label className="acqp-directory-filter">
          目标市场
          <select
            aria-label="目标市场"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="all">全部市场</option>
            <option value="">待归类</option>
            {Object.entries(markets)
              .filter(([id]) => id !== 'worldwide')
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        {visible.length ? (
          <div className="table-scroll">
            <table className="acqp-table">
              <thead>
                <tr>
                  <th>名录</th>
                  <th>市场与产品</th>
                  <th>授权状态</th>
                  <th>每轮上限／客户数</th>
                  <th>启用</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.id}>
                    <th scope="row">
                      {item.name}
                      <small>{item.sourceFile || item.id}</small>
                    </th>
                    <td>
                      {markets[item.country] || '待归类'}
                      <small>
                        {item.products.map((id) => products[id]).join('、') || '产品待归类'}
                      </small>
                    </td>
                    <td>
                      <Badge tone={item.permission === 'approved' ? 'green' : 'amber'}>
                        {item.permission === 'approved' ? '已确认' : '待确认'}
                      </Badge>
                      {item.permission_reference && <small>{item.permission_reference}</small>}
                    </td>
                    <td>
                      {item.budget} ／ {item.entries.length}
                    </td>
                    <td>{eligibleDirectory(item) ? '已启用' : '未启用'}</td>
                    <td>
                      <div className="acqp-actions">
                        <button
                          className="btn secondary acqp-small"
                          aria-label={'编辑 ' + item.name}
                          onClick={() => setEditor(item)}
                        >
                          编辑
                        </button>
                        <button
                          className="btn secondary acqp-small"
                          aria-label={'移除 ' + item.name}
                          onClick={() => setRemove(item)}
                        >
                          移除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="acqp-empty">
            <ListChecks size={24} />
            <h3>该市场暂无名录</h3>
            <p>可切换市场，或点击「添加名录」导入文件。</p>
          </div>
        )}
      </section>
      {editor !== undefined && (
        <Modal title={editor ? '编辑名录' : '添加名录'} onClose={() => setEditor(undefined)} wide>
          {editor === null ? (
            <ImportDirectory
              directories={directories}
              onClose={() => setEditor(undefined)}
              onApply={(items) => {
                onChange([...directories, ...items]);
                setFilter('all');
                setEditor(undefined);
                notify('已导入 ' + items.length + ' 份演示名录。');
              }}
            />
          ) : (
            <DirectoryForm
              current={editor}
              onClose={() => setEditor(undefined)}
              onSave={(item) => {
                onChange(directories.map((d) => (d.id === item.id ? item : d)));
                if (filter !== 'all' && filter !== item.country) setFilter('all');
                setEditor(undefined);
                notify('名录信息已保存。');
              }}
            />
          )}
        </Modal>
      )}
      {remove && (
        <Modal title="移除演示名录" onClose={() => setRemove(undefined)}>
          <div className="modal-body">
            <p>移除「{remove.name}」后，新的演示方案将无法使用这份名录。</p>
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setRemove(undefined)}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  onChange(directories.filter(({ id }) => id !== remove.id));
                  setRemove(undefined);
                  notify('演示名录已移除。');
                }}
              >
                确认移除
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
