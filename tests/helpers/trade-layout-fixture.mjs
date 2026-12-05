import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const badge = async (background, text) =>
  'data:image/png;base64,' +
  (
    await sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="156" height="62"><rect width="156" height="62" rx="9" fill="' +
          background +
          '"/><text x="78" y="39" font-family="Arial" font-weight="bold" font-size="24" text-anchor="middle" fill="#fff">' +
          text +
          '</text></svg>',
      ),
    )
      .png()
      .toBuffer()
  ).toString('base64');

export async function quoteInvoicePreviewSamples() {
  const [northLogo, northStamp, northSignature, southLogo] = await Promise.all([
    badge('#287149', 'HEARTH'),
    badge('#b43540', 'HX SEAL'),
    badge('#604496', 'HX SIGN'),
    badge('#1b6fa7', 'SEABREEZE'),
  ]);
  const north = {
    id: randomUUID(),
    name: 'Hearth Export',
    address: '27 Harbor Industrial Way, Ningbo',
    contact: 'Alex Chen',
    email: 'hearth@example.test',
    bankInfo: 'Fixture Bank\nBeneficiary: Hearth Export\nReference: HXE-112',
    letterhead: northLogo,
    stamp: northStamp,
    signature: northSignature,
  };
  const south = {
    id: randomUUID(),
    name: 'Seabreeze Export',
    address: '88 East Coast Industrial Drive, Qingdao',
    contact: 'Kai Lin',
    email: 'seabreeze@example.test',
    bankInfo: 'Fixture Export Bank\nBeneficiary: Seabreeze Export\nReference: SBX-204',
    letterhead: southLogo,
    stamp: '',
    signature: '',
  };
  const dates = { issueDate: '2026-12-05', validityDate: '2026-12-31' };
  const quote = {
    type: 'QUOTATION',
    title: 'Curtain Track Supply',
    number: 'PAPER-QUOTE-01',
    ...dates,
    buyer: 'North Curtain Group',
    buyerAddress: '12 Harbour Avenue, Sydney',
    buyerContact: 'Morgan Lee',
    currency: 'USD',
    incoterm: 'FOB Ningbo',
    paymentTerm: '30% deposit, 70% before shipment',
    shippingMethod: 'Ocean freight',
    portLoading: 'Ningbo',
    portDischarge: 'Sydney',
    notes: 'Lead time begins after confirmation of the order and finish.',
    sellerId: north.id,
    items: [
      {
        product: 'Aluminium curtain-track profile',
        model: 'HX-052',
        hsCode: '760429',
        quantity: 3,
        unit: 'PCS',
        unitPrice: 9.25,
      },
      {
        product: 'Ceiling bracket set',
        model: 'HX-BR-03',
        hsCode: '830241',
        quantity: 4,
        unit: 'SET',
        unitPrice: 14.5,
      },
    ],
  };
  const longModel =
    'WX-114-EXTENDED-WEATHER-SHIELD-PROFILE-WITH-REINFORCED-ALUMINIUM-MOUNTING-RAIL-096-AX';
  const longName =
    'Custom exterior roller blind enclosure with extended weatherproof fascia, reinforced structural rails and a high-capacity mounting plate for coastal installations and oversized external shading systems.';
  const pi = {
    type: 'PI',
    title: 'Coastal Shading Equipment',
    number: 'PAPER-PI-02',
    ...dates,
    buyer: 'South Drapery Labs',
    buyerAddress: '88 Bay Road, Melbourne',
    buyerContact: 'Sasha Li',
    currency: 'EUR',
    incoterm: 'FOB Qingdao',
    paymentTerm: '40% deposit, 60% upon dispatch',
    shippingMethod: 'Ocean freight',
    portLoading: 'Qingdao',
    portDischarge: 'Melbourne',
    notes: 'Schedule delivery with the receiving team in Melbourne.',
    sellerId: south.id,
    items: Array.from({ length: 34 }, (_, i) => ({
      product:
        i === 2 ? longName : 'Weatherproof roller assembly ' + String(i + 1).padStart(2, '0'),
      model: i === 2 ? longModel : 'SBE-' + String(i + 1).padStart(3, '0'),
      hsCode: '761699',
      quantity: i + 1,
      unit: 'PCS',
      unitPrice: 20.5,
    })),
  };
  return { north, south, quote, pi, quoteTotal: 85.75, piTotal: 12197.5 };
}
