import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { SalesInbox, type InboxView } from '../components/SalesInbox';
import { Empty } from '../components/ui';
import { useMailAccess } from '../services/mailAccess';
import { OutreachCommunication } from './OutreachCommunication';

export function MailConversationsPage({ preview }: { preview: boolean }) {
  const { access, error, reload } = useMailAccess();
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const folder = params.get('folder');
  const view: InboxView =
    folder === 'unread' || folder === 'hasReply' || folder === 'later' || folder === 'done'
      ? folder
      : 'all';
  const mailboxId = params.get('mailboxId') || 'all';

  function change(fields: Record<string, string>) {
    setParams((old) => {
      const next = new URLSearchParams(old);
      next.set('tab', preview ? 'mail' : 'inbox');
      for (const [key, value] of Object.entries(fields)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  }

  if (access && !access.configured) return <OutreachCommunication mailOnly contentOnly={preview} />;

  return (
    <div className="outreach-page fin-body fin-inbox">
      {error ? (
        <div role="alert" className="outreach-alert">
          {error}{' '}
          <button className="btn secondary" onClick={reload}>
            重新读取
          </button>
        </div>
      ) : !access ? (
        <p role="status">正在读取邮箱权限…</p>
      ) : !access.mailboxes.length ? (
        <Empty title="没有可访问的邮箱" detail="当前账号没有已连接且已授权的邮箱。" />
      ) : mailboxId !== 'all' && !access.mailboxes.some(({ id }) => id === mailboxId) ? (
        <>
          <Empty title="邮箱不可访问" detail="当前账号无权访问所选邮箱。" />
          <button className="btn secondary" onClick={() => change({ mailboxId: '', thread: '' })}>
            返回全部邮箱
          </button>
        </>
      ) : (
        <SalesInbox
          key={JSON.stringify([mailboxId, params.get('thread'), params.get('customerId')])}
          mailboxes={access.mailboxes}
          mailboxId={mailboxId}
          customerId={params.get('customerId') || ''}
          inboundOnly={params.get('inboundOnly') === '1'}
          initialThread={params.get('thread') || ''}
          initialQuery={params.get('q') || ''}
          view={view}
          onViewChange={(next, q) => change({ folder: next === 'all' ? '' : next, q })}
          onMailboxChange={(id, q) => change({ mailboxId: id === 'all' ? '' : id, thread: '', q })}
          onExitReview={() => change({ folder: '' })}
          canManage={access.canReply}
          refreshToken={revision}
          refreshButton={
            <button
              className="inbox-icon"
              type="button"
              aria-label="刷新邮件"
              onClick={() => setRevision((n) => n + 1)}
            >
              <RefreshCw size={16} />
            </button>
          }
        />
      )}
    </div>
  );
}
