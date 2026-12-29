import { writeZip } from '../shopify/zip.ts';
import type { Order, OrderItem, ShippingAddress } from './db.ts';

/**
 * PayPal original-order-info Excel export.
 * Sheet 交易信息: rows 1-5 are header/instructions (kept), data starts at
 * row 6, column B. One row per order, keyed by the PayPal transaction id
 * (provider_payment_id for PayPal orders), with product + logistics info.
 * Pure module: rows in, xlsx bytes out (STORE zip, inline strings).
 */
export const PAYPAL_EXPORT_HEADERS = [
  '原始订单交易号', '订单日期', '币种', '订单金额', '商品数量', '订单描述',
  '物流公司代码', '物流单号', '发货日期', '收货国家', '收货城市', '收货地址',
] as const;

export type PaypalExportRow = (string | number)[];

const dateOnly = (iso: string | null): string =>
  iso ? iso.slice(0, 10).replace(/-/g, '/') : '';

export function paypalExportRow(order: Order, items: OrderItem[]): PaypalExportRow {
  let addr: ShippingAddress | null = null;
  try { addr = order.ship_address ? JSON.parse(order.ship_address) : null; } catch { addr = null; }
  const address = [addr?.line1, addr?.line2, addr?.state, addr?.postal]
    .filter(Boolean).join(' ');
  return [
    order.payment_method === 'paypal' ? (order.provider_payment_id ?? '') : '',
    dateOnly(order.created_at),
    order.currency.toUpperCase(),
    Number((order.amount_total_cents / 100).toFixed(2)),
    items.reduce((n, i) => n + i.quantity, 0),
    items.map((i) => i.name).join(','),
    order.tracking_carrier ?? '',
    order.tracking_number ?? '',
    dateOnly(order.fulfilled_at),
    (addr?.country ?? '').toUpperCase().slice(0, 2),
    addr?.city ?? '',
    address,
  ];
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function colName(n: number): string { // 1-based
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; }
  return s;
}

function cell(row: number, col: number, v: string | number): string {
  const ref = `${colName(col)}${row}`;
  return typeof v === 'number'
    ? `<c r="${ref}"><v>${v}</v></c>`
    : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
}

export function buildPaypalExportXlsx(rows: PaypalExportRow[]): Uint8Array {
  const lines: string[] = [];
  lines.push(`<row r="1">${cell(1, 2, '交易信息')}</row>`);
  lines.push(`<row r="2">${cell(2, 2, 'PayPal 原始订单信息模板：前5行为表头/说明，请勿删除；数据从第6行B列起填写。')}</row>`);
  lines.push(`<row r="3">${cell(3, 2, '原始订单交易号为贝宝交易号；订单金额含手续费，保留2位小数。')}</row>`);
  lines.push(`<row r="4"></row>`);
  lines.push(`<row r="5">${PAYPAL_EXPORT_HEADERS.map((h, i) => cell(5, i + 2, h)).join('')}</row>`);
  rows.forEach((r, i) => {
    lines.push(`<row r="${i + 6}">${r.map((v, j) => cell(i + 6, j + 2, v)).join('')}</row>`);
  });
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${lines.join('')}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="交易信息" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  const enc = new TextEncoder();
  return writeZip([
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
  ]);
}
