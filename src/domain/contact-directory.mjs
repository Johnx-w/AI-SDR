export const contactPurposes = {
  procurement: '采购',
  supplier_partnership: '供应商合作',
  product_category: '产品与品类',
  business_partnership: '业务接洽',
  sales: '销售',
  customer_service: '客服与售后',
  general: '通用咨询',
  other: '其他',
  unknown: '用途待确认',
};

export const contactRoles = {
  buyer: '采购决策',
  facilitator: '接洽推动',
  unknown: '角色待确认',
};

const researchChannels = { email: '邮箱', phone: '电话', linkedin: 'LinkedIn 个人主页' };
export const channelTypes = { ...researchChannels, whatsapp: 'WhatsApp' };

export const contactHandoffFormat = 'customer-contact-research.v1';

export const contactHandoff = `根据我提供的客户库 JSON 搜索公开的职业信息，按 return_schema 和 return_example 输出一个 UTF-8 JSON 文件。
保留每家公司的 customer_id、company_name、company_website 原值，不要根据相似名称合并不同企业。
先找一位可判断采购或供应商合作的人（采购、供应链负责人或老板），再找一位能推动接洽的人（品类、产品或业务负责人）。只找到一位就返回一位，给同一个人选择最合适的一个角色。找不到人时，可返回官网明确负责采购或供应商合作的部门。
每位具名联系人都要有姓名、当前公司和岗位的公开任职依据，以及至少一条有归属证据的工作邮箱、业务电话或 LinkedIn 个人主页。仅能核实 LinkedIn 个人主页时使用 linkedin 类型。部门证明和渠道都须来自该公司官网。
为身份和每条渠道分别提供可打开的来源链接与可核对的依据摘录。不要从邮箱规则推测邮箱，不要把总机或通用邮箱归给个人或部门，不要收录无关渠道，也不要发消息。渠道用途和角色用字段说明里的值。
每家公司返回至少一个 results 条目。找不到填 no_result，证据不足填 insufficient_evidence 并说明缺少什么，有已知来源时附上。只返回 JSON，联系由我发起。`;

export const contactReturnSchema = {
  format: contactHandoffFormat,
  results: {
    customer_id: '导出原值，必填',
    company_name: '导出原值，必填',
    company_website: '导出原值，必填',
    status: ['found', 'no_result', 'insufficient_evidence'],
    kind: ['person', 'department'],
    name: '姓名或部门名称',
    title: '本人当前岗位。部门填官网标注的职责',
    department: '所属部门（可选）',
    role: ['buyer', 'facilitator'],
    source_url: '证明任职或部门职责的链接',
    quote: '身份或职责的简短依据摘录',
    channels: {
      type: Object.keys(researchChannels),
      value: '工作邮箱、业务电话或 LinkedIn 个人主页',
      purpose: contactPurposes,
      source_url: '证明此渠道归属的链接',
      quote: '渠道归属的简短依据摘录',
      note: '备注（可选）',
    },
    note: '查无结果或证据不足的原因（适用于对应状态）',
  },
};

export function contactReturnExample(customer = {}) {
  return {
    format: contactHandoffFormat,
    results: [
      {
        customer_id: customer.customer_id || 'example_customer_id',
        company_name: customer.company_name || '示例窗饰公司',
        company_website: customer.company_website || 'https://example.com/',
        status: 'found',
        kind: 'person',
        name: 'Alex Sample',
        title: 'Procurement Manager',
        department: 'Procurement',
        role: 'buyer',
        source_url: 'https://example.com/team',
        quote: 'Alex Sample — Procurement Manager',
        channels: [
          {
            type: 'email',
            value: 'alex.sample@example.com',
            purpose: 'supplier_partnership',
            note: '只收窗饰配件报价',
            source_url: 'https://example.com/team',
            quote: 'Alex Sample: alex.sample@example.com',
          },
        ],
      },
    ],
  };
}
