import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preview } from 'vite';

const project = new URL('../', import.meta.url);
const checkedAt = '2026-12-02T02:15:00Z';
const recordsScope = '澳大利亚、加拿大 · 2025–2026 年';
const serviceName = 'Atlantic Trade Index';
const assets = {
  honeycomb: '6e133d66f4dbf291.webp',
};

function fixture(origin, id, name, opts = {}) {
  const website = origin.replace('127.0.0.1', id + '.localhost') + '/fixture-website/';
  const sourceUrl = website + 'window-coverings';
  const directions = [
    opts.primary ?? 'materials',
    opts.primary === 'finished' ? 'materials' : 'finished',
  ];
  const roles = {
    manufacturer: '生产、按尺寸定制',
    distributor: '经销、按尺寸定制',
    installer: '上门量尺及安装',
  };
  const type = opts.type ?? 'distributor';
  const statement = roles[type];
  const manufacture = type === 'manufacturer';
  const grade = opts.grade ?? 'B';
  const operatingQuote = manufacture
    ? 'We make roller blinds in our own workshop.'
    : 'We sell made-to-measure roller blinds.';
  const catalog = [
    { name: '卷帘', title: 'Roller blinds', services: ['按尺寸定制'] },
    { name: '斑马帘', title: 'Zebra blinds', services: [] },
    { name: '蜂巢帘', title: 'Honeycomb shades', image: 'honeycomb', services: [] },
  ];
  if (opts.extraCatalog) {
    for (const [name, title] of [
      ['罗马帘', 'Roman blinds'],
      ['垂直帘', 'Vertical blinds'],
      ['木百叶', 'Wood blinds'],
      ['遮阳篷', 'Awnings'],
      ['百褶帘', 'Pleated blinds'],
    ])
      catalog.push({ name, title, services: [] });
  }
  const catalogProducts = opts.noImages
    ? catalog.map((item) => ({ ...item, image: undefined }))
    : catalog;
  const opportunities = directions.map((direction) => {
    const materials = direction === 'materials';
    const product = materials ? '卷帘面料' : '卷帘';
    const operatingRole = {
      kind: 'specialist_supply',
      value: manufacture ? '设有自有卷帘加工车间' : '经销定制卷帘',
      quote:
        opts.quoteKind === 'none'
          ? ''
          : opts.quoteKind === 'titles'
            ? 'Products and Services for Residential and Commercial Clients'
            : operatingQuote,
      source_url: opts.quoteKind === 'none' ? '' : sourceUrl,
    };
    const productFact = {
      kind: 'core_product',
      value: '提供按尺寸定制的卷帘',
      quote: opts.quoteKind === 'none' ? '' : 'Roller blinds',
      source_url: opts.quoteKind === 'none' ? '' : sourceUrl,
    };
    return {
      direction,
      product,
      grade: direction === directions[0] ? grade : 'B',
      status: '可开发',
      matchLevel: direction === directions[0] ? '高匹配' : '中匹配',
      ...(materials
        ? { relationship: 'potential_input', basisProduct: '卷帘', targetProduct: product }
        : {}),
      facts: [productFact, operatingRole],
      dimensions: {
        P: { score: 4, maximum: 4, facts: [productFact] },
        R: { score: 3, maximum: 4, facts: [operatingRole] },
      },
    };
  });
  return {
    id,
    name,
    domain: new URL(website).host,
    market: opts.country ?? 'Australia',
    type,
    product: catalog.map(({ name }) => name).join('\n'),
    grade,
    score: grade === 'A' ? 8 : 7,
    match: '相关产品',
    ratingReason: manufacture ? '经营定制卷帘并设有自有加工车间' : '官网列有定制卷帘',
    status: '待开发',
    region: opts.country === 'Canada' ? '安大略省' : '新南威尔士州',
    city: opts.city ?? 'Sydney',
    address: opts.city ?? 'Sydney',
    serviceAreas: opts.country === 'Canada' ? '大多伦多地区' : '大悉尼地区',
    audience: '住宅与商业客户',
    evidence: '面向住宅与商业客户提供窗饰。业务包括' + statement + '。',
    industryProfile: '提供产品选型咨询和售后服务。',
    contact: '',
    email: name.toLowerCase().split(' ')[0] + '@example.invalid',
    phone: '',
    website,
    source: '关键词搜索',
    facts: (opts.sparseArchive ? [] : catalog).map(({ name, title }) => ({
      field: 'products',
      value: name,
      quote: title,
      source_url: sourceUrl,
    })),
    contactEvidence: [],
    contactResponsibilitiesLoaded: true,
    websiteProductEvidence: [
      {
        sourceUrl,
        summary: '官网提供按尺寸定制的卷帘，并展示斑马帘。',
        quotes: [...catalog.map(({ title }) => title), ...(manufacture ? [operatingQuote] : [])],
        images: catalogProducts.flatMap(({ name, image }) =>
          image ? [{ url: origin + '/fixture-image/' + image, caption: name, sourceUrl }] : [],
        ),
        products: catalogProducts.map(({ name, image, services }) => ({
          name,
          services,
          ...(image ? { imageUrl: origin + '/fixture-image/' + image } : {}),
        })),
      },
    ],
    assessment: {
      ...opportunities[0],
      id: 'assessment-' + id,
      ruleVersion: 'acquisition-v5.0',
      score: grade === 'A' ? 8 : 7,
      complete: true,
      evaluatedAt: checkedAt,
      opportunities,
    },
    tradeRecords: opts.tradeRecords,
    createdAt: Date.parse(checkedAt),
    updatedAt: checkedAt,
    fields: opts.sparseArchive
      ? {}
      : {
          公司名称: name,
          国家: opts.country ?? 'Australia',
          详细地址: opts.city ?? 'Sydney',
          官网: website,
          客户类型: type,
          服务客群: '住宅与商业客户',
          开发状态: '待开发',
          发现来源: '关键词搜索',
          来源链接: sourceUrl,
          最近研究时间: String(Date.parse(checkedAt)),
          企业经营产品: catalog.map(({ title }) => title).join('\n'),
          详细电话: '',
        },
  };
}

function datasets(origin) {
  const history = (status, details) => ({ status, checkedAt, scope: recordsScope, ...details });
  return [
    fixture(origin, 'harbor-window', 'Harbor Window Works', {
      type: 'manufacturer',
      grade: 'A',
      extraCatalog: true,
      tradeRecords: history('matched', {
        records: [
          {
            id: 'NSW-8046',
            date: '2026-09-18',
            description: 'POLYESTER FABRIC FOR ROLLER BLINDS',
            company: 'Harbor Window Works Pty Ltd',
            role: '收货人',
            source: serviceName,
            direction: 'materials',
            product: '卷帘面料',
          },
          {
            id: 'NSW-6290',
            date: '2026-06-10',
            description: 'VERTICAL BLIND SAMPLE SWATCHES',
            company: 'Harbor Window Works Pty Ltd',
            role: '收货人',
            source: serviceName,
            direction: 'samples',
            product: '垂直帘样本',
          },
        ],
      }),
    }),
    fixture(origin, 'linden-shade', 'Linden Shade Supply', {
      primary: 'finished',
      country: 'Canada',
      city: 'Toronto',
      tradeRecords: history('matched', {
        records: [
          {
            id: 'TOR-4325',
            date: '2026-10-08',
            description: 'ASSEMBLED MANUAL ROLLER BLINDS',
            company: 'Linden Shade Supply Ltd',
            role: '收货人',
            source: serviceName,
            direction: 'finished',
            product: '卷帘',
          },
        ],
      }),
    }),
    fixture(origin, 'westhaven-blinds', 'Westhaven Blinds', {
      noImages: true,
      quoteKind: 'titles',
    }),
    fixture(origin, 'cedar-measure', 'Cedar Measure & Fit', {
      noImages: true,
      tradeRecords: history('no_match'),
    }),
    fixture(origin, 'northpoint-window', 'Northpoint Window Systems', {
      tradeRecords: history('failed', { error: '服务商响应超时' }),
    }),
    fixture(origin, 'alder-screen', 'Alder Screen Company', {
      tradeRecords: history('review', {
        records: [
          {
            id: 'ON-5231',
            date: '2026-07-15',
            description: 'WOVEN BLACKOUT FABRIC',
            company: 'Alder Screen Logistics',
            role: '收货人',
            source: serviceName,
            direction: 'materials',
            product: '卷帘面料',
          },
        ],
      }),
    }),
    fixture(origin, 'beacon-window', 'Beacon Window Retail', {
      sparseArchive: true,
      quoteKind: 'none',
      tradeRecords: { status: 'not_queried' },
    }),
  ];
}

export async function startCustomerProfileAcceptance(port = 5288) {
  let recovered = false;
  const server = await preview({
    root: fileURLToPath(project),
    preview: { host: '127.0.0.1', port, strictPort: true },
    plugins: [
      {
        name: 'customer-profile-acceptance',
        configurePreviewServer({ middlewares }) {
          middlewares.use(async (req, res, next) => {
            const base = 'http://127.0.0.1:' + req.socket.localPort;
            const url = new URL(req.url, base);
            const { pathname } = url;
            const send = (body, status = 200, type = 'application/json; charset=utf-8') => {
              res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
              res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
            };
            if (pathname.startsWith('/fixture-image/')) {
              const asset = assets[pathname.split('/').pop()];
              if (!asset) return send({ error: '图片不存在' }, 404);
              try {
                return send(
                  await readFile(new URL('src/components/price-catalog/images/' + asset, project)),
                  200,
                  'image/webp',
                );
              } catch (error) {
                return next(error);
              }
            }
            const leads = datasets(base);
            if (pathname.startsWith('/fixture-website/')) {
              const id = (req.headers.host || '').split('.')[0];
              const lead = leads.find((lead) => lead.id === id);
              if (!lead) return send({ error: '未找到官网示例' }, 404);
              return send(
                '<!doctype html><html lang="en"><meta charset="utf-8"><title>' +
                  lead.name.replaceAll('&', '&amp;') +
                  '</title><h1>Window coverings</h1><p>' +
                  lead.websiteProductEvidence[0].quotes.join(' · ') +
                  '</p><p>' +
                  lead.assessment.facts[1].quote +
                  '</p>',
                200,
                'text/html; charset=utf-8',
              );
            }
            if (!pathname.startsWith('/api/')) return next();
            const meta = {
              source: 'sqlite',
              scope: 'customer-profile-acceptance',
              total: leads.length,
              syncedAt: checkedAt,
              sync: { refreshing: false, revision: 1 },
            };
            const restored = { status: 'no_match', checkedAt, scope: recordsScope };
            if (
              req.method === 'POST' &&
              pathname === '/api/v1/leads/real/northpoint-window/trade-records/retry'
            ) {
              recovered = true;
              return send({ ...meta, leadId: 'northpoint-window', tradeRecords: restored });
            }
            if (req.method !== 'GET') return send({ error: '本地验收数据为只读' }, 405);
            if (pathname === '/api/v1/overview' && url.searchParams.get('summary') === 'reminders')
              return send({ count: 0 });
            const detail = /^\/api\/v1\/leads\/real\/([a-z-]+)(\/branding)?$/.exec(pathname);
            if (!detail) return send({ error: '此接口不在客户画像验收范围内' }, 404);
            if (detail[2]) return send({ candidates: [] });
            if (detail[1] === 'list') {
              const q = url.searchParams.get('q')?.toLowerCase().trim();
              const visible = q
                ? leads.filter(({ name }) => name.toLowerCase().includes(q))
                : leads;
              return send({
                ...meta,
                filteredTotal: visible.length,
                page: 1,
                facets: {
                  grades: { A: 1, B: 6 },
                  markets: ['Australia', 'Canada'],
                  statuses: ['待开发'],
                },
                leads: visible.map(
                  ({
                    id,
                    name,
                    grade,
                    score,
                    type,
                    product,
                    region,
                    domain,
                    market,
                    status,
                    city,
                    email,
                    website,
                    source,
                    createdAt,
                    updatedAt,
                  }) => ({
                    id,
                    name,
                    grade,
                    score,
                    type,
                    product,
                    domain,
                    market,
                    status,
                    city,
                    email,
                    website,
                    source,
                    createdAt,
                    updatedAt,
                    regionLabel: region,
                    version: 'v1',
                    ratingSummary: '查看评级依据',
                    contactSummary: { label: email, detail: email },
                  }),
                ),
              });
            }
            const lead = leads.find(({ id }) => id === detail[1]);
            if (!lead) return send({ error: '客户不存在' }, 404);
            if (lead.id === 'northpoint-window' && recovered) lead.tradeRecords = restored;
            return send({ ...meta, lead, version: 'v1' });
          });
        },
      },
    ],
  });
  return {
    url: `http://127.0.0.1:${server.httpServer.address().port}`,
    close: () => server.close(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await startCustomerProfileAcceptance(Number(process.argv[2] || 5288));
  console.log('客户画像本地验收入口 ' + server.url + '/leads');
}
