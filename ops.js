/* Jan/San ERP — purchasing, receiving, deliveries, A/R, reports, setup */
'use strict';

/* ======================= Purchase order list ======================= */
class POListScreen {
  title = 'Purchase orders'; status = '';
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox() }, { k: 'F2', l: 'New PO', run: () => App.go(new POScreen()) },
      { k: 'F3', l: 'Search', run: () => $('.q', this.el).focus() }, { k: 'F4', l: 'Reorder list', run: () => App.go(new ReorderScreen()) },
      { k: 'F5', l: 'Refresh', run: () => this.run() }, { k: 'F10', l: 'Receive', run: () => { const r = this.list.current(); App.go(new ReceiveScreen(r?.po_no)); } }];
  }
  mount(el) {
    this.el = el;
    el.innerHTML = `<div class="list-head"><input class="q" placeholder="PO #, vendor" autocomplete="off">
      <div class="seg">${[['', 'Open'], ['received', 'Received'], ['closed', 'Closed'], ['all', 'All']].map(([v, l]) => `<button data-s="${v}" class="${v === this.status ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="list-body"></div>`;
    this.list = new KeyList($('.list-body', el), { cols: [{ k: 'po_no', l: 'PO #' }, { l: 'Status', f: r => badge(r.status) }, { l: 'Date', f: r => fdate(r.order_date) }, { l: 'Expected', f: r => fdate(r.expected_date) },
      { k: 'vendor_no', l: 'Vendor' }, { k: 'vendor_name', l: 'Name' }, { k: 'warehouse', l: 'Whse' }, { l: 'Lines', cls: 'num', f: r => r.lines }, { l: 'Total', cls: 'num', f: r => money(r.total) }],
      onPick: r => r && App.go(new POScreen(r.po_no)), empty: 'No purchase orders' });
    $('.q', el).addEventListener('input', debounce(() => this.run(), 200));
    $('.q', el).addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.list.el.focus(); } });
    $$('.seg button', el).forEach(b => b.onclick = () => { this.status = b.dataset.s; $$('.seg button', el).forEach(x => x.classList.toggle('on', x === b)); this.run(); });
    this.run();
  }
  onShow() { this.run(); }
  firstFocus() { return this.list.el; }
  async run() { try { this.list.set(await API.rpc('find_pos', { p_q: $('.q', this.el).value.trim(), p_status: this.status, p_limit: 300 })); } catch (e) { say(e.message, 'err'); } }
}

/* ======================= PO entry ======================= */
class POScreen {
  title = 'Purchase order';
  constructor(poNo = null, vendor = null) { this.openNo = poNo; this.startVendor = vendor; this.reset(); }
  reset() { this.po = { status: 'open', warehouse: App.settings.default_warehouse }; this.vendor = null; this.lines = []; this.dirty = false; }
  get locked() { return ['received', 'closed', 'void'].includes(this.po.status); }
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Insert', l: 'Insert a line' }, { k: 'Ctrl+Delete', l: 'Delete the line' }]) },
      { k: 'F2', l: 'Save', run: () => this.save(), off: this.locked },
      { k: 'F3', l: 'Vendors', run: () => this.pickVendor() }, { k: 'F4', l: 'Items', run: () => this.pickItem() },
      { k: 'F6', l: 'Print / actions', run: () => this.actions(), off: !this.po.id },
      { k: 'F9', l: 'Clear', run: () => this.clear() },
      { k: 'F10', l: 'Receive', run: () => this.po.id && App.go(new ReceiveScreen(this.po.po_no)), off: !this.po.id || this.locked }];
  }
  async canLeave() { return !this.dirty || await confirmBox('Leave without saving this PO?', 'Leave', 'Stay'); }
  firstFocus() { return this.vendor ? $('.p-item', this.el) : $('[data-k=vendor_no]', this.el); }
  mount(el) {
    this.el = el; this.draw();
    if (this.openNo) this.load(String(this.openNo));
    else if (this.startVendor) this.setVendor(this.startVendor.vendor_no);
  }
  onShow() { if (this.po.id && !this.dirty) this.load(String(this.po.po_no)); }
  draw() {
    const p = this.po, v = this.vendor, ro = this.locked;
    if (!ro && (!this.lines.length || this.lines[this.lines.length - 1].item_no)) this.lines.push({ item_no: '', description: '', qty_ordered: '', cost: '', qty_received: 0 });
    this.el.innerHTML = `<div class="order">
      <div class="o-top"><div class="fld w-ord"><label>PO #</label><input data-k="po_no" value="${esc(p.po_no || '')}" placeholder="New" autocomplete="off"></div>
        <div class="o-stat">${badge(p.status)}</div><div class="o-meta"><span>Date <b>${fdate(p.order_date || today())}</b></span></div></div>
      <div class="o-addr"><div class="o-bill"><div class="fld"><label>Vendor</label><input data-k="vendor_no" value="${esc(v?.vendor_no || '')}" ${p.id ? 'disabled' : ''} placeholder="Vendor # — F3 to search" autocomplete="off"></div>
        <div class="addr-box">${v ? `<b>${esc(v.name)}</b><br>${esc(v.contact || '')} ${esc(v.phone || '')}<br>${esc(v.email || '')}` : '<span class="muted">No vendor yet</span>'}</div></div>
        <div class="grid g2 o-head">${fieldsHTML([{ k: 'expected_date', l: 'Expected', t: 'date', ro }, { k: 'warehouse', l: 'Receive into', t: 'sel', o: opts(App.lk.warehouses, 'code', w => `${w.code} — ${w.name}`, null), ro },
          { k: 'notes', l: 'Notes to vendor', w: 2, ro }], p)}</div></div>
      <div class="lines-wrap"><table class="lines-grid"><thead><tr><th class="w-n">#</th><th class="w-item">Item #</th><th>Description</th><th>Vendor #</th><th class="num w-q">Qty</th><th class="num w-p">Cost</th><th class="num w-x">Extended</th><th class="num w-q">Rcvd</th></tr></thead>
      <tbody>${this.lines.map((l, i) => `<tr data-r="${i}"><td class="w-n">${i + 1}</td>
        <td><input class="p-item" value="${esc(l.item_no)}" ${ro || num(l.qty_received) ? 'disabled' : ''} autocomplete="off"></td><td>${esc(l.description)} <span class="muted">${esc(l.pack || '')}</span></td><td>${esc(l.vendor_item_no || '')}</td>
        <td><input class="p-qty num" value="${l.qty_ordered === '' ? '' : qty(l.qty_ordered)}" ${ro ? 'disabled' : ''} inputmode="decimal"></td>
        <td><input class="p-cost num" value="${l.cost === '' ? '' : Number(l.cost).toFixed(2)}" ${ro ? 'disabled' : ''} inputmode="decimal"></td>
        <td class="num ext">${l.item_no ? money(num(l.qty_ordered) * num(l.cost)) : ''}</td><td class="num">${num(l.qty_received) ? qty(l.qty_received) : ''}</td></tr>`).join('')}</tbody></table></div>
      <div class="o-foot"><div></div><table class="totals"><tbody><tr class="grand"><td>PO total</td><td class="po-total">$${money(this.lines.reduce((t, l) => t + num(l.qty_ordered) * num(l.cost), 0))}</td></tr></tbody></table></div></div>`;
    const vIn = $('[data-k=vendor_no]', this.el);
    vIn._enter = () => vIn.value.trim() ? this.setVendor(vIn.value.trim()) : this.pickVendor();
    const pIn = $('[data-k=po_no]', this.el);
    pIn._enter = () => pIn.value.trim() ? this.load(pIn.value.trim()) : focusNext(pIn);
    const notes = $('[data-k=notes]', this.el); if (notes) notes._enter = () => this.focusCell(this.lines.findIndex(l => !l.item_no), 'p-item');
    $$('.o-head [data-k]', this.el).forEach(i => i.addEventListener('change', () => this.dirty = true));
    $('.lines-grid tbody', this.el).addEventListener('input', e => {
      const tr = e.target.closest('tr'), l = this.lines[+tr.dataset.r]; this.dirty = true;
      if (e.target.classList.contains('p-item')) l.item_no = e.target.value.trim().toUpperCase();
      if (e.target.classList.contains('p-qty')) l.qty_ordered = e.target.value;
      if (e.target.classList.contains('p-cost')) l.cost = e.target.value;
      $('.ext', tr).textContent = l.item_no ? money(num(l.qty_ordered) * num(l.cost)) : '';
      $('.po-total', this.el).textContent = '$' + money(this.lines.reduce((t, x) => t + num(x.qty_ordered) * num(x.cost), 0));
    });
  }
  focusCell(r, c) { const i = $(`tr[data-r="${r}"] .${c}`, this.el); if (i && !i.disabled) { i.focus(); i.select(); } }
  onKey(e, k) {
    const t = e.target; if (!t.closest?.('.lines-grid')) return false;
    const r = +t.closest('tr').dataset.r, col = [...t.classList].find(c => c.startsWith('p-'));
    if (k === 'Enter') {
      if (col === 'p-item') { const v = t.value.trim().toUpperCase(); if (!v) { if (r === this.lines.length - 1) this.save(); return true; } this.setItem(r, v); return true; }
      if (col === 'p-qty') { this.focusCell(r, 'p-cost'); return true; }
      if (col === 'p-cost') { if (r + 1 >= this.lines.length) this.draw(); this.focusCell(r + 1, 'p-item'); return true; }
    }
    if (k === 'ArrowDown') { this.focusCell(r + 1, col); return true; }
    if (k === 'ArrowUp') { this.focusCell(r - 1, col); return true; }
    if (k === 'Insert' && !this.locked) { this.lines.splice(r, 0, { item_no: '', qty_ordered: '', cost: '', qty_received: 0 }); this.draw(); this.focusCell(r, 'p-item'); return true; }
    if (k === 'Ctrl+Delete' && !this.locked) { if (num(this.lines[r].qty_received)) { say('Part of this line was received — it can’t be deleted', 'err'); return true; } this.lines.splice(r, 1); this.dirty = true; this.draw(); this.focusCell(Math.min(r, this.lines.length - 1), col); return true; }
    return false;
  }
  async setItem(r, key, picked) {
    let it = await API.rpc('get_item', { p_key: picked?.item_no || key });
    if (!it) {
      const p = await picker({ title: 'Find item', q: key, search: q => API.rpc('search_items', { p_q: q, p_limit: 60 }), cols: ITEM_PICK_COLS });
      if (!p) return; it = await API.rpc('get_item', { p_key: p.item_no });
    }
    const l = this.lines[r];
    Object.assign(l, { item_no: it.item_no, description: it.description, pack: it.pack, vendor_item_no: it.vendor_item_no, cost: num(it.last_cost) || num(it.avg_cost) });
    if (l.qty_ordered === '') l.qty_ordered = num(it.reorder_qty) || 1;
    if (this.vendor && it.vendor && it.vendor.id !== this.vendor.id) say(`${it.item_no} is normally bought from ${it.vendor.vendor_no}`, 'err');
    this.dirty = true; this.draw(); this.focusCell(r, 'p-qty');
  }
  async pickItem() {
    if (this.locked) return;
    const p = await picker({ title: 'Find item', search: q => API.rpc('search_items', { p_q: q, p_limit: 60 }), cols: ITEM_PICK_COLS });
    if (p) this.setItem(this.lines.findIndex(l => !l.item_no), p.item_no, p);
  }
  async setVendor(key) {
    let v = await API.rpc('get_vendor', { p_key: key.toUpperCase() });
    if (!v) return this.pickVendor(key);
    this.vendor = v; this.dirty = true; this.draw(); App.drawKeys();
    $('[data-k=expected_date]', this.el)?.focus();
  }
  async pickVendor(q = '') {
    if (this.po.id) return;
    const p = await picker({ title: 'Find vendor', q, search: s => API.rpc('search_vendors', { p_q: s, p_limit: 60 }), cols: [{ k: 'vendor_no', l: 'Vendor #' }, { k: 'name', l: 'Name' }, { k: 'phone', l: 'Phone' }, { l: 'Lead', f: r => `${r.lead_days}d` }] });
    if (p) this.setVendor(p.vendor_no);
  }
  async save() {
    if (!this.vendor) { say('Pick a vendor first', 'err'); return false; }
    const h = { ...readForm($('.o-head', this.el)), id: this.po.id || null, vendor_id: this.vendor.id };
    const lines = this.lines.filter(l => l.item_no).map(l => ({ id: l.id || null, item_no: l.item_no, qty_ordered: num(l.qty_ordered), cost: num(l.cost) }));
    if (!lines.length) { say('Add at least one item', 'err'); return false; }
    try { const po = await API.rpc('save_po', { p_header: h, p_lines: lines }); this.from(po); say(`PO ${po.po_no} saved`); return true; }
    catch (e) { say(e.message, 'err'); return false; }
  }
  async load(key) { try { const po = await API.rpc('get_po', { p_key: key }); if (!po) return say(`PO ${key} not found`, 'err'); this.from(po); } catch (e) { say(e.message, 'err'); } }
  from(po) {
    this.po = po; this.vendor = po.vendor; this.dirty = false;
    this.lines = po.lines.map(l => ({ ...l, qty_ordered: Number(l.qty_ordered), cost: Number(l.cost) }));
    this.title = `PO ${po.po_no}`; $('#crumbs').lastElementChild.textContent = this.title;
    this.draw(); App.drawKeys(); this.focusCell(this.lines.findIndex(l => !l.item_no), 'p-item');
  }
  async clear() { if (this.dirty && !(await confirmBox('Clear without saving?'))) return; this.reset(); this.title = 'Purchase order'; this.draw(); App.drawKeys(); $('[data-k=vendor_no]', this.el).focus(); }
  async actions() {
    if (this.dirty && !(await this.save())) return;
    const s = this.po.status;
    const v = await menuBox(`PO ${this.po.po_no}`, [{ k: 'P', l: 'Print PO', v: 'print' }, { k: 'C', l: 'Close (nothing more coming)', v: 'closed', disabled: !['open', 'partial'].includes(s) },
      { k: 'O', l: 'Reopen', v: 'open', disabled: s !== 'closed' && s !== 'draft' }, { k: 'X', l: 'Void PO', v: 'void', disabled: s === 'void' }]);
    try {
      if (v === 'print') printPO(this.po);
      else if (v) { if (v === 'void' && !(await confirmBox('Void this PO?'))) return; await API.rpc('set_po_status', { p_po: this.po.id, p_status: v }); await this.load(String(this.po.po_no)); say(`PO ${STATUS_LABEL[v].toLowerCase()}`); }
    } catch (e) { say(e.message, 'err'); }
  }
}

function printPO(po) {
  const v = po.vendor;
  const total = po.lines.reduce((t, l) => t + num(l.qty_ordered) * num(l.cost), 0);
  printDoc(`PO ${po.po_no}`, `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>PURCHASE ORDER</h1>
    <table class="meta"><tr><td>PO #</td><td class="big">${esc(po.po_no)}</td></tr><tr><td>Date</td><td>${fdate(po.order_date)}</td></tr>${po.expected_date ? `<tr><td>Needed by</td><td>${fdate(po.expected_date)}</td></tr>` : ''}</table></div></div>
    <div class="addr"><div><b>Vendor</b>${esc(v.name)}<br>${addrLines(v, '')}<br>${esc(v.contact || '')} ${esc(v.phone || '')}</div>
    <div><b>Ship to</b>${esc(App.settings.company_name)}<br>${esc(App.settings.address1)}<br>${esc([App.settings.city, App.settings.state].filter(Boolean).join(', '))} ${esc(App.settings.zip)}<br>Warehouse: ${esc(po.warehouse)}</div></div>
    <table class="lines"><thead><tr><th>Our item</th><th>Your item</th><th>Description</th><th>Pack</th><th class="r">Qty</th><th class="r">Cost</th><th class="r">Amount</th></tr></thead>
    <tbody>${po.lines.map(l => `<tr><td>${esc(l.item_no)}</td><td>${esc(l.vendor_item_no)}</td><td>${esc(l.description)}</td><td>${esc(l.pack)}</td><td class="r">${qty(l.qty_ordered)}</td><td class="r">${money(l.cost)}</td><td class="r">${money(num(l.qty_ordered) * num(l.cost))}</td></tr>`).join('')}</tbody></table>
    <table class="tot"><tr><td>Total</td><td>$${money(total)}</td></tr></table><div class="foot">${esc(po.notes)}</div></div>`);
}

/* ======================= Reorder suggestions ======================= */
class ReorderScreen {
  title = 'Reorder list';
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Space', l: 'Tick / untick' }, { k: 'Ctrl+A', l: 'Tick all' }, { k: 'Enter', l: 'Change the quantity' }]) },
      { k: 'F2', l: 'Create POs', run: () => this.create() }, { k: 'F5', l: 'Refresh', run: () => this.run() }];
  }
  mount(el) {
    this.el = el;
    el.innerHTML = `<p class="tab-hint">Items at or below their reorder point, after counting open orders and what’s already on order. <kbd>Space</kbd> tick · <kbd>Ctrl+A</kbd> all · <kbd>Enter</kbd> change qty · <kbd>F2</kbd> make one PO per vendor</p><div class="list-body"></div>`;
    this.list = new KeyList($('.list-body', el), { check: true, cols: [{ l: 'Vendor', f: r => esc(r.vendor_no || '— none —') }, { k: 'item_no', l: 'Item' }, { k: 'description', l: 'Description' },
      { l: 'On hand', cls: 'num', f: r => qty(r.on_hand) }, { l: 'Committed', cls: 'num', f: r => qty(r.committed) }, { l: 'On PO', cls: 'num', f: r => qty(r.on_order) },
      { l: 'Reorder at', cls: 'num', f: r => qty(r.reorder_point) }, { l: 'Order qty', cls: 'num', f: r => `<b>${qty(r.suggest_qty)}</b>` }, { l: 'Cost', cls: 'num', f: r => money(r.last_cost) }],
      onPick: async r => { const v = await formBox(`Quantity for ${r.item_no}`, [{ k: 'q', l: 'Order quantity', t: 'num' }], { q: r.suggest_qty }); if (v?.q != null) { r.suggest_qty = v.q; this.list.checked.add(this.list.sel); this.list.draw(); } },
      empty: 'Nothing needs reordering right now' });
    this.run();
  }
  firstFocus() { return this.list.el; }
  async run() { try { this.list.set(await API.rpc('reorder_suggestions')); } catch (e) { say(e.message, 'err'); } }
  async create() {
    const rows = this.list.picked(); if (!rows.length) return say('Tick the items to order first (Space)', 'err');
    const noVendor = rows.filter(r => !r.vendor_id);
    const byV = {}; rows.filter(r => r.vendor_id).forEach(r => (byV[r.vendor_id] ||= []).push(r));
    if (!Object.keys(byV).length) return say('None of those items has a vendor set', 'err');
    if (!(await confirmBox(`Create ${Object.keys(byV).length} PO(s)?${noVendor.length ? ` ${noVendor.length} item(s) with no vendor will be skipped.` : ''}`))) return;
    const made = [];
    try {
      for (const [vid, items] of Object.entries(byV)) {
        const po = await API.rpc('save_po', { p_header: { vendor_id: +vid }, p_lines: items.map(i => ({ item_no: i.item_no, qty_ordered: num(i.suggest_qty), cost: num(i.last_cost) })) });
        made.push(po.po_no);
      }
      say(`Created PO ${made.join(', ')}`); this.list.checked.clear(); this.run();
    } catch (e) { say(e.message, 'err'); }
  }
}

/* ======================= Receiving ======================= */
class ReceiveScreen {
  title = 'Receiving';
  constructor(poNo = null) { this.openNo = poNo; this.po = null; }
  keys() { return [{ k: 'F1', l: 'Help', run: () => helpBox() }, { k: 'F2', l: 'Post receipt', run: () => this.post(), off: !this.po },
    { k: 'F3', l: 'Open POs', run: () => this.pickPO() }, { k: 'F6', l: 'Receive all', run: () => this.all(), off: !this.po }]; }
  mount(el) { this.el = el; this.draw(); if (this.openNo) this.load(String(this.openNo)); }
  firstFocus() { return this.po ? $('.rc-qty', this.el) : $('[data-k=po_no]', this.el); }
  draw() {
    const p = this.po;
    this.el.innerHTML = `<div class="order"><div class="o-top"><div class="fld w-ord"><label>PO #</label><input data-k="po_no" value="${esc(p?.po_no || '')}" placeholder="PO # — F3 for open POs" autocomplete="off"></div>
      ${p ? `<div class="o-stat">${badge(p.status)}</div><div class="o-meta"><span>Vendor <b>${esc(p.vendor.vendor_no)} — ${esc(p.vendor.name)}</b></span><span>Into <b>${esc(p.warehouse)}</b></span></div>` : ''}</div>
      ${p ? `<p class="tab-hint">Type what actually arrived. Change the cost if the bill differs. Freight is spread over the lines to figure landed cost.</p>
      <div class="lines-wrap"><table class="lines-grid"><thead><tr><th>Item</th><th>Description</th><th class="num">Ordered</th><th class="num">Already in</th><th class="num">Remaining</th><th class="num w-q">Receiving now</th><th class="num w-p">Cost</th></tr></thead>
      <tbody>${p.lines.map((l, i) => { const rem = num(l.qty_ordered) - num(l.qty_received); return `<tr data-r="${i}"><td>${esc(l.item_no)}</td><td>${esc(l.description)} <span class="muted">${esc(l.pack)}</span></td>
        <td class="num">${qty(l.qty_ordered)}</td><td class="num">${qty(l.qty_received)}</td><td class="num">${qty(rem)}</td>
        <td><input class="rc-qty num" value="" placeholder="${rem > 0 ? qty(rem) : ''}" inputmode="decimal" ${rem <= 0 ? 'disabled' : ''}></td><td><input class="rc-cost num" value="${Number(l.cost).toFixed(2)}" inputmode="decimal"></td></tr>`; }).join('')}</tbody></table></div>
      <div class="o-foot"><div class="grid g4">${fieldsHTML([{ k: 'freight', l: 'Freight on this delivery', t: 'money' }])}</div></div>` : '<p class="empty">Enter a PO number, or press F3 to pick from open POs.</p>'}</div>`;
    const pIn = $('[data-k=po_no]', this.el); pIn._enter = () => pIn.value.trim() ? this.load(pIn.value.trim()) : this.pickPO();
    const fr = $('[data-k=freight]', this.el); if (fr) fr._enter = () => this.post();
  }
  onKey(e, k) {
    const t = e.target; if (!t.closest?.('.lines-grid')) return false;
    const r = +t.closest('tr').dataset.r, col = t.classList.contains('rc-qty') ? 'rc-qty' : 'rc-cost';
    const go = (row, c) => { const i = $(`tr[data-r="${row}"] .${c}`, this.el); if (i && !i.disabled) { i.focus(); i.select(); return true; } return false; };
    if (k === 'Enter') { if (col === 'rc-qty') go(r, 'rc-cost'); else { let n = r + 1; while (n < this.po.lines.length && !go(n, 'rc-qty')) n++; if (n >= this.po.lines.length) $('[data-k=freight]', this.el).focus(); } return true; }
    if (k === 'ArrowDown') { go(r + 1, col); return true; }
    if (k === 'ArrowUp') { go(r - 1, col); return true; }
    return false;
  }
  all() { $$('.rc-qty', this.el).forEach(i => { if (!i.disabled) i.value = i.placeholder; }); say('Filled in everything still due — adjust any that came in short'); }
  async pickPO() {
    const p = await picker({ title: 'Open purchase orders', search: q => API.rpc('find_pos', { p_q: q, p_status: '', p_limit: 100 }),
      cols: [{ k: 'po_no', l: 'PO #' }, { l: 'Status', f: r => badge(r.status) }, { k: 'vendor_name', l: 'Vendor' }, { l: 'Expected', f: r => fdate(r.expected_date) }, { l: 'Total', cls: 'num', f: r => money(r.total) }] });
    if (p) this.load(String(p.po_no));
  }
  async load(key, quiet = false) {
    try { const po = await API.rpc('get_po', { p_key: key }); if (!po) return say(`PO ${key} not found`, 'err');
      if (!quiet && ['received', 'closed', 'void'].includes(po.status)) say(`PO ${po.po_no} is already ${po.status}`, 'err');
      this.po = po; this.draw(); App.drawKeys(); this.firstFocus()?.focus(); } catch (e) { say(e.message, 'err'); }
  }
  async post() {
    if (!this.po) return;
    const lines = $$('tbody tr', this.el).map(tr => { const l = this.po.lines[+tr.dataset.r]; return { line_id: l.id, qty: num($('.rc-qty', tr).value), cost: num($('.rc-cost', tr).value) }; }).filter(l => l.qty);
    if (!lines.length) return say('Type the quantity received on at least one line (F6 fills them all)', 'err');
    const freight = num($('[data-k=freight]', this.el).value);
    if (!(await confirmBox(`Receive ${lines.reduce((t, l) => t + l.qty, 0)} unit(s) on PO ${this.po.po_no} into ${this.po.warehouse}?`, 'Post', 'Cancel'))) return;
    try { await API.rpc('receive_po', { p_po: this.po.id, p_lines: lines, p_freight: freight }); await this.load(String(this.po.po_no), true); say(`Received on PO ${this.po.po_no} — stock and costs updated`); }
    catch (e) { say(e.message, 'err'); }
  }
}

/* ======================= Deliveries ======================= */
class DeliveryScreen {
  title = 'Deliveries';
  date = today(); route = '';
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Space', l: 'Tick / untick an order' }, { k: 'Ctrl+A', l: 'Tick all' }, { k: 'Enter', l: 'Open the order' }]) },
      { k: 'F5', l: 'Refresh', run: () => this.run() }, { k: 'F6', l: 'Pick list', run: () => this.pick() }, { k: 'F7', l: 'Route sheet', run: () => this.sheet() },
      { k: 'F8', l: 'Mark picking', run: () => this.markPicking() }, { k: 'F9', l: 'Standing orders', run: () => this.standing() }, { k: 'F10', l: 'Invoice ticked', run: () => this.invoiceAll() }];
  }
  mount(el) {
    this.el = el;
    el.innerHTML = `<div class="list-head grid g6">${fieldsHTML([{ k: 'date', l: 'Delivering on or before', t: 'date' }, { k: 'route', l: 'Route', t: 'sel', o: [['', 'All routes'], ...App.lk.routes.map(r => [r.code, `${r.code} — ${r.name}`])] }], { date: this.date, route: this.route })}
      <div class="dl-sum" style="grid-column: span 4"></div></div><div class="list-body"></div>`;
    this.list = new KeyList($('.list-body', el), { check: true, cols: [{ l: 'Route', f: r => esc(r.route || '—') }, { k: 'order_no', l: 'Order #' }, { l: 'Status', f: r => badge(r.status) },
      { l: 'Deliver', f: r => fdate(r.ship_date) }, { k: 'ship_name', l: 'Ship to' }, { l: 'Address', f: r => esc([r.ship_addr1, r.ship_city].filter(Boolean).join(', ')) },
      { l: 'Pcs', cls: 'num', f: r => qty(r.pieces) }, { l: 'Lbs', cls: 'num', f: r => num(r.weight) ? qty(Math.round(r.weight)) : '' }, { k: 'terms', l: 'Terms' }, { l: 'Total', cls: 'num', f: r => money(r.total) }],
      onPick: r => r && App.go(new OrderScreen(r.order_no)), empty: 'No deliveries for this day' });
    $$('[data-k]', el).forEach(i => i.addEventListener('change', () => { this.date = $('[data-k=date]', el).value || today(); this.route = $('[data-k=route]', el).value; this.run(); }));
    $('[data-k=route]', el)._enter = () => this.list.el.focus();
    this.run();
  }
  onShow() { this.run(); }
  firstFocus() { return this.list.el; }
  sel() { const p = this.list.picked(); return p.length ? p : this.list.rows; }
  async run() {
    try {
      const rows = await API.rpc('route_sheet', { p_date: this.date, p_route: this.route });
      rows.forEach(r => r._cls = r.ship_date && r.ship_date < this.date ? 'late' : '');
      this.list.set(rows);
      $('.dl-sum', this.el).innerHTML = `${rows.length} stops · ${qty(rows.reduce((t, r) => t + num(r.pieces), 0))} pieces · ${qty(Math.round(rows.reduce((t, r) => t + num(r.weight), 0)))} lbs · $${money(rows.reduce((t, r) => t + num(r.total), 0))}`;
    } catch (e) { say(e.message, 'err'); }
  }
  async pick() {
    const rows = this.sel(); if (!rows.length) return;
    const pl = await guard(API.rpc('pick_list', { p_orders: rows.map(r => r.id) }));
    printDoc('Pick list', `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>PICK LIST</h1><table class="meta"><tr><td>For</td><td>${fdate(this.date)}</td></tr><tr><td>Orders</td><td>${rows.length}</td></tr></table></div></div>
      <h2>Totals by bin</h2><table class="lines"><thead><tr><th class="c">✓</th><th>Bin</th><th>Item</th><th>Description</th><th>UOM</th><th class="r">Qty</th></tr></thead>
      <tbody>${pl.totals.map(t => `<tr><td class="c"><span class="box"></span></td><td>${esc(t.bin)}</td><td>${esc(t.item_no)}</td><td>${esc(t.description)}</td><td>${esc(t.uom)}</td><td class="r big">${qty(t.qty)}</td></tr>`).join('')}</tbody></table></div>
      ${pl.orders.map(o => `<div class="page"><h2>#${esc(o.order_no)} · ${esc(o.ship_name)} · Route ${esc(o.route || '—')}</h2><table class="lines"><thead><tr><th class="c">✓</th><th>Bin</th><th>Item</th><th>Description</th><th>UOM</th><th class="r">Qty</th></tr></thead>
        <tbody>${(o.lines || []).map(l => `<tr><td class="c"><span class="box"></span></td><td>${esc(l.bin)}</td><td>${esc(l.item_no)}</td><td>${esc(l.description)}</td><td>${esc(l.uom)}</td><td class="r big">${qty(l.qty)}</td></tr>`).join('')}</tbody></table>
        <div class="sig"><div>Picked by</div><div>Cartons</div></div></div>`).join('')}`);
  }
  sheet() {
    const rows = this.sel(); if (!rows.length) return;
    const byR = {}; rows.forEach(r => (byR[r.route || '—'] ||= []).push(r));
    printDoc('Route sheet', Object.entries(byR).map(([rt, rs]) => { const R = App.lk.routes.find(x => x.code === rt);
      return `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>ROUTE ${esc(rt)}</h1><table class="meta"><tr><td>Date</td><td>${fdate(this.date)}</td></tr>${R?.driver ? `<tr><td>Driver</td><td>${esc(R.driver)}</td></tr>` : ''}<tr><td>Stops</td><td>${rs.length}</td></tr></table></div></div>
      <table class="lines"><thead><tr><th>#</th><th>Order</th><th>Ship to</th><th>Address</th><th>Contact / phone</th><th class="r">Pcs</th><th>Terms</th><th class="r">Collect</th><th>Signature</th></tr></thead>
      <tbody>${rs.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.order_no)}</td><td>${esc(r.ship_name)}</td><td>${esc(r.ship_addr1)}<br>${esc(r.ship_city)} ${esc(r.ship_zip)}</td><td>${esc(r.receiving_contact)}<br>${esc(r.phone1)}</td>
        <td class="r">${qty(r.pieces)}</td><td>${esc(r.terms || '')}</td><td class="r">${r.terms === 'COD' || ['COD', 'CASH', 'CHECK'].includes(r.payment_method) ? '$' + money(r.total) : ''}</td><td style="width:22%"></td></tr>`).join('')}</tbody></table></div>`; }).join(''));
  }
  async markPicking() {
    const rows = this.sel().filter(r => r.status === 'open'); if (!rows.length) return say('No open orders selected', 'err');
    try { for (const r of rows) await API.rpc('set_order_status', { p_order: r.id, p_status: 'picking' }); say(`${rows.length} order(s) marked picking`); this.run(); } catch (e) { say(e.message, 'err'); }
  }
  async invoiceAll() {
    const rows = this.list.picked(); if (!rows.length) return say('Tick the orders that went out (Space), then press F10', 'err');
    if (!(await confirmBox(`Ship and invoice ${rows.length} order(s) for $${money(rows.reduce((t, r) => t + num(r.total), 0))}? Short-shipped lines become backorders.`, 'Invoice', 'Cancel'))) return;
    const done = [], fail = [];
    for (const r of rows) { try { if (r.status === 'shipped') await API.rpc('invoice_order', { p_order: r.id, p_make_backorder: true }); else await API.rpc('invoice_order', { p_order: r.id, p_make_backorder: true }); done.push(r); } catch (e) { fail.push(`#${r.order_no}: ${e.message}`); } }
    this.list.checked.clear(); await this.run();
    if (fail.length) say(`Invoiced ${done.length}. Problems: ${fail.join(' · ')}`, 'err'); else say(`Invoiced ${done.length} order(s)`);
    if (done.length && await confirmBox(`Print the ${done.length} invoice(s)?`, 'Print', 'Not now')) {
      const docs = []; for (const r of done) docs.push(orderDocHTML(await API.rpc('get_order', { p_key: String(r.order_no) }), 'invoice'));
      printDoc('Invoices', docs.join(''));
    }
  }
  async standing() {
    const v = await formBox('Create orders from standing orders', [{ k: 'd', l: 'Everything due through', t: 'date' }], { d: addDays(this.date, 1) }, 'Create orders');
    if (!v) return;
    try { const n = await API.rpc('run_standing_orders', { p_through: v.d || this.date }); say(n ? `Created ${n} order(s) from standing orders` : 'No standing orders were due'); this.run(); } catch (e) { say(e.message, 'err'); }
  }
}

/* ======================= Payments & A/R ======================= */
class ARScreen {
  title = 'Payments & A/R';
  constructor(custId = null) { this.openId = custId; this.cust = null; this.inv = []; }
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox() }, { k: 'F2', l: 'Post payment', run: () => this.post(), off: !this.cust },
      { k: 'F3', l: 'Any customer', run: () => this.pickCust() }, { k: 'F5', l: 'Refresh', run: () => this.run() },
      { k: 'F6', l: 'Statement', run: () => this.cust && printStatement(this.cust.id), off: !this.cust },
      { k: 'F7', l: 'Aging report', run: () => this.printAging() }];
  }
  mount(el) {
    this.el = el;
    el.innerHTML = `<div class="master ar"><div class="m-list"><div class="ar-tot"></div><div class="m-rows"></div></div><div class="m-detail"><p class="empty">Pick a customer on the left (Enter), or F3 for anyone.</p></div></div>`;
    this.list = new KeyList($('.m-rows', el), { cols: [{ k: 'cust_no', l: 'Cust' }, { k: 'name', l: 'Name' }, { l: 'Owes', cls: 'num', f: r => money(r.total_due) },
      { l: 'Past due', cls: 'num', f: r => { const p = num(r.total_due) - num(r.current_due); return p > 0 ? `<span class="warn">${money(p)}</span>` : ''; } }],
      onPick: r => r && this.open(r.customer_id), empty: 'Nobody owes anything' });
    this.run();
    if (this.openId) this.open(this.openId);
  }
  firstFocus() { return this.list.el; }
  async run() {
    try { this.ar = await API.rpc('ar_report'); this.list.set(this.ar);
      const t = k => this.ar.reduce((s, a) => s + num(a[k]), 0);
      $('.ar-tot', this.el).innerHTML = `<div class="aging">${[['Current', 'current_due'], ['1–30', 'days_1_30'], ['31–60', 'days_31_60'], ['61–90', 'days_61_90'], ['90+', 'over_90'], ['Total', 'total_due']]
        .map(([l, k]) => `<div><small>${l}</small><b class="${k !== 'current_due' && k !== 'total_due' && t(k) ? 'warn' : ''}">${money(t(k))}</b></div>`).join('')}</div>`;
    } catch (e) { say(e.message, 'err'); }
  }
  async pickCust() { const p = await picker({ title: 'Find customer', search: q => API.rpc('search_customers', { p_q: q, p_limit: 60 }), cols: CUST_PICK_COLS }); if (p) this.open(p.id); }
  async open(id) {
    try {
      const [s, c] = await Promise.all([API.rpc('customer_statement', { p_customer: id }), API.rpc('get_customer', { p_key: String(id) })]);
      this.cust = c; this.inv = s.invoices; this.aging = s.aging || {}; this.pays = s.payments;
      this.drawDetail(); App.drawKeys();
    } catch (e) { say(e.message, 'err'); }
  }
  drawDetail() {
    const c = this.cust, a = this.aging, d = $('.m-detail', this.el);
    d.innerHTML = `<div class="m-title"><h2>${esc(c.cust_no)} — ${esc(c.name)}</h2>${c.credit_hold ? '<span class="badge st-void">Credit hold</span>' : ''}<span class="m-bal">${esc(c.phone1)} · ${esc(c.ap_contact || c.contact || '')}</span></div>
      <div class="aging">${[['Current', 'current_due'], ['1–30', 'days_1_30'], ['31–60', 'days_31_60'], ['61–90', 'days_61_90'], ['90+', 'over_90'], ['Total due', 'total_due'], ['Credit', 'unapplied_credit']]
        .map(([l, k]) => `<div><small>${l}</small><b>${money(a[k])}</b></div>`).join('')}</div>
      <fieldset><legend>Take a payment</legend><div class="grid g6 pay-form">${fieldsHTML([{ k: 'amount', l: 'Amount', t: 'money' }, { k: 'method', l: 'Method', t: 'sel', o: [['CHECK', 'Check'], ['CASH', 'Cash'], ['CARD', 'Card'], ['ACH', 'ACH / transfer'], ['OTHER', 'Other']] },
        { k: 'reference', l: 'Check # / ref' }, { k: 'paid_on', l: 'Date', t: 'date' }, { k: 'notes', l: 'Note', w: 2 }], { method: 'CHECK', paid_on: today() })}</div>
      <p class="tab-hint">Typing the amount fills the oldest invoices first. Change any “Apply” amount by hand. Anything not applied stays as credit on the account.</p>
      <table class="tbl inv"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>PO #</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th class="num">Late</th><th class="num w-p">Apply</th></tr></thead>
      <tbody>${this.inv.map((i, n) => `<tr data-n="${n}"><td><a href="#" data-o="${esc(i.order_no)}">${esc(i.order_no)}</a></td><td>${fdate(i.invoice_date)}</td><td>${fdate(i.due_date)}</td><td>${esc(i.po_no)}</td>
        <td class="num">${money(i.total)}</td><td class="num">${money(i.paid)}</td><td class="num">${money(i.balance)}</td><td class="num ${i.days_past_due ? 'warn' : ''}">${i.days_past_due || ''}</td>
        <td><input class="ap num" inputmode="decimal" value=""></td></tr>`).join('') || '<tr><td colspan="9" class="empty">No open invoices</td></tr>'}</tbody>
      <tfoot><tr><td colspan="8">Applied / left as credit</td><td class="num ap-sum">0.00</td></tr></tfoot></table></fieldset>
      ${this.pays.length ? `<fieldset><legend>Payments in the last 90 days</legend><table class="tbl">${this.pays.map(p => `<tr><td>${fdate(p.paid_on)}</td><td>${esc(p.method)}</td><td>${esc(p.reference)}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</table></fieldset>` : ''}`;
    const amt = $('[data-k=amount]', d);
    amt.addEventListener('input', () => { let left = num(amt.value); $$('.ap', d).forEach((inp, n) => { const b = num(this.inv[n].balance); const x = Math.max(0, Math.min(b, left)); inp.value = x ? x.toFixed(2) : ''; left = r2(left - x); }); this.sum(); });
    $$('.ap', d).forEach(i => i.addEventListener('input', () => this.sum()));
    $$('[data-o]', d).forEach(a => a.onclick = e => { e.preventDefault(); App.go(new OrderScreen(a.dataset.o)); });
    const notes = $('[data-k=notes]', d); notes._enter = () => ($('.ap', d) || notes).focus();
    $$('.ap', d).forEach((i, n, all) => i._enter = () => all[n + 1] ? all[n + 1].focus() : this.post());
    amt.focus();
  }
  onKey(e, k) { if (k === 'Enter' && e.target.classList?.contains('ap')) { e.target._enter(); return true; } return false; }
  sum() {
    const d = $('.m-detail', this.el), applied = $$('.ap', d).reduce((t, i) => t + num(i.value), 0), amt = num($('[data-k=amount]', d).value);
    $('.ap-sum', d).textContent = `${money(applied)} / ${money(Math.max(0, amt - applied))}`;
  }
  async post() {
    if (!this.cust) return;
    const d = $('.m-detail', this.el), f = readForm($('.pay-form', d));
    if (!f.amount || f.amount <= 0) return say('Enter the payment amount', 'err');
    const apply = $$('.ap', d).map((i, n) => ({ order_id: this.inv[n].id, amount: r2(num(i.value)) })).filter(x => x.amount > 0);
    const applied = apply.reduce((t, x) => t + x.amount, 0);
    if (applied > f.amount + 0.001) return say('You applied more than the payment amount', 'err');
    const bad = apply.find(x => x.amount > num(this.inv.find(i => i.id === x.order_id).balance) + 0.001); if (bad) return say('An “Apply” amount is more than that invoice’s balance', 'err');
    if (!(await confirmBox(`Post $${money(f.amount)} ${f.method.toLowerCase()} from ${this.cust.name}?${f.amount - applied > 0.004 ? ` $${money(f.amount - applied)} stays as credit.` : ''}`, 'Post', 'Cancel'))) return;
    try {
      await API.rpc('record_payment', { p_customer: this.cust.id, p_amount: f.amount, p_method: f.method, p_reference: f.reference, p_apply: apply, p_paid_on: f.paid_on || today(), p_notes: f.notes });
      say(`Payment of $${money(f.amount)} posted`); await this.run(); await this.open(this.cust.id);
    } catch (e) { say(e.message, 'err'); }
  }
  printAging() {
    const ar = this.ar || []; const t = k => ar.reduce((s, a) => s + num(a[k]), 0);
    printDoc('A/R aging', `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>A/R AGING</h1><table class="meta"><tr><td>As of</td><td>${fdate(today())}</td></tr></table></div></div>
      <table class="lines"><thead><tr><th>Cust</th><th>Name</th><th>Phone</th><th class="r">Current</th><th class="r">1–30</th><th class="r">31–60</th><th class="r">61–90</th><th class="r">90+</th><th class="r">Total</th></tr></thead>
      <tbody>${ar.map(a => `<tr><td>${esc(a.cust_no)}</td><td>${esc(a.name)}${a.credit_hold ? ' (HOLD)' : ''}</td><td>${esc(a.phone1)}</td><td class="r">${money(a.current_due)}</td><td class="r">${money(a.days_1_30)}</td><td class="r">${money(a.days_31_60)}</td><td class="r">${money(a.days_61_90)}</td><td class="r">${money(a.over_90)}</td><td class="r"><b>${money(a.total_due)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3"><b>Total</b></td>${['current_due', 'days_1_30', 'days_31_60', 'days_61_90', 'over_90', 'total_due'].map(k => `<td class="r"><b>${money(t(k))}</b></td>`).join('')}</tr></tfoot></table></div>`);
  }
}

/* ======================= Reports ======================= */
class ReportScreen {
  title = 'Reports';
  keys() { return [{ k: 'F1', l: 'Help', run: () => helpBox() }, { k: 'F5', l: 'Run', run: () => this.run() }, { k: 'F6', l: 'Print', run: () => this.print() }, { k: 'F4', l: 'Reorder list', run: () => App.go(new ReorderScreen()) }]; }
  mount(el) {
    this.el = el;
    const d = today();
    el.innerHTML = `<div class="list-head grid g6">${fieldsHTML([{ k: 'from', l: 'From', t: 'date' }, { k: 'to', l: 'To', t: 'date' }], { from: d.slice(0, 8) + '01', to: d })}
      <div class="seg" style="grid-column: span 4; align-self: end">${[['This month', 0], ['Last month', 1], ['Year to date', 2]].map(([l, v]) => `<button data-p="${v}">${l}</button>`).join('')}</div></div><div class="report"></div>`;
    $$('[data-p]', el).forEach(b => b.onclick = () => {
      const n = new Date(), y = n.getFullYear(), m = n.getMonth(), iso = x => { x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
      const [f, t] = b.dataset.p === '0' ? [new Date(y, m, 1), new Date()] : b.dataset.p === '1' ? [new Date(y, m - 1, 1), new Date(y, m, 0)] : [new Date(y, 0, 1), new Date()];
      $('[data-k=from]', el).value = iso(f); $('[data-k=to]', el).value = iso(t); this.run();
    });
    $('[data-k=to]', el)._enter = () => this.run();
    this.run();
  }
  async run() {
    const f = readForm($('.list-head', this.el));
    try {
      const [s, iv] = await Promise.all([API.rpc('sales_summary', { p_from: f.from, p_to: f.to }), API.rpc('inventory_value')]);
      const T = s.totals, mg = num(T.sales) ? num(T.profit) / num(T.sales) * 100 : 0;
      const tbl = (cols, rows) => `<table class="tbl"><thead><tr>${cols.map(c => `<th class="${c.cls || ''}">${c.l}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td class="${c.cls || ''}">${c.f(r)}</td>`).join('')}</tr>`).join('') || '<tr><td class="empty" colspan="9">No sales in this period</td></tr>'}</tbody></table>`;
      const m = r => num(r.sales) ? pct(num(r.profit) / num(r.sales) * 100) : '';
      this.html = `<div class="kpis"><div><small>Sales</small><b>$${money(T.sales)}</b></div><div><small>Gross profit</small><b>$${money(T.profit)}</b></div><div><small>Margin</small><b>${pct(mg)}</b></div>
        <div><small>Invoices</small><b>${T.invoices}</b></div><div><small>Sales tax collected</small><b>$${money(T.tax)}</b></div><div><small>Inventory at cost</small><b>$${money(iv.total)}</b></div></div>
        <div class="rep-cols"><section><h3>Top customers</h3>${tbl([{ l: 'Cust', f: r => esc(r.cust_no) }, { l: 'Name', f: r => esc(r.name) }, { l: 'Sales', cls: 'num', f: r => money(r.sales) }, { l: 'Margin', cls: 'num', f: m }], s.by_customer)}</section>
        <section><h3>Top items</h3>${tbl([{ l: 'Item', f: r => esc(r.item_no) }, { l: 'Description', f: r => esc(r.description) }, { l: 'Qty', cls: 'num', f: r => qty(r.qty) }, { l: 'Sales', cls: 'num', f: r => money(r.sales) }, { l: 'Margin', cls: 'num', f: m }], s.by_item)}</section>
        <section><h3>By salesperson</h3>${tbl([{ l: 'Sales rep', f: r => esc(r.salesperson) }, { l: 'Sales', cls: 'num', f: r => money(r.sales) }, { l: 'Margin', cls: 'num', f: m }], s.by_salesperson)}
        <h3>Inventory by category</h3>${tbl([{ l: 'Category', f: r => esc(r.category) }, { l: 'Items', cls: 'num', f: r => r.items }, { l: 'Value at cost', cls: 'num', f: r => money(r.value) }], iv.by_category)}</section></div>`;
      $('.report', this.el).innerHTML = this.html; this.range = f;
    } catch (e) { say(e.message, 'err'); }
  }
  print() { if (this.html) printDoc('Sales report', `<div class="page"><div class="top">${companyBlock()}<div class="doc-title"><h1>SALES REPORT</h1><table class="meta"><tr><td>From</td><td>${fdate(this.range.from)}</td></tr><tr><td>To</td><td>${fdate(this.range.to)}</td></tr></table></div></div>${this.html.replace(/class="tbl"/g, 'class="lines"')}</div>`); }
}

/* ======================= Setup ======================= */
const LOOKUPS = [
  { t: 'warehouses', l: 'Warehouses', cols: [{ k: 'code', l: 'Code' }, { k: 'name', l: 'Name' }, { l: 'Active', f: r => r.active ? 'Yes' : 'No' }],
    defs: [{ k: 'code', l: 'Code', up: true }, { k: 'name', l: 'Name', w: 2 }, { k: 'active', l: 'Active', t: 'chk' }], blank: { active: true } },
  { t: 'salespeople', l: 'Salespeople', cols: [{ k: 'code', l: 'Code' }, { k: 'name', l: 'Name' }, { l: 'Commission', cls: 'num', f: r => pct(r.commission_pct) }],
    defs: [{ k: 'code', l: 'Code', up: true }, { k: 'name', l: 'Name', w: 2 }, { k: 'commission_pct', l: 'Commission %', t: 'num' }, { k: 'active', l: 'Active', t: 'chk' }], blank: { active: true } },
  { t: 'terms', l: 'Terms', cols: [{ k: 'code', l: 'Code' }, { k: 'description', l: 'Description' }, { l: 'Days', cls: 'num', f: r => r.days }, { l: 'Discount', f: r => num(r.discount_pct) ? `${r.discount_pct}% in ${r.discount_days} days` : '' }],
    defs: [{ k: 'code', l: 'Code', up: true }, { k: 'description', l: 'Description', w: 3 }, { k: 'days', l: 'Due in (days)', t: 'num' }, { k: 'discount_pct', l: 'Discount %', t: 'num' }, { k: 'discount_days', l: 'If paid within (days)', t: 'num' }], blank: { days: 30, discount_pct: 0, discount_days: 0 } },
  { t: 'ship_via', l: 'Ship via', cols: [{ k: 'code', l: 'Code' }, { k: 'description', l: 'Description' }], defs: [{ k: 'code', l: 'Code', up: true }, { k: 'description', l: 'Description', w: 3 }], blank: {} },
  { t: 'routes', l: 'Routes', cols: [{ k: 'code', l: 'Code' }, { k: 'name', l: 'Name' }, { k: 'driver', l: 'Driver' }, { l: 'Days', f: r => esc((r.days || []).join(' ')) }],
    defs: [{ k: 'code', l: 'Code', up: true }, { k: 'name', l: 'Name', w: 2 }, { k: 'driver', l: 'Driver' }, { k: 'days', l: 'Days (e.g. MON THU)', w: 2, up: true }, { k: 'active', l: 'Active', t: 'chk' }],
    blank: { active: true }, toForm: r => ({ ...r, days: (r.days || []).join(' ') }), fromForm: f => ({ ...f, days: f.days.split(/[\s,]+/).filter(Boolean) }) },
  { t: 'price_levels', l: 'Price levels', cols: [{ k: 'code', l: 'Level' }, { k: 'description', l: 'Description' }, { l: 'Formula', f: r => r.method === 'cost_plus' ? `Cost + ${r.pct}%` : `List − ${r.pct}%` }],
    defs: [{ k: 'code', l: 'Level', up: true }, { k: 'description', l: 'Description', w: 3 }, { k: 'method', l: 'Figure from', t: 'sel', o: [['list_less', 'List price less %'], ['cost_plus', 'Average cost plus %']], w: 2 }, { k: 'pct', l: 'Percent', t: 'num' }],
    blank: { method: 'list_less', pct: 0 } },
];
class SetupScreen {
  title = 'Setup'; tab = 0;
  keys() { return [{ k: 'F1', l: 'Help', run: () => helpBox([{ k: 'Alt+1…8', l: 'Switch sections' }, { k: 'Insert', l: 'Add' }, { k: 'Enter', l: 'Edit' }, { k: 'Ctrl+Delete', l: 'Delete' }]) },
    { k: 'F2', l: 'Save', run: () => this.saveCompany(), off: this.tab !== 0 }]; }
  mount(el) {
    this.el = el; const admin = App.me.role === 'admin';
    const tabs = ['Company', ...LOOKUPS.map(l => l.l), 'Staff'];
    el.innerHTML = `<div class="tabs">${tabs.map((t, i) => `<button data-tab="${i}" ${(!admin && (i === 0 || i === tabs.length - 1)) ? 'disabled' : ''}><kbd>Alt+${i + 1}</kbd> ${t}</button>`).join('')}</div><div class="tab-body"></div>`;
    $$('[data-tab]', el).forEach(b => b.onclick = () => this.show(+b.dataset.tab));
    this.show(admin ? 0 : 1);
  }
  firstFocus() { return $('.tab-body [data-k], .tab-body .keylist', this.el); }
  onKey(e, k) {
    const m = /^Alt\+(\d)$/.exec(k); if (m) { const b = $(`[data-tab="${+m[1] - 1}"]`, this.el); if (b && !b.disabled) this.show(+m[1] - 1); return true; }
    if (this.tlist && e.target.closest?.('.keylist')) {
      if (k === 'Insert') { this.edit(null); return true; }
      if (k === 'Ctrl+Delete') { this.del(this.tlist.current()); return true; }
    }
    return false;
  }
  async show(i) {
    this.tab = i; this.tlist = null; App.drawKeys();
    $$('[data-tab]', this.el).forEach(b => b.classList.toggle('on', +b.dataset.tab === i));
    const body = $('.tab-body', this.el);
    if (i === 0) {
      const s = App.settings;
      body.innerHTML = `<fieldset><legend>Company (prints on invoices, POs and statements)</legend><div class="grid g4 co-form">${fieldsHTML([
        { k: 'company_name', l: 'Company name', w: 2 }, { k: 'phone', l: 'Phone' }, { k: 'email', l: 'Email', t: 'email' },
        { k: 'address1', l: 'Address', w: 2 }, { k: 'address2', l: 'Address 2', w: 2 }, { k: 'city', l: 'City' }, { k: 'state', l: 'State', up: true }, { k: 'zip', l: 'Zip' },
        { k: 'default_tax_rate', l: 'Sales tax %', t: 'num' }, { k: 'default_warehouse', l: 'Main warehouse', t: 'sel', o: opts(App.lk.warehouses, 'code', w => `${w.code} — ${w.name}`, null) },
        { k: 'allow_negative_stock', l: 'Allow selling below zero stock', t: 'chk' }, { k: 'invoice_footer', l: 'Invoice footer', w: 2 }], { ...s, default_tax_rate: +(s.default_tax_rate * 100).toFixed(4) })}</div></fieldset>`;
      const last = $$('[data-k]', body).pop(); if (last) last._enter = () => this.saveCompany();
      $('[data-k]', body)?.focus();
    } else if (i === LOOKUPS.length + 1) {
      const rows = await guard(API.rpc('list_staff'));
      body.innerHTML = `<p class="tab-hint">New people create their own login from the sign-in page, then show up here. Turn them on to give access. <kbd>Enter</kbd> edit</p><div class="tab-list"></div>`;
      this.tlist = new KeyList($('.tab-list', body), { cols: [{ k: 'initials', l: 'Oper' }, { k: 'full_name', l: 'Name' }, { k: 'email', l: 'Email' }, { k: 'role', l: 'Role' }, { l: 'Access', f: r => r.active ? '<span class="badge st-open">On</span>' : '<span class="badge st-void">Off</span>' }],
        onPick: async r => { const v = await formBox(`Staff — ${r.email}`, [{ k: 'initials', l: 'Initials', up: true }, { k: 'full_name', l: 'Name', w: 2 }, { k: 'role', l: 'Role', t: 'sel', o: [['staff', 'Staff'], ['warehouse', 'Warehouse'], ['driver', 'Driver'], ['admin', 'Admin']] }, { k: 'active', l: 'Access on', t: 'chk' }], r);
          if (v) { await guard(API.rpc('save_staff', { p_id: r.id, p_initials: v.initials, p_name: v.full_name, p_role: v.role, p_active: v.active }), 'Saved'); this.show(i); } } });
      this.tlist.set(rows); this.tlist.el.focus();
    } else {
      const L = LOOKUPS[i - 1];
      body.innerHTML = `<p class="tab-hint"><kbd>Insert</kbd> add · <kbd>Enter</kbd> edit · <kbd>Ctrl+Delete</kbd> delete</p><div class="tab-list"></div>`;
      this.tlist = new KeyList($('.tab-list', body), { cols: L.cols, onPick: r => this.edit(r), empty: 'None yet — press Insert to add one' });
      this.tlist.set(App.lk[L.t]); this.tlist.el.focus();
    }
  }
  async edit(r) {
    const L = LOOKUPS[this.tab - 1]; if (!L) return;
    const defs = L.defs.map(d => d.k === 'code' && r ? { ...d, ro: true } : d);
    const v = await formBox(r ? `${L.l}: ${r.code}` : `New — ${L.l}`, defs, r ? (L.toForm ? L.toForm(r) : r) : L.blank);
    if (!v) return;
    const row = L.fromForm ? L.fromForm(v) : v; if (r) row.code = r.code;
    if (!row.code) return say('Code is required', 'err');
    try { await API.rpc('save_record', { p_table: L.t, p_row: row }); await App.reloadLookups(); say('Saved'); this.show(this.tab); } catch (e) { say(e.message, 'err'); }
  }
  async del(r) {
    const L = LOOKUPS[this.tab - 1]; if (!L || !r) return;
    if (!(await confirmBox(`Delete ${r.code}?`))) return;
    try { await API.rpc('delete_record', { p_table: L.t, p_key: r.code }); await App.reloadLookups(); say('Deleted'); this.show(this.tab); }
    catch (e) { say(e.message.includes('foreign key') ? `${r.code} is in use — it can’t be deleted` : e.message, 'err'); }
  }
  async saveCompany() {
    if (this.tab !== 0) return;
    const f = readForm($('.co-form', this.el));
    try { await API.rpc('save_settings', { p: { ...f, default_tax_rate: f.default_tax_rate == null ? null : f.default_tax_rate / 100 } }); await App.reloadLookups(); say('Company settings saved'); }
    catch (e) { say(e.message, 'err'); }
  }
}
