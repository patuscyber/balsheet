import * as engine from './engine.js';
import { number } from './utils.js';
import { renderProfitChart } from './chart.js';

let activeSection = 'stock';
let searchQuery = '';
let chartCollapsed = false;

const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));
const money = v => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(n(v)));
const today = () => new Date().toISOString().slice(0, 10);

function ageDays(dateStr) {
  const start = new Date(`${dateStr || today()}T00:00:00`).getTime();
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((Date.now() - start) / 86400000));
}

function itemCostKRW(item) {
  return n(item.buyPriceKRW) + n(item.extraCostKRW);
}

function itemProfitVND(item) {
  return n(item.sellPriceVND) - itemCostKRW(item) * n(item.buyRate);
}

function itemRoi(item) {
  const cost = itemCostKRW(item) * n(item.buyRate);
  return cost > 0 ? (itemProfitVND(item) / cost) * 100 : 0;
}

function walletOptions(data, currency, selectedId = '') {
  return data.wallets
    .filter(w => !w.hidden && w.currency === currency)
    .map(w => `<option value="${esc(w.id)}"${w.id === selectedId ? ' selected' : ''}>${esc(w.name)} · ${currency}</option>`)
    .join('') || '<option value="">Chưa có ví phù hợp</option>';
}

function buyWalletId(data, itemId) {
  const entry = (data.ledger || []).find(e => e.type === engine.TYPES.INVENTORY_BUY && e.refId === itemId);
  return entry?.sourceId || '';
}

function sellWalletId(data, itemId) {
  const entry = (data.ledger || []).find(
    e => e.type === engine.TYPES.INVENTORY_SALE && e.refId === itemId && e.destId !== 'sys_receivable'
  );
  return entry?.destId || '';
}

function walletName(data, walletId) {
  return data.wallets.find(w => w.id === walletId)?.name || '';
}

function renderCard(data, item, sold) {
  const days = ageDays(item.buyDate);
  const costKRW = itemCostKRW(item);
  const profit = itemProfitVND(item);
  const roiVal = itemRoi(item);
  const ageCls = days >= 30 ? 'age-red' : days >= 15 ? 'age-orange' : 'age-gray';
  const wName = sold
    ? walletName(data, sellWalletId(data, item.id))
    : walletName(data, buyWalletId(data, item.id));
  const searchKey = `${item.itemName || ''} ${item.note || ''}`.toLowerCase();

  return `<article class="biz-card" data-item data-search="${esc(searchKey)}">`
    + `<div class="biz-info">`
    + `<strong>${esc(item.itemName || 'Hàng hóa')}</strong>`
    + `<span class="hint">${sold
      ? `Bán ${esc(item.sellDate)} · ${money(item.sellPriceVND)} VND${wName ? ` · ${esc(wName)}` : ''}`
      : `Vốn ${money(costKRW)} KRW · ${esc(item.buyDate)}${wName ? ` · ${esc(wName)}` : ''}`}</span>`
    + (item.note ? `<span class="hint">${esc(item.note)}</span>` : '')
    + `<div class="biz-row">${sold
      ? `<span class="roi-badge ${roiVal < 0 ? 'neg' : ''}">${roiVal >= 0 ? '+' : ''}${roiVal.toFixed(1)}% ROI</span><strong class="${profit >= 0 ? 'positive' : 'negative'}">${profit > 0 ? '+' : ''}${money(profit)} VND</strong>`
      : `<span class="stock-age ${ageCls}">Tồn ${days} ngày</span>`}</div>`
    + `</div>`
    + (sold
      ? `<div class="biz-actions">`
        + `<button class="btn small" type="button" data-edit-sold="${esc(item.id)}">Sửa</button>`
        + `<button class="btn small danger" type="button" data-del-sold="${esc(item.id)}">Xóa</button>`
        + `</div>`
      : `<div class="biz-actions">`
        + `<button class="btn small" type="button" data-edit="${esc(item.id)}">Sửa</button>`
        + `<button class="btn small success" type="button" data-sell="${esc(item.id)}">✓ Đã bán</button>`
        + `</div>`)
    + `</article>`;
}

function openBusinessModal(api, title, fields, onSubmit, removeConfig = null) {
  api.openModal(
    `<div class="modal-head"><h2>${title}</h2><button class="close" type="button">×</button></div>`
    + `<form id="business-form" class="form-grid compact">${fields}`
    + `${removeConfig ? `<button id="remove-item" class="btn danger span2" type="button">${esc(removeConfig.buttonText || 'Xóa hàng hóa')}</button>` : ''}`
    + `<button class="btn primary span2" type="submit">Lưu</button></form>`
  );

  const form = document.querySelector('#business-form');
  form?.addEventListener('submit', e => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    ['totalCostKRW', 'sellPriceVND'].forEach(k => {
      if (values[k] !== undefined) values[k] = number(values[k]);
    });
    try {
      onSubmit(values);
      api.closeModal();
      api.persist();
      api.toast('Đã lưu.');
    } catch (error) {
      api.toast(error.message || 'Không thể lưu.', true);
    }
  });

  if (removeConfig) {
    document.querySelector('#remove-item')?.addEventListener('click', () => {
      api.closeModal();
      api.deleteWithUndo(removeConfig.label, removeConfig.action);
    });
  }
}

function openAddModal(api, data) {
  openBusinessModal(
    api,
    'Thêm hàng hóa',
    `<div class="field span2"><label>Tên hàng</label><input name="itemName" placeholder="VD: iPhone 15 Pro" required></div>`
    + `<div class="field"><label>Tổng vốn (KRW)</label><input name="totalCostKRW" data-money required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="walletId" required>${walletOptions(data, 'KRW')}</select></div>`
    + `<div class="field span2"><label>Ngày mua</label><input name="buyDate" type="date" value="${today()}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" placeholder="Tình trạng, phụ kiện..."></div>`,
    v => engine.buyInventory(data, {
      itemName: v.itemName,
      buyDate: v.buyDate,
      buyPriceKRW: v.totalCostKRW,
      buyRate: n(data.settings.currentExchangeRate),
      walletId: v.walletId,
      note: v.note
    })
  );
}

function openEditModal(api, data, item) {
  const currentWallet = buyWalletId(data, item.id);
  openBusinessModal(
    api,
    'Sửa hàng hóa',
    `<div class="field span2"><label>Tên hàng</label><input name="itemName" value="${esc(item.itemName)}" required></div>`
    + `<div class="field"><label>Tổng vốn (KRW)</label><input name="totalCostKRW" data-money value="${money(itemCostKRW(item))}" required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="walletId" required>${walletOptions(data, 'KRW', currentWallet)}</select></div>`
    + `<div class="field span2"><label>Ngày mua</label><input name="buyDate" type="date" value="${esc(item.buyDate)}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`,
    v => engine.updateInventoryBuy(data, {
      itemId: item.id,
      itemName: v.itemName,
      totalCostKRW: v.totalCostKRW,
      walletId: v.walletId,
      buyDate: v.buyDate,
      note: v.note
    }),
    {
      label: item.itemName || 'hàng hóa',
      buttonText: 'Xóa hàng hóa',
      action: () => engine.deleteInventory(data, { itemId: item.id })
    }
  );
}

function openEditSoldModal(api, data, item) {
  const currentBuyWallet = buyWalletId(data, item.id);
  const currentSellWallet = sellWalletId(data, item.id);
  openBusinessModal(
    api,
    'Sửa đơn đã bán',
    `<div class="field span2"><label>Tên hàng</label><input name="itemName" value="${esc(item.itemName)}" required></div>`
    + `<div class="field"><label>Tổng vốn (KRW)</label><input name="totalCostKRW" data-money value="${money(itemCostKRW(item))}" required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="buyWalletId" required>${walletOptions(data, 'KRW', currentBuyWallet)}</select></div>`
    + `<div class="field"><label>Giá bán (VND)</label><input name="sellPriceVND" data-money value="${money(item.sellPriceVND)}" required></div>`
    + `<div class="field"><label>Ví nhận VND</label><select name="sellWalletId" required>${walletOptions(data, 'VND', currentSellWallet)}</select></div>`
    + `<div class="field span2"><label>Ngày bán</label><input name="sellDate" type="date" value="${esc(item.sellDate || today())}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`,
    v => engine.updateSoldInventory(data, {
      itemId: item.id,
      itemName: v.itemName,
      totalCostKRW: v.totalCostKRW,
      buyWalletId: v.buyWalletId,
      sellPriceVND: v.sellPriceVND,
      sellWalletId: v.sellWalletId,
      sellDate: v.sellDate,
      note: v.note
    }),
    {
      label: item.itemName || 'đơn đã bán',
      buttonText: 'Xóa đơn đã bán',
      action: () => engine.deleteInventory(data, { itemId: item.id })
    }
  );
}

function openSellModal(api, data, item) {
  openBusinessModal(
    api,
    'Ghi nhận đã bán',
    `<p class="hint span2"><strong>${esc(item.itemName)}</strong> · Vốn ${money(itemCostKRW(item))} KRW</p>`
    + `<div class="field"><label>Giá bán (VND)</label><input name="sellPriceVND" data-money required></div>`
    + `<div class="field"><label>Ví nhận VND</label><select name="walletId" required>${walletOptions(data, 'VND')}</select></div>`
    + `<div class="field span2"><label>Ngày bán</label><input name="sellDate" type="date" value="${today()}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`,
    v => engine.sellInventory(data, {
      itemId: item.id,
      sellPriceVND: v.sellPriceVND,
      walletId: v.walletId,
      sellDate: v.sellDate,
      collectedVND: v.sellPriceVND,
      note: v.note
    })
  );
}

export function render(state) {
  const data = state.data;
  const stock = data.inventory.filter(i => i.status === 'in_stock').slice().reverse();
  const sold = data.inventory.filter(i => i.status === 'sold').slice().reverse();
  const stockKRW = stock.reduce((s, i) => s + itemCostKRW(i), 0);
  const profit = engine.businessProfit(data);
  const avgRoi = sold.length ? sold.reduce((s, i) => s + itemRoi(i), 0) / sold.length : 0;

  return `<h1 class="page-title">Kinh doanh</h1>`
    + `<div class="biz-summary">`
    + `<div><span class="metric-label">Vốn tồn (KRW)</span><strong class="metric">${money(stockKRW)}</strong></div>`
    + `<div><span class="metric-label">Lãi ròng (VND)</span><strong class="metric ${profit >= 0 ? 'positive' : 'negative'}">${money(profit)}</strong></div>`
    + `<button class="btn primary" id="add-item" type="button">+ Thêm hàng</button>`
    + `</div>`
    + `<div class="card chart-card${chartCollapsed ? ' collapsed' : ''}" id="business-chart-card"><div id="business-profit-chart"></div></div>`
    + `<div class="segment-tabs two">`
    + `<button class="segment ${activeSection === 'stock' ? 'active' : ''}" data-section="stock" type="button">Hàng hóa (${stock.length})</button>`
    + `<button class="segment ${activeSection === 'sold' ? 'active' : ''}" data-section="sold" type="button">Đã bán (${sold.length})</button>`
    + `</div>`
    + `<input class="quick-search" id="business-search" value="${esc(searchQuery)}" placeholder="Tìm tên hàng hoặc ghi chú...">`
    + `<div class="biz-list ${activeSection === 'stock' ? 'active' : ''}" data-list="stock">`
    + (stock.length ? stock.map(i => renderCard(data, i, false)).join('') : '<div class="empty">Chưa có hàng tồn.</div>')
    + `</div>`
    + `<div class="biz-list ${activeSection === 'sold' ? 'active' : ''}" data-list="sold">`
    + (sold.length ? `<div class="sold-roi">ROI trung bình: <strong class="${avgRoi >= 0 ? 'positive' : 'negative'}">${avgRoi >= 0 ? '+' : ''}${avgRoi.toFixed(1)}%</strong></div>${sold.map(i => renderCard(data, i, true)).join('')}` : '<div class="empty">Chưa có hàng đã bán.</div>')
    + `</div>`;
}

export function bind(root, api) {
  const data = api.data;

  root.querySelector('#add-item')?.addEventListener('click', () => openAddModal(api, data));

  root.querySelectorAll('[data-section]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeSection = btn.dataset.section;
      root.querySelectorAll('[data-section]').forEach(b => b.classList.toggle('active', b === btn));
      root.querySelectorAll('[data-list]').forEach(list => list.classList.toggle('active', list.dataset.list === activeSection));
    });
  });

  const applyFilter = q => {
    const keyword = q.trim().toLowerCase();
    root.querySelectorAll('[data-item]').forEach(card => {
      card.hidden = Boolean(keyword && !card.dataset.search.includes(keyword));
    });
  };
  const searchEl = root.querySelector('#business-search');
  if (searchQuery) applyFilter(searchQuery);
  searchEl?.addEventListener('input', e => {
    searchQuery = e.target.value;
    applyFilter(searchQuery);
  });

  root.querySelectorAll('[data-edit]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = data.inventory.find(i => i.id === btn.dataset.edit);
      if (item) openEditModal(api, data, item);
    });
  });

  root.querySelectorAll('[data-edit-sold]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = data.inventory.find(i => i.id === btn.dataset.editSold);
      if (item) openEditSoldModal(api, data, item);
    });
  });

  root.querySelectorAll('[data-del-sold]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = data.inventory.find(i => i.id === btn.dataset.delSold);
      if (!item) return;
      api.deleteWithUndo(item.itemName || 'đơn đã bán', () => {
        engine.deleteInventory(data, { itemId: item.id });
      });
    });
  });

  root.querySelectorAll('[data-sell]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = data.inventory.find(i => i.id === btn.dataset.sell);
      if (item) openSellModal(api, data, item);
    });
  });

  renderProfitChart(root.querySelector('#business-profit-chart'), data, {
    title: 'Lãi/Lỗ kinh doanh',
    mode: 'business',
    secondary: p => p.orders,
    secondaryLabel: 'Số đơn',
    secondaryUnit: 'đơn',
    collapsible: true,
    collapsed: chartCollapsed,
    onToggleCollapse: val => { chartCollapsed = val; }
  });
}
