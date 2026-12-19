import { number } from './utils.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

function openReconcileModal(api, walletSummary) {
  const current = number(walletSummary.balance);
  const currency = walletSummary.currency;
  const fmt = v => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(number(v)));
  const today = new Date().toISOString().slice(0, 10);

  api.openModal(
    `<div class="modal-head"><h2>Đối soát ví: ${esc(walletSummary.name)}</h2><button class="close" type="button">×</button></div>`
    + `<p class="hint" style="margin-top:0">Số dư trên sổ hiện tại: <strong>${fmt(current)} ${currency}</strong></p>`
    + `<form id="reconcile-form" class="form-grid compact">`
    + `<div class="field span2"><label>Số dư thực tế (${currency})</label><input name="actualAmount" id="rec-amount" data-money value="${fmt(current)}" required></div>`
    + `<p class="hint span2" id="rec-diff" style="margin:0">Chênh lệch: 0 ${currency}</p>`
    + `<label class="check-row span2" id="rec-shortage-wrap" hidden><input type="checkbox" name="treatShortageAsExpense" id="rec-shortage"> Tính phần hụt vào Chi tiêu quên ghi</label>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note" placeholder="Đối soát cuối tuần..."></div>`
    + `<button class="btn primary span2" type="submit">Cập nhật số dư</button>`
    + `</form>`
  );

  const amountInput = document.querySelector('#rec-amount');
  const diffEl = document.querySelector('#rec-diff');
  const shortageWrap = document.querySelector('#rec-shortage-wrap');
  const shortageChk = document.querySelector('#rec-shortage');

  const updateDiff = () => {
    const actual = number(amountInput?.value);
    const diff = actual - current;
    if (diffEl) {
      const sign = diff > 0 ? '+' : '';
      diffEl.innerHTML = `Chênh lệch: <strong class="${diff > 0 ? 'positive' : diff < 0 ? 'negative' : ''}">${sign}${fmt(diff)} ${currency}</strong>`;
    }
    if (shortageWrap) {
      shortageWrap.hidden = !(diff < 0);
      if (!(diff < 0) && shortageChk) shortageChk.checked = false;
    }
  };
  amountInput?.addEventListener('input', updateDiff);
  updateDiff();

  document.querySelector('#reconcile-form')?.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const form = e.currentTarget;
      const actualAmount = number(form.querySelector('[name="actualAmount"]')?.value);
      const date = form.querySelector('[name="date"]')?.value || today;
      const note = form.querySelector('[name="note"]')?.value?.trim() || '';
      const treatShortageAsExpense = Boolean(shortageChk?.checked);
      const entry = api.engine.addAdjustmentBalance(api.data, {
        walletId: walletSummary.id,
        actualAmount,
        date,
        note,
        treatShortageAsExpense
      });
      api.closeModal();
      if (entry) {
        api.persist();
        api.toast(treatShortageAsExpense ? 'Đã ghi phần hụt vào chi tiêu.' : 'Đã đối soát số dư ví.');
      } else {
        api.toast('Số dư không thay đổi.');
      }
    } catch (error) {
      api.toast(error.message || 'Không thể cập nhật số dư.', true);
    }
  });
}

export function render(state, h) {
  const summary = h.summary;
  const snapshots = state.data.snapshots.slice().reverse();

  return `<h1 class="page-title">Tài sản</h1><p class="page-subtitle">Số dư ví, tồn kho, công nợ và chốt sổ.</p>`
    + `<div class="grid two">`
    + `<div class="card"><div class="metric-label">Ví VND</div><div class="metric">${h.money(summary.walletVND, 'VND')}</div></div>`
    + `<div class="card"><div class="metric-label">Ví KRW</div><div class="metric">${h.money(summary.walletKRW, 'KRW')}</div></div>`
    + `<div class="card"><div class="metric-label">Tài sản ròng</div><div class="metric positive">${h.money(summary.netWorthVND, 'VND')}</div></div>`
    + `<div class="card"><div class="metric-label">Phải thu / Phải trả</div><div class="metric">${h.money(summary.receivablesVND, 'VND')} / ${h.money(summary.payablesVND, 'VND')}</div></div>`
    + `</div>`
    + `<div class="card"><h2 class="card-title">Số dư từng ví</h2>`
    + `<div class="table-wrap"><table class="data-table"><thead><tr><th>Ví</th><th>Loại</th><th>Số dư</th><th></th></tr></thead><tbody>`
    + summary.walletsSummary.filter(w => !w.hidden).map(w => `<tr>`
      + `<td><strong>${h.esc(w.name)}</strong></td>`
      + `<td><span class="pill">${w.currency}</span></td>`
      + `<td><strong>${h.money(w.balance, w.currency)}</strong></td>`
      + `<td><button class="btn small" type="button" data-reconcile="${h.esc(w.id)}">Đối soát</button></td>`
      + `</tr>`).join('')
    + `</tbody></table></div><p class="hint">Bấm Đối soát để chốt nhanh theo tiền thật và tùy chọn tính phần hụt vào chi tiêu.</p></div>`
    + `<div class="card"><h2 class="card-title">Chốt sổ kỳ</h2>`
    + `<form data-form="snapshot" class="form-grid two">`
    + `<div class="field"><label>Kỳ</label><input name="periodKey" placeholder="2026-12" required></div>`
    + `<div class="field"><label>Tỷ giá chốt</label><input name="closingRate" type="number" min="0.000001" step="any" value="${h.n(state.data.settings.currentExchangeRate)}" required></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note"></div>`
    + `<div class="actions"><button class="btn primary" type="submit">Chốt sổ bất biến</button></div>`
    + `</form>`
    + (snapshots.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Kỳ</th><th>Đóng lúc</th><th>Tài sản ròng</th></tr></thead><tbody>${snapshots.map(s => `<tr><td>${h.esc(s.periodKey)}</td><td>${new Date(s.closedAt).toLocaleString('vi-VN')}</td><td>${h.money(s.netWorthVND, 'VND')}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Chưa có kỳ chốt.</div>')
    + `</div>`;
}

export function bind(root, api) {
  root.querySelector('[data-form="snapshot"]')?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => api.engine.closePeriod(api.data, values));
  });

  const summary = api.engine.calculateSummary(api.data);
  root.querySelectorAll('[data-reconcile]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = summary.walletsSummary.find(w => w.id === btn.dataset.reconcile);
      if (target) openReconcileModal(api, target);
    });
  });
}
