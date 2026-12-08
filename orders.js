/* Jan/San ERP — order entry & order lookup */
'use strict';

const PAY_METHODS = [['', '—'], ['ON ACCT', 'On account'], ['CHECK', 'Check'], ['CASH', 'Cash'], ['CARD', 'Card'], ['COD', 'COD']];
const blankLine = () => ({ item_id: null, item_no: '', description: '', uom: '', qty_ordered: '', qty_ship: '', price: '', unit_cost: 0, taxable: true, info: null, shipTouched: false });

class OrderScreen {
  title = 'Order entry';
  constructor(orderNo = null) { this.openNo = orderNo; this.reset(); }

  reset() {
    this.o = { status: 'open', order_date: today() };   // header
    this.cust = null;                                   // full customer record
    this.lines = [blankLine()];
    this.dirty = false;
    this.row = 0;
  }
  get locked() { return ['shipped', 'invoiced', 'void'].includes(this.o.status); }

  keys() {
    const has = !!this.cust, saved = !!this.o.id;
    return [
      { k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Insert', l: 'Insert a line' }, { k: 'Ctrl+Delete', l: 'Delete the line' }, { k: '↑ ↓', l: 'Move between lines' }]) },
      { k: 'F2', l: 'Save', run: () => this.save(), off: this.locked && !saved },
      { k: 'F3', l: has ? 'Item history' : 'Customers', run: () => has && !this.inCustField() ? this.history() : this.pickCustomer() },
      { k: 'F4', l: 'Items', run: () => this.pickItem() },
      { k: 'F5', l: 'Profit', run: () => this.profit(), off: !has },
      { k: 'F6', l: 'Print / actions', run: () => this.actions(), off: !saved },
      { k: 'F7', l: 'Customer', run: () => this.editCustomer() },
      { k: 'F8', l: 'Find order', run: () => this.find() },
      { k: 'F9', l: 'Clear', run: () => this.clear() },
      { k: 'F10', l: 'Invoice', run: () => this.invoice(), off: !has || this.o.status === 'invoiced' || this.o.status === 'void' },
    ];
  }

  async canLeave() { return !this.dirty || await confirmBox('Leave without saving this order?', 'Leave', 'Stay'); }
  inCustField() { return document.activeElement?.dataset?.k === 'cust_no'; }
  firstFocus() { return this.cust ? $('.c-item', this.el) : $('[data-k=cust_no]', this.el); }

  mount(el) {
    this.el = el;
    this.draw();
    if (this.openNo) { const n = this.openNo; this.openNo = null; this.load(String(n)); }
  }
  onShow() {   // back from the customer screen: pick up any changes
    if (this.cust && !this.o.id) this.loadCustomer(this.cust.cust_no, true);
  }

  /* ---------------- drawing ---------------- */
  draw() {
    const o = this.o, c = this.cust, L = App.lk, ro = this.locked;
    const ag = c?.aging;
    const warn = [];
    if (c?.credit_hold) warn.push('CREDIT HOLD — this order cannot ship until the hold is removed');
    if (c && num(c.credit_limit) > 0 && ag && num(ag.total_due) + num(o.total) > num(c.credit_limit)) warn.push(`Over credit limit of $${money(c.credit_limit)}`);
    if (ag && num(ag.oldest_days_past_due) > 0 && c.credit_alert_days && num(ag.oldest_days_past_due) >= c.credit_alert_days) warn.push(`Has invoices ${ag.oldest_days_past_due} days past due`);
    if (c && !c.active) warn.push('This customer is marked inactive');

    this.el.innerHTML = `
    <div class="order">
      <div class="o-top">
        <div class="fld w-ord"><label>Order #</label><input data-k="order_no" value="${esc(o.order_no || '')}" placeholder="New" inputmode="numeric" autocomplete="off"></div>
        <div class="o-stat">${badge(o.status)}${o.backorder_no ? `<small>Backorder of #${esc(o.backorder_no)}</small>` : ''}</div>
        <div class="o-meta"><span>Date <b>${fdate(o.order_date)}</b></span>${o.invoice_date ? `<span>Invoiced <b>${fdate(o.invoice_date)}</b></span>` : ''}
          <span>Oper <b>${esc(o.operator || App.me.initials)}</b></span></div>
      </div>
      ${warn.length ? `<div class="alert">${warn.map(esc).join(' · ')}</div>` : ''}
      <div class="o-addr">
        <div class="o-bill">
          <div class="fld"><label>Customer</label><input data-k="cust_no" value="${esc(c?.cust_no || '')}" ${o.id ? 'disabled' : ''} placeholder="Type a code, name or phone…" autocomplete="off" spellcheck="false"></div>
          <div class="addr-box">${c ? `<b>${esc(o.id ? o.bill_name : c.name)}</b><br>${addrLines(o.id ? o : c, o.id ? 'bill_' : '', false)}
            <div class="addr-sub">${c.phone1 ? esc(c.phone1) + ' · ' : ''}AP: ${esc((o.id ? o.ap_contact : c.ap_contact) || '—')}</div>` : '<span class="muted">No customer yet</span>'}</div>
          ${c ? `<div class="acct"><span>Balance <b>$${money(ag?.total_due)}</b></span><span>Past due <b class="${num(ag?.total_due) - num(ag?.current_due) > 0 ? 'warn' : ''}">$${money(num(ag?.total_due) - num(ag?.current_due))}</b></span><span>Level <b>${esc(c.price_level)}</b></span>${c.po_required ? '<span class="warn">PO required</span>' : ''}</div>` : ''}
        </div>
        <div class="o-ship">
          <div class="fld"><label>Ship to</label><select data-k="ship_to_id" ${ro || !c ? 'disabled' : ''}>
            <option value="">Same as bill-to</option>${(c?.ship_tos || []).filter(s => s.active || s.id === o.ship_to_id).map(s => `<option value="${s.id}" ${s.id == o.ship_to_id ? 'selected' : ''}>${esc(s.code)} — ${esc(s.name)}</option>`).join('')}</select></div>
          <div class="addr-box">${this.shipBlock()}</div>
        </div>
      </div>
      <div class="grid g6 o-head">
        ${fieldsHTML([
          { k: 'po_no', l: 'PO #' + (c?.po_required ? ' (required)' : ''), ro, up: true },
          { k: 'ordered_by', l: 'Ordered by', ro },
          { k: 'ship_date', l: 'Deliver on', t: 'date', ro },
          { k: 'salesperson', l: 'Sales', t: 'sel', o: opts(L.salespeople, 'code', r => `${r.code} ${r.name}`), ro },
          { k: 'terms', l: 'Terms', t: 'sel', o: opts(L.terms, 'code', r => r.code), ro },
          { k: 'payment_method', l: 'Payment', t: 'sel', o: PAY_METHODS, ro },
          { k: 'ship_via', l: 'Ship via', t: 'sel', o: opts(L.ship_via, 'code', r => `${r.code} ${r.description}`), ro },
          { k: 'route', l: 'Route', t: 'sel', o: opts(L.routes, 'code', r => `${r.code} ${r.name}`), ro },
          { k: 'warehouse', l: 'Whse', t: 'sel', o: opts(L.warehouses, 'code', r => r.code, null), ro },
          { k: 'status', l: 'Type', t: 'sel', o: ro ? [[o.status, STATUS_LABEL[o.status]]] : [['open', 'Order'], ['quote', 'Quote'], ['picking', 'Picking']], ro },
        ], { ...o, warehouse: o.warehouse || App.settings.default_warehouse })}
      </div>
      <div class="lines-wrap"><table class="lines-grid">
        <thead><tr><th class="w-n">#</th><th class="w-item">Item #</th><th>Description</th><th class="num w-q">Ordr</th><th class="num w-q">Ship</th><th class="num w-q">B/O</th><th class="w-u">UOM</th><th class="num w-p">Price</th><th class="num w-x">Extended</th></tr></thead>
        <tbody></tbody></table></div>
      <div class="line-info" aria-live="polite"></div>
      <div class="o-foot">
        <div class="grid g4">${fieldsHTML([
          { k: 'notes', l: 'Notes (printed on invoice)', w: 2 },
          { k: 'internal_notes', l: 'Internal notes', w: 2 },
          { k: 'cartons', l: 'Cartons', t: 'num' },
          { k: 'freight', l: 'Freight', t: 'money', ro },
        ], o)}</div>
        <table class="totals"><tbody></tbody></table>
      </div>
    </div>`;
    this.drawLines();
    this.bind();
  }

  shipBlock() {
    const o = this.o, c = this.cust;
    if (!c) return '<span class="muted">—</span>';
    if (o.id) return `${addrLines(o, 'ship_')}<div class="addr-sub">Receiving: ${esc(o.receiving_contact || '—')}</div>`;
    const s = (c.ship_tos || []).find(x => x.id == o.ship_to_id);
    return s ? `${addrLines(s, '')}<div class="addr-sub">Receiving: ${esc(s.receiving_contact || '—')}${s.delivery_notes ? ' · ' + esc(s.delivery_notes) : ''}</div>` : `${addrLines(c, '')}`;
  }

  drawLines() {
    const ro = this.locked;
    if (!ro && (this.lines.length === 0 || this.lines[this.lines.length - 1].item_no || this.lines[this.lines.length - 1].description)) this.lines.push(blankLine());
    if (ro) this.lines = this.lines.filter(l => l.item_no || l.description);
    $('.lines-grid tbody', this.el).innerHTML = this.lines.map((l, i) => {
      const bo = num(l.qty_ordered) - num(l.qty_ship);
      return `<tr data-r="${i}" class="${i === this.row ? 'cur' : ''}">
        <td class="w-n">${i + 1}</td>
        <td><input class="c-item" value="${esc(l.item_no)}" ${ro ? 'disabled' : ''} autocomplete="off" spellcheck="false"></td>
        <td><input class="c-desc" value="${esc(l.description)}" ${ro ? 'disabled' : ''} tabindex="-1" autocomplete="off"></td>
        <td><input class="c-ordr num" value="${esc(l.qty_ordered === '' ? '' : qty(l.qty_ordered))}" ${ro ? 'disabled' : ''} inputmode="decimal" autocomplete="off"></td>
        <td><input class="c-ship num" value="${esc(l.qty_ship === '' ? '' : qty(l.qty_ship))}" ${ro ? 'disabled' : ''} inputmode="decimal" autocomplete="off"></td>
        <td class="num bo">${bo > 0 ? qty(bo) : ''}</td>
        <td class="w-u">${esc(l.uom)}</td>
        <td><input class="c-price num" value="${l.price === '' ? '' : esc(Number(l.price).toFixed(2))}" ${ro ? 'disabled' : ''} inputmode="decimal" autocomplete="off"></td>
        <td class="num ext">${l.item_no || l.description ? money(r2(num(l.qty_ship) * num(l.price))) : ''}</td></tr>`;
    }).join('');
    this.drawTotals();
    this.drawInfo();
  }

  calc() {
    const taxable = this.cust ? this.cust.taxable : true;
    const rate = this.o.id ? num(this.o.tax_rate) : num(this.cust?.tax_rate ?? App.settings.default_tax_rate);
    let sub = 0, tsub = 0;
    this.lines.forEach(l => { const x = r2(num(l.qty_ship) * num(l.price)); sub += x; if (l.taxable) tsub += x; });
    const tax = taxable ? r2(tsub * rate) : 0, fr = num($('[data-k=freight]', this.el)?.value ?? this.o.freight);
    return { sub: r2(sub), tax, fr, total: r2(sub + tax + fr), rate, taxable };
  }
  drawTotals() {
    const t = this.calc(); this.o.total = t.total;
    $('.totals tbody', this.el).innerHTML = `<tr><td>Subtotal</td><td>${money(t.sub)}</td></tr>
      <tr><td>Tax ${t.taxable ? (t.rate * 100).toFixed(3).replace(/0+$/, '') + '%' : '(exempt)'}</td><td>${money(t.tax)}</td></tr>
      <tr><td>Freight</td><td>${money(t.fr)}</td></tr><tr class="grand"><td>Total</td><td>$${money(t.total)}</td></tr>
      ${num(this.o.paid) ? `<tr><td>Paid</td><td>-${money(this.o.paid)}</td></tr><tr class="grand"><td>Balance</td><td>$${money(t.total - num(this.o.paid))}</td></tr>` : ''}`;
  }
  drawInfo() {
    const l = this.lines[this.row], box = $('.line-info', this.el);
    if (!box) return;
    if (!l || !l.info) { box.innerHTML = l?.item_no ? '' : '<span class="muted">Type an item # and press Enter · F4 search items · F3 this customer’s usual items</span>'; return; }
    const i = l.info;
    box.innerHTML = `<b>${esc(i.item_no)}</b> ${esc(i.pack || '')} ·
      Available <b class="${num(i.available) < num(l.qty_ship) ? 'warn' : ''}">${qty(i.available)}</b> · On hand ${qty(i.on_hand)} ·
      List $${money(i.list_price)} · ${i.last_price != null ? `Last paid <b>$${money(i.last_price)}</b>` : 'Never bought'}
      ${!i.active ? ' · <span class="warn">Inactive item</span>' : ''}`;
  }

  /* ---------------- events ---------------- */
  bind() {
    const el = this.el;
    const custIn = $('[data-k=cust_no]', el);
    custIn._enter = () => custIn.value.trim() ? this.loadCustomer(custIn.value.trim()) : this.pickCustomer();
    // matches drop down as you type (code, name or phone)
    this.custAc = custIn.disabled ? null : autocomplete(custIn, {
      search: (q, n) => API.rpc('search_customers', { p_q: q, p_limit: n }),
      cols: CUST_PICK_COLS, onPick: r => this.loadCustomer(r.cust_no) });
    const ordIn = $('[data-k=order_no]', el);
    ordIn._enter = () => ordIn.value.trim() ? this.load(ordIn.value.trim()) : focusNext(ordIn);
    $('[data-k=ship_to_id]', el)?.addEventListener('change', e => {
      this.o.ship_to_id = e.target.value || null;
      const s = (this.cust?.ship_tos || []).find(x => x.id == this.o.ship_to_id);
      if (s?.route) { this.o.route = s.route; $('[data-k=route]', el).value = s.route; }
      $('.o-ship .addr-box', el).innerHTML = this.shipBlock(); this.dirty = true;
    });
    $$('.o-head [data-k], .o-foot [data-k]', el).forEach(i => i.addEventListener('change', () => { this.dirty = true; if (i.dataset.k === 'freight') this.drawTotals(); }));
    $('[data-k=freight]', el)?.addEventListener('input', () => this.drawTotals());
    // the last header field jumps into the lines
    const lastHead = $('.o-head [data-k=status]', el);
    if (lastHead) lastHead._enter = () => this.focusCell(this.firstEmptyRow(), 'c-item');
    $('[data-k=freight]', el)._enter = () => this.save();

    const tb = $('.lines-grid tbody', el);
    tb.addEventListener('focusin', e => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const r = +tr.dataset.r; if (r !== this.row) { this.row = r; $$('tr.cur', tb).forEach(x => x.classList.remove('cur')); tr.classList.add('cur'); }
      this.ensureInfo(r);
    });
    tb.addEventListener('input', e => {
      const tr = e.target.closest('tr'), l = this.lines[+tr.dataset.r], t = e.target;
      this.dirty = true;
      if (t.classList.contains('c-item')) { if (t.value.trim().toUpperCase() !== l.item_no) { l.item_id = null; l.info = null; } l.item_no = t.value.trim().toUpperCase(); }
      if (t.classList.contains('c-desc')) l.description = t.value;
      if (t.classList.contains('c-ordr')) { l.qty_ordered = t.value; if (!l.shipTouched) { l.qty_ship = t.value; $('.c-ship', tr).value = t.value; } }
      if (t.classList.contains('c-ship')) { l.qty_ship = t.value; l.shipTouched = true; }
      if (t.classList.contains('c-price')) l.price = t.value;
      const bo = num(l.qty_ordered) - num(l.qty_ship);
      $('.bo', tr).textContent = bo > 0 ? qty(bo) : '';
      $('.ext', tr).textContent = l.item_no || l.description ? money(r2(num(l.qty_ship) * num(l.price))) : '';
      this.drawTotals();
    });
  }

  onKey(e, k) {
    const t = e.target;
    if (this.custAc && t.dataset?.k === 'cust_no' && this.custAc.key(e, k)) return true;
    if (!t.closest?.('.lines-grid')) return false;
    const r = +t.closest('tr').dataset.r, col = [...t.classList].find(c => c.startsWith('c-'));
    if (k === 'Enter') { this.lineEnter(r, col, t); return true; }
    if (k === 'ArrowDown') { this.focusCell(Math.min(r + 1, this.lines.length - 1), col); return true; }
    if (k === 'ArrowUp') { if (r === 0) return false; this.focusCell(r - 1, col); return true; }
    if (k === 'Insert' && !this.locked) { this.lines.splice(r, 0, blankLine()); this.row = r; this.drawLines(); this.focusCell(r, 'c-item'); this.dirty = true; return true; }
    if (k === 'Ctrl+Delete' && !this.locked) {
      this.lines.splice(r, 1); if (!this.lines.length) this.lines.push(blankLine());
      this.row = Math.min(r, this.lines.length - 1); this.drawLines(); this.focusCell(this.row, col); this.dirty = true; return true;
    }
    return false;
  }

  async lineEnter(r, col, t) {
    const l = this.lines[r];
    if (col === 'c-item') {
      const v = t.value.trim().toUpperCase();
      if (!v) {
        if (l.description) return this.focusCell(r, 'c-ordr');
        return $('[data-k=notes]', this.el).focus();                       // blank line: done with lines
      }
      if (l.item_id && l.item_no === v) return this.focusCell(r, 'c-ordr');
      await this.setItem(r, v);
      return;
    }
    if (col === 'c-desc') return this.focusCell(r, 'c-ordr');
    if (col === 'c-ordr') return this.focusCell(r, 'c-ship');
    if (col === 'c-ship') return this.focusCell(r, 'c-price');
    if (col === 'c-price') { const nr = r + 1; if (nr >= this.lines.length) { this.lines.push(blankLine()); this.drawLines(); } this.focusCell(nr, 'c-item'); }
  }

  async setItem(r, key, picked = null) {
    if (!this.cust) { say('Pick the customer first', 'err'); $('[data-k=cust_no]', this.el).focus(); return; }
    const wh = $('[data-k=warehouse]', this.el)?.value;
    let it = picked ? await API.rpc('item_for_order', { p_customer: this.cust.id, p_key: picked.item_no, p_warehouse: wh })
                    : await API.rpc('item_for_order', { p_customer: this.cust.id, p_key: key, p_warehouse: wh });
    if (!it) {
      const p = await picker({ title: 'Find item', q: key, search: q => API.rpc('search_items', { p_q: q, p_limit: 60, p_customer: this.cust.id }), cols: ITEM_PICK_COLS });
      if (!p) { this.focusCell(r, 'c-item'); return; }
      it = await API.rpc('item_for_order', { p_customer: this.cust.id, p_key: p.item_no, p_warehouse: wh });
    }
    const l = this.lines[r];
    Object.assign(l, { item_id: it.id, item_no: it.item_no, description: it.description, uom: it.uom, price: Number(it.price), unit_cost: Number(it.avg_cost), taxable: it.taxable, info: it });
    if (l.qty_ordered === '') { l.qty_ordered = 1; l.qty_ship = 1; }
    this.dirty = true; this.row = r;
    this.drawLines();
    if (!it.active) say(`${it.item_no} is marked inactive`, 'err');
    this.focusCell(r, 'c-ordr');
  }

  async ensureInfo(r) {
    const l = this.lines[r];
    if (l?.item_no && !l.info && this.cust) {
      try { l.info = await API.rpc('item_for_order', { p_customer: this.cust.id, p_key: l.item_no, p_warehouse: $('[data-k=warehouse]', this.el)?.value }); } catch {}
    }
    if (r === this.row) this.drawInfo();
  }
  firstEmptyRow() { const i = this.lines.findIndex(l => !l.item_no && !l.description); return i < 0 ? this.lines.length - 1 : i; }
  focusCell(r, col) { const i = $(`.lines-grid tr[data-r="${r}"] .${col}`, this.el); if (i && !i.disabled) { i.focus(); i.select(); } else if (i) i.closest('tr').scrollIntoView({ block: 'nearest' }); }

  /* ---------------- customer ---------------- */
  async loadCustomer(key, quiet = false) {
    try {
      let c = await API.rpc('get_customer', { p_key: key.toUpperCase() });
      if (!c) {
        const p = await picker({ title: 'Find customer', q: key, search: q => API.rpc('search_customers', { p_q: q, p_limit: 60 }), cols: CUST_PICK_COLS });
        if (!p) return;
        c = await API.rpc('get_customer', { p_key: String(p.id) });
      }
      this.setCustomer(c, quiet);
    } catch (e) { say(e.message, 'err'); }
  }
  setCustomer(c, quiet) {
    const keepLines = this.lines.filter(l => l.item_no || l.description);
    this.cust = c;
    if (!this.o.id) {
      const def = (c.ship_tos || []).find(s => s.is_default && s.active);
      Object.assign(this.o, { customer_id: c.id, ship_to_id: quiet ? this.o.ship_to_id : def?.id || null,
        salesperson: c.salesperson, terms: c.terms, ship_via: c.ship_via, route: def?.route || c.route,
        payment_method: this.o.payment_method || (c.terms === 'COD' ? 'COD' : 'ON ACCT') });
    }
    this.lines = keepLines.length ? keepLines : [blankLine()];
    this.dirty = this.dirty || !quiet;
    this.draw();
    App.drawKeys();
    if (!quiet) {
      if (c.credit_hold) say(`${c.name} is on credit hold`, 'err');
      if (c.open_orders) say(`${c.name} has ${c.open_orders} open order(s) — F8 to see them`);
      $('[data-k=ship_to_id]', this.el)?.focus();
    }
  }
  async pickCustomer() {
    if (this.o.id) return say('Customer can’t change on a saved order', 'err');
    const p = await picker({ title: 'Find customer', q: $('[data-k=cust_no]', this.el)?.value || '', search: q => API.rpc('search_customers', { p_q: q, p_limit: 60 }), cols: CUST_PICK_COLS });
    if (p) this.loadCustomer(String(p.id));
  }
  editCustomer() { App.go(new CustomerScreen(this.cust ? this.cust.cust_no : null)); }

  async history() {
    const rows = await API.rpc('customer_history', { p_customer: this.cust.id });
    const p = await picker({ title: `${this.cust.name} — items bought`, search: async q => rows.filter(r => !q || (r.item_no + ' ' + r.description).toLowerCase().includes(q.toLowerCase())),
      cols: [{ k: 'item_no', l: 'Item' }, { k: 'description', l: 'Description' }, { l: 'Times', cls: 'num', f: r => r.times_ordered }, { l: 'Total qty', cls: 'num', f: r => qty(r.total_qty) },
        { l: 'Last', f: r => fdate(r.last_ordered) }, { l: 'Last price', cls: 'num', f: r => money(r.last_price) }], emptyText: 'No history yet' });
    if (p && !this.locked) { const r = this.firstEmptyRow(); await this.setItem(r, p.item_no, p); }
  }
  async pickItem() {
    if (this.locked) return;
    const p = await picker({ title: 'Find item', q: '', search: q => API.rpc('search_items', { p_q: q, p_limit: 60, p_customer: this.cust?.id ?? null }), cols: ITEM_PICK_COLS });
    if (!p) return;
    const cur = this.lines[this.row];
    const r = cur && !cur.item_no ? this.row : this.firstEmptyRow();
    await this.setItem(r, p.item_no, p);
  }

  /* ---------------- save / load ---------------- */
  header() {
    const f = readForm($('.o-head', this.el)), ft = readForm($('.o-foot', this.el));
    return { ...f, ...ft, id: this.o.id || null, customer_id: this.cust?.id, ship_to_id: $('[data-k=ship_to_id]', this.el)?.value || null, freight: ft.freight || 0, cartons: ft.cartons || 0 };
  }
  async save() {
    if (!this.cust) { say('Pick a customer first', 'err'); return false; }
    const h = this.header();
    if (this.cust.po_required && !h.po_no && h.status !== 'quote') { say('This customer requires a PO number', 'err'); $('[data-k=po_no]', this.el).focus(); return false; }
    const lines = this.lines.filter(l => l.item_no || l.description).map(l => ({ item_id: l.item_id, item_no: l.item_no, description: l.description, uom: l.uom,
      qty_ordered: num(l.qty_ordered), qty_ship: num(l.qty_ship), price: num(l.price) }));
    const unknown = this.lines.find(l => l.item_no && !l.item_id);
    if (unknown) { say(`Item ${unknown.item_no} isn’t looked up yet — press Enter on it`, 'err'); this.focusCell(this.lines.indexOf(unknown), 'c-item'); return false; }
    if (!lines.length) { say('Add at least one line', 'err'); return false; }
    const lim = num(this.cust.credit_limit);
    if (!this.o.id && lim > 0 && num(this.cust.aging?.total_due) + this.calc().total > lim &&
        !(await confirmBox(`This takes ${this.cust.name} over their $${money(lim)} credit limit. Save anyway?`))) return false;
    try {
      const saved = await API.rpc('save_order', { p_header: h, p_lines: lines });
      this.fromOrder(saved);
      say(`${saved.status === 'quote' ? 'Quote' : 'Order'} #${saved.order_no} saved`);
      return true;
    } catch (e) { say(e.message, 'err'); return false; }
  }
  async load(key) {
    if (this.dirty && !(await confirmBox('Discard changes to this order?', 'Discard', 'Keep'))) return;
    try {
      const o = await API.rpc('get_order', { p_key: key });
      if (!o) { say(`Order ${key} not found`, 'err'); return; }
      this.fromOrder(o);
    } catch (e) { say(e.message, 'err'); }
  }
  async fromOrder(o) {
    const c = await API.rpc('get_customer', { p_key: String(o.customer.id) });
    this.o = o; this.cust = c; this.dirty = false; this.row = 0;
    this.lines = o.lines.map(l => ({ item_id: l.item_id, item_no: l.item_no, description: l.description, uom: l.uom, qty_ordered: Number(l.qty_ordered),
      qty_ship: Number(l.qty_ship), price: Number(l.price), unit_cost: Number(l.unit_cost), taxable: l.taxable, extended: l.extended, info: null, shipTouched: true }));
    this.title = `Order #${o.order_no}`;
    this.draw(); App.drawKeys();
    $('#crumbs').lastElementChild.textContent = this.title;
    (this.locked ? $('[data-k=order_no]', this.el) : this.focusCell(this.firstEmptyRow(), 'c-item'));
    if (this.locked) $('[data-k=order_no]', this.el).focus();
  }
  async clear() {
    if (this.dirty && !(await confirmBox('Clear this order without saving?', 'Clear', 'Keep'))) return;
    this.reset(); this.title = 'Order entry'; this.draw(); App.drawKeys();
    $('#crumbs').lastElementChild.textContent = this.title;
    $('[data-k=cust_no]', this.el).focus();
  }
  async find() {
    const p = await picker({ title: 'Find order — order #, customer, PO, ship-to, item, ordered by', search: q => API.rpc('find_orders', { p_q: q, p_status: q ? 'all' : '', p_limit: 100 }), cols: ORDER_PICK_COLS,
      q: this.cust && !this.o.id ? this.cust.cust_no : '' });
    if (p) this.load(String(p.order_no));
  }

  /* ---------------- actions ---------------- */
  profit() {
    const rows = this.lines.filter(l => l.item_no);
    const cost = rows.reduce((t, l) => t + num(l.qty_ship) * num(l.unit_cost || l.info?.avg_cost), 0);
    const sub = this.calc().sub;
    modal({ title: 'Profit analysis', wide: true, html: `<table class="tbl"><thead><tr><th>Item</th><th>Description</th><th class="num">Ship</th><th class="num">Price</th><th class="num">Cost</th><th class="num">Profit</th><th class="num">Margin</th></tr></thead><tbody>
      ${rows.map(l => { const c = num(l.unit_cost || l.info?.avg_cost), p = num(l.price); return `<tr><td>${esc(l.item_no)}</td><td>${esc(l.description)}</td><td class="num">${qty(l.qty_ship)}</td>
        <td class="num">${money(p)}</td><td class="num">${money(c)}</td><td class="num">${money((p - c) * num(l.qty_ship))}</td><td class="num ${p && (p - c) / p < 0.15 ? 'warn' : ''}">${p ? pct((p - c) / p * 100) : ''}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td colspan="4">Order</td><td class="num">${money(cost)}</td><td class="num">${money(sub - cost)}</td><td class="num">${sub ? pct((sub - cost) / sub * 100) : ''}</td></tr></tfoot></table>
      <p class="muted small">Cost is average landed cost. Margins under 15% are flagged.</p>` });
  }

  async actions() {
    if (this.dirty && !(await this.save())) return;
    const s = this.o.status;
    const v = await menuBox(`Order #${this.o.order_no}`, [
      { k: 'P', l: s === 'invoiced' ? 'Print invoice' : 'Print order', v: 'print' },
      { k: 'K', l: 'Print pick ticket', v: 'pick' },
      { k: 'G', l: 'Mark as picking', v: 'picking', disabled: s !== 'open' },
      { k: 'O', l: s === 'quote' ? 'Convert quote to order' : 'Back to open', v: 'open', disabled: !['quote', 'picking'].includes(s) },
      { k: 'S', l: 'Ship (invoice later)', v: 'ship', disabled: !['open', 'picking'].includes(s) },
      { k: 'R', l: 'Record a payment', v: 'pay', disabled: s !== 'invoiced' },
      { k: 'C', l: 'Copy to a new order', v: 'copy' },
      { k: 'X', l: 'Void order', v: 'void', disabled: s === 'void' },
    ]);
    try {
      if (v === 'print') printDoc(`Invoice ${this.o.order_no}`, orderDocHTML(this.o, 'invoice'));
      if (v === 'pick') { const pl = await API.rpc('pick_list', { p_orders: [this.o.id] }); const bins = Object.fromEntries((pl.orders[0]?.lines || []).map(l => [l.item_no, l.bin]));
        printDoc(`Pick ${this.o.order_no}`, orderDocHTML({ ...this.o, lines: this.o.lines.map(l => ({ ...l, bin: bins[l.item_no] })) }, 'pick')); }
      if (v === 'picking' || v === 'open') { await API.rpc('set_order_status', { p_order: this.o.id, p_status: v }); await this.load(String(this.o.order_no)); say(`Marked ${STATUS_LABEL[v]}`); }
      if (v === 'ship') { await API.rpc('ship_order', { p_order: this.o.id, p_cartons: null }); await this.load(String(this.o.order_no)); say('Shipped — stock taken out'); }
      if (v === 'pay') App.go(new ARScreen(this.cust.id));
      if (v === 'copy') this.copyToNew();
      if (v === 'void' && await confirmBox(`Void order #${this.o.order_no}? Shipped stock goes back on the shelf.`, 'Void it', 'Keep')) {
        await API.rpc('void_order', { p_order: this.o.id }); await this.load(String(this.o.order_no)); say('Order voided');
      }
    } catch (e) { say(e.message, 'err'); }
  }
  copyToNew() {
    const c = this.cust, lines = this.lines.filter(l => l.item_no).map(l => ({ ...blankLine(), item_id: l.item_id, item_no: l.item_no, description: l.description, uom: l.uom,
      qty_ordered: l.qty_ordered, qty_ship: l.qty_ordered, price: l.price, unit_cost: l.unit_cost, taxable: l.taxable }));
    this.reset(); this.setCustomer(c, false); this.lines = [...lines, blankLine()]; this.dirty = true;
    this.title = 'Order entry'; $('#crumbs').lastElementChild.textContent = this.title;
    this.drawLines(); say('Copied — review prices and press F2 to save');
  }

  async invoice() {
    if (!this.cust) return;
    if (this.o.status === 'quote') return say('Convert the quote to an order first (F6 → O)', 'err');
    if (this.dirty || !this.o.id) { if (!(await this.save())) return; }
    const short = this.lines.some(l => l.item_no && num(l.qty_ordered) > num(l.qty_ship));
    if (!(await confirmBox(`Ship and invoice #${this.o.order_no} for $${money(this.o.total)}?`, 'Invoice', 'Cancel'))) return;
    let bo = false;
    if (short) bo = await confirmBox('Some lines shipped short. Create a backorder for the rest?', 'Yes, backorder', 'No');
    try {
      const boId = await API.rpc('invoice_order', { p_order: this.o.id, p_make_backorder: bo });
      await this.load(String(this.o.order_no));
      say(`Invoiced #${this.o.order_no}${boId ? ' — backorder created' : ''}`);
      if (await confirmBox('Print the invoice now?', 'Print', 'Not now')) printDoc(`Invoice ${this.o.order_no}`, orderDocHTML(this.o, 'invoice'));
    } catch (e) { say(e.message, 'err'); }
  }
}

const CUST_PICK_COLS = [{ k: 'cust_no', l: 'Cust #' }, { k: 'name', l: 'Name' }, { k: 'city', l: 'City' }, { k: 'phone1', l: 'Phone' },
  { l: 'Balance', cls: 'num', f: r => money(r.balance) }, { l: '', f: r => (r.credit_hold ? '<span class="badge st-void">Hold</span>' : '') + (r.active ? '' : ' <span class="muted">inactive</span>') }];
const ITEM_PICK_COLS = [{ k: 'item_no', l: 'Item #' }, { k: 'description', l: 'Description' }, { k: 'pack', l: 'Pack' }, { k: 'uom', l: 'UOM' },
  { l: 'Avail', cls: 'num', f: r => qty(r.available) }, { l: 'On PO', cls: 'num', f: r => num(r.on_order) ? qty(r.on_order) : '' },
  { l: 'Price', cls: 'num', f: r => money(r.price ?? r.list_price) }];
const ORDER_PICK_COLS = [{ k: 'order_no', l: 'Order #' }, { l: 'Status', f: r => badge(r.status) }, { l: 'Date', f: r => fdate(r.order_date) },
  { k: 'cust_no', l: 'Cust' }, { k: 'customer_name', l: 'Customer' }, { k: 'ship_name', l: 'Ship to' }, { k: 'po_no', l: 'PO #' }, { l: 'Total', cls: 'num', f: r => money(r.total) }];

/* ---------------- order list (menu 2) ---------------- */
class OrderListScreen {
  title = 'Find orders';
  status = '';
  keys() {
    return [
      { k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Enter', l: 'Open the order' }]) },
      { k: 'F2', l: 'New order', run: () => App.go(new OrderScreen()) },
      { k: 'F3', l: 'Search', run: () => $('.q', this.el).focus() },
      { k: 'F5', l: 'Refresh', run: () => this.run() },
      ...['', 'quote', 'picking', 'shipped', 'invoiced', 'all'].map((s, i) => ({ k: 'Alt+' + (i + 1), l: s ? STATUS_LABEL[s] || 'All' : 'Open', run: () => this.setStatus(s), hide: true })),
    ];
  }
  mount(el) {
    this.el = el;
    el.innerHTML = `<div class="list-head"><input class="q" placeholder="Order #, customer, PO, ship-to, item #, ordered by" autocomplete="off" spellcheck="false">
      <div class="seg">${[['', 'Open'], ['quote', 'Quotes'], ['picking', 'Picking'], ['shipped', 'Shipped'], ['invoiced', 'Invoiced'], ['void', 'Void'], ['all', 'All']].map(([v, l], i) =>
        `<button data-s="${v}" class="${v === this.status ? 'on' : ''}">${l}${i < 5 ? ` <kbd>Alt+${i + 1}</kbd>` : ''}</button>`).join('')}</div></div>
      <div class="list-body"></div><p class="list-foot muted"></p>`;
    this.list = new KeyList($('.list-body', el), { cols: [...ORDER_PICK_COLS.slice(0, 7), { k: 'route', l: 'Route' }, ORDER_PICK_COLS[7]],
      onPick: r => r && App.go(new OrderScreen(r.order_no)), empty: 'No orders match' });
    const q = $('.q', el);
    q.addEventListener('input', debounce(() => this.run(), 200));
    q.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.list.el.focus(); if (e.key === 'Enter') this.list.onPick(this.list.current()); } });
    $$('.seg button', el).forEach(b => b.onclick = () => this.setStatus(b.dataset.s));
    this.run();
  }
  onShow() { this.run(); }
  setStatus(s) { this.status = s; $$('.seg button', this.el).forEach(b => b.classList.toggle('on', b.dataset.s === s)); this.run(); }
  async run() {
    try {
      const rows = await API.rpc('find_orders', { p_q: $('.q', this.el).value.trim(), p_status: this.status, p_limit: 300 });
      this.list.set(rows);
      $('.list-foot', this.el).textContent = `${rows.length} order${rows.length === 1 ? '' : 's'} · $${money(rows.reduce((t, r) => t + num(r.total), 0))}`;
    } catch (e) { say(e.message, 'err'); }
  }
  firstFocus() { return $('.q', this.el); }
}
