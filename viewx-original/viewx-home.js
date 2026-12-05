(function (root) {
  'use strict';
  /* ViewX home status: counts + 수집 로그 + 활동 로그. Read-only (same-origin GET + localStorage reads). Never sends or writes. */
  var LEAD_KEY = 'leadmesh.lead-db.v1', TRIG_KEY = 'leadmesh.viewx.trigger-activity.v1';
  var ROWS_SHOWN = 8, MAX_LOG = 100, TTL = 20000, TIMEOUT = 10000;
  var STATUSES = { approved: 1, hold: 1, rejected: 1, sent: 1 };
  var FILES = { lead: 'lead-db-data.json', cust: 'customer-sources.json', status: 'viewx-collection-status.json', field: 'viewx-field-run.json', log: 'viewx-home-log.json' };

  function str(v, n) { return typeof v === 'string' ? v.slice(0, n || 300) : ''; }
  function isNum(n) { return typeof n === 'number' && isFinite(n) && n >= 0; }
  function validEmail(e) { return typeof e === 'string' && e.length <= 254 && /^[^\s@<>",;:]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e); }
  function validDay(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) && new Date(Date.parse(s.slice(0, 10) + 'T00:00:00Z')).toISOString().slice(0, 10) === s.slice(0, 10); }

  /* ---- time (always KST, explicit) ---- */
  function parseAt(s) {
    if (typeof s !== 'string') return NaN;
    s = s.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return validDay(s) ? Date.parse(s + 'T00:00:00+09:00') : NaN;
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = s.replace(' ', 'T') + '+09:00';
    return Date.parse(s);
  }
  function fmtKst(s) {
    var t = parseAt(s);
    if (!isFinite(t)) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(s).trim())) return String(s).trim() + ' (KST 날짜)';
    return new Date(t + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') + ' KST';
  }

  /* ---- local state ---- */
  function parseLocalState(text) {
    var core = root.LeadDbCore;
    if (core && typeof core.parseState === 'function') { try { return core.parseState(text); } catch (e) { return null; } }
    var raw; try { raw = JSON.parse(text); } catch (e) { return null; }
    if (!raw || typeof raw !== 'object' || raw.v !== 1 || !raw.items || typeof raw.items !== 'object') return null;
    var st = { v: 1, items: Object.create(null) };
    Object.keys(raw.items).slice(0, 20000).forEach(function (k) {
      if (!/^(viewx|clipper):[A-Za-z0-9_.:-]{1,120}$/.test(k)) return;
      var it = raw.items[k];
      if (!it || typeof it !== 'object' || !STATUSES[it.status]) return;
      var o = { status: it.status, fp: str(it.fp, 600), history: [], snap: {} };
      var s = it.snap && typeof it.snap === 'object' ? it.snap : {};
      o.snap = { company: str(s.company, 200) };
      (Array.isArray(it.history) ? it.history.slice(0, 200) : []).forEach(function (e) {
        if (e && typeof e === 'object' && str(e.at, 30) && str(e.type, 30)) o.history.push({ at: str(e.at, 30), type: str(e.type, 30), note: str(e.note, 300) });
      });
      if (it.status === 'sent') {
        var m = it.sent && typeof it.sent === 'object' ? it.sent : null;
        if (!m || !validEmail(m.to) || !validDay(m.date)) return;
        o.sent = { date: m.date.slice(0, 10) };
      }
      st.items[k] = o;
    });
    return st;
  }
  // returns {state|null, error}. missing key = empty state; unreadable/corrupt = unavailable
  function readLocalState(storage) {
    try {
      var t = storage.getItem(LEAD_KEY);
      if (t == null) return { state: { v: 1, items: Object.create(null) } };
      var st = parseLocalState(t);
      return st ? { state: st } : { state: null, error: 'corrupt' };
    } catch (e) { return { state: null, error: 'unreadable' }; }
  }
  function readTriggerActivity(storage) {
    try {
      var t = storage.getItem(TRIG_KEY);
      if (t == null) return { list: [] };
      var a = JSON.parse(t);
      if (!Array.isArray(a)) return { list: null };
      return { list: a };
    } catch (e) { return { list: null }; }
  }

  /* ---- lead rows & counts ---- */
  function cleanViewxRows(data) {
    if (!data || data.kind !== 'leadmesh-lead-db' || data.version !== 1 || !Array.isArray(data.rows)) return null;
    var seen = Object.create(null), out = [];
    data.rows.forEach(function (r) {
      if (!r || typeof r !== 'object' || r.profile !== 'viewx') return;
      var id = str(r.id, 120);
      if (!/^[A-Za-z0-9_.:-]+$/.test(id) || !str(r.company, 200) || seen[id]) return;
      if (r.stage !== 'signal' && r.stage !== 'discovery') return;
      seen[id] = 1; out.push({ id: id, key: 'viewx:' + id, stage: r.stage });
    });
    return out;
  }
  // review = unreviewed (no stored item) signal rows; pending/done include stored items even if absent from feed. null = unknown.
  function leadCounts(rows, state) {
    var c = { review: null, pending: null, done: null };
    if (state) {
      c.pending = 0; c.done = 0;
      Object.keys(state.items).forEach(function (k) {
        if (k.indexOf('viewx:') !== 0) return;
        var s = state.items[k].status;
        if (s === 'approved') c.pending++; else if (s === 'sent') c.done++;
      });
    }
    if (rows && state) {
      c.review = rows.filter(function (r) { return r.stage !== 'discovery' && !state.items[r.key]; }).length;
    }
    return c;
  }
  // distinct viewx groups by id (fallback key)
  function customerCount(data) {
    if (!data || data.kind !== 'leadmesh-customer-sources' || data.version !== 1 || !Array.isArray(data.companies)) return null;
    var seen = Object.create(null), n = 0;
    data.companies.forEach(function (g) {
      if (!g || typeof g !== 'object') return;
      var id = str(g.id, 200) || str(g.key, 200);
      var vx = g.profile === 'viewx' || (Array.isArray(g.profiles) && g.profiles.indexOf('viewx') >= 0);
      if (!id || !vx || seen[id]) return;
      if (id.indexOf(':') > 0 && id.slice(0, id.indexOf(':')) !== 'viewx' && g.profile !== 'viewx') return;
      seen[id] = 1; n++;
    });
    return n;
  }

  /* ---- logs ---- */
  var TRIG_KO = { approve: '승인', approved: '승인', reject: '거절', rejected: '거절', reactivate: '다시 활성화', reactivated: '다시 활성화', 'review-again': '다시 검토', review_again: '다시 검토', returned: '검토로 되돌림', reset: '초기화' };
  var TYPE_KO = { returned: '검토로 되돌림', reset: '초기화', 'review-again': '다시 검토', approved: '제안 승인', sent: '제안 발송 기록', hold: '보류', rejected: '부적합 처리', open: '검토 대기로 복귀', reopened: '검토 대기로 복귀' };
  function safeNote(n) { n = str(n, 300); return !n || /@/.test(n) ? '' : n; }
  function cleanLog(o) { // parent-supplied home log
    if (!o || o.kind !== 'leadmesh-viewx-home-log' || o.version !== 1 || !Array.isArray(o.entries)) return null;
    var out = [];
    o.entries.forEach(function (e) {
      if (!e || typeof e !== 'object' || !isFinite(parseAt(str(e.at, 40)))) return;
      var title = str(e.title, 120); if (!title) return;
      out.push({ at: e.at.trim(), title: title, detail: safeNote(e.detail) });
    });
    return out;
  }
  function sortLog(list) {
    return list.map(function (e, i) { return { e: e, t: parseAt(e.at), i: i }; })
      .filter(function (x) { return isFinite(x.t); })
      .sort(function (a, b) { return b.t - a.t || a.i - b.i; })
      .map(function (x) { return x.e; }).slice(0, MAX_LOG);
  }
  var KIND_KO = { 'new': '신규 발견', upgrade: '신호 승격', hint: '힌트', update: '업데이트' };
  // sources: {status,field,log} each parsed JSON or undefined when failed. returns {state:'ok'|'unavailable', partial, entries}
  function collectionLog(src) {
    var entries = [], ok = 0, bad = 0;
    var st = src.status;
    if (st === undefined) bad++; else if (st && st.kind === 'leadmesh-viewx-collection-status' && st.version === 1) {
      ok++;
      if (isFinite(parseAt(str(st.checkedAt, 40)))) {
        var d = [['스캔', st.scanned], ['일치', st.matched], ['추가', st.added]].filter(function (p) { return isNum(p[1]); }).map(function (p) { return p[0] + ' ' + p[1]; }).join(' · ');
        entries.push({ at: st.checkedAt, title: '트리거 수집 점검', detail: d });
      }
    } else bad++;
    var f = src.field;
    if (f === undefined) bad++; else if (f && f.kind === 'leadmesh-viewx-field-run' && f.version === 1) {
      ok++;
      var m = f.metrics && typeof f.metrics === 'object' ? f.metrics : {};
      var ib = f.origins && f.origins.inbox && typeof f.origins.inbox === 'object' ? f.origins.inbox : {};
      var at = str(f.lastCycleAt, 40) || str(f.updatedAt, 40);
      if (isFinite(parseAt(at))) entries.push({ at: at, title: ({ running: '현장 수집 진행 중', done: '현장 수집 완료', completed: '현장 수집 완료', complete: '현장 수집 완료', stopped: '현장 수집 중지', degraded: '수집 이상 감지', dawn_done: '새벽 수집 완료', dawn_running: '새벽 수집 진행 중' }[f.status] || '현장 수집 · ' + (str(f.status, 20) || '상태')),
        detail: [['사이클', m.cycles], ['URL', m.urls], ['실패', m.failed], ['검증 신규 기업', ib.newCompanies], ['검증 신규 신호', ib.newSignals]].filter(function (p) { return isNum(p[1]); }).map(function (p) { return p[0] + ' ' + p[1]; }).join(' · ') });
      (Array.isArray(f.recent) ? f.recent.slice(0, 50) : []).forEach(function (r) {
        if (!r || typeof r !== 'object' || r.pending === true || r.origin !== 'inbox' || !isFinite(parseAt(str(r.at, 40))) || !str(r.company, 120)) return;
        entries.push({ at: r.at, title: (KIND_KO[r.kind] || str(r.kind, 20) || '수집') + ' · ' + str(r.company, 120),
          detail: [r.stage === 'signal' ? '신호' : r.stage === 'discovery' ? '탐색' : '', ({ studio: '스튜디오', production: '제작', commerce: '커머스' }[str(r.segment, 40)] || str(r.segment, 40))].filter(Boolean).join(' · ') });
      });
    } else bad++;
    var l = src.log;
    if (l !== undefined) { var cl = cleanLog(l); if (cl) { ok++; entries = entries.concat(cl.map(function (e) { e.feed = true; return e; })); } else bad++; } // optional file: absence is not an error
    var feed = entries.filter(function (e) { return e.feed; }), newest = -Infinity;
    feed.forEach(function (e) { newest = Math.max(newest, parseAt(e.at)); });
    if (feed.length) entries = feed.concat(entries.filter(function (e) { return !e.feed && parseAt(e.at) > newest; }));
    var dup = Object.create(null);
    entries = entries.filter(function (e) { var k = parseAt(e.at) + '|' + e.title; if (dup[k]) return false; dup[k] = 1; return true; });
    var anyData = ok > 0;
    return { state: anyData ? 'ok' : 'unavailable', partial: anyData && bad > 0, entries: sortLog(entries) };
  }
  function activityLog(state, trig) {
    var entries = [], ok = 0;
    if (state) {
      ok++;
      Object.keys(state.items).forEach(function (k) {
        if (k.indexOf('viewx:') !== 0) return;
        var it = state.items[k], co = str(it.snap && it.snap.company, 120) || '(회사명 없음)';
        (it.history || []).forEach(function (h) {
          if (!isFinite(parseAt(h.at))) return;
          var base = TYPE_KO[h.type] || str(h.type, 30);
          entries.push({ at: h.at, title: base + ' · ' + co, detail: '', src: 'lead' });
        });
      });
    }
    if (trig && trig.list) {
      ok++;
      trig.list.slice(-500).forEach(function (a) {
        if (!a || typeof a !== 'object' || !isFinite(parseAt(str(a.at, 40)))) return;
        var type = str(a.type, 30), subj = str(a.subject, 120);
        if (/@/.test(subj)) subj = '';
        entries.push({ at: a.at, title: '트리거 ' + (TRIG_KO[type] || '활동') + (subj ? ' · ' + subj : ''), detail: '', src: 'trigger' });
      });
    }
    return { state: ok ? 'ok' : 'unavailable', entries: sortLog(entries) };
  }

  var api = { TRIG_KO: TRIG_KO, parseAt: parseAt, fmtKst: fmtKst, parseLocalState: parseLocalState, readLocalState: readLocalState, readTriggerActivity: readTriggerActivity,
    cleanViewxRows: cleanViewxRows, leadCounts: leadCounts, customerCount: customerCount, collectionLog: collectionLog, activityLog: activityLog, ROWS_SHOWN: ROWS_SHOWN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') { root.LeadmeshViewXHome = Object.assign(root.LeadmeshViewXHome || {}, { _pure: api }); return; }

  /* ---------- UI ---------- */
  var cache = { at: 0, data: null, inflight: null };
  var mounted = new Set();

  function getJson(name) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT) : 0;
    return fetch('./' + name, { method: 'GET', credentials: 'same-origin', cache: 'no-cache', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (j) { clearTimeout(timer); return j; }, function () { clearTimeout(timer); return undefined; });
  }
  function load(force) {
    if (cache.inflight) return cache.inflight;
    if (!force && cache.data && Date.now() - cache.at < TTL) return Promise.resolve(cache.data);
    var keys = Object.keys(FILES);
    cache.inflight = Promise.all(keys.map(function (k) { return getJson(FILES[k]); })).then(function (vals) {
      var d = {}; keys.forEach(function (k, i) { d[k] = vals[i]; });
      cache.data = d; cache.at = Date.now(); cache.inflight = null;
      refreshAll(); return d;
    }, function () { cache.inflight = null; return cache.data; });
    return cache.inflight;
  }

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmtN(n) { return isNum(n) ? String(Math.floor(n)) : '–'; }
  function card(label, n, href, wide) {
    var a = h('a', 'vxh-card' + (wide ? ' wide' : '')); a.href = href;
    var num = h('span', 'vxh-n' + (isNum(n) ? '' : ' na'), fmtN(n));
    if (!isNum(n)) num.setAttribute('aria-label', '알 수 없음');
    a.appendChild(num);
    a.appendChild(h('span', 'vxh-l', label));
    if (wide) { var ar = h('span', 'vxh-go', '→'); ar.setAttribute('aria-hidden', 'true'); a.appendChild(ar); }
    return a;
  }
  // metas: array of strings shown as plain full-width metadata below the cards ({warn:true,t} for problems)
  function group(title, side, cards, metas, cls) {
    var s = h('section', 'vxh-group ' + (cls || '')), hd = h('div', 'vxh-gt'); hd.appendChild(h('h2', 'vxh-gh', title));
    if (side) hd.appendChild(h('span', 'vxh-side', side));
    s.appendChild(hd);
    var g = h('div', 'vxh-cards'); cards.forEach(function (c) { g.appendChild(c); }); s.appendChild(g);
    (metas || []).forEach(function (m) { if (m) s.appendChild(h('p', 'vxh-meta' + (m.warn ? ' warn' : ''), m.t || m)); });
    return s;
  }
  function row(e, localBadge) {
    var li = h('li', 'vxh-row');
    var top = h('div', 'vxh-rt'); top.appendChild(h('span', 'vxh-rtitle', e.title));
    if (localBadge) top.appendChild(h('span', 'vxh-tag', '이 브라우저'));
    li.appendChild(top);
    if (e.detail) li.appendChild(h('div', 'vxh-rd', e.detail));
    var t = h('time', 'vxh-time', fmtKst(e.at)); li.appendChild(t);
    return li;
  }
  function logBox(title, log, emptyMsg, unavailMsg, opts) {
    opts = opts || {};
    var s = h('section', 'vxh-log'); s.appendChild(h('h2', 'vxh-gh', title));
    if (opts.note) s.appendChild(h('p', 'vxh-meta', opts.note));
    if (log.state === 'unavailable') s.appendChild(h('p', 'vxh-warn', unavailMsg));
    else {
      if (log.partial) s.appendChild(h('p', 'vxh-warn', '일부 소스를 불러오지 못해 기록이 빠졌을 수 있습니다.'));
      if (!log.entries.length) s.appendChild(h('p', 'vxh-empty', emptyMsg));
      else {
        var ul = h('ul', 'vxh-rows'), first = log.entries.slice(0, ROWS_SHOWN), rest = log.entries.slice(ROWS_SHOWN);
        first.forEach(function (e) { ul.appendChild(row(e, opts.local && e.src === 'trigger')); });
        s.appendChild(ul);
        if (rest.length) {
          var d = h('details', 'vxh-more'); d.appendChild(h('summary', '', '더 보기 (' + rest.length + '건)'));
          var ul2 = h('ul', 'vxh-rows'); rest.forEach(function (e) { ul2.appendChild(row(e, opts.local && e.src === 'trigger')); });
          d.appendChild(ul2); s.appendChild(d);
        }
      }
    }
    if (opts.foot) s.appendChild(opts.foot);
    return s;
  }

  function build(el) {
    var o = el._vxh || {}, data = cache.data, tc = o.triggerCounts && typeof o.triggerCounts === 'object' ? o.triggerCounts : {};
    var storage = null; try { storage = root.localStorage; } catch (e) { storage = null; }
    var local = storage ? readLocalState(storage) : { state: null }, trig = storage ? readTriggerActivity(storage) : { list: null };
    var rows = data ? cleanViewxRows(data.lead) : null, lc = leadCounts(rows, local.state);
    var cust = data ? customerCount(data.cust) : null;
    var frag = document.createDocumentFragment();

    var head = h('div', 'vxh-head');
    head.appendChild(h('h1', 'vxh-h1', '뷰엑스 홈'));
    var status = !data ? '불러오는 중…' : '';
    if (status) head.appendChild(h('span', 'vxh-meta', status));
    frag.appendChild(head);

    var counts = h('div', 'vxh-counts');
    var hk = o.hooks && typeof o.hooks === 'object' ? o.hooks : {}, wk = hk.weeklyIdeaCount != null ? hk.weeklyIdeaCount : hk.weeklyIdeas != null ? hk.weeklyIdeas : hk.ideas;
    var weekly = Array.isArray(wk) ? wk.length : wk;
    counts.appendChild(group('트리거', Array.isArray(o.triggerRules) ? '규칙 ' + o.triggerRules.length + '개' : '', [
      card('검토', tc.review, '#triggers/review'),
      card('완료', tc.done, '#triggers/done')], [
      isNum(tc.active) && isNum(tc.rejected) ? '승인 ' + tc.active + ' · 거절 ' + tc.rejected : '',
      isNum(weekly) ? '주간 아이디어 별도 제안 ' + Math.floor(weekly) + '건' : ''], 'trig'));
    counts.appendChild(group('리드', '', [
      card('검토', lc.review, './lead-db.html?seller=viewx&stage=review'),
      card('제안대기', lc.pending, './lead-db.html?seller=viewx&stage=pending'),
      card('제안완료', lc.done, './lead-db.html?seller=viewx&stage=done')], [
      local.state ? '' : { warn: true, t: '제안 상태는 이 브라우저에 저장된 값이라 읽지 못했습니다.' },
      data && rows == null ? { warn: true, t: '신호 목록 불러오기 실패' } : ''], 'lead'));
    counts.appendChild(group('고객 DB', '', [card('뷰엑스 기업', cust, './customers.html?seller=viewx', true)], [
      data && cust == null ? { warn: true, t: '고객 원장 불러오기 실패' } : ''], 'cust'));
    frag.appendChild(counts);
    frag.appendChild(h('p', 'vxh-meta', '리드 제안대기/완료와 활동 기록은 이 브라우저에 저장된 값입니다. 다른 기기와 다를 수 있습니다. 시간은 모두 한국시간(KST)입니다.'));

    var field = h('a', 'vxh-field', '현장 수집 상세 보기'); field.href = './viewx-field.html';
    var src = data ? { status: data.status, field: data.field, log: data.log } : null;
    var clog = src ? collectionLog(src) : { state: 'unavailable', entries: [] };
    frag.appendChild(logBox('수집 로그', clog, '아직 수집 기록이 없습니다.', data ? '수집 기록을 불러오지 못했습니다. 잠시 후 다시 확인하세요.' : '수집 기록을 불러오는 중입니다.', { foot: field }));
    frag.appendChild(logBox('활동 로그', activityLog(local.state, trig), '아직 활동 기록이 없습니다.', '이 브라우저의 활동 기록을 읽지 못했습니다.',
      { local: true, note: '이 브라우저에 저장된 기록입니다. 수신자 정보와 메모의 이메일은 표시하지 않습니다.' }));
    return frag;
  }
  function paint(el) {
    var openStates = Array.prototype.map.call(el.querySelectorAll('details'), function (d) { return d.open; });
    el.replaceChildren(build(el));
    Array.prototype.forEach.call(el.querySelectorAll('details'), function (d, i) { if (openStates[i]) d.open = true; });
  }
  function refreshAll() {
    mounted.forEach(function (el) {
      if (el.isConnected) { el._vxhSeen = true; try { paint(el); } catch (e) {} }
      else if (el._vxhSeen) mounted.delete(el);
    });
  }
  function render(opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    var el = document.createElement('div'); el.className = 'vxh';
    el._vxh = { triggerCounts: opts.triggerCounts, triggerRules: opts.triggerRules, background: opts.background, hooks: opts.hooks };
    mounted.forEach(function (m) { if (!m.isConnected && m._vxhSeen) mounted.delete(m); });
    if (mounted.size > 20) mounted.delete(mounted.values().next().value);
    mounted.add(el);
    paint(el);
    load(false);
    return el;
  }
  if (root.addEventListener) {
    root.addEventListener('storage', function (e) { if (!e.key || e.key === LEAD_KEY || e.key === TRIG_KEY) refreshAll(); });
    if (root.document) root.document.addEventListener('visibilitychange', function () { if (!root.document.hidden && mounted.size) load(false); });
  }
  root.LeadmeshViewXHome = { render: render, refresh: function () { return load(true); }, _pure: api };
})(typeof window !== 'undefined' ? window : globalThis);
