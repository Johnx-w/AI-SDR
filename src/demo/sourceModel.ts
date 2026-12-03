export const labels = { web: '官网', customs: '海关记录', fair: '展会名录', directory: '行业名录' };
export type Source = keyof typeof labels;
export type DirectorySource = 'fair' | 'directory';
export type Entry = {
  name: string;
  country: string;
  product: string;
  role: string;
  website: string;
  source: Source;
  origin: string;
  period: string;
  record: string;
  exporter?: string;
  date?: string;
  file?: string;
};
export type Query = {
  mode: 'product' | 'exporter';
  term: string;
  start: string;
  end: string;
  country: string;
  products: string[];
  page: number;
  pageSize: number;
};
export type Config = {
  sources: Source[];
  query: Omit<Query, 'country' | 'products' | 'page' | 'pageSize'>;
  fair: Entry[];
  directory: Entry[];
};
export const defaultConfig: Config = {
  sources: ['web'],
  query: { mode: 'product', term: '', start: '', end: '' },
  fair: [],
  directory: [],
};
const web: Entry = {
  name: 'Aster Drapery Supply',
  country: 'United States',
  product: '遮光窗帘 · 布艺帘 · blackout curtains',
  role: '窗帘成品批发商',
  website: 'https://aster.example',
  source: 'web',
  origin: '官网产品目录',
  period: '',
  record: 'aster/catalog',
};
export const shipments: Entry[] = [
  {
    ...web,
    website: '',
    source: 'customs',
    origin: '样例提单',
    record: 'BL-260918',
    date: '2026-09-18',
    exporter: 'Lumen Textile',
  },
  {
    ...web,
    website: '',
    source: 'customs',
    origin: '样例提单',
    record: 'BL-260604',
    date: '2026-06-04',
    exporter: 'Lumen Textile',
  },
  {
    ...web,
    website: '',
    name: 'Estuary Freight',
    role: '代收货代',
    source: 'customs',
    origin: '样例提单',
    record: 'BL-260322',
    date: '2026-03-22',
    exporter: 'Harbor Loom',
  },
];
export type Company = {
  id: string;
  name: string;
  country: string;
  website: string;
  entries: Entry[];
};
export type Hit = {
  id: string;
  name: string;
  sources: Source[];
  state: '新增' | '更新' | '已收录';
};
export type Run = {
  id: string;
  title: string;
  time: string;
  sources: Source[];
  hits: Hit[];
  issues: { name: string; reason: string; source: Source; pending: boolean }[];
};
export type Store = { companies: Company[]; runs: Run[] };
const baseline: Entry = {
  ...web,
  name: 'Cedar Contract Drapery',
  website: 'https://cedar.example',
  role: '工程窗帘批发商',
  product: '酒店工程窗帘',
  record: 'cedar/trade',
};
export function initialStore(): Store {
  return {
    companies: [
      {
        id: 'demo-cedar',
        name: baseline.name,
        country: baseline.country,
        website: baseline.website,
        entries: [baseline],
      },
    ],
    runs: [],
  };
}
const storageKey = 'shadeflow:local-source-preview:v1';
export function readStore(): Store {
  const json = localStorage.getItem(storageKey);
  return json ? JSON.parse(json) : initialStore();
}
export function saveStore(state: Store) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}
function norm(s: string) {
  return s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}
function domain(s: string) {
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
export function inScope(e: Entry, country: string, products: string[]) {
  return (
    (country === 'worldwide' || norm(e.country) === norm(country)) &&
    (!products.length || products.some((p) => norm(e.product).includes(norm(p))))
  );
}
export async function queryCustoms(q: Query) {
  if (!q.term.trim()) throw Error('请输入查询词');
  if (q.start && q.end && q.start > q.end) throw Error('结束日期须晚于或等于开始日期');
  const all = shipments.filter(
    (e) =>
      inScope(e, q.country, q.products) &&
      norm(q.mode === 'product' ? e.product : e.exporter || '').includes(norm(q.term)) &&
      (!q.start || e.date! >= q.start) &&
      (!q.end || e.date! <= q.end),
  );
  const offset = (q.page - 1) * q.pageSize;
  return { total: all.length, rows: all.slice(offset, offset + q.pageSize) };
}
export function qualify(e: Entry) {
  if (/货代|freight forward|forwarding agent/i.test(e.role)) return '待核验 · 收货方为代收货代';
  if (
    /配件|挂钩|窗帘杆|hardware|curtain rods?|hooks?/i.test(e.product) &&
    !/成品|半成品|遮光窗帘|blackout curtains/i.test(e.product)
  )
    return '排除 · 仅有配件业务';
  if (
    !/窗帘|布艺帘|纱帘|curtain|drapery/i.test(e.product) ||
    !/批发|经销|分销|工程供货|面向企业|B2B|wholesale|distribut|trade supplier/i.test(
      e.role + ' ' + e.product,
    )
  )
    return '待核验 · 缺少主营窗帘及企业供货依据';
  return '';
}
function evidenceKey(e: Entry) {
  return e.source === 'customs'
    ? JSON.stringify([e.source, e.origin, e.record])
    : JSON.stringify([
        e.source,
        norm(e.name),
        norm(e.country),
        norm(e.origin),
        e.period,
        e.product,
        e.role,
        e.website,
      ]);
}
export async function runTask(
  previous: Store,
  config: Config,
  country: string,
  products: string[],
  title: string,
  target: number,
) {
  const state: Store = structuredClone(previous);
  const run: Run = {
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    title,
    sources: [...config.sources],
    hits: [],
    issues: [],
  };
  const inputs: Entry[] = [];
  if (config.sources.includes('web')) inputs.push(web);
  if (config.sources.includes('customs')) {
    let page = 1;
    for (;;) {
      const response = await queryCustoms({
        ...config.query,
        country,
        products,
        page,
        pageSize: 50,
      });
      inputs.push(...response.rows);
      if (page * 50 >= response.total) break;
      page++;
    }
  }
  for (const source of ['fair', 'directory'] as const)
    if (config.sources.includes(source)) inputs.push(...config[source]);
  const before = new Set(previous.companies.map((c) => c.id));
  for (const e of inputs) {
    if (!inScope(e, country, products)) continue;
    const issue = (reason: string) => {
      if (
        !run.issues.some((i) => i.name === e.name && i.source === e.source && i.reason === reason)
      )
        run.issues.push({
          name: e.name,
          source: e.source,
          reason,
          pending: reason.startsWith('待核验'),
        });
    };
    const reason = qualify(e);
    if (reason) {
      issue(reason);
      continue;
    }
    const host = domain(e.website),
      similar = state.companies.filter((c) => norm(c.name) === norm(e.name));
    const matches = state.companies.filter(
      (c) =>
        (host && domain(c.website) === host) ||
        (norm(c.name) === norm(e.name) && !!e.country && norm(c.country) === norm(e.country)),
    );
    if (
      matches.length > 1 ||
      (!matches.length && similar.length && !e.country) ||
      (matches[0]?.website && host && domain(matches[0].website) !== host)
    ) {
      issue('待核验 · 同名企业的身份信息不一致');
      continue;
    }
    let company = matches[0];
    if (!company) {
      if (run.hits.filter((h) => h.state === '新增').length >= target) continue;
      company = {
        id: 'demo-' + crypto.randomUUID(),
        name: e.name,
        country: e.country,
        website: e.website,
        entries: [],
      };
      state.companies.push(company);
    }
    const added = !company.entries.some((r) => evidenceKey(r) === evidenceKey(e));
    if (added) company.entries.push(e);
    if (!company.website) company.website = e.website;
    let hit = run.hits.find((h) => h.id === company.id);
    if (!hit) {
      hit = {
        id: company.id,
        name: company.name,
        sources: [],
        state: before.has(company.id) ? '已收录' : '新增',
      };
      run.hits.push(hit);
    }
    if (hit.state === '已收录' && added) hit.state = '更新';
    if (!hit.sources.includes(e.source)) hit.sources.push(e.source);
  }
  state.runs.unshift(run);
  return state;
}
