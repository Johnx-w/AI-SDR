import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Pencil, Plus, RefreshCw } from 'lucide-react';
import { channelTypes, contactPurposes, contactRoles } from '../domain/contact-directory.mjs';
import { formatBeijingTime } from '../domain/date-time.mjs';
import {
  contactDirectory,
  type Channel,
  type ContactOwner,
  type Directory,
} from '../services/contactDirectory';
import type { Prospect } from '../services/leadLibrary';
import { ContactActionMenu } from './ContactActionMenu';
import { ContactPanel } from './ContactPanel';
import './ContactDirectory.css';

const blankOwner = (): ContactOwner => ({
  kind: 'person',
  name: '',
  title: '',
  department: '',
  role: 'unknown',
  source_url: '',
  quote: '',
  channels: [],
});
const blankChannel = (): Channel => ({
  type: 'email',
  value: '',
  purpose: 'unknown',
  note: '',
  source_url: '',
  quote: '',
});

export function ContactSource({
  url,
  quote,
  label = '核实来源',
}: {
  url?: string;
  quote?: string;
  label?: string;
}) {
  if (!url) return null;
  return (
    <div className="directory-source">
      <a href={url} target="_blank" rel="noreferrer">
        {label} <ArrowUpRight size={13} />
      </a>
      {quote && (
        <details>
          <summary>查看依据</summary>
          <p>{quote}</p>
        </details>
      )}
    </div>
  );
}

function ChannelLink({ channel }: { channel: Pick<Channel, 'type' | 'value'> }) {
  const href =
    channel.type === 'email'
      ? 'mailto:' + channel.value
      : channel.type === 'phone'
        ? 'tel:' + channel.value.replace(/ ext\. /, ';ext=').replace(/\s/g, '')
        : channel.value;
  return (
    <a href={href} target={channel.type === 'linkedin' ? '_blank' : undefined} rel="noreferrer">
      {channel.value}
    </a>
  );
}

function ChannelFields({
  channel,
  onChange,
  prefix,
}: {
  channel: Channel;
  onChange: (channel: Channel) => void;
  prefix: string;
}) {
  return (
    <div className="directory-fields">
      <label>
        渠道类型
        <select
          aria-label="渠道类型"
          value={channel.type}
          onChange={(event) =>
            onChange({ ...channel, type: event.target.value as Channel['type'], value: '' })
          }
        >
          {Object.entries(channelTypes).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        渠道值
        <input
          required
          autoComplete="off"
          value={channel.value}
          onChange={(event) => onChange({ ...channel, value: event.target.value })}
          type={channel.type === 'linkedin' ? 'url' : channel.type === 'phone' ? 'tel' : 'email'}
          maxLength={320}
          placeholder={channel.type === 'linkedin' ? 'https://www.linkedin.com/in/…' : undefined}
        />
      </label>
      <label>
        用途
        <select
          aria-label="用途"
          value={channel.purpose}
          onChange={(event) =>
            onChange({ ...channel, purpose: event.target.value as Channel['purpose'] })
          }
        >
          {Object.entries(contactPurposes).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        备注
        <input
          value={channel.note}
          onChange={(event) => onChange({ ...channel, note: event.target.value })}
          maxLength={400}
          placeholder="如只收窗饰配件报价"
        />
      </label>
      <label>
        {prefix}归属来源
        <input
          type="url"
          value={channel.source_url}
          onChange={(event) => onChange({ ...channel, source_url: event.target.value })}
          maxLength={2000}
          placeholder="https://…"
        />
      </label>
      <label>
        {prefix}归属依据
        <input
          value={channel.quote}
          onChange={(event) => onChange({ ...channel, quote: event.target.value })}
          maxLength={700}
          placeholder="能证明该渠道属于谁的原文"
        />
      </label>
    </div>
  );
}

function OwnerFields({
  owner,
  onChange,
}: {
  owner: ContactOwner;
  onChange: (owner: ContactOwner) => void;
}) {
  return (
    <div className="directory-fields">
      <label>
        归属类型
        <select
          aria-label="归属类型"
          value={owner.kind}
          onChange={(event) =>
            onChange({ ...owner, kind: event.target.value as ContactOwner['kind'] })
          }
        >
          <option value="person">联系人</option>
          <option value="department">部门</option>
        </select>
      </label>
      <label>
        {owner.kind === 'person' ? '姓名' : '部门名称'}
        <input
          required
          maxLength={200}
          value={owner.name}
          onChange={(event) => onChange({ ...owner, name: event.target.value })}
        />
      </label>
      <label>
        {owner.kind === 'person' ? '岗位' : '部门职责'}
        <input
          maxLength={200}
          value={owner.title}
          onChange={(event) => onChange({ ...owner, title: event.target.value })}
        />
      </label>
      {owner.kind === 'person' && (
        <label>
          所属部门
          <input
            maxLength={200}
            value={owner.department}
            onChange={(event) => onChange({ ...owner, department: event.target.value })}
          />
        </label>
      )}
      <label>
        开发角色
        <select
          aria-label="开发角色"
          value={owner.role}
          onChange={(event) =>
            onChange({ ...owner, role: event.target.value as ContactOwner['role'] })
          }
        >
          {Object.entries(contactRoles).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        任职或职责来源
        <input
          type="url"
          value={owner.source_url}
          onChange={(event) => onChange({ ...owner, source_url: event.target.value })}
          maxLength={2000}
          placeholder="https://…"
        />
      </label>
      <label>
        任职或职责依据
        <input
          value={owner.quote}
          onChange={(event) => onChange({ ...owner, quote: event.target.value })}
          maxLength={700}
          placeholder="原文中的姓名、岗位或部门职责"
        />
      </label>
    </div>
  );
}

type Editor = {
  mode: 'owner' | 'channel';
  owner: ContactOwner;
  channel: Channel;
  bind: string;
};

export function ContactDirectoryPanel({
  lead,
  originalLoading,
}: {
  lead: Prospect;
  originalLoading?: boolean;
}) {
  const [directory, setDirectory] = useState<Directory>();
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState<'reading' | 'reviewing' | 'saving' | ''>('reading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh() {
    setBusy('reading');
    setError('');
    try {
      setDirectory(await contactDirectory.get(lead.id));
      setEditor(undefined);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy('');
    }
  }
  useEffect(() => {
    void refresh();
  }, [lead.id]);

  async function review() {
    setBusy('reviewing');
    setError('');
    setNotice('');
    try {
      setDirectory(await contactDirectory.review(lead.id));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !directory) return;
    const attached = directory.owners.find((owner) => owner.id === editor.bind);
    const owner = attached || editor.owner;
    setBusy('saving');
    setError('');
    setNotice('');
    try {
      setDirectory(
        await contactDirectory.save(lead.id, directory.revision, {
          ...owner,
          channels:
            editor.mode === 'channel' ? [...owner.channels, editor.channel] : owner.channels,
        }),
      );
      setEditor(undefined);
      setNotice('联系方式已保存');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy('');
    }
  }

  function open(mode: Editor['mode'], owner = blankOwner()) {
    setError('');
    setNotice('');
    setEditor({ mode, owner, bind: '', channel: blankChannel() });
  }

  const owners = directory?.owners || [];
  const eligible = owners.filter((owner) => owner.channels.some((channel) => !channel.exclusion));
  const pending = owners.filter(
    (owner) => !owner.channels.length || owner.channels.some((channel) => channel.exclusion),
  );
  const archived = directory?.archived_owners || [];
  const reviewed = directory?.former_website === undefined ? directory?.review : null;
  const reviewEntries = reviewed?.entries.filter((entry) => entry.exclusion) || [];
  const liveCount = reviewed?.pages.filter((page) => page.live).length || 0;
  const reviewTime = reviewed && formatBeijingTime(reviewed.reviewed_at);
  const reviewStatus = reviewed && (liveCount ? '已复核官网' : '已用留存页面复核');
  const eligibleCount = eligible.reduce(
    (count, owner) => count + owner.channels.filter((channel) => !channel.exclusion).length,
    0,
  );
  const status = eligibleCount
    ? `可开发渠道 ${eligibleCount} 条`
    : reviewed
      ? `${reviewStatus}，暂无可开发渠道`
      : pending.length
        ? '暂无可开发渠道，请补充下方联系方式的归属或核实依据。'
        : '尚未复核官网。可先复核，或手动新增已核实的联系方式。';
  const cards = (items: ContactOwner[], pendingOnly = false) =>
    items.map((owner) => {
      const showIdentity = !pendingOnly || !eligible.includes(owner);
      return (
        <article className="directory-owner" key={owner.id} aria-label={owner.name}>
          <div className="directory-toolbar">
            <div>
              <h4>{owner.name}</h4>
              {showIdentity && (
                <p>
                  {[owner.title, lead.name, owner.department, contactRoles[owner.role]]
                    .filter((value, index, list) => value && list.indexOf(value) === index)
                    .join(' · ')}
                </p>
              )}
            </div>
            {showIdentity && (
              <button
                type="button"
                className="btn secondary"
                aria-label={`编辑 ${owner.name}`}
                disabled={!!busy || !!editor || directory?.former_website !== undefined}
                onClick={() => open('owner', owner)}
              >
                <Pencil size={14} /> 编辑
              </button>
            )}
          </div>
          {showIdentity && (
            <ContactSource url={owner.source_url} quote={owner.quote} label="任职或职责来源" />
          )}
          {!owner.channels.length && <p className="muted">待补渠道</p>}
          {owner.channels
            .filter((channel) => Boolean(channel.exclusion) === pendingOnly)
            .map((channel) => (
              <div className="directory-channel" key={channel.key || channel.value}>
                <div>
                  <span>
                    {channelTypes[channel.type]} · {contactPurposes[channel.purpose]}
                  </span>
                  <ChannelLink channel={channel} />
                </div>
                {channel.note && <p>{channel.note}</p>}
                {channel.exclusion && <p className="muted">{channel.exclusion}</p>}
                <ContactSource
                  url={channel.source_url}
                  quote={channel.quote}
                  label="渠道归属来源"
                />
              </div>
            ))}
        </article>
      );
    });
  return (
    <div className="contact-directory">
      <div className="directory-toolbar">
        <h3>开发名单</h3>
        <div>
          <button
            className="btn secondary"
            type="button"
            onClick={() => void review()}
            disabled={!directory || !!busy || !!editor}
          >
            <RefreshCw size={15} className={busy === 'reviewing' ? 'spin' : undefined} />
            {busy === 'reviewing' ? '正在复核官网…' : '复核官网'}
          </button>
          <ContactActionMenu
            primary
            label="新增联系方式"
            disabled={!directory || !!busy || !!editor || directory.former_website !== undefined}
            actions={[
              { label: '先建联系人或部门', run: () => open('owner') },
              { label: '先录渠道', run: () => open('channel') },
            ]}
          />
        </div>
      </div>
      {error && (
        <p className="directory-error" role="alert">
          {error}{' '}
          <button type="button" className="btn secondary" onClick={() => void refresh()}>
            重新读取
          </button>
        </p>
      )}
      {notice && (
        <p className="muted" role="status">
          {notice}
        </p>
      )}
      {directory && directory.former_website === undefined && (
        <section className="directory-result" aria-label="开发名单概况">
          <p role="status">{status}</p>
          {reviewed && reviewTime && (
            <details className="directory-review">
              <summary>
                {eligible.length > 0 && <span>{reviewStatus} · </span>}
                {reviewTime.replace(/^\d{4}年|（北京时间）$/g, '')}
                <span className="text-link">复核详情</span>
              </summary>
              <p>
                {reviewTime} · {liveCount} 个实时页面，{reviewed.pages.length - liveCount}{' '}
                个留存页面
              </p>
            </details>
          )}
          {!!reviewEntries.length && (
            <details className="directory-archive">
              <summary>查看 {reviewEntries.length} 条未纳入原因</summary>
              <ul>
                {reviewEntries.map((entry) => (
                  <li key={entry.key || entry.value}>
                    <strong>{entry.value}</strong>
                    <p>{entry.exclusion}</p>
                    <ContactSource
                      url={entry.source_url}
                      quote={entry.quote}
                      label={entry.live ? '官网出处' : '官网出处（留存）'}
                    />
                    {entry.competing_sources
                      ?.filter((url) => url !== entry.source_url)
                      .map((url) => (
                        <ContactSource key={url} url={url} label="其他归属来源" />
                      ))}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      {directory?.former_website !== undefined && (
        <p className="muted">官网已变更，请先复核。原联系方式可在「历史来源」中追溯。</p>
      )}
      {busy === 'reading' && (
        <p className="muted" role="status">
          正在读取联系方式…
        </p>
      )}
      {editor && (
        <form className="directory-editor" onSubmit={(event) => void save(event)}>
          <h4>
            {editor.mode === 'channel'
              ? '新增渠道'
              : editor.owner.id
                ? '编辑联系方式'
                : '新增联系人或部门'}
          </h4>
          <p className="muted">填写身份及渠道的核实依据后，符合开发条件的渠道会进入开发名单。</p>
          {editor.mode === 'channel' && (
            <>
              <ChannelFields
                channel={editor.channel}
                prefix="渠道"
                onChange={(channel) => setEditor({ ...editor, channel })}
              />
              <label>
                绑定到
                <select
                  aria-label="绑定到"
                  value={editor.bind}
                  onChange={(event) => setEditor({ ...editor, bind: event.target.value })}
                >
                  <option value="">新建联系人或部门</option>
                  {owners.map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.name} · {owner.title || (owner.kind === 'person' ? '联系人' : '部门')}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {!editor.bind && (
            <OwnerFields
              owner={editor.owner}
              onChange={(owner) => setEditor({ ...editor, owner })}
            />
          )}
          {editor.mode === 'owner' && (
            <>
              {editor.owner.channels.map((channel, index) => (
                <fieldset key={index}>
                  <legend>渠道 {index + 1}</legend>
                  <ChannelFields
                    channel={channel}
                    prefix="渠道"
                    onChange={(value) =>
                      setEditor({
                        ...editor,
                        owner: {
                          ...editor.owner,
                          channels: editor.owner.channels.map((item, i) =>
                            i === index ? value : item,
                          ),
                        },
                      })
                    }
                  />
                  <button
                    className="btn secondary"
                    type="button"
                    onClick={() =>
                      setEditor({
                        ...editor,
                        owner: {
                          ...editor.owner,
                          channels: editor.owner.channels.filter((_, i) => i !== index),
                        },
                      })
                    }
                  >
                    移除此渠道
                  </button>
                </fieldset>
              ))}
              <button
                className="btn secondary"
                type="button"
                onClick={() =>
                  setEditor({
                    ...editor,
                    owner: {
                      ...editor.owner,
                      channels: [...editor.owner.channels, blankChannel()],
                    },
                  })
                }
              >
                <Plus size={15} />
                添加渠道
              </button>
            </>
          )}
          <div className="directory-actions">
            <button
              className="btn secondary"
              type="button"
              disabled={busy === 'saving'}
              onClick={() => {
                setEditor(undefined);
                setError('');
              }}
            >
              取消
            </button>
            <button className="btn primary" type="submit" disabled={busy === 'saving'}>
              {busy === 'saving' ? '正在保存…' : '保存联系方式'}
            </button>
          </div>
        </form>
      )}
      {cards(eligible)}
      {!!pending.length && (
        <section className="directory-pending" aria-label="待补充的联系方式">
          <h3>待补充的联系方式</h3>
          {cards(pending, true)}
        </section>
      )}
      <section className="directory-history">
        <h3>历史来源</h3>
        <details className="directory-archive">
          <summary>原始采集记录</summary>
          {originalLoading ? (
            <p className="muted">正在读取原始记录…</p>
          ) : (
            <ContactPanel lead={lead} />
          )}
          {!!archived.length && (
            <details>
              <summary>旧官网的联系人和渠道</summary>
              {archived.map((owner, index) => (
                <article className="directory-owner" key={index}>
                  <strong>
                    {owner.name} · {owner.title}
                  </strong>
                  <ContactSource url={owner.source_url} quote={owner.quote} />
                  {owner.channels.map((channel) => (
                    <div className="directory-channel" key={channel.key}>
                      <ChannelLink channel={channel} />
                      <p>{contactPurposes[channel.purpose]}</p>
                      <ContactSource url={channel.source_url} quote={channel.quote} />
                    </div>
                  ))}
                </article>
              ))}
            </details>
          )}
        </details>
      </section>
    </div>
  );
}
