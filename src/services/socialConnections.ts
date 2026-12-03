export async function connectionRequest(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch('/api/v1/social/connections/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal,
    headers: body
      ? { 'Content-Type': 'application/json', Accept: 'application/json' }
      : { Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = response.headers.get('content-type')?.includes('application/json');
  const data = json ? await response.json().catch(() => null) : null;
  if (path.startsWith('workspace?') && response.status === 404 && data?.error === '接口不存在')
    return { inboxes: [], conversations: [], more: false };
  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
    if (path.endsWith('/availability') && response.status === 404)
      throw new Error('该渠道连接服务尚未启用。');
    if (typeof data?.error === 'string') throw new Error(data.error);
    if (response.status === 401) throw new Error('登录已过期，请重新登录。');
    if (response.status === 403) throw new Error('当前账号没有该渠道的接入权限。');
    if (response.status === 409) throw new Error('该账号已接入，请在收件箱列表中查看。');
    throw new Error('渠道连接服务暂不可用。');
  }
  return data;
}
