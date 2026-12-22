import { renderProfitChart } from './chart.js';

const n = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const money = (value, currency = 'VND') => `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(n(value)))} ${currency}`;

function dateText(value) {
  if (!value) return 'Chưa đặt';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? 'Chưa đặt' : new Intl.DateTimeFormat('vi-VN').format(date);
}

function personalAndFx(data) {
  return (data.ledger || []).reduce((sum, entry) => {
    const rate = n(entry.bookRate) || n(data.settings.currentExchangeRate) || 18.5;
    if (entry.type === 'income') return sum + n(entry.destAmount) * (entry.destCurrency === 'KRW' ? rate : 1);
    if (entry.type === 'personal_expense') return sum - n(entry.sourceAmount) * (entry.sourceCurrency === 'KRW' ? rate : 1);
    if (entry.type === 'fx_exchange') return sum + n(entry.fxRealizedVND);
    return sum;
  }, 0);
}

function totalProfit(data, summary) {
  return n(summary.businessProfitVND) + personalAndFx(data);
}

function recentAverage(data) {
  const from = Date.now() - 30 * 86400000;
  let total = 0;
  const fallbackRate = n(data.settings?.currentExchangeRate) || 18.5;
  (data.inventory || [])
    .filter(item => item.status === 'sold' && new Date(`${item.sellDate}T23:59:59`).getTime() >= from)
    .forEach(item => {
      const buyRate = n(item.buyRate) || fallbackRate;
      const sellRate = n(item.sellRate) || buyRate;
      const revVND = String(item.sellCurrency || 'VND').toUpperCase() === 'KRW'
        ? (n(item.sellPriceVND) > 0 ? n(item.sellPriceVND) : n(item.sellPriceKRW) * sellRate)
        : n(item.sellPriceVND);
      const costVND = (n(item.buyPriceKRW) + n(item.extraCostKRW) + n(item.shipCostKRW)) * buyRate;
      total += revVND - costVND;
    });
  (data.ledger || []).forEach(entry => {
    if (new Date(`${entry.date}T23:59:59`).getTime() < from) return;
    const rate = n(entry.bookRate) || n(data.settings.currentExchangeRate) || 18.5;
    if (entry.type === 'biz_expense') total -= n(entry.destAmount) * (entry.destCurrency === 'KRW' ? rate : 1);
    if (entry.type === 'income') total += n(entry.destAmount) * (entry.destCurrency === 'KRW' ? rate : 1);
    if (entry.type === 'personal_expense') total -= n(entry.sourceAmount) * (entry.sourceCurrency === 'KRW' ? rate : 1);
    if (entry.type === 'fx_exchange') total += n(entry.fxRealizedVND);
  });
  return total / 30;
}

function summaryCards(summary, data) {
  const personal = personalAndFx(data);
  return `<div class="summary-strip">`
    + `<div><span>Lãi kinh doanh</span><strong class="${n(summary.businessProfitVND) >= 0 ? 'positive' : 'negative'}">${money(summary.businessProfitVND)}</strong></div>`
    + `<div><span>Thu - Chi cá nhân</span><strong class="${personal >= 0 ? 'positive' : 'negative'}">${money(personal)}</strong></div>`
    + `<div><span>Tài sản ròng</span><strong>${money(summary.netWorthVND)}</strong></div>`
    + `<div><span>Ví KRW / Ví VND</span><strong>${money(summary.walletKRW, 'KRW')} / ${money(summary.walletVND)}</strong></div>`
    + `</div>`;
}

export function render(state) {
  const data = state.data;
  const summary = state.summary;
  const current = totalProfit(data, summary);
  const target = Math.max(0, n(data.settings.targetProfitVND));
  const progress = target > 0 ? Math.max(0, Math.min(100, (current / target) * 100)) : 0;
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - progress / 100);
  const remaining = Math.max(target - current, 0);

  const targetDate = data.settings.targetDate;
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetMs = targetDate ? new Date(`${targetDate}T00:00:00`).getTime() : NaN;
  const hasDate = Boolean(targetDate && !Number.isNaN(targetMs));
  const days = hasDate ? Math.ceil((targetMs - todayMs) / 86400000) : null;
  const dailyRequired = hasDate ? (days > 0 ? Math.ceil(remaining / days) : remaining) : null;
  const actualDaily = recentAverage(data);
  const onTrack = hasDate ? actualDaily >= dailyRequired : actualDaily > 0;
  const statusText = hasDate ? (onTrack ? 'Đạt tiến độ' : 'Đang chậm') : (actualDaily > 0 ? 'Đang tăng' : 'Chưa đặt hạn');

  return `<h1 class="page-title">Mục tiêu</h1>`
    + `<section class="card goal-card">`
    + `<div class="goal-progress"><svg class="progress-ring" viewBox="0 0 110 110" role="img" aria-label="Tiến độ ${progress.toFixed(0)}%">`
    + `<circle class="progress-track" cx="55" cy="55" r="${radius}"/>`
    + `<circle class="progress-value" cx="55" cy="55" r="${radius}" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"/>`
    + `<text class="progress-number" x="55" y="57" text-anchor="middle">${progress.toFixed(0)}%</text>`
    + `<text class="progress-caption" x="55" y="70" text-anchor="middle">TIẾN ĐỘ</text>`
    + `</svg></div>`
    + `<div class="goal-copy"><span class="metric-label">Mốc mục tiêu</span><div class="metric">${money(target)}</div>`
    + `<div class="goal-meta"><span>Đã đạt: <strong>${money(current)}</strong></span><span>Còn thiếu: <strong>${money(remaining)}</strong></span></div></div>`
    + `</section>`
    + `<div class="grid two goal-metrics">`
    + `<div class="card"><div class="metric-label">Ngày đích</div><div class="metric">${hasDate ? dateText(targetDate) : 'Chưa đặt'}</div>`
    + `<div class="hint">${hasDate ? (days >= 0 ? `Còn ${days} ngày` : `Quá hạn ${Math.abs(days)} ngày`) : 'Đặt ngày mục tiêu trong ⚙️'}</div></div>`
    + `<div class="card"><div class="metric-label">Lãi/ngày cần đạt</div><div class="metric">${hasDate ? money(dailyRequired) : '—'}</div>`
    + `<div class="hint">Thực tế: ${money(actualDaily)}/ngày · <span class="progress-dot ${onTrack ? 'good' : 'bad'}"></span> ${statusText}</div></div>`
    + `</div>`
    + `<div class="card chart-card"><div id="goals-profit-chart"></div></div>`
    + summaryCards(summary, data);
}

export function bind(root, api) {
  renderProfitChart(root.querySelector('#goals-profit-chart'), api.data, {
    title: 'Lãi/Lỗ tổng hợp',
    mode: 'total',
    secondary: (point, running) => running,
    secondaryLabel: 'Lãi lũy kế',
    secondaryUnit: 'VND'
  });
}
