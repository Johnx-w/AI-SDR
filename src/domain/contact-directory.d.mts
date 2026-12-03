export const contactPurposes: {
  procurement: string;
  supplier_partnership: string;
  product_category: string;
  business_partnership: string;
  sales: string;
  customer_service: string;
  general: string;
  other: string;
  unknown: string;
};
export const contactRoles: { buyer: string; facilitator: string; unknown: string };
export const channelTypes: { email: string; phone: string; linkedin: string; whatsapp: string };
export const contactHandoffFormat: string;
export const contactHandoff: string;
export const contactReturnSchema: Record<string, unknown>;
export function contactReturnExample(customer?: {
  customer_id?: string;
  company_name?: string;
  company_website?: string;
}): { format: string; results: Record<string, unknown>[] };
