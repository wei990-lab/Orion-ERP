/** Orion ERP Google Sheets Edition — 2026-11. Spreadsheet-bound Apps Script. */
const SPREADSHEET_ID='REPLACE_WITH_YOUR_SPREADSHEET_ID';
const SCHEMA={
 products:['id','sku','name','unit','cost_price','sale_price','reorder_level','active'],
 suppliers:['id','name','contact','phone','email','active'],
 customers:['id','name','contact','phone','email','active'],
 purchase_orders:['id','supplier_id','total','status','created_at'],
 sales_orders:['id','customer_id','total','status','created_at'],
 stock_balances:['product_id','quantity','updated_at'],
 purchase_items:['id','order_id','product_id','qty','unit_price','amount'],
 sales_items:['id','order_id','product_id','qty','unit_price','amount'],
 stock_movements:['id','product_id','order_type','order_id','change_qty','balance_after','created_at','actor'],
 audit_logs:['id','action','entity','entity_id','detail','created_at','actor'],
};
const MASTERS = ['products', 'suppliers', 'customers'];
const TYPES = ['purchase', 'sales'];
const DELETED_MASTER = -1;
const DELETED_ORDER = 'deleted';
const ZONE = 'Asia/Taipei';
// The audit marker and stock changes commit together. If the marker cannot be read,
// check Apps Script execution logs and audit_logs before clearing this script property.
// Clear it manually only after the previous batch is confirmed rejected or never submitted.
const PENDING_WRITE = 'ORION_PENDING_WRITE';
const MAX_CENTS = 999999999999999;
const PAGES = {
  dashboard: ['products', 'suppliers', 'customers', 'stock_balances', 'purchase_orders',
    'sales_orders', 'sales_items', 'stock_movements'],
  products: ['products'], suppliers: ['suppliers'], customers: ['customers'],
  purchase: ['products', 'suppliers', 'purchase_orders', 'purchase_items'],
  sales: ['products', 'customers', 'sales_orders', 'sales_items'],
  stock: ['products', 'stock_balances', 'stock_movements'], audit: ['audit_logs']
};

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index').setTitle('Orion ERP｜企業管理系統')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function sheets_() {
  if (typeof Sheets === 'undefined') throw Error('請在 Apps Script 的「服務」加入 Google Sheets API（識別碼 Sheets）。');
  return Sheets.Spreadsheets;
}

function initSheets_() {
  const data = read_(Object.keys(SCHEMA));
  return Object.fromEntries(Object.keys(data).map(name => [name, data[name].length]));
}

function now_() {
  return Utilities.formatDate(new Date(), ZONE, 'yyyy-MM-dd HH:mm:ss');
}

function dateCell_(value) {
  if (typeof value !== 'number') return value;
  return Utilities.formatDate(new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000)),
    'UTC', 'yyyy-MM-dd HH:mm:ss');
}

function read_(names) {
  const unique = [...new Set(names)];
  const ranges = unique.map(name => {
    if (!Object.prototype.hasOwnProperty.call(SCHEMA, name)) throw Error('未知資料表');
    return "'" + name + "'!A:" + String.fromCharCode(64 + SCHEMA[name].length);
  });
  const response = sheets_().Values.batchGet(SPREADSHEET_ID, {
    ranges, valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER'
  });
  return Object.fromEntries(unique.map((name, i) => {
    const [header = [], ...values] = response.valueRanges[i].values || [];
    const cols = SCHEMA[name];
    if (cols.some((key, col) => header[col] !== key)) throw Error(name + ' 表頭與原版不符，請核對。');
    return [name, values.map((row, index) => {
      if (row.every(value => value === '' || value == null)) return null;
      if (row[0] === '' || row[0] == null) throw Error(name + ' 第 ' + (index + 2) + ' 列缺少識別碼。');
      return Object.assign({__row: index + 2}, Object.fromEntries(cols.map((key, col) =>
        [key, key.endsWith('_at') ? dateCell_(row[col] ?? '') : row[col] ?? ''])));
    }).filter(Boolean)];
  }));
}

function publicRows_(rows) {
  return rows.map(({__row, ...record}) => record);
}

function visibleData_(data) {
  const visible = {...data};
  MASTERS.forEach(name => {
    if (data[name]) visible[name] = data[name].filter(row => Number(row.active) !== DELETED_MASTER);
  });
  TYPES.forEach(type => {
    const {orders, items} = orderTables_(type);
    if (!data[orders]) return;
    const removed = new Set(data[orders].filter(row => row.status === DELETED_ORDER).map(row => Number(row.id)));
    visible[orders] = data[orders].filter(row => !removed.has(Number(row.id)));
    if (data[items]) visible[items] = data[items].filter(row => !removed.has(Number(row.order_id)));
  });
  return visible;
}

function getRecords_(table) {
  const related = TYPES.filter(type => table === type + '_items').map(type => type + '_orders');
  return publicRows_(visibleData_(read_([table, ...related]))[table]);
}

function bootstrap_() {
  return Object.fromEntries(Object.entries(visibleData_(read_(Object.keys(SCHEMA)))).map(([key, rows]) =>
    [key, publicRows_(rows)]));
}

function loadPage_(page) {
  if (!Object.prototype.hasOwnProperty.call(PAGES, page)) throw Error('未知頁面');
  const data = visibleData_(read_(PAGES[page]));
  if (page === 'dashboard') return {dashboard: dashboard_(data)};
  return Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, publicRows_(rows)]));
}

function text_(value, label, required = false, max = 200) {
  const result = value == null ? '' : typeof value === 'string' ? value.trim() : null;
  if (result === null || result.length > max || (required && !result)) {
    throw Error(label + ' 格式不符，最多 ' + max + ' 字' + (required ? '，且必填。' : '。'));
  }
  return result;
}

function int_(value, label, min = 0) {
  if ((typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) ||
      !Number.isSafeInteger(Number(value)) || Number(value) < min) {
    throw Error(label + ' 必須是大於或等於 ' + min + ' 的整數。');
  }
  return Number(value);
}

function cents_(value, label) {
  if (!['string', 'number'].includes(typeof value) ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) {
    throw Error(label + ' 須為非負金額，最多兩位小數。');
  }
  const [whole, fraction = ''] = String(value).trim().split('.');
  return boundedCents_(Number(whole) * 100 + Number(fraction.padEnd(2, '0')), label);
}

function boundedCents_(value, label) {
  if (int_(value, label) > MAX_CENTS) throw Error(label + ' 超過金額上限。');
  return value;
}

function index_(records, key = 'id') {
  const result = new Map();
  records.forEach(record => {
    const id = int_(record[key], '識別碼', 1);
    if (result.has(id)) throw Error('資料有重複識別碼 ' + id + '，請先核對。');
    result.set(id, record);
  });
  return result;
}

function next_(records) {
  return int_(records.reduce((max, row) => Math.max(max, int_(row.id, '識別碼', 1)), 0) + 1, '新識別碼', 1);
}

function rowData_(values) {
  return {values: values.map(value => ({userEnteredValue:
    typeof value === 'number' ? {numberValue: value} : {stringValue: String(value ?? '')}
  }))};
}

function lock_(run) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw Error('另一筆操作正在處理，請稍後重試。');
  try {
    if (currentToken_) authorize_(currentToken_);
    const props = PropertiesService.getScriptProperties();
    settlePending_(props);
    return run(props);
  } finally {
    lock.releaseLock();
  }
}

function accountPending_(value) {
  return value && value.startsWith('{') ? JSON.parse(value) : null;
}

function finishPending_(props, account) {
  if (account) props.setProperty(account.key, account.value);
  props.deleteProperty(PENDING_WRITE);
}

function settlePending_(props) {
  const pending = props.getProperty(PENDING_WRITE);
  if (!pending) return;
  const record = accountPending_(pending);
  const uuid = record ? record.uuid : pending;
  const committed = read_(['audit_logs']).audit_logs.some(row => String(row.detail).endsWith(' | TX:' + uuid));
  if (!committed) throw Error('上一筆寫入結果待確認，已暫停寫入。請由管理員核對批次結果。參考碼：' + uuid);
  finishPending_(props, record?.account);
}

function commit_(props, data, changes, action, entity, id, detail, account, actor = currentActor_) {
  const uuid = Utilities.getUuid();
  const logs = data.audit_logs || read_(['audit_logs']).audit_logs;
  const audit = {id: next_(logs), action, entity, entity_id: id, detail: detail + ' | TX:' + uuid,
    created_at: now_(), actor};
  const metadata = sheets_().get(SPREADSHEET_ID, {fields: 'sheets(properties(sheetId,title))'});
  const ids = Object.fromEntries(metadata.sheets.map(s => [s.properties.title, s.properties.sheetId]));
  const requests = [...changes, {name: 'audit_logs', rows: [audit]}].map(change => {
    const sheetId = ids[change.name];
    if (sheetId === undefined) throw Error('缺少工作表 ' + change.name);
    if (change.row) {
      return {updateCells: {start: {sheetId, rowIndex: change.row - 1, columnIndex: change.col || 0},
        rows: [rowData_(change.values)], fields: 'userEnteredValue'}};
    }
    return {appendCells: {sheetId,
      rows: change.rows.map(row => rowData_(SCHEMA[change.name].map(key => row[key]))),
      fields: 'userEnteredValue'}};
  });
  props.setProperty(PENDING_WRITE, account ? JSON.stringify({uuid, account}) : uuid);
  try {
    sheets_().batchUpdate({requests}, SPREADSHEET_ID);
  } catch (error) {
    console.error(error);
    // A successful write whose response was lost can be confirmed by its atomic audit entry.
    let committed = false;
    try {
      committed = read_(['audit_logs']).audit_logs.some(row => String(row.detail).endsWith(' | TX:' + uuid));
    } catch (readError) {
      console.error(readError);
    }
    if (!committed) throw Error('無法確認寫入結果，已暫停寫入。請由管理員核對批次結果。參考碼：' + uuid);
  }
  finishPending_(props, account);
}

function saveMaster_(kind, obj) {
  if (!MASTERS.includes(kind) || !obj || typeof obj !== 'object') throw Error('不支援的資料類型。');
  return lock_(props => {
    const data = read_([kind, 'audit_logs']);
    const list = data[kind];
    const records = index_(list);
    const editing = obj.id != null && obj.id !== '';
    const id = editing ? int_(obj.id, '編號', 1) : next_(list);
    const old = records.get(id);
    if (editing && (!old || Number(old.active) === DELETED_MASTER)) throw Error('找不到紀錄。');
    const record = {id, name: text_(obj.name, '名稱', true), active: old ? old.active : 1};
    if (kind === 'products') {
      record.sku = text_(obj.sku, 'SKU', true, 80);
      if (list.some(row => Number(row.id) !== id &&
          String(row.sku).trim().toLowerCase() === record.sku.toLowerCase())) throw Error('SKU 已存在。');
      Object.assign(record, {
        unit: text_(obj.unit == null ? '件' : obj.unit, '單位', true, 30),
        cost_price: cents_(obj.cost_price, '成本價') / 100, sale_price: cents_(obj.sale_price, '售價') / 100,
        reorder_level: int_(obj.reorder_level, '安全庫存')
      });
    } else {
      record.contact = text_(obj.contact, '聯絡人');
      record.phone = text_(obj.phone, '電話', false, 80);
      record.email = text_(obj.email, 'Email', false, 254);
      if (record.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) throw Error('Email 格式不符。');
    }
    const change = old ? {name: kind, row: old.__row, col: 1,
      values: SCHEMA[kind].slice(1, -1).map(key => record[key])} : {name: kind, rows: [record]};
    commit_(props, data, [change], editing ? 'UPDATE' : 'CREATE', kind, id, record.name);
    return record;
  });
}

function setActive_(kind, id, active) {
  if (!MASTERS.includes(kind)) throw Error('不支援的資料類型。');
  id = int_(id, '編號', 1);
  active = int_(active, '啟用狀態');
  if (active > 1) throw Error('啟用狀態須為 0 或 1。');
  return lock_(props => {
    const data = read_([kind, 'audit_logs']);
    const row = index_(data[kind]).get(id);
    if (!row || Number(row.active) === DELETED_MASTER) throw Error('找不到資料。');
    if (Number(row.active) === active) return true;
    commit_(props, data, [{name: kind, row: row.__row, col: SCHEMA[kind].indexOf('active'),
      values: [active]}], 'STATUS', kind, id, 'active=' + active);
    return true;
  });
}

function deleteMaster_(kind, id) {
  if (!MASTERS.includes(kind)) throw Error('不支援的資料類型。');
  id = int_(id, '編號', 1);
  const references = kind === 'products'
    ? [['purchase_items', 'product_id'], ['sales_items', 'product_id'],
       ['stock_balances', 'product_id'], ['stock_movements', 'product_id']]
    : kind === 'suppliers' ? [['purchase_orders', 'supplier_id']] : [['sales_orders', 'customer_id']];
  return lock_(props => {
    const data = read_([kind, 'audit_logs', ...references.map(([name]) => name)]);
    const row = index_(data[kind]).get(id);
    if (!row) throw Error('找不到資料。');
    if (Number(row.active) === DELETED_MASTER) return {already: true};
    if (references.some(([name, key]) => data[name].some(record => Number(record[key]) === id))) {
      throw Error('已有訂單或庫存紀錄，請改用「停用」。');
    }
    commit_(props, data, [{name: kind, row: row.__row, col: SCHEMA[kind].indexOf('active'),
      values: [DELETED_MASTER]}], 'DELETE', kind, id, row.name);
    return {already: false};
  });
}

function orderTables_(type) {
  if (!TYPES.includes(type)) throw Error('訂單類型錯誤。');
  const party = type === 'purchase' ? 'supplier' : 'customer';
  return {orders: type + '_orders', items: type + '_items', parties: party + 's', partyKey: party + '_id'};
}

function lines_(lines, products, stored = false) {
  if (!Array.isArray(lines) || !lines.length || (!stored && lines.length > 100)) {
    throw Error(stored ? '訂單沒有明細。' : '訂單需要 1 至 100 項商品。');
  }
  const seen = new Set();
  return lines.map(line => {
    if (!line || typeof line !== 'object') throw Error('訂單明細格式錯誤。');
    const pid = int_(line.product_id, '商品編號', 1);
    const product = products.get(pid);
    if (!product || (!stored && Number(product.active) !== 1)) throw Error('商品不存在或已停用：' + pid);
    if (seen.has(pid)) throw Error('同張訂單不能重複選同一商品：' + pid);
    seen.add(pid);
    const qty = int_(line.qty, '數量', 1);
    const price = cents_(line.unit_price, '單價');
    const amount = boundedCents_(qty * price, '明細金額（分）');
    if (stored && cents_(line.amount, '原明細金額') !== amount) throw Error('商品 ' + pid + ' 明細金額與數量、單價不符。');
    return {product_id: pid, qty, unit_price: price / 100, amount: amount / 100};
  });
}

function total_(items) {
  return items.reduce((sum, line) => boundedCents_(sum + cents_(line.amount, '明細金額'), '訂單總額（分）'), 0);
}

function validateOrder_(order, data, t) {
  if (!index_(data[t.parties]).has(Number(order[t.partyKey]))) throw Error('訂單的供應商或客戶已不存在。');
  const lines = data[t.items].filter(row => Number(row.order_id) === Number(order.id));
  index_(lines);
  const items = lines_(lines, index_(data.products), true);
  if (total_(items) !== cents_(order.total, '原訂單總額')) throw Error('訂單總額與明細合計不符，請先核對。');
  return items;
}

function createOrder_(type, partyId, rawLines, token) {
  const t = orderTables_(type);
  partyId = int_(partyId, '供應商或客戶編號', 1);
  if (token != null && (typeof token !== 'string' || !/^[a-f0-9-]{36}$/i.test(token))) throw Error('送出識別碼無效。');
  if (!Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 100) throw Error('訂單需要 1 至 100 項商品。');
  const digest = token ? Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify([type, partyId, rawLines]))) : '';
  const prefix = 'REQ:' + token + ':';
  return lock_(props => {
    const data = read_([t.orders, t.items, t.parties, 'products', 'audit_logs']);
    const orders = index_(data[t.orders]);
    const existing = token && data.audit_logs.find(row => row.action === 'CREATE' && String(row.detail).startsWith(prefix));
    if (existing) {
      if (existing.entity !== t.orders || !String(existing.detail).startsWith(prefix + digest + ' ')) {
        throw Error('這筆送出識別碼已用於不同的訂單。');
      }
      const record = orders.get(Number(existing.entity_id));
      if (!record) throw Error('已有建立紀錄，但找不到訂單，請核對稽核。');
      if (record.status === DELETED_ORDER) throw Error('這次送出的訂單已刪除。');
      return publicRows_([record])[0];
    }
    const party = index_(data[t.parties]).get(partyId);
    if (!party || Number(party.active) !== 1) throw Error('請選有效供應商或客戶。');
    const items = lines_(rawLines, index_(data.products));
    const order = {id: next_(data[t.orders]), [t.partyKey]: partyId, total: total_(items) / 100,
      status: 'draft', created_at: now_()};
    const firstId = next_(data[t.items]);
    const details = items.map((item, i) => ({id: int_(firstId + i, '明細編號', 1),
      order_id: order.id, ...item}));
    commit_(props, data, [{name: t.orders, rows: [order]}, {name: t.items, rows: details}],
      'CREATE', t.orders, order.id, (token ? prefix + digest + ' ' : '') + 'total=' + order.total);
    return order;
  });
}

function orderStatus_(type, id, desired) {
  const t = orderTables_(type);
  id = int_(id, '訂單編號', 1);
  return lock_(props => {
    const approval = desired === 'approved';
    const tables = approval ? [t.items, t.parties, 'products'] : [];
    const data = read_([t.orders, 'stock_movements', 'audit_logs', ...tables]);
    const order = index_(data[t.orders]).get(id);
    if (!order) throw Error('找不到訂單。');
    if (order.status === desired) return true;
    if (!(approval ? ['draft'] : ['draft', 'approved']).includes(order.status)) {
      throw Error('目前狀態無法' + (approval ? '核准' : '取消') + '。');
    }
    if (movementsFor_(data.stock_movements, type, id).length) throw Error('訂單已有庫存異動，請先核對。');
    if (approval) validateOrder_(order, data, t);
    commit_(props, data, [statusChange_(t, order, desired)], approval ? 'APPROVE' : 'CANCEL',
      t.orders, id, desired);
    return true;
  });
}

function statusChange_(tables, order, status) {
  return {name: tables.orders, row: order.__row, col: SCHEMA[tables.orders].indexOf('status'), values: [status]};
}

function movementsFor_(movements, type, id) {
  return movements.filter(row => String(row.order_type).trim().toLowerCase() === type && Number(row.order_id) === id);
}

function approveOrder_(type, id) { return orderStatus_(type, id, 'approved'); }
function cancelOrder_(type, id) { return orderStatus_(type, id, 'cancelled'); }

function deleteOrder_(type, id) {
  const t = orderTables_(type);
  id = int_(id, '訂單編號', 1);
  return lock_(props => {
    const data = read_([t.orders, 'stock_movements', 'audit_logs']);
    const order = index_(data[t.orders]).get(id);
    if (!order) throw Error('找不到訂單。');
    if (order.status === DELETED_ORDER) return {already: true};
    if (!['draft', 'cancelled'].includes(order.status)) throw Error('只有草稿或已取消的訂單可以刪除。');
    if (movementsFor_(data.stock_movements, type, id).length) throw Error('訂單已有庫存異動，無法刪除。');
    commit_(props, data, [statusChange_(t, order, DELETED_ORDER)], 'DELETE', t.orders, id,
      'previous_status=' + order.status);
    return {already: false};
  });
}

function unresolvedProducts_(data) {
  const blocked = new Set();
  TYPES.forEach(type => {
    const t = orderTables_(type);
    const status = index_(data[t.orders]);
    const processing = new Set(data[t.orders].filter(row => row.status === 'processing').map(row => Number(row.id)));
    const detailIds = new Set();
    data[t.items].forEach(row => {
      if (!processing.has(Number(row.order_id))) return;
      detailIds.add(Number(row.order_id));
      blocked.add(Number(row.product_id));
    });
    data.stock_movements.forEach(row => {
      if (String(row.order_type).trim().toLowerCase() !== type) return;
      if (status.get(Number(row.order_id))?.status !== 'completed') blocked.add(Number(row.product_id));
    });
    if ([...processing].some(id => !detailIds.has(id))) {
      throw Error('舊版處理中訂單缺少明細，暫停入出庫，請先核對。');
    }
  });
  return blocked;
}

function completeOrder_(type, id) {
  const t = orderTables_(type);
  id = int_(id, '訂單編號', 1);
  return lock_(props => {
    const data = read_(['purchase_orders', 'purchase_items', 'sales_orders', 'sales_items', t.parties,
      'products', 'stock_balances', 'stock_movements', 'audit_logs']);
    const order = index_(data[t.orders]).get(id);
    if (!order) throw Error('找不到訂單。');
    if (order.status === 'completed') return {ok: true, already: true};
    if (order.status === 'processing') throw Error('舊版交易待核對，請使用「核對」查看明細與流水。');
    if (order.status !== 'approved') throw Error('請先核准訂單。');
    if (movementsFor_(data.stock_movements, type, id).length) throw Error('已有異動紀錄，請先核對。');

    const items = validateOrder_(order, data, t);
    const blocked = unresolvedProducts_(data);
    const balances = index_(data.stock_balances, 'product_id');
    const stamp = now_();
      const firstId = next_(data.stock_movements);
    const changes = [];
    const newBalances = [];
    const movements = items.map((item, i) => {
      const pid = item.product_id;
      if (blocked.has(pid)) throw Error('商品 ' + pid + ' 涉及舊版異常異動，請先核對。');
      const balance = balances.get(pid);
      const before = balance ? int_(balance.quantity, '商品 ' + pid + ' 目前庫存') : 0;
      const delta = type === 'purchase' ? item.qty : -item.qty;
      if (before + delta < 0) throw Error('商品 ' + pid + ' 庫存不足（現有 ' + before + '，需求 ' + item.qty + '）。');
      const after = int_(before + delta, '新庫存');
      if (balance) changes.push({name: 'stock_balances', row: balance.__row, col: 1, values: [after, stamp]});
      else newBalances.push({product_id: pid, quantity: after, updated_at: stamp});
      return {id: int_(firstId + i, '異動編號', 1), product_id: pid, order_type: type,
        order_id: id, change_qty: delta, balance_after: after, created_at: stamp, actor: currentActor_};
    });
    if (newBalances.length) changes.push({name: 'stock_balances', rows: newBalances});
    changes.push({name: 'stock_movements', rows: movements}, statusChange_(t, order, 'completed'));
    commit_(props, data, changes, 'COMPLETE', t.orders, id, 'total=' + order.total);
    return {ok: true, already: false};
  });
}

function inspectOrder_(type, id) {
  const t = orderTables_(type);
  id = int_(id, '訂單編號', 1);
  const data = read_([t.orders, t.items, 'stock_balances', 'stock_movements', 'audit_logs']);
  const order = index_(data[t.orders]).get(id);
  if (!order) throw Error('找不到訂單。');
  const items = data[t.items].filter(row => Number(row.order_id) === id);
  const moves = movementsFor_(data.stock_movements, type, id);
  const balances = index_(data.stock_balances, 'product_id');
  const productIds = new Set([...items, ...moves].map(row => Number(row.product_id)));
  return {
    status: order.status,
    rows: [...productIds].map(pid => ({
      product_id: pid,
      expected: items.filter(row => Number(row.product_id) === pid).map(row => row.qty),
      movements: moves.filter(row => Number(row.product_id) === pid).map(row => ({
        id: row.id, qty: row.change_qty, after: row.balance_after, time: row.created_at
      })),
      current: balances.get(pid)?.quantity ?? '無庫存列'
    })),
    audit: publicRows_(data.audit_logs.filter(row => row.entity === t.orders && Number(row.entity_id) === id))
  };
}

function summary_() {
  const data = dashboard_(visibleData_(read_(PAGES.dashboard)));
  return {...data, orders: data.salesOrders};
}

function dashboard_(data) {
  const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const products = data.products.filter(row => Number(row.active) === 1);
  const balance = new Map(data.stock_balances.map(row => [Number(row.product_id), num(row.quantity)]));
  const low = products.filter(row => (balance.get(Number(row.id)) || 0) <= num(row.reorder_level));
  const sold = data.sales_orders.filter(row => row.status === 'completed');
  const bought = data.purchase_orders.filter(row => row.status === 'completed');
  const salesIds = new Set(sold.map(row => Number(row.id)));
  const productMap = new Map(data.products.map(row => [Number(row.id), row]));
  const months = new Map();
  const today = now_().slice(0, 7).split('-').map(Number);
  for (let offset = 5; offset >= 0; offset--) {
    const date = new Date(Date.UTC(today[0], today[1] - 1 - offset, 1));
    months.set(date.toISOString().slice(0, 7), {sales: 0, purchase: 0, incoming: 0, outgoing: 0});
  }
  const completed = {sales: salesIds, purchase: new Set(bought.map(row => Number(row.id)))};
  const completion = {sales: new Map(), purchase: new Map()};
  data.stock_movements.forEach(row => {
    const type = String(row.order_type).trim().toLowerCase();
    const id = Number(row.order_id);
    if (!TYPES.includes(type) || !completed[type].has(id)) return;
    const stamp = String(row.created_at);
    if (/^\d{4}-\d{2}-\d{2}/.test(stamp) && stamp > (completion[type].get(id) || '')) {
      completion[type].set(id, stamp);
    }
    const bucket = months.get(stamp.slice(0, 7));
    const qty = num(row.change_qty);
    if (bucket && type === 'purchase' && qty > 0) bucket.incoming += qty;
    if (bucket && type === 'sales' && qty < 0) bucket.outgoing -= qty;
  });
  [[sold, 'sales'], [bought, 'purchase']].forEach(([orders, type]) => orders.forEach(order => {
    const stamp = completion[type].get(Number(order.id)) || String(order.created_at);
    const bucket = months.get(stamp.slice(0, 7));
    if (bucket) bucket[type] += num(order.total);
  }));
  const ranking = new Map();
  let estimatedProfit = 0;
  let missingCost = 0;
  data.sales_items.forEach(line => {
    if (!salesIds.has(Number(line.order_id))) return;
    const id = Number(line.product_id);
    const product = productMap.get(id);
    const amount = num(line.amount);
    if (product && product.cost_price !== '' && Number.isFinite(Number(product.cost_price))) {
      estimatedProfit += amount - num(line.qty) * num(product.cost_price);
    } else {
      missingCost++;
    }
    const entry = ranking.get(id) || {label: product ? product.sku + ' ' + product.name : '商品 ' + id, amount: 0};
    entry.amount += amount;
    ranking.set(id, entry);
  });
  const sum = rows => rows.reduce((total, row) => total + num(row.total), 0);
  const statuses = ['draft', 'approved', 'processing', 'completed', 'cancelled'].map(status => ({
    status, purchase: data.purchase_orders.filter(row => row.status === status).length,
    sales: data.sales_orders.filter(row => row.status === status).length
  }));
  const out = products.filter(row => (balance.get(Number(row.id)) || 0) <= 0).length;
  return {
    products: products.length,
    customers: data.customers.filter(row => Number(row.active) === 1).length,
    suppliers: data.suppliers.filter(row => Number(row.active) === 1).length,
    purchaseOrders: data.purchase_orders.length, salesOrders: data.sales_orders.length,
    stockValue: products.reduce((total, row) => total + (balance.get(Number(row.id)) || 0) * num(row.cost_price), 0),
    salesRevenue: sum(sold), purchaseCost: sum(bought), estimatedProfit, missingCost,
    lowStock: low.map(row => ({sku: row.sku, name: row.name,
      qty: balance.get(Number(row.id)) || 0, level: num(row.reorder_level)})),
    months: [...months].map(([month, values]) => ({month, ...values})), statuses,
    ranks: [...ranking.values()].sort((a, b) => b.amount - a.amount).slice(0, 8),
    stockHealth: {out, low: low.length - out, normal: products.length - low.length}
  };
}

const ACCOUNT_PREFIX = 'ORION_ACCOUNT_';
const SESSION_SECONDS = 1800;
const ROLES = {
  viewer: ['read'],
  operator: ['read', 'create'],
  manager: ['read', 'create', 'master', 'process', 'audit'],
  admin: ['read', 'create', 'master', 'process', 'audit', 'delete', 'accounts']
};
const ACTIONS = {
  initSheets: ['audit', initSheets_], loadPage: ['read', loadPage_],
  getRecords: ['read', getRecords_], bootstrap: ['read', bootstrap_], summary: ['read', summary_],
  inspectOrder: ['read', inspectOrder_],
  createOrder: ['create', createOrder_],
  saveMaster: ['master', saveMaster_], setActive: ['master', setActive_],
  approveOrder: ['process', approveOrder_], completeOrder: ['process', completeOrder_],
  cancelOrder: ['process', cancelOrder_],
  deleteOrder: ['delete', deleteOrder_], deleteMaster: ['delete', deleteMaster_]
};
let currentActor_ = '';
let currentToken_ = '';

function digestHex_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function sameDigest_(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < 64; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function account_(name) {
  const props = PropertiesService.getScriptProperties();
  const key = ACCOUNT_PREFIX + name;
  if (accountPending_(props.getProperty(PENDING_WRITE))?.account?.key === key) return null;
  return parseAccount_(props.getProperty(key) || '');
}

function parseAccount_(entry) {
  const parts = /^(admin|manager|operator|viewer):(v2:)?([a-f0-9]{64})(?::([a-f0-9-]{36}))?(:disabled)?$/.exec(entry);
  return parts ? {role: parts[1], custom: Boolean(parts[2]), hash: parts[3], revision: parts[4] || '', disabled: Boolean(parts[5])} : null;
}

function proofFormat_(value) {
  return typeof value === 'string' && /^(?:[a-f0-9]{32}|v2:[a-f0-9]{64})$/.test(value);
}

function verifyPassword_(account, proof) {
  const custom = proof.startsWith('v2:');
  const hash = digestHex_(custom ? 'orion-password-v2:' + proof.slice(3) : 'orion-password-v1:' + proof);
  return sameDigest_(hash, account ? account.hash : '0'.repeat(64)) &&
    !!account && !account.disabled && account.custom === custom;
}

function changePassword(token, previous, replacement) {
  if (!proofFormat_(previous) || !proofFormat_(replacement) || !replacement.startsWith('v2:')) {
    throw Error('密碼格式不符。');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) throw Error('系統忙碌，請稍後再試。');
  try {
    const identity = authorize_(token);
    const account = account_(identity.username);
    if (!verifyPassword_(account, previous)) throw Error('目前的密碼不正確。');
    if (previous === replacement) throw Error('新密碼須與目前的密碼不同。');
    const hash = digestHex_('orion-password-v2:' + replacement.slice(3));
    PropertiesService.getScriptProperties().setProperty(ACCOUNT_PREFIX + identity.username,
      accountValue_(account.role, true, hash));
    logout(token);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function login(username, password, nonce) {
  const name = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(name) ||
      !proofFormat_(password) ||
      typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) {
    throw Error('帳號或密碼錯誤。');
  }
  const cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) throw Error('系統忙碌，請稍後再試。');
  try {
    const now = Date.now();
    const bucket = 'orion-login:' + Math.floor(now / 60000);
    const attempts = Number(cache.get(bucket) || 0);
    if (attempts >= 60) throw Error('登入嘗試過多，請稍後再試。');
    cache.put(bucket, String(attempts + 1), 65);

    const account = account_(name);
    if (!verifyPassword_(account, password)) {
      throw Error('帳號或密碼錯誤。');
    }
    const token = nonce + Utilities.getUuid().replace(/-/g, '').toLowerCase();
    const key = sessionKey_(token);
    cache.put(key, JSON.stringify({name, role: account.role, custom: account.custom, hash: account.hash, revision: account.revision,
      expires: now + SESSION_SECONDS * 1000}), SESSION_SECONDS);
    return {token, username: name, role: account.role, permissions: ROLES[account.role], validForSeconds: SESSION_SECONDS, mustChange: !account.custom};
  } finally {
    lock.releaseLock();
  }
}

function sessionKey_(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{96}$/.test(token)) return null;
  return 'orion-session:' + digestHex_(token);
}

function logout(token) {
  const key = sessionKey_(token);
  if (key) CacheService.getScriptCache().remove(key);
  return true;
}

function authorize_(token) {
  const key = sessionKey_(token);
  const saved = key && CacheService.getScriptCache().get(key);
  if (!saved) throw Error('AUTH_REQUIRED：請重新登入。');
  const session = JSON.parse(saved);
  const account = account_(session.name);
  if (Date.now() >= session.expires || !account || account.disabled || account.role !== session.role || account.custom !== session.custom ||
      account.revision !== session.revision || !sameDigest_(account.hash, session.hash)) {
    CacheService.getScriptCache().remove(key);
    throw Error('AUTH_REQUIRED：請重新登入。');
  }
  return {username: session.name, role: account.role, permissions: ROLES[account.role], mustChange: !account.custom};
}

function rpc(token, action, args) {
  const identity = authorize_(token);
  if (action === 'session') return identity;
  if (identity.mustChange) throw Error('請先設定自己的密碼。');
  if (action === 'listAccounts' || action === 'manageAccount') {
    if (!identity.permissions.includes('accounts')) throw Error('你的帳號沒有帳號管理權限。');
    if (action === 'listAccounts') return lock_(props => {
      authorize_(token);
      return listAccounts_(props);
    });
    if (!Array.isArray(args) || args.length !== 1) throw Error('無效的帳號操作。');
    return manageAccount_(token, args[0]);
  }
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, action) ||
      !Array.isArray(args) || args.length > 4) throw Error('無效的操作。');
  const [permission, run] = ACTIONS[action];
  if (!identity.permissions.includes(permission) ||
      (!identity.permissions.includes('audit') &&
        ((action === 'loadPage' && args[0] === 'audit') || (action === 'getRecords' && args[0] === 'audit_logs')))) {
    throw Error('你的帳號沒有此操作權限。');
  }
  currentActor_ = identity.username;
  currentToken_ = token;
  try {
    const result = run(...args);
    if (!identity.permissions.includes('audit') && action === 'bootstrap') delete result.audit_logs;
    if (!identity.permissions.includes('audit') && action === 'inspectOrder') result.audit = [];
    return result;
  } finally {
    currentActor_ = '';
    currentToken_ = '';
  }
}

function accountValue_(role, custom, hash, disabled = false) {
  return role + ':' + (custom ? 'v2:' : '') + hash + ':' + Utilities.getUuid() + (disabled ? ':disabled' : '');
}

function listAccounts_(props) {
  return Object.entries(props.getProperties()).flatMap(([key, value]) => {
    if (!key.startsWith(ACCOUNT_PREFIX)) return [];
    const username = key.slice(ACCOUNT_PREFIX.length);
    const account = parseAccount_(value);
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || !account) return [];
    return [{username, role: account.role, mustChange: !account.custom, disabled: account.disabled}];
  }).sort((a, b) => a.username.localeCompare(b.username));
}

function manageAccount_(token, request) {
  if (!request || typeof request !== 'object') throw Error('無效的帳號操作。');
  const {operation, role, temporaryHash} = request;
  const username = typeof request.username === 'string' ? request.username.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) throw Error('帳號須為 3 至 40 個英數字，可包含句點、底線或連字號。');
  if (!['create', 'role', 'reset', 'disable', 'enable'].includes(operation)) throw Error('無效的帳號操作。');
  if (['create', 'role'].includes(operation) && !Object.prototype.hasOwnProperty.call(ROLES, role)) throw Error('角色無效。');
  if (['create', 'reset'].includes(operation) && (typeof temporaryHash !== 'string' || !/^[a-f0-9]{64}$/.test(temporaryHash))) {
    throw Error('臨時密碼格式不符。');
  }
  return lock_(props => {
    const identity = authorize_(token);
    if (identity.mustChange || !identity.permissions.includes('accounts')) throw Error('你的帳號沒有帳號管理權限。');
    const key = ACCOUNT_PREFIX + username;
    const stored = props.getProperty(key);
    const save = (value, action, detail) => {
      commit_(props, {}, [], action, 'accounts', username, detail, {key, value}, identity.username);
      return true;
    };
    if (operation === 'create') {
      if (stored !== null && stored !== undefined) throw Error('帳號已存在。');
      return save(accountValue_(role, false, temporaryHash), 'ACCOUNT_CREATE', '角色：' + roleLabel_(role));
    }

    const old = parseAccount_(stored || '');
    if (!old) throw Error('找不到帳號。');
    if (operation === 'disable' || operation === 'enable') {
      const disabled = operation === 'disable';
      if (old.disabled === disabled) return true;
      if (disabled && username === identity.username) throw Error('不能停用目前登入的帳號。');
      return save(accountValue_(old.role, old.custom, old.hash, disabled),
        disabled ? 'ACCOUNT_DISABLE' : 'ACCOUNT_ENABLE', disabled ? '帳號已停用' : '帳號已重新啟用');
    }
    if (operation === 'reset') {
      if (username === identity.username) throw Error('請從「修改密碼」更新自己的密碼。');
      return save(accountValue_(old.role, false, temporaryHash, old.disabled),
        'ACCOUNT_RESET', '已重設臨時密碼');
    }
    if (old.role === role) return true;
    if (old.role === 'admin' && !listAccounts_(props).some(account =>
      account.username !== username && account.role === 'admin' && !account.mustChange && !account.disabled)) {
      throw Error('必須保留至少一位已設定個人密碼的管理員。');
    }
    return save(accountValue_(role, old.custom, old.hash, old.disabled),
      'ACCOUNT_ROLE', '角色由' + roleLabel_(old.role) + '改為' + roleLabel_(role));
  });
}

function roleLabel_(role) {
  return {admin: '管理員', manager: '主管', operator: '作業員', viewer: '查閱者'}[role];
}
