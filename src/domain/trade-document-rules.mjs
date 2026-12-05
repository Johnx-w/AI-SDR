export const documentTypes = {
  PI: '形式发票',
  CI: '商业发票',
  PO: '采购订单',
  CUSTOMS: '报关资料',
  PL: '装箱单',
  CONTRACT: '销售合同',
  QUOTATION: '报价单',
  COO: '原产地证',
  SHIPPING: '装运通知',
  MARKS: '运输唛头',
};

export const documentTitles = {
  PI: 'PROFORMA INVOICE',
  CI: 'COMMERCIAL INVOICE',
  PO: 'PURCHASE ORDER',
  CUSTOMS: 'CUSTOMS DECLARATION',
  PL: 'PACKING LIST',
  CONTRACT: 'SALES CONTRACT',
  QUOTATION: 'QUOTATION',
  COO: 'CERTIFICATE OF ORIGIN',
  SHIPPING: 'SHIPPING ADVICE',
  MARKS: 'SHIPPING MARKS',
};

export const documentStatuses = {
  draft: '草稿',
  pending_approval: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  exported: '已导出',
};

export const documentConversions = {
  QUOTATION: ['PI', 'CONTRACT'],
  PI: ['CI', 'PL', 'CONTRACT', 'CUSTOMS'],
  CI: ['PL', 'CUSTOMS', 'SHIPPING'],
  PO: [],
  CONTRACT: ['PI', 'CI'],
  PL: ['CI', 'CUSTOMS'],
  CUSTOMS: ['CI', 'PL'],
  COO: ['CUSTOMS'],
  SHIPPING: ['CI', 'CUSTOMS'],
  MARKS: [],
};

export const canEditDocument = (status) => ['draft', 'rejected'].includes(status);
export const canExportDocument = (status) => ['approved', 'exported'].includes(status);

export const documentAmount = (quantity, price) =>
  Math.round((quantity * price + Number.EPSILON) * 100) / 100;
export const documentTotal = (items) =>
  Math.round(
    items.reduce((amount, item) => amount + documentAmount(item.quantity, item.unitPrice), 0) * 100,
  ) / 100;
