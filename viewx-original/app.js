/*
 * Leadmesh dashboard client (vanilla JS, no dependencies).
 * - All DOM is built with createElement/textContent (no innerHTML of server data).
 * - Network access only via window.LeadmeshTransport (transport.js).
 * - Nothing is ever sent by email from here: no mailto, no send buttons.
 */
(function () {
  'use strict';

  // ---------- trigger draft helpers (pure; also exposed for tests when there is no DOM) ----------
  var TD = (function () {
    function t(x) { return (x === null || x === undefined) ? '' : String(x).trim(); }
    function nk(x) { return t(x).toLowerCase().replace(/\s+/g, ' '); }
    function validate(d, existing) { // -> { ok, errors: {title?, query?} }; existing = [{query,title,status}]
      var e = {}; d = d || {};
      if (!t(d.title)) e.title = '제목을 입력해 주세요.';
      if (!t(d.query)) e.query = '검색식·조건을 입력해 주세요.';
      else {
        var q = nk(d.query), dup = (existing || []).filter(function (x) { return x && nk(x.query) === q; })[0];
        if (dup) e.query = '같은 검색식이 이미 있습니다' + (dup.title ? ': "' + t(dup.title) + '"' : '') + '. 검색식을 바꿔 주세요.';
      }
      return { ok: !e.title && !e.query, errors: e };
    }
    function key(profileId) { return 'leadmesh.' + (profileId || 'x') + '.trigger-draft.v1'; }
    function save(storage, k, obj) { // local only; never throws
      try { storage.setItem(k, JSON.stringify(obj)); return true; } catch (e) { return false; }
    }
    function load(storage, k) {
      try {
        var o = JSON.parse(storage.getItem(k) || 'null');
        if (!o || typeof o !== 'object') return null;
        var f = o.form && typeof o.form === 'object' ? o.form : {};
        return { form: { title: t0(f.title), query: t0(f.query), source: t0(f.source), reason: t0(f.reason) }, text: t0(o.text) };
      } catch (e) { return null; }
    }
    function t0(x) { return (x === null || x === undefined) ? '' : String(x).slice(0, 2000); }
    function clear(storage, k) { try { storage.removeItem(k); return true; } catch (e) { return false; } }
    function relayText(d) { // request text only; the Mac side must wait for the user's review before activating
      return '[뷰엑스 트리거 검토 요청] 아래는 브라우저에서 사용자가 직접 작성한 트리거 초안입니다. 검토 목록(승인 대기)에만 추가하고, 내가 이름을 지정해 승인하기 전에는 활성화·수집·발송하지 마.\n'
        + '제목: ' + t(d.title) + '\n검색식: ' + t(d.query) + '\n출처: ' + (t(d.source) || '(없음)') + '\n이유: ' + (t(d.reason) || '(없음)');
    }
    function ruleDraft(tr) { // clipboard bridge payload: only title/query/source/reason; no ids, status, leads or private fields
      var o = { kind: 'leadmesh-viewx-rule-draft', version: 1, profile: 'viewx', title: t(tr && tr.title).slice(0, 200), query: t(tr && tr.query).slice(0, 1000) };
      var src = t(tr && tr.source).slice(0, 500), why = t(tr && tr.reason).slice(0, 900);
      if (src) o.source = src;
      if (why) o.reason = why;
      return o;
    }
    return { ruleDraft: ruleDraft, validate: validate, key: key, save: save, load: load, clear: clear, relayText: relayText };
  })();
  if (typeof document === 'undefined') { if (typeof window !== 'undefined') window.LeadmeshTriggerDraftPure = TD; return; }

  var T = null; // window.LeadmeshTransport, loaded only after a seller profile is chosen
  var POLL_MS = 30000;

  // ---------- seller profiles (URL: ./index.html?seller=viewx#home) ----------
  var PROFILES = {
    viewx: {
      id: 'viewx', name: '뷰엑스', en: 'ViewX', mark: 'V', kind: '대행 서비스',
      line: '이미 있는 영상을 숏폼으로 만들어 올려 드립니다',
      desc: '보유한 영상·소재를 받아 숏폼 제작부터 채널 업로드(유통)까지 운영을 대신 맡는 서비스입니다.',
      points: ['기존 영상 → 숏폼 제작 대행', '업로드·유통 운영까지 위임', '고객은 소재만 넘기면 됨']
    },
    clipper: {
      id: 'clipper', name: '클리퍼', en: 'Clipper', mark: 'C', kind: '툴·워크플로',
      line: '원본 하나로 여러 숏폼 버전을 직접 만듭니다',
      desc: '고객이 직접 쓰는 제작 도구입니다. 원본 영상 1개에서 여러 숏폼 버전을 빠르게 뽑아내는 워크플로를 제공합니다.',
      points: ['고객이 직접 만드는 툴', '원본 1개 → 숏폼 여러 버전', '사내 제작 워크플로에 편입']
    }
  };
  var ROUTE_VIEWS = ['home', 'leads', 'triggers', 'seller', 'jobs'];
  var URLQ = (function () { try { return new URLSearchParams(location.search); } catch (e) { return null; } })();
  var RAW_PROFILE = URLQ ? str0(URLQ.get('seller')).trim().toLowerCase() : '';
  var PROFILE = Object.prototype.hasOwnProperty.call(PROFILES, RAW_PROFILE) ? PROFILES[RAW_PROFILE] : null;
  var leaving = false; // set when user confirmed a full navigation away (skip beforeunload prompt)
  function str0(x) { return (x === null || x === undefined) ? '' : String(x); }
  function profileHref(id, hash) { return './index.html?seller=' + encodeURIComponent(id) + (hash || '#home'); }
  function customersHref(id) { return './customers.html?seller=' + encodeURIComponent(id); }
  function leadDbHref(id) { return './lead-db.html?seller=' + encodeURIComponent(id); } // unified lead DB (canonical; replaces separate proposal queue)
  function pickerHref() { return './index.html'; }
  function validHash(hs) {
    var raw = str0(hs).replace(/^#/, '');
    try { raw = decodeURIComponent(raw); } catch (e) { return null; }
    var v = raw.split('/')[0];
    return ROUTE_VIEWS.indexOf(v) >= 0 ? '#' + raw : null;
  }
  var MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

  var SELLER_FIELDS = [
    { key: 'name', label: '회사명', hint: '판매하는 회사 또는 브랜드 이름', long: false },
    { key: 'product', label: '제품·서비스', hint: '무엇을 판매하나요?', long: true },
    { key: 'purpose', label: '영업 목적', hint: '이번 영업으로 얻고 싶은 결과', long: true },
    { key: 'target', label: '타깃 고객', hint: '업종, 규모, 담당자 직무 등', long: true },
    { key: 'price', label: '가격', hint: '가격대 또는 과금 방식', long: false },
    { key: 'history', label: '연혁', hint: '설립, 주요 이력', long: true },
    { key: 'revenue', label: '매출', hint: '공개 가능한 매출 규모', long: false },
    { key: 'hiring', label: '채용', hint: '팀 규모, 채용 현황', long: false },
    { key: 'competitors', label: '경쟁사', hint: '비교 대상과 차별점', long: true },
    { key: 'about', label: '회사 소개', hint: '메일과 제안서에 쓸 소개 문구', long: true },
    { key: 'proof', label: '성과·근거', hint: '고객 사례, 수치, 인증 등 실제 근거', long: true }
  ];

  var LEAD_STATUS = { 'new': '새 리드', reviewed: '검토 완료', excluded: '제외' };
  var TRIGGER_STATUS = { proposed: '승인 대기', active: '활성', rejected: '거절됨' };

  var S = {
    data: null,
    error: null,
    loading: false,
    lastOk: null,
    busy: 0,
    route: { view: 'home', id: null },
    leadFilter: 'new',
    leadQuery: '',
    jobFilter: 'all',
    leadDrafts: {},       // id -> {mailSubject, mailBody, proposal}
    sellerDraft: null,    // {field: value}
    triggerDraft: { title: '', query: '', source: '', reason: '' },
    trigLastSaved: null,  // browser mode: last draft saved on this device (offered for Relay copy)
    trigDraftNote: '',
    instructionDraft: '',
    trigStatus: 'all',
    trigCategory: 'all',
    trigConnector: 'all',
    trigQuery: '',
    trigOpen: {},
    cmp: { text: '', busy: false, err: '', status: '', drafts: [], saving: {}, focus: false, unavail: false },
    bg: { state: 'idle', data: null } // ViewX background collection status (read-only, same-origin)
  };

  // ---------- tiny DOM helpers ----------
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = String(v);
        else if (k === 'value') el.value = String(v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { append(el, k); }); return; }
    if (kid instanceof Node) el.appendChild(kid);
    else el.appendChild(document.createTextNode(String(kid)));
  }
  function arr(x) { return Array.isArray(x) ? x : []; }
  function str(x) { return (x === null || x === undefined) ? '' : String(x); }
  function has(x) { return str(x).trim() !== ''; }
  function sys() { return (S.data && S.data.system && typeof S.data.system === 'object') ? S.data.system : {}; }
  function isBrowser() { return sys().mode === 'browser'; }
  function savedHere() { return isBrowser() ? '이 기기에 저장된 내용과 같습니다.' : '저장된 내용과 같습니다.'; }
  var RELAY_HREF = 'https://jayden-ai-macstudio.tailb8375a.ts.net/';

  function safeUrl(u) {
    if (!has(u)) return null;
    try {
      var url = new URL(str(u).trim(), location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
    } catch (e) { return null; }
  }
  function extLink(u, label) {
    var href = safeUrl(u);
    if (!href) return has(u) ? h('span', { class: 'muted', title: '열 수 없는 주소' }, str(u)) : null;
    return h('a', { href: href, target: '_blank', rel: 'noopener noreferrer nofollow', class: 'ext' }, label || hostOf(href));
  }
  function hostOf(href) {
    try { return new URL(href).host.replace(/^www\./, ''); } catch (e) { return href; }
  }

  function parseDate(v) {
    if (!has(v)) return null;
    var d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  var fmtFull = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  var fmtDay = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
  function fmtDate(v, dayOnly) {
    if (!has(v)) return null;
    var d = parseDate(v);
    if (!d) return str(v);
    var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str(v).trim());
    return (dayOnly || dateOnly) ? fmtDay.format(d) : fmtFull.format(d);
  }
  function relTime(v) {
    var d = parseDate(v);
    if (!d) return null;
    var diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 0) return fmtDate(v);
    if (diff < 60) return '방금 전';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400) return Math.floor(diff / 3600) + '시간 전';
    if (diff < 86400 * 7) return Math.floor(diff / 86400) + '일 전';
    return fmtDate(v, true);
  }

  // ---------- state accessors ----------
  function seller() { return (S.data && S.data.seller && typeof S.data.seller === 'object') ? S.data.seller : {}; }
  function triggers() { return arr(S.data && S.data.triggers).filter(function (t) { return t && typeof t === 'object'; }); }
  function leads() { return arr(S.data && S.data.leads).filter(function (l) { return l && typeof l === 'object'; }); }
  function jobs() { return arr(S.data && S.data.jobs).filter(function (j) { return j && typeof j === 'object'; }); }
  function triggerById(id) { return triggers().find(function (t) { return str(t.id) === str(id); }) || null; }
  function leadById(id) { return leads().find(function (l) { return str(l.id) === str(id); }) || null; }
  function leadStatus(l) { return LEAD_STATUS[l.status] ? l.status : 'new'; }
  function byDateDesc(field) {
    return function (a, b) {
      var da = parseDate(a[field]), db = parseDate(b[field]);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    };
  }

  function jobState(status) {
    var s = str(status).toLowerCase();
    if (['queued', 'pending', 'waiting', 'scheduled', 'new'].indexOf(s) >= 0) return { key: 'queued', label: '대기 중' };
    if (['running', 'in_progress', 'processing', 'working', 'started'].indexOf(s) >= 0) return { key: 'running', label: '진행 중' };
    if (['done', 'completed', 'complete', 'succeeded', 'success', 'ok', 'finished'].indexOf(s) >= 0) return { key: 'done', label: '완료' };
    if (['failed', 'error', 'errored', 'cancelled', 'canceled', 'timeout'].indexOf(s) >= 0) return { key: 'failed', label: s === 'cancelled' || s === 'canceled' ? '취소됨' : '실패' };
    return { key: 'other', label: has(status) ? str(status) : '상태 미상' };
  }
  function jobKind(kind) {
    var map = { collect: '수집', instruction: '지시', expand: '트리거 확장', document: '문서 처리', seller: '판매자 정보', trigger: '트리거' };
    return map[str(kind)] || (has(kind) ? str(kind) : '작업');
  }
  function jobView(j) {
    if (j && j.localOnly && j.kind === 'instruction') return { key: 'local', label: '이 기기 메모 · 전달 안 됨' };
    var st = jobState(j && j.status);
    if (j && j.localOnly && st.key === 'done') return { key: 'done', label: '완료 · 이 기기' };
    return st;
  }
  function isOpenJob(j) { var k = jobView(j).key; return k === 'queued' || k === 'running'; }

  // ---------- dirty / editing tracking ----------
  function leadDraftDirty(id) {
    var d = S.leadDrafts[id];
    var l = leadById(id);
    if (!d) return false;
    if (!l) return true;
    var b = leadBase(l);
    return DRAFT_KEYS.some(function (k) { return d[k] !== b[k]; });
  }
  var DRAFT_KEYS = ['mailSubject', 'mailBody', 'proposal'];
  var briefCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
  // Generated brief (lead-brief.js); null if the module is missing or throws -> fallback to stored lead fields.
  function leadBrief(l) {
    if (briefCache && briefCache.has(l)) return briefCache.get(l);
    var b = null;
    try {
      if (window.LeadmeshBrief && typeof window.LeadmeshBrief.build === 'function') {
        b = window.LeadmeshBrief.build(l, { profileId: PROFILE.id, seller: seller(), trigger: has(l.triggerId) ? triggerById(l.triggerId) : null });
        if (!b || typeof b !== 'object') b = null;
      }
    } catch (e) { b = null; }
    if (briefCache) briefCache.set(l, b);
    return b;
  }
  // Baseline per draft field: user-edited fields keep the stored value (never overwritten);
  // untouched engine defaults are replaced by the generated tailored value when available.
  function leadBase(l) {
    var b = leadBrief(l);
    var ed = (l.edited && typeof l.edited === 'object') ? l.edited : {};
    var out = {};
    DRAFT_KEYS.forEach(function (k) {
      out[k] = (!ed[k] && b && has(b[k])) ? str(b[k]) : str(l[k]);
    });
    return out;
  }
  function sellerDirty() {
    if (!S.sellerDraft) return false;
    var s = seller();
    return SELLER_FIELDS.some(function (f) { return S.sellerDraft[f.key] !== str(s[f.key]); });
  }
  function triggerDraftDirty() {
    var d = S.triggerDraft;
    return has(d.title) || has(d.query) || has(d.source) || has(d.reason);
  }
  function dirtyLeadIds() { return Object.keys(S.leadDrafts).filter(leadDraftDirty); }
  function isDirty() {
    return dirtyLeadIds().length > 0 || sellerDirty() || triggerDraftDirty() || has(S.instructionDraft) || (PROFILE && PROFILE.id === 'viewx' && has(S.cmp.text));
  }
  function isTyping() {
    var a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  }

  // ---------- network ----------
  async function refresh(opts) {
    opts = opts || {};
    if (S.loading) return;
    S.loading = true;
    updateSync();
    try {
      var data = await T.getState();
      S.data = data;
      S.error = null;
      S.lastOk = new Date();
      pruneDrafts();
    } catch (e) {
      S.error = e && e.message ? e.message : '상태를 불러오지 못했습니다.';
      if (opts.manual) toast(S.error, 'error');
    } finally {
      S.loading = false;
      render();
    }
  }

  function pruneDrafts() {
    Object.keys(S.leadDrafts).forEach(function (id) {
      if (!leadDraftDirty(id)) delete S.leadDrafts[id];
    });
    if (S.sellerDraft && !sellerDirty()) S.sellerDraft = null;
  }

  async function doAction(payload, okMsg, btn) {
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    S.busy++;
    updateSync();
    try {
      await T.action(payload);
      if (okMsg) toast(okMsg, 'ok');
      S.busy--;
      await refresh();
      return true;
    } catch (e) {
      S.busy--;
      toast((e && e.message) ? e.message : '요청이 실패했습니다.', 'error');
      if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
      updateSync();
      return false;
    }
  }

  // ---------- toasts / utilities ----------
  function toast(msg, kind) {
    var box = document.getElementById('toasts');
    var t = h('div', { class: 'toast toast-' + (kind || 'info') }, msg);
    box.appendChild(t);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(function () { t.classList.add('out'); }, kind === 'error' ? 6500 : 3500);
    setTimeout(function () { t.remove(); }, kind === 'error' ? 7000 : 4000);
  }

  async function copyText(text, what) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = h('textarea', { class: 'offscreen', readonly: true });
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy');
      }
      toast((what || '내용') + '을(를) 복사했습니다.', 'ok');
    } catch (e) {
      toast('복사하지 못했습니다. 직접 선택해서 복사하세요.', 'error');
    }
  }

  function downloadText(filename, text) { downloadBlob(filename, '\ufeff' + text, 'text/plain;charset=utf-8'); }
  function downloadBlob(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: filename, class: 'offscreen' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function safeFileName(s) {
    return (str(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 60)) || 'leadmesh';
  }

  // ---------- local trigger draft (this device only; survives reload and failed generation/save) ----------
  function draftStore() { try { return window.localStorage; } catch (e) { return null; } }
  function draftKey() { return TD.key(PROFILE && PROFILE.id); }
  function persistDraft() {
    var st = draftStore();
    if (!st) { S.trigDraftNote = '이 브라우저는 임시 저장을 지원하지 않습니다. 입력한 내용은 이 화면을 닫으면 사라집니다.'; return; }
    var empty = !triggerDraftDirty() && !has(S.cmp && S.cmp.text);
    var ok = empty ? TD.clear(st, draftKey()) : TD.save(st, draftKey(), { form: S.triggerDraft, text: S.cmp ? S.cmp.text : '' });
    S.trigDraftNote = empty ? '' : (ok ? '입력 내용은 이 기기에 임시 저장됩니다. (아직 트리거로 저장되지 않았습니다)' : '임시 저장에 실패했습니다(저장 공간 부족 또는 차단). 화면을 닫기 전에 내용을 복사해 두세요.');
    var el = document.getElementById('trig-draft-note'); if (el) el.textContent = S.trigDraftNote;
  }
  function restoreDraft() {
    var st = draftStore(); if (!st) return;
    var o = TD.load(st, draftKey()); if (!o) return;
    if (!triggerDraftDirty()) S.triggerDraft = o.form;
    if (S.cmp && !has(S.cmp.text)) S.cmp.text = o.text.slice(0, 1200);
    if (triggerDraftDirty() || has(o.text)) S.trigDraftNote = '이전에 작성하던 내용을 이 기기에서 복원했습니다. (아직 트리거로 저장되지 않았습니다)';
  }

  // ---------- ViewX trigger summary + local activity audit ----------
  // Pure mapping: review = proposed rules, done = active + rejected. Unknown/missing status counts as proposed (same as trigStatusKey).
  function viewxTriggerSummary(list) {
    var c = { review: 0, done: 0, active: 0, rejected: 0 };
    (Array.isArray(list) ? list : []).forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      var st = t.status === 'active' || t.status === 'rejected' ? t.status : 'proposed';
      if (st === 'proposed') c.review++;
      else { c.done++; c[st]++; }
    });
    return c;
  }
  var ACTIVITY_KEY = 'leadmesh.viewx.trigger-activity.v1';
  function logTriggerActivity(type, subject) {
    if (!PROFILE || PROFILE.id !== 'viewx') return;
    try {
      var list = JSON.parse(localStorage.getItem(ACTIVITY_KEY) || '[]');
      if (!Array.isArray(list)) list = [];
      list.push({ at: new Date().toISOString(), type: type, subject: safeText(subject, 120) });
      localStorage.setItem(ACTIVITY_KEY, JSON.stringify(list.slice(-100)));
    } catch (e) {}
  }

  // ---------- routing ----------
  function parseRoute() {
    var raw = decodeURIComponent((location.hash || '#home').slice(1));
    var parts = raw.split('/');
    var view = ['home', 'leads', 'triggers', 'seller', 'jobs'].indexOf(parts[0]) >= 0 ? parts[0] : 'home';
    return { view: view, id: parts.length > 1 && parts[1] ? parts.slice(1).join('/') : null };
  }

  // ---------- chrome (nav + sync) ----------
  function renderNav() {
    var nav = document.getElementById('nav');
    if (PROFILE && PROFILE.id === 'viewx') {
      var sm = viewxTriggerSummary(profileTriggers());
      var vitems = [
        { href: '#triggers/review', label: '트리거', icon: '⚡', badge: sm.review, active: S.route.view === 'triggers' },
        { href: './lead-db.html?seller=viewx&stage=review', label: '리드', icon: '◎', badge: 0, guard: guardLeadDb },
        { href: './customers.html?seller=viewx', label: '고객 DB', icon: '▤', badge: 0, guard: guardCustomers }
      ];
      nav.classList.add('nav-3');
      nav.replaceChildren.apply(nav, vitems.map(function (it) {
        return h('a', { href: it.href, onclick: it.guard || null, class: 'nav-item' + (it.active ? ' active' : ''), 'aria-current': it.active ? 'page' : null },
          h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, it.icon),
          h('span', { class: 'nav-label' }, it.label),
          it.badge ? h('span', { class: 'nav-badge', 'aria-hidden': 'true' }, it.badge > 99 ? '99+' : it.badge) : null,
          it.badge ? h('span', { class: 'offscreen' }, ' ' + it.badge + '건') : null);
      }));
      return;
    }
    var newLeads = leads().filter(function (l) { return leadStatus(l) === 'new'; }).length;
    var proposed = profileTriggers().filter(function (t) { return t.status === 'proposed'; }).length;
    var openJobs = jobs().filter(isOpenJob).length;
    var items = [
      { v: 'home', label: '홈', icon: '⌂', badge: 0 },
      { v: 'leads', label: '리드', icon: '◎', badge: newLeads },
      { v: 'triggers', label: '트리거', icon: '⚡', badge: proposed },
      { v: 'seller', label: '판매자', icon: '▣', badge: 0 },
      { v: 'jobs', label: '작업', icon: '☰', badge: openJobs }
    ];
    nav.replaceChildren.apply(nav, items.map(function (it) {
      var active = S.route.view === it.v;
      var isLead = it.v === 'leads' && PROFILE;
      return h('a', { href: isLead ? leadDbHref(PROFILE.id) : '#' + it.v, onclick: isLead ? guardLeadDb : null, class: 'nav-item' + (active ? ' active' : ''), 'aria-current': active ? 'page' : null },
        h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, it.icon),
        h('span', { class: 'nav-label' }, it.label),
        it.badge ? h('span', { class: 'nav-badge', 'aria-hidden': 'true' }, it.badge > 99 ? '99+' : it.badge) : null,
        it.badge ? h('span', { class: 'offscreen' }, ' ' + it.badge + '건') : null);
    }));
  }

  function updateSync() {
    var el = document.getElementById('sync-status');
    var btn = document.getElementById('refresh-btn');
    var parts = [];
    var cls = 'sync';
    if (S.loading) parts.push('동기화 중…');
    else if (S.busy) parts.push('요청 처리 중…');
    else if (S.error && S.data) { parts.push('연결 오류'); cls += ' sync-error'; }
    else if (S.error) { parts.push('불러오기 실패'); cls += ' sync-error'; }
    else if (S.data && isBrowser()) parts.push('이 기기에만 저장 · 동기화 없음');
    else if (S.data) {
      var u = S.data.updatedAt ? relTime(S.data.updatedAt) : null;
      parts.push(u ? '데이터 갱신 ' + u : '갱신 시각 정보 없음');
    }
    if (!S.loading && isDirty() && !isBrowser()) parts.push('편집 중 · 자동 갱신 멈춤');
    else if (!S.loading && isDirty()) parts.push('저장 안 한 편집 있음');
    parts.push('공개 공유본 · 운영 권한이 필요한 기능은 원본에서만 사용 가능'); el.textContent = parts.join(' · ');
    el.className = cls;
    if (S.data && S.data.updatedAt) el.title = (isBrowser() ? '이 기기 데이터 갱신: ' : '데이터 갱신: ') + (fmtDate(S.data.updatedAt) || '') + (S.lastOk ? '\n마지막 확인: ' + fmtFull.format(S.lastOk) : '');
    btn.disabled = S.loading;
  }

  // ---------- render ----------
  var lastRenderedView = null;
  function render() {
    S.route = parseRoute();
    renderNav();
    updateSync();
    var main = document.getElementById('main');
    var sameView = lastRenderedView === S.route.view + '/' + (S.route.id || '');
    var y = window.scrollY;
    var content;
    if (!S.data && S.loading) content = h('div', { class: 'loading-card', role: 'status' }, '상태를 불러오는 중입니다…');
    else if (!S.data && S.error) content = fatalError();
    else if (!S.data) content = h('div', { class: 'loading-card', role: 'status' }, '상태를 불러오는 중입니다…');
    else {
      var view = { home: viewHome, leads: viewLeads, triggers: viewTriggers, seller: viewSeller, jobs: viewJobs }[S.route.view] || viewHome;
      var compactNotice = PROFILE && PROFILE.id === 'viewx' && S.route.view === 'home';
      content = h('div', { class: 'view view-' + S.route.view }, profileMismatchBanner(), S.error ? staleBanner() : null, isBrowser() && !compactNotice ? modeBanner() : null, view(), isBrowser() && compactNotice ? modeBanner(true) : null);
    }
    var focused = rememberFocus();
    main.replaceChildren(content);
    restoreFocus(focused);
    if (sameView) window.scrollTo(0, y);
    else { window.scrollTo(0, 0); }
    lastRenderedView = S.route.view + '/' + (S.route.id || '');
  }

  function rememberFocus() {
    var a = document.activeElement;
    if (!a || !a.id || !document.getElementById('main').contains(a)) return null;
    var f = { id: a.id };
    if (typeof a.selectionStart === 'number') { f.s = a.selectionStart; f.e = a.selectionEnd; }
    return f;
  }
  function restoreFocus(f) {
    if (!f) return;
    var el = document.getElementById(f.id);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof f.s === 'number' && el.setSelectionRange) { try { el.setSelectionRange(f.s, f.e); } catch (e) { /* ignore */ } }
  }

  function fatalError() {
    return h('section', { class: 'card error-card', role: 'alert' },
      h('h1', null, '대시보드 상태를 불러오지 못했습니다'),
      h('p', null, S.error),
      h('p', { class: 'muted' }, '연결 상태를 확인한 뒤 다시 시도하세요. 표시할 데이터가 없어 화면을 비워 두었습니다. 추가 요청은 Aside Relay에서 할 수 있습니다.'),
      h('a', { class: 'btn', href: RELAY_HREF, target: '_blank', rel: 'noopener' }, 'Aside Relay 열기'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: function () { refresh({ manual: true }); } }, '다시 시도'));
  }
  function modeBanner(compact) {
    var d = sys().discovery || {};
    var at = d.generatedAt ? fmtDate(d.generatedAt) : null;
    var lim = arr(sys().limitations).filter(has);
    return h('details', { class: 'mode-banner' + (compact ? ' mode-note' : '') },
      compact ? h('summary', null, h('span', null, '이 브라우저에만 저장')) : h('summary', null,
        h('strong', null, '브라우저 모드'),
        h('span', null, ' · 이 기기에만 저장, 서버 동기화 없음 · 수집은 게시된 공개 기록 재확인')),
      h('div', { class: 'mode-body small' },
        h('ul', null,
          h('li', null, '입력·편집·승인은 이 브라우저에만 저장됩니다. 다른 기기나 Mac Studio와 공유되지 않습니다.'),
          h('li', null, '리드 수집 버튼은 새 웹 검색을 하지 않습니다. 이미 게시된 공개 기록' + (at ? '(' + at + ' 기준)' : '') + '을 다시 대조합니다.'),
          h('li', null, 'AI 작성·원격 작업이 필요하면 Aside Relay에서 요청하세요.'),
          lim.map(function (t) { return h('li', { class: 'muted' }, str(t)); })),
        d.status === 'unavailable' || d.status === 'stale'
          ? h('p', { class: 'warn-text' }, d.status === 'stale' ? '공개 기록을 새로 읽지 못해 이전에 받은 기록을 쓰고 있습니다.' : '공개 기록을 불러오지 못했습니다.') : null,
        h('a', { class: 'btn btn-sm btn-primary', href: RELAY_HREF, target: '_blank', rel: 'noopener' }, 'Aside Relay에서 요청하기')));
  }
  function staleBanner() {
    return h('div', { class: 'banner banner-error', role: 'alert' },
      h('span', null, '최신 상태를 불러오지 못했습니다: ' + S.error + (S.lastOk ? ' (마지막 성공 ' + fmtFull.format(S.lastOk) + ' 기준으로 표시 중)' : '')),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: function () { refresh({ manual: true }); } }, '다시 시도'));
  }

  function pageHead(title, sub, actions) {
    return h('div', { class: 'page-head' },
      h('div', null, h('h1', null, title), sub ? h('p', { class: 'muted' }, sub) : null),
      actions ? h('div', { class: 'page-actions' }, actions) : null);
  }
  function empty(title, desc, action) {
    return h('div', { class: 'empty' }, h('strong', null, title), desc ? h('p', null, desc) : null, action || null);
  }
  function badge(text, kind) { return h('span', { class: 'badge badge-' + kind }, text); }

  // ---------- home ----------
  function viewHome() {
    if (PROFILE && PROFILE.id === 'viewx' && window.LeadmeshViewXHome && typeof window.LeadmeshViewXHome.render === 'function') {
      try {
        var all = profileTriggers();
        var node = window.LeadmeshViewXHome.render({
          triggerCounts: viewxTriggerSummary(all), triggerRules: all, background: S.bg && S.bg.data,
          hooks: { weeklyIdeaCount: weeklyNewCount(), weeklyIdeaNote: '주간 제안은 검토 단계에서 관리하며 규칙 건수와 별도 집계입니다.', navigate: function (h2) { location.hash = h2; } }
        });
        if (node && node.nodeType === 1) return node;
      } catch (e) { /* fall back to built-in home */ }
    }
    var ls = leads();
    var newL = ls.filter(function (l) { return leadStatus(l) === 'new'; });
    var reviewed = ls.filter(function (l) { return leadStatus(l) === 'reviewed'; });
    var proposed = profileTriggers().filter(function (t) { return t.status === 'proposed'; });
    var active = profileTriggers().filter(function (t) { return t.status === 'active'; });
    var js = jobs();
    var open = js.filter(isOpenJob);
    var failed = js.filter(function (j) { return jobView(j).key === 'failed'; });
    var missing = SELLER_FIELDS.filter(function (f) { return !has(seller()[f.key]); });
    var drafts = dirtyLeadIds();

    var todo = [];
    if (drafts.length) todo.push({ tone: 'warn', title: '저장하지 않은 편집 ' + drafts.length + '건', desc: '메일·제안서 편집 내용이 아직 저장되지 않았습니다.', go: '#leads/' + encodeURIComponent(drafts[0]), btn: '이어서 편집' });
    if (newL.length) todo.push({ tone: 'primary', title: '새 리드 ' + newL.length + '건 검토', desc: '근거와 메일 초안을 확인하고 검토 완료 또는 제외로 정리하세요.', go: '#leads', btn: '검토하기' });
    if (proposed.length) todo.push({ tone: 'primary', title: '트리거 아이디어 ' + proposed.length + '건 승인 대기', desc: '승인해야 수집 대상에 포함됩니다.', go: '#triggers', btn: '승인·거절' });
    if (!active.length) todo.push({ tone: 'warn', title: '활성 트리거가 없습니다', desc: '수집을 요청해도 찾을 기준이 없습니다. 트리거를 추가하거나 승인하세요.', go: '#triggers', btn: '트리거 관리' });
    if (missing.length) todo.push({ tone: missing.length > 5 ? 'warn' : 'info', title: '판매자 정보 ' + missing.length + '개 항목 비어 있음', desc: '비어 있는 항목: ' + missing.slice(0, 4).map(function (f) { return f.label; }).join(', ') + (missing.length > 4 ? ' 외' : '') + '. 메일 품질에 직접 영향을 줍니다.', go: '#seller', btn: '채우기' });
    if (failed.length) todo.push({ tone: 'danger', title: '실패한 작업 ' + failed.length + '건', desc: '결과 메시지를 확인하고 필요하면 다시 요청하세요.', go: '#jobs', btn: '확인' });

    var name = has(seller().name) ? str(seller().name) : null;

    return h('div', { class: 'stack' },
      pageHead(PROFILE.name + ' 영업 현황',
        (name ? '회사: ' + name + ' · ' : '') + PROFILE.kind + ' · ' + (S.data.updatedAt ? '데이터 기준: ' + fmtDate(S.data.updatedAt) : '데이터 갱신 시각이 제공되지 않았습니다.')),
      h('section', { class: 'stats', 'aria-label': '요약 수치' },
        stat('새 리드', newL.length, '#leads'),
        stat('검토 완료', reviewed.length, '#leads'),
        stat('활성 트리거', active.length, '#triggers'),
        stat('진행·대기 작업', open.length, '#jobs')),
      h('section', { class: 'card' },
        h('h2', null, '지금 할 일'),
        todo.length
          ? h('ul', { class: 'todo' }, todo.map(function (t) {
            return h('li', { class: 'todo-item tone-' + t.tone },
              h('div', { class: 'todo-text' }, h('strong', null, t.title), h('p', null, t.desc)),
              h('a', { class: 'btn btn-sm', href: t.go }, t.btn));
          }))
          : empty('지금 처리할 항목이 없습니다', '새 리드가 들어오면 여기에 표시됩니다.')),
      bgStatusCard(),
      h('div', { class: 'grid-2' },
        collectCard(),
        instructionCard(true)),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, '최근 새 리드'), h('a', { href: '#leads', class: 'link' }, '기존 초안·상세')),
        newL.length
          ? h('ul', { class: 'lead-mini' }, newL.slice().sort(byDateDesc('observedAt')).slice(0, 5).map(leadMini))
          : empty('검토할 새 리드가 없습니다', active.length ? '수집을 요청하면 활성 트리거 기준으로 새 리드를 찾습니다.' : '먼저 트리거를 활성화하세요.')));
  }
  function stat(label, n, href) {
    return h('a', { class: 'stat', href: href }, h('span', { class: 'stat-n' }, n), h('span', { class: 'stat-l' }, label));
  }
  function leadMini(l) {
    return h('li', null, h('a', { href: '#leads/' + encodeURIComponent(str(l.id)), class: 'lead-mini-item' },
      h('div', { class: 'lm-top' }, h('strong', null, has(l.company) ? str(l.company) : '회사명 없음'),
        h('span', { class: 'muted small' }, l.observedAt ? '관측 ' + relTime(l.observedAt) : '관측일 미상')),
      has(l.event) ? h('div', { class: 'lm-event' }, str(l.event)) : null,
      has(l.reason) ? h('div', { class: 'muted small clamp-2' }, '왜 지금: ' + str(l.reason)) : null));
  }

  function collectCard() {
    var browser = isBrowser();
    var js = jobs().filter(function (j) { return j.kind === 'collect'; }).sort(byDateDesc('createdAt'));
    var latest = js[0] || null;
    var openCollect = js.filter(isOpenJob);
    var activeCount = profileTriggers().filter(function (t) { return t.status === 'active'; }).length;
    var st = latest ? jobView(latest) : null;
    var disc = sys().discovery || {};
    var lc = sys().lastCollect && typeof sys().lastCollect === 'object' ? sys().lastCollect : null;
    var btn = h('button', {
      type: 'button', class: 'btn btn-primary',
      disabled: openCollect.length > 0 ? true : null,
      onclick: function (ev) {
        if (!browser && !activeCount && !window.confirm('활성 트리거가 없습니다. 그래도 수집을 요청할까요?')) return;
        doAction({ type: 'collect' },
          browser ? '공개 기록 재확인을 마쳤습니다. 결과를 확인하세요.' : '수집 요청을 보냈습니다. 작업 큐에서 진행 상태를 확인하세요.',
          ev.currentTarget);
      }
    }, openCollect.length ? '처리 중' : (browser ? '공개 기록 다시 확인' : '리드 수집 요청'));

    var desc = browser
      ? '새 웹 검색이 아닙니다. 이미 게시된 공개 기록' + (disc.generatedAt ? '(' + fmtDate(disc.generatedAt) + ' 기준)' : '') + '을 내 판매자 정보와 다시 대조해 이 기기 목록에 반영합니다. 새 회사 탐색은 Aside Relay에서 요청하세요.'
      : '활성 트리거 ' + activeCount + '개 기준으로 수집 작업을 큐에 넣습니다. 결과는 작업이 끝난 뒤 리드 목록에 반영됩니다.';

    var resultLine = null;
    if (browser && lc) {
      resultLine = h('div', { class: 'queue-line' },
        '마지막 재확인 ' + (relTime(lc.at) || '') + ': 공개 기록 ' + (Number(lc.scanned) || 0) + '건 중 ' + (Number(lc.matched) || 0) + '건 일치 (새로 추가 ' + (Number(lc.added) || 0) + ', 이미 있음 ' + (Number(lc.alreadyKnown) || 0) + ')',
        arr(lc.limitations).length ? h('div', { class: 'small result' }, arr(lc.limitations).map(str).join(' ')) : null);
    } else if (latest) {
      resultLine = h('div', { class: 'queue-line' }, (browser ? '최근 재확인: ' : '최근 수집 요청: '), badge(st.label, st.key),
        h('span', { class: 'muted small' }, ' ' + (relTime(latest.createdAt) || '요청 시각 미상')),
        has(latest.result) && typeof latest.result !== 'object' ? h('div', { class: 'small result' }, str(latest.result)) : null);
    } else {
      resultLine = h('p', { class: 'small muted' }, browser ? '이 기기에서 아직 재확인하지 않았습니다.' : '아직 수집을 요청한 기록이 없습니다.');
    }
    return h('section', { class: 'card' },
      h('h2', null, browser ? '공개 기록 재확인' : '리드 수집'),
      h('p', { class: 'muted small' }, desc),
      resultLine,
      openCollect.length > 1 ? h('p', { class: 'small muted' }, '대기·진행 중인 수집 작업 ' + openCollect.length + '건') : null,
      h('div', { class: 'row' }, btn,
        browser ? h('a', { href: RELAY_HREF, target: '_blank', rel: 'noopener', class: 'btn btn-ghost' }, '새 탐색은 Relay에서')
          : h('a', { href: '#jobs', class: 'btn btn-ghost' }, '작업 큐 보기')));
  }


  // ---------- background collection status (ViewX only, read-only) ----------
  var BG_URL = './viewx-collection-status.json';
  function bgValid(d) {
    return d && typeof d === 'object' && d.kind === 'leadmesh-viewx-collection-status' && d.version === 1 && d.profile === 'viewx' && Array.isArray(d.activeIds);
  }
  async function loadBgStatus() {
    if (!PROFILE || PROFILE.id !== 'viewx') return; // never fetched for Clipper or the picker
    S.bg.state = 'loading';
    try {
      var r = await fetch(BG_URL, { cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) throw new Error('http ' + r.status);
      var d = await r.json();
      if (!bgValid(d)) throw new Error('schema');
      S.bg = { state: 'ok', data: d };
    } catch (e) { S.bg = { state: 'unavailable', data: null }; }
    if ((S.route.view === 'home' || S.route.view === 'triggers') && !isTyping()) { try { render(); } catch (e2) {} }
  }
  function bgIds(list) {
    var seen = {}, out = [];
    arr(list).forEach(function (x) { var v = str0(x).trim(); if (/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(v) && !seen[v]) { seen[v] = 1; out.push(v); } });
    return out;
  }
  function bgIsCatalog(t) { return t.origin === 'catalog' && t.scope === 'viewx'; }
  function bgLocalActiveIds() { // catalog + viewx scope only; custom triggers are never transferred
    return bgIds(profileTriggers().filter(function (t) { return t.status === 'active' && bgIsCatalog(t); }).map(function (t) { return t.id; }));
  }
  function bgCustomActiveCount() {
    return profileTriggers().filter(function (t) { return t.status === 'active' && !bgIsCatalog(t); }).length;
  }
  function bgRelayText(ids) {
    return '[뷰엑스 백그라운드 수집 승인 목록]\n'
      + (ids.length
        ? '아래 ID 전체를 사용자가 직접 편집한 최종 승인 목록으로 취급해 주세요. 목록에 없는 기존 승인 ID는 해제, 있는 ID는 승인입니다. 확인 후 반영 여부를 알려 주세요.\n'
        : '사용자가 확인한 뜻: 뷰엑스 승인 목록을 비웁니다. 모든 뷰엑스 백그라운드 수집 규칙을 중지해 주세요. 확인 후 반영 여부를 알려 주세요.\n')
      + 'IDs: ' + (ids.length ? ids.join(', ') : '(없음)');
  }
  function bgStatusCard() {
    if (!PROFILE || PROFILE.id !== 'viewx') return null;
    var bg = S.bg, d = bg.data, local = bgLocalActiveIds(), custom = bgCustomActiveCount();
    var body = [];
    if (bg.state === 'ok') {
      var server = bgIds(d.activeIds);
      var onlyLocal = local.filter(function (x) { return server.indexOf(x) < 0; });
      var onlyServer = server.filter(function (x) { return local.indexOf(x) < 0; });
      var hv = Number(d.intervalHours);
      var hasIv = isFinite(hv) && hv > 0 && d.intervalHours !== null && d.intervalHours !== '';
      body.push(h('p', { class: 'small' },
        '서버 기준 승인 ID ' + server.length + '개 · 마지막 점검 ' + (d.checkedAt ? (relTime(d.checkedAt) || fmtDate(d.checkedAt)) : '시각 미상')
        + (d.checkedAt ? ' (' + fmtDate(d.checkedAt) + ')' : '')));
      var n = function (v) { return Number(v) || 0; };
      body.push(h('p', { class: 'small' }, '결과: 공개 기록 ' + n(d.scanned) + '건 확인, ' + n(d.matched) + '건 일치, ',
        n(d.added) > 0 ? h('strong', null, '새로 반영 ' + n(d.added) + '건') : '새로 반영 0건 (변경 없음)'));
      var ageMs = d.checkedAt ? Date.now() - new Date(d.checkedAt).getTime() : NaN;
      if (hasIv && isFinite(ageMs) && ageMs > (hv + 1) * 3600000) body.push(h('p', { class: 'small warn-text' }, '점검 예정 주기 경과: 마지막 점검이 ' + hv + '시간 주기 + 1시간보다 오래되었습니다.'));
      var srcBits = [];
      if (Array.isArray(d.searchedIds)) srcBits.push('원문 점검 규칙 ' + d.searchedIds.length + '개');
      if (d.checkedAt) srcBits.push(fmtDate(d.checkedAt));
      arr(d.limitations).forEach(function (x) { srcBits.push(str(x)); });
      if (Array.isArray(d.searchedIds) || arr(d.limitations).length) body.push(h('p', { class: 'small muted' }, '자료: 원문 점검 결과, 날짜·제한 · ' + srcBits.join(' · ')));
      if (hasIv) body.push(h('p', { class: 'small muted' }, '상태 파일이 알린 점검 주기: 약 ' + hv + '시간마다'));
      if (arr(d.unsupportedIds).length) body.push(h('p', { class: 'small muted' }, '서버가 지원하지 않는 ID ' + arr(d.unsupportedIds).length + '개: ' + bgIds(d.unsupportedIds).slice(0, 5).join(', ')));
      if (onlyLocal.length || onlyServer.length) {
        body.push(h('p', { class: 'small warn-text' }, '이 기기의 기본(카탈로그) 활성 트리거와 서버 목록이 다릅니다 (이 기기에만 ' + onlyLocal.length + '개, 서버에만 ' + onlyServer.length + '개). 다른 기기에서 바꾼 승인은 자동으로 동기화되지 않으며, 이 기기의 승인은 그대로 유지됩니다.'));
      } else if (!custom) {
        body.push(h('p', { class: 'small muted' }, '이 기기의 기본 활성 트리거와 서버 목록이 일치합니다.'));
      }
      if (custom) body.push(h('p', { class: 'small warn-text' }, '직접 추가한 활성 트리거 ' + custom + '개는 Relay 전달이 지원되지 않아, 서버 목록과 일치한다고 볼 수 없고 자동으로 보내지도 않습니다.'));
    } else if (bg.state === 'loading' || bg.state === 'idle') {
      body.push(h('p', { class: 'small muted' }, '상태 확인 중…'));
    } else {
      body.push(h('p', { class: 'small muted' }, '백그라운드 수집 상태를 확인하지 못했습니다. 예약 여부는 미확인이며, 예약되어 있다고 볼 수 없습니다.'));
    }
    var relay = h('details', { class: 'bg-relay' },
      h('summary', { class: 'small' }, '승인 목록을 Relay로 전달 (' + local.length + '개)'),
      h('p', { class: 'small muted' }, '이 기기의 기본(카탈로그) 활성 트리거 ID만 복사합니다(판매자 문서·이름·연락처·직접 추가 트리거는 제외). Relay가 열리면 직접 붙여넣어 보내야 하며, 보내기 전에는 아무것도 바뀌지 않습니다. 보낸 목록은 "내가 편집한 전체 승인 목록"으로 전달됩니다.'),
      local.length ? h('p', { class: 'small bg-ids' }, local.join(', ')) : h('p', { class: 'small warn-text' }, '전달할 기본 활성 트리거가 없습니다. 비어 있는 목록을 보내면 모든 뷰엑스 수집 규칙을 중지하라는 뜻입니다.'),
      local.length
        ? relayCopyLink(function () { return bgRelayText(bgLocalActiveIds()); }, '복사하고 Relay 열기', 'btn btn-xs')
        : h('a', { href: RELAY_HREF, target: '_blank', rel: 'noopener', class: 'btn btn-xs',
          onclick: function (e) {
            if (!window.confirm('빈 승인 목록(IDs: (없음))을 Relay로 보냅니다. 이는 모든 뷰엑스 수집 규칙을 중지한다는 뜻입니다. 계속할까요?')) { e.preventDefault(); return; }
            copyText(bgRelayText([]), '지시 내용');
          } }, '빈 목록 복사하고 Relay 열기 (모두 중지)'));
    return h('section', { class: 'card bg-card' },
      h('div', { class: 'card-head' }, h('h2', null, '백그라운드 수집'),
        h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { loadBgStatus(); } }, '상태 새로고침')),
      body, relay);
  }

  function relayCopyLink(getText, label, cls) {
    return h('a', {
      href: RELAY_HREF, target: '_blank', rel: 'noopener', class: cls || 'btn btn-primary',
      onclick: function () {
        var t = str(getText()).trim();
        if (t) copyText(t, '지시 내용');  // started inside the tap so the clipboard is allowed; navigation continues
      }
    }, label);
  }

  function instructionCard(compact) {
    var id = compact ? 'instr-home' : 'instr-jobs';
    var browser = isBrowser();
    var ta = h('textarea', {
      id: id, rows: compact ? 3 : 5, maxlength: 4000,
      placeholder: '예: 이번 주 신규 투자 유치한 B2B SaaS 기업 위주로 찾아줘',
      oninput: function (e) { S.instructionDraft = e.target.value; updateSync(); if (sendBtn) sendBtn.disabled = !has(S.instructionDraft); }
    });
    ta.value = S.instructionDraft;
    var sendBtn = h('button', {
      type: 'submit', class: browser ? 'btn btn-ghost' : 'btn btn-primary', disabled: has(S.instructionDraft) ? null : true
    }, browser ? '이 기기에 메모만 저장' : '지시 등록');
    var form = h('form', {
      class: 'stack-sm', onsubmit: async function (e) {
        e.preventDefault();
        var text = S.instructionDraft.trim();
        if (!text) return;
        var ok = await doAction({ type: 'instruction', text: text },
          browser ? '이 기기에 메모로 저장했습니다. 어디에도 전달되지 않았습니다.' : '지시를 작업 큐에 등록했습니다.', sendBtn);
        if (ok) { S.instructionDraft = ''; render(); }
      }
    },
      h('label', { for: id, class: 'label' }, browser ? '추가 지시 (Aside Relay로 보내기)' : '작업 지시'),
      ta,
      browser
        ? h('p', { class: 'small muted' }, '이 화면에서는 지시가 전달되지 않습니다. 아래 버튼을 누르면 내용이 복사되고 Aside Relay가 열립니다. Relay 대화창에 붙여 넣어 보내세요.')
        : h('p', { class: 'small muted' }, '휴대폰에서도 여기에 지시를 남기면 작업 큐에 등록됩니다. 처리 상태는 작업 탭에서 확인하세요. 메일은 자동 발송되지 않습니다.'),
      h('div', { class: 'row' },
        browser ? relayCopyLink(function () { return S.instructionDraft; }, has(S.instructionDraft) ? '복사하고 Relay 열기' : 'Aside Relay 열기') : null,
        sendBtn,
        has(S.instructionDraft) ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { S.instructionDraft = ''; render(); } }, '지우기') : null));
    return h('section', { class: 'card' }, compact ? h('h2', null, browser ? '추가 지시' : '지시 남기기') : null, form);
  }

  // ---------- leads ----------
  function filteredLeads() {
    var q = S.leadQuery.trim().toLowerCase();
    return leads().filter(function (l) {
      if (S.leadFilter !== 'all' && leadStatus(l) !== S.leadFilter) return false;
      if (!q) return true;
      return [l.company, l.event, l.reason, l.website].some(function (v) { return str(v).toLowerCase().indexOf(q) >= 0; });
    }).sort(byDateDesc('observedAt'));
  }

  function viewLeads() {
    var id = S.route.id;
    var lead = id ? leadById(id) : null;
    var all = leads();
    var counts = { all: all.length, 'new': 0, reviewed: 0, excluded: 0 };
    all.forEach(function (l) { counts[leadStatus(l)]++; });

    var listBox = h('div', { class: 'lead-list', id: 'lead-list' });
    function fillList() {
      var items = filteredLeads();
      listBox.replaceChildren(items.length
        ? h('ul', { class: 'lead-items' }, items.map(function (l) { return leadRow(l, str(l.id) === str(id)); }))
        : empty(all.length ? '조건에 맞는 리드가 없습니다' : '아직 수집된 리드가 없습니다',
          all.length ? '필터나 검색어를 바꿔 보세요.' : '홈에서 리드 수집을 요청하거나 트리거를 활성화하세요.',
          all.length ? null : h('a', { href: '#home', class: 'btn btn-sm' }, '홈으로')));
    }
    fillList();

    var filters = h('div', { class: 'chips', role: 'group', 'aria-label': '상태 필터' },
      [['new', '새 리드'], ['reviewed', '검토 완료'], ['excluded', '제외'], ['all', '전체']].map(function (f) {
        return h('button', {
          type: 'button', class: 'chip' + (S.leadFilter === f[0] ? ' on' : ''), 'aria-pressed': S.leadFilter === f[0] ? 'true' : 'false',
          onclick: function () { S.leadFilter = f[0]; render(); }
        }, f[1] + ' ' + counts[f[0]]);
      }));
    var search = h('input', {
      id: 'lead-search', type: 'search', class: 'input', placeholder: '회사·이벤트·이유 검색', 'aria-label': '리드 검색',
      oninput: function (e) { S.leadQuery = e.target.value; fillList(); }
    });
    search.value = S.leadQuery;

    var listCol = h('div', { class: 'leads-list-col' }, filters, search, listBox);
    var detailCol;
    if (id && lead) detailCol = h('div', { class: 'leads-detail-col' }, leadDetail(lead));
    else if (id) detailCol = h('div', { class: 'leads-detail-col' }, h('div', { class: 'card' },
      h('a', { href: '#leads', class: 'back' }, '← 리드 목록'),
      empty('리드를 찾을 수 없습니다', '삭제되었거나 주소가 잘못되었습니다.')));
    else detailCol = h('div', { class: 'leads-detail-col detail-placeholder' }, h('div', { class: 'card' }, empty('리드를 선택하세요', '목록에서 리드를 선택하면 근거, 연락 채널, 메일 초안과 제안서를 확인하고 편집할 수 있습니다.')));

    return h('div', { class: 'stack' },
      pageHead('리드', '근거를 확인하고 메일·제안서를 다듬은 뒤 검토 상태를 정리하세요. 발송은 직접 하셔야 합니다.'),
      h('div', { class: 'leads-layout' + (id ? ' has-detail' : '') }, listCol, detailCol));
  }

  function leadRow(l, selected) {
    var st = leadStatus(l);
    var dirty = leadDraftDirty(str(l.id));
    return h('li', null, h('a', {
      href: '#leads/' + encodeURIComponent(str(l.id)),
      class: 'lead-row' + (selected ? ' selected' : ''), 'aria-current': selected ? 'true' : null
    },
      h('div', { class: 'lr-top' },
        h('strong', { class: 'lr-company' }, has(l.company) ? str(l.company) : '회사명 없음'),
        badge(LEAD_STATUS[st], st)),
      has(l.event) ? h('div', { class: 'lr-event clamp-2' }, str(l.event)) : null,
      h('div', { class: 'lr-meta muted small' },
        l.observedAt ? '관측 ' + (relTime(l.observedAt) || '') : '관측일 미상',
        dirty ? h('span', { class: 'dirty-dot' }, ' · 저장 안 된 편집') : null)));
  }

  function getLeadDraft(l) {
    var id = str(l.id);
    if (!S.leadDrafts[id]) S.leadDrafts[id] = Object.assign({}, leadBase(l));
    return S.leadDrafts[id];
  }

  function leadDetail(l) {
    var id = str(l.id);
    var st = leadStatus(l);
    var d = getLeadDraft(l);
    var trig = has(l.triggerId) ? triggerById(l.triggerId) : null;

    var saveBtn, revertBtn, dirtyNote;
    function syncDirty() {
      var dirty = leadDraftDirty(id);
      saveBtn.disabled = !dirty;
      revertBtn.disabled = !dirty;
      dirtyNote.textContent = dirty ? '저장하지 않은 변경 사항이 있습니다.' : savedHere();
      dirtyNote.className = 'small ' + (dirty ? 'warn-text' : 'muted');
      updateSync();
    }
    function field(key, label, rows) {
      var fid = 'lead-' + key;
      var el = rows
        ? h('textarea', { id: fid, rows: rows, class: 'input mono-ish', oninput: function (e) { d[key] = e.target.value; syncDirty(); } })
        : h('input', { id: fid, type: 'text', class: 'input', oninput: function (e) { d[key] = e.target.value; syncDirty(); } });
      el.value = d[key];
      return h('div', { class: 'field' }, h('label', { for: fid, class: 'label' }, label), el);
    }

    saveBtn = h('button', {
      type: 'button', class: 'btn btn-primary',
      onclick: async function (e) {
        var base = leadBase(l), payload = { type: 'lead', id: l.id };
        DRAFT_KEYS.forEach(function (k) { if (d[k] !== base[k]) payload[k] = d[k]; });
        var ok = await doAction(payload, '편집 내용을 저장했습니다.', e.currentTarget);
        if (ok) { delete S.leadDrafts[id]; render(); }
      }
    }, isBrowser() ? '이 기기에 저장' : '편집 저장');
    revertBtn = h('button', {
      type: 'button', class: 'btn btn-ghost',
      onclick: function () {
        if (!window.confirm('저장하지 않은 편집 내용을 버리고 저장된 내용으로 되돌릴까요?')) return;
        delete S.leadDrafts[id]; render();
      }
    }, '되돌리기');
    dirtyNote = h('p', { class: 'small muted', 'aria-live': 'polite' });

    function statusBtn(target, label, cls) {
      if (st === target) return null;
      return h('button', {
        type: 'button', class: 'btn ' + cls,
        onclick: function (e) { doAction({ type: 'lead', id: l.id, status: target }, '\'' + LEAD_STATUS[target] + '\'(으)로 표시했습니다.', e.currentTarget); }
      }, label);
    }

    var brief = leadBrief(l) || {};
    var rfp = str(l.triggerId) === 'vx-outsourcing-rfp' || brief.internalOnly === true;
    function short(x) { return has(x) ? str(x).trim() : ''; }
    var reasonText = short(brief.collectionReason) || short(l.reason);
    var checks = arr(brief.checks).map(short).filter(Boolean);
    var title = short(brief.attachmentTitle) || ((has(l.company) ? str(l.company) : '회사명 없음') + ' 제안서');
    var sections = arr(brief.attachmentSections).map(function (x) {
      if (x && typeof x === 'object') return short(x.title || x.heading || x.name) + (has(x.body || x.text) ? ': ' + short(x.body || x.text) : '');
      return short(x);
    }).filter(Boolean);
    var node = h('article', { class: 'card lead-detail' },
      h('a', { href: '#leads', class: 'back' }, '← 리드 목록'),
      h('header', { class: 'ld-head' },
        h('div', null, h('h2', null, has(l.company) ? str(l.company) : '회사명 없음'),
          trig ? h('p', { class: 'small muted' }, '트리거: ', h('a', { href: '#triggers', class: 'link' }, has(trig.title) ? str(trig.title) : str(trig.id)))
            : (has(l.triggerId) ? h('p', { class: 'small muted' }, '트리거 ID: ' + str(l.triggerId)) : null)),
        h('div', { class: 'row' }, badge(LEAD_STATUS[st], st), rfp ? badge('접수·자격 확인 먼저', 'pilot') : null)),

      h('section', { class: 'ld-sec ld-reason', id: 'lead-sec-reason' },
        h('h3', null, '수집 이유'),
        reasonText ? h('p', { class: 'reason' }, reasonText) : h('p', { class: 'muted' }, '수집 이유가 기록되지 않았습니다.')),

      h('section', { class: 'ld-sec ld-strategy', id: 'lead-sec-strategy' },
        h('h3', null, '제안 전략'),
        has(brief.strategy) ? h('p', { class: 'strategy' }, short(brief.strategy)) : h('p', { class: 'muted' }, '생성된 제안 전략이 없습니다. 아래 수집 근거를 확인하세요.'),
        checks.length ? h('ul', { class: 'mini-list checks' }, checks.slice(0, 2).map(function (c) { return h('li', null, c); })) : null,
        checks.length > 2 ? h('details', { class: 'checks-more' },
          h('summary', { class: 'small muted' }, '확인할 점 ' + (checks.length - 2) + '개 더'),
          h('ul', { class: 'mini-list checks' }, checks.slice(2).map(function (c) { return h('li', null, c); }))) : null),

      rfp ? h('div', { class: 'banner banner-warn' }, '입찰(RFP) 리드입니다. 먼저 공고의 접수 방법과 참가 자격을 확인하세요. 이 화면은 아무것도 발송하거나 제출하지 않습니다.') : null,
      h('section', { class: 'ld-sec ld-mail', id: 'lead-sec-mail' },
        h('div', { class: 'card-head' }, h('h3', null, rfp ? '입찰 검토 메모 · 발송용 아님' : '제안 메일 상세'),
          h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { copyText(mailText(d), rfp ? '입찰 검토 메모' : '메일 초안'); } }, rfp ? '메모 복사' : '메일 복사')),
        rfp ? null : h('p', { class: 'small muted' }, '제목과 본문 전체를 수정할 수 있습니다. 복사만 가능하며 이 화면에서는 발송하지 않습니다.'),
        field('mailSubject', '제목', 0),
        field('mailBody', '본문', 12)),

      h('section', { class: 'ld-sec ld-attach', id: 'lead-sec-attach' },
        h('div', { class: 'card-head' }, h('h3', null, rfp ? '내부 검토 자료' : '첨부 제안서'),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { copyText(d.proposal, '제안서'); } }, '복사'),
            h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { downloadText(safeFileName(title) + '.txt', exportText(l, d, title, brief)); } }, '제안서 .txt 다운로드'),
            h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { printLead(l, d, title, brief); } }, '인쇄·PDF'))),
        h('p', { class: 'attach-title' }, title),
        has(brief.attachmentIntro) ? h('p', { class: 'small' }, short(brief.attachmentIntro)) : null,
        sections.length ? h('ol', { class: 'mini-list attach-sections' }, sections.map(function (x) { return h('li', null, x); })) : null,
        h('p', { class: 'small muted' }, rfp ? '내부 검토용입니다. 외부에 제출하거나 보낼 자료가 아닙니다. ' : '', '내려받기·인쇄에는 제안서 내용만 들어갑니다. 메일 본문·연락처·내부 메모는 붙지 않습니다.'),
        field('proposal', '1장 제안서 내용', 16)),

      h('details', { class: 'card fold ld-evidence', id: 'lead-evidence' },
        h('summary', null, '수집 근거 상세'),
        h('div', { class: 'stack-sm' },
          has(l.reason) ? h('p', { class: 'reason' }, str(l.reason)) : null,
          h('dl', { class: 'facts' },
            fact('이벤트', has(l.event) ? str(l.event) : null),
            fact('발생일', fmtDate(l.occurredAt)),
            fact('관측일', fmtDate(l.observedAt)),
            fmtDate(l.occurredAt) || !has(l.occurredAt) ? null : fact('원본 occurredAt', str(l.occurredAt)),
            fmtDate(l.observedAt) || !has(l.observedAt) ? null : fact('원본 observedAt', str(l.observedAt)),
            fact('근거 출처', extLink(l.url, '원문 보기 ↗')),
            has(l.source) ? fact('출처 값', str(l.source)) : null,
            l.publicSource && typeof l.publicSource === 'object' ? fact('공개 기록', h('span', null,
              badge(l.publicSource.verification === 'verified' ? '원문 대조됨' : '미검토', l.publicSource.verification === 'verified' ? 'reviewed' : 'excluded'),
              l.publicSource.discoveryAt ? h('span', { class: 'muted small' }, ' ' + fmtDate(l.publicSource.discoveryAt) + ' 게시본') : null)) : null,
            fact('웹사이트', extLink(l.website)),
            fact('업무 연락처', has(l.contact) ? h('span', { class: 'contact' }, h('span', { class: 'selectable' }, str(l.contact)),
              h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { copyText(str(l.contact), '연락처'); } }, '복사')) : null),
            fact('문의 채널', extLink(l.contactUrl, '문의 페이지 열기 ↗')),
            fact('메모', has(l.contactNote) ? str(l.contactNote) : null)),
          has(l.evidence) ? h('blockquote', { class: 'evidence' }, str(l.evidence)) : null,
          l.publicSource && has(l.publicSource.evidence) && str(l.publicSource.evidence).trim() !== str(l.evidence).trim() ? h('blockquote', { class: 'evidence' }, str(l.publicSource.evidence)) : null,
          h('p', { class: 'small muted' }, '공개된 업무용 채널만 사용하세요. 이 화면에서는 메일을 발송하지 않습니다.'))),

      h('div', { class: 'savebar' }, dirtyNote, h('div', { class: 'row' }, revertBtn, saveBtn)),

      h('section', { class: 'ld-sec review' },
        h('h3', null, '검토'),
        h('p', { class: 'small muted' }, '상태 변경은 편집 저장과 별개입니다. 편집 내용은 먼저 저장하세요.'),
        h('div', { class: 'row' },
          statusBtn('reviewed', '검토 완료로 표시', 'btn-primary'),
          statusBtn('excluded', '제외', 'btn-danger'),
          statusBtn('new', '새 리드로 되돌리기', 'btn-ghost'))));
    syncDirty();
    return node;
  }

  function fact(label, value) {
    return [h('dt', null, label), h('dd', null, value === null || value === undefined || value === '' ? h('span', { class: 'muted' }, '정보 없음') : value)];
  }
  function mailText(d) { return '제목: ' + d.mailSubject + '\n\n' + d.mailBody; }

  // Proposal-only export: title, optional intro, proposal body. No mail draft, contact, dates or notes.
  function exportText(l, d, title, brief) {
    var lines = [title || ((has(l.company) ? str(l.company) : '회사명 없음') + ' 제안서')];
    if (has(seller().name)) lines.push('작성: ' + str(seller().name));
    lines.push('');
    lines.push(has(d.proposal) ? d.proposal : '(제안서 내용 없음)');
    lines.push('');
    return lines.join('\n');
  }

  function printLead(l, d, title, brief) {
    var area = document.getElementById('print-area');
    area.replaceChildren(
      h('h1', null, title || ((has(l.company) ? str(l.company) : '회사명 없음') + ' 제안서')),
      has(seller().name) ? h('p', { class: 'meta' }, '작성: ' + str(seller().name)) : null,
      h('section', null, h('div', { class: 'pre' }, has(d.proposal) ? d.proposal : '(제안서 내용 없음)')));
    document.body.classList.add('printing');
    var cleanup = function () { document.body.classList.remove('printing'); area.replaceChildren(); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    setTimeout(function () { window.print(); setTimeout(function () { if (document.body.classList.contains('printing')) cleanup(); }, 1000); }, 50);
  }

  // ---------- weekly trigger ideas (ViewX only, read-only JSON, adds via existing trigger action) ----------
  var IDEAS = { state: 'idle', data: null, open: false, openIds: {}, added: {} };
  function safeText(x, max) { return str0(x).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max || 300); }
  function validateIdeas(d) {
    if (!d || typeof d !== 'object' || d.kind !== 'leadmesh-viewx-trigger-ideas' || d.version !== 1 || !Array.isArray(d.ideas)) return null;
    var seen = {}, out = [];
    d.ideas.forEach(function (i) {
      if (!i || typeof i !== 'object' || out.length >= 8) return;
      var id = safeText(i.id, 60);
      if (!/^[A-Za-z0-9_-]{1,60}$/.test(id) || seen[id] || i.status !== 'proposed') return;
      var o = { id: id, windowDays: Math.max(1, Math.min(365, Math.round(Number(i.windowDays)) || 14)) };
      ['title', 'plan', 'signal', 'sourceHint', 'query', 'qualify', 'exclude', 'why'].forEach(function (k) { o[k] = safeText(i[k], k === 'query' ? 240 : 400); });
      if (!o.title || !o.query) return;
      seen[id] = 1; out.push(o);
    });
    if (out.length < 1) return null;
    var srcs = [];
    arr(d.sources).slice(0, 8).forEach(function (u) {
      var url = typeof u === 'string' ? u : (u && u.url), label = typeof u === 'object' && u ? safeText(u.title || u.name, 80) : '';
      try { var p = new URL(str0(url)); if (p.protocol === 'https:' || p.protocol === 'http:') srcs.push({ href: p.href, label: label || p.hostname }); } catch (e) {}
    });
    var gen = d.generatedAt ? new Date(d.generatedAt) : null;
    return { ideas: out, sources: srcs, generatedAt: gen && !isNaN(gen) ? gen : null };
  }
  async function loadIdeas() {
    if (!PROFILE || PROFILE.id !== 'viewx' || IDEAS.state !== 'idle') return;
    IDEAS.state = 'loading';
    try {
      var r = await fetch('./viewx-trigger-ideas.json', { method: 'GET', cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) throw new Error('http');
      var v = validateIdeas(await r.json());
      if (!v) throw new Error('schema');
      IDEAS.data = v; IDEAS.state = 'ready';
    } catch (e) { IDEAS.state = 'unavailable'; }
    if (S.route && S.route.view === 'triggers' && !isTyping()) { try { render(); } catch (e2) {} }
  }
  function normKey(x) { return str0(x).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function ideaMatch(i) {
    var q = normKey(i.query), t = normKey(i.title);
    return profileTriggers().find(function (x) { return normKey(x.query) === q || normKey(x.title) === t; }) || null;
  }
  function weeklyNewCount() { // weekly ideas not already a rule (similar ones are not double counted)
    if (!IDEAS.data || IDEAS.state !== 'ready') return 0;
    return IDEAS.data.ideas.filter(function (i) { return !ideaMatch(i); }).length;
  }
  function ideaCard() {
    if (!PROFILE || PROFILE.id !== 'viewx' || IDEAS.state !== 'ready' || !IDEAS.data) return null;
    var D = IDEAS.data;
    var rows = D.ideas.map(function (i) {
      var ex = ideaMatch(i), local = IDEAS.added[i.id];
      var btn, note = null;
      if (ex) {
        var st = trigStatusKey(ex);
        note = h('span', { class: 'idea-state' }, st === 'active' ? '이미 활성 트리거' : st === 'rejected' ? '이미 거절한 트리거' : '이미 검토 목록에 있음');
      } else if (local) note = h('span', { class: 'idea-state' }, '추가 요청함');
      else btn = h('button', { type: 'button', class: 'btn btn-xs btn-primary', onclick: async function (e) {
        var b = e.currentTarget;
        if (ideaMatch(i) || IDEAS.added[i.id]) return;
        IDEAS.added[i.id] = true;
        var ok = await doAction({ type: 'trigger', title: i.title, query: i.query, source: i.sourceHint, reason: ('[주간 제안] ' + i.why + ' / 포함: ' + i.qualify + ' / 제외: ' + i.exclude).slice(0, 900) }, '검토 목록에 추가했습니다. 승인 전에는 수집에 쓰이지 않습니다.', b);
        if (!ok) delete IDEAS.added[i.id];
        render();
      } }, '검토 목록에 추가');
      var on = !!IDEAS.openIds[i.id];
      function row(k, v) { return v ? h('div', { class: 'idea-row' }, h('dt', null, k), h('dd', null, v)) : null; }
      return h('li', { class: 'idea-item' },
        h('div', { class: 'idea-head' },
          h('button', { type: 'button', class: 'idea-toggle', 'aria-expanded': on ? 'true' : 'false', onclick: function () { IDEAS.openIds[i.id] = !on; render(); } },
            h('span', { class: 'idea-title' }, i.title), h('span', { class: 'idea-win small muted' }, i.windowDays + '일 이내 신호')),
          btn || note),
        on ? h('dl', { class: 'idea-detail small' },
          row('제안 행동', i.plan), row('근거 신호', i.signal), row('출처', i.sourceHint),
          row('포함 조건', i.qualify), row('제외 조건', i.exclude), row('이유', i.why), row('검색식', i.query)) : null);
    });
    return h('section', { class: 'card idea-card' },
      h('div', { class: 'idea-top' },
        h('h2', null, '이번 주 트리거 제안 ', h('span', { class: 'count' }, D.ideas.length)),
        h('button', { type: 'button', class: 'btn btn-xs btn-ghost', 'aria-expanded': IDEAS.open ? 'true' : 'false', onclick: function () { IDEAS.open = !IDEAS.open; render(); } }, IDEAS.open ? '접기' : '펼치기')),
      h('p', { class: 'small muted' }, '제안일 ' + (D.generatedAt ? fmtDate(D.generatedAt) : '미상') + ' · 추가해도 승인 대기 상태이며 자동 활성화되지 않습니다.'),
      IDEAS.open ? h('ul', { class: 'idea-list' }, rows) : null,
      IDEAS.open && D.sources.length ? h('p', { class: 'small muted' }, '참고: ', D.sources.map(function (u, n) { return [n ? ' · ' : '', h('a', { href: u.href, target: '_blank', rel: 'noopener noreferrer nofollow' }, u.label)]; }).reduce(function (a, b) { return a.concat(b); }, [])) : null);
  }

  // ---------- triggers ----------
  var CONNECTOR_LABEL = {
    manual: { text: '수동 확인', tone: 'muted', hint: '원문을 사람이 직접 확인합니다. 자동 수집 연결이 아닙니다.' },
    curated: { text: '큐레이션 목록', tone: 'info', hint: '정리된 공개 목록·캐시를 대조합니다. 실시간 연결이 아닙니다.' },
    rss: { text: 'RSS', tone: 'info', hint: '공개 피드 기반 연결입니다.' },
    api: { text: 'API', tone: 'info', hint: 'API 기반 연결입니다.' },
    search: { text: '웹 검색', tone: 'info', hint: '원격 작업에서 웹 검색으로 확인합니다.' }
  };
  var PRIORITY_LABEL = { 1: '우선 1', 2: '우선 2', 3: '우선 3' };
  function trigPriority(t) { var p = Number(t.priority); return p >= 1 && p <= 3 ? Math.round(p) : null; }
  function trigConnector(t) { return has(t.connector) ? str(t.connector).toLowerCase() : 'manual'; }
  function trigCategory(t) { return has(t.category) ? str(t.category) : '미분류'; }
  function trigStatusKey(t) { return TRIGGER_STATUS[t.status] ? t.status : 'proposed'; }
  function trigIsPilot(t) {
    return t.pilot === true || str(t.origin).toLowerCase() === 'pilot' || arr(t.tags).some(function (x) { return str(x).toLowerCase() === 'pilot'; });
  }
  function trigInProfile(t) {
    var ids = [];
    if (has(t.profileId)) ids.push(str(t.profileId));
    if (has(t.profile)) ids.push(str(t.profile));
    arr(t.profiles).forEach(function (x) { if (has(x)) ids.push(str(x)); });
    if (!ids.length) return true;
    return ids.map(function (x) { return x.toLowerCase(); }).indexOf(PROFILE.id) >= 0;
  }
  function profileTriggers() { return triggers().filter(trigInProfile); }
  function trigReadiness(t) {
    // Explicit fields from data/transport win; otherwise describe connector honestly.
    var c = trigConnector(t);
    var v = str(t.verification || t.verify || '').trim();
    if (t.connectorReady === true || str(t.connectorStatus).toLowerCase() === 'ready') return { text: '연결 준비됨', tone: 'ok' };
    if (t.connectorReady === false || str(t.connectorStatus).toLowerCase() === 'pending') return { text: '연결 미준비', tone: 'warn' };
    if (c === 'manual') return { text: v || '원문 확인 필요', tone: 'warn' };
    return { text: v || '연결 확인 필요', tone: 'muted' };
  }

  function viewTriggers() {
    var all = profileTriggers();
    var counts = { all: all.length, proposed: 0, active: 0, rejected: 0 };
    all.forEach(function (t) { counts[trigStatusKey(t)]++; });
    var cats = {}, conns = {};
    all.forEach(function (t) { cats[trigCategory(t)] = (cats[trigCategory(t)] || 0) + 1; conns[trigConnector(t)] = (conns[trigConnector(t)] || 0) + 1; });
    if (S.trigCategory !== 'all' && !cats[S.trigCategory]) S.trigCategory = 'all';
    if (S.trigConnector !== 'all' && !conns[S.trigConnector]) S.trigConnector = 'all';
    var childCount = {};
    all.forEach(function (t) { if (has(t.parentId)) childCount[str(t.parentId)] = (childCount[str(t.parentId)] || 0) + 1; });
    var expanding = jobs().some(function (j) { return j.kind === 'expand' && isOpenJob(j); });
    var pilots = all.filter(trigIsPilot);
    var listBox = h('div', { class: 'stack-sm' });
    var vx = PROFILE.id === 'viewx';
    var sum = viewxTriggerSummary(all);
    var stage = S.route.id === 'done' ? 'done' : 'review';

    function filtered() {
      var q = S.trigQuery.trim().toLowerCase();
      return all.filter(function (t) {
        if (vx) { if ((trigStatusKey(t) === 'proposed') !== (stage === 'review')) return false; }
        else if (S.trigStatus !== 'all' && trigStatusKey(t) !== S.trigStatus) return false;
        if (S.trigCategory !== 'all' && trigCategory(t) !== S.trigCategory) return false;
        if (S.trigConnector !== 'all' && trigConnector(t) !== S.trigConnector) return false;
        if (!q) return true;
        return [t.title, t.query, t.reason, t.category, t.sourceHint, t.source, t.id].some(function (v) { return str(v).toLowerCase().indexOf(q) >= 0; });
      }).sort(function (a, b) {
        var sa = { proposed: 0, active: 1, rejected: 2 }[trigStatusKey(a)], sb = { proposed: 0, active: 1, rejected: 2 }[trigStatusKey(b)];
        if (S.trigStatus === 'all' && sa !== sb) return sa - sb;
        var pa = trigIsPilot(a) ? 0 : 1, pb = trigIsPilot(b) ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return (trigPriority(a) || 9) - (trigPriority(b) || 9);
      });
    }
    function fill() {
      var list = filtered();
      if (vx && stage === 'done') {
        var act = list.filter(function (t) { return trigStatusKey(t) === 'active'; }), rej = list.filter(function (t) { return trigStatusKey(t) === 'rejected'; });
        var grp = function (cls, title, desc, items, none) {
          return h('section', { class: 'trig-group ' + cls, 'aria-label': title },
            h('h3', null, title, ' ', h('span', { class: 'count' }, items.length)), h('p', { class: 'small muted' }, desc),
            items.length ? h('ul', { class: 'trig-list' }, items.map(function (t) { return triggerCard(t, childCount); })) : h('p', { class: 'muted small' }, none));
        };
        listBox.replaceChildren(
          grp('grp-active', '승인됨 · 활성', '수집에 쓰이는 트리거입니다.', act, '활성 트리거가 없습니다.'),
          grp('grp-rejected', '거절됨', '수집에 쓰이지 않습니다. 상태는 여기서 바뀌지 않습니다.', rej, '거절한 트리거가 없습니다.'));
        return;
      }
      listBox.replaceChildren(
        h('p', { class: 'small muted' }, list.length + '개 표시 · 전체 ' + all.length + '개'),
        list.length
          ? h('ul', { class: 'trig-list' }, list.map(function (t) { return triggerCard(t, childCount); }))
          : h('p', { class: 'muted small' }, all.length ? '이 조건에 맞는 트리거가 없습니다. 필터를 바꿔 보세요.' : '아직 트리거가 없습니다. 아래에서 직접 추가할 수 있습니다.'));
    }
    function chipRow(label, key, opts) {
      return h('div', { class: 'filter-row' },
        h('span', { class: 'filter-label' }, label),
        h('div', { class: 'chips', role: 'group', 'aria-label': label + ' 필터' }, opts.map(function (o) {
          var on = S[key] === o[0];
          return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: function () { S[key] = o[0]; render(); } }, o[1] + (o[2] !== undefined ? ' ' + o[2] : ''));
        })));
    }
    var catOpts = [['all', '전체']].concat(Object.keys(cats).sort().map(function (c) { return [c, c, cats[c]]; }));
    var connOpts = [['all', '전체']].concat(Object.keys(conns).sort().map(function (c) { return [c, (CONNECTOR_LABEL[c] || { text: c }).text, conns[c]]; }));

    fill();
    if (vx) {
      var stageTab = function (key, label, n, sub) {
        var on = stage === key;
        return h('a', { href: '#triggers/' + key, class: 'stage-tab' + (on ? ' on' : ''), 'aria-current': on ? 'page' : null },
          h('span', { class: 'stage-name' }, label), h('span', { class: 'stage-count' }, n), h('span', { class: 'stage-sub small' }, sub));
      };
      var filterCard = h('details', { class: 'card fold trig-filters' }, h('summary', null, '필터·검색'),
        Object.keys(cats).length > 1 ? chipRow('분류', 'trigCategory', catOpts) : null,
        Object.keys(conns).length > 1 ? chipRow('출처 연결', 'trigConnector', connOpts) : null,
        h('input', { type: 'search', class: 'input', placeholder: '제목·검색식·출처로 찾기', 'aria-label': '트리거 검색', value: S.trigQuery, oninput: function (e) { S.trigQuery = e.target.value; fill(); } }),
        h('div', { class: 'row small' },
          h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { filtered().forEach(function (t) { S.trigOpen[str(t.id)] = true; }); render(); } }, '모두 펼치기'),
          h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { S.trigOpen = {}; render(); } }, '모두 접기')));
      var pilotFold = pilots.length ? h('details', { class: 'card fold pilot-card' }, h('summary', null, '파일럿 트리거 ' + pilots.length + '개'),
        h('p', { class: 'small muted' }, '처음 검증할 핵심 신호입니다. 원문을 직접 확인하며 검증하는 단계입니다.'),
        h('ul', { class: 'pilot-list' }, pilots.map(function (t) {
          var tk = trigStatusKey(t) === 'proposed' ? 'review' : 'done';
          return h('li', null, h('a', { href: '#triggers/' + tk, onclick: function () { S.trigOpen[str(t.id)] = true; S.trigQuery = ''; S.trigCategory = 'all'; S.trigConnector = 'all'; } }, has(t.title) ? str(t.title) : str(t.id)),
            ' ', badge(TRIGGER_STATUS[trigStatusKey(t)], 't-' + trigStatusKey(t)));
        }))) : null;
      return h('div', { class: 'stack' },
        pageHead('트리거', '기본 승인 규칙만 자동 수집에 쓰입니다. 직접 만든 트리거는 이 브라우저에서 검토할 수 있습니다.'),
        h('nav', { class: 'stage-tabs', 'aria-label': '트리거 단계' },
          stageTab('review', '검토', sum.review, '승인 대기 규칙'),
          stageTab('done', '완료', sum.done, '활성 ' + sum.active + ' · 거절 ' + sum.rejected)),
        stage === 'review' ? triggerForm() : null,
        viewxComposer(stage),
        stage === 'review' ? h('p', { class: 'small muted' }, '검토 ' + sum.review + '건은 규칙 기준입니다. 새 아이디어(주간 제안)는 이 검토 단계에서 별도로 관리합니다.') : null,
        stage === 'review' ? ideaCard() : null,
        filterCard,
        h('section', { class: 'card' }, listBox),
        expanding ? h('p', { class: 'small muted' }, '확장 요청이 작업 큐에서 처리 중입니다. 완료되면 새 아이디어가 승인 대기에 나타납니다.') : null,
        pilotFold,
        h('details', { class: 'card fold' }, h('summary', null, '고급 설정 · 수집 상태'), bgStatusCard()));
    }
    return h('div', { class: 'stack' },
      pageHead('트리거', PROFILE.name + '에 맞는 연락 신호입니다. 승인(활성)된 트리거만 수집에 쓰이며, 여기서는 아무것도 발송하지 않습니다.'),
      pilots.length ? h('section', { class: 'card pilot-card' },
        h('h2', null, '파일럿 트리거 ', h('span', { class: 'count' }, pilots.length)),
        h('p', { class: 'small muted' }, '처음 검증할 핵심 신호입니다. 자동 연결이 예약된 것이 아니라, 원문을 직접 확인하며 검증하는 단계입니다.'),
        h('ul', { class: 'pilot-list' }, pilots.map(function (t) {
          return h('li', null, h('a', { href: '#triggers', onclick: function (e) { e.preventDefault(); S.trigOpen[str(t.id)] = true; S.trigStatus = 'all'; S.trigCategory = 'all'; S.trigConnector = 'all'; S.trigQuery = ''; render(); var el = document.getElementById('trig-' + cssId(t.id)); if (el) el.scrollIntoView({ block: 'center' }); } }, has(t.title) ? str(t.title) : str(t.id)),
            ' ', badge(TRIGGER_STATUS[trigStatusKey(t)], 't-' + trigStatusKey(t)));
        }))) : null,
      ideaCard(),
      bgStatusCard(),
      h('section', { class: 'card trig-filters' },
        chipRow('상태', 'trigStatus', [['all', '전체', counts.all], ['proposed', '승인 대기', counts.proposed], ['active', '활성', counts.active], ['rejected', '거절', counts.rejected]]),
        Object.keys(cats).length > 1 ? chipRow('분류', 'trigCategory', catOpts) : null,
        Object.keys(conns).length > 1 ? chipRow('출처 연결', 'trigConnector', connOpts) : null,
        h('input', { type: 'search', class: 'input', placeholder: '제목·검색식·출처로 찾기', 'aria-label': '트리거 검색', value: S.trigQuery, oninput: function (e) { S.trigQuery = e.target.value; fill(); } }),
        h('div', { class: 'row small' },
          h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { filtered().forEach(function (t) { S.trigOpen[str(t.id)] = true; }); render(); } }, '모두 펼치기'),
          h('button', { type: 'button', class: 'btn btn-xs btn-ghost', onclick: function () { S.trigOpen = {}; render(); } }, '모두 접기'))),
      h('section', { class: 'card' }, listBox),
      expanding ? h('p', { class: 'small muted' }, '확장 요청이 작업 큐에서 처리 중입니다. 완료되면 새 아이디어가 승인 대기에 나타납니다.') : null,
      triggerForm());
  }
  function cssId(id) { return str(id).replace(/[^a-zA-Z0-9_-]/g, '_'); }

  function triggerCard(t, childCount) {
    var parent = has(t.parentId) ? triggerById(t.parentId) : null;
    var st = trigStatusKey(t);
    var kids = childCount[str(t.id)] || 0;
    var pr = trigPriority(t);
    var conn = trigConnector(t);
    var cl = CONNECTOR_LABEL[conn] || { text: conn, tone: 'muted', hint: '' };
    var ready = trigReadiness(t);
    var pilot = trigIsPilot(t);
    function setStatus(target, msg) {
      return async function (e) {
        var ok = await doAction({ type: 'triggerStatus', id: t.id, status: target }, msg, e.currentTarget);
        if (!ok) return;
        var at = target === 'active' ? (st === 'rejected' ? 'reactivate' : 'approve') : target === 'rejected' ? 'reject' : (target === 'proposed' && st !== 'proposed') ? 'review-again' : null;
        if (at) logTriggerActivity(at, has(t.title) ? str(t.title) : str(t.id));
      };
    }
    var actions = [];
    if (st !== 'active') actions.push(h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: setStatus('active', '트리거를 승인했습니다.') }, '승인'));
    if (st !== 'rejected') actions.push(h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: setStatus('rejected', st === 'active' ? '트리거를 비활성화했습니다.' : '트리거를 거절했습니다.') }, st === 'active' ? '중지(거절)' : '거절'));
    if (st === 'rejected') actions.push(h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: setStatus('proposed', '승인 대기로 되돌렸습니다.') }, '다시 검토'));
    actions.push(h('button', {
      type: 'button', class: 'btn btn-sm btn-ghost', title: '비슷한 트리거 아이디어를 더 만들어 달라고 요청합니다',
      onclick: function (e) {
        if (PROFILE.id === 'viewx') { cmpPrefill(t); return; }
        doAction({ type: 'expand', id: t.id },
          isBrowser() ? '이 기기 규칙으로 비슷한 아이디어를 만들었습니다. 승인 대기 목록을 확인하세요.' : '확장 요청을 보냈습니다. 결과는 승인 대기 목록에 추가됩니다.',
          e.currentTarget);
      }
    }, PROFILE.id === 'viewx' ? '이 주제로 AI 확장' : (isBrowser() ? '아이디어 확장(규칙)' : '아이디어 확장')));
    if (PROFILE.id === 'viewx' && isBrowser() && st === 'proposed' && t.origin === 'user' && has(t.title) && has(t.query)) {
      actions.push(h('button', { type: 'button', class: 'btn btn-sm', title: '이 기기에서 만든 규칙 초안(JSON)을 복사합니다. 복사만 하며 Mac에서 자동 활성화되지 않습니다.',
        onclick: function () { copyText(JSON.stringify(TD.ruleDraft(t), null, 2), 'Mac 전달용 규칙 초안'); } }, 'Mac 전달용 초안 복사'));
    }
    var conds = arr(t.conditions).filter(has), excl = arr(t.exclusions).filter(has);
    var open = !!S.trigOpen[str(t.id)];
    return h('li', { class: 'trig' + (pilot ? ' is-pilot' : '') + ' st-' + st, id: 'trig-' + cssId(t.id) },
      h('details', { open: open ? true : null, ontoggle: function (e) { if (e.target.open) S.trigOpen[str(t.id)] = true; else delete S.trigOpen[str(t.id)]; } },
        h('summary', { class: 'trig-sum' },
          h('div', { class: 'trig-head' },
            h('strong', { class: 'trig-title' }, has(t.title) ? str(t.title) : '(제목 없음)'),
            badge(TRIGGER_STATUS[st], 't-' + st)),
          h('div', { class: 'trig-tags' },
            pilot ? badge('파일럿·원문 확인', 'pilot') : null,
            pr ? h('span', { class: 'prio prio-' + pr, title: '우선순위 ' + pr + ' (1이 가장 강함)' }, PRIORITY_LABEL[pr]) : null,
            h('span', { class: 'tag' }, trigCategory(t)),
            h('span', { class: 'tag tag-' + cl.tone, title: cl.hint || '' }, cl.text),
            h('span', { class: 'tag tag-' + ready.tone }, ready.text),
            t.windowDays ? h('span', { class: 'tag' }, '최근 ' + Number(t.windowDays) + '일') : null)),
        h('div', { class: 'trig-body' },
          has(t.query) ? h('div', { class: 'trig-query' }, h('span', { class: 'label-inline' }, '검색식'), h('code', null, str(t.query))) : null,
          h('dl', { class: 'facts compact' },
            has(t.reason) ? fact('이유', str(t.reason)) : null,
            conds.length ? fact('조건', h('ul', { class: 'mini-list' }, conds.map(function (c) { return h('li', null, str(c)); }))) : null,
            excl.length ? fact('제외', h('ul', { class: 'mini-list' }, excl.map(function (c) { return h('li', null, str(c)); }))) : null,
            has(t.sourceHint) ? fact('어디서 확인', str(t.sourceHint)) : null,
            has(t.source) ? fact('출처', safeUrl(t.source) ? extLink(t.source) : str(t.source)) : null,
            fact('연결 방식', cl.text + (cl.hint ? ' · ' + cl.hint : '')),
            has(t.origin) ? fact('출처 구분', str(t.origin)) : null,
            (PROFILE.id === 'viewx' && isBrowser() && st === 'proposed' && t.origin === 'user') ? fact('적용 범위', '이 브라우저에만 있는 승인 대기 규칙입니다. 복사해 Mac에서 검토·승인하기 전에는 자동 발굴에 쓰이지 않습니다.') : null,
            parent ? fact('확장 원본', has(parent.title) ? str(parent.title) : str(parent.id)) : (has(t.parentId) ? fact('확장 원본', str(t.parentId)) : null),
            kids ? fact('파생 아이디어', kids + '개') : null,
            has(t.id) ? fact('ID', h('code', null, str(t.id))) : null),
          h('div', { class: 'row' }, actions))));
  }

  // ---------- ViewX natural-language trigger composer (same-origin backend, drafts only, explicit save) ----------
  var CMP_MAX = 1200, CMP_TIMEOUT_MS = 75000, CMP_URL = '';
  var CMP_EXAMPLE = '예: 최근 공식 발표로 시리즈물·티저 공개를 알린 독립 제작팀이나, 신제품을 막 출시한 소규모 브랜드를 찾는 트리거를 만들어 줘 (공식 사실로 확인되는 것만)';
  function cmpKey(d) { return normKey(d.query) + '|' + normKey(d.title); }
  function cmpClean(list) {
    return arr(list).filter(function (t) { return t && typeof t === 'object' && has(t.title) && has(t.query); }).slice(0, 3).map(function (t) {
      return { title: str(t.title).trim().slice(0, 200), query: str(t.query).trim().slice(0, 1000), source: str(t.source).trim().slice(0, 500), reason: str(t.reason).trim().slice(0, 900) };
    });
  }
  async function cmpSend() {
    var C = S.cmp, text = C.text.trim();
    if (C.busy || Object.keys(C.saving).length) return;
    if (!text) { C.err = '만들고 싶은 트리거를 한두 문장으로 적어 주세요.'; C.status = ''; render(); return; }
    if (text.length > CMP_MAX) { C.err = '글자 수가 ' + CMP_MAX + '자를 넘었습니다. 줄여서 다시 보내 주세요. 입력한 내용은 그대로 남아 있습니다.'; render(); return; }
    C.busy = true; C.err = ''; C.unavail = false; C.status = 'AI가 트리거 초안을 만드는 중입니다. 최대 75초 걸릴 수 있습니다.'; C.drafts = []; C.saving = {};
    render();
    var ctl = new AbortController(), timedOut = false;
    var timer = setTimeout(function () { timedOut = true; ctl.abort(); }, CMP_TIMEOUT_MS);
    try {
      throw new Error('공개 공유본 · 운영 권한이 필요한 기능은 원본에서만 사용 가능');
      var j = null;
      try { j = await r.json(); } catch (e0) { j = null; }
      if (r.status === 404 || r.status === 501 || r.status === 503) { C.unavail = true; throw new Error('운영 서버의 AI 연결이 아직 준비되지 않았어요.'); }
      if (!r.ok || !j || j.ok !== true) {
        var em = j && typeof j.error === 'string' && j.error.trim() ? j.error.trim().slice(0, 200) : (r.status === 401 || r.status === 403 ? '로그인이 필요하거나 권한이 없습니다.' : '서버가 요청을 처리하지 못했습니다. (' + r.status + ')');
        throw new Error(em);
      }
      var list = cmpClean(j.triggers);
      if (!list.length) throw new Error('쓸 만한 초안이 만들어지지 않았습니다. 대상이나 신호를 조금 더 구체적으로 적어 다시 시도해 보세요.');
      C.drafts = list; C.status = '초안 ' + list.length + '개를 만들었습니다. 아직 저장되지 않았습니다. 확인 후 "검토에 추가"를 눌러 주세요.';
    } catch (e) {
      C.drafts = []; C.status = '';
      C.err = timedOut ? '75초 안에 응답이 오지 않았습니다. 입력한 내용은 그대로입니다. 다시 시도해 주세요.'
        : (e instanceof TypeError ? '네트워크 연결을 확인해 주세요. 입력한 내용은 그대로입니다.' : (e && e.message ? e.message : '요청이 실패했습니다.'));
    } finally { clearTimeout(timer); C.busy = false; }
    render();
  }
  function cmpToManual(extra) { // manual fallback: never loses what the user typed, never saves/activates
    var C = S.cmp, d = S.triggerDraft, txt = has(extra && extra.reason) ? extra.reason : C.text.trim();
    if (extra) { ['title', 'query', 'source', 'reason'].forEach(function (k) { if (has(extra[k])) d[k] = str(extra[k]); }); }
    else { if (!has(d.reason)) d.reason = txt.slice(0, 2000); if (!has(d.title)) d.title = txt.replace(/\s+/g, ' ').slice(0, 40); }
    S.trigFormOpen = true; S.trigFormFocus = 'query';
    persistDraft();
    if (S.route.view === 'triggers' && S.route.id !== 'done') render(); else location.hash = '#triggers/review';
  }
  function cmpPrefill(t) { // per-trigger expansion: prefill the topic only, never submit
    var C = S.cmp;
    if (C.busy || Object.keys(C.saving).length) { toast('초안을 만들거나 저장하는 중입니다. 끝난 뒤 다시 눌러 주세요.', 'info'); return; }
    var topic = '"' + (has(t.title) ? str(t.title) : str(t.id)) + '" 트리거와 비슷하지만 다른 신호를 쓰는 트리거 아이디어를 만들어 줘';
    C.text = has(C.text) ? (C.text.replace(/\s+$/, '') + '\n' + topic).slice(0, CMP_MAX) : topic;
    C.err = ''; C.focus = true;
    S.trigQuery = ''; S.trigCategory = 'all'; S.trigConnector = 'all';
    if (S.route.view === 'triggers' && S.route.id !== 'done') render(); else location.hash = '#triggers/review';
  }
  var CMP_RELAY_PROMPT = '[뷰엑스 트리거 초안 요청] 아래 설명을 바탕으로 뷰엑스(ViewX, 영상 제작 대행) 영업용 트리거 초안을 최대 3개 만들어 줘. 각 초안은 title, query(검색식), source(확인할 공식 출처), reason(영업 신호인 이유)으로 적고, 공식 발표 등 확인 가능한 사실만 쓰고 추측은 쓰지 마. 초안만 보여 주고 저장·승인·발송은 하지 마.\n\n설명:\n';
  function cmpMatch(d) { // same rule as the engine: query match only
    var q = normKey(d.query);
    return profileTriggers().find(function (x) { return normKey(x.query) === q; }) || null;
  }
  function cmpDraftRow(d) {
    var C = S.cmp, ex = cmpMatch(d), key = cmpKey(d), saving = !!C.saving[key], btn = null, note = null;
    if (ex) { var st = trigStatusKey(ex); note = h('span', { class: 'idea-state' }, st === 'active' ? '이미 활성 트리거' : st === 'rejected' ? '이미 거절한 트리거' : '이미 검토 목록에 있음'); }
    else btn = h('button', { type: 'button', class: 'btn btn-primary cmp-save', disabled: saving ? true : null, 'aria-busy': saving ? 'true' : null, onclick: async function (e) {
      var b = e.currentTarget;
      if (cmpMatch(d) || C.saving[key] || C.busy) return;
      C.saving[key] = true;
      var ok = await doAction({ type: 'trigger', title: d.title, query: d.query, source: d.source, reason: ('[AI 확장] ' + d.reason).slice(0, 900) }, isBrowser() ? '이 브라우저의 검토 목록에 추가했어요. 자동 발굴에는 반영되지 않아요.' : '검토 목록에 추가했습니다. 승인 전에는 수집에 쓰이지 않습니다.', b);
      delete C.saving[key];
      if (!ok) { C.err = '저장하지 못했습니다. 초안을 직접 입력 칸으로 옮겼어요. 확인 후 다시 저장해 주세요.'; cmpToManual({ title: d.title, query: d.query, source: d.source, reason: d.reason }); return; }
      if (ok) { S.trigQuery = ''; S.trigCategory = 'all'; S.trigConnector = 'all'; C.status = isBrowser() ? '"' + d.title + '": 이 브라우저의 검토 목록에 추가했어요. 자동 발굴에는 반영되지 않아요.' : '"' + d.title + '"을(를) 검토 목록에 추가했습니다. 승인 전에는 수집에 쓰이지 않습니다.'; if (S.route.id === 'done') location.hash = '#triggers/review'; }
      render();
    } }, saving ? '추가 중…' : '검토에 추가');
    function row(k, v) { return has(v) ? h('div', { class: 'idea-row' }, h('dt', null, k), h('dd', null, v)) : null; }
    return h('li', { class: 'cmp-draft' }, h('div', { class: 'cmp-draft-head' }, h('strong', null, d.title), btn || note),
      h('dl', { class: 'idea-detail small' }, row('검색식', d.query), row('출처', d.source), row('이유', d.reason)));
  }
  function viewxComposer(stage) {
    var C = S.cmp;
    if (stage !== 'review') return h('section', { class: 'card cmp-card cmp-link' }, h('p', { class: 'small muted' }, '새 트리거는 문장으로 설명하면 AI가 초안을 만들어 줍니다. '), h('a', { class: 'btn btn-primary', href: '#triggers/review' }, '검토 단계에서 새 트리거 만들기'));
    var ta = h('textarea', { id: 'cmp-text', class: 'input cmp-text', rows: 4, maxlength: CMP_MAX, placeholder: CMP_EXAMPLE, 'aria-describedby': 'cmp-count cmp-msg', autocomplete: 'off', enterkeyhint: 'enter', disabled: C.busy ? true : null });
    ta.value = C.text;
    var count = h('span', { id: 'cmp-count', class: 'small muted' }, C.text.length + ' / ' + CMP_MAX);
    ta.addEventListener('input', function () { C.text = ta.value; persistDraft(); count.textContent = ta.value.length + ' / ' + CMP_MAX; if (C.err) { C.err = ''; var m = document.getElementById('cmp-err'); if (m) m.remove(); } });
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); cmpSend(); } });
    var send = h('button', { type: 'button', class: 'btn btn-primary cmp-send', disabled: C.busy ? true : null, 'aria-busy': C.busy ? 'true' : null, onclick: cmpSend }, C.busy ? '만드는 중…' : (C.err && has(C.text) ? '다시 시도' : 'AI로 확장'));
    if (C.focus) { C.focus = false; setTimeout(function () { var el = document.getElementById('cmp-text'); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {} el.scrollIntoView({ block: 'center' }); } }, 0); }
    return h('section', { class: 'card cmp-card', 'aria-label': '새 트리거 만들기' },
      h('h2', null, '새 트리거 만들기'),
      h('p', { class: 'small muted' }, '찾고 싶은 고객 신호를 평소 말하듯 적으세요. AI가 초안만 만들며, 직접 "검토에 추가"를 누르기 전에는 저장되지 않습니다.'),
      h('label', { for: 'cmp-text', class: 'label' }, '어떤 트리거가 필요한가요?'),
      ta,
      h('div', { class: 'cmp-bar' }, count, send),
      h('p', { class: 'small muted cmp-note' }, '개인정보·연락처·비밀번호 등 민감한 내용은 적지 마세요. 보낸 글만 Claude에 전달됩니다.'),
      h('div', { id: 'cmp-msg', class: 'cmp-msg', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
        C.busy ? h('span', { class: 'cmp-loading' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), C.status) : (C.status ? h('span', { class: 'small' }, C.status) : null)),
      C.err ? h('p', { id: 'cmp-err', class: 'cmp-err', role: 'alert' }, C.err) : null,
      (C.err || C.unavail) && has(C.text) ? h('div', { class: 'row cmp-manual' },
        h('button', { type: 'button', class: 'btn', onclick: function () { cmpToManual(); } }, '직접 입력 칸으로 옮기기'),
        h('span', { class: 'small muted' }, 'AI 없이 제목·검색식을 직접 채워 저장할 수 있어요. 쓴 내용은 이 기기에 임시 저장돼 있습니다.')) : null,
      C.unavail ? h('div', { class: 'row cmp-fallback' }, relayCopyLink(function () { return has(C.text) ? CMP_RELAY_PROMPT + C.text.trim() : ''; }, '내용 복사하고 Relay 열기', 'btn cmp-relay'), h('span', { class: 'small muted' }, '누르면 안내문과 내 글이 복사되고 Relay가 열립니다. 자동 전송·승인은 없습니다.')) : null,
      C.drafts.length ? h('ul', { class: 'cmp-drafts' }, C.drafts.map(cmpDraftRow)) : null);
  }

  function triggerForm() {
    var d = S.triggerDraft, browser = isBrowser(), submit, errs = {}, statusEl, exportBox;
    function setErr(k, msg) {
      errs[k] = msg || '';
      var e = document.getElementById('trig-err-' + k), i = document.getElementById('trig-' + k);
      if (e) { e.textContent = msg || ''; e.hidden = !msg; }
      if (i) { if (msg) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid'); }
    }
    function check(show) {
      var v = TD.validate(d, profileTriggers());
      ['title', 'query'].forEach(function (k) { if (show || errs[k]) setErr(k, v.errors[k] || ''); });
      return v;
    }
    function inp(key, label, ph, req, long) {
      var fid = 'trig-' + key;
      var el = h(long ? 'textarea' : 'input', {
        id: fid, class: 'input', placeholder: ph, 'aria-required': req ? 'true' : null, 'aria-describedby': 'trig-err-' + key, rows: long ? 2 : null, type: long ? null : 'text', maxlength: 2000,
        oninput: function (e) { d[key] = e.target.value; persistDraft(); if (errs.title || errs.query) check(false); updateSync(); },
        onblur: function () { if (req && (has(d[key]) || errs[key])) check(true); }
      });
      el.value = d[key];
      return h('div', { class: 'field' }, h('label', { for: fid, class: 'label' }, label + (req ? ' *' : '')), el,
        h('p', { id: 'trig-err-' + key, class: 'cmp-err', role: 'alert', hidden: true }));
    }
    function lastSavedBox() {
      var x = S.trigLastSaved;
      if (!x) return null;
      return h('div', { class: 'cmp-fallback stack-sm' },
        h('p', { class: 'small' }, '"' + x.title + '": 이 브라우저에만 저장됐고 승인 대기 상태입니다. Mac의 자동 발굴·수집에는 아직 반영되지 않았고 활성도 아닙니다.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn btn-xs btn-primary', onclick: function () { copyText(JSON.stringify(TD.ruleDraft(x), null, 2), 'Mac 전달용 규칙 초안(JSON)'); } }, 'Mac 전달용 JSON 복사'),
          relayCopyLink(function () { return TD.relayText(x); }, '복사하고 Relay 열기 (텍스트)', 'btn btn-xs')),
        h('p', { class: 'small muted' }, '붙여넣어 직접 보내야 하며, 승인(활성화)은 이름을 지정해 따로 해야 합니다.'));
    }
    submit = h('button', { type: 'submit', class: 'btn btn-primary' }, '아이디어 추가');
    var open = triggerDraftDirty() || !!S.trigFormOpen || (PROFILE && PROFILE.id === 'viewx' && S.route.id !== 'done');
    if (S.trigFormFocus) { var fk = S.trigFormFocus; S.trigFormFocus = ''; setTimeout(function () { var el = document.getElementById('trig-' + fk); if (el) { try { el.focus(); el.scrollIntoView({ block: 'center' }); } catch (e) {} } }, 0); }
    return h('details', { class: 'card fold', open: open ? true : null, ontoggle: function (e) { S.trigFormOpen = e.currentTarget.open; } },
      h('summary', null, '새 트리거 직접 입력 (AI 없이)'),
      h('form', {
        class: 'stack-sm', novalidate: true, onsubmit: async function (e) {
          e.preventDefault();
          var v = check(true);
          if (!v.ok) { var bad = v.errors.title ? 'title' : 'query'; var el = document.getElementById('trig-' + bad); if (el) el.focus(); return; }
          var snap = { title: d.title.trim(), query: d.query.trim(), source: d.source.trim(), reason: d.reason.trim() };
          var ok = await doAction({ type: 'trigger', title: snap.title, query: snap.query, source: snap.source, reason: snap.reason },
            browser ? '이 브라우저의 검토 목록에 추가했어요. 자동 발굴에는 반영되지 않았고 활성도 아닙니다.' : '트리거 아이디어를 추가했습니다. 승인해야 수집에 쓰입니다.', submit);
          if (!ok) { S.trigDraftNote = '저장하지 못했습니다. 입력한 내용은 그대로 이 기기에 임시 저장되어 있습니다. 다시 시도해 주세요.'; var n = document.getElementById('trig-draft-note'); if (n) n.textContent = S.trigDraftNote; return; }
          S.triggerDraft = { title: '', query: '', source: '', reason: '' }; S.cmp.text = ''; S.trigDraftNote = '';
          persistDraft();
          S.trigLastSaved = browser ? snap : null;
          S.trigQuery = ''; S.trigCategory = 'all'; S.trigConnector = 'all';
          if (S.route.id === 'done') location.hash = '#triggers/review'; else render();
        }
      },
        browser ? h('p', { class: 'small muted' }, '이 기기(브라우저)에만 저장되며 Mac 자동 발굴에는 반영되지 않습니다. 저장해도 활성 상태가 아닌 "승인 대기"입니다. 저장 후 Relay로 복사해 Mac에 전달할 수 있습니다.') : null,
        S.route.id === 'done' ? h('p', { class: 'small muted' }, '새 트리거는 "검토" 단계의 승인 대기로 추가됩니다.') : null,
        h('div', { class: 'grid-2' },
          inp('title', '제목', '예: 시리즈 A 투자 유치', true),
          inp('source', '출처', '예: 보도자료, 채용공고, 특정 사이트 주소', false)),
        inp('query', '검색식·조건', '예: "시리즈 A" AND (SaaS OR 플랫폼) 최근 30일', true, true),
        inp('reason', '이 신호가 영업 기회인 이유', '예: 투자 직후 영업·마케팅 도구 도입이 늘어남', false, true),
        h('p', { id: 'trig-draft-note', class: 'small muted', role: 'status', 'aria-live': 'polite' }, S.trigDraftNote),
        h('div', { class: 'row' }, submit,
          browser ? h('button', { type: 'button', class: 'btn', onclick: function () {
            var v = check(true);
            if (!v.ok) return;
            copyText(JSON.stringify(TD.ruleDraft(d), null, 2), '트리거 초안(JSON)');
          } }, '저장 없이 Mac 전달용 JSON 복사') : null,
          triggerDraftDirty() ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { S.triggerDraft = { title: '', query: '', source: '', reason: '' }; persistDraft(); render(); } }, '지우기') : null),
        browser ? lastSavedBox() : null));
  }

  // ---------- seller ----------
  function viewSeller() {
    var s = seller();
    if (!S.sellerDraft) {
      S.sellerDraft = {};
      SELLER_FIELDS.forEach(function (f) { S.sellerDraft[f.key] = str(s[f.key]); });
    }
    var d = S.sellerDraft;
    var filled = SELLER_FIELDS.filter(function (f) { return has(s[f.key]); }).length;
    var saveBtn, resetBtn, note;
    function sync() {
      var dirty = sellerDirty();
      saveBtn.disabled = !dirty; resetBtn.disabled = !dirty;
      note.textContent = dirty ? '저장하지 않은 변경 사항이 있습니다.' : savedHere();
      note.className = 'small ' + (dirty ? 'warn-text' : 'muted');
      updateSync();
    }
    saveBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, isBrowser() ? '이 기기에 저장' : '판매자 정보 저장');
    resetBtn = h('button', {
      type: 'button', class: 'btn btn-ghost', onclick: function () {
        if (!window.confirm('저장하지 않은 변경 사항을 버릴까요?')) return;
        S.sellerDraft = null; render();
      }
    }, '되돌리기');
    note = h('p', { class: 'small muted', 'aria-live': 'polite' });

    var form = h('form', {
      class: 'card stack-sm', onsubmit: async function (e) {
        e.preventDefault();
        var payload = {};
        SELLER_FIELDS.forEach(function (f) { payload[f.key] = d[f.key]; });
        payload.documents = arr(s.documents);
        var ok = await doAction({ type: 'seller', seller: payload }, '판매자 정보를 저장했습니다.', saveBtn);
        if (ok) { S.sellerDraft = null; render(); }
      }
    },
      h('div', { class: 'card-head' }, h('h2', null, '기본 정보'), h('span', { class: 'muted small' }, filled + '/' + SELLER_FIELDS.length + ' 항목 입력됨')),
      h('div', { class: 'seller-grid' }, SELLER_FIELDS.map(function (f) {
        var fid = 'seller-' + f.key;
        var el = h(f.long ? 'textarea' : 'input', {
          id: fid, class: 'input', rows: f.long ? 3 : null, type: f.long ? null : 'text', placeholder: f.hint,
          oninput: function (e) { d[f.key] = e.target.value; sync(); }
        });
        el.value = d[f.key];
        return h('div', { class: 'field' + (f.long ? ' wide' : '') },
          h('label', { for: fid, class: 'label' }, f.label, !has(s[f.key]) ? h('span', { class: 'missing' }, ' 비어 있음') : null), el);
      })),
      h('p', { class: 'small muted' }, '실제 사실만 입력하세요. 메일과 제안서는 이 정보를 근거로 작성됩니다.'),
      h('div', { class: 'savebar' }, note, h('div', { class: 'row' }, resetBtn, saveBtn)));
    sync();

    return h('div', { class: 'stack' },
      pageHead('판매자 정보', '내 회사와 제품 정보입니다. 비어 있는 항목은 메일에 지어내지 않고 생략됩니다.'),
      form,
      documentsCard(s));
  }

  function documentsCard(s) {
    var browser = isBrowser();
    var docs = arr(s.documents).filter(function (x) { return x && typeof x === 'object'; });
    var accept = browser ? '.txt,.md,.markdown,text/plain,text/markdown' : '.txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf';
    var typesLabel = browser ? 'TXT, MD 파일 (최대 10MB, 이 기기에만 저장)' : 'TXT, MD, PDF 파일 (최대 10MB)';
    var fileInput = h('input', { id: 'doc-file', type: 'file', accept: accept, class: 'file' });
    var upBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, browser ? '이 기기에 추가' : '업로드');
    var info = h('p', { class: 'small muted', 'aria-live': 'polite' }, typesLabel + '. 선택 사항입니다.');
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      var err = f ? validateFile(f) : null;
      upBtn.disabled = !f || !!err;
      info.textContent = !f ? typesLabel + '. 선택 사항입니다.' : (err || (f.name + ' · ' + fmtSize(f.size) + ' 선택됨'));
      info.className = 'small ' + (err ? 'error-text' : 'muted');
    });
    upBtn.addEventListener('click', async function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f || validateFile(f)) return;
      upBtn.disabled = true;
      info.textContent = '파일을 읽는 중…';
      var b64;
      try { b64 = await fileToBase64(f); } catch (e) {
        info.textContent = '파일을 읽지 못했습니다.'; info.className = 'small error-text'; upBtn.disabled = false; return;
      }
      info.textContent = browser ? '이 기기에 저장하는 중…' : '업로드 중…';
      var ok = await doAction({ type: 'document', name: f.name, base64: b64 }, browser ? '문서를 이 기기에 저장했습니다.' : '문서를 업로드했습니다.', upBtn);
      if (!ok && info.isConnected) { info.textContent = '문서를 추가하지 못했습니다. 다시 시도하세요.'; info.className = 'small error-text'; }
    });

    return h('section', { class: 'card stack-sm' },
      h('div', { class: 'card-head' }, h('h2', null, '참고 문서 (비공개)'), h('span', { class: 'muted small' }, docs.length + '개')),
      h('p', { class: 'small muted' }, '회사 소개서, 사례집 등 메일·제안서의 근거 자료입니다. 내용은 기본으로 숨겨지며, 공개 페이지나 제안서 내보내기에 포함되지 않습니다.'),
      docs.length
        ? h('ul', { class: 'docs' }, docs.map(function (doc) {
          var text = str(doc.text);
          var body = h('div', { class: 'doc-body' });
          var det = h('details', null,
            h('summary', null, h('strong', null, has(doc.name) ? str(doc.name) : '(이름 없음)'),
              h('span', { class: 'muted small' }, ' · ' + (text ? text.length.toLocaleString('ko-KR') + '자' : '추출된 텍스트 없음') + ' · 내용 보기')),
            body);
          det.addEventListener('toggle', function () {
            if (!det.open) { body.replaceChildren(); return; }  // keep private text out of the page unless opened
            body.replaceChildren(text ? h('div', { class: 'doc-text' }, text.length > 4000 ? text.slice(0, 4000) + '\n…(이하 생략, 전체 ' + text.length.toLocaleString('ko-KR') + '자)' : text)
              : h('p', { class: 'muted small' }, '이 문서에서 읽을 수 있는 텍스트가 없습니다.'));
          });
          return h('li', null, det);
        }))
        : h('p', { class: 'muted small' }, '추가된 문서가 없습니다.'),
      h('div', { class: 'upload' }, h('label', { for: 'doc-file', class: 'label' }, '문서 추가'), fileInput, info, h('div', { class: 'row' }, upBtn)),
      browser ? backupBox() : null);
  }

  function backupBox() {
    var Tx = window.LeadmeshTransport;
    if (!Tx || typeof Tx.exportBackup !== 'function') return null;
    var imp = h('input', { type: 'file', accept: '.json,application/json', class: 'offscreen', id: 'backup-file' });
    imp.addEventListener('change', async function () {
      var f = imp.files && imp.files[0];
      if (!f) return;
      if (!window.confirm('백업 파일로 이 기기의 데이터를 바꿀까요? 지금 데이터는 덮어씁니다.')) { imp.value = ''; return; }
      try { await Tx.importBackup(await f.text()); toast('백업을 가져왔습니다.', 'ok'); S.leadDrafts = {}; S.sellerDraft = null; await refresh(); }
      catch (e) { toast(e && e.message ? e.message : '백업을 가져오지 못했습니다.', 'error'); }
      imp.value = '';
    });
    return h('details', { class: 'backup' },
      h('summary', { class: 'small' }, '이 기기 데이터 백업·초기화'),
      h('p', { class: 'small warn-text' }, '백업 파일에는 비공개 문서와 판매자 정보, 리드 메모가 모두 들어갑니다. 다른 사람과 공유하지 마세요.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-sm', onclick: async function () {
          try { var b = await Tx.exportBackup(); downloadBlob(b.filename, b.text, b.mime || 'application/json'); }
          catch (e) { toast(e && e.message ? e.message : '백업을 만들지 못했습니다.', 'error'); }
        } }, '백업 내려받기'),
        h('label', { for: 'backup-file', class: 'btn btn-sm' }, '백업 가져오기'), imp,
        h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: async function () {
          if (!window.confirm('이 기기에 저장된 Leadmesh 데이터를 모두 지울까요? 되돌릴 수 없습니다.')) return;
          try { await Tx.resetLocal(); S.leadDrafts = {}; S.sellerDraft = null; toast('이 기기 데이터를 지웠습니다.', 'ok'); await refresh(); }
          catch (e) { toast(e && e.message ? e.message : '초기화하지 못했습니다.', 'error'); }
        } }, '이 기기 데이터 지우기')));
  }

  function validateFile(f) {
    var ok = isBrowser() ? /\.(txt|md|markdown)$/i.test(f.name) : /\.(txt|md|markdown|pdf)$/i.test(f.name);
    if (!ok) return isBrowser() ? '브라우저 모드에서는 TXT, MD 파일만 추가할 수 있습니다.' : 'TXT, MD, PDF 파일만 올릴 수 있습니다.';
    if (f.size === 0) return '빈 파일입니다.';
    if (f.size > MAX_UPLOAD_BYTES) return '파일이 너무 큽니다 (' + fmtSize(f.size) + '). 10MB 이하만 가능합니다.';
    return null;
  }
  function fmtSize(n) {
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      r.onerror = function () { reject(r.error || new Error('read')); };
      r.readAsDataURL(file);
    });
  }

  // ---------- jobs ----------
  function viewJobs() {
    var all = jobs().slice().sort(byDateDesc('createdAt'));
    var counts = { all: all.length, open: 0, done: 0, failed: 0 };
    all.forEach(function (j) {
      var k = jobView(j).key;
      if (k === 'queued' || k === 'running') counts.open++;
      else if (k === 'done') counts.done++;
      else if (k === 'failed') counts.failed++;
    });
    var list = all.filter(function (j) {
      var k = jobView(j).key;
      if (S.jobFilter === 'open') return k === 'queued' || k === 'running';
      if (S.jobFilter === 'done') return k === 'done';
      if (S.jobFilter === 'failed') return k === 'failed';
      return true;
    });
    return h('div', { class: 'stack' },
      pageHead('작업·지시', (isBrowser() ? '이 기기에서 실행한 재확인·확장 기록과 메모입니다. 원격 작업은 Aside Relay에서 요청하세요.' : '수집, 확장, 지시 요청의 기록된 상태를 그대로 보여 줍니다.')),
      h('div', { class: 'grid-2' }, instructionCard(false), collectCard()),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, '작업 큐'),
          h('div', { class: 'chips', role: 'group', 'aria-label': '작업 필터' },
            [['all', '전체'], ['open', '대기·진행'], ['done', '완료'], ['failed', '실패']].map(function (f) {
              return h('button', { type: 'button', class: 'chip' + (S.jobFilter === f[0] ? ' on' : ''), 'aria-pressed': S.jobFilter === f[0] ? 'true' : 'false', onclick: function () { S.jobFilter = f[0]; render(); } }, f[1] + ' ' + counts[f[0]]);
            }))),
        list.length
          ? h('ul', { class: 'jobs' }, list.map(jobRow))
          : h('p', { class: 'muted small' }, all.length ? '이 조건의 작업이 없습니다.' : '아직 요청된 작업이 없습니다.')));
  }
  function jobRow(j) {
    var st = jobView(j);
    return h('li', { class: 'job' },
      h('div', { class: 'job-head' },
        h('span', { class: 'job-kind' }, jobKind(j.kind)),
        badge(st.label, st.key),
        h('span', { class: 'muted small job-time', title: fmtDate(j.createdAt) || '' }, relTime(j.createdAt) || '요청 시각 미상')),
      has(j.text) ? h('p', { class: 'job-text' }, str(j.text)) : null,
      st.key === 'local' ? h('div', { class: 'row' }, h('span', { class: 'small muted' }, '이 메모는 이 브라우저에만 있고 전달되지 않았습니다.'),
        relayCopyLink(function () { return j.text; }, '복사하고 Relay에서 보내기', 'btn btn-xs')) : null,
      has(j.result) && st.key !== 'local' ? h('details', { class: 'job-result', open: st.key === 'failed' ? true : null },
        h('summary', null, st.key === 'failed' ? '오류 내용' : '결과'), h('div', { class: 'pre small' }, typeof j.result === 'object' ? JSON.stringify(j.result, null, 2) : str(j.result))) : null);
  }

  // ---------- profile picker / switch ----------
  function profileMismatchBanner() {
    var pid = has(sys().profileId) ? str(sys().profileId).toLowerCase() : '';
    if (!pid || pid === PROFILE.id) return null;
    var other = PROFILES[pid];
    return h('div', { class: 'banner banner-warn', role: 'alert' },
      h('strong', null, '판매자 데이터가 일치하지 않습니다. '),
      '주소는 ' + PROFILE.name + '인데 받은 데이터는 ' + (other ? other.name : pid) + ' 것입니다. 편집하지 말고 다시 선택하세요. ',
      h('a', { href: pickerHref(), onclick: guardNav }, '판매자 다시 선택'));
  }
  function guardNav(e) {
    var href = e.currentTarget.getAttribute('href');
    e.preventDefault();
    if (isDirty() && !window.confirm('저장하지 않은 편집이 있습니다. 판매자를 바꾸면 편집 내용이 사라집니다. 계속할까요?')) return;
    leaving = true;
    location.assign(href); // full navigation: drops all in-memory state of this profile
  }
  function guardLeadDb(e) {
    var href = e.currentTarget.getAttribute('href');
    e.preventDefault();
    if (isDirty() && !window.confirm('저장하지 않은 편집이 있습니다. 리드 DB로 이동하면 편집 내용이 사라집니다. 계속할까요?')) return;
    leaving = true;
    location.assign(href);
  }
  function guardCustomers(e) {
    var href = e.currentTarget.getAttribute('href');
    e.preventDefault();
    if (isDirty() && !window.confirm('저장하지 않은 편집이 있습니다. 고객 DB로 이동하면 편집 내용이 사라집니다. 계속할까요?')) return;
    leaving = true;
    location.assign(href);
  }
  function renderProfileSwitch() {
    var box = document.getElementById('profile-switch');
    var other = PROFILE.id === 'viewx' ? PROFILES.clipper : PROFILES.viewx;
    var hash = validHash(location.hash) || '#home';
    var menu = h('details', { class: 'pswitch' },
      h('summary', { class: 'pswitch-btn', 'aria-label': '판매자 전환. 현재 ' + PROFILE.name },
        h('span', { class: 'pmark pmark-' + PROFILE.id, 'aria-hidden': 'true' }, PROFILE.mark),
        h('span', { class: 'pswitch-name' }, PROFILE.name),
        h('span', { class: 'pswitch-caret', 'aria-hidden': 'true' }, '▾')),
      h('div', { class: 'pswitch-menu', role: 'menu' },
        h('div', { class: 'pswitch-cur small muted' }, '현재: ' + PROFILE.name + ' · ' + PROFILE.kind),
        h('a', { role: 'menuitem', class: 'pswitch-item', href: profileHref(other.id, hash.split('/')[0]), onclick: guardNav },
          h('span', { class: 'pmark pmark-' + other.id, 'aria-hidden': 'true' }, other.mark),
          h('span', null, other.name + '로 전환', h('br'), h('span', { class: 'small muted' }, other.kind))),
        PROFILE.id === 'viewx' ? null : h('a', { role: 'menuitem', class: 'pswitch-item', href: customersHref(PROFILE.id), onclick: guardCustomers },
          h('span', { class: 'pmark', 'aria-hidden': 'true' }, '▤'), h('span', null, '고객 DB')),
        PROFILE.id === 'viewx' ? h('a', { role: 'menuitem', class: 'pswitch-item', href: '#seller' }, h('span', { class: 'pmark', 'aria-hidden': 'true' }, '▣'), h('span', null, '판매자 정보 (이전 메뉴)')) : null,
        PROFILE.id === 'viewx' ? h('a', { role: 'menuitem', class: 'pswitch-item', href: '#jobs' }, h('span', { class: 'pmark', 'aria-hidden': 'true' }, '☰'), h('span', null, '작업 (이전 메뉴)')) : null,
        PROFILE.id === 'viewx' ? h('a', { role: 'menuitem', class: 'pswitch-item', href: '/', target: '_blank', rel: 'noopener' },
          h('span', { class: 'pmark', 'aria-hidden': 'true' }, '↗'), h('span', null, 'Relay에서 지시')) : null,
        h('a', { role: 'menuitem', class: 'pswitch-item', href: pickerHref(), onclick: guardNav },
          h('span', { class: 'pmark', 'aria-hidden': 'true' }, '⇄'), h('span', null, '판매자 선택 화면'))));
    var dbLink = h('a', { class: 'db-link', href: customersHref(PROFILE.id), onclick: guardCustomers, 'aria-label': PROFILE.name + ' 고객 DB 열기' }, '고객 DB');
    var queueLink = h('a', { class: 'queue-link', href: leadDbHref(PROFILE.id), onclick: guardLeadDb, 'aria-label': PROFILE.name + ' 리드 DB 열기' }, '리드 DB');
    box.replaceChildren.apply(box, (PROFILE.id === 'viewx' ? [menu] : [queueLink, dbLink, menu]).filter(Boolean));
    
    box.hidden = false;
    document.addEventListener('click', function (e) { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  }
  function renderPicker() {
    document.body.classList.add('mode-picker');
    document.title = '판매자 선택 · Leadmesh';
    var brandEl = document.getElementById("brand-link");
    if (brandEl) { brandEl.removeAttribute("href"); brandEl.setAttribute("aria-label", "Leadmesh"); }
    var keep = validHash(location.hash);
    if (keep === '#home') keep = null;
    var bad = has(RAW_PROFILE) && !PROFILE;
    var main = document.getElementById('main');
    main.replaceChildren(h('div', { class: 'picker' },
      h('div', { class: 'picker-head' },
        h('img', { src: './assets/icon.svg', alt: '', width: 40, height: 40 }),
        h('h1', null, '어떤 서비스로 영업할까요?'),
        h('p', { class: 'muted' }, '같은 회사(메타버즈)의 두 서비스입니다. 고르면 그 서비스 전용 리드·트리거·판매자 정보가 열립니다.')),
      bad ? h('div', { class: 'banner banner-warn', role: 'alert' }, '주소의 판매자(' + RAW_PROFILE + ')를 알 수 없습니다. 아래에서 다시 골라 주세요.') : null,
      h('div', { class: 'picker-grid' }, ['viewx', 'clipper'].map(function (id) {
        var p = PROFILES[id];
        return h('a', { class: 'pcard pcard-' + id, href: profileHref(id, keep || '#home') },
          h('div', { class: 'pcard-top' },
            h('span', { class: 'pmark pmark-' + id, 'aria-hidden': 'true' }, p.mark),
            h('div', null, h('div', { class: 'pcard-name' }, p.name, h('span', { class: 'pcard-en' }, p.en)), h('div', { class: 'pcard-kind' }, p.kind))),
          h('p', { class: 'pcard-line' }, p.line),
          h('p', { class: 'pcard-desc small muted' }, p.desc),
          h('ul', { class: 'pcard-points' }, p.points.map(function (x) { return h('li', null, x); })),
          h('span', { class: 'pcard-go' }, p.name + '로 시작 →'));
      })),
      keep ? h('p', { class: 'small muted picker-note' }, '선택하면 이전에 열던 화면(' + keep + ')으로 이어서 이동합니다.') : null,
      h('p', { class: 'small muted picker-note' }, '나중에 화면 위쪽의 판매자 버튼으로 언제든 바꿀 수 있습니다. 이 화면에서는 아무 데이터도 불러오거나 저장하지 않습니다.')));
  }
  function loadTransport() {
    return new Promise(function (resolve) {
      if (window.LeadmeshTransport) { resolve(window.LeadmeshTransport); return; }
      var sc = document.createElement('script');
      sc.src = './transport.js';
      sc.onload = function () { resolve(window.LeadmeshTransport || null); };
      sc.onerror = function () { resolve(null); };
      document.body.appendChild(sc);
    });
  }

  // ---------- boot ----------
  async function boot() {
    if (!PROFILE) { renderPicker(); return; } // bare index (even with old hash): picker only, no network/storage
    document.body.classList.remove('mode-picker');
    document.body.classList.add('profile-' + PROFILE.id);
    document.title = PROFILE.name + ' · Leadmesh';
    var brand = document.getElementById('brand-link');
    if (brand) brand.setAttribute('aria-label', PROFILE.name + ' 홈');
    renderProfileSwitch();
    T = await loadTransport();
    if (!T || typeof T.getState !== 'function' || typeof T.action !== 'function') {
      S.error = '통신 모듈(transport.js)을 불러오지 못했습니다.';
      render();
      return;
    }
    document.getElementById('refresh-btn').addEventListener('click', function () {
      if (isDirty()) {
        if (!window.confirm('편집 중인 내용이 있습니다. 편집 내용은 유지한 채 저장된 상태만 다시 불러올까요?')) return;
      }
      refresh({ manual: true });
    });
    window.addEventListener('hashchange', render);
    window.addEventListener('beforeunload', function (e) {
      if (!leaving && isDirty()) { e.preventDefault(); e.returnValue = ''; }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && !isDirty() && !isTyping() && !S.busy && !isBrowser()) refresh();
    });
    setInterval(function () {
      if (document.hidden || S.loading || S.busy || isDirty() || isTyping() || isBrowser()) { updateSync(); return; }
      refresh();
    }, POLL_MS);
    try { restoreDraft(); } catch (eR) {}
    render();
    refresh();
    loadBgStatus();
    loadIdeas();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
