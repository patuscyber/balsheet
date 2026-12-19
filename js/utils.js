
export function parseInputNumber(value, integerLike = false) {
  const raw = String(value ?? '').trim().replace(/,/g, '');
  if (!raw) return 0;
  const normalized = integerLike && /^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replace(/\./g, '') : raw;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatInputNumber(value) {
  const parsed = parseInputNumber(value, true);
  return parsed ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(parsed) : '';
}

const SYSTEM_IDS = new Set([
  'sys_opening', 'sys_inventory', 'sys_revenue', 'sys_income',
  'sys_biz_expense', 'sys_personal_expense', 'sys_gift',
  'sys_receivable', 'sys_payable', 'sys_adjustment'
]);

export const CURRENCIES = Object.freeze(['KRW', 'VND']);
export const SYSTEM_WALLETS = Object.freeze([...SYSTEM_IDS]);

export function number(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  const raw = String(value ?? '').replace(/,/g, '').trim();
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replace(/\./g, '') : raw;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function positive(value, field = 'Giá trị') {
  const result = number(value);
  if (!(result > 0)) throw new Error(`${field} phải lớn hơn 0.`);
  return result;
}

export function nonNegative(value, field = 'Giá trị') {
  const result = number(value);
  if (result < 0) throw new Error(`${field} không được âm.`);
  return result;
}

export function text(value, fallback = '') {
  const result = String(value ?? '').trim();
  return result || fallback;
}

export function id(prefix = 'id') {
  if (globalThis.crypto?.randomUUID) return `${prefix}_${globalThis.crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isoDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}

export function timestamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? Date.now() : date.getTime();
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function sameCurrency(currencyA, currencyB) {
  return String(currencyA).toUpperCase() === String(currencyB).toUpperCase();
}

export function assertCurrency(currency) {
  const normalized = String(currency || '').toUpperCase();
  if (!CURRENCIES.includes(normalized)) throw new Error('Tiền tệ chỉ được là KRW hoặc VND.');
  return normalized;
}

export function assertSystemOrWallet(data, walletId) {
  const value = text(walletId);
  if (SYSTEM_IDS.has(value)) return value;
  if (!data.wallets.some(wallet => wallet.id === value)) throw new Error('Ví không tồn tại.');
  return value;
}

export function wallet(data, walletId) {
  const result = data.wallets.find(item => item.id === walletId);
  if (!result) throw new Error('Ví không tồn tại.');
  return result;
}

export function ensureWalletCurrency(data, walletId, currency) {
  const result = wallet(data, walletId);
  if (result.currency !== assertCurrency(currency)) throw new Error('Loại tiền của ví không khớp.');
  return result;
}

export function compactLedgerEntry(entry) {
  return {
    id: text(entry.id, id('txn')),
    date: isoDate(entry.date),
    type: text(entry.type),
    sourceId: text(entry.sourceId),
    sourceCurrency: assertCurrency(entry.sourceCurrency),
    sourceAmount: nonNegative(entry.sourceAmount, 'Số tiền nguồn'),
    destId: text(entry.destId),
    destCurrency: assertCurrency(entry.destCurrency),
    destAmount: nonNegative(entry.destAmount, 'Số tiền đích'),
    rateSnapshot: number(entry.rateSnapshot),
    bookRate: number(entry.bookRate),
    fxRealizedVND: number(entry.fxRealizedVND),
    refId: text(entry.refId),
    note: text(entry.note),
    createdAt: number(entry.createdAt, Date.now())
  };
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((number(value) + Number.EPSILON) * factor) / factor;
}
