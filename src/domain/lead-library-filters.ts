import { countryFor } from './country-catalog.ts';
export const developmentStatuses = ['待开发', '已联系', '已回复', '跟进中', '已成交', '停止开发'];

export const marketLabel = (value?: string | null) => countryFor(value)?.zh || '待核实';

export const customerCountryLabel = (lead: { customerCountry?: string | null; market: string }) =>
  countryFor(lead.customerCountry ?? lead.market)?.zh || '待确定';

export const leadProductCategoryLabels = {
  plantation: 'Plantation Shutters（透气窗）',
  venetian: 'Venetian Blinds（百叶窗）',
  outdoor: 'Outdoor Shading（户外遮阳）',
  indoor: 'Indoor Window Coverings（室内成品帘）',
  materials: 'Fabrics & Components（面料与配件）',
};

// shortcut: 按现有产品名称关键词归类，出现未识别的新别名时补充规则。
const productGroups: [string, RegExp][] = [
  [
    leadProductCategoryLabels.materials,
    /\bfabrics?\b(?!\s+(?:curtains?|drapes?|drapery)\b)|\b(?:components?|parts?|motors?|profiles?|extrusions?|hardware|samples?|displays?)\b|面料|配件|零件|电机|型材|样本|样册|展示/i,
  ],
  [
    leadProductCategoryLabels.outdoor,
    /\bzip(?:[\s-]?(?:track|screen)s?|trak)?\b|\bscreens?\b|\b(?:outdoor|exterior|external)\s+(?:(?:\w+)[\s-]+){0,3}(?:blinds?|shades?|shutters?)\b|\broller\s+shutters?\b|\bawnings?\b|\bpergolas?\b|\bshade\s+sails?\b|防风帘|拉链帘|纱网|纱窗|户外|室外|卷闸|遮阳篷|遮阳棚|窗篷|天幕|廊架|凉亭|遮阳帆/i,
  ],
  [leadProductCategoryLabels.plantation, /\bshutters?\b|透气窗|种植园百叶/i],
  [
    leadProductCategoryLabels.venetian,
    /\b(?:venetian|horizontal)\s+blinds?\b|\b(?:wood(?:en)?|faux[\s-]wood|alumin(?:um|ium)|pvc|ps)\s+blinds?\b|百叶窗|百叶帘|横百叶/i,
  ],
  [
    leadProductCategoryLabels.indoor,
    /\bblinds?\b|\bshades?\b|\bcurtains?\b|\bdrap(?:es?|ery)\b|室内成品帘|卷帘|蜂巢帘|罗马帘|斑马帘|竹木帘|百褶帘|香格里拉帘|布艺帘|布帘|纱帘|梦幻帘|垂直帘|推拉板帘|天窗帘/i,
  ],
];

export function leadProductCategories(value: string): string[] {
  return [
    ...new Set(
      value.split(/[\n;；,，、]|\s+(?:and|&|\+|\/)\s+/i).flatMap((item) => {
        const group = productGroups.find(([, pattern]) => pattern.test(item));
        return group ? [group[0]] : [];
      }),
    ),
  ];
}
export const leadTypeNames: Record<string, string> = {
  supplier: '专业供应商',
  importer: '进口商',
  trader: '贸易商',
  brand: '品牌商',
  installer: '安装服务商',
  distributor: '批发／经销商',
  wholesaler: '批发商',
  retailer: '零售商',
  contractor: '工程承包商',
  manufacturer: '制造商',
  service_provider: '服务商',
  unknown: '待核实',
};
