import * as engine from './engine.js';
import { number } from './utils.js';
import { renderProfitChart } from './chart.js';

const TURNOVER_WARN_DAYS = 15;
const TURNOVER_ALERT_DAYS = 30;
const SHIP_QUICK_CHIPS = [
  ['0', 0],
  ['17k', 17000],
  ['20k', 20000],
  ['25k', 25000],
  ['35k', 35000]
];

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
const fmt1 = v => {
  const num = Number(v);
  if (!Number.isFinite(num)) return '—';
  const cleaned = Math.abs(num) < 0.05 ? 0 : num;
  return new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(cleaned);
};
const formatPct = (v, signed = false) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const cleaned = Math.abs(v) < 0.05 ? 0 : v;
  const prefix = signed && cleaned > 0 ? '+' : '';
  return `${prefix}${fmt1(cleaned)}%`;
};

function localToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYMD(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function diffDaysYMD(startStr, endStr) {
  const s = parseYMD(startStr);
  const e = parseYMD(endStr);
  if (!s || !e) return null;
  const sUtc = Date.UTC(s.getFullYear(), s.getMonth(), s.getDate());
  const eUtc = Date.UTC(e.getFullYear(), e.getMonth(), e.getDate());
  return Math.round((eUtc - sUtc) / 86400000);
}

function currentRateOf(data) {
  return n(data?.settings?.currentExchangeRate);
}

function soldRateOf(item, data) {
  const br = n(item?.buyRate);
  return br > 0 ? br : currentRateOf(data);
}

function itemBuyCostKRW(item) {
  return n(item.buyPriceKRW) + n(item.extraCostKRW);
}

function itemShipCostKRW(item) {
  return n(item.shipCostKRW);
}

function itemCostKRW(item) {
  return itemBuyCostKRW(item) + itemShipCostKRW(item);
}

function itemCostVND(item, data, sold) {
  const rate = sold ? soldRateOf(item, data) : currentRateOf(data);
  return itemCostKRW(item) * rate;
}

function itemSellCurrency(item) {
  return String(item?.sellCurrency || 'VND').toUpperCase() === 'KRW' ? 'KRW' : 'VND';
}

function itemRevenueVND(item, data) {
  if (itemSellCurrency(item) === 'KRW') {
    if (n(item.sellPriceVND) > 0) return n(item.sellPriceVND);
    const rate = n(item.sellRate) || soldRateOf(item, data);
    return n(item.sellPriceKRW) * rate;
  }
  return n(item.sellPriceVND);
}

function itemProfitVND(item, data) {
  return itemRevenueVND(item, data) - itemCostVND(item, data, true);
}

function itemRoi(item, data) {
  const cost = itemCostVND(item, data, true);
  if (!(cost > 0)) return null;
  return (itemProfitVND(item, data) / cost) * 100;
}

function soldTurnoverDays(buyDate, sellDate) {
  const diff = diffDaysYMD(buyDate, sellDate);
  if (diff === null || diff < 0) return null;
  return Math.max(1, diff);
}

function stockAgeDays(buyDate) {
  const diff = diffDaysYMD(buyDate, localToday());
  if (diff === null || diff < 0) return null;
  return diff;
}

function stockBadgeClass(days) {
  if (days > TURNOVER_ALERT_DAYS) return 'age-red';
  if (days >= TURNOVER_WARN_DAYS) return 'age-orange';
  return 'age-gray';
}

function matchesSearch(item, query) {
  const kw = String(query || '').trim().toLowerCase();
  if (!kw) return true;
  return `${item.itemName || ''} ${item.note || ''}`.toLowerCase().includes(kw);
}

function computeSoldKpis(items, data) {
  if (!items.length) {
    return { roiText: '—', turnoverText: '—', avgOrderText: '—', marginText: '—', hasNegative: false };
  }
  let totalCost = 0;
  let totalRev = 0;
  let totalProfit = 0;
  let weightedDaysSum = 0;
  let weightedCostSum = 0;
  const orderRois = [];

  for (const item of items) {
    const cost = itemCostVND(item, data, true);
    const rev = itemRevenueVND(item, data);
    const profit = rev - cost;
    totalCost += cost;
    totalRev += rev;
    totalProfit += profit;

    if (cost > 0) {
      orderRois.push((profit / cost) * 100);
      const effDays = soldTurnoverDays(item.buyDate, item.sellDate || item.soldDate);
      if (effDays !== null) {
        weightedDaysSum += cost * effDays;
        weightedCostSum += cost;
      }
    }
  }

  const roiOnCapital = totalCost > 0 ? (totalProfit / totalCost) * 100 : null;
  const avgTurnover = weightedCostSum > 0 ? weightedDaysSum / weightedCostSum : null;
  const avgOrderRoi = orderRois.length > 0 ? orderRois.reduce((s, v) => s + v, 0) / orderRois.length : null;
  const margin = totalRev > 0 ? (totalProfit / totalRev) * 100 : null;

  return {
    roiText: formatPct(roiOnCapital, true),
    turnoverText: avgTurnover !== null ? `${fmt1(avgTurnover)} ngày` : '—',
    avgOrderText: formatPct(avgOrderRoi, true),
    marginText: formatPct(margin, false),
    hasNegative: roiOnCapital !== null && roiOnCapital < 0
  };
}

function computeStockKpis(items, data) {
  if (!items.length) {
    return { capitalText: '—', oldestText: '—', oldestClass: '' };
  }
  const rate = currentRateOf(data);
  let totalCostVND = 0;
  let maxDays = null;

  for (const item of items) {
    totalCostVND += itemCostKRW(item) * rate;
    const days = stockAgeDays(item.buyDate);
    if (days !== null && (maxDays === null || days > maxDays)) {
      maxDays = days;
    }
  }

  return {
    capitalText: rate > 0 ? `${money(totalCostVND)} VND` : '—',
    oldestText: maxDays !== null ? `${maxDays} ngày` : '—',
    oldestClass: maxDays !== null ? stockBadgeClass(maxDays) : ''
  };
}

function renderKpiBlock(section, items, data) {
  if (section === 'sold') {
    const kpi = computeSoldKpis(items, data);
    const valCls = kpi.roiText === '—' ? '' : (kpi.hasNegative ? 'negative' : 'positive');
    return `<div class="kpi-strip">`
      + `<div class="kpi-card primary"><span class="kpi-label">ROI trên vốn</span><strong class="kpi-value ${valCls}">${esc(kpi.roiText)}</strong></div>`
      + `<div class="kpi-card"><span class="kpi-label">Xoay vòng TB</span><strong class="kpi-value">${esc(kpi.turnoverText)}</strong></div>`
      + `</div>`
      + `<div class="kpi-sub">TB đầu đơn: ${esc(kpi.avgOrderText)} · Biên lãi: ${esc(kpi.marginText)}</div>`;
  }
  const kpi = computeStockKpis(items, data);
  return `<div class="kpi-strip">`
    + `<div class="kpi-card primary"><span class="kpi-label">Đang giam vốn</span><strong class="kpi-value">${esc(kpi.capitalText)}</strong></div>`
    + `<div class="kpi-card"><span class="kpi-label">Tồn lâu nhất</span><strong class="kpi-value">${kpi.oldestClass ? `<span class="day-badge ${kpi.oldestClass}">${esc(kpi.oldestText)}</span>` : esc(kpi.oldestText)}</strong></div>`
    + `</div>`;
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

function shipFieldHtml(valueKRW = 0) {
  const valStr = n(valueKRW) > 0 ? money(valueKRW) : '';
  return `<div class="field span2">`
    + `<label>Phí ship (KRW · tùy chọn — tự gom vào Nợ phải trả: Bên vận chuyển)</label>`
    + `<input name="shipCostKRW" data-money value="${esc(valStr)}" placeholder="0">`
    + `<div class="chips">${SHIP_QUICK_CHIPS.map(([lbl, amt]) => `<button class="chip" type="button" data-ship-chip="${amt}">${lbl}</button>`).join('')}</div>`
    + `</div>`;
}

function bindShipChips(form, onUpdate = null) {
  const input = form.querySelector('[name="shipCostKRW"]');
  if (!input) return;
  form.querySelectorAll('[data-ship-chip]').forEach(btn => {
    btn.addEventListener('click', () => {
      const amt = Number(btn.dataset.shipChip) || 0;
      input.value = amt > 0 ? money(amt) : '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (typeof onUpdate === 'function') onUpdate();
    });
  });
}

function renderCard(data, item, sold) {
  const costKRW = itemCostKRW(item);
  const shipKRW = itemShipCostKRW(item);
  const wName = sold
    ? walletName(data, sellWalletId(data, item.id))
    : walletName(data, buyWalletId(data, item.id));
  const searchKey = `${item.itemName || ''} ${item.note || ''}`.toLowerCase();

  let badgeHtml = '';
  if (sold) {
    const effDays = soldTurnoverDays(item.buyDate, item.sellDate || item.soldDate);
    if (effDays !== null) {
      badgeHtml = `<span class="day-badge age-gray">${effDays} ngày</span>`;
    }
  } else {
    const days = stockAgeDays(item.buyDate);
    if (days !== null) {
      badgeHtml = `<span class="day-badge ${stockBadgeClass(days)}">${days} ngày</span>`;
    }
  }

  let secondLine = '';
  let thirdLine = '';
  if (sold) {
    const sellCur = itemSellCurrency(item);
    const sellAmountText = sellCur === 'KRW'
      ? `${money(item.sellPriceKRW)} KRW`
      : `${money(item.sellPriceVND)} VND`;
    secondLine = `Bán ${esc(item.sellDate || item.soldDate || '—')} · ${sellAmountText}${wName ? ` · ${esc(wName)}` : ''}`;

    const profitVND = itemProfitVND(item, data);
    const roiVal = itemRoi(item, data);
    const roiBadge = roiVal === null
      ? `<span class="roi-badge gray">ROI —</span>`
      : `<span class="roi-badge ${roiVal < 0 ? 'neg' : ''}">${formatPct(roiVal, true)} ROI</span>`;

    if (sellCur === 'KRW') {
      const profitKRW = n(item.sellPriceKRW) - costKRW;
      thirdLine = `<div class="biz-row">${roiBadge}`
        + `<strong class="${profitKRW >= 0 ? 'positive' : 'negative'}">${profitKRW > 0 ? '+' : ''}${money(profitKRW)} KRW</strong>`
        + `<span class="hint">(${profitVND > 0 ? '+' : ''}${money(profitVND)} VND)</span></div>`;
    } else {
      thirdLine = `<div class="biz-row">${roiBadge}`
        + `<strong class="${profitVND >= 0 ? 'positive' : 'negative'}">${profitVND > 0 ? '+' : ''}${money(profitVND)} VND</strong></div>`;
    }
  } else {
    const buyDateHint = item.buyDate ? ` · ${esc(item.buyDate)}` : '';
    const shipHint = shipKRW > 0 ? ` (ship ${money(shipKRW)})` : '';
    secondLine = `Vốn ${money(costKRW)} KRW${shipHint}${buyDateHint}${wName ? ` · ${esc(wName)}` : ''}`;
    if (item.note) thirdLine = `<span class="hint biz-note">${esc(item.note)}</span>`;
  }

  const soldNoteLine = sold && item.note ? `<span class="hint biz-note">${esc(item.note)}</span>` : '';

  return `<article class="biz-card" data-item data-search="${esc(searchKey)}">`
    + `<div class="biz-info">`
    + `<div class="biz-title-row"><strong class="biz-name">${esc(item.itemName || 'Hàng hóa')}</strong>${badgeHtml}</div>`
    + `<span class="hint">${secondLine}</span>`
    + soldNoteLine
    + thirdLine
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

function updateSoldPreview(form, data, item) {
  const warnEl = form.querySelector('#date-warning');
  const box = form.querySelector('#turnover-preview');
  const equivEl = form.querySelector('#sell-equiv-hint');
  if (!box) return;

  const buyDateVal = form.querySelector('[name="buyDate"]')?.value?.trim() || '';
  const sellDateVal = form.querySelector('[name="sellDate"]')?.value?.trim() || '';
  const buyKRWVal = number(form.querySelector('[name="buyCostKRW"]')?.value);
  const shipKRWVal = number(form.querySelector('[name="shipCostKRW"]')?.value);
  const sellCur = form.querySelector('[name="sellCurrency"]')?.value === 'KRW' ? 'KRW' : 'VND';
  const sellPriceRaw = number(form.querySelector('[name="sellPrice"]')?.value);

  const buyRate = soldRateOf(item, data);
  const sellRate = n(item.sellRate) || buyRate || currentRateOf(data);
  const costVND = (buyKRWVal + shipKRWVal) * buyRate;
  const revVND = sellCur === 'KRW' ? Math.round(sellPriceRaw * sellRate) : sellPriceRaw;
  const profitVND = revVND - costVND;

  if (equivEl) {
    if (sellCur === 'KRW' && sellPriceRaw > 0) {
      equivEl.hidden = false;
      equivEl.textContent = `Quy đổi: ≈ ${money(revVND)} VND (tỷ giá ${sellRate})`;
    } else {
      equivEl.hidden = true;
    }
  }

  if (!buyDateVal) {
    if (warnEl) warnEl.hidden = true;
    box.innerHTML = `<div class="turnover-box-title">Hiệu quả xoay vòng vốn</div>`
      + `<p class="hint" style="margin:0">Nhập Ngày mua để tính số ngày giam vốn và tốc độ xoay vòng.</p>`;
    return;
  }

  const rawDiff = diffDaysYMD(buyDateVal, sellDateVal);
  if (rawDiff === null) {
    if (warnEl) warnEl.hidden = true;
    box.innerHTML = `<div class="turnover-box-title">Hiệu quả xoay vòng vốn</div>`
      + `<p class="hint" style="margin:0">Ngày mua hoặc ngày bán chưa hợp lệ.</p>`;
    return;
  }

  if (rawDiff < 0) {
    if (warnEl) {
      warnEl.hidden = false;
      warnEl.textContent = '⚠ Ngày bán đang trước ngày mua — đơn này sẽ bị loại khỏi chỉ số Xoay vòng TB.';
    }
    box.innerHTML = `<div class="turnover-box-title">Hiệu quả xoay vòng vốn</div>`
      + `<p class="hint" style="margin:0;color:#b45309">Vui lòng kiểm tra lại ngày mua / ngày bán để xem chỉ số xoay vòng.</p>`;
    return;
  }

  if (warnEl) warnEl.hidden = true;
  const effDays = Math.max(1, rawDiff);
  const profitPerDay = profitVND / effDays;
  const profitPerDay10m = costVND > 0 ? (profitVND / costVND) / effDays * 10000000 : null;
  const roi30 = costVND > 0 ? (profitVND / costVND) * (30 / effDays) * 100 : null;
  const pSign = profitPerDay > 0 ? '+' : '';
  const p10Sign = profitPerDay10m !== null && profitPerDay10m > 0 ? '+' : '';

  box.innerHTML = `<div class="turnover-box-title">Hiệu quả xoay vòng vốn</div>`
    + `<div class="turnover-grid">`
    + `<div class="turnover-metric"><span>Số ngày giam vốn</span><strong>${effDays} ngày</strong></div>`
    + `<div class="turnover-metric"><span>Lãi / ngày (máy này)</span><strong class="${profitPerDay >= 0 ? 'positive' : 'negative'}">${pSign}${money(profitPerDay)} VND</strong></div>`
    + `<div class="turnover-metric"><span>Lãi / ngày trên 10tr vốn</span><strong class="${profitPerDay10m === null ? '' : (profitPerDay10m >= 0 ? 'positive' : 'negative')}">${profitPerDay10m !== null ? `${p10Sign}${money(profitPerDay10m)} VND` : '—'}</strong></div>`
    + `<div class="turnover-metric"><span>ROI quy đổi 30 ngày</span><strong class="${roi30 === null ? '' : (roi30 >= 0 ? 'positive' : 'negative')}">${formatPct(roi30, true)}</strong></div>`
    + `</div>`
    + `<p class="turnover-note">Chỉ dùng để xếp hạng tốc độ xoay vòng giữa các máy, không phải dự báo chắc chắn lãi cả tháng (máy bán 1–2 ngày sẽ kéo số này lên rất cao).</p>`;
}

function updateStockPreview(form, data, item) {
  const box = form.querySelector('#turnover-preview');
  if (!box) return;

  const buyDateVal = form.querySelector('[name="buyDate"]')?.value?.trim() || '';
  const editingBuyKRW = number(form.querySelector('[name="buyCostKRW"]')?.value);
  const editingShipKRW = number(form.querySelector('[name="shipCostKRW"]')?.value);
  const editingTotalKRW = editingBuyKRW + editingShipKRW;
  const rate = currentRateOf(data);
  const thisCostVND = editingTotalKRW * rate;
  const otherStockKRW = data.inventory
    .filter(i => i.status === 'in_stock' && i.id !== item.id)
    .reduce((sum, i) => sum + itemCostKRW(i), 0);
  const totalStockVND = (otherStockKRW + editingTotalKRW) * rate;
  const shareText = totalStockVND > 0 ? formatPct((thisCostVND / totalStockVND) * 100, false) : '—';

  const days = buyDateVal ? diffDaysYMD(buyDateVal, localToday()) : null;
  let ageText = '—';
  let noteHtml = '';
  if (!buyDateVal) {
    noteHtml = `<p class="turnover-note">Nhập Ngày mua để theo dõi số ngày tồn kho.</p>`;
  } else if (days === null || days < 0) {
    noteHtml = `<p class="turnover-note" style="color:#b45309">Ngày mua đang ở tương lai hoặc chưa hợp lệ.</p>`;
  } else {
    ageText = `<span class="day-badge ${stockBadgeClass(days)}">${days} ngày</span>`;
  }

  box.innerHTML = `<div class="turnover-box-title">Hiệu quả xoay vòng vốn</div>`
    + `<div class="turnover-grid">`
    + `<div class="turnover-metric"><span>Đã giam vốn</span><strong>${ageText}</strong></div>`
    + `<div class="turnover-metric"><span>Tỷ trọng vốn trong kho</span><strong>${esc(shareText)}</strong></div>`
    + `</div>`
    + noteHtml;
}

function openBusinessModal(api, title, fields, onSubmit, removeConfig = null, afterOpen = null) {
  api.openModal(
    `<div class="modal-head"><h2>${title}</h2><button class="close" type="button">×</button></div>`
    + `<form id="business-form" class="form-grid compact">${fields}`
    + `${removeConfig ? `<button id="remove-item" class="btn danger span2" type="button">${esc(removeConfig.buttonText || 'Xóa hàng hóa')}</button>` : ''}`
    + `<button class="btn primary span2" type="submit">Lưu</button></form>`
  );

  const form = document.querySelector('#business-form');
  if (typeof afterOpen === 'function' && form) afterOpen(form);

  form?.addEventListener('submit', e => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    ['buyCostKRW', 'totalCostKRW', 'shipCostKRW', 'sellPrice', 'sellPriceVND', 'sellPriceKRW'].forEach(k => {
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
    + `<div class="field"><label>Giá mua (KRW)</label><input name="buyCostKRW" data-money required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="walletId" required>${walletOptions(data, 'KRW')}</select></div>`
    + shipFieldHtml(0)
    + `<div class="field span2"><label>Ngày mua (tùy chọn)</label><input name="buyDate" type="date" value="${localToday()}"></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" placeholder="Tình trạng, phụ kiện..."></div>`,
    v => engine.buyInventory(data, {
      itemName: v.itemName,
      buyDate: v.buyDate || null,
      buyPriceKRW: v.buyCostKRW,
      shipCostKRW: v.shipCostKRW || 0,
      buyRate: currentRateOf(data),
      walletId: v.walletId,
      note: v.note
    }),
    null,
    form => bindShipChips(form)
  );
}

function openEditModal(api, data, item) {
  const currentWallet = buyWalletId(data, item.id);
  const buyDateVal = parseYMD(item.buyDate) ? item.buyDate.trim() : '';
  openBusinessModal(
    api,
    'Sửa hàng hóa',
    `<div class="field span2"><label>Tên hàng</label><input name="itemName" value="${esc(item.itemName)}" required></div>`
    + `<div class="field"><label>Giá mua (KRW)</label><input name="buyCostKRW" data-money value="${money(itemBuyCostKRW(item))}" required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="walletId" required>${walletOptions(data, 'KRW', currentWallet)}</select></div>`
    + shipFieldHtml(itemShipCostKRW(item))
    + `<div class="field span2"><label>Ngày mua (tùy chọn)</label><input name="buyDate" type="date" value="${esc(buyDateVal)}"></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`
    + `<div class="turnover-box span2" id="turnover-preview"></div>`,
    v => engine.updateInventoryBuy(data, {
      itemId: item.id,
      itemName: v.itemName,
      buyCostKRW: v.buyCostKRW,
      shipCostKRW: v.shipCostKRW || 0,
      walletId: v.walletId,
      buyDate: v.buyDate || null,
      note: v.note
    }),
    {
      label: item.itemName || 'hàng hóa',
      buttonText: 'Xóa hàng hóa',
      action: () => engine.deleteInventory(data, { itemId: item.id })
    },
    form => {
      const refresh = () => updateStockPreview(form, data, item);
      bindShipChips(form, refresh);
      ['buyCostKRW', 'shipCostKRW', 'buyDate'].forEach(name => {
        form.querySelector(`[name="${name}"]`)?.addEventListener('input', refresh);
        form.querySelector(`[name="${name}"]`)?.addEventListener('change', refresh);
      });
      refresh();
    }
  );
}

function openEditSoldModal(api, data, item) {
  const currentBuyWallet = buyWalletId(data, item.id);
  const currentSellWallet = sellWalletId(data, item.id);
  const sellCur = itemSellCurrency(item);
  const currentSellPrice = sellCur === 'KRW' ? n(item.sellPriceKRW) : n(item.sellPriceVND);
  const buyDateVal = parseYMD(item.buyDate) ? item.buyDate.trim() : '';
  const rawSellDate = item.sellDate || item.soldDate || localToday();
  const sellDateVal = parseYMD(rawSellDate) ? rawSellDate.trim() : localToday();

  openBusinessModal(
    api,
    'Sửa đơn đã bán',
    `<div class="field span2"><label>Tên hàng</label><input name="itemName" value="${esc(item.itemName)}" required></div>`
    + `<div class="field"><label>Giá mua (KRW)</label><input name="buyCostKRW" data-money value="${money(itemBuyCostKRW(item))}" required></div>`
    + `<div class="field"><label>Ví trừ KRW</label><select name="buyWalletId" required>${walletOptions(data, 'KRW', currentBuyWallet)}</select></div>`
    + shipFieldHtml(itemShipCostKRW(item))
    + `<div class="span2 segment-tabs two" style="margin:0">`
    + `<button class="segment ${sellCur === 'VND' ? 'active' : ''}" type="button" data-sell-cur="VND">Thu VND (Bán VN)</button>`
    + `<button class="segment ${sellCur === 'KRW' ? 'active' : ''}" type="button" data-sell-cur="KRW">Thu KRW (Bán Hàn)</button>`
    + `<input type="hidden" name="sellCurrency" value="${sellCur}">`
    + `</div>`
    + `<div class="field"><label id="sell-price-label">Giá bán (${sellCur})</label><input name="sellPrice" data-money value="${money(currentSellPrice)}" required></div>`
    + `<div class="field"><label id="sell-wallet-label">Ví nhận ${sellCur}</label><select name="sellWalletId" required>${walletOptions(data, sellCur, currentSellWallet)}</select></div>`
    + `<p class="hint span2" id="sell-equiv-hint" style="margin:-2px 0 0" hidden></p>`
    + `<div class="field"><label>Ngày mua (tùy chọn)</label><input name="buyDate" type="date" value="${esc(buyDateVal)}"></div>`
    + `<div class="field"><label>Ngày bán</label><input name="sellDate" type="date" value="${esc(sellDateVal)}" required></div>`
    + `<div class="date-warn span2" id="date-warning" hidden></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`
    + `<div class="turnover-box span2" id="turnover-preview"></div>`,
    v => engine.updateSoldInventory(data, {
      itemId: item.id,
      itemName: v.itemName,
      buyCostKRW: v.buyCostKRW,
      shipCostKRW: v.shipCostKRW || 0,
      buyWalletId: v.buyWalletId,
      sellCurrency: v.sellCurrency || 'VND',
      sellPrice: v.sellPrice,
      sellWalletId: v.sellWalletId,
      buyDate: v.buyDate || null,
      sellDate: v.sellDate,
      note: v.note
    }),
    {
      label: item.itemName || 'đơn đã bán',
      buttonText: 'Xóa đơn đã bán',
      action: () => engine.deleteInventory(data, { itemId: item.id })
    },
    form => {
      const refresh = () => updateSoldPreview(form, data, item);
      bindShipChips(form, refresh);
      const curInput = form.querySelector('[name="sellCurrency"]');
      const priceLabel = form.querySelector('#sell-price-label');
      const walletLabel = form.querySelector('#sell-wallet-label');
      const walletSel = form.querySelector('[name="sellWalletId"]');

      form.querySelectorAll('[data-sell-cur]').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextCur = btn.dataset.sellCur;
          if (curInput) curInput.value = nextCur;
          form.querySelectorAll('[data-sell-cur]').forEach(b => b.classList.toggle('active', b === btn));
          if (priceLabel) priceLabel.textContent = `Giá bán (${nextCur})`;
          if (walletLabel) walletLabel.textContent = `Ví nhận ${nextCur}`;
          if (walletSel) walletSel.innerHTML = walletOptions(data, nextCur, nextCur === sellCur ? currentSellWallet : '');
          refresh();
        });
      });

      ['buyCostKRW', 'shipCostKRW', 'sellPrice', 'buyDate', 'sellDate'].forEach(name => {
        form.querySelector(`[name="${name}"]`)?.addEventListener('input', refresh);
        form.querySelector(`[name="${name}"]`)?.addEventListener('change', refresh);
      });
      refresh();
    }
  );
}

function openSellModal(api, data, item) {
  const buyDateHint = parseYMD(item.buyDate) ? ` · Mua ${esc(item.buyDate)}` : '';
  const rate = currentRateOf(data);

  openBusinessModal(
    api,
    'Ghi nhận đã bán',
    `<p class="hint span2" style="margin:0"><strong>${esc(item.itemName)}</strong> · Vốn ${money(itemCostKRW(item))} KRW${buyDateHint}</p>`
    + `<div class="span2 segment-tabs two" style="margin:0">`
    + `<button class="segment active" type="button" data-sell-cur="VND">Thu VND (Bán VN)</button>`
    + `<button class="segment" type="button" data-sell-cur="KRW">Thu KRW (Bán Hàn)</button>`
    + `<input type="hidden" name="sellCurrency" value="VND">`
    + `</div>`
    + `<div class="field"><label id="sell-price-label">Giá bán (VND)</label><input name="sellPrice" data-money required></div>`
    + `<div class="field"><label id="sell-wallet-label">Ví nhận VND</label><select name="walletId" required>${walletOptions(data, 'VND')}</select></div>`
    + `<p class="hint span2" id="sell-equiv-hint" style="margin:-2px 0 0" hidden></p>`
    + shipFieldHtml(itemShipCostKRW(item))
    + `<div class="field span2"><label>Ngày bán</label><input name="sellDate" type="date" value="${localToday()}" required></div>`
    + `<div class="date-warn span2" id="sell-date-warning" hidden></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" value="${esc(item.note)}"></div>`,
    v => engine.sellInventory(data, {
      itemId: item.id,
      sellCurrency: v.sellCurrency || 'VND',
      sellPrice: v.sellPrice,
      shipCostKRW: v.shipCostKRW || 0,
      walletId: v.walletId,
      sellDate: v.sellDate,
      collected: v.sellPrice,
      note: v.note
    }),
    null,
    form => {
      bindShipChips(form);
      const curInput = form.querySelector('[name="sellCurrency"]');
      const priceLabel = form.querySelector('#sell-price-label');
      const walletLabel = form.querySelector('#sell-wallet-label');
      const walletSel = form.querySelector('[name="walletId"]');
      const priceInput = form.querySelector('[name="sellPrice"]');
      const equivEl = form.querySelector('#sell-equiv-hint');
      const warnEl = form.querySelector('#sell-date-warning');
      const sellDateInput = form.querySelector('[name="sellDate"]');

      const updateEquiv = () => {
        if (!equivEl) return;
        const cur = curInput?.value === 'KRW' ? 'KRW' : 'VND';
        const priceVal = number(priceInput?.value);
        if (cur === 'KRW' && priceVal > 0 && rate > 0) {
          equivEl.hidden = false;
          equivEl.textContent = `Quy đổi: ≈ ${money(priceVal * rate)} VND (tỷ giá ${rate})`;
        } else {
          equivEl.hidden = true;
        }
      };

      form.querySelectorAll('[data-sell-cur]').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextCur = btn.dataset.sellCur;
          if (curInput) curInput.value = nextCur;
          form.querySelectorAll('[data-sell-cur]').forEach(b => b.classList.toggle('active', b === btn));
          if (priceLabel) priceLabel.textContent = `Giá bán (${nextCur})`;
          if (walletLabel) walletLabel.textContent = `Ví nhận ${nextCur}`;
          if (walletSel) walletSel.innerHTML = walletOptions(data, nextCur);
          updateEquiv();
        });
      });

      priceInput?.addEventListener('input', updateEquiv);

      const checkDate = () => {
        if (!warnEl || !parseYMD(item.buyDate)) return;
        const diff = diffDaysYMD(item.buyDate, sellDateInput?.value || '');
        if (diff !== null && diff < 0) {
          warnEl.hidden = false;
          warnEl.textContent = `⚠ Ngày bán đang trước ngày mua (${item.buyDate}) — đơn sẽ bị loại khỏi Xoay vòng TB.`;
        } else {
          warnEl.hidden = true;
        }
      };
      sellDateInput?.addEventListener('input', checkDate);
      sellDateInput?.addEventListener('change', checkDate);
      checkDate();
    }
  );
}

export function render(state) {
  const data = state.data;
  const stock = data.inventory.filter(i => i.status === 'in_stock').slice().reverse();
  const sold = data.inventory.filter(i => i.status === 'sold').slice().reverse();
  const visibleStock = stock.filter(i => matchesSearch(i, searchQuery));
  const visibleSold = sold.filter(i => matchesSearch(i, searchQuery));
  const stockKRW = stock.reduce((s, i) => s + itemCostKRW(i), 0);
  const profit = engine.businessProfit(data);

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
    + `<div id="business-kpi">${renderKpiBlock(activeSection, activeSection === 'sold' ? visibleSold : visibleStock, data)}</div>`
    + `<input class="quick-search" id="business-search" value="${esc(searchQuery)}" placeholder="Tìm tên hàng hoặc ghi chú...">`
    + `<div class="biz-list ${activeSection === 'stock' ? 'active' : ''}" data-list="stock">`
    + (stock.length ? stock.map(i => renderCard(data, i, false)).join('') : '<div class="empty">Chưa có hàng tồn.</div>')
    + `<div class="empty" id="stock-empty-search" hidden>Không tìm thấy hàng phù hợp.</div>`
    + `</div>`
    + `<div class="biz-list ${activeSection === 'sold' ? 'active' : ''}" data-list="sold">`
    + (sold.length ? sold.map(i => renderCard(data, i, true)).join('') : '<div class="empty">Chưa có hàng đã bán.</div>')
    + `<div class="empty" id="sold-empty-search" hidden>Không tìm thấy đơn phù hợp.</div>`
    + `</div>`;
}

export function bind(root, api) {
  const data = api.data;
  const stockAll = data.inventory.filter(i => i.status === 'in_stock').slice().reverse();
  const soldAll = data.inventory.filter(i => i.status === 'sold').slice().reverse();

  const updateFilteredUI = () => {
    const keyword = searchQuery.trim().toLowerCase();
    root.querySelectorAll('[data-item]').forEach(card => {
      card.hidden = Boolean(keyword && !card.dataset.search.includes(keyword));
    });
    const visibleStock = stockAll.filter(i => matchesSearch(i, keyword));
    const visibleSold = soldAll.filter(i => matchesSearch(i, keyword));
    const kpiEl = root.querySelector('#business-kpi');
    if (kpiEl) {
      kpiEl.innerHTML = renderKpiBlock(activeSection, activeSection === 'sold' ? visibleSold : visibleStock, data);
    }
    const stockEmpty = root.querySelector('#stock-empty-search');
    if (stockEmpty) stockEmpty.hidden = !(stockAll.length > 0 && visibleStock.length === 0);
    const soldEmpty = root.querySelector('#sold-empty-search');
    if (soldEmpty) soldEmpty.hidden = !(soldAll.length > 0 && visibleSold.length === 0);
  };

  root.querySelector('#add-item')?.addEventListener('click', () => openAddModal(api, data));

  root.querySelectorAll('[data-section]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeSection = btn.dataset.section;
      root.querySelectorAll('[data-section]').forEach(b => b.classList.toggle('active', b === btn));
      root.querySelectorAll('[data-list]').forEach(list => list.classList.toggle('active', list.dataset.list === activeSection));
      updateFilteredUI();
    });
  });

  const searchEl = root.querySelector('#business-search');
  searchEl?.addEventListener('input', e => {
    searchQuery = e.target.value;
    updateFilteredUI();
  });
  updateFilteredUI();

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
