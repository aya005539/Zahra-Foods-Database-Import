import type { AccessContext, Order, OrderInput } from '@workspace/api-client-react';

export const ORDER_EDIT_ROLES = ['sales', 'manager', 'admin'];

export function canEditOrders(access: AccessContext) {
  return access.active && access.role !== null && ORDER_EDIT_ROLES.includes(access.role);
}

/** Imported (legacy) orders are historical and read-only. */
export function isImportedOrder(o: Order) {
  return o.legacyOrderId !== null || o.origin !== 'application';
}

export function orderHref(orderId: string) {
  return `/orders/${encodeURIComponent(orderId)}`;
}

/** Structural entry point only, not verified planning eligibility. */
export function canSuggestPlan(o: Order) {
  return !isImportedOrder(o) && ['new', 'reserved', 'in_production'].includes(o.workflowStatus)
    && o.requestedQtyKg !== null && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(o.requestedQtyKg)
    && /[1-9]/.test(o.requestedQtyKg) && !!o.requestedProduct?.trim();
}

export interface OrderFormValues {
  customerName: string;
  channel: string;
  requestedProduct: string;
  requestedQtyKg: string;
  orderReceivedAt: string;
  messageText: string;
  takenBy: string;
}

export type OrderFormErrors = Partial<Record<keyof OrderFormValues, string>>;

export const EMPTY_ORDER: OrderFormValues = {
  customerName: '',
  channel: '',
  requestedProduct: '',
  requestedQtyKg: '',
  orderReceivedAt: '',
  messageText: '',
  takenBy: '',
};

export function valuesFromOrder(o: Order): OrderFormValues {
  return {
    customerName: o.customerName ?? '',
    channel: o.channel ?? '',
    requestedProduct: o.requestedProduct ?? '',
    requestedQtyKg: o.requestedQtyKg ?? '',
    orderReceivedAt: o.orderReceivedAt ?? '',
    messageText: o.messageText ?? '',
    takenBy: o.takenBy ?? '',
  };
}

const QTY_RE = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/;
const ZERO_RE = /^0+(?:\.0+)?$/;
const TS_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})$/;

export function validateQty(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Enter the requested quantity in kg.';
  if (/[eE]/.test(v)) return 'Use plain digits, not exponent notation.';
  if (!QTY_RE.test(v)) return 'Use a plain decimal with up to 3 decimal places, no leading zeros, maximum 999999999.999.';
  if (ZERO_RE.test(v)) return 'Quantity must be greater than zero.';
  return null;
}

export function validateTimestamp(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Enter when the order was received.';
  const m = TS_RE.exec(v);
  if (!m) return 'Use the format YYYY-MM-DDTHH:mm:ss, for example 2024-03-07T09:15:00.';
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (y < 1) return 'Year is not valid.';
  if (mo < 1 || mo > 12) return 'Month must be between 01 and 12.';
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d < 1 || d > dim) return `That date does not exist (month ${m[2]} has ${dim} days).`;
  if (h > 23) return 'Hour must be between 00 and 23.';
  if (mi > 59) return 'Minutes must be between 00 and 59.';
  if (s > 59) return 'Seconds must be between 00 and 59.';
  return null;
}

function req(v: string, label: string, max: number): string | null {
  const t = v.trim();
  if (!t) return `${label} is required.`;
  if (t.length > max) return `${label} must be at most ${max} characters.`;
  return null;
}

export function validateOrder(v: OrderFormValues): OrderFormErrors {
  const e: OrderFormErrors = {};
  const set = (k: keyof OrderFormValues, m: string | null) => {
    if (m) e[k] = m;
  };
  set('customerName', req(v.customerName, 'Customer name', 500));
  set('channel', req(v.channel, 'Channel', 200));
  set('requestedProduct', req(v.requestedProduct, 'Requested product', 500));
  set('requestedQtyKg', validateQty(v.requestedQtyKg));
  set('orderReceivedAt', validateTimestamp(v.orderReceivedAt));
  if (v.messageText.length > 10000) e.messageText = 'Message must be at most 10000 characters.';
  if (v.takenBy.trim().length > 500) e.takenBy = 'Taken by must be at most 500 characters.';
  return e;
}

export function toOrderInput(v: OrderFormValues): OrderInput {
  const msg = v.messageText.trim();
  const tb = v.takenBy.trim();
  return {
    customerName: v.customerName.trim(),
    channel: v.channel.trim(),
    requestedProduct: v.requestedProduct.trim(),
    requestedQtyKg: v.requestedQtyKg.trim(),
    orderReceivedAt: v.orderReceivedAt.trim(),
    messageText: msg ? v.messageText : null,
    takenBy: tb ? tb : null,
  };
}
