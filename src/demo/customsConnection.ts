import { useSyncExternalStore } from 'react';
import { queryCustoms } from './sourceModel';
const sampleApiKey = 'DEMO-CUSTOMS-VALID';
type Connection = {
  provider?: string;
  // Old previews kept only one of two predefined fixture names.
  credential?: 'DEMO-CUSTOMS-VALID' | 'DEMO-CUSTOMS-EXPIRED';
  matchesSample?: boolean;
  revision: string;
  status: 'saved' | 'connected' | 'failed';
};
const key = 'shadeflow:demo:customs-connection:v1';
const changed = 'demo-customs-connection-change';
function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changed, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(changed, callback);
  };
}
export function useCustomsConnection(enabled = true): Connection | null {
  const raw = useSyncExternalStore(
    enabled ? subscribe : () => () => {},
    () => (enabled ? localStorage.getItem(key) : null),
    () => null,
  );
  return raw ? JSON.parse(raw) : null;
}
function persist(value: Connection) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(changed));
}
export function saveCredential(provider: string, apiKey: string, previous: Connection | null) {
  const matchesSample = apiKey
    ? apiKey === sampleApiKey
    : (previous?.matchesSample ?? previous?.credential === sampleApiKey);
  persist({
    provider: provider.trim(),
    matchesSample,
    revision: crypto.randomUUID(),
    status: 'saved',
  });
}
export async function testConnection(saved: Connection) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const current = JSON.parse(localStorage.getItem(key) || 'null');
  if (current?.revision !== saved.revision) throw Error('配置已更改，请重新测试当前凭据。');
  if (!(saved.matchesSample ?? saved.credential === sampleApiKey)) {
    persist({ ...saved, status: 'failed' });
    return;
  }
  await queryCustoms({
    mode: 'product',
    term: '遮光窗帘',
    start: '',
    end: '',
    country: 'worldwide',
    products: [],
    page: 1,
    pageSize: 1,
  });
  persist({ ...saved, status: 'connected' });
}
export const statusLabels = { saved: '已保存 · 待测试', connected: '已连接', failed: '连接失败' };
