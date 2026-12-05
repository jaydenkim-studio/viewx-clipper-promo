(function (root) {
  'use strict';
  var KEY = 'leadmesh.lead-db.v1', LEGACY_KEY = 'leadmesh.viewx.queue.v2';
  var DAY = 86400000, PAST = 30, FUTURE = 45, CONTACT_FRESH = 30, PAGE = 25;
  var STATUSES = { approved: 1, hold: 1, rejected: 1, sent: 1 };
  var SELLERS = { viewx: '뷰엑스', clipper: '클리퍼' };

  function kstToday(now) { return new Date((now == null ? Date.now() : now) + 9 * 3600000).toISOString().slice(0, 10); }
  function dayNum(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(s)) return NaN;
    var d = s.slice(0, 10), t = Date.parse(d + 'T00:00:00Z');
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== d) return NaN;
    return t / DAY;
  }
  function str(v, n) { return typeof v === 'string' ? v.slice(0, n || 500) : ''; }
  function safeUrl(u) {
    if (typeof u !== 'string') return '';
    try { var x = new URL(u.trim()); if (x.protocol !== 'https:' || x.username || x.password) return ''; return x.href; } catch (e) { return ''; }
  }
  function canon(s) { return String(s || '').toLowerCase().replace(/\(주\)|주식회사|㈜|\(유\)|유한회사|co\.?,?\s*ltd\.?/g, '').replace(/[\s.,()\-_/&·'"]+/g, ''); }
  function validEmail(e) { return typeof e === 'string' && e.length <= 254 && /^[^\s@<>",;:]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e); }
  function scopedId(seller, id) { return seller + ':' + id; }
  function fingerprint(r) { return [r.signalAt || '', r.sourceUrl || '', r.signalTitle || ''].join('|'); }
  // internalOnly = backend marks RFP/bid (no outreach). Precise text match only; plain 공고 (e.g. 채용 공고) is not RFP.
  function isRfp(r) { return r.internalOnly === true || /\brfp\b|입찰|제안요청/i.test((r.event || '') + ' ' + (r.signalTitle || '')); }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } }
  function related(a, b) { return !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a)); }
  // Manual reference contacts (recruitment / named-work). Never contacts, recipients, CSV, send state.
  var REF_TYPES = { recruitment: '채용 문의', 'named-work': '담당자 업무용', 'partner-reference': '제휴 문의(수동 참고)', 'press-reference': '언론·홍보 문의(수동 참고)', 'ir-reference': '투자자 관계 문의(수동 참고)', 'store-reference': '쇼핑몰·판매자 공개 이메일', 'general-reference': '대표 문의 이메일' };
  function isPub(t) { return t === 'store-reference' || t === 'general-reference'; }
  // Mirrors backend roles. press/ir: primary-domain only, whitelisted role mailbox (optional digits / -kr / -team suffix).
  // Exact mirror of backend lists; evidence-gated locals (publishing/info/inquiry/enquiry) were validated server-side.
  var PARTNER_ROLE = /^(partner|partners|partnership|partnerships|biz|business|bd|collab|collaboration|cooperation|coop|proposal|proposals|alliance|newbiz|publishing|info|inquiry|enquiry)$/i;
  var PRESS_ROLE = /^(media|press|pr|newsroom|publicrelations|public-relations|pressroom|press-team|media-team|pressteam|mediateam)$/i;
  var IR_ROLE = /^(ir|investor|investors|investorrelations|investor-relations|jype_ir|ircontactus)$/i;
  function roleOf(l) { return l.replace(/[._+-]?\d+$/, ''); }
  var REF_SOURCES = { official: '공식 사이트', 'company-job-post': '회사 직접 게시 채용공고' };
  // Mirrors backend lead-db-reference-contacts.mjs (job-detail pages only; exact path shapes).
  var JOB_HOSTS = [
    [/^(www\.)?wanted\.co\.kr$/, /^\/wd\/\d+\/?$/],
    [/^(www\.)?jobkorea\.co\.kr$/, /^\/Recruit\/GI_Read\/\d+\/?$/i],
    [/^(www\.)?saramin\.co\.kr$/, /^\/zf_user\/jobs\/relay\/view\/?$/i],
    [/^(www\.)?filmmakers\.co\.kr$/, /^\/(crewRecruitingPro|crewRecruiting|castingPro|castingOpen|casting|castings|crew|crews)\/\d+\/?$/i]
  ];
  var PLATFORM = /(^|\.)(wanted\.co\.kr|wantedlab\.com|jobkorea\.co\.kr|saramin\.co\.kr|filmmakers\.co\.kr|incruit\.com|jobplanet\.co\.kr|catch\.co\.kr|linkedin\.com|naver\.com|tistory\.com|github\.io|notion\.site|notion\.so|instagram\.com|facebook\.com|youtube\.com|google\.com|kakao\.com)$/i;
  var GENERIC = /^(info|cs|help|helpdesk|support|hello|hi|contact|contactus|office|mail|admin|administrator|service|customer|customerservice|noreply|no-reply|donotreply|webmaster|postmaster|abuse|billing|account|accounts|privacy|legal|complaint|inquiry|enquiry|team|master|root|sales|marketing|press|ad|ads)$/i;
  function isJobDetail(u) { try { var x = new URL(u); return JOB_HOSTS.some(function (j) { return j[0].test(x.hostname.toLowerCase()) && j[1].test(x.pathname) && (!/saramin/.test(x.hostname) || /^\d+$/.test(x.searchParams.get("rec_idx") || "")); }); } catch (e) { return false; } }
  var FREE_MAIL = ['gmail.com', 'googlemail.com', 'naver.com', 'kakao.com', 'daum.net', 'hanmail.net', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.kr', 'icloud.com', 'me.com', 'nate.com', 'proton.me', 'protonmail.com'];
  function subOf(a, b) { return !!a && !!b && (a === b || a.endsWith('.' + b)); } // a equals or is a subdomain of b (never reverse)
  // officialAliasDomain: exact registrable-looking domain, never shared/platform/free/public-suffix. '' = none, null = invalid.
  var SHARED = /^(co\.kr|or\.kr|go\.kr|ne\.kr|re\.kr|pe\.kr|ac\.kr|com|net|org|kr|io|co|app|dev|me)$|(^|\.)(blogspot\.com|wixsite\.com|wordpress\.com|vercel\.app|netlify\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|modoo\.at|imweb\.me|cafe24\.com|naver\.com|daum\.net)$/i;
  function aliasOf(c) {
    if (c.officialAliasDomain == null || c.officialAliasDomain === '') return c.type === 'partner-reference' ? '' : '';
    var a = typeof c.officialAliasDomain === 'string' ? c.officialAliasDomain.trim().toLowerCase() : '';
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a) || SHARED.test(a) || PLATFORM.test(a) || FREE_MAIL.indexOf(a) >= 0 || c.sourceType !== 'official') return null;
    return a;
  }
  // store/general public inbox: explicit publicInbox:true, official same-site (or verified non-shared alias) source,
  // mail on primary/exact alias/validated delegated domain; free mail only with verified business-use marker + non-generic local.
  function pubOk(c, parts, eh, sh, uh, url) {
    if (c.publicInbox !== true || c.sourceType !== 'official') return false;
    if (PLATFORM.test(eh) && FREE_MAIL.indexOf(eh) < 0) return false;
    var alias = aliasOf(c); if (alias === null) return false;
    var dd = typeof c.delegatedDomain === 'string' ? c.delegatedDomain.trim().toLowerCase() : '';
    if (alias && dd) return false;
    if (PLATFORM.test(uh) || isJobDetail(url)) return false;
    var siteOk = !!sh && !PLATFORM.test(sh) && !SHARED.test(sh) && subOf(uh, sh);
    if (!(siteOk || (!!alias && uh === alias))) return false;
    if (FREE_MAIL.indexOf(eh) >= 0) return /[a-z]/i.test(parts[0]) && parts[0].length >= 3 && !GENERIC.test(parts[0].replace(/[._+-]?\d+$/, ''));
    if ((!!sh && subOf(eh, sh)) || (alias && eh === alias)) return true;
    return !alias && !!dd && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dd) && dd === eh && dd !== sh && !SHARED.test(dd) && !PLATFORM.test(dd);
  }
  function refOk(c, site, sourceUrl) {
    if (!c || typeof c !== 'object' || !validEmail(c.email)) return false;
    var url = safeUrl(c.url);
    if (!url) return false;
    if (!Object.prototype.hasOwnProperty.call(REF_TYPES, c.type) || !Object.prototype.hasOwnProperty.call(REF_SOURCES, c.sourceType)) return false;
    var parts = c.email.trim().toLowerCase().split('@'), eh = parts[1], sh = hostOf(site), uh = hostOf(url);
    var free = FREE_MAIL.indexOf(eh) >= 0;
    if (isPub(c.type)) return pubOk(c, parts, eh, sh, uh, url);
    var pr = c.type === 'press-reference' || c.type === 'ir-reference', pt = c.type === 'partner-reference';
    var role = roleOf(parts[0].replace(/[._+-]?\d+$/, ''));
    if (PLATFORM.test(eh) && !free) return false;
    if (pr) { if (free || c.sourceType !== 'official' || c.officialAliasDomain || c.delegatedDomain || !(c.type === 'press-reference' ? PRESS_ROLE : IR_ROLE).test(role)) return false; }
    else if (pt) { if (free || !PARTNER_ROLE.test(role)) return false; }
    else if (GENERIC.test(parts[0].replace(/[._+-]?\d+$/, ''))) return false;
    var official = c.sourceType === 'official';
    if (c.type === 'partner-reference' && !official) return false;
    var alias = aliasOf(c);
    if (alias === null) return false;
    var srcOk = official ? (!PLATFORM.test(uh) && !isJobDetail(url) && ((!!sh && !PLATFORM.test(sh) && subOf(uh, sh)) || (!!alias && subOf(uh, alias))) && (c.type !== 'partner-reference' || !alias || subOf(uh, alias))) : (isJobDetail(url) && !!sourceUrl && url === sourceUrl);
    if (!srcOk) return false;
    if (pr) return !!sh && subOf(uh, sh) && subOf(eh, sh);
    if (free) return c.publicWorkAddress === true && /[a-z]/.test(parts[0]) && parts[0].length >= 3;
    if (subOf(eh, sh) || (alias && subOf(eh, alias))) return true;
    // exact delegated mailbox domain: official same-site source only, never free/platform
    var dd = typeof c.delegatedDomain === 'string' ? c.delegatedDomain.trim().toLowerCase() : '';
    if (pt && (alias || !(!!sh && subOf(uh, sh)))) return false;
    return official && !!dd && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dd) && dd === eh && dd !== sh && FREE_MAIL.indexOf(dd) < 0 && !PLATFORM.test(dd);
  }
  function referenceContacts(r, today) {
    if (!r || r.internalOnly === true || isRfp(r) || !Array.isArray(r.referenceContacts)) return [];
    return r.referenceContacts.filter(function (c) { return contactState(c, today) === 'verified'; });
  }
  // checkedAt: date-only stays; full ISO instants become the KST calendar day; invalid -> ''
  function kstDay(v) {
    if (typeof v !== 'string') return '';
    v = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Number.isFinite(dayNum(v)) ? v : '';
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) return '';
    var t = Date.parse(v); return Number.isFinite(t) ? kstToday(t) : '';
  }
  function refLabel(c) { return REF_TYPES[c.type] || ''; }
  // bulk plan: only explicitly selected pending rows; recipient = first verified contact (same as CSV)
  function bulkPlan(rows, selected, st, seller, today) {
    var idx = sentIndex(st, seller), ok = [], skipped = [], seenCo = Object.create(null), seenMail = Object.create(null);
    rows.forEach(function (r) {
      if (!selected[r.key]) return;
      var it = st.items[r.key], why = '', vc = verifiedContacts(r, today)[0];
      if (!it || it.status !== 'approved') why = '제안대기 상태가 아닙니다.';
      else if (isRfp(r)) why = 'RFP/내부 전용';
      else if ((why = whyInvalid(r, today))) { /* invalid signal */ }
      else if (it.fp && it.fp !== r.fp) why = '신호 정보가 승인 후 변경됨';
      else if (!vc) why = '확인된 수신자 없음';
      else if ((why = idx.why(r, vc.email, today))) { /* prior send */ }
      else if (seenCo[canon(r.company)] || seenMail[vc.email.toLowerCase()]) why = '같은 배치에 중복(기업/주소)';
      if (why) { skipped.push({ r: r, why: why }); return; }
      seenCo[canon(r.company)] = 1; seenMail[vc.email.toLowerCase()] = 1; ok.push({ r: r, to: vc.email });
    });
    return { ok: ok, skipped: skipped };
  }
  var FREE = /^(gmail|googlemail|naver|daum|hanmail|kakao|nate|yahoo|hotmail|outlook|live|icloud|me|msn|qq|163|126|proton|protonmail)\./i;
  var ROLE = /^(info|contact|sales|biz|business|hello|office|mail|admin|marketing|press|pr|team|partnership|partners|ad|ads|media|studio|production|inquiry|enquiry|문의)$/i;
  function roleLocal(l) { return ROLE.test(String(l).replace(/[._-]?\d+$/, '')); }
  // usable outreach contact: role address on official domain, https source on same domain
  function contactOk(c, website) {
    var m = String(c.email || '').toLowerCase().split('@'), url = safeUrl(c.url);
    if (m.length !== 2 || FREE.test(m[1]) || !roleLocal(m[0]) || !url) return false;
    var off = hostOf(website) || hostOf(url);
    return related(m[1], off) && related(hostOf(url), off);
  }

  function cleanRows(data, seller) {
    if (!data || data.kind !== 'leadmesh-lead-db' || data.version !== 1 || !Array.isArray(data.rows)) return null;
    var seen = Object.create(null), out = [];
    data.rows.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var id = str(r.id, 120), company = str(r.company, 200);
      if (!/^[A-Za-z0-9_.:-]+$/.test(id) || !company || seen[id]) return;
      if (r.profile !== seller) return;
      var stage = r.stage === 'signal' ? 'signal' : r.stage === 'discovery' ? 'discovery' : '';
      if (!stage) return;
      seen[id] = 1;
      var internal = r.internalOnly === true, rawC = Array.isArray(r.contacts) ? r.contacts.slice(0, 10) : [];
      var contacts = [];
      if (!internal) rawC.forEach(function (c) {
        if (c && validEmail(c.email) && contactOk(c, safeUrl(r.website))) contacts.push({ email: c.email.trim(), url: safeUrl(c.url), checkedAt: str(c.checkedAt, 10) });
      });
      var row = {
        id: id, key: scopedId(seller, id), legacyId: /^[A-Za-z0-9_-]+$/.test(str(r.legacyId, 120)) ? r.legacyId : '',
        profile: str(r.profile, 60), company: company, website: safeUrl(r.website), segment: str(r.segment, 60),
        signalTitle: str(r.signalTitle, 300), event: str(r.event, 80), signalAt: str(r.signalAt, 10), observedAt: str(r.observedAt, 10),
        sourceUrl: safeUrl(r.sourceUrl), evidence: str(r.evidence, 1000), pitch: str(r.pitch, 1500), stage: stage,
        internalOnly: internal, contacts: contacts, hiddenContacts: internal, rejectedContacts: internal ? 0 : rawC.length - contacts.length,
        contactStatus: str(r.contactStatus, 40),
        deadlineAt: str(r.deadlineAt, 10), verifiedTrigger: r.verifiedTrigger === true, existingCustomerEvent: r.existingCustomerEvent === true, triggerId: /^[A-Za-z0-9_.:-]{1,120}$/.test(str(r.triggerId, 120)) ? r.triggerId : '',
        // backend-flagged ViewX discovery surfaced for review; still discovery, never approvable, no signal implied
        reviewImported: seller === 'viewx' && stage === 'discovery' && r.reviewImported === true
      };
      row.referenceContacts = [];
      if (!internal && Array.isArray(r.referenceContacts)) r.referenceContacts.slice(0, 5).forEach(function (c) {
        if (refOk(c, row.website, row.sourceUrl)) row.referenceContacts.push({ email: c.email.trim(), url: safeUrl(c.url), checkedAt: kstDay(c.checkedAt), type: c.type, sourceType: c.sourceType, publicWorkAddress: c.publicWorkAddress === true, publicInbox: c.publicInbox === true, delegatedDomain: typeof c.delegatedDomain === 'string' ? c.delegatedDomain.trim().toLowerCase() : '', officialAliasDomain: aliasOf(c) || '' });
      });
      row.fp = fingerprint(row);
      out.push(row);
    });
    return out;
  }

  // legacy-approved rows with no signal date may fall back to the source checked date (observedAt)
  function effectiveDate(r) { if (r.signalAt) return { date: r.signalAt, fallback: false }; if ((r.verifiedTrigger === true || r.legacyId) && r.observedAt) return { date: r.observedAt, fallback: true }; return { date: '', fallback: false }; }
  // returns '' when valid for approval, otherwise Korean reason
  function whyInvalid(r, today) {
    if (r.reviewImported === true) return '고객 DB 탐색 편입 항목은 신호 미확인이라 승인할 수 없습니다.';
    if (r.stage !== 'signal') return '탐색 항목은 승인할 수 없습니다.';
    if (isRfp(r)) return '입찰/RFP 신호는 승인 대상이 아닙니다.';
    var eff = effectiveDate(r), n = dayNum(eff.date), t = dayNum(today);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eff.date) || !Number.isFinite(n)) return '신호 날짜가 없거나 올바르지 않습니다.';
    if (!r.signalTitle || !r.sourceUrl) return '신호 제목 또는 https 출처가 없습니다.';
    if (t - n > PAST) return '신호가 ' + PAST + '일보다 오래되었습니다.';
    if (n - t > FUTURE) return '신호 날짜가 너무 먼 미래입니다.';
    if (r.deadlineAt) { var d = dayNum(r.deadlineAt); if (Number.isFinite(d) && d < t) return '마감일이 지났습니다.'; }
    return '';
  }
  function contactState(c, today) {
    var n = dayNum(c.checkedAt), t = dayNum(today);
    if (!Number.isFinite(n) || n > t) return 'unknown';
    return t - n <= CONTACT_FRESH ? 'verified' : 'stale';
  }
  function verifiedContacts(r, today) { return r.contacts.filter(function (c) { return contactState(c, today) === 'verified'; }); }

  function csvCell(v) {
    v = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
    if (/^[\s\u00a0\ufeff=+\-@]/.test(v)) v = "'" + v;
    return '"' + v.replace(/"/g, '""') + '"';
  }
  // rows: approved & valid; one org once; first verified email
  function buildCsv(rows, today, sentIdx) {
    sentIdx = sentIdx || { blocked: function () { return false; } };
    var seen = Object.create(null), seenMail = Object.create(null), lines = [['회사', '이메일', '연락처 출처', '확인일', '신호', '신호일', '출처', '제안문'].map(csvCell).join(',')], n = 0;
    rows.forEach(function (r) {
      if (r.reviewImported === true) return;
      var vc = verifiedContacts(r, today)[0], k = canon(r.company);
      if (!vc || !k || seen[k] || seenMail[vc.email.toLowerCase()] || sentIdx.blocked(r, vc.email, today)) return;
      seen[k] = 1; seenMail[vc.email.toLowerCase()] = 1; n++;
      lines.push([r.company, vc.email, vc.url, vc.checkedAt, r.signalTitle, r.signalAt, r.sourceUrl, r.pitch].map(csvCell).join(','));
    });
    return { text: '\ufeff' + lines.join('\r\n') + '\r\n', count: n };
  }

  // prior-send guard: same company already sent for same signal, or sent today; same email with same signal
  function sentIndex(state, seller) {
    var list = [];
    Object.keys(state.items).forEach(function (k) {
      var it = state.items[k]; if (k.indexOf(seller + ':') !== 0 || it.status !== 'sent' || !it.sent) return;
      list.push({ co: canon(it.snap.company), fp: it.fp, date: it.sent.date, to: it.sent.to.toLowerCase(), key: k });
    });
    return { list: list, blocked: function (r, email, today) { return this.why(r, email, today) !== ''; },
      why: function (r, email, today) {
        var co = canon(r.company), hit = '';
        list.forEach(function (x) {
          if (x.key === r.key) return;
          if (x.co === co && (x.fp === r.fp || x.date === today)) hit = '같은 기업에 이미 발송 기록이 있습니다(' + x.date + ').';
          else if (email && x.to === String(email).toLowerCase() && x.fp === r.fp) hit = '같은 주소로 같은 신호에 이미 발송 기록이 있습니다.';
        });
        return hit;
      } };
  }
  function roleAddressOk(email, website) {
    var m = String(email).toLowerCase().split('@'), host = hostOf(website);
    return m.length === 2 && !!host && !FREE.test(m[1]) && roleLocal(m[0]) && related(m[1], host);
  }
  function emptyState() { return { v: 1, items: Object.create(null) }; }
  function cleanHistory(h) {
    return (Array.isArray(h) ? h : []).slice(0, 200).map(function (e) {
      if (!e || typeof e !== 'object') return null;
      return { at: str(e.at, 30), type: str(e.type, 30), note: str(e.note, 300) };
    }).filter(function (e) { return e && e.at && e.type; });
  }
  function cleanItem(it) {
    if (!it || typeof it !== 'object' || !STATUSES[it.status]) return null;
    var out = { status: it.status, fp: str(it.fp, 600), snap: {}, history: cleanHistory(it.history) };
    var s = it.snap && typeof it.snap === 'object' ? it.snap : {};
    out.snap = { company: str(s.company, 200), signalTitle: str(s.signalTitle, 300), signalAt: str(s.signalAt, 10), sourceUrl: safeUrl(s.sourceUrl) };
    if (it.status === 'sent') {
      var m = it.sent && typeof it.sent === 'object' ? it.sent : null;
      if (!m || !validEmail(m.to) || !Number.isFinite(dayNum(m.date))) return null;
      out.sent = { date: m.date.slice(0, 10), to: m.to, toSource: m.toSource === 'published' ? 'published' : 'operator-attested', subject: str(m.subject, 200), ref: str(m.ref, 200) };
    }
    return out;
  }
  function parseState(text) {
    var raw;
    try { raw = JSON.parse(text); } catch (e) { return null; }
    if (!raw || typeof raw !== 'object' || raw.v !== 1 || !raw.items || typeof raw.items !== 'object') return null;
    var st = emptyState();
    Object.keys(raw.items).slice(0, 20000).forEach(function (k) {
      if (!/^(viewx|clipper):[A-Za-z0-9_.:-]{1,120}$/.test(k)) return;
      var it = cleanItem(raw.items[k]); if (it) st.items[k] = it;
    });
    return st;
  }
  function lastAt(it) { return it.history.length ? it.history[it.history.length - 1].at : ''; }
  function mergeState(a, b) {
    Object.keys(b.items).forEach(function (k) {
      var x = a.items[k], y = b.items[k];
      if (!x) { a.items[k] = y; return; }
      var seen = Object.create(null), hist = [];
      x.history.concat(y.history).forEach(function (e) { var s = e.at + '|' + e.type + '|' + e.note; if (!seen[s]) { seen[s] = 1; hist.push(e); } });
      hist.sort(function (p, q) { return p.at < q.at ? -1 : p.at > q.at ? 1 : 0; });
      var win = x.status === 'sent' ? x : y.status === 'sent' ? y : (lastAt(y) > lastAt(x) ? y : x);
      a.items[k] = { status: win.status, fp: win.fp, snap: win.snap, history: hist.slice(-200) };
      if (win.sent) a.items[k].sent = win.sent;
    });
    return a;
  }
  function stamp() { return new Date().toISOString(); }
  function addHist(it, type, note) { it.history.push({ at: stamp(), type: type, note: note || '' }); if (it.history.length > 200) it.history.shift(); }

  // pure: validate a send record. returns {ok,error,record}
  function validateSend(f, today) {
    if (!f.confirmed) return { ok: false, error: '외부에서 실제로 발송했음을 확인해야 합니다.' };
    var n = dayNum(f.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '') || !Number.isFinite(n)) return { ok: false, error: '발송일을 입력하세요.' };
    if (n > dayNum(today)) return { ok: false, error: '발송일은 미래일 수 없습니다.' };
    var to = String(f.to || '').trim();
    if (!validEmail(to)) return { ok: false, error: '수신자 이메일을 정확히 입력하세요.' };
    var pub = (f.published || []).some(function (e) { return e.toLowerCase() === to.toLowerCase(); });
    if (!pub) {
      if (!f.attest) return { ok: false, error: '공개 확인 주소가 아닌 경우, 회사 공식 사이트의 대표/부서 주소임을 직접 확인했다고 체크해야 합니다.' };
      if (!roleAddressOk(to, f.website)) return { ok: false, error: '직접 입력은 회사 웹사이트와 같은 도메인의 부서/대표 주소(info@, sales@ 등)만 가능합니다. 개인·무료 메일은 기록할 수 없습니다.' };
    }
    return { ok: true, record: { date: f.date, to: to, toSource: pub ? 'published' : 'operator-attested', subject: str(f.subject, 200), ref: str(f.ref, 200) } };
  }
  // legacy migration decision (pure)
  function legacyDecision(row, legacy, today) {
    if (!row.legacyId || !legacy || !legacy.rev) return null;
    var v = legacy.rev[row.legacyId];
    if (!v || typeof v !== 'object' || v.status !== 'reviewed' || v.signalKey !== (row.signalAt || '') + '|' + row.sourceUrl || !row.sourceUrl) return null;
    if (v.co && v.co !== canon(row.company)) return null;
    if (whyInvalid(row, today)) return null;
    return 'approved';
  }

  // ViewX accordion model: summary email + draft eligibility (pure; no invented claims)
  var NOEMAIL = '이메일 확인불가';
  function vxModel(r, today, proposalApi) {
    var internal = r.internalOnly === true || isRfp(r), vc = internal ? [] : verifiedContacts(r, today);
    var refs = internal ? [] : referenceContacts(r, today);
    var m = { email: vc.length ? vc[0].email : refs.length ? (isPub(refs[0].type) ? '공개 주소 · ' + refLabel(refs[0]) + ' ' : refLabel(refs[0]) + ' ') + refs[0].email : NOEMAIL, contact: vc[0] || null, internal: internal, draft: null, strategyText: '', caution: '', refs: refs, refNote: '', refOnly: !vc.length && refs.length > 0 };
    if (vc.length && refs.length) { var tys = []; refs.forEach(function (c) { if (tys.indexOf(refLabel(c)) < 0) tys.push(refLabel(c)); }); m.refNote = '참고 ' + refs.length + '건 · ' + tys.join('/'); }
    if (r.reviewImported === true) { m.caution = '고객 DB 탐색에서 편입된 항목: 신호가 확인되지 않아 제안 초안을 만들지 않습니다.'; return m; }
    if (internal) { m.caution = '내부 전용(입찰/RFP) 항목: 영업 제안 초안을 만들지 않으며 이메일을 표시하지 않습니다.'; return m; }
    var why = r.gone ? '저장된 기록만 남아 있어 근거를 확인할 수 없습니다.' : whyInvalid(r, today);
    if (!why && !(r.evidence || '').trim()) why = '근거 문구가 없습니다.';
    if (why) { m.caution = '근거 주의: ' + why + ' 확인되지 않은 내용을 초안으로 만들지 않았습니다.'; return m; }
    var out = null;
    try { out = proposalApi && typeof proposalApi.create === 'function' ? proposalApi.create(r) : null; } catch (e) { out = null; }
    if (out && typeof out.strategy === 'string' && typeof out.subject === 'string' && typeof out.body === 'string' && out.strategy.trim() && out.subject.trim() && out.body.trim()) {
      m.draft = { strategy: out.strategy.slice(0, 400), subject: out.subject.slice(0, 300), body: out.body.slice(0, 5000) };
    } else m.caution = '근거 주의: 이 신호로 맞춤 초안을 만들 수 없어 초안을 생성하지 않았습니다.';
    return m;
  }

  // Display-only filter: has email = fresh validated regular or reference contact. Never touches state/CSV.
  function emailMatch(r, mode, today) {
    if (mode !== 'yes' && mode !== 'no') return true;
    var has = !!r && r.internalOnly !== true && !isRfp(r) && (verifiedContacts(r, today).length > 0 || referenceContacts(r, today).length > 0);
    return mode === 'yes' ? has : !has;
  }

  var api = { emailMatch: emailMatch, vxModel: vxModel, NOEMAIL: NOEMAIL, KEY: KEY, kstToday: kstToday, dayNum: dayNum, cleanRows: cleanRows, whyInvalid: whyInvalid, contactState: contactState, verifiedContacts: verifiedContacts, referenceContacts: referenceContacts, kstDay: kstDay, refOk: refOk, isJobDetail: isJobDetail,
    buildCsv: buildCsv, parseState: parseState, mergeState: mergeState, validateSend: validateSend, legacyDecision: legacyDecision, bulkPlan: bulkPlan, contactOk: contactOk, isRfp: isRfp, effectiveDate: effectiveDate, sentIndex: sentIndex, roleAddressOk: roleAddressOk, validEmail: validEmail, canon: canon, csvCell: csvCell, scopedId: scopedId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LeadDbCore = api;
  if (typeof document === 'undefined') return;

  /* ---------- UI ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var seller = params.get('seller') === 'clipper' ? 'clipper' : 'viewx';
  var rows = [], loaded = false, state = emptyState(), today = kstToday();
  var STAGES = ['review', 'pending', 'done'];
  var stageQ = params.get('stage');
  var focusId = /^[A-Za-z0-9_.:-]{1,120}$/.test(params.get('lead') || '') ? params.get('lead') : '';
  var ui = { tab: STAGES.indexOf(stageQ) >= 0 ? stageQ : 'review', filter: 'open', discovery: false, q: focusId ? '' : str(params.get('q'), 100), focus: focusId, selected: Object.create(null), open: null, page: 0, email: 'all', vxOpen: Object.create(null) };
  var storageOk = true;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(label, fn, cls) { var b = el('button', cls || '', label); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function say(id, msg, err) { var e = $(id); e.textContent = msg; e.className = 'msg' + (err ? ' err' : ''); }

  function readStore() {
    try { var s = parseState(localStorage.getItem(KEY) || ''); return s || emptyState(); } catch (e) { storageOk = false; return emptyState(); }
  }
  function writeStore() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch (e) { say('loadMsg', '이 브라우저에 저장하지 못했습니다(저장 공간 차단/가득 참). 백업 내보내기를 사용하세요.', true); return false; }
  }
  // mutate: always re-read latest from storage first (multi-tab safe)
  function mutate(fn) { var m = $('loadMsg'); if (m) { m.textContent = '공개 공유본 · 운영 권한이 필요한 기능은 원본에서만 사용 가능'; m.className = 'msg err'; } }

  function snapOf(r) { return { company: r.company, signalTitle: r.signalTitle, signalAt: r.signalAt, sourceUrl: r.sourceUrl }; }
  function ensure(st, r) { return st.items[r.key] || (st.items[r.key] = { status: 'hold', fp: r.fp, snap: snapOf(r), history: [] }); }

  function migrateLegacy() {
    if (seller !== 'viewx') return;
    var legacy; try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null'); } catch (e) { return; }
    if (!legacy || typeof legacy !== 'object') return;
    var st = readStore(), changed = false;
    rows.forEach(function (r) {
      if (st.items[r.key]) return;
      if (legacyDecision(r, legacy, today) === 'approved') {
        st.items[r.key] = { status: 'approved', fp: r.fp, snap: snapOf(r), history: [{ at: stamp(), type: 'approved', note: '기존 제안 큐 검토 완료에서 이전(신호 일치 확인)' }] };
        changed = true;
      }
    });
    if (changed) { state = st; writeStore(); }
  }

  function itemOf(r) { return state.items[r.key] || null; }
  function tabOf(r) {
    var it = itemOf(r);
    if (it && it.status === 'sent') return 'done';
    if (it && it.status === 'approved') return 'pending';
    return 'review';
  }
  // include stored items whose rows vanished from data (sent/approved stay visible)
  function allEntries() {
    var map = Object.create(null), out = [];
    rows.forEach(function (r) { map[r.key] = 1; out.push({ r: r, it: itemOf(r) }); });
    Object.keys(state.items).forEach(function (k) {
      if (map[k] || k.indexOf(seller + ':') !== 0) return;
      var it = state.items[k]; if (it.status !== 'approved' && it.status !== 'sent') return;
      var s = it.snap;
      out.push({ r: { id: k.slice(seller.length + 1), key: k, company: s.company || k, signalTitle: s.signalTitle, signalAt: s.signalAt, sourceUrl: s.sourceUrl, stage: 'signal', contacts: [], evidence: '', pitch: '', fp: it.fp, gone: true }, it: it });
    });
    return out;
  }
  function entriesFor(tab) {
    var q = (ui.q || '').trim().toLowerCase();
    return allEntries().filter(function (e) {
      if (ui.focus && tab === 'review' && seller === 'viewx') return e.r.id === ui.focus && !e.r.gone && tabOf(e.r) === 'review';
      if (tabOf(e.r) !== tab) return false;
      if (q && String(e.r.company || '').toLowerCase().indexOf(q) < 0) return false;
      if (tab !== 'review') return true;
      if (seller === 'viewx' && !emailMatch(e.r, ui.email, today)) return false;
      var st = e.it ? e.it.status : 'open';
      if (e.r.stage === 'discovery' && !ui.discovery && e.r.reviewImported !== true) return false;
      return ui.filter === 'all' || st === (ui.filter === 'open' ? 'open' : ui.filter);
    });
  }

  function approve(r) {
    var why = whyInvalid(r, today);
    if (why) { say('loadMsg', '승인 불가: ' + why, true); return; }
    mutate(function (st) { var it = ensure(st, r); it.status = 'approved'; it.fp = r.fp; it.snap = snapOf(r); addHist(it, 'approved', '제안 대상 승인' + (verifiedContacts(r, today).length ? '' : ' (확인된 연락처 없음)')); });
  }
  function setStatus(r, status, note) { mutate(function (st) { var it = ensure(st, r); it.status = status; it.fp = r.fp; it.snap = snapOf(r); addHist(it, status, note); }); }
  function unapprove(r) { mutate(function (st) { var it = ensure(st, r); it.status = 'hold'; addHist(it, 'returned', '제안대기에서 검토로 되돌림'); }); }

  function download(name, text, mime) {
    var a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return Promise.reject(new Error('no clipboard'));
  }

  function histList(it) {
    var ol = el('ol', 'hist');
    (it && it.history.length ? it.history : []).slice().reverse().forEach(function (h) { ol.appendChild(el('li', '', h.at.slice(0, 16).replace('T', ' ') + ' · ' + h.type + (h.note ? ' · ' + h.note : ''))); });
    if (!ol.children.length) ol.appendChild(el('li', '', '기록 없음'));
    return ol;
  }
  function link(url, label) { if (!url) return el('span', '', '-'); var a = el('a', '', label || url); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }

  function sendForm(r, it) {
    var f = el('div', 'form'), pub = verifiedContacts(r, today).map(function (c) { return c.email; });
    var cb = el('input'); cb.type = 'checkbox'; cb.id = 'c-' + r.id;
    var l0 = el('label', '', ' 이 페이지 밖에서 실제로 직접 발송했습니다'); l0.insertBefore(cb, l0.firstChild);
    var d = el('input'); d.type = 'date'; d.max = today; d.value = today;
    var to = el('input'); to.type = 'email'; to.value = pub[0] || ''; to.placeholder = 'name@company.com'; to.maxLength = 254;
    var at = el('input'); at.type = 'checkbox'; var l1 = el('label', '', ' 직접 입력 주소는 회사 공식 사이트에서 확인한 대표/부서 주소입니다(개인·무료 메일 불가)'); l1.insertBefore(at, l1.firstChild);
    var sub = el('input'); sub.type = 'text'; sub.maxLength = 200; var ref = el('input'); ref.type = 'text'; ref.maxLength = 200;
    var lab = function (t, i) { var l = el('label', '', t); l.appendChild(i); return l; };
    f.appendChild(l0); f.appendChild(lab('발송일', d)); f.appendChild(lab(pub.length ? '수신자(확인된 공개 주소 또는 직접 입력)' : '수신자(공개 주소 없음: 운영자가 직접 입력)', to));
    f.appendChild(l1); f.appendChild(lab('제목(선택)', sub)); f.appendChild(lab('참조/메모(선택)', ref));
    var msg = el('p', 'msg'); msg.setAttribute('role', 'alert');
    f.appendChild(el('p', 'meta', '제출 전에는 제안완료로 이동하지 않습니다. 직접 입력한 주소는 "운영자 입력"으로 기록됩니다.'));
    f.appendChild(msg);
    var row = el('div', 'acts');
    row.appendChild(btn('발송 기록 저장', function () {
      var v = validateSend({ confirmed: cb.checked, date: d.value, to: to.value, subject: sub.value, ref: ref.value, published: pub, attest: at.checked, website: r.website }, today);
      if (!v.ok) { msg.textContent = v.error; msg.className = 'msg err'; return; }
      var cur = readStore().items[r.key];
      if (!cur || cur.status !== 'approved') { msg.textContent = '다른 탭에서 상태가 바뀌었습니다. 새로고침하세요.'; msg.className = 'msg err'; return; }
      mutate(function (st) { var x = st.items[r.key]; x.status = 'sent'; x.sent = v.record; addHist(x, 'sent', v.record.date + ' · ' + v.record.to + ' (' + (v.record.toSource === 'published' ? '공개 주소' : '운영자 입력·공식 주소 확인') + ')'); });
      ui.open = null;
    }, 'pri'));
    row.appendChild(btn('취소', function () { ui.open = null; render(); }));
    f.appendChild(row);
    return f;
  }

  function bulkForm() {
    var li = el('li', 'card'), f = el('div', 'form'), fresh = readStore(), plan = bulkPlan(rows, ui.selected, fresh, seller, today);
    f.appendChild(el('h3', '', '선택 항목 일괄 발송 기록'));
    f.appendChild(el('p', 'meta', '대상 ' + plan.ok.length + '건 · 제외 ' + plan.skipped.length + '건. 수신자는 각 행의 확인된 주소(CSV와 동일)입니다.'));
    plan.ok.slice(0, 50).forEach(function (x) { f.appendChild(el('div', 'meta', x.r.company + ' → ' + x.to)); });
    plan.skipped.slice(0, 50).forEach(function (x) { f.appendChild(el('div', 'meta', '제외: ' + x.r.company + ' (' + x.why + ')')); });
    var cb = el('input'); cb.type = 'checkbox'; var l0 = el('label', '', ' 선택한 모두에게 실제 외부 발송'); l0.insertBefore(cb, l0.firstChild);
    var d = el('input'); d.type = 'date'; d.max = today; d.value = today; var ld = el('label', '', '공통 발송일'); ld.appendChild(d);
    var msg = el('p', 'msg'); msg.setAttribute('role', 'alert');
    f.appendChild(l0); f.appendChild(ld); f.appendChild(msg);
    var a = el('div', 'acts');
    a.appendChild(btn('일괄 발송 기록 저장', function () {
      if (!cb.checked) { msg.textContent = '실제 외부 발송 확인이 필요합니다.'; msg.className = 'msg err'; return; }
      var cur = readStore(), p = bulkPlan(rows, ui.selected, cur, seller, today), n = 0;
      p.ok.forEach(function (x) {
        var v = validateSend({ confirmed: true, date: d.value, to: x.to, published: [x.to] }, today);
        if (!v.ok) { msg.textContent = v.error; msg.className = 'msg err'; return; }
        var it = cur.items[x.r.key]; it.status = 'sent'; it.sent = v.record; addHist(it, 'sent', v.record.date + ' · ' + v.record.to + ' (일괄 기록)'); n++;
      });
      if (!n) { msg.textContent = '기록할 수 있는 항목이 없습니다.'; msg.className = 'msg err'; return; }
      state = cur; writeStore(); ui.selected = Object.create(null); ui.bulk = false; render();
      say('loadMsg', '일괄 발송 기록 ' + n + '건 저장(제외 ' + p.skipped.length + '건).');
    }, 'pri'));
    a.appendChild(btn('취소', function () { ui.bulk = false; render(); }));
    f.appendChild(a); li.appendChild(f); return li;
  }
  function card(e, tab) { return seller === 'viewx' ? vxCard(e, tab) : classicCard(e, tab); }

  function vxCard(e, tab) {
    var r = e.r, it = e.it, li = el('li', 'card vxcard'); li.dataset.key = r.key;
    var why = r.gone ? '' : whyInvalid(r, today), changed = it && it.fp && !r.gone && it.fp !== r.fp;
    var m = vxModel(r, today, root.LeadDbProposal);
    var det = el('details', 'vxacc'); det.dataset.key = r.key; det.open = !!ui.vxOpen[r.key];
    det.addEventListener('toggle', function () { if (det.open) ui.vxOpen[r.key] = 1; else delete ui.vxOpen[r.key]; });
    var sm = el('summary', 'vxsum'); sm.dataset.key = r.key;
    sm.appendChild(el('span', 'vxco', r.company));
    sm.appendChild(el('span', 'vxmail' + (m.contact ? '' : m.refOnly ? ' ref' : ' none'), m.email));
    if (m.refNote) sm.appendChild(el('span', 'vxref', m.refNote));
    det.appendChild(sm);
    var body = el('div', 'vxbody');
    var tags = el('div', 'meta');
    var t = function (txt, c) { tags.appendChild(el('span', 'tag ' + (c || ''), txt)); };
    if (r.existingCustomerEvent === true) t('기존 고객 · 새 이벤트', 'existing');
    if (r.stage === 'discovery') t('탐색(신호 아님)', 'warn');
    if (r.reviewImported === true) t('고객 DB 탐색에서 편입 · 신호 미확인', 'warn');
    if (it && tab === 'review') t({ hold: '보류', rejected: '부적합' }[it.status] || it.status, '');
    if (why && tab === 'review') t(why, 'bad');
    if (!r.gone && !r.signalAt && effectiveDate(r).fallback) t('신호일 없음: 출처 확인일(' + r.observedAt + ') 기준', 'warn');
    if (changed) t('승인 후 신호 정보 변경됨: 재확인', 'warn');
    if (r.gone) t('최신 데이터에 없음(저장된 기록)', 'warn');
    if (r.segment) t(r.segment);
    if (tags.children.length) body.appendChild(tags);

    var st = el('p', 'vxstrat'); st.appendChild(el('strong', '', '제안 전략: ')); st.appendChild(document.createTextNode(m.draft ? m.draft.strategy : (m.internal ? '해당 없음(내부 전용)' : '근거 확인 전까지 제안 전략 없음')));
    body.appendChild(st);
    var dr = el('div', 'vxdraft'); dr.appendChild(el('strong', '', '제안 메일 초안'));
    if (m.draft) {
      var sj = el('p', 'vxsub'); sj.appendChild(el('span', 'meta', '제목: ')); sj.appendChild(document.createTextNode(m.draft.subject)); dr.appendChild(sj);
      dr.appendChild(el('div', 'pitch', m.draft.body));
      dr.appendChild(btn('초안 복사(텍스트)', function (ev) { var b = ev.target; copy(m.draft.subject + '\n\n' + m.draft.body).then(function () { b.textContent = '복사됨'; }, function () { b.textContent = '복사 실패: 직접 선택하세요'; }); }));
    } else dr.appendChild(el('p', 'vxcaution', m.caution));
    body.appendChild(dr);

    if (!m.internal) {
      body.appendChild(el('p', 'meta', '신호: ' + (r.signalTitle || '-') + ' · ' + (r.signalAt || '날짜 없음') + (r.observedAt ? ' · 관측 ' + r.observedAt : '') + (r.deadlineAt ? ' · 마감 ' + r.deadlineAt : '')));
      if (r.evidence) body.appendChild(el('p', '', r.evidence));
    } else body.appendChild(el('p', 'meta', '신호: ' + (r.signalTitle || '-')));
    var lk = el('p', 'meta'); lk.appendChild(link(r.sourceUrl, '출처')); if (r.website) { lk.appendChild(document.createTextNode(' · ')); lk.appendChild(link(r.website, '웹사이트')); } body.appendChild(lk);
    var cs = el('div', 'contacts'), vc = verifiedContacts(r, today);
    if (m.internal) cs.appendChild(el('span', 'none', '내부 전용(입찰/RFP) 항목: 연락·내보내기 대상 아님'));
    else {
      if (m.contact) cs.appendChild(el('div', '', '이메일 근거: 확인 ' + (m.contact.checkedAt || '-') + ' · ')), m.contact.url && cs.lastChild.appendChild(link(m.contact.url, '출처'));
      else {
        var contactHint = { 'no-site': '공식 웹사이트를 확인하지 못했습니다.', 'no-address': '공식 사이트에서 제안용 이메일을 확인하지 못했습니다.', unreachable: '공식 사이트 자동 확인이 완료되지 않았습니다.', incomplete: '연락처 확인이 아직 완료되지 않았습니다.', stale: '최근 30일 내 다시 확인한 이메일이 없습니다.' }[r.contactStatus];
        cs.appendChild(el('span', 'none', contactHint || (r.website ? '확인된 공식 업무용 이메일이 없습니다.' : '회사에 연결되는 공식 이메일을 확인하지 못했습니다.')));
      }
      var dup = tab === 'pending' ? sentIndex(state, seller).why(r, vc[0] && vc[0].email, today) : '';
      if (dup) cs.appendChild(el('div', 'none', dup + ' CSV에서 제외됩니다.'));
      if (it && it.sent) cs.appendChild(el('div', '', '발송 기록: ' + it.sent.date + ' → ' + it.sent.to + ' (' + (it.sent.toSource === 'published' ? '공개 주소' : '운영자 입력·공식 주소 확인') + ')' + (it.sent.subject ? ' · ' + it.sent.subject : '') + (it.sent.ref ? ' · ' + it.sent.ref : '')));
    }
    body.appendChild(cs);
    if (m.refs.length) {
      var rf = el('div', 'refcontacts'); rf.appendChild(el('strong', '', '수동 참고용 이메일'));
      m.refs.forEach(function (c) {
        var p = el('div', 'refrow');
        p.appendChild(document.createTextNode(refLabel(c) + ' · ' + c.email + ' · ' + REF_SOURCES[c.sourceType] + ' · 확인 ' + c.checkedAt + ' '));
        p.appendChild(link(c.url, '출처')); rf.appendChild(p);
      });
      rf.appendChild(el('p', 'meta', '수동 참고용 공개 주소입니다. 자동 선택·CSV 내보내기·기본 수신자·발송 대상에 포함되지 않습니다. 직접 연락하기 전에 게시된 이용 목적을 확인하세요.'));
      body.appendChild(rf);
    }
    if (r.legacyId) body.appendChild(el('p', 'meta', '기존 항목 ID: ' + r.legacyId));
    if (r.pitch && tab !== 'review' && !m.internal) body.appendChild(el('div', 'pitch', r.pitch));
    body.appendChild(actionsFor(r, it, tab, why, m.internal));
    if (tab === 'pending' && ui.open === r.key) body.appendChild(sendForm(r, it));
    var hd = el('details'); hd.appendChild(el('summary', '', '이력 (' + (it ? it.history.length : 0) + ')')); hd.appendChild(histList(it)); body.appendChild(hd);
    det.appendChild(body); li.appendChild(det);
    return li;
  }

  function actionsFor(r, it, tab, why, internal) {
    var a = el('div', 'acts');
    if (tab === 'review') {
      a.appendChild(btn('승인(제안대기)', function () { approve(r); }, 'pri')).disabled = !!why;
      if (!it || it.status !== 'hold') a.appendChild(btn('보류', function () { setStatus(r, 'hold', '보류'); }));
      if (!it || it.status !== 'rejected') a.appendChild(btn('부적합', function () { setStatus(r, 'rejected', '제안 부적합(고객 DB에는 유지)'); }));
    } else if (tab === 'pending') {
      var ck = el('input'); ck.type = 'checkbox'; ck.checked = !!ui.selected[r.key]; ck.setAttribute('aria-label', r.company + ' 선택');
      ck.dataset.key = r.key;
      ck.addEventListener('change', function () { if (ck.checked) ui.selected[r.key] = 1; else delete ui.selected[r.key]; render(); });
      a.appendChild(ck);
      if (r.pitch && !internal) a.appendChild(btn('제안문 복사', function (ev) { copy(r.pitch).then(function () { ev.target.textContent = '복사됨'; }, function () { ev.target.textContent = '복사 실패: 직접 선택하세요'; }); }));
      a.appendChild(btn('발송 기록', function () { ui.open = ui.open === r.key ? null : r.key; render(); }, 'pri'));
      a.appendChild(btn('검토로 되돌리기', function () { unapprove(r); }));
    }
    return a;
  }

  function classicCard(e, tab) {
    var r = e.r, it = e.it, li = el('li', 'card');
    var why = r.gone ? '' : whyInvalid(r, today), changed = it && it.fp && !r.gone && it.fp !== r.fp;
    li.appendChild(el('h3', '', r.company));
    var tags = el('div', 'meta');
    var t = function (txt, c) { tags.appendChild(el('span', 'tag ' + (c || ''), txt)); };
    if (r.stage === 'discovery') t('탐색(신호 아님)', 'warn');
    if (r.reviewImported === true) t('고객 DB 탐색에서 편입 · 신호 미확인', 'warn');
    if (it && tab === 'review') t({ hold: '보류', rejected: '부적합' }[it.status] || it.status, '');
    if (why && tab === 'review') t(why, 'bad');
    if (!r.gone && !r.signalAt && effectiveDate(r).fallback) t('신호일 없음: 출처 확인일(' + r.observedAt + ') 기준', 'warn');
    if (changed) t('승인 후 신호 정보 변경됨: 재확인', 'warn');
    if (r.gone) t('최신 데이터에 없음(저장된 기록)', 'warn');
    if (r.profile) t(r.profile); if (r.segment) t(r.segment);
    li.appendChild(tags);
    li.appendChild(el('p', 'meta', '신호: ' + (r.signalTitle || '-') + ' · ' + (r.signalAt || '날짜 없음') + (r.observedAt ? ' · 관측 ' + r.observedAt : '') + (r.deadlineAt ? ' · 마감 ' + r.deadlineAt : '')));
    if (r.evidence) li.appendChild(el('p', '', r.evidence));
    var lk = el('p', 'meta'); lk.appendChild(link(r.sourceUrl, '출처')); if (r.website) { lk.appendChild(document.createTextNode(' · ')); lk.appendChild(link(r.website, '웹사이트')); } li.appendChild(lk);

    var cs = el('div', 'contacts'), vc = verifiedContacts(r, today);
    if (!r.contacts.length) cs.appendChild(el('span', 'none', r.hiddenContacts ? '내부 전용(입찰/RFP) 항목: 연락·내보내기 대상 아님' : r.rejectedContacts ? '사용 가능한 연락처 없음(공식 도메인 아님·지원/개인 주소 제외 ' + r.rejectedContacts + '건)' : '연락처 없음(수동 확인 필요)'));
    else r.contacts.forEach(function (c) {
      var s = contactState(c, today), p = el('div');
      p.appendChild(el('span', 'tag ' + (s === 'verified' ? 'ok' : 'warn'), s === 'verified' ? '확인됨' : s === 'stale' ? '확인일 오래됨' : '확인일 불명'));
      p.appendChild(document.createTextNode(c.email + ' · 확인 ' + (c.checkedAt || '-') + ' '));
      if (c.url) p.appendChild(link(c.url, '출처')); cs.appendChild(p);
    });
    var dup = tab === 'pending' ? sentIndex(state, seller).why(r, vc[0] && vc[0].email, today) : '';
    if (dup) cs.appendChild(el('div', 'none', dup + ' CSV에서 제외됩니다.'));
    if (r.contacts.length && !vc.length) cs.appendChild(el('div', 'none', '확인된 최신 주소가 없어 CSV 내보내기 대상이 아닙니다.'));
    if (it && it.sent) cs.appendChild(el('div', '', '발송 기록: ' + it.sent.date + ' → ' + it.sent.to + ' (' + (it.sent.toSource === 'published' ? '공개 주소' : '운영자 입력·공식 주소 확인') + ')' + (it.sent.subject ? ' · ' + it.sent.subject : '') + (it.sent.ref ? ' · ' + it.sent.ref : '')));
    li.appendChild(cs);
    if (r.legacyId && seller === 'viewx') { var lg = el('p', 'meta', '기존 항목 ID: ' + r.legacyId); li.appendChild(lg); }
    if (r.pitch && tab !== 'review') li.appendChild(el('div', 'pitch', r.pitch));

    var a = el('div', 'acts');
    if (tab === 'review') {
      a.appendChild(btn('승인(제안대기)', function () { approve(r); }, 'pri')).disabled = !!why;
      if (!it || it.status !== 'hold') a.appendChild(btn('보류', function () { setStatus(r, 'hold', '보류'); }));
      if (!it || it.status !== 'rejected') a.appendChild(btn('부적합', function () { setStatus(r, 'rejected', '제안 부적합(고객 DB에는 유지)'); }));
    } else if (tab === 'pending') {
      var ck = el('input'); ck.type = 'checkbox'; ck.checked = !!ui.selected[r.key]; ck.setAttribute('aria-label', r.company + ' 선택');
      ck.dataset.key = r.key;
      ck.addEventListener('change', function () {
        if (ck.checked) ui.selected[r.key] = 1; else delete ui.selected[r.key];
        render();
        Array.prototype.some.call(document.querySelectorAll('#list input[type=checkbox][data-key]'), function (x) { if (x.dataset.key === r.key) { x.focus(); return true; } return false; });
      });
      a.appendChild(ck);
      if (r.pitch) a.appendChild(btn('제안문 복사', function (ev) { copy(r.pitch).then(function () { ev.target.textContent = '복사됨'; }, function () { ev.target.textContent = '복사 실패: 직접 선택하세요'; }); }));
      a.appendChild(btn('발송 기록', function () { ui.open = ui.open === r.key ? null : r.key; render(); }, 'pri'));
      a.appendChild(btn('검토로 되돌리기', function () { unapprove(r); }));
    }
    li.appendChild(a);
    if (tab === 'pending' && ui.open === r.key) li.appendChild(sendForm(r, it));
    var det = el('details'); det.appendChild(el('summary', '', '이력 (' + (it ? it.history.length : 0) + ')')); det.appendChild(histList(it)); li.appendChild(det);
    return li;
  }

  function renderBar(list) {
    var bar = $('bar'); bar.textContent = '';
    if (ui.tab === 'review') {
      var s = el('select'); s.setAttribute('aria-label', '검토 필터');
      [['open', '미검토'], ['hold', '보류'], ['rejected', '부적합'], ['all', '전체']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; if (ui.filter === o[0]) op.selected = true; s.appendChild(op); });
      s.addEventListener('change', function () { ui.filter = s.value; ui.page = 0; render(); }); bar.appendChild(s);
      var l = el('label', '', ' 탐색 항목 포함'); var c = el('input'); c.type = 'checkbox'; c.checked = ui.discovery; c.addEventListener('change', function () { ui.discovery = c.checked; ui.page = 0; render(); }); l.insertBefore(c, l.firstChild); bar.appendChild(l);
    } else if (ui.tab === 'pending') {
      var sel = Object.keys(ui.selected).length;
      var b = btn('CSV 다운로드 ' + (sel ? '(선택 ' + sel + ')' : '(현재 목록)'), function () {
        var pool = list.map(function (e) { return e.r; }).filter(function (r) { return (!sel || ui.selected[r.key]) && !whyInvalid(r, today); });
        var res = buildCsv(pool, today, sentIndex(readStore(), seller));
        if (!res.count) { say('loadMsg', '확인된 최신 이메일이 있는 항목이 없어 내보낼 내용이 없습니다.', true); return; }
        download('leadmesh-' + seller + '-proposals-' + today + '.csv', res.text, 'text/csv;charset=utf-8');
        say('loadMsg', 'CSV ' + res.count + '건 다운로드(기업당 1건). 다운로드는 상태를 바꾸지 않습니다. 발송 후 "발송 기록"을 저장하세요.');
      }, 'pri'); bar.appendChild(b);
      if (sel) bar.appendChild(btn('선택 일괄 발송 기록 (' + sel + ')', function () { ui.bulk = !ui.bulk; render(); }, ui.bulk ? 'pri' : ''));
      bar.appendChild(btn('전체 선택', function () { list.forEach(function (e) { ui.selected[e.r.key] = 1; }); render(); }));
      bar.appendChild(btn('선택 해제', function () { ui.selected = Object.create(null); render(); }));
    }
  }

  function render() {
    if (!loaded) return;
    today = kstToday();
    ['review', 'pending', 'done'].forEach(function (t) {
      $('cnt-' + t).textContent = String(allEntries().filter(function (e) { return tabOf(e.r) === t && (t !== 'review' || ((e.r.stage !== 'discovery' || e.r.reviewImported === true) && !e.it)); }).length);
      $('tab-' + t).setAttribute('aria-selected', String(ui.tab === t));
    });
    var list = entriesFor(ui.tab);
    if (ui.focus && ui.tab === 'review' && !list.length) { ui.focus = ''; ui.q = str(params.get('q'), 100); list = entriesFor(ui.tab); say('loadMsg', '요청한 리드를 검토 목록에서 찾지 못해 회사명 검색으로 표시합니다.', true); }
    else if (ui.focus && ui.tab === 'review') { ui.vxOpen[list[0].r.key] = 1; say('loadMsg', '고객 이벤트에서 연결된 리드 1건만 표시 중입니다. 승인·발송은 직접 진행하세요. '); var ca = btn('전체 보기', function () { ui.focus = ''; ui.q = ''; render(); }); $('loadMsg').appendChild(ca); }
    var ef = $('emailFilter'); if (ef) { var on = ui.tab === 'review' && seller === 'viewx'; ef.hidden = !on; $('emailSel').value = 'all'; $('emailSel').disabled = true; $('emailSel').title = '이메일 필터는 운영본 전용'; $('emailCount').textContent = on ? '이메일 필터는 운영본 전용' : ''; }
    var qi = $('q'); if (qi && qi.value !== ui.q) qi.value = ui.q;
    var ae = document.activeElement, fx = null;
    if (ae && ae !== document.body && $('list').contains(ae)) {
      var host = ae.closest ? ae.closest('li.card') : null;
      if (host && host.dataset.key) fx = { key: host.dataset.key, sum: ae.tagName === 'SUMMARY' && ae.parentNode.classList.contains('vxacc'), label: ae.tagName === 'BUTTON' ? ae.textContent : '', cb: ae.type === 'checkbox' };
    }
    renderBar(list);
    var ul = $('list'); ul.textContent = '';
    if (ui.tab === 'pending' && ui.bulk && Object.keys(ui.selected).length) ul.appendChild(bulkForm()); else ui.bulk = false;
    var pages = Math.max(1, Math.ceil(list.length / PAGE)); if (ui.page >= pages) ui.page = pages - 1;
    list.slice(ui.page * PAGE, ui.page * PAGE + PAGE).forEach(function (e) { ul.appendChild(card(e, ui.tab)); });
    if (fx) {
      var cardEl = Array.prototype.filter.call(ul.querySelectorAll('li.card'), function (x) { return x.dataset.key === fx.key; })[0], tgt = null;
      if (cardEl) {
        if (fx.cb) tgt = cardEl.querySelector('input[type=checkbox]');
        else if (fx.label) tgt = Array.prototype.filter.call(cardEl.querySelectorAll('button'), function (b) { return b.textContent === fx.label; })[0];
        if (!tgt) tgt = cardEl.querySelector('summary.vxsum') || cardEl.querySelector('input,button');
      }
      if (tgt) tgt.focus();
    }
    var pg = $('pager'); pg.textContent = ''; pg.hidden = pages < 2;
    if (pages > 1) { var pv = btn('이전', function () { ui.page--; render(); }); pv.disabled = ui.page === 0; var nx = btn('다음', function () { ui.page++; render(); }); nx.disabled = ui.page >= pages - 1; pg.appendChild(pv); pg.appendChild(el('span', 'meta', (ui.page + 1) + ' / ' + pages + ' (' + list.length + '건)')); pg.appendChild(nx); }
    $('empty').hidden = list.length > 0;
    var all = []; Object.keys(state.items).forEach(function (k) { if (k.indexOf(seller + ':') !== 0) return; state.items[k].history.forEach(function (h) { all.push({ h: h, k: k, c: state.items[k].snap.company || k }); }); });
    all.sort(function (a, b) { return a.h.at < b.h.at ? 1 : -1; });
    var ol = $('histAll'); ol.textContent = '';
    all.slice(0, 50).forEach(function (x) { ol.appendChild(el('li', '', x.h.at.slice(0, 16).replace('T', ' ') + ' · ' + x.c + ' · ' + x.h.type + (x.h.note ? ' · ' + x.h.note : ''))); });
    if (!all.length) ol.appendChild(el('li', '', '기록 없음'));
  }

  function init() {
    var vx = seller === 'viewx';
    if (vx) { $('vxHome').hidden = false; $('vxMenu').hidden = false; $('vxMore').hidden = false; $('oldNav').hidden = true; $('legacyLink2').href = './index.html?seller=viewx#leads'; }
    $('title').textContent = SELLERS[seller] + ' 리드 DB';
    document.title = SELLERS[seller] + ' 리드 DB';
    $('backLink').href = './index.html?seller=' + seller; $('custLink').href = './customers.html?seller=' + seller;
    $('legacyLink').href = './index.html?seller=' + seller + '#leads'; if (seller !== 'viewx') $('fieldLink').hidden = true;
    if ($('emailSel')) $('emailSel').addEventListener('change', function () { ui.email = $('emailSel').value; ui.page = 0; render(); });
    if ($('q')) $('q').addEventListener('input', function () { ui.q = $('q').value; ui.page = 0; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) { b.addEventListener('click', function () {
      ui.tab = b.dataset.tab; ui.page = 0; if (ui.focus) { ui.focus = ''; ui.q = ''; }
      try { var u = new URL(location.href); u.searchParams.set('stage', ui.tab); if (!ui.focus) u.searchParams.delete('lead'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch (e) {}
      render();
    }); });
    window.addEventListener('pageshow', function () { var s = new URLSearchParams(location.search).get('stage'); if (STAGES.indexOf(s) >= 0 && s !== ui.tab) { ui.tab = s; ui.page = 0; render(); } });
    state = readStore();
    fetch('./lead-db-data.json', { headers: { accept: 'application/json' }, cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status); return r.json();
    }).then(function (d) {
      var c = cleanRows(d, seller);
      if (!c) throw new Error('형식');
      rows = c; loaded = true;
      say('loadMsg', '데이터 생성: ' + (d.generatedAt || '알 수 없음') + ' · 오늘(KST) ' + today + ' · 대상 ' + rows.length + '건');
      migrateLegacy(); render();
    }).catch(function () { say('loadMsg', '리드 데이터를 불러오지 못했습니다. 저장된 승인/발송 기록은 데이터가 로드되면 표시됩니다.', true); loaded = true; render(); });
    window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) { state = readStore(); render(); } });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { state = readStore(); render(); } });
    $('bkExport').addEventListener('click', function () { download('leadmesh-lead-db-backup-' + today + '.json', JSON.stringify(readStore(), null, 1), 'application/json'); say('bkMsg', '백업을 내보냈습니다. 이 파일에는 발송 기록(이메일 주소)이 들어 있으니 안전하게 보관하세요.'); });
    $('bkImport').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0]; ev.target.value = '';
      if (!f) return; if (f.size > 5e6) { say('bkMsg', '파일이 너무 큽니다(5MB 초과).', true); return; }
      f.text().then(function (txt) {
        var inc = parseState(txt);
        if (!inc) { say('bkMsg', '올바른 백업 파일이 아닙니다. 아무것도 바뀌지 않았습니다.', true); return; }
        var n = Object.keys(inc.items).length;
        state = mergeState(readStore(), inc); writeStore(); render();
        say('bkMsg', '가져오기 완료: ' + n + '건 병합(이력 합치기, 발송 완료는 되돌리지 않음).');
      }, function () { say('bkMsg', '파일을 읽지 못했습니다.', true); });
    });
  }
  init();
})(typeof window !== 'undefined' ? window : globalThis);
