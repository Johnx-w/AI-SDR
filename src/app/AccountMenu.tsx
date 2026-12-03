import { KeyRound, LogOut, Settings2, UserRound } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Modal } from '../components/ui';
import { useWorkspace } from './WorkspaceProvider';

export type WorkspaceAccount = {
  username: string;
  displayName: string;
  saveProfile?: (displayName: string) => Promise<void>;
  changePassword?: (current: string, next: string) => Promise<void>;
  signOut?: () => Promise<void>;
};

export function AccountMenu({ account }: { account?: WorkspaceAccount }) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { notify } = useWorkspace();
  const [editor, setEditor] = useState<'profile' | 'password'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = account?.displayName || account?.username;

  function openEditor(next: 'profile' | 'password') {
    popup.current?.hidePopover();
    trigger.current?.focus();
    setError('');
    setEditor(next);
  }

  async function run(action: () => Promise<void>, success?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setEditor(undefined);
      if (success) notify(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const save = account?.saveProfile;
    const change = account?.changePassword;
    if (editor === 'profile' && save) {
      const name = String(fields.get('displayName') || '').trim();
      if (!name) {
        setError('请输入显示名称。');
        return;
      }
      return run(() => save(name), '个人资料已保存');
    }
    if (editor === 'password' && change) {
      const current = String(fields.get('currentPassword') || '');
      const next = String(fields.get('newPassword') || '');
      if (next !== fields.get('confirmPassword')) {
        setError('两次输入的新密码不一致。');
        return;
      }
      return run(() => change(current, next), '密码已修改');
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="workspace-account-trigger"
        popoverTarget={id}
        aria-label="打开账户菜单"
        title="账户菜单"
      >
        <span className="team-avatar" aria-hidden="true">
          <UserRound size={17} />
        </span>
        <span className="workspace-account-label">{label || '账户'}</span>
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        className="workspace-account-popup"
        role="region"
        aria-label="账户菜单"
        onToggle={(event) => {
          if (event.currentTarget.matches(':popover-open')) setError('');
        }}
      >
        <div className="workspace-account-identity">
          <strong>{label || '当前登录身份'}</strong>
          <small>{account?.username || '账户服务尚未接入'}</small>
        </div>
        <button
          type="button"
          disabled={busy || !account?.saveProfile}
          onClick={() => openEditor('profile')}
        >
          <Settings2 size={16} /> 编辑个人资料
        </button>
        <button
          type="button"
          disabled={busy || !account?.changePassword}
          onClick={() => openEditor('password')}
        >
          <KeyRound size={16} /> 修改密码
        </button>
        <button
          type="button"
          disabled={busy || !account?.signOut}
          onClick={() => account?.signOut && void run(account.signOut)}
        >
          <LogOut size={16} /> 退出登录
        </button>
        {!editor && error && <p role="alert">{error}</p>}
      </div>
      {editor && (
        <Modal
          title={editor === 'profile' ? '编辑个人资料' : '修改密码'}
          onClose={() => {
            if (!busy) setEditor(undefined);
          }}
        >
          <form className="workspace-account-form" onSubmit={submit}>
            {editor === 'profile' ? (
              <label>
                显示名称
                <input
                  name="displayName"
                  defaultValue={account?.displayName}
                  maxLength={60}
                  required
                  autoFocus
                />
              </label>
            ) : (
              <>
                <label>
                  当前密码
                  <input
                    type="password"
                    name="currentPassword"
                    autoComplete="current-password"
                    required
                    autoFocus
                  />
                </label>
                <label>
                  新密码
                  <input
                    type="password"
                    name="newPassword"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                <label>
                  确认新密码
                  <input
                    type="password"
                    name="confirmPassword"
                    autoComplete="new-password"
                    required
                  />
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="workspace-account-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setEditor(undefined)}
              >
                取消
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? '正在保存…' : '保存'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
