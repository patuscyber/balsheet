import {
  assertCurrency, clone, compactLedgerEntry, ensureWalletCurrency, id, isoDate,
  number, positive, nonNegative, sameCurrency, text, timestamp, wallet
} from './utils.js';

export const TYPES = Object.freeze({
  OPENING: 'opening_balance',
  INVENTORY_BUY: 'inventory_buy',
  INVENTORY_COST: 'inventory_cost',
  INVENTORY_SALE: 'inventory_sale',
  INCOME: 'income',
  PERSONAL_EXPENSE: 'personal_expense',
  BIZ_EXPENSE: 'biz_expense',
  TRANSFER: 'transfer',
  FX: 'fx_exchange',
  LOAN_GIVEN: 'loan_given',
  LOAN_RECEIVED: 'loan_received',
  DEBT_COLLECT: 'debt_collect',
  DEBT_REPAY: 'debt_repay',
  GIFT: 'gift',
  ADJUSTMENT: 'adjustment'
});

export const SHIPPING_DEBT_ID = 'debt_shipping_krw';
export const SHIPPING_DEBT_TAG = 'shipping_payable';

const DELETABLE_LEDGER_TYPES = new Set([
  TYPES.INCOME,
  TYPES.PERSONAL_EXPENSE,
  TYPES.BIZ_EXPENSE,
  TYPES.GIFT,
  TYPES.TRANSFER,
  TYPES.FX,
  TYPES.ADJUSTMENT,
  TYPES.OPENING
]);

function localToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeOptionalDate(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return raw;
    return null;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

function pushLedger(data, fields) {
  const entry = compactLedgerEntry(fields);
  if (!entry.type || !entry.sourceId || !entry.destId) {
    throw new Error('Giao dịch phải có loại, nguồn và đích.');
  }
  data.ledger.push(entry);
  return entry;
}

function rateOf(data, value) {
  return positive(value ?? data.settings.currentExchangeRate, 'Tỷ giá');
}

function findInventory(data, itemId) {
  const item = data.inventory.find(value => value.id === itemId);
  if (!item) throw new Error('Hàng tồn kho không tồn tại.');
  return item;
}

function findDebt(data, debtId, direction) {
  const debt = data.debts.find(value => value.id === debtId);
  if (!debt) throw new Error('Khoản công nợ không tồn tại.');
  if (direction && debt.direction !== direction) throw new Error('Loại công nợ không phù hợp.');
  if (debt.status === 'settled') throw new Error('Khoản công nợ đã tất toán.');
  return debt;
}

function debtStatus(principal, paid) {
  return paid >= principal ? 'settled' : paid > 0 ? 'partial' : 'open';
}

function amountInVND(amount, currency, rate) {
  return sameCurrency(currency, 'VND') ? amount : amount * rate;
}

export function itemTotalCostKRW(item) {
  return number(item?.buyPriceKRW) + number(item?.extraCostKRW) + number(item?.shipCostKRW);
}

export function itemRevenueVND(item, fallbackRate = 18.5) {
  if (sameCurrency(item?.sellCurrency || 'VND', 'KRW')) {
    if (number(item?.sellPriceVND) > 0) return number(item.sellPriceVND);
    const rate = number(item?.sellRate) || number(item?.buyRate) || fallbackRate;
    return number(item?.sellPriceKRW) * rate;
  }
  return number(item?.sellPriceVND);
}

function findShippingDebt(data) {
  return (data.debts || []).find(
    d => d.systemTag === SHIPPING_DEBT_TAG
      || d.id === SHIPPING_DEBT_ID
      || (d.direction === 'payable' && d.currency === 'KRW' && text(d.person) === 'Bên vận chuyển')
  );
}

function adjustShippingDebt(data, deltaKRW, date) {
  const delta = number(deltaKRW);
  if (!delta) return null;
  let debt = findShippingDebt(data);
  if (delta > 0) {
    if (!debt) {
      debt = {
        id: SHIPPING_DEBT_ID,
        systemTag: SHIPPING_DEBT_TAG,
        direction: 'payable',
        person: 'Bên vận chuyển',
        currency: 'KRW',
        principal: delta,
        paid: 0,
        status: 'open',
        refInventoryId: null,
        date: normalizeOptionalDate(date) || localToday(),
        note: 'Tổng phí ship hàng hóa'
      };
      data.debts.push(debt);
      return debt;
    }
    debt.systemTag = SHIPPING_DEBT_TAG;
    debt.principal = number(debt.principal) + delta;
    debt.status = debtStatus(debt.principal, number(debt.paid));
    debt.date = normalizeOptionalDate(date) || debt.date || localToday();
    return debt;
  }
  if (!debt) return null;
  const nextPrincipal = Math.max(0, number(debt.principal) + delta);
  const paid = number(debt.paid);
  if (nextPrincipal <= 0 && paid <= 0) {
    data.debts = data.debts.filter(item => item.id !== debt.id);
    return null;
  }
  debt.principal = Math.max(paid, nextPrincipal);
  debt.status = debtStatus(debt.principal, paid);
  return debt;
}

export function walletBalances(data) {
  return data.wallets.map(item => {
    const balance = data.ledger.reduce((total, entry) => {
      const incoming = entry.destId === item.id && sameCurrency(entry.destCurrency, item.currency) ? number(entry.destAmount) : 0;
      const outgoing = entry.sourceId === item.id && sameCurrency(entry.sourceCurrency, item.currency) ? number(entry.sourceAmount) : 0;
      return total + incoming - outgoing;
    }, 0);
    return { ...clone(item), balance: Number.isFinite(balance) ? balance : 0 };
  });
}

export function walletBalance(data, walletId) {
  const result = walletBalances(data).find(item => item.id === walletId);
  if (!result) throw new Error('Ví không tồn tại.');
  return result.balance;
}

export function addOpeningBalance(data, { walletId, amount, date, note } = {}) {
  const target = wallet(data, walletId);
  const value = positive(amount, 'Số dư đầu kỳ');
  return pushLedger(data, {
    type: TYPES.OPENING,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: 'sys_opening',
    sourceCurrency: target.currency,
    sourceAmount: value,
    destId: target.id,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    note
  });
}

export function addAdjustmentBalance(data, { walletId, actualAmount, date, note, treatShortageAsExpense = false } = {}) {
  const target = wallet(data, walletId);
  const actual = nonNegative(actualAmount, 'Số dư thực tế');
  const current = walletBalance(data, walletId);
  const difference = actual - current;
  if (difference === 0) return null;
  const entryDate = normalizeOptionalDate(date) || localToday();

  if (difference < 0 && treatShortageAsExpense) {
    const shortage = Math.abs(difference);
    return pushLedger(data, {
      type: TYPES.PERSONAL_EXPENSE,
      date: entryDate,
      sourceId: target.id,
      sourceCurrency: target.currency,
      sourceAmount: shortage,
      destId: 'sys_personal_expense',
      destCurrency: target.currency,
      destAmount: shortage,
      rateSnapshot: data.settings.currentExchangeRate,
      bookRate: data.settings.currentExchangeRate,
      note: text(note, 'Đối soát ví (chi quên ghi)')
    });
  }

  const hasTransactions = data.ledger.some(entry => entry.sourceId === target.id || entry.destId === target.id);
  if (!hasTransactions) {
    return addOpeningBalance(data, {
      walletId,
      amount: actual,
      date: entryDate,
      note: note || 'Số dư đầu kỳ nhập nhanh'
    });
  }

  const sourceId = difference > 0 ? 'sys_adjustment' : target.id;
  const destId = difference > 0 ? target.id : 'sys_adjustment';
  const value = Math.abs(difference);
  return pushLedger(data, {
    type: TYPES.ADJUSTMENT,
    date: entryDate,
    sourceId,
    sourceCurrency: target.currency,
    sourceAmount: value,
    destId,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    note: note || 'Điều chỉnh số dư ví'
  });
}

export function addIncome(data, { walletId, amount, currency, date, note } = {}) {
  const target = ensureWalletCurrency(data, walletId, currency);
  const value = positive(amount, 'Thu nhập');
  return pushLedger(data, {
    type: TYPES.INCOME,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: 'sys_income',
    sourceCurrency: target.currency,
    sourceAmount: value,
    destId: target.id,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    note
  });
}

export function addExpense(data, { walletId, amount, currency, kind = 'biz', date, note } = {}) {
  const target = ensureWalletCurrency(data, walletId, currency);
  const value = positive(amount, 'Khoản chi');
  const type = kind === 'personal' ? TYPES.PERSONAL_EXPENSE : kind === 'gift' ? TYPES.GIFT : TYPES.BIZ_EXPENSE;
  const systemId = kind === 'personal' ? 'sys_personal_expense' : kind === 'gift' ? 'sys_gift' : 'sys_biz_expense';
  return pushLedger(data, {
    type,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: target.id,
    sourceCurrency: target.currency,
    sourceAmount: value,
    destId: systemId,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    note
  });
}

export function transfer(data, { sourceId, destId, amount, date, note } = {}) {
  if (sourceId === destId) throw new Error('Ví nguồn và ví đích phải khác nhau.');
  const source = wallet(data, sourceId);
  const dest = wallet(data, destId);
  if (source.currency !== dest.currency) {
    throw new Error('Chuyển tiền thường chỉ áp dụng giữa hai ví cùng loại tiền.');
  }
  const value = positive(amount, 'Số tiền chuyển');
  return pushLedger(data, {
    type: TYPES.TRANSFER,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId,
    sourceCurrency: source.currency,
    sourceAmount: value,
    destId,
    destCurrency: dest.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    note
  });
}

export function exchangeCurrency(data, {
  sourceId, destId, sourceAmount, destAmount, exchangeRate, bookRate, date, note
} = {}) {
  const source = wallet(data, sourceId);
  const dest = wallet(data, destId);
  if (source.currency === dest.currency) {
    throw new Error('Vui lòng chọn 2 ví khác loại tiền (KRW và VND).');
  }
  const sourceValue = positive(sourceAmount, `Số ${source.currency} chi`);
  let destValue = number(destAmount);
  if (!(destValue > 0) && number(exchangeRate) > 0) {
    const customRate = positive(exchangeRate, 'Tỷ giá đổi');
    destValue = source.currency === 'KRW'
      ? Math.round(sourceValue * customRate)
      : Math.round(sourceValue / customRate);
  }
  destValue = positive(destValue, `Số ${dest.currency} nhận`);
  const referenceRate = rateOf(data, bookRate);
  const fxRealizedVND = source.currency === 'KRW'
    ? destValue - sourceValue * referenceRate
    : destValue * referenceRate - sourceValue;

  return pushLedger(data, {
    type: TYPES.FX,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: source.id,
    sourceCurrency: source.currency,
    sourceAmount: sourceValue,
    destId: dest.id,
    destCurrency: dest.currency,
    destAmount: destValue,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: referenceRate,
    fxRealizedVND,
    note
  });
}

export function deleteLedgerEntry(data, entryId) {
  const entry = data.ledger.find(item => item.id === entryId);
  if (!entry) throw new Error('Giao dịch không tồn tại.');
  if (!DELETABLE_LEDGER_TYPES.has(entry.type)) {
    throw new Error('Hãy xóa giao dịch gắn với hàng hóa hoặc công nợ trong tab tương ứng.');
  }
  data.ledger = data.ledger.filter(item => item.id !== entryId);
  return true;
}

export function buyInventory(data, {
  itemName, buyDate, buyPriceKRW, shipCostKRW = 0, buyRate, walletId, note
} = {}) {
  const source = ensureWalletCurrency(data, walletId, 'KRW');
  const price = positive(buyPriceKRW, 'Giá mua');
  const shipCost = nonNegative(shipCostKRW || 0, 'Phí ship');
  const rate = rateOf(data, buyRate);
  const normalizedBuyDate = buyDate === undefined ? localToday() : normalizeOptionalDate(buyDate);
  const item = {
    id: id('item'),
    itemName: text(itemName, 'Hàng kinh doanh'),
    buyDate: normalizedBuyDate,
    buyPriceKRW: price,
    extraCostKRW: 0,
    shipCostKRW: shipCost,
    buyRate: rate,
    sellDate: null,
    sellCurrency: 'VND',
    sellPriceVND: 0,
    sellPriceKRW: 0,
    sellRate: 0,
    status: 'in_stock',
    note: text(note)
  };
  data.inventory.push(item);
  pushLedger(data, {
    type: TYPES.INVENTORY_BUY,
    date: item.buyDate || localToday(),
    sourceId: source.id,
    sourceCurrency: 'KRW',
    sourceAmount: price,
    destId: 'sys_inventory',
    destCurrency: 'KRW',
    destAmount: price,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: rate,
    refId: item.id,
    note
  });
  if (shipCost > 0) adjustShippingDebt(data, shipCost, item.buyDate);
  return item;
}

export function addInventoryCost(data, { itemId, walletId, amountKRW, date, note } = {}) {
  const item = findInventory(data, itemId);
  if (item.status !== 'in_stock') throw new Error('Chỉ được thêm phí cho hàng đang tồn.');
  const source = ensureWalletCurrency(data, walletId, 'KRW');
  const value = positive(amountKRW, 'Chi phí phát sinh');
  item.extraCostKRW = number(item.extraCostKRW) + value;
  return pushLedger(data, {
    type: TYPES.INVENTORY_COST,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: source.id,
    sourceCurrency: 'KRW',
    sourceAmount: value,
    destId: 'sys_inventory',
    destCurrency: 'KRW',
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: item.buyRate,
    refId: item.id,
    note
  });
}

export function updateInventoryBuy(data, {
  itemId, itemName, buyDate, buyCostKRW, totalCostKRW, shipCostKRW, buyRate, walletId, note
} = {}) {
  const item = findInventory(data, itemId);
  if (item.status !== 'in_stock') throw new Error('Chỉ sửa được hàng đang tồn.');
  const source = ensureWalletCurrency(data, walletId, 'KRW');
  const extraCost = number(item.extraCostKRW);
  const rawBuy = buyCostKRW !== undefined ? buyCostKRW : totalCostKRW;
  const totalBuy = positive(rawBuy, 'Giá mua');
  if (totalBuy <= extraCost) throw new Error('Giá mua phải lớn hơn chi phí phụ đã ghi vào ví.');
  const price = totalBuy - extraCost;
  const oldShip = number(item.shipCostKRW);
  const nextShip = shipCostKRW !== undefined ? nonNegative(shipCostKRW || 0, 'Phí ship') : oldShip;
  const rate = rateOf(data, number(buyRate) || item.buyRate || data.settings.currentExchangeRate);

  item.itemName = text(itemName, item.itemName);
  if (buyDate !== undefined) item.buyDate = normalizeOptionalDate(buyDate);
  item.buyPriceKRW = price;
  item.shipCostKRW = nextShip;
  item.buyRate = rate;
  item.note = text(note);

  const entry = data.ledger.find(e => e.type === TYPES.INVENTORY_BUY && e.refId === item.id);
  if (entry) {
    Object.assign(entry, compactLedgerEntry({
      ...entry,
      date: item.buyDate || entry.date || localToday(),
      sourceId: source.id,
      sourceCurrency: 'KRW',
      sourceAmount: price,
      destAmount: price,
      bookRate: rate,
      note: text(note)
    }));
  }

  const deltaShip = nextShip - oldShip;
  if (deltaShip !== 0) adjustShippingDebt(data, deltaShip, item.buyDate);
  return item;
}

export function updateSoldInventory(data, {
  itemId, itemName, buyDate, buyCostKRW, totalCostKRW, shipCostKRW, buyWalletId,
  sellDate, sellCurrency, sellPrice, sellPriceVND, sellPriceKRW, sellWalletId, note
} = {}) {
  const item = findInventory(data, itemId);
  if (item.status !== 'sold') throw new Error('Chỉ dùng cho đơn hàng đã bán.');

  const currency = assertCurrency(sellCurrency || item.sellCurrency || 'VND');
  const buySource = ensureWalletCurrency(data, buyWalletId, 'KRW');
  const sellDest = ensureWalletCurrency(data, sellWalletId, currency);

  const extraCost = number(item.extraCostKRW);
  const rawBuy = buyCostKRW !== undefined ? buyCostKRW : totalCostKRW;
  const totalBuy = positive(rawBuy, 'Giá mua');
  if (totalBuy <= extraCost) throw new Error('Giá mua phải lớn hơn chi phí phụ đã ghi vào ví.');
  const buyPrice = totalBuy - extraCost;

  const oldShip = number(item.shipCostKRW);
  const nextShip = shipCostKRW !== undefined ? nonNegative(shipCostKRW || 0, 'Phí ship') : oldShip;

  const rawSell = sellPrice !== undefined
    ? sellPrice
    : (currency === 'KRW' ? sellPriceKRW : sellPriceVND);
  const finalSellPrice = positive(rawSell, 'Giá bán');
  const rate = rateOf(data, number(item.sellRate) || number(item.buyRate) || data.settings.currentExchangeRate);

  const relatedDebts = data.debts.filter(debt => debt.refInventoryId === item.id);
  if (relatedDebts.some(debt => !sameCurrency(debt.currency, currency))) {
    throw new Error('Đơn này đang gắn công nợ bằng loại tiền khác, hãy xóa/tất toán công nợ trước khi đổi tiền bán.');
  }
  const debtPrincipalSum = relatedDebts.reduce((sum, debt) => sum + number(debt.principal), 0);
  if (finalSellPrice < debtPrincipalSum) {
    throw new Error('Giá bán không thể nhỏ hơn phần công nợ đang gắn với đơn này.');
  }
  const collectedPart = finalSellPrice - debtPrincipalSum;

  item.itemName = text(itemName, item.itemName);
  if (buyDate !== undefined) item.buyDate = normalizeOptionalDate(buyDate);
  item.buyPriceKRW = buyPrice;
  item.shipCostKRW = nextShip;
  item.sellDate = normalizeOptionalDate(sellDate) || normalizeOptionalDate(item.sellDate) || localToday();
  item.sellCurrency = currency;
  item.sellRate = rate;
  item.sellPriceKRW = currency === 'KRW' ? finalSellPrice : 0;
  item.sellPriceVND = currency === 'VND' ? finalSellPrice : Math.round(finalSellPrice * rate);
  item.note = text(note);

  const buyEntry = data.ledger.find(e => e.type === TYPES.INVENTORY_BUY && e.refId === item.id);
  if (buyEntry) {
    Object.assign(buyEntry, compactLedgerEntry({
      ...buyEntry,
      date: item.buyDate || buyEntry.date || localToday(),
      sourceId: buySource.id,
      sourceCurrency: 'KRW',
      sourceAmount: buyPrice,
      destAmount: buyPrice,
      note: item.note
    }));
  }

  const saleEntry = data.ledger.find(
    e => e.type === TYPES.INVENTORY_SALE && e.refId === item.id && e.destId !== 'sys_receivable'
  );
  if (saleEntry) {
    if (collectedPart > 0) {
      Object.assign(saleEntry, compactLedgerEntry({
        ...saleEntry,
        date: item.sellDate,
        sourceCurrency: currency,
        destId: sellDest.id,
        destCurrency: currency,
        sourceAmount: collectedPart,
        destAmount: collectedPart,
        bookRate: rate,
        note: item.note
      }));
    } else {
      data.ledger = data.ledger.filter(e => e.id !== saleEntry.id);
    }
  } else if (collectedPart > 0) {
    pushLedger(data, {
      type: TYPES.INVENTORY_SALE,
      date: item.sellDate,
      sourceId: 'sys_revenue',
      sourceCurrency: currency,
      sourceAmount: collectedPart,
      destId: sellDest.id,
      destCurrency: currency,
      destAmount: collectedPart,
      rateSnapshot: data.settings.currentExchangeRate,
      bookRate: rate,
      refId: item.id,
      note: item.note
    });
  }

  const deltaShip = nextShip - oldShip;
  if (deltaShip !== 0) adjustShippingDebt(data, deltaShip, item.sellDate);
  return item;
}

export function deleteInventory(data, { itemId } = {}) {
  const item = findInventory(data, itemId);
  const oldShip = number(item.shipCostKRW);
  const relatedIds = new Set([item.id]);
  for (const debt of data.debts) {
    if (debt.refInventoryId === item.id) relatedIds.add(debt.id);
  }
  data.ledger = data.ledger.filter(entry => !(
    entry.refId && relatedIds.has(entry.refId) &&
    [TYPES.INVENTORY_BUY, TYPES.INVENTORY_COST, TYPES.INVENTORY_SALE, TYPES.DEBT_COLLECT].includes(entry.type)
  ));
  data.debts = data.debts.filter(debt => debt.refInventoryId !== item.id);
  data.inventory = data.inventory.filter(entry => entry.id !== item.id);
  if (oldShip > 0) adjustShippingDebt(data, -oldShip);
  return true;
}

export function sellInventory(data, {
  itemId, sellDate, sellCurrency = 'VND', sellPrice, sellPriceVND, sellPriceKRW,
  shipCostKRW, sellRate, walletId, collected, collectedVND, person, note
} = {}) {
  const item = findInventory(data, itemId);
  if (item.status !== 'in_stock') throw new Error('Hàng đã được bán.');

  const currency = assertCurrency(sellCurrency || 'VND');
  const rawPrice = sellPrice !== undefined
    ? sellPrice
    : (currency === 'KRW' ? sellPriceKRW : sellPriceVND);
  const price = positive(rawPrice, 'Giá bán');
  const rate = rateOf(data, sellRate);

  const rawCollected = collected !== undefined
    ? collected
    : (currency === 'VND' && collectedVND !== undefined ? collectedVND : price);
  const collectedAmount = Math.min(Math.max(number(rawCollected), 0), price);
  const unpaid = price - collectedAmount;

  if (collectedAmount > 0) ensureWalletCurrency(data, walletId, currency);

  if (shipCostKRW !== undefined) {
    const oldShip = number(item.shipCostKRW);
    const nextShip = nonNegative(shipCostKRW || 0, 'Phí ship');
    item.shipCostKRW = nextShip;
    const deltaShip = nextShip - oldShip;
    if (deltaShip !== 0) adjustShippingDebt(data, deltaShip, sellDate || item.buyDate);
  }

  item.sellDate = normalizeOptionalDate(sellDate) || localToday();
  item.sellCurrency = currency;
  item.sellRate = rate;
  item.sellPriceKRW = currency === 'KRW' ? price : 0;
  item.sellPriceVND = currency === 'VND' ? price : Math.round(price * rate);
  item.status = 'sold';
  if (note !== undefined && note !== '') item.note = text(note);

  if (collectedAmount > 0) {
    pushLedger(data, {
      type: TYPES.INVENTORY_SALE,
      date: item.sellDate,
      sourceId: 'sys_revenue',
      sourceCurrency: currency,
      sourceAmount: collectedAmount,
      destId: walletId,
      destCurrency: currency,
      destAmount: collectedAmount,
      rateSnapshot: data.settings.currentExchangeRate,
      bookRate: rate,
      refId: item.id,
      note
    });
  }

  if (unpaid > 0) {
    const debt = createDebt(data, {
      direction: 'receivable',
      person,
      currency,
      principal: unpaid,
      refInventoryId: item.id,
      date: item.sellDate,
      note
    });
    pushLedger(data, {
      type: TYPES.INVENTORY_SALE,
      date: item.sellDate,
      sourceId: 'sys_revenue',
      sourceCurrency: currency,
      sourceAmount: unpaid,
      destId: 'sys_receivable',
      destCurrency: currency,
      destAmount: unpaid,
      rateSnapshot: data.settings.currentExchangeRate,
      bookRate: rate,
      refId: debt.id,
      note
    });
  }
  return item;
}

export function createDebt(data, { direction, person, currency, principal, paid = 0, refInventoryId = null, date, note } = {}) {
  if (!['receivable', 'payable'].includes(direction)) throw new Error('Hướng công nợ không hợp lệ.');
  const value = positive(principal, 'Gốc công nợ');
  const initialPaid = number(paid);
  if (initialPaid < 0 || initialPaid > value) throw new Error('Đã trả/đã thu không hợp lệ.');
  const debt = {
    id: id('debt'),
    direction,
    person: text(person, 'Chưa ghi tên'),
    currency: assertCurrency(currency),
    principal: value,
    paid: initialPaid,
    status: debtStatus(value, initialPaid),
    refInventoryId: refInventoryId || null,
    date: normalizeOptionalDate(date) || localToday(),
    note: text(note)
  };
  data.debts.push(debt);
  return debt;
}

export function updateDebt(data, { debtId, direction, person, currency, principal, paid, date, note } = {}) {
  const debt = data.debts.find(item => item.id === debtId);
  if (!debt) throw new Error('Khoản công nợ không tồn tại.');
  if (direction && !['receivable', 'payable'].includes(direction)) throw new Error('Hướng công nợ không hợp lệ.');
  const value = positive(principal ?? debt.principal, 'Gốc công nợ');
  const paidValue = number(paid ?? debt.paid);
  if (paidValue < 0 || paidValue > value) throw new Error('Đã trả/đã thu không hợp lệ.');
  debt.direction = direction || debt.direction;
  debt.person = text(person, debt.person);
  debt.currency = assertCurrency(currency || debt.currency);
  debt.principal = value;
  debt.paid = paidValue;
  debt.status = debtStatus(value, paidValue);
  debt.date = normalizeOptionalDate(date) || debt.date || localToday();
  debt.note = text(note);
  return debt;
}

export function deleteDebt(data, debtId) {
  const debt = data.debts.find(item => item.id === debtId);
  if (!debt) throw new Error('Khoản công nợ không tồn tại.');
  data.debts = data.debts.filter(item => item.id !== debtId);
  data.ledger = data.ledger.filter(entry => !(
    entry.refId === debtId &&
    [TYPES.LOAN_GIVEN, TYPES.LOAN_RECEIVED, TYPES.DEBT_COLLECT, TYPES.DEBT_REPAY].includes(entry.type)
  ));
  return true;
}

export function collectDebt(data, { debtId, walletId, amount, date, note } = {}) {
  const debt = findDebt(data, debtId, 'receivable');
  const target = ensureWalletCurrency(data, walletId, debt.currency);
  const value = positive(amount, 'Số tiền thu');
  if (value > debt.principal - debt.paid) throw new Error('Số tiền thu vượt phần còn lại.');
  debt.paid += value;
  debt.status = debtStatus(debt.principal, debt.paid);
  return pushLedger(data, {
    type: TYPES.DEBT_COLLECT,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: 'sys_receivable',
    sourceCurrency: debt.currency,
    sourceAmount: value,
    destId: target.id,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    refId: debt.id,
    note
  });
}

export function repayDebt(data, { debtId, walletId, amount, date, note } = {}) {
  const debt = findDebt(data, debtId, 'payable');
  const source = ensureWalletCurrency(data, walletId, debt.currency);
  const value = positive(amount, 'Số tiền trả');
  if (value > debt.principal - debt.paid) throw new Error('Số tiền trả vượt phần còn lại.');
  debt.paid += value;
  debt.status = debtStatus(debt.principal, debt.paid);
  return pushLedger(data, {
    type: TYPES.DEBT_REPAY,
    date: normalizeOptionalDate(date) || localToday(),
    sourceId: source.id,
    sourceCurrency: source.currency,
    sourceAmount: value,
    destId: 'sys_payable',
    destCurrency: debt.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    refId: debt.id,
    note
  });
}

export function loanGiven(data, { walletId, amount, currency, person, date, note } = {}) {
  const source = ensureWalletCurrency(data, walletId, currency);
  const value = positive(amount, 'Khoản cho vay');
  const entryDate = normalizeOptionalDate(date) || localToday();
  const debt = createDebt(data, { direction: 'receivable', person, currency: source.currency, principal: value, date: entryDate, note });
  pushLedger(data, {
    type: TYPES.LOAN_GIVEN,
    date: entryDate,
    sourceId: source.id,
    sourceCurrency: source.currency,
    sourceAmount: value,
    destId: 'sys_receivable',
    destCurrency: source.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    refId: debt.id,
    note
  });
  return debt;
}

export function loanReceived(data, { walletId, amount, currency, person, date, note } = {}) {
  const target = ensureWalletCurrency(data, walletId, currency);
  const value = positive(amount, 'Khoản vay nhận');
  const entryDate = normalizeOptionalDate(date) || localToday();
  const debt = createDebt(data, { direction: 'payable', person, currency: target.currency, principal: value, date: entryDate, note });
  pushLedger(data, {
    type: TYPES.LOAN_RECEIVED,
    date: entryDate,
    sourceId: 'sys_payable',
    sourceCurrency: target.currency,
    sourceAmount: value,
    destId: target.id,
    destCurrency: target.currency,
    destAmount: value,
    rateSnapshot: data.settings.currentExchangeRate,
    bookRate: data.settings.currentExchangeRate,
    refId: debt.id,
    note
  });
  return debt;
}

export function debtTotals(data) {
  return ['KRW', 'VND'].reduce((result, currency) => {
    result[currency] = { receivable: 0, payable: 0 };
    for (const debt of data.debts) {
      if (debt.currency !== currency) continue;
      const remaining = Math.max(number(debt.principal) - number(debt.paid), 0);
      result[currency][debt.direction] += remaining;
    }
    return result;
  }, {});
}

export function businessProfit(data, closingRate = data.settings.currentExchangeRate) {
  const rate = rateOf(data, closingRate);
  const revenue = data.inventory
    .filter(item => item.status === 'sold')
    .reduce((sum, item) => sum + itemRevenueVND(item, rate), 0);
  const soldCost = data.inventory
    .filter(item => item.status === 'sold')
    .reduce((sum, item) => sum + itemTotalCostKRW(item) * (number(item.buyRate) || rate), 0);
  const bizExpense = data.ledger
    .filter(entry => entry.destId === 'sys_biz_expense')
    .reduce((sum, entry) => sum + amountInVND(entry.destAmount, entry.destCurrency, number(entry.bookRate, rate)), 0);
  return revenue - soldCost - bizExpense;
}

export function calculateSummary(data, closingRate = data.settings.currentExchangeRate) {
  const rate = rateOf(data, closingRate);
  const balances = walletBalances(data);
  const walletKRW = balances.filter(item => item.currency === 'KRW').reduce((sum, item) => sum + item.balance, 0);
  const walletVND = balances.filter(item => item.currency === 'VND').reduce((sum, item) => sum + item.balance, 0);
  const inventoryCostKRW = data.inventory
    .filter(item => item.status === 'in_stock')
    .reduce((sum, item) => sum + itemTotalCostKRW(item), 0);
  const totals = debtTotals(data);
  const receivablesVND = totals.VND.receivable + totals.KRW.receivable * rate;
  const payablesVND = totals.VND.payable + totals.KRW.payable * rate;
  const netWorthVND = walletVND + totals.VND.receivable - totals.VND.payable
    + (walletKRW + inventoryCostKRW + totals.KRW.receivable - totals.KRW.payable) * rate;
  const fxRealizedVND = data.ledger.reduce((sum, entry) => sum + number(entry.fxRealizedVND), 0);
  const fxUnrealizedVND = data.inventory
    .filter(item => item.status === 'in_stock')
    .reduce((sum, item) => sum + itemTotalCostKRW(item) * (rate - (number(item.buyRate) || rate)), 0);

  return {
    walletsSummary: balances,
    walletKRW,
    walletVND,
    inventoryCostKRW,
    receivables: totals.KRW.receivable + totals.VND.receivable,
    payables: totals.KRW.payable + totals.VND.payable,
    receivablesVND,
    payablesVND,
    receivablesByCurrency: totals,
    businessProfitVND: businessProfit(data, rate),
    fxRealizedVND,
    fxUnrealizedVND,
    netWorthVND,
    closingRate: rate
  };
}

export function closePeriod(data, { periodKey, closingRate, note } = {}) {
  const key = text(periodKey);
  if (!key) throw new Error('Kỳ chốt sổ không được trống.');
  if (data.snapshots.some(snapshot => snapshot.periodKey === key)) {
    throw new Error('Kỳ này đã được chốt sổ.');
  }
  const summary = calculateSummary(data, closingRate);
  const snapshot = {
    id: id('snapshot'),
    periodKey: key,
    closedAt: timestamp(),
    closingRate: summary.closingRate,
    walletsSummary: clone(summary.walletsSummary),
    inventoryCostKRW: summary.inventoryCostKRW,
    receivables: summary.receivables,
    payables: summary.payables,
    businessProfitVND: summary.businessProfitVND,
    fxRealizedVND: summary.fxRealizedVND,
    fxUnrealizedVND: summary.fxUnrealizedVND,
    netWorthVND: summary.netWorthVND,
    note: text(note)
  };
  data.snapshots.push(snapshot);
  return snapshot;
}

export function cloneData(data) {
  return clone(data);
}
