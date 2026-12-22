import {
  createDefaultData, loadData, saveData, clearData, exportData, importData,
  downloadFilename, normalizeData, markBackupNow, needsBackup
} from './storage.js';
import * as engine from './engine.js';
import { number, id, text } from './utils.js';
import { FirebaseSync } from './firebase-sync.js';
import * as business from './tab-business.js';
import * as goals from './tab-goals.js';
import * as cashflow from './tab-cashflow.js';
import * as debts from './tab-debts.js';
import * as assets from './tab-assets.js';

const tabs = { goals, business, cashflow, debts, assets };
const appRoot = document.querySelector('#app');
const modalRoot = document.querySelector('#modal-root');
const toastRoot = document.querySelector('#toast');

const NUMERIC_FIELDS = new Set([
  'amount', 'buyPriceKRW', 'buyCostKRW', 'buyRate', 'amountKRW', 'totalCostKRW', 'shipCostKRW',
  'sellPrice', 'sellPriceVND', 'sellPriceKRW', 'collected', 'collectedVND', 'sellRate',
  'sourceAmount', 'destAmount', 'exchangeRate', 'bookRate', 'principal', 'paid',
  'closingRate', 'currentExchangeRate', 'targetProfitVND', 'actualAmount'
]);

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

let data = loadData();
let activeTab = 'goals';
let undoState = null;
let toastTimer = 0;

function esc(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[char]));
}

function money(value, currency) {
  const amount = number(value);
  const formatted = Number.isFinite(amount)
    ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(amount))
    : '0';
  return currency === 'mixed' ? `${formatted} (gốc)` : `${formatted} ${currency || ''}`.trim();
}

function walletOptions(currency = 'ALL') {
  return data.wallets
    .filter(wallet => !wallet.hidden && (currency === 'ALL' || wallet.currency === currency))
    .map(wallet => `<option value="${esc(wallet.id)}">${esc(wallet.name)} · ${wallet.currency}</option>`)
    .join('') || '<option value="">Chưa có ví phù hợp</option>';
}

const DECIMAL_RATE_FIELDS = new Set([
  'buyRate', 'sellRate', 'exchangeRate', 'bookRate', 'closingRate', 'currentExchangeRate'
]);

function formValues(form) {
  const result = {};
  new FormData(form).forEach((value, key) => {
    result[key] = typeof value === 'string' ? value.trim() : value;
  });
  for (const key of Object.keys(result)) {
    if (DECIMAL_RATE_FIELDS.has(key)) {
      const parsed = Number(String(result[key] ?? '').replace(',', '.'));
      result[key] = Number.isFinite(parsed) ? parsed : 0;
    } else if (NUMERIC_FIELDS.has(key)) {
      result[key] = number(result[key]);
    }
  }
  return result;
}

function bindMoneyInputs(root = document) {
  root.querySelectorAll('input[data-money]').forEach(input => {
    if (input.dataset.moneyBound) return;
    input.dataset.moneyBound = '1';
    input.type = 'text';
    input.inputMode = 'numeric';
    const formatCurrent = () => {
      const raw = input.value.replace(/\./g, '').replace(/[^0-9]/g, '');
      input.value = raw ? new Intl.NumberFormat('vi-VN').format(Number(raw)) : '';
    };
    if (input.value) formatCurrent();
    input.addEventListener('input', formatCurrent);
  });
}

function helpers() {
  return {
    data,
    summary: engine.calculateSummary(data),
    n: number,
    money,
    walletOptions,
    esc,
    today: localToday
  };
}

function updateBackupBadge() {
  document.querySelector('#settings-button')?.classList.toggle('has-badge', needsBackup(data));
}

function setSyncStatus(kind, label) {
  const dot = document.querySelector('#sync-dot');
  if (dot) {
    dot.classList.toggle('ok', kind === 'ok');
    dot.classList.toggle('warn', kind === 'warn');
  }
  const el = document.querySelector('#sync-status');
  if (el) el.textContent = label;
}

function closeModal() {
  modalRoot.innerHTML = '';
}

function openModal(content) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal" role="dialog">${content}</section></div>`;
  modalRoot.querySelector('[data-close-modal]').addEventListener('click', event => {
    if (event.target === event.currentTarget) closeModal();
  });
  modalRoot.querySelector('.close')?.addEventListener('click', closeModal);
  bindMoneyInputs(modalRoot);
}

function toast(message, error = false, undo = false) {
  clearTimeout(toastTimer);
  toastRoot.innerHTML = undo
    ? `<span>${esc(message)}</span><button class="toast-undo" type="button">Hoàn tác</button>`
    : esc(message);
  toastRoot.className = `toast show${error ? ' error' : ''}`;
  toastRoot.querySelector('.toast-undo')?.addEventListener('click', () => {
    if (!undoState) return;
    data = undoState.data;
    undoState = null;
    persist();
    toast('Đã hoàn tác.');
  });
  toastTimer = setTimeout(() => {
    toastRoot.className = 'toast';
    undoState = null;
  }, undo ? 5000 : 3200);
}

function openConflictModal() {
  openModal(
    `<div class="modal-head"><h2>Phát hiện dữ liệu mới hơn trên Cloud</h2><button class="close" type="button">×</button></div>`
    + `<div class="warn-box">Thiết bị khác vừa cập nhật dữ liệu mới hơn bản đang mở trên máy này. Để tránh mất giao dịch, app đã tạm chặn ghi đè.</div>`
    + `<div class="actions">`
    + `<button class="btn primary" id="conflict-pull" type="button">Tải bản mới từ Cloud (Khuyên dùng)</button>`
    + `<button class="btn danger" id="conflict-force" type="button">Vẫn ghi đè bằng máy này</button>`
    + `</div>`
  );

  modalRoot.querySelector('#conflict-pull')?.addEventListener('click', async () => {
    const cloud = await FirebaseSync.pullFromCloud();
    if (cloud) {
      data = normalizeData(cloud);
      saveData(data);
      FirebaseSync.conflict = null;
      setSyncStatus('ok', 'Đã đồng bộ');
      closeModal();
      render();
      toast('Đã tải bản mới nhất từ Cloud.');
    } else {
      toast('Không tải được dữ liệu từ Cloud.', true);
    }
  });

  modalRoot.querySelector('#conflict-force')?.addEventListener('click', async () => {
    const ok = await FirebaseSync.syncToCloud(data, { force: true });
    closeModal();
    if (ok) {
      setSyncStatus('ok', 'Đã đồng bộ');
      toast('Đã ghi đè lên Cloud.');
    } else {
      setSyncStatus('warn', 'Lỗi đồng bộ');
      toast('Ghi đè thất bại.', true);
    }
  });
}

function persist({ sync = true } = {}) {
  data = saveData(data);
  render();
  if (sync && FirebaseSync.readyToSync) {
    FirebaseSync.syncToCloud(data)
      .then(ok => {
        if (ok) {
          setSyncStatus('ok', 'Đã đồng bộ');
        } else if (FirebaseSync.conflict) {
          setSyncStatus('warn', 'Xung đột dữ liệu');
          openConflictModal();
        } else {
          setSyncStatus('warn', 'Lỗi đồng bộ');
        }
      })
      .catch(() => setSyncStatus('warn', 'Lỗi đồng bộ'));
  }
}

function deleteWithUndo(label, action) {
  const snapshot = engine.cloneData(data);
  try {
    action();
    undoState = { data: snapshot, label };
    persist();
    toast(`Đã xóa ${label}`, false, true);
  } catch (error) {
    toast(error.message || 'Không thể xóa.', true);
  }
}

function render() {
  const module = tabs[activeTab];
  appRoot.innerHTML = module.render({ data, summary: engine.calculateSummary(data) }, helpers());
  module.bind(appRoot, api);
  bindMoneyInputs(appRoot);
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.tab === activeTab));
  document.querySelector('#rate-button strong').textContent = number(data.settings.currentExchangeRate);
  updateBackupBadge();
}

function openDebtPayment(debtId, action) {
  const debt = data.debts.find(item => item.id === debtId);
  if (!debt) return;
  const remain = Math.max(number(debt.principal) - number(debt.paid), 0);
  const remainFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(remain));

  openModal(
    `<div class="modal-head"><h2>${action === 'collect' ? 'Thu khoản phải thu' : 'Trả khoản phải trả'}</h2><button class="close" type="button">×</button></div>`
    + `<p class="hint" style="margin-top:0">${esc(debt.person)} · còn <strong>${money(remain, debt.currency)}</strong></p>`
    + `<form id="debt-payment" class="form-grid">`
    + `<div class="field"><label>Số tiền (${debt.currency})</label><input name="amount" data-money value="${remainFmt}" required></div>`
    + `<div class="field"><label>Ví ${action === 'collect' ? 'nhận' : 'chi'}</label><select name="walletId" required>${walletOptions(debt.currency)}</select></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note"></div>`
    + `<button class="btn primary" type="submit">Xác nhận</button>`
    + `</form>`
  );

  modalRoot.querySelector('#debt-payment')?.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const values = formValues(event.currentTarget);
      if (action === 'collect') engine.collectDebt(data, { debtId, ...values });
      else engine.repayDebt(data, { debtId, ...values });
      closeModal();
      persist();
      toast('Đã cập nhật công nợ.');
    } catch (error) {
      toast(error.message, true);
    }
  });
}

function walletSettings() {
  return data.wallets.map(wallet => (
    `<div class="setting-row">`
    + `<span><strong>${esc(wallet.name)}</strong><br><span class="hint">${wallet.currency}${wallet.hidden ? ' · ẩn' : ''}</span></span>`
    + `<span class="actions"><button class="btn small" data-edit-wallet="${esc(wallet.id)}">Đổi tên</button><button class="btn small" data-toggle-wallet="${esc(wallet.id)}">${wallet.hidden ? 'Hiện' : 'Ẩn'}</button></span>`
    + `</div>`
  )).join('');
}

function authCardHtml() {
  const currentUser = FirebaseSync.getCurrentUser();
  if (currentUser) {
    const uname = FirebaseSync.getDisplayUsername() || currentUser.email || 'Đã đăng nhập';
    return `<div class="card"><h3 class="card-title">Tài khoản đồng bộ (Firebase)</h3>`
      + `<p class="hint" style="margin:0 0 8px">Đang đăng nhập: <strong>${esc(uname)}</strong></p>`
      + `<div class="actions">`
      + `<button class="btn" data-auth="logout" type="button">Đăng xuất</button>`
      + `<button class="btn danger" data-auth="logout-clear" type="button">Đăng xuất &amp; xóa máy này</button>`
      + `</div></div>`;
  }
  return `<div class="card"><h3 class="card-title">Tài khoản đồng bộ (Firebase)</h3>`
    + `<p class="hint" style="margin:0 0 8px">Chưa đăng nhập (đang lưu Local). Nhập tên đăng nhập &amp; mật khẩu (≥ 6 ký tự) rồi bấm Đăng nhập hoặc Đăng ký.</p>`
    + `<form id="auth-form" class="form-grid two">`
    + `<div class="field"><label>Tên đăng nhập</label><input name="username" placeholder="vd: tu123" autocomplete="username" required></div>`
    + `<div class="field"><label>Mật khẩu</label><input name="password" type="password" placeholder="Tối thiểu 6 ký tự" autocomplete="current-password" required></div>`
    + `<div class="actions"><button class="btn primary" data-auth="login" type="submit">Đăng nhập</button><button class="btn" data-auth="register" type="button">Đăng ký</button></div>`
    + `</form></div>`;
}

function openSettings() {
  const backupDue = needsBackup(data);
  const targetFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(number(data.settings.targetProfitVND)));

  openModal(
    `<div class="modal-head"><h2>Cài đặt</h2><button class="close" type="button">×</button></div>`
    + `<div class="card"><h3 class="card-title">Tỷ giá &amp; mục tiêu</h3><form id="settings-form" class="form-grid two">`
    + `<div class="field"><label>Tỷ giá KRW → VND</label><input name="currentExchangeRate" type="number" min="0.000001" step="any" value="${number(data.settings.currentExchangeRate)}" required></div>`
    + `<div class="field"><label>Mục tiêu lợi nhuận (VND)</label><input name="targetProfitVND" data-money value="${targetFmt}"></div>`
    + `<div class="field"><label>Ngày mục tiêu</label><input name="targetDate" type="date" value="${esc(data.settings.targetDate || '')}"></div>`
    + `<button class="btn primary" type="submit">Lưu cài đặt</button></form></div>`

    + `<div class="card"><h3 class="card-title">Ví thật</h3><div id="wallet-list">${walletSettings()}</div>`
    + `<form id="wallet-form" class="form-grid two"><div class="field"><label>Tên ví</label><input name="name" required></div>`
    + `<div class="field"><label>Loại tiền</label><select name="currency"><option>KRW</option><option>VND</option></select></div>`
    + `<button class="btn primary" type="submit">Thêm ví</button></form></div>`

    + `<div class="card"><h3 class="card-title">Số dư đầu kỳ</h3>`
    + `<p class="hint" style="margin:0 0 6px">Chỉ dùng để cộng thêm vốn ban đầu. Muốn chỉnh số dư về đúng thực tế, bấm <strong>Đối soát</strong> ở tab Tài sản.</p>`
    + `<form id="opening-form" class="form-grid two">`
    + `<div class="field"><label>Ví</label><select name="walletId" required>${walletOptions('ALL')}</select></div>`
    + `<div class="field"><label>Số tiền</label><input name="amount" data-money required></div>`
    + `<div class="field"><label>Ngày</label><input name="date" type="date" value="${localToday()}"></div>`
    + `<div class="field"><label>Ghi chú</label><input name="note"></div>`
    + `<button class="btn primary" type="submit">Ghi số dư đầu kỳ</button></form></div>`

    + authCardHtml()

    + `<div class="card"><h3 class="card-title">Sao lưu &amp; làm mới dữ liệu</h3>`
    + (backupDue ? `<div class="warn-box">Đã hơn 14 ngày chưa sao lưu — nên bấm Export JSON để lưu dự phòng.</div>` : '')
    + `<div class="actions"><button class="btn" id="export-data" type="button">Export JSON</button>`
    + `<label class="btn">Import JSON<input id="import-data" type="file" accept="application/json" hidden></label>`
    + `<button class="btn danger" id="reset-all-data" type="button">Xóa sạch về 0 (cả Cloud)</button>`
    + `<button class="btn" id="clear-data" type="button">Chỉ xóa bộ nhớ máy</button></div></div>`
  );
  bindSettings();
}

function bindSettings() {
  modalRoot.querySelector('#settings-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    data.settings.currentExchangeRate = number(v.currentExchangeRate, 18.5);
    data.settings.targetProfitVND = Math.max(number(v.targetProfitVND), 0);
    data.settings.targetDate = v.targetDate || null;
    persist();
    closeModal();
    toast('Đã lưu cài đặt.');
  });

  modalRoot.querySelector('#wallet-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    data.wallets.push({
      id: id('wallet'),
      name: text(v.name, 'Ví mới'),
      currency: v.currency === 'KRW' ? 'KRW' : 'VND',
      hidden: false
    });
    persist();
    openSettings();
    toast('Đã thêm ví.');
  });

  modalRoot.querySelector('#opening-form')?.addEventListener('submit', e => {
    e.preventDefault();
    try {
      engine.addOpeningBalance(data, formValues(e.currentTarget));
      persist();
      closeModal();
      toast('Đã ghi số dư đầu kỳ.');
    } catch (error) {
      toast(error.message, true);
    }
  });

  modalRoot.querySelectorAll('[data-toggle-wallet]').forEach(button => {
    button.addEventListener('click', () => {
      const wallet = data.wallets.find(w => w.id === button.dataset.toggleWallet);
      if (wallet) {
        wallet.hidden = !wallet.hidden;
        persist();
        openSettings();
      }
    });
  });

  modalRoot.querySelectorAll('[data-edit-wallet]').forEach(button => {
    button.addEventListener('click', () => {
      const wallet = data.wallets.find(w => w.id === button.dataset.editWallet);
      const name = prompt('Tên ví mới', wallet?.name || '');
      if (wallet && name?.trim()) {
        wallet.name = name.trim();
        persist();
        openSettings();
      }
    });
  });

  modalRoot.querySelector('#export-data')?.addEventListener('click', () => {
    const blob = new Blob([exportData(data)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = downloadFilename();
    link.click();
    URL.revokeObjectURL(link.href);
    markBackupNow();
    updateBackupBadge();
    toast('Đã xuất file sao lưu JSON.');
  });

  modalRoot.querySelector('#import-data')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      data = importData(await file.text());
      persist();
      closeModal();
      toast('Đã import dữ liệu.');
    } catch (error) {
      toast('JSON không hợp lệ.', true);
    }
  });

  modalRoot.querySelector('#reset-all-data')?.addEventListener('click', async () => {
    const loggedIn = Boolean(FirebaseSync.getCurrentUser());
    const msg = loggedIn
      ? 'Xóa sạch toàn bộ dữ liệu (số dư ví, hàng hóa, thu chi, công nợ, chốt sổ) về 0 trên CẢ MÁY NÀY VÀ FIREBASE CLOUD?'
      : 'Xóa sạch toàn bộ dữ liệu trên máy này về 0?';
    if (!confirm(msg)) return;
    const prevRate = number(data.settings?.currentExchangeRate, 18.5);
    const fresh = createDefaultData();
    fresh.settings.currentExchangeRate = prevRate;
    data = saveData(fresh);
    undoState = null;
    if (loggedIn) {
      FirebaseSync.readyToSync = true;
      const ok = await FirebaseSync.syncToCloud(data, { force: true });
      setSyncStatus(ok ? 'ok' : 'warn', ok ? 'Đã đồng bộ' : 'Lỗi đồng bộ');
    }
    closeModal();
    render();
    toast(loggedIn ? 'Đã xóa sạch dữ liệu về 0 trên máy và Cloud.' : 'Đã xóa sạch dữ liệu về 0.');
  });

  modalRoot.querySelector('#clear-data')?.addEventListener('click', () => {
    if (confirm('Chỉ xóa dữ liệu lưu tạm trên máy này? (Nếu đang đăng nhập Cloud, tải lại trang sẽ kéo dữ liệu Cloud về)')) {
      clearData();
      location.reload();
    }
  });

  modalRoot.querySelector('#auth-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const v = formValues(e.currentTarget);
    if (!v.username || !v.password) {
      toast('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.', true);
      return;
    }
    try {
      await FirebaseSync.loginWithUsername(v.username, v.password);
      await cloudPullOrPush();
      closeModal();
      toast('Đã đăng nhập và đồng bộ.');
    } catch (error) {
      toast(FirebaseSync.translateAuthError(error), true);
    }
  });

  modalRoot.querySelector('[data-auth="register"]')?.addEventListener('click', async () => {
    const form = modalRoot.querySelector('#auth-form');
    const v = formValues(form);
    if (!v.username || !v.password) {
      toast('Nhập tên đăng nhập và mật khẩu (≥ 6 ký tự) vào 2 ô trên rồi mới bấm Đăng ký.', true);
      return;
    }
    if (v.password.length < 6) {
      toast('Mật khẩu tối thiểu 6 ký tự.', true);
      return;
    }
    try {
      await FirebaseSync.registerWithUsername(v.username, v.password);
      await cloudPullOrPush();
      closeModal();
      toast('Đã tạo tài khoản và đồng bộ.');
    } catch (error) {
      toast(FirebaseSync.translateAuthError(error), true);
    }
  });

  modalRoot.querySelector('[data-auth="logout"]')?.addEventListener('click', async () => {
    await FirebaseSync.logoutUser();
    setSyncStatus('', 'Local');
    openSettings();
    toast('Đã đăng xuất (dữ liệu trên máy vẫn giữ lại).');
  });

  modalRoot.querySelector('[data-auth="logout-clear"]')?.addEventListener('click', async () => {
    if (!confirm('Đăng xuất và xóa sạch dữ liệu trên máy này? (Dữ liệu đã đồng bộ trên Cloud vẫn giữ nguyên)')) return;
    await FirebaseSync.logoutUser();
    clearData();
    location.reload();
  });
}

async function cloudPullOrPush() {
  const cloud = await FirebaseSync.pullFromCloud();
  if (cloud) {
    data = normalizeData(cloud);
    saveData(data);
    FirebaseSync.readyToSync = true;
    setSyncStatus('ok', 'Đã đồng bộ');
  } else if (!FirebaseSync.lastPullFailed) {
    FirebaseSync.readyToSync = true;
    await FirebaseSync.syncToCloud(data, { force: true });
    setSyncStatus('ok', 'Đã đồng bộ');
  } else {
    setSyncStatus('warn', 'Lỗi tải Cloud');
  }
  render();
}

const api = {
  get data() { return data; },
  engine,
  render,
  submit(event, action) {
    try {
      action(formValues(event.currentTarget));
      persist();
      toast('Đã lưu.');
    } catch (error) {
      toast(error.message || 'Không thể lưu dữ liệu.', true);
    }
  },
  openDebtPayment,
  persist,
  openModal,
  closeModal,
  toast,
  deleteWithUndo,
  walletOptions
};

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    activeTab = item.dataset.tab;
    render();
  });
});

document.querySelector('#settings-button')?.addEventListener('click', openSettings);
document.querySelector('#rate-button')?.addEventListener('click', openSettings);

FirebaseSync.onAuthStateChanged(async user => {
  if (user) {
    setSyncStatus('ok', 'Đang đồng bộ...');
    const cloud = await FirebaseSync.pullFromCloud();
    if (cloud) {
      data = normalizeData(cloud);
      saveData(data);
      FirebaseSync.readyToSync = true;
      setSyncStatus('ok', 'Đã đồng bộ');
      render();
    } else if (!FirebaseSync.lastPullFailed) {
      FirebaseSync.readyToSync = true;
      setSyncStatus('ok', 'Đã đăng nhập');
    } else {
      setSyncStatus('warn', 'Lỗi tải Cloud');
    }
  } else {
    FirebaseSync.readyToSync = false;
    setSyncStatus('', 'Local');
  }
});

render();
