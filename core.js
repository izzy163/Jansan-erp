/* Jan/San ERP — core: data access, keyboard handling, shared UI pieces */
'use strict';

/* ---------- small helpers ---------- */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(/[$,\s]/g, '')); return isFinite(n) ? n : 0; };
const money = v => (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = v => { const n = Number(v) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''); };
const pct = v => (v == null ? '' : (Number(v) || 0).toFixed(1) + '%');
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fdate = iso => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${m}/${d}/${y.slice(2)}`; };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const STATUS_LABEL = { quote: 'Quote', open: 'Open', picking: 'Picking', shipped: 'Shipped', invoiced: 'Invoiced', void: 'Void',
  draft: 'Draft', partial: 'Partial', received: 'Received', closed: 'Closed' };
const badge = s => `<span class="badge st-${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;

/* ---------- Supabase access (plain fetch, no library) ---------- */
const API = {
  url: (window.ERP_CONFIG?.SUPABASE_URL || '').replace(/\/$/, ''),
  key: window.ERP_CONFIG?.SUPABASE_ANON_KEY || '',
  session: null,

  load() {
    try { this.session = JSON.parse(localStorage.getItem('erp.session') || 'null'); } catch { this.session = null; }
  },
  save(s) {
    this.session = s ? { access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), email: s.user?.email || s.email } : null;
    try { s ? localStorage.setItem('erp.session', JSON.stringify(this.session)) : localStorage.removeItem('erp.session'); } catch {}
  },
  async auth(path, body) {
    const r = await fetch(`${this.url}/auth/v1/${path}`, {
      method: 'POST', headers: { apikey: this.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || 'Sign-in failed');
    return j;
  },
  async signIn(email, password) { this.save(await this.auth('token?grant_type=password', { email, password })); },
  async signUp(email, password, full_name) {
    const j = await this.auth('signup', { email, password, data: { full_name } });
    if (j.access_token) this.save(j);
    return !!j.access_token;
  },
  async refresh() {
    if (!this.session?.refresh_token) throw new Error('Signed out');
    this.save(await this.auth('token?grant_type=refresh_token', { refresh_token: this.session.refresh_token }));
  },
  async signOut() {
    try { await fetch(`${this.url}/auth/v1/logout`, { method: 'POST', headers: { apikey: this.key, Authorization: `Bearer ${this.session?.access_token}` } }); } catch {}
    this.save(null);
  },
  async rpc(fn, args = {}, retried = false) {
    if (this.session && this.session.expires_at - 60 < Date.now() / 1000) { try { await this.refresh(); } catch { this.save(null); } }
    if (!this.session) { App.signedOut(); throw new Error('Please sign in again'); }
    const r = await fetch(`${this.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: this.key, Authorization: `Bearer ${this.session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args) });
    if (r.status === 401 && !retried) { await this.refresh().catch(() => this.save(null)); return this.rpc(fn, args, true); }
    const text = await r.text();
    const j = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error(j?.message || `Error ${r.status}`);
    return j;
  }
};

/* ---------- key names ---------- */
function keyName(e) {
  let k = e.key;
  if (k === 'Escape') k = 'Esc';
  if (k === ' ') k = 'Space';
  if (k.length === 1) k = k.toUpperCase();
  const mods = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && k.length > 1 ? 'Shift+' : '');
  return mods + k;
}

/* ---------- status line ---------- */
let statusTimer;
function say(msg, kind = 'ok') {
  const el = $('#status');
  el.textContent = msg; el.className = 'status ' + kind;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.textContent = ''; el.className = 'status'; }, kind === 'err' ? 9000 : 4000);
}
async function guard(promise, okMsg) {
  try { const v = await promise; if (okMsg) say(okMsg); return v; }
  catch (e) { say(e.message, 'err'); throw e; }
}

/* ---------- form fields ----------
   def: {k, l(label), t: text|num|money|date|sel|chk|area|email|tel, o: [[value,label]], w: grid span, ro, ph, up(uppercase)} */
function fieldHTML(d, v) {
  const id = 'f_' + d.k + '_' + Math.random().toString(36).slice(2, 7);
  const common = `id="${id}" data-k="${esc(d.k)}" data-t="${d.t || 'text'}" ${d.ro ? 'disabled' : ''} ${d.ph ? `placeholder="${esc(d.ph)}"` : ''}`;
  let input;
  if (d.t === 'sel') {
    input = `<select ${common}>${(d.o || []).map(([ov, ol]) => `<option value="${esc(ov)}" ${String(ov) === String(v ?? '') ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select>`;
  } else if (d.t === 'chk') {
    input = `<label class="chk"><input type="checkbox" ${common} ${v ? 'checked' : ''}><span>${esc(d.cl || 'Yes')}</span></label>`;
  } else if (d.t === 'area') {
    input = `<textarea ${common} rows="${d.rows || 2}">${esc(v)}</textarea>`;
  } else {
    const type = d.t === 'date' ? 'date' : d.t === 'email' ? 'email' : 'text';
    const mode = (d.t === 'num' || d.t === 'money') ? 'inputmode="decimal"' : '';
    const val = d.t === 'money' && v != null && v !== '' ? Number(v).toFixed(2) : (v ?? '');
    input = `<input type="${type}" ${mode} ${common} value="${esc(val)}" ${d.up ? 'data-up="1"' : ''} autocomplete="off" spellcheck="false">`;
  }
  return `<div class="fld ${d.t === 'chk' ? 'fld-chk' : ''}" style="grid-column: span ${d.w || 1}"><label for="${id}">${esc(d.l)}</label>${input}</div>`;
}
const fieldsHTML = (defs, data = {}) => defs.map(d => fieldHTML(d, data[d.k])).join('');
function readForm(el) {
  const o = {};
  $$('[data-k]', el).forEach(i => {
    const t = i.dataset.t;
    if (t === 'chk') o[i.dataset.k] = i.checked;
    else if (t === 'num' || t === 'money') o[i.dataset.k] = i.value.trim() === '' ? null : num(i.value);
    else o[i.dataset.k] = i.dataset.up ? i.value.trim().toUpperCase() : i.value.trim();
  });
  return o;
}
const opts = (rows, key = 'code', label = r => `${r.code} — ${r.name || r.description}`, blank = '') =>
  [...(blank !== null ? [['', blank]] : []), ...rows.map(r => [r[key], label(r)])];

/* ---------- moving with Enter ---------- */
function focusables(scope) {
  return $$('input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [data-stop]', scope)
    .filter(e => e.offsetParent !== null && !e.closest('[hidden]'));
}
function focusNext(from, dir = 1) {
  const scope = from.closest('.modal-box') || $('#main');
  const list = focusables(scope);
  const i = list.indexOf(from);
  const n = list[i + dir];
  if (n) { n.focus(); n.select?.(); return true; }
  return false;
}

/* ---------- modals ---------- */
const Modals = [];
function modal({ title, html, wide, onMount, keys = [] }) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `<div class="modal-box ${wide ? 'wide' : ''}" role="dialog" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2><span class="hint">Esc to close</span></div>
      <div class="modal-body">${html}</div>
      ${keys.length ? `<div class="modal-keys">${keys.map(k => `<button type="button" data-key="${esc(k.k)}"><kbd>${esc(k.k)}</kbd> ${esc(k.l)}</button>`).join('')}</div>` : ''}
    </div>`;
    const prevFocus = document.activeElement;
    document.body.appendChild(wrap);
    const ctx = {
      el: wrap, keys,
      close(v) { wrap.remove(); Modals.splice(Modals.indexOf(ctx), 1); prevFocus?.focus?.(); resolve(v); }
    };
    Modals.push(ctx);
    $$('[data-key]', wrap).forEach(b => b.onclick = () => keys.find(k => k.k === b.dataset.key)?.run(ctx));
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) ctx.close(null); });
    onMount?.(ctx);
    if (!wrap.contains(document.activeElement)) (focusables(wrap)[0] || $('.modal-box', wrap)).focus?.();
  });
}

function confirmBox(message, yes = 'Yes', no = 'No') {
  return modal({ title: 'Please confirm', html: `<p class="confirm-msg">${esc(message)}</p>
      <div class="btn-row"><button class="btn primary" data-yes>${esc(yes)} <kbd>Y</kbd></button><button class="btn" data-no>${esc(no)} <kbd>N</kbd></button></div>`,
    onMount: ctx => {
      $('[data-yes]', ctx.el).onclick = () => ctx.close(true);
      $('[data-no]', ctx.el).onclick = () => ctx.close(false);
      ctx.onKey = (e, k) => { if (k === 'Y' || k === 'Enter') { ctx.close(true); return true; } if (k === 'N') { ctx.close(false); return true; } };
      $('[data-yes]', ctx.el).focus();
    } });
}

/* A small form in a modal. Enter on the last field (or F2) submits. */
function formBox(title, defs, data = {}, okLabel = 'Save') {
  return modal({ title, html: `<form class="grid g4" onsubmit="return false">${fieldsHTML(defs, data)}</form>
      <div class="btn-row"><button class="btn primary" data-ok>${esc(okLabel)} <kbd>F2</kbd></button><button class="btn" data-no>Cancel <kbd>Esc</kbd></button></div>`,
    onMount: ctx => {
      const submit = () => ctx.close(readForm($('form', ctx.el)));
      $('[data-ok]', ctx.el).onclick = submit;
      $('[data-no]', ctx.el).onclick = () => ctx.close(null);
      ctx.onKey = (e, k) => {
        if (k === 'F2') { submit(); return true; }
        if (k === 'Enter' && e.target.matches('input,select') && !focusNext(e.target)) { submit(); return true; }
      };
    } });
}

/* Choose one row from a searchable list */
function picker({ title, search, cols, q = '', wide = true, emptyText = 'Nothing found' }) {
  return modal({ title, wide, html: `<input class="pick-q" placeholder="Type to search…" value="${esc(q)}" autocomplete="off" spellcheck="false">
      <div class="pick-list" tabindex="-1"></div>`,
    onMount: ctx => {
      const input = $('.pick-q', ctx.el), box = $('.pick-list', ctx.el);
      let rows = [], sel = 0, seq = 0;
      const draw = () => {
        box.innerHTML = rows.length ? `<table class="tbl"><thead><tr>${cols.map(c => `<th class="${c.cls || ''}">${esc(c.l)}</th>`).join('')}</tr></thead>
          <tbody>${rows.map((r, i) => `<tr data-i="${i}" class="${i === sel ? 'sel' : ''}">${cols.map(c => `<td class="${c.cls || ''}">${c.f ? c.f(r) : esc(r[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
          : `<p class="empty">${esc(emptyText)}</p>`;
        $('tr.sel', box)?.scrollIntoView({ block: 'nearest' });
        $$('tbody tr', box).forEach(tr => { tr.onclick = () => ctx.close(rows[+tr.dataset.i]); });
      };
      const run = async () => {
        const my = ++seq;
        try { const r = await search(input.value.trim()); if (my !== seq) return; rows = r || []; sel = 0; draw(); }
        catch (e) { box.innerHTML = `<p class="empty err">${esc(e.message)}</p>`; }
      };
      input.addEventListener('input', debounce(run, 180));
      ctx.onKey = (e, k) => {
        if (k === 'ArrowDown') { sel = Math.min(sel + 1, rows.length - 1); draw(); return true; }
        if (k === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); return true; }
        if (k === 'PageDown') { sel = Math.min(sel + 10, rows.length - 1); draw(); return true; }
        if (k === 'PageUp') { sel = Math.max(sel - 10, 0); draw(); return true; }
        if (k === 'Enter') { if (rows[sel]) ctx.close(rows[sel]); return true; }
      };
      input.focus(); input.select();
      run();
    } });
}

/* Search-as-you-type list under an input. Arrow keys move, Enter or a click picks, Esc closes.
   Returns { isOpen(), key(e, k) } — the screen passes its keystrokes to key() first. */
function autocomplete(input, { search, cols, onPick, min = 1, limit = 10 }) {
  const box = document.createElement('div');
  box.className = 'ac'; box.hidden = true; box.setAttribute('role', 'listbox');
  input.parentElement.style.position = 'relative';
  input.parentElement.appendChild(box);
  input.setAttribute('aria-autocomplete', 'list');
  let rows = [], sel = 0, seq = 0, open = false;
  const close = () => { open = false; box.hidden = true; };
  const draw = () => {
    if (!rows.length) { box.innerHTML = `<p class="ac-empty">No match — press Enter to search everything</p>`; }
    else box.innerHTML = `<table class="tbl"><tbody>${rows.map((r, i) => `<tr data-i="${i}" class="${i === sel ? 'sel' : ''}" role="option">${cols.map(c => `<td class="${c.cls || ''}">${c.f ? c.f(r) : esc(r[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    open = true; box.hidden = false;
    $('tr.sel', box)?.scrollIntoView({ block: 'nearest' });
  };
  const run = debounce(async () => {
    const q = input.value.trim(), my = ++seq;
    if (q.length < min) { close(); return; }
    try { const r = await search(q, limit); if (my !== seq || document.activeElement !== input) return; rows = r || []; sel = 0; draw(); }
    catch { close(); }
  }, 150);
  input.addEventListener('input', run);
  input.addEventListener('blur', () => setTimeout(close, 150));
  box.addEventListener('mousedown', e => {           // mousedown so it fires before the input loses focus
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    e.preventDefault(); const r = rows[+tr.dataset.i]; close(); onPick(r);
  });
  return {
    isOpen: () => open,
    close,
    key(e, k) {
      if (!open) { if (k === 'ArrowDown' && input.value.trim()) { run(); return true; } return false; }
      if (k === 'ArrowDown') { sel = Math.min(sel + 1, rows.length - 1); draw(); return true; }
      if (k === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); return true; }
      if (k === 'Esc') { close(); return true; }
      if (k === 'Enter' || k === 'Tab') { if (!rows.length) { close(); return false; } const r = rows[sel]; close(); onPick(r); return true; }
      return false;
    }
  };
}

/* Pick from a short menu with letter keys */
function menuBox(title, items) {
  return modal({ title, html: `<div class="menu">${items.map((it, i) => `<button class="menu-item" data-i="${i}" ${it.disabled ? 'disabled' : ''}>
      <kbd>${esc(it.k)}</kbd><span>${esc(it.l)}</span>${it.d ? `<small>${esc(it.d)}</small>` : ''}</button>`).join('')}</div>`,
    onMount: ctx => {
      $$('.menu-item', ctx.el).forEach(b => b.onclick = () => ctx.close(items[+b.dataset.i].v ?? items[+b.dataset.i].k));
      ctx.onKey = (e, k) => {
        const it = items.find(x => x.k.toUpperCase() === k && !x.disabled);
        if (it) { ctx.close(it.v ?? it.k); return true; }
        if (k === 'ArrowDown' || k === 'ArrowUp') { focusNext(document.activeElement, k === 'ArrowDown' ? 1 : -1); return true; }
      };
      $('.menu-item:not([disabled])', ctx.el)?.focus();
    } });
}

/* ---------- keyboard-driven list (used on list screens) ---------- */
class KeyList {
  constructor(el, { cols, onPick, onSel, empty = 'Nothing here yet', check = false }) {
    Object.assign(this, { el, cols, onPick, onSel, empty, check, rows: [], sel: 0, checked: new Set() });
    el.tabIndex = 0; el.classList.add('keylist');
    el.addEventListener('keydown', e => this.key(e));
    el.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      this.sel = +tr.dataset.i;
      if (e.target.matches('input[type=checkbox]')) { this.toggle(); return; }
      this.draw(); this.onSel?.(this.rows[this.sel]);
    });
    el.addEventListener('dblclick', e => { if (e.target.closest('tr[data-i]')) this.onPick?.(this.rows[this.sel]); });
  }
  set(rows) { this.rows = rows || []; this.sel = Math.min(this.sel, Math.max(this.rows.length - 1, 0)); this.checked = new Set([...this.checked].filter(i => i < this.rows.length)); this.draw(); this.onSel?.(this.rows[this.sel]); }
  current() { return this.rows[this.sel]; }
  picked() { return [...this.checked].sort((a, b) => a - b).map(i => this.rows[i]); }
  toggle() { this.checked.has(this.sel) ? this.checked.delete(this.sel) : this.checked.add(this.sel); this.draw(); }
  draw() {
    const c = this.check;
    this.el.innerHTML = this.rows.length ? `<table class="tbl"><thead><tr>${c ? '<th class="w-chk"></th>' : ''}${this.cols.map(x => `<th class="${x.cls || ''}">${esc(x.l)}</th>`).join('')}</tr></thead>
      <tbody>${this.rows.map((r, i) => `<tr data-i="${i}" class="${i === this.sel ? 'sel' : ''} ${r._cls || ''}">${c ? `<td class="w-chk"><input type="checkbox" tabindex="-1" ${this.checked.has(i) ? 'checked' : ''}></td>` : ''}${this.cols.map(x => `<td class="${x.cls || ''}">${x.f ? x.f(r) : esc(r[x.k])}</td>`).join('')}</tr>`).join('')}</tbody>
      ${this.foot ? `<tfoot>${this.foot}</tfoot>` : ''}</table>` : `<p class="empty">${esc(this.empty)}</p>`;
    $('tr.sel', this.el)?.scrollIntoView({ block: 'nearest' });
  }
  key(e) {
    const k = keyName(e); const n = this.rows.length; if (!n) return;
    const mv = d => { e.preventDefault(); this.sel = Math.max(0, Math.min(n - 1, this.sel + d)); this.draw(); this.onSel?.(this.rows[this.sel]); };
    if (k === 'ArrowDown') mv(1); else if (k === 'ArrowUp') mv(-1);
    else if (k === 'PageDown') mv(12); else if (k === 'PageUp') mv(-12);
    else if (k === 'Home') mv(-n); else if (k === 'End') mv(n);
    else if (k === 'Enter') { e.preventDefault(); this.onPick?.(this.rows[this.sel]); }
    else if (k === 'Space' && this.check) { e.preventDefault(); this.toggle(); }
    else if (k === 'Ctrl+A' && this.check) { e.preventDefault(); this.checked = this.checked.size === n ? new Set() : new Set(this.rows.map((_, i) => i)); this.draw(); }
  }
}

/* ---------- printing ---------- */
const PRINT_CSS = `
  @page { margin: 0.45in; }
  body { font: 11pt/1.35 Arial, Helvetica, sans-serif; color: #000; margin: 0; }
  h1 { font-size: 18pt; margin: 0; } h2 { font-size: 13pt; margin: 0 0 4px; }
  .top { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 14px; }
  .co small, .muted { color: #444; }
  .doc-title { text-align: right; } .doc-title h1 { letter-spacing: .5px; }
  .meta { border-collapse: collapse; margin-left: auto; } .meta td { padding: 1px 0 1px 12px; text-align: right; }
  .addr { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 10px 0 12px; }
  .addr div { border: 1px solid #000; padding: 6px 8px; min-height: 70px; }
  .addr b { display: block; font-size: 8.5pt; text-transform: uppercase; color: #333; margin-bottom: 2px; }
  .bar { display: grid; grid-template-columns: repeat(6, 1fr); border: 1px solid #000; margin-bottom: 10px; }
  .bar div { padding: 3px 6px; border-right: 1px solid #000; font-size: 9.5pt; } .bar div:last-child { border-right: 0; }
  .bar b { display: block; font-size: 7.5pt; text-transform: uppercase; color: #333; }
  table.lines { width: 100%; border-collapse: collapse; }
  table.lines th { border-bottom: 1.5px solid #000; text-align: left; font-size: 9pt; padding: 3px 4px; }
  table.lines td { border-bottom: 1px solid #ccc; padding: 3px 4px; vertical-align: top; }
  .r { text-align: right; } .c { text-align: center; } .big { font-size: 13pt; font-weight: bold; }
  .tot { margin-left: auto; margin-top: 8px; border-collapse: collapse; } .tot td { padding: 2px 0 2px 18px; text-align: right; }
  .tot tr:last-child td { border-top: 1.5px solid #000; font-weight: bold; font-size: 12pt; }
  .foot { margin-top: 18px; font-size: 9.5pt; } .sig { margin-top: 28px; display: grid; grid-template-columns: 2fr 1fr; gap: 30px; }
  .sig div { border-top: 1px solid #000; padding-top: 2px; font-size: 8.5pt; }
  .page { page-break-after: always; } .page:last-child { page-break-after: auto; }
  .box { border: 1px solid #000; width: 16px; height: 16px; display: inline-block; }
`;
function printDoc(title, body) {
  const w = window.open('', '_blank');
  if (!w) { say('Your browser blocked the print window — allow pop-ups for this site.', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head>
    <body>${body}<script>window.onload=function(){setTimeout(function(){window.print()},150)}<\/script></body></html>`);
  w.document.close();
}
function companyBlock() {
  const s = App.settings || {};
  return `<div class="co"><h1>${esc(s.company_name)}</h1><small>${esc(s.address1)} ${esc(s.address2)}<br>${esc([s.city, s.state].filter(Boolean).join(', '))} ${esc(s.zip)}<br>${esc(s.phone)} ${s.email ? '· ' + esc(s.email) : ''}</small></div>`;
}
const addrLines = (o, p, withName = true) => [withName ? o[p + 'name'] : '', o[p + 'addr1'], o[p + 'addr2'], [o[p + 'city'], o[p + 'state']].filter(Boolean).join(', ') + ' ' + (o[p + 'zip'] || '')]
  .filter(x => x && x.trim()).map(esc).join('<br>');

function orderDocHTML(o, kind = 'invoice') {
  const isInv = kind === 'invoice';
  const isPick = kind === 'pick';
  const title = isPick ? 'PICK TICKET' : isInv ? (o.status === 'invoiced' ? 'INVOICE' : 'ORDER') : 'PACKING SLIP';
  const lines = (o.lines || []).filter(l => !isPick || num(l.qty_ship) !== 0);
  return `<div class="page">
    <div class="top">${companyBlock()}<div class="doc-title"><h1>${title}</h1>
      <table class="meta"><tr><td>No.</td><td class="big">${esc(o.order_no)}</td></tr>
      <tr><td>Date</td><td>${fdate(o.invoice_date || o.order_date)}</td></tr>
      ${isInv && o.due_date ? `<tr><td>Due</td><td>${fdate(o.due_date)}</td></tr>` : ''}
      ${o.customer ? `<tr><td>Account</td><td>${esc(o.customer.cust_no)}</td></tr>` : ''}</table></div></div>
    <div class="addr"><div><b>Bill to</b>${addrLines(o, 'bill_')}${o.ap_contact ? `<br>Attn: ${esc(o.ap_contact)}` : ''}</div>
      <div><b>Ship to</b>${addrLines(o, 'ship_')}${o.receiving_contact ? `<br>Attn: ${esc(o.receiving_contact)}` : ''}</div></div>
    <div class="bar"><div><b>PO #</b>${esc(o.po_no) || '&nbsp;'}</div><div><b>Ordered by</b>${esc(o.ordered_by) || '&nbsp;'}</div>
      <div><b>Terms</b>${esc(o.terms) || '&nbsp;'}</div><div><b>Ship via</b>${esc(o.ship_via) || '&nbsp;'}</div>
      <div><b>Route</b>${esc(o.route) || '&nbsp;'}</div><div><b>Sales</b>${esc(o.salesperson) || '&nbsp;'}</div></div>
    <table class="lines"><thead><tr>${isPick ? '<th class="c">✓</th><th>Bin</th>' : ''}<th>Item</th><th>Description</th><th class="r">Ordered</th><th class="r">Ship</th><th class="r">B/O</th><th>UOM</th>
      ${isPick ? '' : '<th class="r">Price</th><th class="r">Amount</th>'}</tr></thead>
      <tbody>${lines.map(l => `<tr>${isPick ? `<td class="c"><span class="box"></span></td><td>${esc(l.bin || '')}</td>` : ''}<td>${esc(l.item_no)}</td><td>${esc(l.description)}</td>
        <td class="r">${qty(l.qty_ordered)}</td><td class="r">${qty(l.qty_ship)}</td><td class="r">${num(l.qty_ordered) > num(l.qty_ship) ? qty(num(l.qty_ordered) - num(l.qty_ship)) : ''}</td><td>${esc(l.uom)}</td>
        ${isPick ? '' : `<td class="r">${money(l.price)}</td><td class="r">${money(l.extended ?? num(l.qty_ship) * num(l.price))}</td>`}</tr>`).join('')}</tbody></table>
    ${isPick ? `<div class="sig"><div>Picked by</div><div>Cartons</div></div>` : `
    <table class="tot"><tr><td>Subtotal</td><td>${money(o.subtotal)}</td></tr><tr><td>Sales tax</td><td>${money(o.tax)}</td></tr>
      <tr><td>Freight</td><td>${money(o.freight)}</td></tr>${num(o.paid) ? `<tr><td>Paid</td><td>-${money(o.paid)}</td></tr>` : ''}
      <tr><td>${num(o.paid) ? 'Balance due' : 'Total'}</td><td>$${money(num(o.total) - num(o.paid))}</td></tr></table>
    <div class="foot">${esc(o.notes)}<br><span class="muted">${esc(App.settings?.invoice_footer)}</span></div>
    <div class="sig"><div>Received by (print &amp; sign)</div><div>Date</div></div>`}
  </div>`;
}

/* ---------- app shell ---------- */
const App = {
  stack: [], settings: null, me: null, lk: {},
  async start() {
    API.load();
    document.addEventListener('keydown', e => this.onKey(e), true);
    // Mouse side-button / browser Back: step back one screen instead of leaving the app
    try { history.replaceState({ erp: 'base' }, ''); history.pushState({ erp: 'app' }, ''); } catch {}
    window.addEventListener('popstate', () => {
      try { history.pushState({ erp: 'app' }, ''); } catch {}
      if ($('#app').hidden) return;
      const m = Modals[Modals.length - 1];
      if (m) m.close(null); else this.back();
    });
    $('#back-btn').onclick = () => { const m = Modals[Modals.length - 1]; m ? m.close(null) : this.back(); };
    $('#crumbs').addEventListener('click', e => { const b = e.target.closest('[data-depth]'); if (b) this.backTo(+b.dataset.depth); });
    setInterval(() => { const c = $('#clock'); if (c) c.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }, 15000);
    if (!API.url || !API.key) return this.renderSetupNeeded();
    if (API.session) { try { await this.boot(); return; } catch (e) { API.save(null); } }
    this.renderLogin();
  },
  async boot() {
    const b = await API.rpc('app_bootstrap');
    if (!b.me) throw new Error('No staff profile');
    this.me = b.me; this.settings = b.settings;
    this.lk = { warehouses: b.warehouses, salespeople: b.salespeople, terms: b.terms, ship_via: b.ship_via, routes: b.routes, price_levels: b.price_levels };
    if (!this.me.active) return this.renderInactive();
    $('#app').hidden = false; $('#login').hidden = true;
    $('#co-name').textContent = this.settings.company_name;
    $('#who').textContent = `${this.me.initials || ''} · ${this.me.full_name || API.session.email || ''}`;
    $('#today').textContent = fdate(today());
    $('#clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    this.stack = [];
    this.go(new MenuScreen());
  },
  async reloadLookups() {
    const b = await API.rpc('app_bootstrap');
    this.settings = b.settings;
    this.lk = { warehouses: b.warehouses, salespeople: b.salespeople, terms: b.terms, ship_via: b.ship_via, routes: b.routes, price_levels: b.price_levels };
    $('#co-name').textContent = this.settings.company_name;
  },
  signedOut() { if (!$('#login').hidden) return; this.stack = []; this.renderLogin('You were signed out. Please sign in again.'); },

  /* screens */
  cur() { return this.stack[this.stack.length - 1]; },
  go(screen) { this.cur()?.leave?.(); this.stack.push(screen); this.show(true); },
  async back() {
    const c = this.cur();
    if (this.stack.length <= 1) return;
    if (c.canLeave && !(await c.canLeave())) return;
    c.leave?.(); this.stack.pop(); this.show(false);
  },
  // Go back to a given level (0 = main menu), asking only the screen you're on about unsaved work
  async backTo(depth) {
    while (this.stack.length > depth + 1) {
      const c = this.cur();
      if (c.canLeave && !(await c.canLeave())) return;
      c.leave?.(); this.stack.pop();
    }
    this.show(false);
  },
  home() { while (this.stack.length > 1) { this.cur().leave?.(); this.stack.pop(); } this.show(false); },
  show(fresh) {
    const s = this.cur(), main = $('#main');
    const last = this.stack.length - 1;
    $('#crumbs').innerHTML = this.stack.map((x, i) => i < last
      ? `<button type="button" data-depth="${i}" title="Go back to ${esc(x.title)}">${esc(x.title)}</button>`
      : `<span>${esc(x.title)}</span>`).join('<i>›</i>');
    $('#back-btn').hidden = last === 0;
    document.title = `${s.title} · ${this.settings?.company_name || 'ERP'}`;
    if (fresh || !s.el) { s.el = document.createElement('section'); s.el.className = 'screen'; s.mount(s.el); }
    main.replaceChildren(s.el);
    if (!fresh) s.onShow?.();
    this.drawKeys();
    if (!main.contains(document.activeElement)) (s.firstFocus?.() || focusables(main)[0])?.focus();
  },
  drawKeys() {
    const s = this.cur(); const keys = (s.keys?.() || []).filter(k => !k.hide);
    const all = this.stack.length > 1 ? [...keys, { k: 'Esc', l: 'Back', run: () => this.back() }] : keys;
    $('#keys').innerHTML = all.map(k => `<button type="button" data-key="${esc(k.k)}" ${k.off ? 'disabled' : ''}><kbd>${esc(k.k)}</kbd><span>${esc(k.l)}</span></button>`).join('');
    $$('#keys button').forEach(b => b.onclick = () => all.find(k => k.k === b.dataset.key)?.run());
  },
  onKey(e) {
    const k = keyName(e);
    if (/^F([1-9]|10)$/.test(e.key)) e.preventDefault();   // stop browser F-key actions (help, find, refresh…)
    const m = Modals[Modals.length - 1];
    if (m) {
      if (k === 'Esc') { e.preventDefault(); m.close(null); return; }
      if (m.onKey?.(e, k)) { e.preventDefault(); e.stopPropagation(); return; }
      const mk = m.keys.find(x => x.k === k);
      if (mk) { e.preventDefault(); mk.run(m); return; }
      if (k === 'Enter' && e.target.matches('input:not([type=checkbox]),select') && !e.target.closest('.pick-q')) { e.preventDefault(); focusNext(e.target); }
      return;
    }
    const s = this.cur(); if (!s || $('#app').hidden) return;
    if (s.onKey?.(e, k)) { e.preventDefault(); e.stopPropagation(); return; }
    const sk = (s.keys?.() || []).find(x => x.k === k && !x.off);
    if (sk) { e.preventDefault(); e.stopPropagation(); sk.run(); return; }
    if (k === 'Esc') { e.preventDefault(); this.back(); return; }
    if (k === 'Enter' && e.target.matches('input:not([type=checkbox]),select') && e.target.closest('#main')) {
      e.preventDefault();
      if (e.target._enter) { e.target._enter(e); return; }
      focusNext(e.target);
    }
    if (k === 'Shift+Enter' && e.target.closest('#main')) { e.preventDefault(); focusNext(e.target, -1); }
  },

  /* login */
  renderLogin(note = '') {
    $('#app').hidden = true; const l = $('#login'); l.hidden = false;
    l.innerHTML = `<form class="login-box" onsubmit="return false">
      <h1>${esc(window.ERP_CONFIG?.APP_NAME || 'Distribution ERP')}</h1>
      <p class="muted">${note ? esc(note) : 'Sign in to continue'}</p>
      <div class="fld"><label for="li-email">Email</label><input id="li-email" type="email" autocomplete="username" required></div>
      <div class="fld"><label for="li-pw">Password</label><input id="li-pw" type="password" autocomplete="current-password" required></div>
      <div class="fld" id="li-name-row" hidden><label for="li-name">Your full name</label><input id="li-name" autocomplete="name"></div>
      <button class="btn primary" id="li-go">Sign in</button>
      <button class="link" type="button" id="li-toggle">New here? Create an account</button>
      <p class="login-msg" id="li-msg" role="status"></p></form>`;
    let signup = false;
    const msg = t => $('#li-msg').textContent = t;
    $('#li-toggle').onclick = () => {
      signup = !signup; $('#li-name-row').hidden = !signup;
      $('#li-go').textContent = signup ? 'Create account' : 'Sign in';
      $('#li-toggle').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account';
    };
    $('#li-go').onclick = async () => {
      const email = $('#li-email').value.trim(), pw = $('#li-pw').value;
      if (!email || !pw) return msg('Enter your email and password.');
      msg(signup ? 'Creating account…' : 'Signing in…');
      try {
        if (signup) {
          const ok = await API.signUp(email, pw, $('#li-name').value.trim());
          if (!ok) return msg('Check your email to confirm your account, then sign in.');
        } else await API.signIn(email, pw);
        await this.boot();
      } catch (e) { msg(e.message); }
    };
    $('#li-email').focus();
  },
  renderInactive() {
    $('#app').hidden = true; const l = $('#login'); l.hidden = false;
    l.innerHTML = `<div class="login-box"><h1>Almost there</h1><p>Your account is set up. An admin needs to turn on your access in <b>Setup → Staff</b>.</p>
      <button class="btn" id="li-out">Sign out</button> <button class="btn primary" id="li-retry">Check again</button></div>`;
    $('#li-out').onclick = async () => { await API.signOut(); this.renderLogin(); };
    $('#li-retry').onclick = () => this.boot().catch(e => say(e.message, 'err'));
  },
  renderSetupNeeded() {
    $('#app').hidden = true; const l = $('#login'); l.hidden = false;
    l.innerHTML = `<div class="login-box"><h1>One setup step left</h1><p>Open <code>config.js</code> and paste in your Supabase project URL and anon key.</p></div>`;
  }
};

/* ---------- main menu ---------- */
class MenuScreen {
  title = 'Main menu';
  items = [
    { k: '1', l: 'Order entry', d: 'New orders, quotes, invoices', go: () => new OrderScreen() },
    { k: '2', l: 'Find orders', d: 'Open, picking, shipped, history', go: () => new OrderListScreen() },
    { k: '3', l: 'Customers', d: 'Accounts, ship-tos, contract prices', go: () => new CustomerScreen() },
    { k: '4', l: 'Items & stock', d: 'Catalog, prices, counts, transfers', go: () => new ItemScreen() },
    { k: '5', l: 'Purchase orders', d: 'Buy from vendors, reorder list', go: () => new POListScreen() },
    { k: '6', l: 'Receiving', d: 'Receive a PO into stock', go: () => new ReceiveScreen() },
    { k: '7', l: 'Deliveries', d: 'Routes, pick lists, ship & invoice', go: () => new DeliveryScreen() },
    { k: '8', l: 'Payments & A/R', d: 'Take payments, aging, statements', go: () => new ARScreen() },
    { k: '9', l: 'Reports', d: 'Sales, profit, inventory value', go: () => new ReportScreen() },
    { k: 'V', l: 'Vendors', d: 'Suppliers you buy from', go: () => new VendorScreen() },
    { k: '0', l: 'Setup', d: 'Company, codes, routes, staff', go: () => new SetupScreen() },
  ];
  keys() {
    return [{ k: 'F1', l: 'Help', run: () => helpBox() }, { k: 'Alt+X', l: 'Sign out', run: async () => { if (await confirmBox('Sign out?')) { await API.signOut(); App.renderLogin(); } } }];
  }
  mount(el) {
    el.innerHTML = `<div class="menu-screen"><div class="menu-grid">${this.items.map(i => `<button class="tile" data-k="${i.k}"><kbd>${i.k}</kbd><b>${esc(i.l)}</b><small>${esc(i.d)}</small></button>`).join('')}</div>
      <aside class="glance" id="glance"><h3>At a glance</h3><p class="muted">Loading…</p></aside></div>`;
    $$('.tile', el).forEach(b => b.onclick = () => App.go(this.items.find(i => i.k === b.dataset.k).go()));
    this.glance();
  }
  onShow() { this.glance(); }
  async glance() {
    try {
      const [open, ar, re] = await Promise.all([API.rpc('find_orders', { p_q: '', p_status: '', p_limit: 500 }), API.rpc('ar_report'), API.rpc('reorder_suggestions')]);
      const by = s => open.filter(o => o.status === s).length;
      const past = ar.reduce((t, a) => t + num(a.days_1_30) + num(a.days_31_60) + num(a.days_61_90) + num(a.over_90), 0);
      $('#glance', this.el).innerHTML = `<h3>At a glance</h3><dl>
        <dt>Open orders</dt><dd>${by('open')}</dd><dt>Being picked</dt><dd>${by('picking')}</dd>
        <dt>Shipped, not invoiced</dt><dd>${by('shipped')}</dd><dt>Quotes</dt><dd>${by('quote')}</dd>
        <dt>Owed to us</dt><dd>$${money(ar.reduce((t, a) => t + num(a.total_due), 0))}</dd>
        <dt>Past due</dt><dd class="${past > 0 ? 'warn' : ''}">$${money(past)}</dd>
        <dt>Items to reorder</dt><dd class="${re.length ? 'warn' : ''}">${re.length}</dd></dl>`;
    } catch (e) { $('#glance', this.el).innerHTML = `<h3>At a glance</h3><p class="err">${esc(e.message)}</p>`; }
  }
  onKey(e, k) {
    if (e.target.matches('input,textarea')) return false;
    const it = this.items.find(i => i.k === k);
    if (it) { App.go(it.go()); return true; }
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(k) && e.target.matches('.tile')) {
      const t = $$('.tile', this.el), i = t.indexOf(e.target), cols = getComputedStyle($('.menu-grid', this.el)).gridTemplateColumns.split(' ').length;
      const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[k];
      t[Math.max(0, Math.min(t.length - 1, i + d))].focus(); return true;
    }
  }
}

function helpBox(extra = []) {
  const s = App.cur(); const keys = [...(s.keys?.() || []), ...extra];
  return modal({ title: `Keys — ${s.title}`, html: `<table class="tbl help">${keys.map(k => `<tr><td><kbd>${esc(k.k)}</kbd></td><td>${esc(k.help || k.l)}</td></tr>`).join('')}
    <tr><td><kbd>Enter</kbd></td><td>Next field</td></tr><tr><td><kbd>Shift+Enter</kbd></td><td>Previous field</td></tr>
    <tr><td><kbd>Esc</kbd></td><td>Back / close</td></tr></table>` });
}

window.addEventListener('DOMContentLoaded', () => App.start());
