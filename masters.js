/* Jan/San ERP — customers, items, vendors */
'use strict';

/* Shared layout: search list on the left, record on the right */
class MasterScreen {
  constructor(key = null) { this.openKey = key; this.rec = null; this.dirty = false; this.tab = 0; }
  baseKeys() {
    return [
      { k: 'F1', l: 'Help', run: () => helpBox(this.helpExtra || []) },
      { k: 'F2', l: 'Save', run: () => this.save(), off: !this.rec },
      { k: 'F3', l: 'Search', run: () => { $('.m-q', this.el).focus(); $('.m-q', this.el).select(); } },
      { k: 'F7', l: 'New', run: () => this.newRec() },
    ];
  }
  keys() { return this.baseKeys(); }
  async canLeave() { return !this.dirty || await confirmBox('Leave without saving your changes?', 'Leave', 'Stay'); }
  firstFocus() { return this.rec ? $('.m-detail [data-k]:not([disabled])', this.el) : $('.m-q', this.el); }

  mount(el) {
    this.el = el;
    el.innerHTML = `<div class="master"><div class="m-list"><input class="m-q" placeholder="${esc(this.searchHint)}" autocomplete="off" spellcheck="false">
      <div class="m-rows"></div></div><div class="m-detail"><p class="empty">Search on the left, or press <kbd>F7</kbd> to add a new one.</p></div></div>`;
    this.list = new KeyList($('.m-rows', el), { cols: this.listCols, onPick: r => r && this.open(r), empty: 'No matches' });
    const q = $('.m-q', el);
    q.addEventListener('input', debounce(() => this.search(), 200));
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); this.list.el.focus(); }
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const r = this.list.current(); if (r) this.open(r); }
    });
    this.search();
    if (this.openKey) this.openByKey(this.openKey);
  }
  onShow() { this.search(); if (this.rec?.id && !this.dirty) this.openByKey(String(this.rec.id)); }
  async search() { try { this.list.set(await this.searchFn($('.m-q', this.el).value.trim())); } catch (e) { say(e.message, 'err'); } }
  async open(r) {
    if (this.dirty && !(await confirmBox('Discard your changes?', 'Discard', 'Keep'))) return;
    this.openByKey(String(r.id));
  }
  async openByKey(key) {
    try {
      const rec = await this.getFn(key);
      if (!rec) { say('Not found', 'err'); return; }
      this.rec = rec; this.drawDetail(); this.dirty = false;
      $('.m-detail [data-k]:not([disabled])', this.el)?.focus();
    } catch (e) { say(e.message, 'err'); }
  }
  async newRec() {
    if (this.dirty && !(await confirmBox('Discard your changes?', 'Discard', 'Keep'))) return;
    this.rec = this.blank(); this.tab = 0; this.drawDetail(); this.dirty = false;
    $('.m-detail [data-k]', this.el)?.focus();
  }
  drawDetail() {
    const d = $('.m-detail', this.el), r = this.rec, tabs = this.tabs ? this.tabs(r) : null;
    d.innerHTML = `<div class="m-title"><h2>${r.id ? esc(this.recTitle(r)) : 'New ' + esc(this.noun)}</h2>${this.recBadges ? this.recBadges(r) : ''}</div>
      ${tabs ? `<div class="tabs">${tabs.map((t, i) => `<button data-tab="${i}" class="${i === this.tab ? 'on' : ''}" ${!r.id && i ? 'disabled' : ''}><kbd>Alt+${i + 1}</kbd> ${esc(t.l)}</button>`).join('')}</div>` : ''}
      <div class="tab-body"></div>`;
    $$('[data-tab]', d).forEach(b => b.onclick = () => this.showTab(+b.dataset.tab));
    App.drawKeys();
    this.showTab(r.id ? this.tab : 0);
  }
  showTab(i) {
    if (!this.tabs) { this.drawForm($('.tab-body', this.el)); return; }
    const tabs = this.tabs(this.rec);
    if (!this.rec.id && i) return;
    if (i > 0 && this.dirty) say('Save (F2) before leaving the main tab', 'err');
    this.tab = i;
    $$('[data-tab]', this.el).forEach(b => b.classList.toggle('on', +b.dataset.tab === i));
    const body = $('.tab-body', this.el);
    if (i === 0) this.drawForm(body); else tabs[i].draw(body);
    App.drawKeys();
  }
  drawForm(body) {
    body.innerHTML = this.sections.map(s => `<fieldset><legend>${esc(s.l)}</legend><div class="grid g4">${fieldsHTML(s.f(this.rec), this.toForm(this.rec))}</div></fieldset>`).join('');
    // (a field removed from the page can still fire "change" — ignore those)
    $$('[data-k]', body).forEach(i => ['input', 'change'].forEach(ev => i.addEventListener(ev, () => { if (i.isConnected) this.dirty = true; })));
    const last = $$('[data-k]:not([disabled])', body).pop();
    if (last) last._enter = () => this.save();
    this.afterForm?.(body);
  }
  onKey(e, k) {
    const m = /^Alt\+(\d)$/.exec(k);
    if (m && this.tabs && this.rec) { this.showTab(+m[1] - 1); return true; }
    return this.tabKey?.(e, k) || false;
  }
  async save() {
    if (!this.rec) return;
    if (this.tab !== 0) { this.showTab(0); }
    const f = readForm($('.tab-body', this.el));
    let row;
    try { row = await this.fromForm(f, this.rec); } catch (e) { say(e.message, 'err'); return; }
    if (!row) return;
    if (this.rec.id) row.id = this.rec.id;
    try {
      const saved = await API.rpc('save_record', { p_table: this.table, p_row: row });
      this.dirty = false;
      say(`${this.noun[0].toUpperCase() + this.noun.slice(1)} saved`);
      await this.afterSave?.(saved);
      await this.openByKey(String(saved.id));
      this.search();
    } catch (e) { say(e.message.includes('duplicate') ? `That ${this.noun} number is already used` : e.message, 'err'); }
  }
}

/* ======================= Customers ======================= */
class CustomerScreen extends MasterScreen {
  title = 'Customers'; noun = 'customer'; table = 'customers';
  searchHint = 'Code, name, phone';
  listCols = [{ k: 'cust_no', l: 'Cust #' }, { k: 'name', l: 'Name' }, { k: 'city', l: 'City' }, { l: 'Balance', cls: 'num', f: r => num(r.balance) ? money(r.balance) : '' }];
  helpExtra = [{ k: 'Alt+1…7', l: 'Switch tabs' }, { k: 'Insert', l: 'Add (ship-to, price, standing order)' }, { k: 'Ctrl+Delete', l: 'Remove the selected row' }];
  searchFn = q => API.rpc('search_customers', { p_q: q, p_limit: 200 });
  getFn = k => API.rpc('get_customer', { p_key: k });
  recTitle = r => `${r.cust_no} — ${r.name}`;
  recBadges = r => `${r.credit_hold ? '<span class="badge st-void">Credit hold</span>' : ''}${r.active ? '' : '<span class="badge">Inactive</span>'}
    ${r.aging ? `<span class="m-bal">Balance <b>$${money(r.aging.total_due)}</b></span>` : ''}`;
  blank() { return { cust_no: '', name: '', price_level: 'A', terms: 'NET 30', ship_via: 'OTR', taxable: true, active: true, finance_charge: 'N', since: today() }; }
  keys() {
    return [...this.baseKeys(),
      { k: 'F4', l: 'New order', run: () => this.rec?.id && App.go(Object.assign(new OrderScreen(), { pendingCust: this.rec.cust_no })), off: !this.rec?.id },
      { k: 'F6', l: 'Statement', run: () => this.rec?.id && printStatement(this.rec.id), off: !this.rec?.id },
      { k: 'F8', l: 'Payments', run: () => this.rec?.id && App.go(new ARScreen(this.rec.id)), off: !this.rec?.id }];
  }
  toForm(r) { return { ...r, tax_rate: r.tax_rate == null ? '' : +(r.tax_rate * 100).toFixed(4) }; }
  fromForm(f) {
    if (!f.cust_no) throw new Error('Customer # is required');
    if (!f.name) throw new Error('Name is required');
    return { ...f, tax_rate: f.tax_rate == null ? null : f.tax_rate / 100, salesperson: f.salesperson || null, route: f.route || null, since: f.since || today() };
  }
  get sections() {
    const L = App.lk;
    return [
      { l: 'Account', f: r => [
        { k: 'cust_no', l: 'Customer #', up: true, ro: !!r.id }, { k: 'alt_no', l: 'Alt #' }, { k: 'alpha_sort', l: 'Sort name' }, { k: 'business_type', l: 'Business type' },
        { k: 'name', l: 'Name', w: 2 }, { k: 'contact', l: 'Contact' }, { k: 'ap_contact', l: 'Accounts payable contact' },
        { k: 'addr1', l: 'Address', w: 2 }, { k: 'addr2', l: 'Address 2', w: 2 },
        { k: 'city', l: 'City' }, { k: 'state', l: 'State', up: true }, { k: 'zip', l: 'Zip' }, { k: 'source', l: 'Source' },
        { k: 'phone1', l: 'Phone' }, { k: 'phone2', l: 'Phone 2' }, { k: 'fax', l: 'Fax' }, { k: 'email', l: 'Email', t: 'email' },
        { k: 'invoice_email', l: 'Email invoices to', t: 'email', w: 2 }, { k: 'first_name', l: 'First name' }, { k: 'last_name', l: 'Last name' }] },
      { l: 'Pricing & shipping', f: () => [
        { k: 'price_level', l: 'Price level', t: 'sel', o: opts(L.price_levels, 'code', x => `${x.code} — ${x.description}`, null) },
        { k: 'terms', l: 'Terms', t: 'sel', o: opts(L.terms, 'code', x => `${x.code} — ${x.description}`, null) },
        { k: 'ship_via', l: 'Ship via', t: 'sel', o: opts(L.ship_via, 'code', x => `${x.code} — ${x.description}`, null) },
        { k: 'route', l: 'Route', t: 'sel', o: opts(L.routes, 'code', x => `${x.code} — ${x.name}`) },
        { k: 'salesperson', l: 'Salesperson', t: 'sel', o: opts(L.salespeople, 'code', x => `${x.code} — ${x.name}`) },
        { k: 'taxable', l: 'Taxable', t: 'chk' }, { k: 'tax_id', l: 'Tax-exempt / resale #' }, { k: 'tax_rate', l: 'Tax rate % (blank = default)', t: 'num' },
        { k: 'po_required', l: 'PO # required', t: 'chk' }] },
      { l: 'Credit', f: () => [
        { k: 'credit_limit', l: 'Credit limit (0 = none)', t: 'money' }, { k: 'credit_hold', l: 'Credit hold', t: 'chk', cl: 'On hold' },
        { k: 'credit_alert_days', l: 'Alert when past due (days)', t: 'num' },
        { k: 'finance_charge', l: 'Finance charge', t: 'sel', o: [['N', 'None'], ['3', 'After 30 days'], ['6', 'After 60 days'], ['9', 'After 90 days']] },
        { k: 'since', l: 'Customer since', t: 'date' }, { k: 'active', l: 'Active', t: 'chk' }, { k: 'card_on_file', l: 'Card on file (last 4 only)', w: 2 },
        { k: 'notes', l: 'Notes', t: 'area', w: 4 }] },
    ];
  }
  afterForm(body) {
    const c = $('[data-k=card_on_file]', body);
    c?.addEventListener('change', () => { const d = c.value.replace(/\D/g, ''); if (d.length > 4) { c.value = 'x' + d.slice(-4); say('Only the last 4 digits are kept — never store full card numbers', 'err'); } });
  }
  tabs(r) {
    return [
      { l: 'Account' },
      { l: 'Ship-tos', draw: b => this.drawShipTos(b) },
      { l: 'Contract prices', draw: b => this.drawPrices(b) },
      { l: 'Notes', draw: b => this.drawNotes(b) },
      { l: 'Orders', draw: b => this.drawOrders(b) },
      { l: 'Items bought', draw: b => this.drawHistory(b) },
      { l: 'Standing orders', draw: b => this.drawStanding(b) },
    ];
  }
  sub(b, hint, cols, rows, onPick, empty) {
    b.innerHTML = `<p class="tab-hint">${hint}</p><div class="tab-list"></div>`;
    this.tlist = new KeyList($('.tab-list', b), { cols, onPick, empty });
    this.tlist.set(rows); this.tlist.el.focus();
  }
  tabKey(e, k) {
    if (!this.tlist || !e.target.closest?.('.tab-list')) return false;
    if (k === 'Insert' && this.tabAdd) { this.tabAdd(); return true; }
    if (k === 'Ctrl+Delete' && this.tabDel) { this.tabDel(this.tlist.current()); return true; }
    return false;
  }
  async reloadRec(tab) { this.rec = await this.getFn(String(this.rec.id)); this.tab = tab; this.drawDetail(); }

  drawShipTos(b) {
    const L = App.lk;
    const defs = [{ k: 'code', l: 'Code', up: true }, { k: 'name', l: 'Name', w: 3 }, { k: 'addr1', l: 'Address', w: 2 }, { k: 'addr2', l: 'Address 2', w: 2 },
      { k: 'city', l: 'City' }, { k: 'state', l: 'State', up: true }, { k: 'zip', l: 'Zip' }, { k: 'phone', l: 'Phone' },
      { k: 'receiving_contact', l: 'Receiving contact', w: 2 }, { k: 'route', l: 'Route', t: 'sel', o: opts(L.routes, 'code', x => `${x.code} — ${x.name}`) },
      { k: 'is_default', l: 'Default ship-to', t: 'chk' }, { k: 'delivery_notes', l: 'Delivery notes', w: 3 }, { k: 'active', l: 'Active', t: 'chk' }];
    const edit = async s => {
      const v = await formBox(s?.id ? `Ship-to ${s.code}` : 'New ship-to', defs, s || { active: true, is_default: !this.rec.ship_tos.length, name: this.rec.name });
      if (!v) return;
      if (!v.code || !v.name) return say('Code and name are required', 'err');
      try {
        if (v.is_default) for (const o of this.rec.ship_tos.filter(x => x.is_default && x.id !== s?.id)) await API.rpc('save_record', { p_table: 'ship_tos', p_row: { id: o.id, is_default: false } });
        await API.rpc('save_record', { p_table: 'ship_tos', p_row: { ...v, route: v.route || null, id: s?.id, customer_id: this.rec.id } });
        say('Ship-to saved'); this.reloadRec(1);
      } catch (e) { say(e.message, 'err'); }
    };
    this.tabAdd = () => edit(null);
    this.tabDel = async s => { if (s && await confirmBox(`Remove ship-to ${s.code}? Old orders keep their address.`)) {
      try { await API.rpc('delete_record', { p_table: 'ship_tos', p_key: String(s.id) }); this.reloadRec(1); }
      catch { await API.rpc('save_record', { p_table: 'ship_tos', p_row: { id: s.id, active: false } }); say('It’s used on orders, so it was marked inactive instead'); this.reloadRec(1); } } };
    this.sub(b, '<kbd>Insert</kbd> add · <kbd>Enter</kbd> edit · <kbd>Ctrl+Delete</kbd> remove',
      [{ k: 'code', l: 'Code' }, { k: 'name', l: 'Name' }, { l: 'Address', f: s => esc([s.addr1, s.city].filter(Boolean).join(', ')) }, { k: 'receiving_contact', l: 'Receiving' },
       { k: 'route', l: 'Route' }, { l: '', f: s => (s.is_default ? '<span class="badge st-open">Default</span>' : '') + (s.active ? '' : ' <span class="muted">inactive</span>') }],
      this.rec.ship_tos, edit, 'No ship-tos — orders ship to the billing address');
  }
  drawPrices(b) {
    const edit = async p => {
      const v = await formBox(p ? `Price for ${p.item_no}` : 'New contract price',
        [{ k: 'item_no', l: 'Item #', up: true, ro: !!p }, { k: 'price', l: 'Price', t: 'money' }, { k: 'starts_on', l: 'Starts', t: 'date' }, { k: 'ends_on', l: 'Ends', t: 'date' }], p || {});
      if (!v) return;
      try { await API.rpc('set_customer_price', { p_customer: this.rec.id, p_item_no: p?.item_no || v.item_no, p_price: v.price, p_starts: v.starts_on || null, p_ends: v.ends_on || null }); say('Price saved'); this.reloadRec(2); }
      catch (e) { say(e.message, 'err'); }
    };
    this.tabAdd = () => edit(null);
    this.tabDel = async p => { if (p && await confirmBox(`Remove the contract price for ${p.item_no}?`)) { await API.rpc('set_customer_price', { p_customer: this.rec.id, p_item_no: p.item_no, p_price: null }); this.reloadRec(2); } };
    this.sub(b, 'Contract prices always beat the price level. <kbd>Insert</kbd> add · <kbd>Enter</kbd> edit · <kbd>Ctrl+Delete</kbd> remove',
      [{ k: 'item_no', l: 'Item' }, { k: 'description', l: 'Description' }, { l: 'Price', cls: 'num', f: p => money(p.price) }, { l: 'Starts', f: p => fdate(p.starts_on) }, { l: 'Ends', f: p => fdate(p.ends_on) }],
      this.rec.contract_prices, edit, 'No contract prices');
  }
  drawNotes(b) {
    b.innerHTML = `<div class="note-add"><textarea rows="2" placeholder="Add a note… (Ctrl+Enter to save)"></textarea><button class="btn">Add note</button></div>
      <div class="notes">${this.rec.notes.length ? this.rec.notes.map(n => `<div class="note"><small>${new Date(n.created_at).toLocaleString()} · ${esc(n.by || '')}</small><p>${esc(n.note)}</p></div>`).join('') : '<p class="empty">No notes yet</p>'}</div>`;
    const ta = $('textarea', b);
    const add = async () => { if (!ta.value.trim()) return; await guard(API.rpc('save_record', { p_table: 'customer_notes', p_row: { customer_id: this.rec.id, note: ta.value.trim() } }), 'Note added'); this.reloadRec(3); };
    $('button', b).onclick = add;
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); e.stopPropagation(); add(); } });
    ta.focus(); this.tlist = null;
  }
  async drawOrders(b) {
    const rows = await API.rpc('customer_orders', { p_customer: this.rec.id, p_limit: 200 });
    this.tabAdd = () => App.go(Object.assign(new OrderScreen(), { pendingCust: this.rec.cust_no })); this.tabDel = null;
    this.sub(b, '<kbd>Enter</kbd> open the order · <kbd>Insert</kbd> new order',
      [{ k: 'order_no', l: 'Order #' }, { l: 'Status', f: r => badge(r.status) }, { l: 'Date', f: r => fdate(r.order_date) }, { l: 'Invoiced', f: r => fdate(r.invoice_date) },
       { k: 'po_no', l: 'PO #' }, { l: 'Total', cls: 'num', f: r => money(r.total) }, { l: 'Open', cls: 'num', f: r => r.status === 'invoiced' && num(r.total) - num(r.paid) ? money(num(r.total) - num(r.paid)) : '' }],
      rows, r => r && App.go(new OrderScreen(r.order_no)), 'No orders yet');
  }
  async drawHistory(b) {
    const rows = await API.rpc('customer_history', { p_customer: this.rec.id });
    this.tabAdd = null; this.tabDel = null;
    this.sub(b, 'Everything this customer has been shipped. <kbd>Enter</kbd> open the item',
      [{ k: 'item_no', l: 'Item' }, { k: 'description', l: 'Description' }, { l: 'Orders', cls: 'num', f: r => r.times_ordered }, { l: 'Qty', cls: 'num', f: r => qty(r.total_qty) },
       { l: 'Last', f: r => fdate(r.last_ordered) }, { l: 'Last price', cls: 'num', f: r => money(r.last_price) }],
      rows, r => r && App.go(new ItemScreen(r.item_no)), 'Nothing shipped yet');
  }
  async drawStanding(b) {
    const rows = await API.rpc('get_standing_orders', { p_customer: this.rec.id });
    const edit = async so => {
      const v = await modal({ title: so ? `Standing order: ${so.name}` : 'New standing order', wide: true,
        html: `<form class="grid g4" onsubmit="return false">${fieldsHTML([
          { k: 'name', l: 'Name', w: 2 }, { k: 'every_weeks', l: 'Every … weeks', t: 'num' }, { k: 'next_date', l: 'Next delivery', t: 'date' },
          { k: 'ship_to_id', l: 'Ship to', t: 'sel', o: [['', 'Default'], ...this.rec.ship_tos.map(s => [s.id, `${s.code} — ${s.name}`])], w: 2 },
          { k: 'po_no', l: 'PO #', up: true }, { k: 'active', l: 'Active', t: 'chk' }], so || { name: 'Weekly order', every_weeks: 1, next_date: today(), active: true })}
          <div class="fld" style="grid-column: span 4"><label>Items — one per line: item # and quantity</label>
          <textarea class="so-lines mono" rows="8" placeholder="CL4046 5&#10;TP500 2">${esc((so?.lines || []).map(l => `${l.item_no} ${qty(l.qty)}`).join('\n'))}</textarea></div></form>
          <div class="btn-row"><button class="btn primary" data-ok>Save <kbd>F2</kbd></button></div>`,
        onMount: ctx => { const go = () => ctx.close({ ...readForm($('form', ctx.el)), lines: $('.so-lines', ctx.el).value });
          $('[data-ok]', ctx.el).onclick = go; ctx.onKey = (e, k) => { if (k === 'F2') { go(); return true; } if (k === 'Enter' && e.target.tagName === 'TEXTAREA') return false; }; } });
      if (!v) return;
      const lines = v.lines.split('\n').map(s => s.trim().split(/\s+/)).filter(p => p[0]).map(([item_no, q]) => ({ item_no: item_no.toUpperCase(), qty: num(q || 1) }));
      try {
        await API.rpc('save_standing_order', { p_header: { id: so?.id, customer_id: this.rec.id, name: v.name, every_weeks: v.every_weeks || 1, next_date: v.next_date || today(),
          ship_to_id: v.ship_to_id || null, po_no: v.po_no, active: v.active }, p_lines: lines });
        say('Standing order saved'); this.tab = 6; this.showTab(6);
      } catch (e) { say(e.message, 'err'); }
    };
    this.tabAdd = () => edit(null);
    this.tabDel = async so => { if (so && await confirmBox(`Delete standing order “${so.name}”?`)) { await API.rpc('delete_record', { p_table: 'standing_orders', p_key: String(so.id) }); this.showTab(6); } };
    this.sub(b, 'Orders created automatically on a schedule (Deliveries → F9). <kbd>Insert</kbd> add · <kbd>Enter</kbd> edit · <kbd>Ctrl+Delete</kbd> delete',
      [{ k: 'name', l: 'Name' }, { l: 'Every', f: s => `${s.every_weeks} wk` }, { l: 'Next', f: s => fdate(s.next_date) }, { l: 'Items', f: s => esc(s.lines.map(l => `${l.item_no}×${qty(l.qty)}`).join(', ')) },
       { l: '', f: s => s.active ? '' : '<span class="muted">paused</span>' }], rows, edit, 'No standing orders');
  }
}

/* Open a new order already set to a customer (used from the customer screen) */
const _orderMount = OrderScreen.prototype.mount;
OrderScreen.prototype.mount = function (el) { _orderMount.call(this, el); if (this.pendingCust) { const c = this.pendingCust; this.pendingCust = null; this.loadCustomer(c); } };

async function printStatement(customerId) {
  try {
    const s = await API.rpc('customer_statement', { p_customer: customerId });
    const c = s.customer, a = s.aging || {};
    printDoc(`Statement ${c.cust_no}`, `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>STATEMENT</h1>
      <table class="meta"><tr><td>Date</td><td>${fdate(today())}</td></tr><tr><td>Account</td><td>${esc(c.cust_no)}</td></tr></table></div></div>
      <div class="addr"><div><b>Bill to</b>${addrLines(c, '')}${c.ap_contact ? `<br>Attn: ${esc(c.ap_contact)}` : ''}</div><div><b>Amount due</b><span class="big">$${money(a.total_due)}</span></div></div>
      <table class="lines"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>PO #</th><th class="r">Amount</th><th class="r">Paid</th><th class="r">Balance</th><th class="r">Days late</th></tr></thead>
      <tbody>${s.invoices.map(i => `<tr><td>${esc(i.order_no)}</td><td>${fdate(i.invoice_date)}</td><td>${fdate(i.due_date)}</td><td>${esc(i.po_no)}</td>
        <td class="r">${money(i.total)}</td><td class="r">${money(i.paid)}</td><td class="r">${money(i.balance)}</td><td class="r">${i.days_past_due || ''}</td></tr>`).join('')}</tbody></table>
      <div class="bar" style="margin-top:14px"><div><b>Current</b>${money(a.current_due)}</div><div><b>1–30</b>${money(a.days_1_30)}</div><div><b>31–60</b>${money(a.days_31_60)}</div>
        <div><b>61–90</b>${money(a.days_61_90)}</div><div><b>Over 90</b>${money(a.over_90)}</div><div><b>Total due</b>${money(a.total_due)}</div></div>
      ${num(a.unapplied_credit) ? `<p>Unapplied credit on account: $${money(a.unapplied_credit)}</p>` : ''}
      <div class="foot">Please include the invoice numbers with your payment. ${esc(App.settings.invoice_footer)}</div></div>`);
  } catch (e) { say(e.message, 'err'); }
}

/* ======================= Items ======================= */
class ItemScreen extends MasterScreen {
  title = 'Items & stock'; noun = 'item'; table = 'items';
  searchHint = 'Item #, description, brand, UPC';
  listCols = [{ k: 'item_no', l: 'Item #' }, { k: 'description', l: 'Description' }, { l: 'Avail', cls: 'num', f: r => qty(r.available) }];
  helpExtra = [{ k: 'Alt+1…4', l: 'Switch tabs' }];
  searchFn = q => API.rpc('search_items', { p_q: q, p_limit: 300 });
  getFn = k => API.rpc('get_item', { p_key: k });
  recTitle = r => `${r.item_no} — ${r.description}`;
  recBadges = r => r.status ? `<span class="m-bal">On hand <b>${qty(r.status.on_hand)}</b> · Committed ${qty(r.status.committed)} · On PO ${qty(r.status.on_order)} · Available <b class="${num(r.status.available) <= num(r.reorder_point) && num(r.reorder_point) ? 'warn' : ''}">${qty(r.status.available)}</b></span>${r.active ? '' : '<span class="badge">Inactive</span>'}` : '';
  blank() { return { item_no: '', description: '', uom: 'CS', taxable: true, active: true, list_price: 0, reorder_point: 0, reorder_qty: 0 }; }
  keys() {
    return [...this.baseKeys(),
      { k: 'F5', l: 'Count', run: () => this.stockAct('count'), off: !this.rec?.id },
      { k: 'F6', l: 'Adjust', run: () => this.stockAct('adjust'), off: !this.rec?.id },
      { k: 'F8', l: 'Transfer', run: () => this.stockAct('transfer'), off: !this.rec?.id }];
  }
  toForm(r) { return { ...r, vendor_no: r.vendor?.vendor_no || '' }; }
  async fromForm(f) {
    if (!f.item_no) throw new Error('Item # is required');
    if (!f.description) throw new Error('Description is required');
    let vendor_id = null;
    if (f.vendor_no) { const v = await API.rpc('get_vendor', { p_key: f.vendor_no }); if (!v) throw new Error(`Vendor ${f.vendor_no} not found`); vendor_id = v.id; }
    const row = { ...f, vendor_id }; delete row.vendor_no; delete row.avg_cost; delete row.last_cost;
    return row;
  }
  get sections() {
    return [
      { l: 'Item', f: r => [
        { k: 'item_no', l: 'Item #', up: true, ro: !!r.id }, { k: 'description', l: 'Description', w: 3 },
        { k: 'description2', l: 'Description 2', w: 2 }, { k: 'category', l: 'Category' }, { k: 'brand', l: 'Brand' },
        { k: 'uom', l: 'Sold by (UOM)', up: true }, { k: 'pack', l: 'Pack (e.g. 4/1 GAL)', up: true }, { k: 'upc', l: 'UPC' }, { k: 'weight_lbs', l: 'Weight (lbs)', t: 'num' }] },
      { l: 'Buying', f: () => [
        { k: 'vendor_no', l: 'Vendor # (F3 search)', up: true }, { k: 'vendor_item_no', l: 'Vendor’s item #' },
        { k: 'last_cost', l: 'Last cost', t: 'money', ro: true }, { k: 'avg_cost', l: 'Average landed cost', t: 'money', ro: true },
        { k: 'reorder_point', l: 'Reorder at', t: 'num' }, { k: 'reorder_qty', l: 'Reorder qty', t: 'num' }] },
      { l: 'Selling', f: () => [
        { k: 'list_price', l: 'List price', t: 'money' }, { k: 'taxable', l: 'Taxable', t: 'chk' }, { k: 'active', l: 'Active', t: 'chk' },
        { k: 'notes', l: 'Notes', t: 'area', w: 4 }] },
    ];
  }
  afterForm(body) {
    const v = $('[data-k=vendor_no]', body);
    v.dataset.f3 = '1';
    v._enter = async () => { if (v.value.trim()) { const x = await API.rpc('get_vendor', { p_key: v.value.trim().toUpperCase() }); if (!x) return this.pickVendor(v); } focusNext(v); };
  }
  async pickVendor(input) {
    const p = await picker({ title: 'Find vendor', q: input.value, search: q => API.rpc('search_vendors', { p_q: q, p_limit: 60 }), cols: [{ k: 'vendor_no', l: 'Vendor #' }, { k: 'name', l: 'Name' }, { k: 'phone', l: 'Phone' }] });
    if (p) { input.value = p.vendor_no; this.dirty = true; focusNext(input); }
  }
  onKey(e, k) {
    if (k === 'F3' && e.target.dataset?.k === 'vendor_no') { this.pickVendor(e.target); return true; }
    return super.onKey(e, k);
  }
  tabs() {
    return [{ l: 'Item' }, { l: 'Stock & bins', draw: b => this.drawStock(b) }, { l: 'Prices', draw: b => this.drawPriceLevels(b) }, { l: 'History', draw: b => this.drawMoves(b) }];
  }
  tabKey(e, k) {
    if (!this.tlist || !e.target.closest?.('.tab-list')) return false;
    return false;
  }
  drawStock(b) {
    b.innerHTML = `<p class="tab-hint"><kbd>Enter</kbd> set the bin · <kbd>F5</kbd> count · <kbd>F6</kbd> adjust · <kbd>F8</kbd> transfer</p><div class="tab-list"></div>`;
    this.tlist = new KeyList($('.tab-list', b), { cols: [{ k: 'warehouse', l: 'Whse' }, { k: 'name', l: 'Name' }, { k: 'bin', l: 'Bin' }, { l: 'On hand', cls: 'num', f: s => qty(s.on_hand) }],
      onPick: async s => { const v = await formBox(`Bin for ${this.rec.item_no} in ${s.warehouse}`, [{ k: 'bin', l: 'Bin location', up: true }], s);
        if (v) { await guard(API.rpc('set_bin', { p_item: this.rec.id, p_wh: s.warehouse, p_bin: v.bin }), 'Bin saved'); this.rec = await this.getFn(String(this.rec.id)); this.tab = 1; this.drawDetail(); } } });
    this.tlist.set(this.rec.stock); this.tlist.el.focus();
  }
  drawPriceLevels(b) {
    b.innerHTML = `<p class="tab-hint">Each level is figured from list price or cost (Setup → Price levels). Set a fixed price to override it. <kbd>Enter</kbd> set · blank = use the formula</p><div class="tab-list"></div>`;
    this.tlist = new KeyList($('.tab-list', b), { cols: [{ k: 'level', l: 'Level' }, { k: 'description', l: 'Description' }, { l: 'Price', cls: 'num', f: p => money(p.price) },
        { l: 'Margin', cls: 'num', f: p => num(this.rec.avg_cost) && num(p.price) ? pct((p.price - this.rec.avg_cost) / p.price * 100) : '' }, { l: '', f: p => p.fixed != null ? '<span class="badge st-open">Fixed</span>' : '<span class="muted">formula</span>' }],
      onPick: async p => { const v = await formBox(`Level ${p.level} price for ${this.rec.item_no}`, [{ k: 'fixed', l: 'Fixed price (blank = formula)', t: 'money' }], p);
        if (v) { await guard(API.rpc('set_item_price', { p_item: this.rec.id, p_level: p.level, p_price: v.fixed }), 'Price saved'); this.rec = await this.getFn(String(this.rec.id)); this.tab = 2; this.drawDetail(); } } });
    this.tlist.set(this.rec.prices); this.tlist.el.focus();
  }
  drawMoves(b) {
    b.innerHTML = `<p class="tab-hint">Last 40 stock movements</p><div class="tab-list"></div>`;
    this.tlist = new KeyList($('.tab-list', b), { cols: [{ l: 'When', f: m => new Date(m.created_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) }, { k: 'warehouse', l: 'Whse' },
      { k: 'kind', l: 'Type' }, { l: 'Qty', cls: 'num', f: m => `<span class="${m.qty < 0 ? 'neg' : 'pos'}">${m.qty > 0 ? '+' : ''}${qty(m.qty)}</span>` },
      { l: 'Ref', f: m => m.ref_no ? `${m.ref_type === 'po' ? 'PO' : '#'} ${esc(m.ref_no)}` : '' }, { k: 'note', l: 'Note' }, { k: 'by', l: 'By' }],
      onPick: m => { if (m?.ref_type === 'order') App.go(new OrderScreen(m.ref_no)); if (m?.ref_type === 'po') App.go(new POScreen(m.ref_no)); }, empty: 'No movement yet' });
    this.tlist.set(this.rec.moves); this.tlist.el.focus();
  }
  async stockAct(kind) {
    const wh = opts(App.lk.warehouses, 'code', w => `${w.code} — ${w.name}`, null), r = this.rec;
    const def = App.settings.default_warehouse;
    let v;
    if (kind === 'count') v = await formBox(`Count ${r.item_no}`, [{ k: 'wh', l: 'Warehouse', t: 'sel', o: wh }, { k: 'n', l: 'Counted quantity', t: 'num' }, { k: 'note', l: 'Note', w: 2 }], { wh: def, note: 'Physical count' }, 'Post count');
    if (kind === 'adjust') v = await formBox(`Adjust ${r.item_no}`, [{ k: 'wh', l: 'Warehouse', t: 'sel', o: wh }, { k: 'n', l: 'Add (+) or remove (−)', t: 'num' }, { k: 'note', l: 'Reason', w: 2 }], { wh: def }, 'Post adjustment');
    if (kind === 'transfer') v = await formBox(`Transfer ${r.item_no}`, [{ k: 'wh', l: 'From', t: 'sel', o: wh }, { k: 'to', l: 'To', t: 'sel', o: wh }, { k: 'n', l: 'Quantity', t: 'num' }, { k: 'note', l: 'Note' }], { wh: def }, 'Transfer');
    if (!v || v.n == null) return;
    try {
      if (kind === 'count') await API.rpc('count_stock', { p_item: r.id, p_wh: v.wh, p_counted: v.n, p_note: v.note || 'Physical count' });
      if (kind === 'adjust') { if (!v.note) return say('Give a reason for the adjustment', 'err'); await API.rpc('adjust_stock', { p_item: r.id, p_wh: v.wh, p_qty: v.n, p_note: v.note }); }
      if (kind === 'transfer') { if (v.wh === v.to) return say('Pick two different warehouses', 'err'); await API.rpc('transfer_stock', { p_item: r.id, p_from: v.wh, p_to: v.to, p_qty: v.n, p_note: v.note || '' }); }
      say('Stock updated'); this.rec = await this.getFn(String(r.id)); this.tab = 1; this.drawDetail(); this.search();
    } catch (e) { say(e.message, 'err'); }
  }
}

/* ======================= Vendors ======================= */
class VendorScreen extends MasterScreen {
  title = 'Vendors'; noun = 'vendor'; table = 'vendors';
  searchHint = 'Vendor # or name';
  listCols = [{ k: 'vendor_no', l: 'Vendor #' }, { k: 'name', l: 'Name' }, { k: 'phone', l: 'Phone' }];
  searchFn = q => API.rpc('search_vendors', { p_q: q, p_limit: 300 });
  getFn = k => API.rpc('get_vendor', { p_key: k });
  recTitle = r => `${r.vendor_no} — ${r.name}`;
  recBadges = r => r.id ? `<span class="m-bal">${r.items} active item${r.items === 1 ? '' : 's'}</span>` : '';
  blank() { return { vendor_no: '', name: '', lead_days: 7, active: true }; }
  keys() { return [...this.baseKeys(), { k: 'F4', l: 'New PO', run: () => this.rec?.id && App.go(new POScreen(null, this.rec)), off: !this.rec?.id }]; }
  toForm(r) { return r; }
  fromForm(f) { if (!f.vendor_no || !f.name) throw new Error('Vendor # and name are required'); return { ...f, terms: f.terms || null }; }
  get sections() {
    return [{ l: 'Vendor', f: r => [
      { k: 'vendor_no', l: 'Vendor #', up: true, ro: !!r.id }, { k: 'name', l: 'Name', w: 3 },
      { k: 'addr1', l: 'Address', w: 2 }, { k: 'addr2', l: 'Address 2', w: 2 }, { k: 'city', l: 'City' }, { k: 'state', l: 'State', up: true }, { k: 'zip', l: 'Zip' }, { k: 'contact', l: 'Contact' },
      { k: 'phone', l: 'Phone' }, { k: 'email', l: 'Email', t: 'email' }, { k: 'terms', l: 'Terms', t: 'sel', o: opts(App.lk.terms, 'code', x => x.code) },
      { k: 'lead_days', l: 'Lead time (days)', t: 'num' }, { k: 'min_order', l: 'Minimum order $', t: 'money' }, { k: 'active', l: 'Active', t: 'chk' },
      { k: 'notes', l: 'Notes', t: 'area', w: 4 }] }];
  }
}
