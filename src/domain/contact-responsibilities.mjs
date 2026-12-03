export const responsibilityGroups = {
  procurement: '采购',
  management: '管理层与办公室',
  marketing: '市场与品牌',
  sales: '销售与业务咨询',
  showroom: '门店与展厅',
  support: '客服与售后',
  operations: '物流与运营',
  general: '公司通用联系',
  unknown: '职责未标注',
};

// Only recognizable shared mailbox names qualify. Initials and personal addresses do not.
export function mailboxResponsibility(value) {
  const local = String(value || '')
    .toLowerCase()
    .split('@')[0];
  for (const [group, title, pattern] of [
    ['procurement', '采购邮箱', /^(?:procurement|purchasing|purchasing[-_.]?team|buying)$/],
    ['marketing', '市场邮箱', /^(?:marketing|media|press|pr)$/],
    [
      'sales',
      '销售邮箱',
      /^(?:sales|blindsales|export|trade|wholesale|quotes)(?:[_.-](?:team|office|au|nz|uk))?$/,
    ],
    ['support', '客服邮箱', /^(?:support|customer[-_.]?(?:care|service)|aftersales|warranty)$/],
    ['operations', '物流邮箱', /^(?:shipping|logistics|dispatch|forwarding|spedycja)$/],
    ['general', '通用邮箱', /^(?:info|contact|office|hello|enquir(?:y|ies)|inquir(?:y|ies))$/],
  ]) {
    if (pattern.test(local)) return { group, title, inferred: true };
  }
  return null;
}
