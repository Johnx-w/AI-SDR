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
