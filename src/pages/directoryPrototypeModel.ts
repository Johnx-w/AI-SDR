import { acquisitionMarkets } from '../domain/country-catalog.ts';
import { builtinProducts } from '../domain/acquisition-products.mjs';
export const markets: Record<string, string> = {
  worldwide: '所有国家',
  ...Object.fromEntries(acquisitionMarkets.map(({ value, label }) => [value, label.split('.')[0]])),
};
export const products: Record<string, string> = {
  all: '全部窗饰业务',
  ...Object.fromEntries(builtinProducts.map((p) => [p.value, p.label])),
  'curtain tracks': '窗帘轨道',
};
type Permission = 'pending' | 'approved';
export type DirectoryEntry = { name: string; website: string; role: string };
export type Directory = {
  id: string;
  sourceFile?: string;
  name: string;
  country: string;
  products: string[];
  permission: Permission;
  permission_reference: string;
  enabled: boolean;
  budget: number;
  entries: DirectoryEntry[];
};

export const sampleDirectories: Directory[] = [
  {
    id: 'au-window-demo',
    name: '澳洲窗饰供应商名录（演示）',
    country: 'Australia',
    products: ['roller blinds'],
    permission: 'approved',
    permission_reference: '合成样本授权',
    enabled: true,
    budget: 20,
    entries: [
      {
        name: 'Southern Shade Supply',
        website: 'https://southern-shade.example.org',
        role: 'retailer',
      },
    ],
  },
  {
    id: 'wsaa-example',
    name: 'WSAA（界面示例）',
    country: 'Australia',
    products: ['roller blinds'],
    permission: 'pending',
    permission_reference: '',
    enabled: false,
    budget: 20,
    entries: [],
  },
  {
    id: 'uk-interior-demo',
    name: '英国室内软装名录（演示）',
    country: 'United Kingdom',
    products: ['curtain tracks'],
    permission: 'approved',
    permission_reference: '合成样本授权',
    enabled: true,
    budget: 15,
    entries: [],
  },
];

export function eligibleDirectory(directory: Directory) {
  return (
    Boolean(directory.country) &&
    directory.products.length > 0 &&
    directory.enabled &&
    directory.permission === 'approved' &&
    Boolean(directory.permission_reference.trim())
  );
}

function csvRows(source: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index <= source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === undefined) throw new Error('CSV 中有未闭合的引号。');
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else field += char;
    } else if (char === ',' || char === '\r' || char === '\n' || char === undefined) {
      row.push(field.trim());
      field = '';
      closed = false;
      if (char !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (char === '\r' && source[index + 1] === '\n') index++;
      }
    } else if (char === '"' && !field && !closed) {
      quoted = true;
    } else if (char === '"' || closed) {
      throw new Error('CSV 引号格式有误。');
    } else field += char;
  }
  return rows;
}

function field(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function validateDirectory(input: unknown, customerFile = false): Directory {
  if (!input || typeof input !== 'object') throw new Error('名录条目格式不正确。');
  const value = input as Record<string, unknown>;
  const id = field(value.id);
  const name = Object.hasOwn(value, 'name') ? field(value.name) : id;
  const country = field(value.country);
  const selections = Array.isArray(value.products) ? value.products.map(field) : [];
  const permission = value.permission;
  const reference = field(value.permission_reference);
  const budget = value.budget;
  if (!/^[a-z0-9-]{1,60}$/.test(id))
    throw new Error('名录编号须使用 1–60 个小写字母、数字或连字符。');
  if (!name || name.length > 120) throw new Error('请输入 120 字以内的名录名称。');
  if (!customerFile && (!Object.hasOwn(markets, country) || country === 'worldwide'))
    throw new Error('请选择支持的单一市场。');
  if (
    (!customerFile && !selections.length) ||
    selections.some((item) => !Object.hasOwn(products, item) || item === 'all')
  )
    throw new Error('请选择至少一个受支持的产品。');
  if (permission !== 'pending' && permission !== 'approved')
    throw new Error('授权状态须为 pending 或 approved。');
  if (permission === 'approved' && !reference) throw new Error('确认授权时须填写授权依据。');
  if (typeof value.enabled !== 'boolean' || (value.enabled && permission !== 'approved'))
    throw new Error('只有授权已确认的名录可启用。');
  if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < 1 || budget > 200)
    throw new Error('每轮读取上限须为 1–200 的整数。');
  if (!Array.isArray(value.entries) || !value.entries.length)
    throw new Error('名录文件中至少需要一家客户。');
  const entries = value.entries.map((item, index) => {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const company = field(row.name);
    const website = field(row.website);
    const role = field(row.role);
    let url: URL | undefined;
    try {
      url = new URL(website);
    } catch {
      // Report the entry index below.
    }
    if (
      !company ||
      (!customerFile && !role) ||
      (website && (!url || url.protocol !== 'https:' || url.username || url.password))
    )
      throw new Error(
        '第 ' +
          (index + 1) +
          (customerFile
            ? ' 条客户须包含企业名称，所填官网须为有效的 HTTPS 官网。'
            : ' 条企业须填写名称、角色及有效的 HTTPS 官网（如有）。'),
      );
    return { name: company, website, role };
  });
  return {
    id,
    name,
    country: country as Directory['country'],
    products: [...new Set(selections)] as Directory['products'],
    permission,
    permission_reference: reference,
    enabled: value.enabled,
    budget,
    entries,
  };
}

const csvColumns = [
  'id',
  'name',
  'country',
  'products',
  'permission',
  'permission_reference',
  'enabled',
  'budget',
];
type FileIdentity = { id: string; name: string };
function customerDirectory(records: unknown[], file: FileIdentity): Directory {
  const entries = records.map((item) => {
    const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return {
      name: row.company ?? row.name ?? row['企业名称'] ?? row['公司名称'],
      website: row.website ?? row['独立官网'] ?? row['企业官网'] ?? row['官网'],
      role: row.role ?? row['经营角色'] ?? row['类型'],
    };
  });
  return validateDirectory(
    {
      ...file,
      country: '',
      products: [],
      permission: 'pending',
      permission_reference: '',
      enabled: false,
      budget: 20,
      entries,
    },
    true,
  );
}

export function parseDirectoryImport(
  fileName: string,
  source: string,
  existing: Directory[],
  rawFile?: FileIdentity,
) {
  const content = source.replace(/^\uFEFF/, '');
  let input: unknown[];
  if (/\.json$/i.test(fileName)) {
    const parsed = JSON.parse(content);
    const singleDirectory =
      !Array.isArray(parsed) &&
      parsed &&
      typeof parsed === 'object' &&
      'permission' in parsed &&
      'entries' in parsed;
    if (rawFile && !parsed?.sources && !singleDirectory) {
      const rows = Array.isArray(parsed) ? parsed : parsed?.entries;
      if (
        Array.isArray(rows) &&
        !rows.some(
          (row) => row && typeof row === 'object' && ('entries' in row || 'permission' in row),
        )
      )
        return [customerDirectory(rows, rawFile)];
    }
    input = singleDirectory ? [parsed] : Array.isArray(parsed) ? parsed : parsed?.sources;
    if (!Array.isArray(input)) throw new Error('JSON 须包含 sources 数组或直接使用名录数组。');
  } else if (/\.csv$/i.test(fileName)) {
    const [headers = [], ...rows] = csvRows(content);
    if (
      rawFile &&
      !headers.includes('permission') &&
      !headers.includes('permission_reference') &&
      !(headers.includes('id') && headers.includes('products')) &&
      headers.some((h) => ['company', 'name', '企业名称', '公司名称'].includes(h))
    ) {
      if (new Set(headers).size !== headers.length) throw new Error('CSV 表头不能重复。');
      return [
        customerDirectory(
          rows.map((row, index) => {
            if (row.length !== headers.length)
              throw new Error('CSV 第 ' + (index + 2) + ' 行列数不匹配。');
            return Object.fromEntries(headers.map((h, i) => [h, row[i]]));
          }),
          rawFile,
        ),
      ];
    }
    if (
      new Set(headers).size !== headers.length ||
      csvColumns.some((name) => !headers.includes(name))
    )
      throw new Error('CSV 表头须包含 ' + csvColumns.join('、') + '，每列仅出现一次。');
    const grouped = new Map<
      string,
      { data: Record<string, unknown>; record: string; entries: DirectoryEntry[] }
    >();
    rows.forEach((row, index) => {
      if (row.length !== headers.length)
        throw new Error('CSV 第 ' + (index + 2) + ' 条数据列数不匹配。');
      const item = Object.fromEntries(headers.map((name, column) => [name, row[column]]));
      if (item.enabled !== 'true' && item.enabled !== 'false')
        throw new Error('CSV 第 ' + (index + 2) + ' 条数据的 enabled 须为 true 或 false。');
      const record = JSON.stringify(csvColumns.map((name) => item[name]));
      const group = grouped.get(item.id) ?? {
        data: {
          ...item,
          products: item.products.split('|').map((value) => value.trim()),
          budget: Number(item.budget),
          enabled: item.enabled === 'true',
        },
        record,
        entries: [],
      };
      if (group.record !== record) throw new Error('CSV 名录 ' + item.id + ' 的设置不一致。');
      if (item.company || item.website || item.role)
        group.entries.push({ name: item.company, website: item.website ?? '', role: item.role });
      grouped.set(item.id, group);
    });
    input = [...grouped.values()].map(({ data, entries }) => ({ ...data, entries }));
  } else throw new Error('请选择 CSV 或 JSON 文件。');
  if (!input.length) throw new Error('文件中没有可导入的名录。');
  const ids = new Set(existing.map(({ id }) => id));
  return input.map((item, index) => {
    try {
      const directory = validateDirectory(item);
      if (ids.has(directory.id)) throw new Error('编号 ' + directory.id + ' 已存在。');
      ids.add(directory.id);
      return directory;
    } catch (error) {
      throw new Error(
        '第 ' +
          (index + 1) +
          ' 份名录 · ' +
          (error instanceof Error ? error.message : '格式有误。'),
      );
    }
  });
}

export async function readDirectoryFiles(files: File[], existing: Directory[]) {
  const added: Directory[] = [];
  const ids = new Set(existing.map((d) => d.id));
  for (const file of files) {
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('每个文件最大 4 MiB。');
      const content = await file.text();
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
      const id =
        'file-' +
        Array.from(new Uint8Array(digest).slice(0, 20), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join('');
      const name =
        file.name
          .replace(/\.(csv|json)$/i, '')
          .trim()
          .slice(0, 120) || file.name;
      const items = parseDirectoryImport(file.name, content, [], { id, name });
      for (const item of items) {
        if (ids.has(item.id))
          throw new Error(
            item.id === id
              ? '该客户文件已导入或在本批中重复。'
              : '名录编号 ' + item.id + ' 已存在。',
          );
        ids.add(item.id);
        added.push({ ...item, sourceFile: file.name });
      }
    } catch (error) {
      throw new Error(
        file.name +
          ' · ' +
          (error instanceof SyntaxError
            ? 'JSON 格式有误。'
            : error instanceof Error
              ? error.message
              : '无法读取文件。'),
      );
    }
  }
  return added;
}
