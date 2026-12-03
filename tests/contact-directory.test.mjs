import test from 'node:test';
import assert from 'node:assert/strict';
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
  return {
    call,
    reads: fixture.reads,
    post: (path, data, status) => call(path, { method: 'POST', data, status }),
  };
}

test('官网复核、筛选导出和确认回填区分具名采购、对口部门与通用渠道', async (t) => {
  const { call, reads, post } = await setup(t);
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
  assert.equal(
    named.review.entries.find(({ value }) => value === '+61 290002000')?.exclusion,
    '官网通用入口',
  );
  assert.equal(department.owners[0]?.name, 'Supplier Partnerships Team');
  assert.equal(department.owners[0].channels[0].purpose, 'supplier_partnership');
  assert.equal(general.owners.length, 0);
  assert.equal(general.review.entries[0]?.value, 'info@plain.example.net');
  assert.equal(general.review.entries[0]?.source_url, 'https://plain.example.net/contact');
  assert.match(general.review.entries[0]?.exclusion, /通用/);
  assert.equal(reads.filter((url) => url.startsWith('https://harbour.example.net')).length, 3);
  assert.ok(
    reads.indexOf('https://harbour.example.net/') <
      reads.indexOf('https://harbour.example.net/contact'),
  );

  const small = await post(batch('export'), { market: '澳大利亚', limit: 1 });
  assert.equal(small.customers.length, 1);
  const filtered = await post(batch('export'), { market: '澳大利亚', limit: 10 });
  assert.deepEqual(filtered.customers.map(({ customer_id }) => customer_id).sort(), [
    'department',
    'named',
  ]);
  assert.ok(
    filtered.customers.every(
      ({ products, company_website }) => products === 'Roller Blinds(卷帘)' && company_website,
    ),
  );
  const selected = await post(batch('export'), {
    market: '澳大利亚',
    ids: ['named', 'general'],
    limit: 2,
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
  const seed = await put(0, {
    kind: 'person',
    name: 'Alex Reeves',
    title: 'Procurement Manager',
    role: 'buyer',
    source_url: 'https://harbour.example.net/contact',
    quote: 'Alex Reeves — Procurement Manager',
    channels: [],
  });
  const draft = {
    type: 'phone',
    value: '+61 2 9374 4000',
    purpose: 'unknown',
    note: '人工备注',
    source_url: 'https://harbour.example.net/showrooms',
    quote: 'Alex Reeves – +61 2 9374 4000',
  };
  const saved = await put(seed.revision, { ...seed.owners[0], channels: [draft] });
  assert.equal(saved.owners[0].channels[0].exclusion, '渠道用途待确认');
  assert.equal(saved.owners[0].id, seed.owners[0].id);
  const { format } = researchReturn();
  const file = { format, results: [newFacilitator] };
  const old = await post(batch('preview'), { file });
  const manual = await put(saved.revision, {
    ...saved.owners[0],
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

test('手动 WhatsApp 与电话可共用号码，链接规范化后独立保存，未核实渠道不进入 AI 导出', async (t) => {
  const { call, post } = await setup(t);
  const owner = { kind: 'person', name: 'Morgan Lee', role: 'unknown', title: 'Buyer' };
  const put = (value, status = 200) =>
    call(directory('named'), {
      method: 'PUT',
      status,
      data: {
        revision: 0,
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
  assert.match(owners[0].channels[1].exclusion, /待核实/);
  const exported = await post(batch('export'), { ids: ['named'], limit: 1 });
  assert.equal(exported.customers[0].verified_contacts.length, 0);
  assert.doesNotMatch(JSON.stringify(exported.return_schema), /whatsapp/);
});
