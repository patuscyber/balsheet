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
  fx_exchange: { label: 'Đổi tiền', pill: 'amber', group: 'move' },
  adjustment: { label: 'Điều chỉnh', pill: 'gray', group: 'move' },
  opening_balance: { label: 'Đầu kỳ', pill: 'gray', group: 'move' }
};

function localToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fmtMoneyInt(value) {
  const amount = Math.round(number(value));
  return amount > 0 ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(amount) : '';
}

function fxActualRate(entry) {
  const src = number(entry.sourceAmount);
  const dst = number(entry.destAmount);
  if (!(src > 0 && dst > 0)) return 0;
  return entry.sourceCurrency === 'VND' ? src / dst : dst / src;
}

function fxStats(data) {
  const entries = (data.ledger || []).filter(
    e => e.type === 'fx_exchange' && number(e.sourceAmount) > 0 && number(e.destAmount) > 0
  );
  if (!entries.length) return null;
  let totalKrw = 0;
  let totalVnd = 0;
  for (const e of entries) {
    if (e.sourceCurrency === 'VND') {
      totalVnd += number(e.sourceAmount);
      totalKrw += number(e.destAmount);
    } else {
      totalKrw += number(e.sourceAmount);
      totalVnd += number(e.destAmount);
    }
  }
  const last = entries[entries.length - 1];
  return {
    avgRate: totalKrw > 0 ? totalVnd / totalKrw : 0,
    lastRate: fxActualRate(last),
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
  const bookRate = number(data.settings.currentExchangeRate, 18.5);
  const fx = fxStats(data);
  const today = localToday();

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
    + `<div class="card"><h3 class="card-title">Đổi tiền (KRW ↔ VND)</h3>`
    + (fx ? `<p class="hint" style="margin:0 0 6px">Tỷ giá đổi TB: <strong>${fx.avgRate.toFixed(2)}</strong> · Gần nhất: <strong>${fx.lastRate.toFixed(2)}</strong> (${fx.count} lần)</p>` : '')
    + `<div class="segment-tabs two" style="margin-bottom:8px">`
    + `<button class="segment active" type="button" data-fx-dir="KRW_TO_VND">KRW → VND</button>`
    + `<button class="segment" type="button" data-fx-dir="VND_TO_KRW">VND → KRW</button>`
    + `</div>`
    + `<form id="cf-fx" class="form-grid compact">`
    + `<input type="hidden" name="direction" value="KRW_TO_VND">`
    + `<input type="hidden" name="bookRate" value="${bookRate}">`
    + `<div class="field"><label id="fx-src-wallet-label">Ví KRW chi</label><select name="sourceId" required>${api.walletOptions('KRW')}</select></div>`
    + `<div class="field"><label id="fx-dst-wallet-label">Ví VND nhận</label><select name="destId" required>${api.walletOptions('VND')}</select></div>`
    + `<div class="field"><label id="fx-src-amt-label">Số KRW chi</label><input name="sourceAmount" data-money required></div>`
    + `<div class="field"><label>Tỷ giá đổi (1 KRW = ? VND)</label><input name="exchangeRate" type="number" min="0.000001" step="any" value="${bookRate}" required></div>`
    + `<div class="field"><label id="fx-dst-amt-label">Số VND nhận</label><input name="destAmount" data-money required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${today}" required></div>`
    + `<p class="hint span2" id="fx-preview" style="margin:-2px 0 0">Tỷ giá sổ hiện tại: <strong>${bookRate}</strong> · Tự tính số tiền nhận theo tỷ giá bạn nhập.</p>`
    + `<div class="field span2"><label>Ghi chú</label><input name="note" placeholder="Đổi tiền gửi về VN / đổi sang Won..."></div>`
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

  // 2-way FX direction + live rate calculation
  const fxForm = modal.querySelector('#cf-fx');
  if (fxForm) {
    const dirInput = fxForm.querySelector('[name="direction"]');
    const srcSel = fxForm.querySelector('[name="sourceId"]');
    const dstSel = fxForm.querySelector('[name="destId"]');
    const srcInput = fxForm.querySelector('[name="sourceAmount"]');
    const rateInput = fxForm.querySelector('[name="exchangeRate"]');
    const dstInput = fxForm.querySelector('[name="destAmount"]');
    const srcWalletLbl = fxForm.querySelector('#fx-src-wallet-label');
    const dstWalletLbl = fxForm.querySelector('#fx-dst-wallet-label');
    const srcAmtLbl = fxForm.querySelector('#fx-src-amt-label');
    const dstAmtLbl = fxForm.querySelector('#fx-dst-amt-label');
    const previewEl = fxForm.querySelector('#fx-preview');

    const updateFxPreview = () => {
      if (!previewEl) return;
      const isVndToKrw = dirInput?.value === 'VND_TO_KRW';
      const srcVal = number(srcInput?.value);
      const dstVal = number(dstInput?.value);
      if (!(srcVal > 0 && dstVal > 0)) {
        previewEl.innerHTML = `Tỷ giá sổ hiện tại: <strong>${bookRate}</strong> · Tự tính số tiền nhận theo tỷ giá bạn nhập.`;
        return;
      }
      const diffVND = isVndToKrw
        ? dstVal * bookRate - srcVal
        : dstVal - srcVal * bookRate;
      const fmtDiff = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(diffVND));
      const cls = diffVND >= 0 ? 'positive' : 'negative';
      const sign = diffVND > 0 ? '+' : '';
      previewEl.innerHTML = `Chênh lệch so với tỷ giá sổ (${bookRate}): <strong class="${cls}">${sign}${fmtDiff} VND</strong>`;
    };

    const calcDestFromRate = () => {
      const isVndToKrw = dirInput?.value === 'VND_TO_KRW';
      const srcVal = number(srcInput?.value);
      const customRate = Number(String(rateInput?.value ?? '').replace(',', '.'));
      if (srcVal > 0 && customRate > 0) {
        const computed = isVndToKrw ? srcVal / customRate : srcVal * customRate;
        dstInput.value = fmtMoneyInt(computed);
      } else if (!(srcVal > 0)) {
        dstInput.value = '';
      }
      updateFxPreview();
    };

    const calcRateFromDest = () => {
      const isVndToKrw = dirInput?.value === 'VND_TO_KRW';
      const srcVal = number(srcInput?.value);
      const dstVal = number(dstInput?.value);
      if (srcVal > 0 && dstVal > 0) {
        const implied = isVndToKrw ? srcVal / dstVal : dstVal / srcVal;
        rateInput.value = Number(implied.toFixed(2));
      }
      updateFxPreview();
    };

    modal.querySelectorAll('[data-fx-dir]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.fxDir;
        const isVndToKrw = dir === 'VND_TO_KRW';
        dirInput.value = dir;
        modal.querySelectorAll('[data-fx-dir]').forEach(b => b.classList.toggle('active', b === btn));
        srcWalletLbl.textContent = isVndToKrw ? 'Ví VND chi' : 'Ví KRW chi';
        dstWalletLbl.textContent = isVndToKrw ? 'Ví KRW nhận' : 'Ví VND nhận';
        srcAmtLbl.textContent = isVndToKrw ? 'Số VND chi' : 'Số KRW chi';
        dstAmtLbl.textContent = isVndToKrw ? 'Số KRW nhận' : 'Số VND nhận';
        srcSel.innerHTML = api.walletOptions(isVndToKrw ? 'VND' : 'KRW');
        dstSel.innerHTML = api.walletOptions(isVndToKrw ? 'KRW' : 'VND');
        srcInput.value = '';
        dstInput.value = '';
        updateFxPreview();
      });
    });

    srcInput?.addEventListener('input', calcDestFromRate);
    rateInput?.addEventListener('input', calcDestFromRate);
    dstInput?.addEventListener('input', calcRateFromDest);

    fxForm.addEventListener('submit', e => {
      e.preventDefault();
      api.submit(e, values => {
        api.engine.exchangeCurrency(data, values);
        api.closeModal();
      });
    });
  }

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
      const pillLabel = e.type === 'fx_exchange'
        ? (e.sourceCurrency === 'VND' ? 'Đổi VND→KRW' : 'Đổi KRW→VND')
        : meta.label;
      const srcName = walletName(data, e.sourceId);
      const dstName = walletName(data, e.destId);
      const flow = e.type === 'transfer' || e.type === 'fx_exchange'
        ? `${srcName} → ${dstName}`
        : (srcName || dstName);
      const fxRateVal = e.type === 'fx_exchange' ? fxActualRate(e) : 0;
      const fxRateHint = fxRateVal > 0 ? ` · @${fxRateVal.toFixed(2)}` : '';
      const amountText = e.type === 'fx_exchange'
        ? `${h.money(e.sourceAmount, e.sourceCurrency)} → ${h.money(e.destAmount, e.destCurrency)}`
        : (meta.group === 'expense'
          ? `-${h.money(e.sourceAmount, e.sourceCurrency)}`
          : meta.group === 'income'
            ? `+${h.money(e.destAmount, e.destCurrency)}`
            : h.money(e.destAmount, e.destCurrency));
      const amtCls = meta.group === 'expense' ? 'negative' : meta.group === 'income' ? 'positive' : '';
      const searchKey = `${pillLabel} ${e.note || ''} ${flow} ${e.date || ''}`.toLowerCase();

      return `<article class="biz-card" data-cf-item data-search="${h.esc(searchKey)}">`
        + `<div class="biz-info">`
        + `<div class="biz-row"><span class="pill ${meta.pill}">${pillLabel}</span><span class="hint">${h.esc(e.date)}${fxRateHint}</span></div>`
        + `<strong>${h.esc(e.note || flow || pillLabel)}</strong>`
        + `<div class="biz-row"><strong class="${amtCls}">${amountText}</strong>${flow ? `<span class="hint">· ${h.esc(flow)}</span>` : ''}</div>`
        + `</div>`
        + `<div class="biz-actions"><button class="btn small danger" type="button" data-del-ledger="${h.esc(e.id)}" data-del-label="${h.esc(e.note || pillLabel)}">Xóa</button></div>`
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
