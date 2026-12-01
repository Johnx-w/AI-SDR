import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  AtSign,
  BadgeCheck,
  BellOff,
  Blocks,
  Check,
  CopyPlus,
  Facebook,
  Instagram,
  Link2,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Modal } from '../components/ui';
import {
  acquisitionApi,
  type PlatformDomainRule as Rule,
  type PlatformFilterSettings as Settings,
  type PlatformFilterPreview as Preview,
} from '../services/acquisition';
import './PlatformFilters.css';

const icons = { instagram: Instagram, facebook: Facebook, linkedin: Blocks, x: AtSign };
const tabs = { editable: '可编辑', sources: '社媒来源', rules: '自定义', builtIn: '内置规则' };
type Tab = keyof typeof tabs;
type Editor = { rule?: Rule; batch?: boolean };
const samples = [
  ['社媒原帖', 'https://www.facebook.com/harbourblinds/posts/123'],
  ['企业主页', 'https://www.linkedin.com/company/coast-blinds'],
  ['名录域名', 'https://www.houzz.com/professionals'],
  ['独立官网', 'https://www.example.org/products'],
];
const scopeText = (rule: Rule) => (rule.scope === 'all' ? '全部获客' : '仅官网筛选');

function RuleEditor({
  editor,
  rules,
  close,
  write,
}: {
  editor: Editor;
  rules: Rule[];
  close: () => void;
  write: (rules: Rule[]) => void;
}) {
  const [value, setValue] = useState(editor.rule?.domain || '');
  const [scope, setScope] = useState<Rule['scope']>(editor.rule?.scope || 'all');
  const [subdomains, setSubdomains] = useState(editor.rule?.subdomains ?? true);
  const [error, setError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const entries = (editor.batch ? value.split(/\r?\n/) : [value])
      .map((item) => item.trim())
      .filter(Boolean);
    const domains = new Set<string>();
    for (const entry of entries) {
      const url = URL.parse(entry.includes('://') ? entry : 'https://' + entry);
      const host = url?.hostname.replace(/^www\./, '').replace(/\.$/, '') || '';
      if (
        !url ||
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        /[\s\\]/.test(entry) ||
        host.length > 253 ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(
          host,
        )
      ) {
        setError('请输入有效的域名或链接');
        return;
      }
      domains.add(host);
    }
    const others = rules.filter(({ domain }) => domain !== editor.rule?.domain);
    const added = [...domains].filter((domain) => !others.some((rule) => rule.domain === domain));
    if (!added.length)
      return setError(domains.size ? '该域名已有规则，可在列表中编辑' : '请填写域名或链接');
    if (others.length + added.length > 100) return setError('最多保存 100 条自定义规则');
    write(
      [
        ...others,
        ...added.map((domain) => ({
          domain,
          scope,
          subdomains,
          active: editor.rule?.active ?? true,
        })),
      ].sort((a, b) => a.domain.localeCompare(b.domain)),
    );
  }

  return (
    <Modal
      title={editor.rule ? '编辑排除规则' : editor.batch ? '批量添加域名' : '添加排除规则'}
      onClose={close}
    >
      <form className="modal-body pf-editor" onSubmit={submit}>
        <label>
          <strong>{editor.batch ? '域名列表' : '域名或链接'}</strong>
          {editor.batch ? (
            <textarea
              autoFocus
              rows={5}
              placeholder={'example.org\ncatalog.example.net'}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          ) : (
            <input
              autoFocus
              placeholder="example.org"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </label>
        {editor.batch && <small>每行一个域名或链接。已有域名保留原规则。</small>}
        <fieldset>
          <legend>作用范围</legend>
          <div className="pf-scope-options">
            <label>
              <input
                type="radio"
                name="scope"
                checked={scope === 'all'}
                onChange={() => setScope('all')}
              />
              <span>
                <strong>全部获客</strong>
                <small>企业发现和官网筛选都排除</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="scope"
                checked={scope === 'website'}
                onChange={() => setScope('website')}
              />
              <span>
                <strong>仅官网筛选</strong>
                <small>该域名仍可提供发现线索</small>
              </span>
            </label>
          </div>
        </fieldset>
        <label className="pf-inline-check">
          <input
            type="checkbox"
            checked={subdomains}
            onChange={(event) => setSubdomains(event.target.checked)}
          />
          同时过滤子域名
        </label>
        {error && (
          <p className="pf-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="pf-actions">
          <button type="button" className="pf-button" onClick={close}>
            取消
          </button>
          <button type="submit" className="pf-button pf-primary">
            {editor.rule ? '应用修改' : '添加到规则'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function LinkTester({ settings }: { settings: Settings }) {
  const [input, setInput] = useState(samples[0][1]);
  const [test, setTest] = useState({ url: samples[0][1] });
  const [verdict, setVerdict] = useState<Preview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setVerdict(undefined);
    setError('');
    acquisitionApi.testPlatformLink(test.url, settings, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setVerdict(result);
      },
      (err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      },
    );
    return () => controller.abort();
  }, [test, settings]);

  return (
    <aside className="pf-panel pf-side-test">
      <span className="pf-mark pf-rule-mark">
        <Link2 size={19} />
      </span>
      <h2>测试一个链接</h2>
      <div className="pf-tester">
        <form
          className="pf-url-entry"
          onSubmit={(event) => {
            event.preventDefault();
            setTest({ url: input });
          }}
        >
          <input
            aria-label="待测试链接"
            placeholder="输入或粘贴网址"
            required
            maxLength={2048}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
          <button className="pf-button pf-primary" type="submit">
            测试 <ArrowUpRight size={14} />
          </button>
        </form>
        <div className="pf-examples" aria-label="测试示例">
          {samples.map(([label, url]) => (
            <button
              key={label}
              onClick={() => {
                setInput(url);
                setTest({ url });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {error && (
          <p className="pf-form-error" role="alert">
            {error}
          </p>
        )}
        {!error && !verdict && (
          <p className="pf-muted" role="status">
            正在测试…
          </p>
        )}
        {verdict && (
          <div className="pf-verdicts" aria-live="polite">
            {(['discovery', 'website'] as const).map((key) => {
              const item = verdict[key];
              const Icon = item.allowed ? BadgeCheck : BellOff;
              return (
                <div key={key} className={'pf-verdict' + (item.allowed ? ' pf-verdict-on' : '')}>
                  <Icon size={18} />
                  <div>
                    <small>{key === 'discovery' ? '企业发现' : '官网候选'}</small>
                    <strong>{item.title}</strong>
                    <p>{item.reason}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}

function Switch({
  label,
  active,
  disabled,
  change,
}: {
  label: string;
  active: boolean;
  disabled: boolean;
  change: () => void;
}) {
  return (
    <button
      type="button"
      className="pf-switch"
      role="switch"
      aria-label={'启用 ' + label}
      aria-checked={active}
      disabled={disabled}
      onClick={change}
    >
      <span />
    </button>
  );
}

export function PlatformFilters() {
  const [saved, setSaved] = useState<Settings>();
  const [draft, setDraft] = useState<Settings>();
  const [view, setView] = useState<Tab>('editable');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [deleted, setDeleted] = useState<Rule>();
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    acquisitionApi.platformFilters(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setSaved(value);
        setDraft(value);
        setDeleted(undefined);
      },
      (err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      },
    );
    return () => controller.abort();
  }, [reload]);

  function loadLatest() {
    setError('');
    setConflict(false);
    setNotice('');
    setDraft(undefined);
    setReload((value) => value + 1);
  }

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const value = await acquisitionApi.savePlatformFilters(draft);
      setSaved(value);
      setDraft(value);
      setDeleted(undefined);
      setNotice('平台设置已保存');
    } catch (err) {
      setError((err as Error).message);
      setConflict((err as { status?: number }).status === 409);
    } finally {
      setSaving(false);
    }
  }

  if (!draft || !saved)
    return error ? (
      <div className="panel acq-config-section">
        <p className="error-message" role="alert">
          {error}
        </p>
        <button className="btn secondary" onClick={loadLatest}>
          重试
        </button>
      </div>
    ) : (
      <p role="status">正在读取平台设置…</p>
    );

  const changed =
    draft.disabledPostPlatforms.join(',') !== saved.disabledPostPlatforms.join(',') ||
    JSON.stringify(draft.domainRules) !== JSON.stringify(saved.domainRules);
  const hasSearch = search.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(hasSearch);
  const update = (value: Settings) => {
    setDraft(value);
    setNotice('');
  };
  const changeRules = (rules: Rule[]) => update({ ...draft, domainRules: rules });
  const choose = (tab: Tab) => {
    setView(tab);
    setSearch('');
  };
  const rows = [
    ...(view === 'editable' || view === 'sources'
      ? draft.postPlatforms
          .filter((platform) => matches(platform.label + ' ' + platform.domains.join(' ')))
          .map(({ id, label, domains, companyProfiles }) => {
            const Icon = icons[id as keyof typeof icons] || Link2;
            const active = !draft.disabledPostPlatforms.includes(id);
            const covered = draft.domainRules.some(
              (rule) =>
                rule.active &&
                rule.scope === 'all' &&
                domains.some(
                  (domain) =>
                    domain === rule.domain ||
                    (rule.subdomains && domain.endsWith('.' + rule.domain)),
                ),
            );
            return {
              key: 'platform-' + id,
              name: label,
              detail: domains.join(' / '),
              icon: <Icon size={18} />,
              mark: 'pf-brand-' + id,
              scope: companyProfiles ? '企业主页、公开原帖' : '公开原帖',
              status: active ? (covered ? '规则已排除' : '已启用') : '已停用',
              action: (
                <Switch
                  label={label}
                  active={active}
                  disabled={saving}
                  change={() => {
                    const next = active
                      ? [...draft.disabledPostPlatforms, id].sort()
                      : draft.disabledPostPlatforms.filter((item) => item !== id);
                    update({ ...draft, disabledPostPlatforms: next });
                  }}
                />
              ),
            };
          })
      : []),
    ...(view === 'editable' || view === 'rules'
      ? draft.domainRules
          .filter((rule) => matches(rule.domain))
          .map((rule) => ({
            key: 'rule-' + rule.domain,
            name: rule.domain,
            detail: rule.subdomains ? '含子域名' : '精确匹配',
            icon: <ShieldCheck size={17} />,
            mark: 'pf-rule-mark',
            scope: scopeText(rule),
            status: rule.active ? '已排除' : '已停用',
            action: (
              <div className="pf-row-actions">
                <Switch
                  label={rule.domain}
                  active={rule.active}
                  disabled={saving}
                  change={() =>
                    changeRules(
                      draft.domainRules.map((item) =>
                        item === rule ? { ...rule, active: !rule.active } : item,
                      ),
                    )
                  }
                />
                <button
                  className="pf-icon-button"
                  disabled={saving}
                  title="编辑规则"
                  aria-label={'编辑 ' + rule.domain}
                  onClick={() => setEditor({ rule })}
                >
                  <Pencil size={16} />
                </button>
                <button
                  className="pf-icon-button"
                  disabled={saving}
                  title="删除规则"
                  aria-label={'删除 ' + rule.domain}
                  onClick={() => {
                    changeRules(draft.domainRules.filter((item) => item !== rule));
                    setDeleted(rule);
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ),
          }))
      : []),
    ...(view === 'builtIn'
      ? (
          [
            [
              '固定平台域名',
              [
                ...new Set([
                  ...draft.postPlatforms.flatMap((platform) => platform.domains),
                  ...draft.websiteDomains,
                ]),
              ].sort(),
            ],
            ['域名段匹配', draft.websiteLabels],
            ['域名包含', draft.websitePatterns],
          ] as const
        ).flatMap(([kind, patterns]) =>
          patterns
            .filter((pattern) => matches(pattern + ' ' + kind))
            .map((pattern) => ({
              key: kind + '-' + pattern,
              name: pattern,
              detail: kind,
              icon: <LockKeyhole size={16} />,
              mark: 'pf-lock-mark',
              scope: '仅官网筛选',
              status: '内置',
              action: <span className="pf-muted">只读</span>,
            })),
        )
      : []),
  ];

  return (
    <div className="platform-filters">
      <header className="pf-heading">
        <div>
          <h1>平台过滤</h1>
          <p>管理社媒来源和自定义排除规则。保存后用于新启动的立即任务和定时轮次。</p>
        </div>
        <div className="pf-actions">
          {changed && (
            <button
              className="pf-button"
              disabled={saving}
              onClick={() => {
                update(saved);
                setDeleted(undefined);
                if (!conflict) setError('');
              }}
            >
              撤销修改
            </button>
          )}
          <button
            className="pf-button pf-primary"
            disabled={saving || !changed || conflict}
            onClick={() => void save()}
          >
            <Check size={16} />
            {saving ? '正在保存…' : '保存设置'}
          </button>
        </div>
      </header>
      {error && (
        <div className="pf-feedback" role="alert">
          <span>{error}</span>
          {conflict && (
            <button className="pf-button" onClick={loadLatest}>
              放弃草稿并读取最新设置
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="pf-feedback" role="status">
          {notice}
        </div>
      )}
      {deleted && !draft.domainRules.some(({ domain }) => domain === deleted.domain) && (
        <div className="pf-feedback" role="status">
          已移除 {deleted.domain}
          <button
            className="pf-button"
            disabled={saving || draft.domainRules.length >= 100}
            onClick={() => {
              changeRules(
                [...draft.domainRules, deleted].sort((a, b) => a.domain.localeCompare(b.domain)),
              );
              setDeleted(undefined);
            }}
          >
            撤销删除
          </button>
        </div>
      )}
      <div className="pf-a-layout">
        <section className="pf-panel" aria-label="平台过滤规则">
          <div className="pf-table-toolbar">
            <div className="pf-tabs" aria-label="规则分类">
              {(Object.keys(tabs) as Tab[]).map((tab) => (
                <button key={tab} aria-pressed={view === tab} onClick={() => choose(tab)}>
                  {tabs[tab]}
                </button>
              ))}
            </div>
            <div className="pf-toolbar-row">
              <label className="pf-search">
                <Search size={16} />
                <input
                  aria-label="搜索平台或域名"
                  placeholder="搜索平台或域名"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <button
                className="pf-button pf-quiet"
                disabled={saving}
                onClick={() => setEditor({ batch: true })}
              >
                <CopyPlus size={16} />
                批量添加
              </button>
              <button
                className="pf-button pf-primary"
                disabled={saving}
                onClick={() => setEditor({})}
              >
                <Plus size={16} />
                添加规则
              </button>
            </div>
          </div>
          <div className={'pf-table-scroll' + (view === 'builtIn' ? ' pf-built-in-scroll' : '')}>
            <table className="pf-table">
              <thead>
                <tr>
                  <th scope="col">平台或域名</th>
                  <th scope="col">作用范围</th>
                  <th scope="col">状态</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ key, name, detail, icon, mark, scope, status, action }) => (
                  <tr key={key}>
                    <td>
                      <div className="pf-table-name">
                        <span className={'pf-mark ' + mark}>{icon}</span>
                        <span>
                          <strong>{name}</strong>
                          <small>{detail}</small>
                        </span>
                      </div>
                    </td>
                    <td>{scope}</td>
                    <td>
                      <span
                        className={
                          'pf-status ' +
                          (status === '已启用'
                            ? 'pf-on'
                            : status.includes('已排除')
                              ? 'pf-blocked'
                              : '')
                        }
                      >
                        {status}
                      </span>
                    </td>
                    <td>{action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="pf-empty">{hasSearch ? '没有匹配的规则' : '暂无自定义排除规则'}</p>
            )}
          </div>
          {view === 'editable' && !hasSearch && (
            <div className="pf-table-note">
              <LockKeyhole size={14} />
              <button onClick={() => choose('builtIn')}>查看内置官网规则</button>
            </div>
          )}
        </section>
        <LinkTester settings={draft} />
      </div>
      {editor && (
        <RuleEditor
          editor={editor}
          rules={draft.domainRules}
          close={() => setEditor(undefined)}
          write={(rules) => {
            changeRules(rules);
            choose('rules');
            setEditor(undefined);
          }}
        />
      )}
    </div>
  );
}
