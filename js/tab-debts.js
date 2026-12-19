import { number } from './utils.js';

let activeDir = 'receivable';
let showSettled = false;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const STATUS_LABEL = {
  open: ['Chưa xong', 'amber'],
  partial: ['Trả 1 phần', ''],
  settled: ['Đã xong', 'green']
};

function openDebtModal(api, debt = null) {
  const editing = Boolean(debt);
  const today = new Date().toISOString().slice(0, 10);
  const fmt = v => (number(v) ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(number(v))) : '');

  api.openModal(
    `<div class="modal-head"><h2>${editing ? 'Sửa khoản công nợ' : 'Tạo khoản công nợ'}</h2><button class="close" type="button">×</button></div>`
    + `<form id="debt-form" class="form-grid compact">`
    + `<div class="field"><label>Loại</label><select name="direction">`
    + `<option value="receivable"${(!debt || debt.direction === 'receivable') ? ' selected' : ''}>Phải thu</option>`
    + `<option value="payable"${debt?.direction === 'payable' ? ' selected' : ''}>Phải trả</option>`
    + `</select></div>`
    + `<div class="field"><label>Tiền tệ</label><select name="currency">`
    + `<option value="VND"${(!debt || debt.currency === 'VND') ? ' selected' : ''}>VND</option>`
    + `<option value="KRW"${debt?.currency === 'KRW' ? ' selected' : ''}>KRW</option>`
    + `</select></div>`
    + `<div class="field span2"><label>Người / đối tác</label><input name="person" value="${esc(debt?.person || '')}" required></div>`
    + `<div class="field"><label>Số tiền gốc</label><input name="principal" data-money value="${editing ? fmt(debt.principal) : ''}" required></div>`
    + `<div class="field"><label>Đã thu / đã trả</label><input name="paid" data-money value="${editing ? fmt(debt.paid) : '0'}"></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${esc(debt?.date || today)}"></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note" value="${esc(debt?.note || '')}"></div>`
    + (editing ? `<button id="delete-debt" class="btn danger span2" type="button">Xóa công nợ</button>` : '')
    + `<button class="btn primary span2" type="submit">${editing ? 'Lưu thay đổi' : 'Tạo công nợ'}</button>`
    + `</form>`
  );

  const form = document.querySelector('#debt-form');
  form?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => {
      if (editing) {
        api.engine.updateDebt(api.data, { debtId: debt.id, ...values });
      } else {
        api.engine.createDebt(api.data, values);
      }
      api.closeModal();
    });
  });

  if (editing) {
    document.querySelector('#delete-debt')?.addEventListener('click', () => {
      api.closeModal();
      api.deleteWithUndo(`công nợ ${debt.person}`, () => {
        api.engine.deleteDebt(api.data, debt.id);
      });
    });
  }
}

export function render(state, h) {
  const summary = h.summary;
  const all = state.data.debts || [];
  const openRec = all.filter(d => d.direction === 'receivable' && d.status !== 'settled');
  const openPay = all.filter(d => d.direction === 'payable' && d.status !== 'settled');

  const list = all
    .filter(d => d.direction === activeDir && (showSettled || d.status !== 'settled'))
    .slice()
    .reverse();

  return `<h1 class="page-title">Công nợ</h1>`
    + `<div class="biz-summary">`
    + `<div><span class="metric-label">Phải thu</span><strong class="metric positive">${h.money(summary.receivablesVND, 'VND')}</strong></div>`
    + `<div><span class="metric-label">Phải trả</span><strong class="metric negative">${h.money(summary.payablesVND, 'VND')}</strong></div>`
    + `<button class="btn primary" id="add-debt" type="button">+ Tạo nợ</button>`
    + `</div>`
    + `<div class="segment-tabs two">`
    + `<button class="segment ${activeDir === 'receivable' ? 'active' : ''}" data-debt-dir="receivable" type="button">Phải thu (${openRec.length})</button>`
    + `<button class="segment ${activeDir === 'payable' ? 'active' : ''}" data-debt-dir="payable" type="button">Phải trả (${openPay.length})</button>`
    + `</div>`
    + `<div class="filter-row">`
    + `<span class="hint">${activeDir === 'receivable' ? 'Khoản khách/người khác nợ mình' : 'Khoản mình cần trả'}</span>`
    + `<label class="check-inline"><input id="toggle-settled" type="checkbox"${showSettled ? ' checked' : ''}> Hiện đã xong</label>`
    + `</div>`
    + `<div class="biz-list active">${list.length ? list.map(d => {
      const remaining = Math.max(h.n(d.principal) - h.n(d.paid), 0);
      const [statusText, pillCls] = STATUS_LABEL[d.status] || ['Đang mở', ''];
      const action = d.direction === 'receivable' ? 'collect' : 'repay';
      return `<article class="biz-card">`
        + `<div class="biz-info">`
        + `<div class="biz-row"><strong>${h.esc(d.person)}</strong><span class="pill ${pillCls}">${statusText}</span><span class="pill gray">${d.currency}</span></div>`
        + `<strong class="${d.direction === 'receivable' ? 'positive' : 'negative'}">${d.status === 'settled' ? '0 ' + d.currency : `Còn ${h.money(remaining, d.currency)}`}</strong>`
        + `<span class="hint">Gốc ${h.money(d.principal, d.currency)} · Đã ${action === 'collect' ? 'thu' : 'trả'} ${h.money(d.paid, d.currency)} · ${h.esc(d.date)}</span>`
        + (d.note ? `<span class="hint">${h.esc(d.note)}</span>` : '')
        + `</div>`
        + `<div class="biz-actions">`
        + (d.status !== 'settled' ? `<button class="btn small success" type="button" data-debt-action="${action}" data-debt-id="${h.esc(d.id)}">${action === 'collect' ? 'Thu' : 'Trả'}</button>` : '')
        + `<button class="btn small" type="button" data-edit-debt="${h.esc(d.id)}">Sửa</button>`
        + `</div>`
        + `</article>`;
    }).join('') : '<div class="empty">Không có khoản công nợ nào.</div>'}</div>`;
}

export function bind(root, api) {
  root.querySelector('#add-debt')?.addEventListener('click', () => openDebtModal(api));

  root.querySelectorAll('[data-debt-dir]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeDir = btn.dataset.debtDir;
      api.render();
    });
  });

  root.querySelector('#toggle-settled')?.addEventListener('change', e => {
    showSettled = e.target.checked;
    api.render();
  });

  root.querySelectorAll('[data-debt-action]').forEach(btn => {
    btn.addEventListener('click', () => api.openDebtPayment(btn.dataset.debtId, btn.dataset.debtAction));
  });

  root.querySelectorAll('[data-edit-debt]').forEach(btn => {
    btn.addEventListener('click', () => {
      const debt = api.data.debts.find(item => item.id === btn.dataset.editDebt);
      if (debt) openDebtModal(api, debt);
    });
  });
}
