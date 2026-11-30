import { useEffect, useState, type FormEvent } from 'react';
import { useMailAccess } from '../services/mailAccess';

type Profile = {
  display_name: string;
  availability: 'online' | 'busy' | 'offline';
  auto_offline: boolean;
};
const profilePath = '/chatwoot-preview/api/v1/profile';
const roleNames = { administrator: '管理员', agent: '业务员', viewer: '查看者' };

function PreviewProfile() {
  const [profile, setProfile] = useState<Profile>();
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(profilePath, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('个人设置读取失败');
        setProfile(await response.json());
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setFeedback(error.message);
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!profile || saving) return;
    setSaving(true);
    try {
      const response = await fetch(profilePath, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile }),
      });
      if (!response.ok) throw new Error('个人设置保存失败');
      setProfile(await response.json());
      setFeedback('个人设置已保存');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '个人设置保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <h2>个人设置</h2>
      {profile && (
        <form className="outreach-form-section" onSubmit={save}>
          <label>
            显示名称
            <input
              required
              maxLength={80}
              value={profile.display_name}
              onChange={(event) => setProfile({ ...profile, display_name: event.target.value })}
            />
          </label>
          <label>
            在线状态
            <select
              value={profile.availability}
              onChange={(event) =>
                setProfile({
                  ...profile,
                  availability: event.target.value as Profile['availability'],
                })
              }
            >
              <option value="online">在线</option>
              <option value="busy">忙碌</option>
              <option value="offline">离线</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.auto_offline}
              onChange={(event) => setProfile({ ...profile, auto_offline: event.target.checked })}
            />
            自动离线
          </label>
          <button type="submit" className="btn primary" disabled={saving}>
            保存个人设置
          </button>
        </form>
      )}
      {feedback && <p role="status">{feedback}</p>}
      <button
        type="button"
        className="btn secondary"
        aria-expanded={showProfile}
        onClick={() => setShowProfile(!showProfile)}
      >
        {showProfile ? '收起完整个人设置' : '打开完整个人设置'}
      </button>
      {showProfile && (
        <iframe
          title="完整个人设置"
          className="customer-conversations-frame"
          src={
            '/chatwoot-preview/?' +
            new URLSearchParams({ desk: '/app/accounts/1/profile/settings', profile: '1' })
          }
          sandbox="allow-scripts allow-same-origin"
        />
      )}
    </section>
  );
}

export function RolePermissions({ preview }: { preview: boolean }) {
  const { access, error, reload } = useMailAccess();
  const [sessionError, setSessionError] = useState('');
  const [changingSession, setChangingSession] = useState(false);

  async function changeSession(signedIn: boolean) {
    setChangingSession(true);
    setSessionError('');
    try {
      const response = await fetch(`${profilePath}/${signedIn ? 'logout' : 'session'}`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error('无法更新本地预览会话');
      reload();
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : '无法更新本地预览会话');
    } finally {
      setChangingSession(false);
    }
  }

  return (
    <div className="outreach-page">
      <header className="page-heading">
        <h1>角色权限</h1>
      </header>
      {error && <p role="alert">{error}</p>}
      {!access && !error && <p role="status">正在读取角色权限…</p>}
      {access && (
        <section className="panel">
          <h2>当前账号</h2>
          {access.account ? (
            <>
              <p>
                {access.account} · {roleNames[access.role]}
              </p>
              <h3>已授权邮箱</h3>
              {access.mailboxes.length ? (
                <ul>
                  {access.mailboxes.map(({ id, email, paused, smtpStatus }) => (
                    <li key={id}>
                      {email} ·{' '}
                      {access.canReply && !paused && smtpStatus === 'connected'
                        ? '可回复'
                        : '仅查看'}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>当前账号没有已授权邮箱。</p>
              )}
            </>
          ) : (
            <p>{preview ? '已退出本地预览。' : '当前账号没有邮箱授权。'}</p>
          )}
          {preview && (
            <button
              className="btn secondary"
              disabled={changingSession}
              onClick={() => void changeSession(!!access.account)}
            >
              {access.account ? '退出登录' : '重新进入预览'}
            </button>
          )}
          {sessionError && <p role="alert">{sessionError}</p>}
        </section>
      )}
      {preview && access?.account && <PreviewProfile />}
    </div>
  );
}
