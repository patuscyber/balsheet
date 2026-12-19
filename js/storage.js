import { clone, id, number, text } from './utils.js';

export const STORAGE_KEY = 'BALSHEET_DATA_V2';

const DEFAULT_WALLETS = [
  ['Ngân hàng Hàn', 'KRW'], ['Tiền mặt Hàn', 'KRW'], ['Ngân hàng VN', 'VND'], ['Tiền mặt VN', 'VND']
];

export function createDefaultData() {
  return { settings: { currentExchangeRate: 18.5, targetProfitVND: 50000000, targetDate: null }, wallets: DEFAULT_WALLETS.map(([name, currency]) => ({ id: id('wallet'), name, currency, hidden: false })), ledger: [], inventory: [], debts: [], snapshots: [] };
}
export function normalizeData(input) {
  const base = createDefaultData(); const source = input && typeof input === 'object' ? input : {}; const settings = source.settings && typeof source.settings === 'object' ? source.settings : {};
  const wallets = Array.isArray(source.wallets) ? source.wallets : base.wallets;
  return { settings: { currentExchangeRate: number(settings.currentExchangeRate, 18.5), targetProfitVND: number(settings.targetProfitVND, 50000000), targetDate: settings.targetDate ? text(settings.targetDate) : null }, wallets: wallets.map((w, i) => ({ id: text(w.id, `wallet_${i + 1}`), name: text(w.name, `Ví ${i + 1}`), currency: String(w.currency || 'VND').toUpperCase() === 'KRW' ? 'KRW' : 'VND', hidden: Boolean(w.hidden) })), ledger: Array.isArray(source.ledger) ? clone(source.ledger) : [], inventory: Array.isArray(source.inventory) ? clone(source.inventory) : [], debts: Array.isArray(source.debts) ? clone(source.debts) : [], snapshots: Array.isArray(source.snapshots) ? clone(source.snapshots) : [] };
}
export function loadData({ fallback = true } = {}) { if (typeof localStorage === 'undefined') return fallback ? createDefaultData() : null; try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? normalizeData(JSON.parse(raw)) : (fallback ? createDefaultData() : null); } catch (error) { console.error('Storage load error:', error); return fallback ? createDefaultData() : null; } }
export function saveData(data) { const normalized = normalizeData(data); if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized)); return normalized; }
export function clearData() { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY); }
export function exportData(data) { return JSON.stringify(normalizeData(data), null, 2); }
export function importData(json) { return normalizeData(typeof json === 'string' ? JSON.parse(json) : json); }
export function downloadFilename() { return `${STORAGE_KEY}_${new Date().toISOString().slice(0, 10)}.json`; }
export const BACKUP_KEY = 'BALSHEET_LAST_BACKUP_AT';
export function lastBackupAt() { return typeof localStorage === 'undefined' ? 0 : Number(localStorage.getItem(BACKUP_KEY) || 0) || 0; }
export function markBackupNow() { const value = Date.now(); if (typeof localStorage !== 'undefined') localStorage.setItem(BACKUP_KEY, String(value)); return value; }
export function needsBackup(data) { const hasData = Boolean(data?.ledger?.length || data?.inventory?.length || data?.debts?.length); return hasData && (!lastBackupAt() || Date.now() - lastBackupAt() > 14 * 86400000); }

