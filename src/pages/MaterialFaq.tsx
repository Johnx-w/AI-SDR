import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Paperclip,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  acceptMaterials,
  fileSize,
  materialFormats,
  materialsRequest,
  messageOf,
  sendJson,
  sourceUrl,
  uploadMaterial,
  type Material,
  type MaterialDetail,
  type MaterialList,
} from '../services/materials';
import { MaterialOriginal } from '../components/MaterialOriginal';
import './MaterialFaq.css';

type Attachment = {
  productId: string;
  documentId: string;
  name: string;
  contentType: string;
  size: number;
};
type Faq = {
  id: string;
  version: number;
  question: string;
  category: string;
  keywords: string[];
  answer: string;
  attachments: Attachment[];
};
const endpoint = '/faq';
function Dialog({
  title,
  close,
  children,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="kb-modal faq-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          className="kb-icon"
          disabled={busy}
          aria-label={'关闭' + title}
          onClick={close}
        >
          <X size={17} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
function Media({ a, remove }: { a: Attachment; remove?: () => void }) {
  const [open, setOpen] = useState(false),
    url = sourceUrl(a.productId, a.documentId);
  const Icon = a.contentType.startsWith('video/')
    ? Film
    : a.contentType.startsWith('image/')
      ? ImageIcon
      : FileText;
  return (
    <div className="faq-media">
      <div className="faq-file">
        <Icon size={17} />
        <button
          type="button"
          className="kb-text faq-file-name"
          aria-label={'预览 ' + a.name}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {a.name}
        </button>
        <small>{fileSize(a.size)}</small>
        <a href={url + '?download=1'} download={a.name} aria-label={'下载 ' + a.name}>
          <Download size={15} />
        </a>
        {remove && (
          <button type="button" className="kb-icon" onClick={remove} aria-label={'移除 ' + a.name}>
            <X size={15} />
          </button>
        )}
      </div>
      {open && (
        <Dialog title={a.name} close={() => setOpen(false)}>
          <div className="faq-preview" aria-label={a.name + '原件'}>
            <MaterialOriginal doc={a} url={url} page={1} />
          </div>
        </Dialog>
      )}
    </div>
  );
}
function asAttachment(m: Material): Attachment {
  return {
    productId: m.id,
    documentId: m.documentId!,
    name: m.fileName || m.name,
    contentType: m.contentType!,
    size: m.size,
  };
}
function Picker({
  existing,
  close,
  accept,
}: {
  existing: Attachment[];
  close: () => void;
  accept: (files: Attachment[]) => void;
}) {
  const [query, setQuery] = useState(''),
    [format, setFormat] = useState(''),
    [page, setPage] = useState(1),
    [data, setData] = useState<MaterialList | null>(null),
    [selected, setSelected] = useState<Attachment[]>([]),
    [error, setError] = useState('');
  useEffect(() => {
    const c = new AbortController();
    setError('');
    setData(null);
    const timer = setTimeout(() => {
      materialsRequest<MaterialList>(
        '?' +
          new URLSearchParams({
            q: query.trim(),
            format,
            page: String(page),
            pageSize: '10',
            status: 'active',
          }),
        { signal: c.signal },
      )
        .then((d) => {
          if (!c.signal.aborted) setData(d);
        })
        .catch((e) => {
          if (!c.signal.aborted) setError(messageOf(e));
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [query, format, page]);
  return (
    <Dialog title="从素材库选择" close={close}>
      <div className="faq-body">
        <div className="faq-tools">
          <label className="kb-search">
            <Search size={15} />
            <input
              aria-label="搜索已有素材"
              placeholder="搜索文件名或关键词"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <select
            aria-label="附件格式"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value);
              setPage(1);
            }}
          >
            <option value="">全部格式</option>
            {materialFormats.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        {error ? (
          <p role="alert" className="kb-error">
            {error}
          </p>
        ) : !data ? (
          <p>正在读取素材…</p>
        ) : (
          <>
            <div className="faq-choices">
              {data.items.map((m) => {
                const added = existing.some((a) => a.documentId === m.documentId);
                return (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={added || selected.some((a) => a.documentId === m.documentId)}
                      disabled={added}
                      aria-label={m.fileName || m.name}
                      onChange={(e) =>
                        setSelected((files) =>
                          e.target.checked
                            ? [...files, asAttachment(m)]
                            : files.filter((a) => a.documentId !== m.documentId),
                        )
                      }
                    />
                    <span>
                      {m.fileName || m.name}
                      <small>
                        {m.format} · {fileSize(m.size)}
                        {added ? ' · 已添加' : ''}
                      </small>
                    </span>
                  </label>
                );
              })}
              {!data.total && <p>没有匹配的素材。</p>}
            </div>
            {data.total > 10 && (
              <div className="faq-tools">
                <button disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="上一页">
                  <ChevronLeft size={14} />
                </button>
                {data.page} / {Math.ceil(data.total / 10)}
                <button
                  disabled={page * 10 >= data.total}
                  onClick={() => setPage(page + 1)}
                  aria-label="下一页"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </>
        )}
        <div className="faq-actions">
          <button onClick={close}>取消</button>
          <button
            className="kb-primary"
            disabled={!selected.length}
            onClick={() => accept(selected)}
          >
            添加所选附件{selected.length ? '（' + selected.length + '）' : ''}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
function Editor({ row, close, saved }: { row: Faq; close: () => void; saved: () => void }) {
  const [draft, setDraft] = useState(row),
    [keywords, setKeywords] = useState(row.keywords.join('，')),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  function add(files: Attachment[]) {
    setDraft((d) => ({
      ...d,
      attachments: [
        ...new Map([...d.attachments, ...files].map((a) => [a.documentId, a])).values(),
      ],
    }));
  }
  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError('');
    const errors = [];
    for (const f of files) {
      try {
        if (/\.mp4$/iu.test(f.name)) throw new Error('MP4 原片请在客户原邮件中手动选择。');
        const r = await uploadMaterial(f, { mode: 'asset_only' }, crypto.randomUUID());
        const d = await materialsRequest<MaterialDetail>('/' + r.id);
        const doc = d.documents.find((x) => x.id === r.documentId)!;
        add([
          {
            productId: r.id,
            documentId: doc.id,
            name: doc.name,
            size: doc.size,
            contentType: doc.contentType,
          },
        ]);
      } catch (e) {
        errors.push(f.name + ' · ' + messageOf(e));
      }
    }
    setError(errors.join('；'));
    setBusy(false);
  }
  async function save() {
    setError('');
    setBusy(true);
    try {
      await sendJson(endpoint, 'POST', {
        ...draft,
        keywords: keywords
          .split(/[,，、]/u)
          .map((v) => v.trim())
          .filter(Boolean),
      });
      saved();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <Dialog title={row.version ? '编辑 FAQ' : '新增 FAQ'} close={close} busy={busy}>
      <form
        className="kb-form faq-body"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          问题
          <input
            required
            maxLength={500}
            value={draft.question}
            onChange={(e) => setDraft({ ...draft, question: e.target.value })}
          />
        </label>
        <label>
          回答
          <textarea
            rows={3}
            maxLength={8000}
            aria-label="回答"
            placeholder="填写回复内容，也可以只添加附件"
            value={draft.answer}
            onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
          />
        </label>
        <details>
          <summary>匹配设置</summary>
          <small>在邮箱的回复可用资料中勾选这条 FAQ 和所需原件。原件审核后可用于回信。</small>
          <label>
            品类
            <input
              maxLength={100}
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            />
          </label>
          <label>
            关键词
            <input
              maxLength={1000}
              placeholder="用逗号分隔"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
            />
          </label>
        </details>
        <fieldset disabled={busy}>
          <legend>
            <Paperclip size={14} /> 回复附件
          </legend>
          {draft.attachments.map((a) => (
            <Media
              key={a.documentId}
              a={a}
              remove={() =>
                setDraft((d) => ({
                  ...d,
                  attachments: d.attachments.filter((x) => x.documentId !== a.documentId),
                }))
              }
            />
          ))}
          <div className="faq-tools">
            <button type="button" onClick={() => setPicker(true)}>
              <Plus size={14} />
              从素材库选择
            </button>
            <button type="button" onClick={() => input.current?.click()}>
              <Upload size={14} />
              上传本地文件
            </button>
          </div>
          <input
            hidden
            aria-label="上传 FAQ 附件"
            type="file"
            multiple
            accept={acceptMaterials.replace(',.mp4', '')}
            ref={input}
            onChange={(e) => {
              void upload(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          <small>支持图片、视频、PDF 等。上传的原件会加入素材库，可在其他问答复用。</small>
        </fieldset>
        {error && (
          <p role="alert" className="kb-error">
            {error}
          </p>
        )}
        <div className="faq-actions">
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className="kb-primary"
            disabled={
              busy || !draft.question.trim() || !(draft.answer.trim() || draft.attachments.length)
            }
          >
            {busy ? '正在处理…' : '保存 FAQ'}
          </button>
        </div>
      </form>
      {picker && (
        <Picker
          existing={draft.attachments}
          close={() => setPicker(false)}
          accept={(files) => {
            add(files);
            setPicker(false);
          }}
        />
      )}
    </Dialog>
  );
}
export default function MaterialFaq() {
  const [rows, setRows] = useState<Faq[]>([]),
    [edit, setEdit] = useState<Faq | null>(null),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [tick, setTick] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const c = new AbortController();
    setError('');
    setLoading(true);
    const timer = setTimeout(
      () => {
        materialsRequest<{ items: Faq[]; total: number; page: number }>(
          endpoint + '?' + new URLSearchParams({ page: String(page), q: query.trim() }),
          { signal: c.signal },
        )
          .then((d) => {
            if (!c.signal.aborted) {
              setRows(d.items);
              setTotal(d.total);
              setPage(d.page);
            }
          })
          .catch((e) => {
            if (!c.signal.aborted) setError(messageOf(e));
          })
          .finally(() => {
            if (!c.signal.aborted) setLoading(false);
          });
      },
      query ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [tick, page, query]);
  async function remove(r: Faq) {
    if (!confirm('删除这条 FAQ？素材库中的原件将保留。')) return;
    try {
      await sendJson(endpoint, 'DELETE', { id: r.id, version: r.version });
      setTick((t) => t + 1);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <>
      <div className="kb-toolbar">
        <h2>自定义问答</h2>
        <label className="kb-search">
          <Search size={15} />
          <input
            aria-label="搜索 FAQ"
            maxLength={200}
            placeholder="搜索问题或附件"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <button
          className="kb-primary"
          onClick={() =>
            setEdit({
              id: 'faq_' + crypto.randomUUID().replaceAll('-', ''),
              version: 0,
              question: '',
              answer: '',
              category: '',
              keywords: [],
              attachments: [],
            })
          }
        >
          <Plus size={15} />
          新增 FAQ
        </button>
      </div>
      <div className="faq-list">
        {error && (
          <p className="kb-error" role="alert">
            {error} <button onClick={() => setTick((t) => t + 1)}>重新读取</button>
          </p>
        )}
        {loading ? (
          <p>正在读取 FAQ…</p>
        ) : (
          !rows.length && <p>{query ? '没有匹配的问答。' : '暂无自定义问答。'}</p>
        )}
        {!loading &&
          rows.map((r) => (
            <details key={r.id}>
              <summary>
                {r.question}
                {r.attachments.length > 0 && (
                  <small>
                    <Paperclip size={13} />
                    {r.attachments.length} 个附件
                  </small>
                )}
              </summary>
              {r.answer && <p>{r.answer}</p>}
              {r.attachments.map((a) => (
                <Media key={a.documentId} a={a} />
              ))}
              <div className="faq-actions">
                <button onClick={() => setEdit(r)}>编辑</button>
                <button onClick={() => void remove(r)}>删除</button>
              </div>
            </details>
          ))}
      </div>
      {total > 20 && (
        <footer className="kb-pagination">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          {page} / {Math.ceil(total / 20)}
          <button disabled={page * 20 >= total} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </footer>
      )}
      {edit && (
        <Editor
          row={edit}
          close={() => setEdit(null)}
          saved={() => {
            setEdit(null);
            setTick((t) => t + 1);
          }}
        />
      )}
    </>
  );
}
