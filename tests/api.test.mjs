import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, validateInput } from '../server/app.mjs';
import { withApp } from './helpers/http.mjs';
import { feishuEnv } from './helpers/feishu.mjs';
const configured = {
  ...feishuEnv,
  TAVILY_API_KEY: 'fixture-search',
  DEEPSEEK_API_KEY: 'fixture-model',
};
const input = {
  country: 'United States',
  region: '',
  product: 'outdoor zip screens',
  acquisition_channel: 'tavily_web',
  search_query: 'outdoor zip screens United States',
};
const post = (base, body = input, key = 'run-test-0001', headers = {}) =>
  fetch(base + '/api/v1/acquisition/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...headers },
    body: JSON.stringify(body),
  });
test('本地 HTTP 测试夹具逐次关闭连接', async () => {
  await withApp({}, async (base) => {
    for (let index = 0; index < 2; index++) {
      const response = await fetch(base + '/api/health');
      assert.deepEqual(await response.json(), { ok: true });
      assert.equal(response.headers.get('connection'), 'close');
    }
  });
});

test('入口限制市场和已接入渠道，结构化客户类型成为新任务筛选', () => {
  assert.deepEqual(validateInput(input), {
    ...input,
    customer_type: '',
    customer_profile: 'all',
    market_countries: ['United States'],
  });
  assert.throws(() => validateInput({ ...input, country: 'invalid' }), /支持的国家/);
  assert.throws(() => validateInput({ ...input, region: 'New South Wales' }), /支持的国家/);
  assert.deepEqual(
    validateInput({ ...input, customer_types: ['service_provider', 'distributor'] }),
    {
      ...input,
      customer_type: '',
      customer_profile: 'all',
      customer_types: ['service_provider', 'distributor'],
      market_countries: ['United States'],
    },
  );
  const { acquisition_channel, ...legacy } = input;
  assert.equal(validateInput(legacy).acquisition_channel, acquisition_channel);
  for (const channel of [
    'google_web',
    'google_maps',
    'linkedin',
    'facebook',
    'instagram',
    'local_directories',
  ]) {
    assert.throws(() => validateInput({ ...input, acquisition_channel: channel }), /渠道尚未接入/);
  }
});

test('未接入渠道在运行入口被拒绝，不调用上游', async () => {
  await withApp(
    {
      env: configured,
      fetchImpl: async () => {
        throw new Error('Unexpected upstream request');
      },
    },
    async (base) => {
      for (const channel of [
        'google_web',
        'google_maps',
        'linkedin',
        'facebook',
        'instagram',
        'local_directories',
      ]) {
        const body = { ...input, acquisition_channel: channel };
        assert.equal((await post(base, body)).status, 400);
      }
    },
  );
});
test('未配置直连凭证时明确报告缺项，不能伪造运行成功', async () => {
  await withApp({ env: {} }, async (base) => {
    const status = await (await fetch(base + '/api/v1/acquisition/status')).json();
    assert.equal(status.provider, 'native');
    assert.equal(status.configured, false);
    assert.ok(!status.missing.includes('FEISHU_APP_SECRET'));
    assert.equal((await post(base)).status, 503);
  });
});
test('自定义开发端口只允许明确的本机来源，其他来源继续拒绝', async () => {
  await withApp({ env: { VITE_PORT: '5175' } }, async (base) => {
    for (const [origin, status] of [
      ['http://127.0.0.1:5175', 200],
      ['http://localhost:5175', 200],
      ['http://127.0.0.1:5174', 200],
      ['http://127.0.0.1:5176', 403],
      ['https://example.com', 403],
    ]) {
      const response = await fetch(`${base}/api/v1/acquisition/status`, {
        headers: { Origin: origin },
      });
      assert.equal(response.status, status, origin);
    }
  });
});

test('只允许配置的 HTTPS 公网来源，跨站请求仍拒绝', async () => {
  const publicOrigin = 'https://47.76.84.114:8443';
  await withApp({ env: { PUBLIC_ORIGIN: publicOrigin } }, async (base) => {
    for (const [origin, site, status] of [
      [publicOrigin, 'same-origin', 200],
      [publicOrigin, 'cross-site', 403],
      ['https://47.76.84.114:8444', 'same-origin', 403],
      ['http://47.76.84.114:8443', 'same-origin', 403],
    ]) {
      const response = await fetch(`${base}/api/v1/acquisition/status`, {
        headers: { Origin: origin, 'Sec-Fetch-Site': site },
      });
      assert.equal(response.status, status, `${origin} ${site}`);
    }
    const write = await fetch(`${base}/api/v1/connections`, {
      method: 'PUT',
      headers: { Origin: publicOrigin, 'Content-Type': 'application/json' },
      body: '{',
    });
    assert.equal(write.status, 400);
  });
  for (const invalid of [
    'http://example.com',
    'https://example.com/path',
    'https://user:secret@example.com',
    'https://example.com?query=1',
  ]) {
    assert.throws(() => createApp({ env: { PUBLIC_ORIGIN: invalid } }), /PUBLIC_ORIGIN/);
  }
});

test('拒绝跨站、无效JSON、非JSON类型及超量请求', async () => {
  await withApp({ env: configured }, async (base) => {
    assert.equal(
      (await post(base, input, 'cross-site', { Origin: 'https://untrusted.example' })).status,
      403,
    );
    assert.equal(
      (
        await fetch(base + '/api/v1/acquisition/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{',
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(base + '/api/v1/acquisition/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: 'x',
        })
      ).status,
      415,
    );
    assert.equal((await post(base, { ...input, search_query: 'x'.repeat(40000) })).status, 413);
  });
});
