// ==UserScript==
// @name         SYGAP Ticket Picker
// @namespace    sygap-ticket-picker
// @version      0.5.4
// @description  Auto pick tiket ASSIGNED (INC / REQ / TAS) dengan PIC round-robin per shift
// @match        https://sygap.telkom.co.id/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =====================================================================
   * KONFIGURASI TEKS / LABEL
   * Kalau label di web beda, cukup ubah di sini.
   * ===================================================================== */
  const VERSION = '0.5.4';
  const CFG = {
    tickMs: 2000,              // seberapa sering script "berpikir"
    ticketTimeoutMs: 120000,   // maksimal waktu proses 1 tiket
    maxAttempts: 2,            // gagal 2x -> tiket ditandai FAILED + alarm
    listMarker: 'input[placeholder*="Parent Request ID"]', // penanda halaman list utama
    // ID <select> langsung (paling cepat & pasti). Kalau kosong / tidak ketemu, script cari lewat label.
    ids: {
      reqPic: 'id_coordinator',   // REQ: Request Coordinator
      incPic: '',                 // INC: Solver       (isi setelah dicek lewat Inspect)
      taskPic: '',                // TAS: Assign To    (isi setelah dicek lewat Inspect)
    },
    labels: {
      incPic: ['Solver'],
      reqPic: ['Request Coordinator'],
      incNote: ['Work Progress Note'],
      taskPic: ['Assign To'],
      taskStatus: ['Status'],
    },
    text: {
      taskModalTitle: 'Task Info',
      incWipModal: /work progress note/i,
      incWipButton: /^work progress$/i,
      reqNextButton: /^next (stage|page)$/i,
      taskSubmit: /^submit$/i,
      taskStatusValue: 'Work In Progress',
      confirmYes: /^(yes|ya|ok)$/i,
    },
  };

  /* =====================================================================
   * STORAGE
   * ===================================================================== */
  const DEFAULT_SETTINGS = {
    enabled: false,
    mode: 'dry',          // 'dry' = isi form tapi tidak klik tombol final, 'auto' = full
    refreshSec: 30,
    refreshMode: 'reload', // 'reload' = reload halaman (F5), 'search' = reload data tabel saja
    notesText: 'wip',
    collapsed: false,
    preset: 'Shift Malam',
    // daftar anggota tim (format: NIK - Nama). Bisa diubah lewat panel "Kelola anggota tim"
    membersVersion: 3,
    // daftar anggota tim (format: NIK - Nama). Bisa diubah lewat panel "Kelola anggota tim"
    members: {
      l1: [
        '40010531 - RAKANNANDA ERDY SUPRAPTO',
        '40020377 - SUSHILO PRASETYO',
        '40020381 - AKMAL FAUZAN RESTU AGUNG',
        '40010534 - BENEDICTUS CAHYO KUNCORO',
        '40020375 - WENI SEPRIANI',
        '40020452 - SYAFA FITRANANDA',
        '40030331 - RAJENDRA ARTANTO WIRYAWAN S.',
        '20015096 - FAUZIAH REZA OKTAVIYANI',
      ],
      l2: [
        '40020459 - RIYAN WAHYU PRASETYO',
        '40020505 - ERIK DITO TAMPUBOLON',
        '40020504 - NADRA MEISHA PUTRI',
      ],
    },
    presets: {
      'Shift Pagi': { l1: [], l2: [] },
      'Shift Siang': { l1: [], l2: [] },
      'Shift Malam': { l1: [], l2: [] },
    },
  };
  let settings = Object.assign({}, DEFAULT_SETTINGS, GM_getValue('settings', {}));
  const saveSettings = () => GM_setValue('settings', settings);
  const SLOTS = { l1: 4, l2: 2 };
  if (!settings.reloadDefaultApplied) { settings.refreshMode = 'reload'; settings.reloadDefaultApplied = true; }
  // migrasi: pastikan setiap preset punya slot L1 x4 dan L2 x2, dan nama lama masuk ke daftar anggota
  if (!settings.members || Array.isArray(settings.members) || (settings.membersVersion || 0) < 2) {
    settings.members = JSON.parse(JSON.stringify(DEFAULT_SETTINGS.members));
  } else if (settings.membersVersion < 3) {
    // v3: tambah anggota baru tanpa menghapus editan yang sudah ada
    for (const k of ['l1', 'l2']) {
      for (const m of DEFAULT_SETTINGS.members[k]) if (!settings.members[k].includes(m)) settings.members[k].push(m);
    }
  }
  settings.membersVersion = DEFAULT_SETTINGS.membersVersion;
  for (const name of Object.keys(settings.presets)) {
    const pr = settings.presets[name];
    for (const k of ['l1', 'l2']) {
      // buang nama yang tidak ada di daftar anggota grupnya
      const arr = (pr[k] || []).slice(0, SLOTS[k]).map((m) => (settings.members[k].includes(m) ? m : ''));
      while (arr.length < SLOTS[k]) arr.push('');
      pr[k] = arr;
    }
  }
  saveSettings();

  // state juga disimpan di sessionStorage (tersimpan instan & bertahan saat pindah halaman di tab yang sama),
  // karena GM_setValue kadang belum sempat tersimpan saat halaman langsung berpindah
  const getState = () => {
    const g = GM_getValue('state', { phase: 'idle', ts: 0 });
    let ss = null;
    try { ss = JSON.parse(sessionStorage.getItem('tp_state') || 'null'); } catch (e) { /* */ }
    return ss && (ss.ts || 0) > (g.ts || 0) ? ss : g;
  };
  const setState = (st) => {
    const v = Object.assign({}, st, { ts: Date.now() });
    GM_setValue('state', v);
    try { sessionStorage.setItem('tp_state', JSON.stringify(v)); } catch (e) { /* */ }
  };
  const getPtr = () => GM_getValue('ptr', { l1: 0, l2: 0 });
  const setPtr = (p) => GM_setValue('ptr', p);

  function getDone() { return GM_getValue('done', {}); }
  function markDone(id, result) {
    const d = getDone();
    d[id] = { t: Date.now(), result };
    const limit = Date.now() - 3 * 86400000; // simpan 3 hari
    for (const k of Object.keys(d)) if (d[k].t < limit) delete d[k];
    GM_setValue('done', d);
  }
  function bumpAttempt(id) {
    const a = GM_getValue('attempts', {});
    a[id] = (a[id] || 0) + 1;
    GM_setValue('attempts', a);
    return a[id];
  }

  /* =====================================================================
   * UTIL
   * ===================================================================== */
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  const vis = (el) => !!el && el.isConnected && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden' && !el.closest('#tp-panel');

  async function waitFor(fn, timeout = 10000, step = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const r = fn(); if (r) return r; } catch (e) { /* ignore */ }
      await sleep(step);
    }
    return null;
  }

  function realClick(el) {
    el.scrollIntoView({ block: 'center' });
    const o = { bubbles: true, cancelable: true };
    try { el.dispatchEvent(new PointerEvent('pointerdown', o)); } catch (e) { /* */ }
    el.dispatchEvent(new MouseEvent('mousedown', o));
    try { el.dispatchEvent(new PointerEvent('pointerup', o)); } catch (e) { /* */ }
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
  }

  function typeInto(el, text) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: text.slice(-1) }));
  }

  function pressEscape() {
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  function highlight(el) {
    if (!el) return;
    el.style.outline = '4px solid #ff2d55';
    el.style.outlineOffset = '2px';
    el.scrollIntoView({ block: 'center' });
  }

  const BTN_SEL = 'button, a.btn, input[type=button], input[type=submit], [role=button]';
  function findButton(root, re, { outsideModal = false } = {}) {
    return [...root.querySelectorAll(BTN_SEL)]
      .filter(vis)
      .filter((b) => !outsideModal || !b.closest('.modal, [role=dialog]'))
      .find((b) => re.test(norm(b.innerText || b.value)));
  }

  function visibleModals() {
    return [...document.querySelectorAll('.modal, [role=dialog]')]
      .filter((m) => vis(m) && !m.closest('.swal2-container'));
  }

  /* ---------- cari field berdasarkan teks label ---------- */
  const CONTROL_SEL = [
    'select', 'input:not([type=hidden]):not([type=file])', 'textarea', '[contenteditable=true]',
    '.select2-container', '.select2', '.vs__dropdown-toggle', '.v-select', '.ng-select',
    '.multiselect', '[role=combobox]', '.ck-editor',
  ].join(',');

  // cari field: pakai ID dulu, kalau tidak ada baru lewat teks label
  function getField(root, idKey, labels) {
    const id = CFG.ids[idKey];
    if (id) {
      const el = root.querySelector('#' + CSS.escape(id));
      if (el) return el;
    }
    return findField(root, labels);
  }

  function findField(root, labels) {
    for (const lb of labels) {
      const target = lb.toLowerCase();
      const cands = [...root.querySelectorAll('label, span, div, td, th, p, b, strong, small')]
        .filter((e) => vis(e) && norm(e.textContent).toLowerCase() === target && !e.querySelector(CONTROL_SEL));
      for (const l of cands) {
        let anc = l.parentElement;
        for (let i = 0; i < 6 && anc && anc !== document.body; i++, anc = anc.parentElement) {
          const ctl = [...anc.querySelectorAll(CONTROL_SEL)].find((c) =>
            (l.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) && !l.contains(c));
          if (ctl) {
            let w = ctl;
            while (w.parentElement && !w.parentElement.contains(l)) w = w.parentElement;
            return w;
          }
        }
      }
    }
    return null;
  }

  /* ---------- dropdown (native / select2 / vue-select / ng-select / dll) ---------- */
  // field yang ketemu bisa berupa <select> itu sendiri (Select2 menaruh tampilannya di elemen SEBELAHNYA)
  function resolveSelect(w) {
    return w.matches && w.matches('select') ? w : w.querySelector('select');
  }
  function s2Container(sel) {
    if (!sel) return null;
    try {
      const d = W.jQuery && W.jQuery(sel).data('select2');
      if (d && d.$container && d.$container[0]) return d.$container[0];
    } catch (e) { /* */ }
    const n = sel.nextElementSibling;
    if (n && n.classList.contains('select2-container')) return n;
    if (sel.id) {
      const r = document.getElementById('select2-' + sel.id + '-container');
      if (r) return r.closest('.select2-container');
    }
    return null;
  }
  function currentText(w) {
    const sel = resolveSelect(w);
    const c = s2Container(sel);
    if (c) {
      const r = c.querySelector('.select2-selection__rendered');
      if (r) return norm(r.getAttribute('title') || r.innerText.replace('×', ''));
    }
    const r = w.querySelector('.select2-selection__rendered, .vs__selected, .ng-value-label, .ng-value, .multiselect__single, [class*=singleValue], [class*=single-value]');
    if (r) return norm(r.innerText);
    const s = sel;
    if (s) return norm(s.selectedOptions[0] && s.selectedOptions[0].text);
    const inp = [...w.querySelectorAll('input')].find(vis);
    return norm(((inp && inp.value) || '') + ' ' + w.innerText);
  }

  const OPTION_SEL = '.select2-results__option, .vs__dropdown-option, .ng-option, .multiselect__option, [role=option], .dropdown-item, li';
  function findOption(keyL) {
    // kalau dropdown Select2 sedang terbuka, cari hanya di situ
    const s2open = [...document.querySelectorAll('.select2-container--open .select2-results__option')].filter(vis);
    const pool = s2open.length ? s2open : [...document.querySelectorAll(OPTION_SEL)];
    const opts = pool.filter((o) =>
      vis(o) && norm(o.innerText).toLowerCase().includes(keyL) &&
      !/searching|loading|no result|tidak ditemukan/i.test(o.innerText));
    return opts.find((o) => !opts.some((p) => p !== o && o.contains(p)));
  }

  function snapshotFail(w, note) {
    const opts = [...document.querySelectorAll(OPTION_SEL)].filter(vis).slice(0, 20)
      .map((o) => `${o.tagName}.${o.className} | ${norm(o.innerText).slice(0, 60)}`);
    const open = [...document.querySelectorAll('.select2-container--open, .select2-dropdown, .dropdown-menu.show, [role=listbox]')]
      .filter(vis).map((e) => e.outerHTML.slice(0, 1500));
    const a = document.activeElement;
    GM_setValue('lastDropdownFail', [
      'Waktu: ' + new Date().toLocaleString('id-ID'),
      'Catatan: ' + note,
      'Teks field sekarang: ' + currentText(w),
      'Elemen fokus: ' + (a ? a.outerHTML.slice(0, 300) : '-'),
      'Opsi terlihat: ' + JSON.stringify(opts),
      'Dropdown terbuka:\n' + (open.join('\n') || '-'),
      'Field HTML:\n' + w.outerHTML.slice(0, 1500),
      'Select2 container:\n' + ((s2Container(resolveSelect(w)) || {}).outerHTML || '-').slice(0, 1500),
    ].join('\n'));
  }

  // key = teks yang WAJIB ada di opsi (NIK / nilai status); extraTerms = kata kunci pencarian cadangan (nama)
  async function setDropdown(w, key, extraTerms = []) {
    const keyL = key.toLowerCase();
    const ok = () => currentText(w).toLowerCase().includes(keyL);
    if (ok()) return true;
    const $ = W.jQuery;

    // 1) <select> yang opsinya sudah ada
    const sel = resolveSelect(w);
    if (sel) {
      const opt = [...sel.options].find((o) => norm(o.text).toLowerCase().includes(keyL));
      if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        if ($) $(sel).trigger('change');
        await sleep(500);
        if (ok()) return true;
      }
    }

    // 2) dropdown dengan pencarian (select2 / custom): buka, ketik, pilih
    // tunggu Select2 selesai dipasang kalau halaman baru saja dimuat
    if (sel && $ && sel.classList.contains('select2')) {
      await waitFor(() => $(sel).data && $(sel).data('select2'), 5000);
    }
    const s2c = s2Container(sel);
    const isS2 = !!(sel && $ && $(sel).data && $(sel).data('select2'));
    const toggle = (s2c && s2c.querySelector('.select2-selection')) ||
      w.querySelector('.select2-selection, .vs__dropdown-toggle, .ng-select-container, .multiselect, [role=combobox], [class*=control]') || w.firstElementChild || w;
    const terms = [key, ...extraTerms.filter(Boolean)];
    let search = null;
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      if (isS2) { try { $(sel).select2('open'); } catch (e) { realClick(toggle); } } else realClick(toggle);
      await sleep(500);
      search = await waitFor(() => {
        const s2 = [...document.querySelectorAll('.select2-container--open .select2-search__field, .select2-dropdown .select2-search__field')].find(vis);
        if (s2) return s2;
        const a = document.activeElement;
        if (a && a.tagName === 'INPUT' && vis(a) && !a.readOnly) return a;
        return [...document.querySelectorAll('.vs__search, .ng-input input, .multiselect__input, input[type=search]')].find(vis);
      }, 2500);
      if (search) {
        typeInto(search, term);
        if ($) $(search).val(term).trigger('input').trigger('keyup');
      }
      const opt = await waitFor(() => findOption(keyL), 8000);
      if (opt) {
        if ($) $(opt).trigger('mouseup'); // select2 memilih opsi saat mouseup
        await sleep(400);
        if (!ok() && opt.isConnected) realClick(opt);
        await sleep(700);
        if (ok()) return true;
      }
      if (i === terms.length - 1) {
        snapshotFail(w, `cari="${terms.join('" / "')}" wajib-ada="${key}" select2=${isS2} kotakPencarian=${!!search} opsiKetemu=${!!opt}`);
      }
      if (isS2) { try { $(sel).select2('close'); } catch (e) { pressEscape(); } } else pressEscape();
      await sleep(400);
    }
    return false;
  }

  /* ---------- editor (CKEditor 5) ----------
   * Sama seperti Select2: <textarea> asli DISEMBUNYIKAN, dan editor CKEditor
   * berada di elemen SEBELAHNYA (nextElementSibling), bukan di dalamnya.
   */
  function findEditor(w) {
    const ta = w.matches && w.matches('textarea') ? w : w.querySelector('textarea');
    let editable = w.querySelector('.ck-editor__editable, [contenteditable=true]');
    if (!editable && ta) {
      const sib = ta.nextElementSibling;
      editable = sib && (sib.matches('.ck-editor__editable') ? sib : sib.querySelector('.ck-editor__editable, [contenteditable=true]'));
    }
    if (!editable && w.parentElement) editable = w.parentElement.querySelector('.ck-editor__editable, [contenteditable=true]');
    const textarea = ta || (editable && editable.closest('.ck-editor') && editable.closest('.ck-editor').previousElementSibling);
    return { editable, textarea: textarea && textarea.tagName === 'TEXTAREA' ? textarea : null };
  }

  async function fillEditor(w, text) {
    const { editable, textarea } = findEditor(w);
    const html = '<p>' + text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) + '</p>';
    const inst = editable && editable.ckeditorInstance;
    if (inst && inst.setData) {
      inst.setData(html);
      if (inst.updateSourceElement) inst.updateSourceElement();
    } else if (editable) {
      editable.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
    } else if (textarea) {
      typeInto(textarea, text);
      return true;
    } else {
      return false;
    }
    if (textarea) {
      textarea.value = html;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await sleep(400);
    const got = inst ? inst.getData() : editable.innerText;
    return norm(got.replace(/<[^>]+>/g, ' ')).toLowerCase().includes(text.toLowerCase());
  }

  /* =====================================================================
   * PIC ROUND-ROBIN
   * ===================================================================== */
  function people(kind) {
    const p = settings.presets[settings.preset] || {};
    return (p[kind] || []).map((s) => s.trim()).filter(Boolean)
      .map((line) => ({ label: line, key: line.split(' - ')[0].trim() }));
  }
  const nameTerm = (p) => (p.label.split(' - ').slice(1).join(' ') || '').trim().split(/\s+/).slice(0, 2).join(' ');
  function nextPerson(kind) {
    const list = people(kind);
    if (!list.length) return null;
    return list[(getPtr()[kind] || 0) % list.length];
  }
  function advance(kind) {
    const n = Math.max(people(kind).length, 1);
    const p = getPtr();
    p[kind] = ((p[kind] || 0) + 1) % n;
    setPtr(p);
  }

  /* =====================================================================
   * NOTIF + LOG
   * ===================================================================== */
  let audioCtx = null;
  function beep(times = 2) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < times; i++) {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.frequency.value = 880;
        o.connect(g); g.connect(audioCtx.destination);
        const t = audioCtx.currentTime + i * 0.35;
        g.gain.setValueAtTime(0.3, t);
        o.start(t); o.stop(t + 0.25);
      }
    } catch (e) { /* browser blokir audio */ }
  }
  function notify(title, text, loud = false) {
    try { GM_notification({ title, text, timeout: loud ? 0 : 8000 }); } catch (e) { /* */ }
    beep(loud ? 6 : 2);
  }
  function log(msg) {
    const l = GM_getValue('log', []);
    const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
    l.unshift(ts + '  ' + msg);
    GM_setValue('log', l.slice(0, 60));
    console.log('[TicketPicker]', msg);
    renderLog();
  }

  /* =====================================================================
   * HALAMAN LIST
   * Header dan isi tabel bisa berada di <table> terpisah, jadi kolom
   * dicocokkan berdasarkan POSISI horizontal judul kolom di layar.
   * ===================================================================== */
  const TICKET_RE = /\b(INC|REQ|TAS)\d{6,}[A-Z0-9]*/;

  function getHeaders() {
    const res = {};
    const els = [...document.querySelectorAll('th, [role=columnheader], thead td')].filter(vis);
    for (const e of els) {
      const t = norm(e.innerText).toLowerCase();
      const key = t === 'request id' ? 'id' : t.startsWith('status') && t.length < 12 ? 'status' : t === 'assignee' ? 'assignee' : null;
      if (key && !res[key]) {
        const r = e.getBoundingClientRect();
        res[key] = { left: r.left, right: r.right };
      }
    }
    return res;
  }
  const isListPage = () => {
    if (!document.querySelector(CFG.listMarker)) return false;
    const h = getHeaders();
    return !!(h.id && h.status);
  };

  function scanList() {
    const H = getHeaders();
    if (!H.id || !H.status) return [];
    const colOf = (cell) => {
      const r = cell.getBoundingClientRect();
      const cx = (r.left + r.right) / 2;
      return Object.keys(H).find((k) => cx >= H[k].left - 2 && cx <= H[k].right + 2);
    };
    const out = [];
    const seen = new Set();
    const rows = [...document.querySelectorAll('tr, [role=row]')]
      .filter((r) => vis(r) && !r.querySelector('th, [role=columnheader]') && TICKET_RE.test(r.innerText));
    for (const r of rows) {
      const cols = {};
      for (const c of r.children) {
        if (!vis(c)) continue;
        const k = colOf(c);
        if (k && !cols[k]) cols[k] = c;
      }
      if (!cols.id) continue;
      const m = norm(cols.id.innerText).match(TICKET_RE);
      if (!m || seen.has(m[0])) continue;
      seen.add(m[0]);
      out.push({
        id: m[0],
        type: m[1],
        status: norm(cols.status && cols.status.innerText).toUpperCase(),
        assignee: cols.assignee ? norm(cols.assignee.innerText) : '',
        idCell: cols.id,
      });
    }
    return out;
  }

  function pickCandidate() {
    const done = getDone();
    const cands = scanList().filter((x) => x.status === 'ASSIGNED' && !x.assignee && !done[x.id]);
    return cands.length ? cands[cands.length - 1] : null; // paling bawah = paling lama
  }

  async function openTicket(c) {
    const link = c.idCell.querySelector('a') ||
      [...c.idCell.querySelectorAll('*')].find((e) => norm(e.innerText) === c.id) || c.idCell;
    setState({ phase: 'working', id: c.id, type: c.type, listUrl: location.href, startedAt: Date.now() });
    log(`Tiket baru ${c.id} (${c.type}) → membuka`);
    notify('Tiket baru masuk', `${c.id} (${c.type}) sedang di-pick`);
    await sleep(1000); // beri waktu state tersimpan sebelum pindah halaman
    const href = link.tagName === 'A' ? link.href : '';
    if (href && /^https?:/.test(href)) {
      location.href = href; // buka di tab yang sama
    } else {
      if (link.tagName === 'A') link.removeAttribute('target');
      realClick(link);
    }
  }

  let lastRefresh = Date.now();
  // tombol 🔍: elemen ber-ikon search yang sejajar dan berada di kanan kolom search
  function findSearchButton() {
    const inp = document.querySelector(CFG.listMarker);
    if (!inp) return null;
    const ir = inp.getBoundingClientRect();
    const cy = (ir.top + ir.bottom) / 2;
    const cands = [...document.querySelectorAll('button, a, [role=button], i, svg, span')].filter((e) => {
      if (!vis(e)) return false;
      const r = e.getBoundingClientRect();
      return r.top < cy && r.bottom > cy && r.left >= ir.right;
    });
    const icon = cands.find((e) => /search|magnif|cari/i.test(
      (e.getAttribute('class') || '') + ' ' + (e.getAttribute('data-icon') || '') + ' ' + (e.id || '') + ' ' + (e.getAttribute('data-feather') || '')));
    if (icon) return icon.closest('button, a, [role=button]') || icon;
    return cands.find((b) => b.matches('button, a, [role=button]') && /primary/i.test(b.getAttribute('class') || '') && !norm(b.innerText)) || null;
  }
  function canDataTablesReload() {
    try {
      const $ = W.jQuery;
      const api = $ && $.fn && $.fn.dataTable && $.fn.dataTable.tables({ visible: true, api: true });
      return !!(api && api.ajax && api.ajax.url());
    } catch (e) { return false; }
  }
  // tabel SYGAP pakai DataTables: kalau datanya via ajax, cukup reload datanya saja
  function dataTablesReload() {
    try {
      const $ = W.jQuery;
      if (!$ || !$.fn || !$.fn.dataTable) return false;
      const api = $.fn.dataTable.tables({ visible: true, api: true });
      if (!api || !api.ajax || !api.ajax.url()) return false;
      api.ajax.reload(null, false);
      return true;
    } catch (e) { return false; }
  }
  function refreshList() {
    if (settings.refreshMode === 'search') {
      if (dataTablesReload()) { log('🔄 Refresh list (reload data tabel)'); return; }
      const btn = findSearchButton();
      if (btn) { log('🔄 Refresh list (klik tombol search)'); realClick(btn); return; }
    }
    log('🔄 Refresh list (reload halaman)');
    setTimeout(() => location.reload(), 300);
  }

  /* =====================================================================
   * PROSES PER TIPE
   * ===================================================================== */
  // tandai sukses SEBELUM klik tombol final, supaya aman kalau halaman langsung reload
  function commit(st, kind, person) {
    advance(kind);
    markDone(st.id, 'OK → ' + person.label);
    setState({ phase: 'returning', listUrl: st.listUrl, id: st.id });
    log(`✅ ${st.id} di-pick ke ${person.label}`);
    notify('Tiket berhasil di-pick', `${st.id} → ${person.label}`);
  }

  function dryStop(st, el, person, what) {
    highlight(el);
    markDone(st.id, 'DRY RUN → ' + person.label);
    setState({ phase: 'idle' });
    log(`🧪 DRY RUN ${st.id}: form terisi (${person.label}), tombol "${what}" belum diklik`);
    notify('DRY RUN', `${st.id}: cek form, tinggal klik "${what}"`);
    return 'dry';
  }

  async function processIncReq(st) {
    const isInc = st.type === 'INC';
    const field = await waitFor(() => (isInc ? getField(document, 'incPic', CFG.labels.incPic) : getField(document, 'reqPic', CFG.labels.reqPic)), 15000);
    if (!field) throw new Error(isInc ? 'Field Solver tidak ketemu' : 'Field Request Coordinator tidak ketemu');

    if (isInc && !(await waitFor(() => findButton(document, CFG.text.incWipButton, { outsideModal: true }), 5000))) {
      markDone(st.id, 'SKIP: tombol Work Progress tidak ada (sudah diambil?)');
      setState({ phase: 'returning', listUrl: st.listUrl });
      log(`⏭️ ${st.id} dilewati: tombol Work Progress tidak ada`);
      return;
    }

    const person = nextPerson('l1');
    if (!person) throw new Error('Daftar L1 di preset kosong');
    const fieldName = isInc ? 'Solver' : 'Request Coordinator';
    log(`${st.id}: pilih ${fieldName} ${person.label}`);
    if (!(await setDropdown(field, person.key, [nameTerm(person)]))) throw new Error(`Gagal pilih ${fieldName} ${person.label}`);

    if (isInc) {
      const btn = findButton(document, CFG.text.incWipButton, { outsideModal: true });
      if (!btn) throw new Error('Tombol Work Progress hilang');
      realClick(btn);
      const modal = await waitFor(() => visibleModals().find((m) => CFG.text.incWipModal.test(m.innerText)), 8000);
      if (!modal) throw new Error('Modal Work Progress tidak muncul');
      // tunggu editor CKEditor di modal siap
      await waitFor(() => findEditor(findField(modal, CFG.labels.incNote) || modal).editable, 5000);
      const noteField = findField(modal, CFG.labels.incNote) || modal;
      if (!(await fillEditor(noteField, settings.notesText))) throw new Error('Gagal isi Work Progress Note');
      const final = findButton(modal, CFG.text.incWipButton);
      if (!final) throw new Error('Tombol Work Progress di modal tidak ketemu');
      if (settings.mode === 'dry') return dryStop(st, final, person, 'Work Progress');
      commit(st, 'l1', person);
      await sleep(700);
      realClick(final);
      await sleep(800);
      await maybeConfirm();
      await waitFor(() => !vis(modal), 10000);
    } else {
      const next = findButton(document, CFG.text.reqNextButton);
      if (!next) throw new Error('Tombol Next Stage tidak ketemu');
      if (settings.mode === 'dry') return dryStop(st, next, person, 'Next Stage');
      commit(st, 'l1', person);
      await sleep(700);
      realClick(next);
      await sleep(800);
      await maybeConfirm();
    }
    await sleep(1500);
    goBackToList();
  }

  async function processTask(st) {
    const modal = await waitFor(() => visibleModals().find((m) => norm(m.innerText).includes(CFG.text.taskModalTitle)), 15000);
    if (!modal) throw new Error('Modal Task Info tidak muncul');

    const pf = getField(modal, 'taskPic', CFG.labels.taskPic);
    if (!pf) throw new Error('Field Assign To tidak ketemu');
    const person = nextPerson('l2');
    if (!person) throw new Error('Daftar L2 di preset kosong');
    log(`${st.id}: Assign To ${person.label}`);
    if (!(await setDropdown(pf, person.key, [nameTerm(person)]))) throw new Error(`Gagal pilih Assign To ${person.label}`);

    const sf = findField(modal, CFG.labels.taskStatus);
    if (!sf) throw new Error('Field Status tidak ketemu');
    if (!(await setDropdown(sf, CFG.text.taskStatusValue))) throw new Error('Gagal ubah Status ke Work In Progress');

    const submit = findButton(modal, CFG.text.taskSubmit);
    if (!submit) throw new Error('Tombol Submit tidak ketemu');
    if (settings.mode === 'dry') return dryStop(st, submit, person, 'Submit');

    realClick(submit);
    const yes = await waitFor(() => {
      const s = document.querySelector('.swal2-confirm');
      return vis(s) ? s : findButton(document, CFG.text.confirmYes);
    }, 8000);
    if (!yes) throw new Error('Popup "Are you sure" tidak muncul');
    commit(st, 'l2', person);
    await sleep(700);
    realClick(yes);
    await sleep(2500);
    goBackToList();
  }

  async function maybeConfirm() {
    const yes = await waitFor(() => {
      const s = document.querySelector('.swal2-confirm');
      return vis(s) ? s : null;
    }, 2000);
    if (yes) realClick(yes);
  }

  function goBackToList() {
    const st = getState();
    if (st.phase !== 'returning') return;
    if (isListPage() && !visibleModals().length) { setState({ phase: 'idle' }); return; }
    setState({ phase: 'idle' });
    location.href = st.listUrl;
  }

  function fail(st, msg) {
    const n = bumpAttempt(st.id);
    log(`❌ ${st.id} gagal (percobaan ${n}): ${msg}`);
    if (n >= CFG.maxAttempts) {
      markDone(st.id, 'FAILED: ' + msg);
      notify('⚠️ GAGAL PICK TIKET', `${st.id}: ${msg}. Pick manual!`, true);
    }
    setState({ phase: 'returning', listUrl: st.listUrl });
    goBackToList();
  }

  /* =====================================================================
   * LOOP UTAMA
   * ===================================================================== */
  let busy = false;
  async function tick() {
    if (busy || !settings.enabled) return;
    busy = true;
    try {
      const st = getState();

      if (st.phase === 'returning') { goBackToList(); return; }

      if (st.phase === 'working') {
        if (Date.now() - st.startedAt > CFG.ticketTimeoutMs) { fail(st, 'timeout'); return; }
        const onDetail = st.type === 'TAS' || location.href !== st.listUrl;
        if (!onDetail) return; // masih nunggu halaman detail kebuka
        if (st.type !== 'TAS') log(`${st.id}: halaman detail terbuka, mulai isi form`);
        try {
          if (st.type === 'TAS') await processTask(st); else await processIncReq(st);
        } catch (e) {
          fail(st, e.message);
        }
        return;
      }

      // idle: hanya bekerja di halaman list utama
      if (!isListPage()) return;
      const c = pickCandidate();
      if (c) { await openTicket(c); return; }
      if (Date.now() - lastRefresh > settings.refreshSec * 1000) {
        lastRefresh = Date.now();
        refreshList();
      }
    } finally {
      busy = false;
    }
  }

  /* =====================================================================
   * PANEL (Shadow DOM supaya tidak terpengaruh CSS SYGAP)
   * ===================================================================== */
  const css = `
  :host{all:initial}
  *{box-sizing:border-box;font-family:'Segoe UI',system-ui,sans-serif}
  .panel{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:360px;font-size:13px;line-height:1.45;color:#1f2433;
    background:#f6f7fb;border:1px solid #d5d9e6;border-radius:12px;box-shadow:0 10px 30px rgba(20,30,60,.25);overflow:hidden}
  .hd{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#3b5bdb;color:#fff;cursor:pointer;user-select:none}
  .hd .title{flex:1;font-weight:600;font-size:14px}
  .dot{width:10px;height:10px;border-radius:50%;background:#adb5bd;box-shadow:0 0 0 2px rgba(255,255,255,.35)}
  .dot.on{background:#40c057}
  .badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.2)}
  .chev{transition:transform .2s}
  .panel.collapsed .chev{transform:rotate(180deg)}
  .panel.collapsed .bd{display:none}
  .bd{padding:12px;display:flex;flex-direction:column;gap:10px;max-height:78vh;overflow:auto}
  .bd > *{flex-shrink:0}
  .card{background:#fff;border:1px solid #e3e6ef;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .card h4{margin:0;font-size:12px;font-weight:700;color:#5c6380;text-transform:uppercase;letter-spacing:.04em}
  .sub{font-size:11.5px;color:#7a819b;font-weight:400;text-transform:none;letter-spacing:0}
  .row{display:flex;align-items:center;gap:8px}
  .grow{flex:1;min-width:0}
  select,input,textarea{font-size:13px;color:#1f2433;background:#fff;border:1px solid #cfd4e2;border-radius:7px;padding:6px 8px;outline:none}
  select:focus,input:focus,textarea:focus{border-color:#3b5bdb;box-shadow:0 0 0 2px rgba(59,91,219,.15)}
  select{width:100%;cursor:pointer}
  textarea{width:100%;font-family:Consolas,monospace;font-size:12px;resize:vertical}
  button{font-size:12.5px;cursor:pointer;padding:6px 10px;border:1px solid #cfd4e2;border-radius:7px;background:#fff;color:#1f2433}
  button:hover{background:#eef1fb}
  .toggle{width:100%;padding:10px;font-size:14px;font-weight:700;color:#fff;border:0;border-radius:9px}
  .seg{display:flex;border:1px solid #cfd4e2;border-radius:8px;overflow:hidden}
  .seg button{flex:1;border:0;border-radius:0;padding:7px}
  .seg button.active{background:#3b5bdb;color:#fff}
  .slot{display:flex;align-items:center;gap:8px}
  .num{flex:none;width:22px;height:22px;border-radius:50%;background:#e7ebfb;color:#3b5bdb;font-size:11.5px;font-weight:700;display:flex;align-items:center;justify-content:center}
  .next{font-size:12px;background:#eef6ee;border:1px solid #cfe8cf;color:#2b6a2b;border-radius:8px;padding:7px 9px}
  .hint{font-size:11.5px;color:#7a819b}
  details{background:#fff;border:1px solid #e3e6ef;border-radius:10px;padding:10px 12px}
  details[open]{display:flex;flex-direction:column;gap:8px}
  summary{cursor:pointer;font-weight:600;color:#3d4460}
  .field{display:flex;flex-direction:column;gap:4px}
  .field label{font-size:12px;color:#5c6380;font-weight:600}
  .diag{font-size:12px;display:grid;grid-template-columns:1fr 1fr;gap:4px 10px}
  .log{height:160px;min-height:160px;overflow:auto;background:#141821;color:#8ce99a;font:11.5px/1.5 Consolas,monospace;padding:8px 10px;border-radius:10px;white-space:pre-wrap}`;

  let panel;
  let root;
  const $ = (s) => root.querySelector(s);
  const shortName = (label) => label.split(' - ').slice(1).join(' - ') || label;

  function buildPanel() {
    const host = document.createElement('div');
    host.id = 'tp-panel';
    document.body.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${css}</style>
    <div class="panel">
      <div class="hd"><span class="dot"></span><span class="title">Ticket Picker <span style="font-weight:400;opacity:.75;font-size:11px">v${VERSION}</span></span><span class="badge mode"></span><span class="chev">▾</span></div>
      <div class="bd">
        <button class="toggle"></button>
        <div class="seg"><button data-mode="dry">🧪 Dry Run</button><button data-mode="auto">⚡ Auto</button></div>

        <div class="card">
          <h4>Shift</h4>
          <div class="row">
            <select class="preset grow"></select>
            <button class="add" title="Tambah preset shift">＋</button>
            <button class="del" title="Hapus preset shift ini">🗑</button>
          </div>
        </div>

        <div class="card">
          <h4>L1 <span class="sub">· INC &amp; REQ · giliran 1 → 4</span></h4>
          <div class="slots-l1" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>

        <div class="card">
          <h4>L2 <span class="sub">· TAS · giliran 1 → 2</span></h4>
          <div class="slots-l2" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>

        <div class="next"></div>

        <div class="card">
          <h4>Status</h4>
          <div class="diag"></div>
        </div>

        <details>
          <summary>⚙️ Pengaturan</summary>
          <div class="field"><label>Refresh list setiap</label>
            <div class="row"><input type="number" class="refresh" min="10" style="width:80px"><span>detik, dengan</span>
              <select class="refresh-mode grow"><option value="reload">reload halaman (F5)</option><option value="search">reload data tabel saja</option></select></div></div>
          <div class="field"><label>Isi Work Progress Note (INC)</label><input type="text" class="notes"></div>
          <div class="row">
            <button class="reset-ptr grow" title="Tiket berikutnya diberikan ke orang slot 1">↺ Mulai giliran dari 1</button>
            <button class="test grow">🔔 Tes bunyi</button>
          </div>
          <div class="row">
            <button class="clear-done grow" title="Script lupa tiket yang sudah pernah diproses">🧹 Reset riwayat tiket</button>
            <button class="diag-btn grow">🩺 Copy diagnosa</button>
          </div>
        </details>

        <details>
          <summary>👥 Kelola anggota tim</summary>
          <div class="hint">1 baris 1 orang, format <b>NIK - Nama</b>. NIK harus sama dengan di dropdown SYGAP.</div>
          <div class="field"><label>Anggota L1</label><textarea class="members-l1" rows="7" placeholder="12345678 - NAMA ANGGOTA SATU&#10;23456789 - NAMA ANGGOTA DUA"></textarea></div>
          <div class="field"><label>Anggota L2</label><textarea class="members-l2" rows="3" placeholder="34567890 - NAMA ANGGOTA TIGA"></textarea></div>
          <button class="save-members">💾 Simpan anggota</button>

        </details>

        <div class="log"></div>
      </div>
    </div>`;
    panel = $('.panel');

    $('.hd').onclick = () => { settings.collapsed = !settings.collapsed; saveSettings(); renderStatus(); };
    $('.toggle').onclick = () => {
      settings.enabled = !settings.enabled;
      if (settings.enabled) { setState({ phase: 'idle' }); lastRefresh = Date.now(); beep(1); }
      saveSettings(); renderStatus();
      log(settings.enabled ? `▶️ ON (${settings.mode.toUpperCase()}, ${settings.preset})` : '⏸️ OFF');
    };
    root.querySelectorAll('.seg button').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.mode === 'auto' && settings.mode !== 'auto' &&
            !confirm('Mode AUTO akan langsung submit tiket tanpa konfirmasi. Lanjut?')) return;
        settings.mode = b.dataset.mode; saveSettings(); renderStatus();
        log('Mode: ' + settings.mode.toUpperCase());
      };
    });
    $('.preset').onchange = (e) => {
      settings.preset = e.target.value; saveSettings(); setPtr({ l1: 0, l2: 0 });
      renderPanel(); log('Ganti shift → ' + settings.preset + ' (giliran mulai dari 1)');
    };
    $('.add').onclick = () => {
      const n = (prompt('Nama preset shift baru:') || '').trim();
      if (!n) return;
      settings.presets[n] = settings.presets[n] || { l1: ['', '', '', ''], l2: ['', ''] };
      settings.preset = n; saveSettings(); setPtr({ l1: 0, l2: 0 }); renderPanel();
    };
    $('.del').onclick = () => {
      if (Object.keys(settings.presets).length <= 1) return;
      if (!confirm('Hapus preset ' + settings.preset + '?')) return;
      delete settings.presets[settings.preset];
      settings.preset = Object.keys(settings.presets)[0]; saveSettings(); renderPanel();
    };
    // slot L1/L2: langsung tersimpan
    $('.bd').addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-kind]');
      if (!sel) return;
      const kind = sel.dataset.kind;
      settings.presets[settings.preset][kind][+sel.dataset.idx] = sel.value;
      saveSettings();
      const p = getPtr(); p[kind] = 0; setPtr(p);
      const names = people(kind).map((x) => shortName(x.label));
      log(`${kind.toUpperCase()} ${settings.preset}: ${names.join(' → ') || '(kosong)'}`);
      renderStatus();
    });
    // pengaturan: langsung tersimpan
    $('.refresh').onchange = (e) => {
      settings.refreshSec = Math.max(10, parseInt(e.target.value, 10) || 30);
      e.target.value = settings.refreshSec; saveSettings(); log(`Refresh setiap ${settings.refreshSec} detik`);
    };
    $('.refresh-mode').onchange = (e) => { settings.refreshMode = e.target.value; saveSettings(); };
    $('.notes').onchange = (e) => { settings.notesText = e.target.value.trim() || 'wip'; e.target.value = settings.notesText; saveSettings(); };
    $('.save-members').onclick = () => {
      for (const k of ['l1', 'l2']) {
        settings.members[k] = $('.members-' + k).value.split('\n').map((x) => x.trim()).filter(Boolean);
      }
      saveSettings(); renderForm();
      log(`Anggota tim disimpan (L1: ${settings.members.l1.length}, L2: ${settings.members.l2.length})`);
    };
    $('.reset-ptr').onclick = () => { setPtr({ l1: 0, l2: 0 }); renderStatus(); log('Giliran mulai lagi dari slot 1'); };
    $('.test').onclick = () => notify('Tes Ticket Picker', 'Notifikasi & bunyi OK');
    $('.diag-btn').onclick = () => {
      const r = diagnose();
      try { GM_setClipboard(r, 'text'); } catch (e) { navigator.clipboard && navigator.clipboard.writeText(r); }
      log('🩺 Laporan diagnosa dicopy ke clipboard');
    };
    $('.clear-done').onclick = () => {
      if (!confirm('Reset riwayat? Tiket yang masih ASSIGNED bisa di-pick ulang oleh script.')) return;
      GM_setValue('done', {}); GM_setValue('attempts', {}); log('Riwayat tiket direset');
    };
    renderPanel();
  }

  function renderPanel() { renderForm(); renderStatus(); }

  function renderForm() {
    if (!panel) return;
    $('.refresh-mode').value = settings.refreshMode || 'search';
    $('.preset').innerHTML = Object.keys(settings.presets).map((n) => `<option ${n === settings.preset ? 'selected' : ''}>${n}</option>`).join('');
    const p = settings.presets[settings.preset];
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    for (const kind of ['l1', 'l2']) {
      if (!settings.members[kind].length) {
        $('.slots-' + kind).innerHTML = `<div class="hint">Belum ada anggota ${kind.toUpperCase()}. Isi dulu di <b>👥 Kelola anggota tim</b> di bawah.</div>`;
        continue;
      }
      $('.slots-' + kind).innerHTML = p[kind].map((val, i) => {
        const opts = ['<option value="">— kosong —</option>']
          .concat(settings.members[kind].map((m) => `<option value="${esc(m)}" ${m === val ? 'selected' : ''}>${esc(m)}</option>`));
        if (val && !settings.members[kind].includes(val)) opts.push(`<option value="${esc(val)}" selected>${esc(val)}</option>`);
        return `<div class="slot"><span class="num">${i + 1}</span><select data-kind="${kind}" data-idx="${i}">${opts.join('')}</select></div>`;
      }).join('');
    }
    for (const k of ['l1', 'l2']) {
      const ta = $('.members-' + k);
      if (root.activeElement !== ta) ta.value = settings.members[k].join('\n');
    }
    if (root.activeElement !== $('.refresh')) $('.refresh').value = settings.refreshSec;
    if (root.activeElement !== $('.notes')) $('.notes').value = settings.notesText;
  }

  function renderStatus() {
    if (!panel) return;
    panel.classList.toggle('collapsed', !!settings.collapsed);
    $('.dot').classList.toggle('on', settings.enabled);
    $('.mode').textContent = settings.mode === 'dry' ? '🧪 DRY RUN' : '⚡ AUTO';
    root.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.mode));
    const t = $('.toggle');
    t.textContent = settings.enabled ? '⏸  STOP' : '▶  START';
    t.style.background = settings.enabled ? '#e03131' : '#2f9e44';
    const n1 = nextPerson('l1'); const n2 = nextPerson('l2');
    $('.next').innerHTML = `<b>Giliran berikutnya</b><br>L1: ${n1 ? shortName(n1.label) : '—'}<br>L2: ${n2 ? shortName(n2.label) : '—'}`;
    const marker = !!document.querySelector(CFG.listMarker);
    const H = getHeaders();
    const table = !!(H.id && H.status);
    const rows = table ? scanList() : [];
    const sbtn = !!findSearchButton() || canDataTablesReload();
    const assigned = rows.filter((x) => x.status === 'ASSIGNED').length;
    const st = getState();
    const nextIn = Math.max(0, Math.round((lastRefresh + settings.refreshSec * 1000 - Date.now()) / 1000));
    $('.diag').innerHTML =
      `<span>Kolom search: ${marker ? '✅' : '❌'}</span><span>Header tabel: ${table ? '✅' : '❌'}</span>` +
      `<span>Refresh ringan: ${sbtn ? '✅' : '❌ (pakai reload)'}</span><span>Kolom Assignee: ${H.assignee ? '✅' : '❌'}</span>` +
      `<span>Tiket terbaca: <b>${rows.length}</b></span><span>ASSIGNED: <b>${assigned}</b></span>` +
      `<span>Fase: ${st.phase}${st.id ? ' (' + st.id + ')' : ''}</span>` +
      `<span>${settings.enabled && st.phase === 'idle' && marker && table ? 'Refresh lagi: ' + nextIn + 's' : ''}</span>`;
    renderLog();
  }

  function diagnose() {
    const H = getHeaders();
    const ths = [...document.querySelectorAll('th, [role=columnheader]')].filter(vis)
      .map((h) => { const r = h.getBoundingClientRect(); return `${norm(h.innerText)}@${Math.round(r.left)}-${Math.round(r.right)}`; });
    const rows = [...document.querySelectorAll('tr, [role=row]')].filter((r) => vis(r) && TICKET_RE.test(r.innerText));
    const first = rows[0];
    const cells = first ? [...first.children].map((c) => { const r = c.getBoundingClientRect(); return `[${Math.round(r.left)}-${Math.round(r.right)}] ${norm(c.innerText).slice(0, 40)}`; }) : [];
    const sb = findSearchButton();
    const inp = document.querySelector(CFG.listMarker);
    const near = inp ? (inp.closest('form, .row, .card, div') || inp.parentElement).outerHTML.slice(0, 2500) : '';
    return [
      'URL: ' + location.href,
      'Versi: ' + VERSION,
      'Settings: ' + JSON.stringify({ enabled: settings.enabled, mode: settings.mode, preset: settings.preset, refreshSec: settings.refreshSec, refreshMode: settings.refreshMode }),
      'State: ' + JSON.stringify(getState()),
      'Marker kolom search: ' + !!inp,
      'Header terdeteksi: ' + JSON.stringify(H),
      'Semua header: ' + JSON.stringify(ths),
      'Jumlah baris ber-nomor tiket: ' + rows.length,
      'Sel baris pertama: ' + JSON.stringify(cells),
      'HTML baris pertama:\n' + (first ? first.outerHTML.slice(0, 2500) : 'TIDAK ADA'),
      'Tombol search: ' + (sb ? sb.outerHTML.slice(0, 400) : 'TIDAK KETEMU'),
      'DataTables ajax: ' + canDataTablesReload() + ' | jQuery: ' + !!W.jQuery + ' | dataTable plugin: ' + !!(W.jQuery && W.jQuery.fn && W.jQuery.fn.dataTable),
      'HTML input-group-append:\n' + (inp && inp.closest('.input-group') ? [...inp.closest('.input-group').querySelectorAll('.input-group-append, button, a')].map((e) => e.outerHTML.slice(0, 600)).join('\n') : '-'),
      'HTML sekitar kolom search:\n' + near,
      'Scan: ' + JSON.stringify(scanList().map((x) => ({ id: x.id, status: x.status, assignee: x.assignee }))),
      '--- HALAMAN DETAIL ---',
      ...['Solver', 'Request Coordinator', 'Assign To', 'Status'].map((lb) => {
        const f = findField(document, [lb]);
        return `Field "${lb}": ` + (f ? `teks="${currentText(f).slice(0, 80)}" html=${f.outerHTML.slice(0, 1200)}` : 'tidak ada');
      }),
      'Tombol terlihat: ' + JSON.stringify([...document.querySelectorAll(BTN_SEL)].filter(vis).map((b) => norm(b.innerText || b.value)).filter(Boolean)),
      'Modal terbuka: ' + JSON.stringify(visibleModals().map((m) => norm(m.innerText).slice(0, 300))),
      'Popup swal: ' + (vis(document.querySelector('.swal2-popup')) ? norm(document.querySelector('.swal2-popup').innerText) : 'tidak ada'),
      'Opsi dropdown terbuka: ' + JSON.stringify([...document.querySelectorAll(OPTION_SEL)].filter(vis).slice(0, 15).map((o) => o.className + ' | ' + norm(o.innerText).slice(0, 60))),
      'Gagal dropdown terakhir:\n' + GM_getValue('lastDropdownFail', '-'),
      'Log terakhir:\n' + GM_getValue('log', []).slice(0, 15).join('\n'),
    ].join('\n');
  }

  function renderLog() {
    if (!panel) return;
    $('.log').textContent = GM_getValue('log', []).join('\n');
  }

  /* =====================================================================
   * START
   * ===================================================================== */
  buildPanel();
  setInterval(tick, CFG.tickMs);
  setInterval(renderStatus, 1000);
})();