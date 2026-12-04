import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  newFacilitator,
  openContactFixture,
  researchReturn,
} from './helpers/contact-directory.mjs';

const directory = (id) => 'real/' + id + '/contact-directory';
const batch = (action) => 'contact-directory/' + action;

async function setup(t) {
  const fixture = await openContactFixture();
  t.after(() => fixture.close());
  const call = async (path, options = {}) => {
    const { method = 'GET', data, status = 200 } = options;
    const res = await fetch(fixture.base + '/api/v1/leads/' + path, {
      method,
      ...(data === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }),
    });
    const payload = await res.json();
    assert.equal(res.status, status, JSON.stringify(payload).slice(0, 1200));
    return payload;
  };
  const exportCustomers = async (selection) => {
    const job = await call('exports', {
      method: 'POST',
      data: { format: 'ai', ...selection },
      status: 202,
    });
    for (let attempt = 0; attempt < 40; attempt++) {
      const current = await call('exports/' + job.id);
      if (current.status === 'ready') return call('exports/' + job.id + '/download/1');
      assert.equal(current.status, 'queued', JSON.stringify(current));
      await delay(10);
    }
    assert.fail('导出未完成');
  };
  return {
    call,
    exportCustomers,
    reads: fixture.reads,
    post: (path, data, status) => call(path, { method: 'POST', data, status }),
  };
}

test('官网复核、筛选导出和确认回填区分具名采购、对口部门与通用渠道', async (t) => {
  const { call, reads, post, exportCustomers } = await setup(t);
  const [named, department, general] = await Promise.all(
    ['named', 'department', 'general'].map((id) => post(directory(id) + '/review')),
  );
  assert.equal(named.owners[0]?.name, 'Alex Reeves');
  assert.deepEqual(
    named.owners[0].channels.map(({ type, value, purpose, exclusion }) => [
      type,
      value,
      purpose,
      exclusion,
    ]),
    [
      ['email', 'alex@harbour.example.net', 'procurement', ''],
      ['phone', '+61 293744000', 'procurement', ''],
    ],
  );
  assert.equal(named.owners[0].channels[1].source_url, 'https://harbour.example.net/showrooms');
  assert.match(named.owners[0].channels[1].quote, /Alex Reeves.*9374 4000/);
  assert.doesNotMatch(JSON.stringify(named), /290002000/);
  assert.equal(department.owners[0]?.name, 'Supplier Partnerships Team');
  assert.equal(department.owners[0].channels[0].purpose, 'supplier_partnership');
  assert.equal(general.owners.length, 0);
  assert.deepEqual(general.review.entries, []);
  assert.doesNotMatch(JSON.stringify(await call(directory('general'))), /info@plain/);
  assert.equal(reads.filter((url) => url.startsWith('https://harbour.example.net')).length, 3);
  assert.ok(
    reads.indexOf('https://harbour.example.net/') <
      reads.indexOf('https://harbour.example.net/contact'),
  );

  const filtered = await exportCustomers({
    selection: 'filtered',
    filters: new URLSearchParams({ market: '澳大利亚' }).toString(),
  });
  assert.deepEqual(filtered.customers.map(({ customer_id }) => customer_id).sort(), [
    'department',
    'named',
  ]);
  assert.ok(
    filtered.customers.every(
      ({ products, company_website }) => products === 'Roller Blinds(卷帘)' && company_website,
    ),
  );
  const selected = await exportCustomers({
    selection: 'selected',
    ids: ['named', 'general'],
  });
  assert.deepEqual(selected.customers.map(({ customer_id }) => customer_id).sort(), [
    'general',
    'named',
  ]);
  assert.equal(
    selected.customers.find(({ customer_id }) => customer_id === 'general').verified_contacts
      .length,
    0,
  );
  assert.match(selected.instructions, /LinkedIn/);
  assert.ok(selected.return_schema && selected.return_example);

  const file = researchReturn();
  const preview = await post(batch('preview'), { file });
  assert.deepEqual(
    preview.entries.map(({ status }) => status),
    ['new_owner', 'duplicate', 'new_channel', 'conflict', 'conflict', 'no_result', 'unmatched'],
  );
  assert.match(preview.entries[3].reason, /Alex Reeves/);
  assert.match(preview.entries[4].reason, /通用/);
  assert.equal((await call(directory('named'))).owners.length, 1);
  assert.deepEqual(await call(batch('pending')), []);
  const input = { file, token: preview.token };
  const confirmed = await post(batch('confirm'), input);
  assert.equal(confirmed.mergeable, 2);
  assert.deepEqual(await post(batch('confirm'), input), confirmed);
  assert.deepEqual(
    (await call(batch('pending')))[0].entries.map(({ status }) => status),
    ['conflict', 'conflict', 'no_result', 'unmatched'],
  );
  const after = await call(directory('named'));
  assert.equal(after.owners.length, 2);
  assert.equal(after.owners[0].id, named.owners[0].id);
  assert.deepEqual(
    after.owners[0].channels.map(({ note }) => note),
    ['', '', '只收窗饰配件报价'],
  );
  assert.equal(after.owners[1].channels[0].value, 'https://www.linkedin.com/in/jordan-wells/');
  assert.equal((await call('real/general?local=1')).lead.email, 'info@plain.example.net');
  assert.equal((await call('real/named?local=1')).lead.email, 'alex@harbour.example.net');
  const repeated = await post(batch('preview'), { file });
  assert.equal(repeated.mergeable, 0);
  assert.equal(repeated.entries.filter(({ status }) => status === 'duplicate').length, 3);
  await post(batch('confirm'), { file, token: repeated.token });
  assert.deepEqual(await call(directory('named')), after);
  assert.equal((await call(batch('pending'))).length, 1);

  const subgroup = structuredClone(file.results[1]);
  subgroup.source_url = 'https://supplier.cove.example.net/contact';
  subgroup.channels[0].source_url = subgroup.source_url;
  assert.equal(
    (await post(batch('preview'), { file: { format: file.format, results: [subgroup] } }))
      .entries[0].status,
    'duplicate',
  );
  subgroup.source_url = 'https://cove.example.net.invalid.example.net/contact';
  subgroup.channels[0].source_url = subgroup.source_url;
  assert.equal(
    (await post(batch('preview'), { file: { format: file.format, results: [subgroup] } }))
      .entries[0].status,
    'insufficient_evidence',
  );
});

test('人工数据、批内争议、证据不足及过期预览分别处理，变更不部分写入', async (t) => {
  const { call, post } = await setup(t);
  const put = (revision, owner, status) =>
    call(directory('named'), { method: 'PUT', data: { revision, owner }, status });
  const seed = {
    kind: 'person',
    name: 'Alex Reeves',
    title: 'Procurement Manager',
    role: 'buyer',
    source_url: 'https://harbour.example.net/contact',
    quote: 'Alex Reeves — Procurement Manager',
    channels: [],
  };
  await put(0, seed, 400);
  const draft = {
    type: 'phone',
    value: '+61 2 9374 4000',
    purpose: 'unknown',
    note: '人工备注',
    source_url: 'https://harbour.example.net/showrooms',
    quote: 'Alex Reeves – +61 2 9374 4000',
  };
  await put(0, { ...seed, channels: [draft] }, 400);
  const saved = await call(directory('named'));
  assert.deepEqual(saved.owners, []);
  assert.equal(saved.revision, 0);
  const { format } = researchReturn();
  const file = { format, results: [newFacilitator] };
  const old = await post(batch('preview'), { file });
  const manual = await put(saved.revision, {
    ...seed,
    channels: [{ ...draft, purpose: 'procurement' }],
  });
  assert.equal(manual.owners[0].channels[0].exclusion, '');
  await post(batch('confirm'), { file, token: old.token }, 409);
  assert.deepEqual((await call(directory('named'))).owners, manual.owners);

  const wrongTitle = {
    ...researchReturn().results[2],
    title: 'Procurement Director',
    quote: 'Alex Reeves — Procurement Director',
  };
  const shared = {
    ...researchReturn().results[2],
    name: 'Bailey Brown',
    quote: 'Bailey Brown — Procurement Manager',
    channels: [
      {
        ...researchReturn().results[2].channels[0],
        quote: 'Bailey Brown — alex.suppliers@harbour.example.net',
      },
    ],
  };
  const disputed = await post(batch('preview'), {
    file: {
      format,
      results: [
        wrongTitle,
        shared,
        {
          ...newFacilitator,
          quote: 'Jordan Wells, Category Manager at a different company',
        },
        {
          ...newFacilitator,
          company_name: 'Another Blinds',
        },
      ],
    },
  });
  assert.equal(disputed.mergeable, 0);
  assert.deepEqual(
    disputed.entries.map(({ status }) => status),
    ['conflict', 'conflict', 'insufficient_evidence', 'conflict'],
  );
  assert.match(disputed.entries[0].reason, /同批渠道/);
  assert.match(disputed.entries[2].reason, /所属的客户公司/);
  assert.match(disputed.entries[3].reason, /公司匹配/);
  const titleOnly = await post(batch('preview'), { file: { format, results: [wrongTitle] } });
  assert.match(titleOnly.entries[0].reason, /岗位或职责冲突/);
  await post(batch('confirm'), { file: { format, results: [wrongTitle] }, token: titleOnly.token });
  assert.deepEqual(await call(directory('named')), manual);
});

test('手动 WhatsApp 与电话可共用号码，链接规范化后独立保存，人工核实不等于满足 AI 导出标准', async (t) => {
  const { call, exportCustomers } = await setup(t);
  const owner = { kind: 'person', name: 'Morgan Lee', role: 'unknown', title: 'Buyer' };
  const put = (value, status = 200) =>
    call(directory('named'), {
      method: 'PUT',
      status,
      data: {
        revision: 0,
        confirmed: true,
        owner: {
          ...owner,
          channels: [
            { type: 'phone', value: '+61 412 345 678', purpose: 'unknown' },
            { type: 'whatsapp', value, purpose: 'unknown' },
          ],
        },
      },
    });
  await put('https://other.example.org/61412345678', 400);
  await put('https://wa.me/123', 400);
  await put('wa.me/61412345678');
  const { owners } = await call(directory('named'));
  assert.deepEqual(
    owners[0].channels.map((channel) => channel.key),
    ['phone:+61412345678', 'whatsapp:+61412345678'],
  );
  assert.ok(owners[0].channels.every((channel) => channel.confirmed));
  const exported = await exportCustomers({ selection: 'selected', ids: ['named'] });
  assert.equal(exported.customers[0].verified_contacts.length, 0);
  assert.doesNotMatch(JSON.stringify(exported.return_schema), /whatsapp/);
});
