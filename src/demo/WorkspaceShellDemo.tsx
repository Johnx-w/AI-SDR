import { useRef, useState, type FormEvent } from 'react';
import { App } from '../app/App';
import { overviewRange } from '../domain/overview-rules.mjs';
import type { OverviewData } from '../services/overview';
import { installLocalTransport } from './localTransport';

const demoUsername = 'shell-reviewer';
const demoPassword = 'workspace-demo-2026';

export function installWorkspaceShellDemo() {
  installLocalTransport();
  const localFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || url.pathname !== '/api/v1/overview')
      return localFetch(input, init);
    if (url.searchParams.has('summary')) return Response.json({ count: 1 });
    const asOf = new Date().toISOString();
    const source = { state: 'ready', updatedAt: asOf, error: '' } as const;
    const data: OverviewData = {
      scope: 'workspace-shell-demo',
      asOf,
      timeZone: 'Asia/Shanghai',
      range: overviewRange(),
      sources: { customers: source, business: source, acquisition: source, products: source },
      metrics: { companies: 0, newCompanies: 0, dueTasks: 1 },
      work: { overdue: 1, today: 0 },
      links: {
        companies: '/leads',
        newCompanies: '/leads',
        dueTasks: '/inbox?tab=followups',
        overdue: '/inbox?tab=followups',
        today: '/inbox?tab=followups',
      },
      priority: [],
      jobs: [],
      schedules: [],
      trend: [],
      captures: [],
      positiveReplyTotal: 0,
      positiveReplyPage: 1,
      positiveReplyPageSize: null,
      positiveReplies: [],
      products: { draft: 0, to: '/materials', syncIssues: 0 },
      coverage: { recordedOnly: true, note: '' },
    };
    return Response.json(data);
  };
}

function requireConnection() {
  if (!navigator.onLine) throw new Error('账户服务暂时无法连接。请恢复网络后重试。');
}

export function WorkspaceShellDemo() {
  const [active, setActive] = useState(false);
  const [displayName, setDisplayName] = useState('验收人员');
  const [error, setError] = useState('');
  const password = useRef(demoPassword);

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    try {
      requireConnection();
      if (values.get('username') !== demoUsername || values.get('password') !== password.current)
        throw new Error('账号或密码不正确。');
      setError('');
      setActive(true);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  if (active)
    return (
      <App
        account={{
          username: demoUsername,
          displayName,
          saveProfile: async (name) => {
            requireConnection();
            setDisplayName(name);
          },
          changePassword: async (current, next) => {
            requireConnection();
            if (current !== password.current) throw new Error('当前密码不正确。');
            if (next === current) throw new Error('请使用新的密码。');
            password.current = next;
          },
          signOut: async () => {
            requireConnection();
            setActive(false);
          },
        }}
      />
    );

  return (
    <main className="workspace-shell-login">
      <section className="panel">
        <h1>登录 ShadeFlow</h1>
        <form className="workspace-account-form" onSubmit={login}>
          <label>
            账号
            <input name="username" autoComplete="username" required />
          </label>
          <label>
            密码
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="btn primary">
            登录
          </button>
        </form>
      </section>
    </main>
  );
}
