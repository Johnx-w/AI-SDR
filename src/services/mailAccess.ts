import { useEffect, useState } from 'react';
import type { InboxMailbox } from '../components/SalesInbox';

type MailAccess = {
  account: string | null;
  role: 'administrator' | 'agent' | 'viewer';
  canReply: boolean;
  configured: boolean;
  mailboxes: (InboxMailbox & { paused: boolean; smtpStatus: string })[];
};

export function useMailAccess() {
  const [access, setAccess] = useState<MailAccess>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/v1/mail-access', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('无法读取当前账号的邮箱权限');
        setAccess(await response.json());
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [revision]);
  return { access, error, reload: () => setRevision((current) => current + 1) };
}
