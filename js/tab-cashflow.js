import { number } from './utils.js';

let activeFilter = 'all';
let searchQuery = '';

const QUICK_CHIPS = ['Ăn uống', 'Đi lại', 'Cafe', 'Mua sắm', 'Gửi nhà'];

const TYPE_META = {
  personal_expense: { label: 'Chi cá nhân', pill: 'red', group: 'expense' },
  biz_expense: { label: 'Chi KD', pill: 'red', group: 'expense' },
  gift: { label: 'Quà tặng', pill: 'red', group: 'expense' },
  income: { label: 'Thu nhập', pill: 'green', group: 'income' },
  transfer: { label: 'Chuyển tiền', pill: 'gray', group: 'move' },
  fx_exchange: { label: 'Đổi KRW→VND', pill: 'amber', group: 'move' },
  adjustment: { label: 'Điều chỉnh', pill: 'gray', group: 'move' },
  opening_balance: { label: 'Đầu kỳ', pill: 'gray', group: 'move' }
};

function fxStats(data) {
  const entries = (data.ledger || []).filter(e => e.type === 'fx_exchange' && number(e.sourceAmount) > 0 && number(e.destAmount) > 0);
  if (!entries.length) return null;
  const totalKrw = entries.reduce((s, e) => s + number(e.sourceAmount), 0);
  const totalVnd = entries.reduce((s, e) => s + number(e.destAmount), 0);
  const last = entries[entries.length - 1];
  return {
    avgRate: totalKrw > 0 ? totalVnd / totalKrw : 0,
    lastRate: number(last.destAmount) / number(last.sourceAmount),
    count: entries.length
  };
}

function walletName(data, id) {
  return data.wallets.find(w => w.id === id)?.name || '';
}

function cashflowEntries(data) {
  return (data.ledger || [])
    .filter(e => Boolean(TYPE_META[e.type]))
    .slice()
    .reverse();
}

function openCashflowModal(api) {
  const data = api.data;
  const rate = number(data.settings.currentExchangeRate, 18.5);
  const fx = fxStats(data);
  const today = new Date().toISOString().slice(0, 10);

  api.openModal(
    `<div class="modal-head"><h2>Thêm thu chi</h2><button class="close" type="button">×</button></div>`
    + `<div class="segment-tabs" role="tablist">`
    + `<button class="segment active" data-cf-tab="personal" type="button">Chi cá nhân</button>`
    + `<button class="segment" data-cf-tab="income" type="button">Thu nhập</button>`
    + `<button class="segment" data-cf-tab="movement" type="button">Chuyển / Đổi</button>`
    + `</div>`

    + `<section class="cash-section active" data-cf-panel="personal">`
    + `<form id="cf-expense" class="form-grid compact">`
    + `<div class="field"><label>Ví chi</label><select name="walletId" required>${api.walletOptions('ALL')}</select></div>`
    + `<div class="field"><label>Số tiền</label><input name="amount" data-money required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note" id="cf-expense-note" placeholder="Ăn uống, đi lại..."></div>`
    + `<div class="span2 chips">${QUICK_CHIPS.map(c => `<button class="chip" type="button" data-chip="${c}">${c}</button>`).join('')}</div>`
    + `<button class="btn primary span2" type="submit">Lưu khoản chi</button>`
    + `</form></section>`

    + `<section class="cash-section" data-cf-panel="income">`
    + `<form id="cf-income" class="form-grid compact">`
    + `<div class="field"><label>Ví nhận</label><select name="walletId" required>${api.walletOptions('ALL')}</select></div>`
    + `<div class="field"><label>Số tiền</label><input name="amount" data-money required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note" placeholder="Lương, thưởng..."></div>`
    + `<button class="btn primary span2" type="submit">Lưu thu nhập</button>`
    + `</form></section>`

    + `<section class="cash-section" data-cf-panel="movement">`
    + `<div class="card"><h3 class="card-title">Đổi KRW → VND</h3>`
    + (fx ? `<p class="hint" style="margin:0 0 6px">Tỷ giá đổi TB: <strong>${fx.avgRate.toFixed(2)}</strong> · Gần nhất: <strong>${fx.lastRate.toFixed(2)}</strong> (${fx.count} lần)</p>` : '')
    + `<form id="cf-fx" class="form-grid compact">`
    + `<div class="field"><label>Ví KRW chi</label><select name="sourceId" required>${api.walletOptions('KRW')}</select></div>`
    + `<div class="field"><label>Ví VND nhận</label><select name="destId" required>${api.walletOptions('VND')}</select></div>`
    + `<div class="field"><label>KRW chi</label><input name="sourceAmount" data-money required></div>`
    + `<div class="field"><label>VND nhận</label><input name="destAmount" data-money required></div>`
    + `<div class="field"><label>Tỷ giá sổ</label><input name="bookRate" type="number" min="0.000001" step="any" value="${rate}" required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" placeholder="Đổi tiền gửi về VN..."></div>`
    + `<button class="btn primary span2" type="submit">Lưu đổi tiền</button>`
    + `</form></div>`

    + `<div class="card"><h3 class="card-title">Chuyển cùng loại tiền</h3>`
    + `<form id="cf-transfer" class="form-grid compact">`
    + `<div class="field"><label>Ví nguồn</label><select name="sourceId" required>${api.walletOptions('ALL')}</select></div>`
    + `<div class="field"><label>Ví đích</label><select name="destId" required>${api.walletOptions('ALL')}</select></div>`
    + `<div class="field"><label>Số tiền</label><input name="amount" data-money required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note"></div>`
    + `<button class="btn primary span2" type="submit">Chuyển tiền</button>`
    + `</form></div>`
    + `</section>`
  );

  const modal = document.querySelector('#modal-root');
  modal.querySelectorAll('[data-cf-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      modal.querySelectorAll('[data-cf-tab]').forEach(b => b.classList.toggle('active', b === btn));
      modal.querySelectorAll('[data-cf-panel]').forEach(p => p.classList.toggle('active', p.dataset.cfPanel === btn.dataset.cfTab));
    });
  });

  const noteInput = modal.querySelector('#cf-expense-note');
  modal.querySelectorAll('[data-chip]').forEach(chip => {
    chip.addEventListener('click', () => {
      if (noteInput) {
        noteInput.value = chip.dataset.chip;
        noteInput.focus();
      }
    });
  });

  modal.querySelector('#cf-expense')?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => {
      const w = data.wallets.find(item => item.id === values.walletId);
      if (!w) throw new Error('Chưa có ví chi phù hợp.');
      api.engine.addExpense(data, { ...values, currency: w.currency, kind: 'personal' });
      api.closeModal();
    });
  });

  modal.querySelector('#cf-income')?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => {
      const w = data.wallets.find(item => item.id === values.walletId);
      if (!w) throw new Error('Chưa có ví nhận phù hợp.');
      api.engine.addIncome(data, { ...values, currency: w.currency });
      api.closeModal();
    });
  });

  modal.querySelector('#cf-fx')?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => {
      api.engine.exchangeCurrency(data, values);
      api.closeModal();
    });
  });

  const transferForm = modal.querySelector('#cf-transfer');
  const sourceSel = transferForm?.querySelector('[name="sourceId"]');
  const destSel = transferForm?.querySelector('[name="destId"]');
  const syncDest = () => {
    const w = data.wallets.find(item => item.id === sourceSel?.value);
    if (w && destSel) destSel.innerHTML = api.walletOptions(w.currency);
  };
  sourceSel?.addEventListener('change', syncDest);
  syncDest();
  transferForm?.addEventListener('submit', e => {
    e.preventDefault();
    api.submit(e, values => {
      api.engine.transfer(data, values);
      api.closeModal();
    });
  });
}

export function render(state, h) {
  const data = state.data;
  const rate = h.n(data.settings.currentExchangeRate) || 18.5;
  const entries = cashflowEntries(data);

  const totalExpenseVND = (data.ledger || [])
    .filter(e => e.type === 'personal_expense')
    .reduce((s, e) => s + h.n(e.sourceAmount) * (e.sourceCurrency === 'KRW' ? (h.n(e.bookRate) || rate) : 1), 0);
  const totalIncomeVND = (data.ledger || [])
    .filter(e => e.type === 'income')
    .reduce((s, e) => s + h.n(e.destAmount) * (e.destCurrency === 'KRW' ? (h.n(e.bookRate) || rate) : 1), 0);

  const visibleEntries = entries.filter(e => {
    const meta = TYPE_META[e.type];
    if (activeFilter !== 'all' && meta.group !== activeFilter) return false;
    return true;
  });

  return `<h1 class="page-title">Thu chi</h1>`
    + `<div class="biz-summary">`
    + `<div><span class="metric-label">Chi cá nhân</span><strong class="metric negative">${h.money(totalExpenseVND, 'VND')}</strong></div>`
    + `<div><span class="metric-label">Thu nhập</span><strong class="metric positive">${h.money(totalIncomeVND, 'VND')}</strong></div>`
    + `<button class="btn primary" id="add-cashflow" type="button">+ Thêm thu chi</button>`
    + `</div>`
    + `<div class="segment-tabs four">`
    + `<button class="segment ${activeFilter === 'all' ? 'active' : ''}" data-cf-filter="all" type="button">Tất cả</button>`
    + `<button class="segment ${activeFilter === 'expense' ? 'active' : ''}" data-cf-filter="expense" type="button">Chi</button>`
    + `<button class="segment ${activeFilter === 'income' ? 'active' : ''}" data-cf-filter="income" type="button">Thu</button>`
    + `<button class="segment ${activeFilter === 'move' ? 'active' : ''}" data-cf-filter="move" type="button">Chuyển/Đổi</button>`
    + `</div>`
    + `<input class="quick-search" id="cf-search" value="${h.esc(searchQuery)}" placeholder="Tìm ghi chú hoặc tên ví...">`
    + `<div class="biz-list active">${visibleEntries.length ? visibleEntries.map(e => {
      const meta = TYPE_META[e.type];
      const srcName = walletName(data, e.sourceId);
      const dstName = walletName(data, e.destId);
      const flow = e.type === 'transfer' || e.type === 'fx_exchange'
        ? `${srcName} → ${dstName}`
        : (srcName || dstName);
      const amountText = e.type === 'fx_exchange'
        ? `${h.money(e.sourceAmount, 'KRW')} → ${h.money(e.destAmount, 'VND')}`
        : (meta.group === 'expense'
          ? `-${h.money(e.sourceAmount, e.sourceCurrency)}`
          : meta.group === 'income'
            ? `+${h.money(e.destAmount, e.destCurrency)}`
            : h.money(e.destAmount, e.destCurrency));
      const amtCls = meta.group === 'expense' ? 'negative' : meta.group === 'income' ? 'positive' : '';
      const searchKey = `${meta.label} ${e.note || ''} ${flow} ${e.date || ''}`.toLowerCase();

      return `<article class="biz-card" data-cf-item data-search="${h.esc(searchKey)}">`
        + `<div class="biz-info">`
        + `<div class="biz-row"><span class="pill ${meta.pill}">${meta.label}</span><span class="hint">${h.esc(e.date)}</span></div>`
        + `<strong>${h.esc(e.note || flow || meta.label)}</strong>`
        + `<div class="biz-row"><strong class="${amtCls}">${amountText}</strong>${flow ? `<span class="hint">· ${h.esc(flow)}</span>` : ''}</div>`
        + `</div>`
        + `<div class="biz-actions"><button class="btn small danger" type="button" data-del-ledger="${h.esc(e.id)}" data-del-label="${h.esc(e.note || meta.label)}">Xóa</button></div>`
        + `</article>`;
    }).join('') : '<div class="empty">Chưa có giao dịch phù hợp.</div>'}</div>`;
}

export function bind(root, api) {
  root.querySelector('#add-cashflow')?.addEventListener('click', () => openCashflowModal(api));

  root.querySelectorAll('[data-cf-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.cfFilter;
      api.render();
    });
  });

  const applyFilter = q => {
    const keyword = q.trim().toLowerCase();
    root.querySelectorAll('[data-cf-item]').forEach(card => {
      card.hidden = Boolean(keyword && !card.dataset.search.includes(keyword));
    });
  };
  const searchEl = root.querySelector('#cf-search');
  if (searchQuery) applyFilter(searchQuery);
  searchEl?.addEventListener('input', e => {
    searchQuery = e.target.value;
    applyFilter(searchQuery);
  });

  root.querySelectorAll('[data-del-ledger]').forEach(btn => {
    btn.addEventListener('click', () => {
      api.deleteWithUndo(btn.dataset.delLabel || 'giao dịch', () => {
        api.engine.deleteLedgerEntry(api.data, btn.dataset.delLedger);
      });
    });
  });
}
