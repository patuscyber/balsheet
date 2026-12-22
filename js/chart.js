const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[char]));
const money = value => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(num(value)));

const PERIODS = [
  ['day', 'Ngày', 7],
  ['week', 'Tuần', 6],
  ['month', 'Tháng', 12],
  ['year', 'Năm', 5]
];

function localMidnight(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function parseLocalDate(str) {
  if (!str) return null;
  const parts = String(str).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(p => !Number.isFinite(p))) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return Number.isNaN(d.getTime()) ? null : d;
}

function compact(value) {
  const amount = num(value);
  const abs = Math.abs(amount);
  if (abs >= 1000000) return `${(amount / 1000000).toFixed(1).replace(/\.0$/, '')}tr`;
  if (abs >= 1000) return `${(amount / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(amount));
}

function makePoints(data, key, mode = 'business') {
  const now = new Date();
  const todayMs = localMidnight(now);
  const yearNow = now.getFullYear();

  let labels = [];
  if (key === 'day') {
    labels = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(todayMs - (6 - i) * 86400000);
      return `${d.getDate()}/${d.getMonth() + 1}`;
    });
  } else if (key === 'week') {
    labels = ['T-5', 'T-4', 'T-3', 'T-2', 'T-1', 'Nay'];
  } else if (key === 'month') {
    labels = Array.from({ length: 12 }, (_, i) => `T${i + 1}`);
  } else {
    labels = Array.from({ length: 5 }, (_, i) => String(yearNow - 4 + i));
  }

  const items = labels.map(label => ({ label, profit: 0, orders: 0 }));

  const add = (dateStr, value, orders = 0) => {
    const parsed = parseLocalDate(dateStr);
    if (!parsed) return;
    const parsedMs = parsed.getTime();
    let idx = -1;
    if (key === 'day') {
      const diff = Math.round((todayMs - parsedMs) / 86400000);
      idx = 6 - diff;
    } else if (key === 'week') {
      const diff = Math.floor((todayMs - parsedMs) / 86400000);
      if (diff >= 0) idx = 5 - Math.floor(diff / 7);
    } else if (key === 'month') {
      if (parsed.getFullYear() === yearNow) idx = parsed.getMonth();
    } else {
      idx = parsed.getFullYear() - (yearNow - 4);
    }
    if (idx < 0 || idx >= items.length) return;
    items[idx].profit += num(value);
    items[idx].orders += num(orders);
  };

  (data.inventory || []).forEach(item => {
    if (item.status !== 'sold') return;
    const fallbackRate = num(data.settings?.currentExchangeRate) || 18.5;
    const buyRate = num(item.buyRate) || fallbackRate;
    const sellRate = num(item.sellRate) || buyRate;
    const revVND = String(item.sellCurrency || 'VND').toUpperCase() === 'KRW'
      ? (num(item.sellPriceVND) > 0 ? num(item.sellPriceVND) : num(item.sellPriceKRW) * sellRate)
      : num(item.sellPriceVND);
    const costVND = (num(item.buyPriceKRW) + num(item.extraCostKRW) + num(item.shipCostKRW)) * buyRate;
    add(item.sellDate, revVND - costVND, 1);
  });

  (data.ledger || []).forEach(entry => {
    const rate = num(entry.bookRate) || num(data.settings?.currentExchangeRate) || 18.5;
    if (entry.type === 'biz_expense') {
      const vnd = num(entry.destAmount) * (entry.destCurrency === 'KRW' ? rate : 1);
      add(entry.date, -vnd, 0);
    }
    if (mode === 'total') {
      if (entry.type === 'income') {
        const vnd = num(entry.destAmount) * (entry.destCurrency === 'KRW' ? rate : 1);
        add(entry.date, vnd, 0);
      } else if (entry.type === 'personal_expense') {
        const vnd = num(entry.sourceAmount) * (entry.sourceCurrency === 'KRW' ? rate : 1);
        add(entry.date, -vnd, 0);
      } else if (entry.type === 'fx_exchange') {
        add(entry.date, num(entry.fxRealizedVND), 0);
      }
    }
  });

  return items;
}

function drawSvg(items, lineValues, title) {
  const W = 360;
  const H = 165;
  const padL = 38;
  const padR = 32;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const slotW = plotW / Math.max(1, items.length);
  const barW = Math.max(8, Math.min(22, slotW * 0.56));
  const cx = i => padL + slotW * i + slotW / 2;

  const values = items.map(item => num(item.profit));
  const hasLoss = values.some(v => v < 0);
  const minVal = hasLoss ? Math.min(0, ...values) : 0;
  const maxVal = Math.max(1, ...values);
  const valRange = Math.max(1, maxVal - minVal);
  const y = v => padT + ((maxVal - v) / valRange) * plotH;
  const zeroY = y(0);

  const lineHasNeg = lineValues.some(v => v < 0);
  const lineMin = lineHasNeg ? Math.min(0, ...lineValues) : 0;
  const lineMax = Math.max(1, ...lineValues);
  const lineRange = Math.max(1, lineMax - lineMin);
  const lineY = v => padT + ((lineMax - v) / lineRange) * plotH;

  const ticks = hasLoss ? [maxVal, 0, minVal] : [maxVal, maxVal / 2, 0];
  const grid = ticks.map(v => {
    const ty = y(v);
    return `<line class="chart-grid" x1="${padL}" y1="${ty}" x2="${W - padR}" y2="${ty}"/>`
      + `<text class="chart-axis" x="${padL - 4}" y="${ty + 3}" text-anchor="end">${esc(compact(v))}</text>`;
  }).join('');

  const bars = items.map((item, i) => {
    const val = num(item.profit);
    const vy = y(val);
    const rectY = Math.min(vy, zeroY);
    const rectH = val === 0 ? 0 : Math.max(2, Math.abs(zeroY - vy));
    return `<g class="chart-point" data-idx="${i}" tabindex="0">`
      + `<rect x="${padL + slotW * i}" y="${padT}" width="${slotW}" height="${plotH}" fill="transparent"/>`
      + (rectH > 0 ? `<rect class="chart-bar ${val >= 0 ? 'profit' : 'loss'}" x="${cx(i) - barW / 2}" y="${rectY}" width="${barW}" height="${rectH}" rx="2"/>` : '')
      + `</g>`;
  }).join('');

  const path = lineValues.map((v, i) => `${i ? 'L' : 'M'}${cx(i).toFixed(1)} ${lineY(v).toFixed(1)}`).join(' ');
  const dots = lineValues.map((v, i) => `<circle class="chart-secondary-dot" cx="${cx(i).toFixed(1)}" cy="${lineY(v).toFixed(1)}" r="2.4"/>`).join('');
  const labels = items.map((item, i) => `<text class="chart-label" x="${cx(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(item.label)}</text>`).join('');

  return `<svg class="chart-svg" viewBox="0 0 360 165" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(title)}">`
    + grid
    + `<line class="chart-zero" x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}"/>`
    + `<text class="chart-right-axis" x="${W - padR + 4}" y="${padT + 5}">${esc(compact(lineMax))}</text>`
    + `<text class="chart-right-axis" x="${W - padR + 4}" y="${padT + plotH + 3}">${esc(compact(lineMin))}</text>`
    + bars
    + `<path class="chart-secondary-line" d="${path}"/>`
    + dots
    + labels
    + `</svg>`;
}

export function renderProfitChart(container, data, options = {}) {
  if (!container) return;
  const title = options.title || 'Lãi/Lỗ';
  const mode = options.mode || 'business';
  const secondary = typeof options.secondary === 'function' ? options.secondary : item => item.orders;
  const secondaryLabel = options.secondaryLabel || (mode === 'total' ? 'Lãi lũy kế' : 'Số đơn');
  const secondaryUnit = options.secondaryUnit || (mode === 'total' ? 'VND' : 'đơn');
  const collapsible = Boolean(options.collapsible);
  let collapsed = Boolean(options.collapsed);
  let selectedPeriod = container.dataset.period || 'month';

  const draw = () => {
    container.dataset.period = selectedPeriod;
    const card = container.closest('.chart-card');
    if (card) card.classList.toggle('collapsed', collapsed);

    const items = makePoints(data, selectedPeriod, mode);
    const total = items.reduce((sum, item) => sum + item.profit, 0);
    let running = 0;
    const lineValues = items.map(item => {
      running += item.profit;
      return num(secondary(item, running));
    });

    const toggleBtn = collapsible
      ? `<button class="btn small" type="button" data-chart-toggle>${collapsed ? 'Mở rộng' : 'Thu gọn'}</button>`
      : '';

    container.innerHTML = `<div class="chart-head"><strong>${esc(title)}</strong><span class="chart-total ${total >= 0 ? 'positive' : 'negative'}">${total > 0 ? '+' : ''}${money(total)} VND</span>${toggleBtn}</div>`
      + `<div class="chart-body">`
      + `<div class="chart-periods">${PERIODS.map(([k, lbl]) => `<button class="chart-period ${k === selectedPeriod ? 'active' : ''}" type="button" data-period="${k}">${lbl}</button>`).join('')}</div>`
      + `<div class="chart-detail" data-chart-detail>Chạm cột xem chi tiết · Đường cam: ${esc(secondaryLabel)}</div>`
      + drawSvg(items, lineValues, title)
      + `<div class="chart-legend"><span><i class="legend-square"></i>Lãi/Lỗ</span><span><i class="legend-line"></i>${esc(secondaryLabel)}</span></div>`
      + `</div>`;

    container.querySelector('[data-chart-toggle]')?.addEventListener('click', () => {
      collapsed = !collapsed;
      if (typeof options.onToggleCollapse === 'function') options.onToggleCollapse(collapsed);
      draw();
    });

    container.querySelectorAll('[data-period]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedPeriod = btn.dataset.period;
        draw();
      });
    });

    const detailEl = container.querySelector('[data-chart-detail]');
    container.querySelectorAll('.chart-point').forEach(point => {
      const showDetail = () => {
        const idx = Number(point.dataset.idx);
        const item = items[idx];
        if (!item || !detailEl) return;
        container.querySelectorAll('.chart-point').forEach(el => el.classList.toggle('selected', el === point));
        const sign = item.profit > 0 ? '+' : '';
        const secVal = lineValues[idx];
        const secText = secondaryUnit === 'VND' ? `${money(secVal)} VND` : `${Math.round(secVal)} ${secondaryUnit}`;
        detailEl.textContent = `${item.label}: ${sign}${money(item.profit)} VND · ${secondaryLabel}: ${secText}`;
      };
      point.addEventListener('click', showDetail);
      point.addEventListener('focus', showDetail);
    });
  };

  draw();
}
