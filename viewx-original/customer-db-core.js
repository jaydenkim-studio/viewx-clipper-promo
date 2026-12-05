/* CustomerDBCore: pure, same-origin browser global. No I/O, no network, no mail/SMTP/DNS.
 * Parsing/normalizing/dedup/evidence/export-string logic only. Nothing is ever executed or sent. */
(function (root) {
  'use strict';

  var INTERNAL_SOURCES = ['customer', 'sales', 'network', 'company-email'];
  var PUBLIC_SOURCE = 'public-lead';
  var ALL_SOURCES = INTERNAL_SOURCES.concat([PUBLIC_SOURCE]);
  var MAX_ROWS = 5000;
  var MAX_BYTES = 5 * 1024 * 1024;
  var FIELDS = ['name', 'org', 'email', 'phone', 'title', 'website', 'note'];
  var MERGE_FIELDS = ['name', 'phone', 'title', 'website', 'note'];
  var STATUSES = ['invalid', 'missing', 'format-ok', 'domain-mismatch', 'official-source-candidate'];
  var IDENTITY = ['unconfirmed', 'confirmed', 'rejected'];
  var DANGEROUS = { '__proto__': 1, 'constructor': 1, 'prototype': 1 };
  var FREE_DOMAINS = ['gmail.com', 'googlemail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com',
    'nate.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.kr', 'icloud.com',
    'me.com', 'proton.me', 'protonmail.com', 'hanmail.com', 'msn.com', 'korea.com', 'empal.com'];

  var ALIASES = {
    name: ['name', 'fullname', 'contact', 'contactname', 'person', '이름', '성명', '담당자', '담당자명', '고객명', '고객', '연락처이름', '대표자'],
    org: ['org', 'organization', 'organisation', 'company', 'companyname', 'account', '회사', '회사명', '기관', '기관명', '업체', '업체명', '조직', '소속', '상호', '법인명'],
    email: ['email', 'emailaddress', 'mail', 'e메일', '이메일', '이메일주소', '메일', '메일주소', '전자우편'],
    phone: ['phone', 'tel', 'telephone', 'mobile', 'cell', '전화', '전화번호', '연락처', '휴대폰', '휴대전화', '핸드폰'],
    title: ['title', 'jobtitle', 'position', 'role', '직함', '직책', '직위', '부서직책'],
    website: ['website', 'site', 'url', 'homepage', 'web', 'domain', '홈페이지', '웹사이트', '사이트', '도메인', '공식사이트'],
    note: ['note', 'notes', 'memo', 'comment', 'comments', 'remark', 'remarks', '메모', '비고', '참고', '노트']
  };

  function newMap() { return Object.create(null); }
  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function safeKey(k) { return !DANGEROUS[k]; }

  function utf8Length(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  function normHeader(h) {
    return str(h).normalize('NFKC').replace(/^\uFEFF/, '').toLowerCase().replace(/[\s_\-.()\[\]\/:]+/g, '');
  }
  var ALIAS_LOOKUP = newMap();
  Object.keys(ALIASES).forEach(function (f) {
    ALIASES[f].forEach(function (a) { ALIAS_LOOKUP[normHeader(a)] = f; });
  });

  /* ---------- normalizers ---------- */
  function normalizeEmail(v) {
    var s = str(v).normalize('NFKC').trim();
    var m = s.match(/<([^<>]+)>\s*$/);
    if (m) s = m[1];
    s = s.replace(/^mailto:/i, '').trim().toLowerCase();
    return s;
  }
  var EMAIL_RE = /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
  function isEmailFormat(e) {
    if (!e || e.length > 254) return false;
    if (e.indexOf('..') >= 0) return false;
    var at = e.indexOf('@');
    if (at < 1 || at > 64) return false;
    var tld = e.slice(e.lastIndexOf('.') + 1);
    if (tld.length < 2) return false;
    return EMAIL_RE.test(e);
  }
  function emailDomain(e) {
    var i = str(e).lastIndexOf('@');
    return i < 0 ? '' : e.slice(i + 1);
  }
  function normalizeOrg(v) {
    var s = str(v).normalize('NFKC').toLowerCase();
    s = s.replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\binc\.?|\bcorp\.?|\bcorporation|\bco\.?,?\s*ltd\.?|\bltd\.?|\bllc\b/g, ' ');
    return s.replace(/[\s.,'"`\-_()&\/]+/g, '');
  }
  function normalizeName(v) {
    return str(v).normalize('NFKC').toLowerCase().replace(/[\s.,'"`\-_()]+/g, '');
  }
  function hostOf(v) {
    var s = str(v).normalize('NFKC').trim().toLowerCase();
    if (!s) return '';
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
    s = s.split(/[\/?#]/)[0].replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/\.$/, '');
    s = s.replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : '';
  }
  function hostMatches(host, domain) {
    return !!host && !!domain && (host === domain || host.slice(-domain.length - 1) === '.' + domain);
  }
  function isFreeDomain(d) { return FREE_DOMAINS.indexOf(d) >= 0; }
  function normalizePhone(v) { return str(v).trim().replace(/[^\d+]/g, ''); }

  function cleanText(v, max) {
    var s = str(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    return s.length > (max || 500) ? s.slice(0, max || 500) : s;
  }

  /* ---------- CSV / TSV structured parser ---------- */
  function detectDelimiter(text) {
    var inQ = false, c = 0, t = 0, s = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ) {
        if (ch === '\n' || ch === '\r') break;
        if (ch === ',') c++; else if (ch === '\t') t++; else if (ch === ';') s++;
      }
    }
    if (t >= c && t >= s && t > 0) return '\t';
    if (s > c) return ';';
    return ',';
  }

  function parseCSV(text, delimiter) {
    text = str(text);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var d = delimiter || detectDelimiter(text);
    var records = [], rec = [], field = '', inQ = false, quotedField = false, error = '';
    var i = 0, n = text.length;
    function endField() { rec.push(field); field = ''; quotedField = false; }
    function endRecord() {
      endField();
      if (!(rec.length === 1 && rec[0] === '' )) records.push(rec);
      rec = [];
    }
    while (i < n) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '' && !quotedField) { inQ = true; quotedField = true; i++; continue; }
      if (ch === d) { endField(); i++; continue; }
      if (ch === '\r') { endRecord(); i += text[i + 1] === '\n' ? 2 : 1; continue; }
      if (ch === '\n') { endRecord(); i++; continue; }
      field += ch; i++;
    }
    if (inQ) error = 'unterminated-quote';
    if (field !== '' || rec.length > 0 || quotedField) endRecord();
    return { records: records, delimiter: d, error: error };
  }

  /* ---------- parse(text) -> mapped normalized rows ---------- */
  function parse(text, opts) {
    opts = opts || {};
    var out = { rows: [], warnings: [], headers: [], mapping: newMap(), delimiter: ',', error: '' };
    text = str(text);
    if (utf8Length(text) > MAX_BYTES) { out.error = 'file-too-large'; out.warnings.push('파일이 5MB를 넘어 가져오지 않았습니다.'); return out; }
    var p = parseCSV(text, opts.delimiter);
    out.delimiter = p.delimiter;
    if (p.error) out.warnings.push('따옴표가 닫히지 않은 행이 있어 마지막 행이 잘못 묶였을 수 있습니다.');
    if (p.records.length < 1) { out.error = 'empty'; out.warnings.push('내용이 비어 있습니다.'); return out; }
    if (p.records.length - 1 > MAX_ROWS) { out.error = 'too-many-rows'; out.warnings.push('행이 5,000개를 넘어 가져오지 않았습니다.'); return out; }
    var header = p.records[0];
    out.headers = header.map(function (h) { return str(h).trim(); });
    var colField = [];
    var used = newMap();
    header.forEach(function (h, idx) {
      var f = ALIAS_LOOKUP[normHeader(h)];
      if (f && safeKey(f) && !used[f]) { used[f] = true; colField[idx] = f; out.mapping[f] = idx; }
      else if (f && used[f]) out.warnings.push('중복 열 무시: ' + cleanText(h, 40));
      else if (str(h).trim()) out.warnings.push('인식하지 못한 열 무시: ' + cleanText(h, 40));
    });
    if (!used.email && !used.name && !used.org) {
      out.error = 'no-known-columns';
      out.warnings.push('이름/회사/이메일 열을 찾지 못했습니다.');
      return out;
    }
    var skipped = 0;
    for (var r = 1; r < p.records.length; r++) {
      var rec = p.records[r];
      var row = { name: '', org: '', email: '', phone: '', title: '', website: '', note: '', emailRaw: '', line: r + 1 };
      for (var c = 0; c < rec.length; c++) {
        var f = colField[c];
        if (!f) continue;
        var v = rec[c];
        if (f === 'email') { row.emailRaw = cleanText(v, 300); row.email = normalizeEmail(v); }
        else row[f] = cleanText(v, f === 'note' ? 1000 : 300);
      }
      if (!row.name && !row.org && !row.email) { skipped++; continue; }
      if (row.email && !isEmailFormat(row.email)) out.warnings.push((r + 1) + '행: 이메일 형식 오류 (' + cleanText(row.emailRaw, 60) + ')');
      out.rows.push(row);
    }
    if (skipped) out.warnings.push('빈 행 ' + skipped + '개 건너뜀');
    return out;
  }

  /* ---------- row model ---------- */
  function rowKey(r) {
    var org = normalizeOrg(r.org);
    if (r.email) return 'e|' + r.email + '|' + org;
    return 'n|' + normalizeName(r.name) + '|' + org + '|' + normalizePhone(r.phone);
  }
  function blankRow(key) {
    return {
      id: 'c_' + fnv(key), key: key,
      name: '', org: '', email: '', phone: '', title: '', website: '', note: '',
      sources: [], files: [], provenance: newMap(), conflicts: newMap(), suggestions: [],
      evidence: [], identity: { state: 'unconfirmed', at: '', note: '' },
      private: false, delivery: 'unknown', autoSend: false, status: 'missing',
      createdAt: '', updatedAt: ''
    };
  }
  function cloneRow(r) {
    var o = JSON.parse(JSON.stringify(r, function (k, v) { return DANGEROUS[k] ? undefined : v; }));
    var base = blankRow(str(o.key));
    var res = base;
    FIELDS.forEach(function (f) { res[f] = str(o[f]); });
    res.id = str(o.id) || base.id; res.key = str(o.key) || base.key;
    res.sources = (Array.isArray(o.sources) ? o.sources : []).filter(function (s) { return ALL_SOURCES.indexOf(s) >= 0; });
    res.files = Array.isArray(o.files) ? o.files.map(str) : [];
    ['provenance', 'conflicts'].forEach(function (m) {
      var src = o[m] && typeof o[m] === 'object' ? o[m] : {};
      Object.keys(src).forEach(function (k) { if (safeKey(k) && FIELDS.indexOf(k) >= 0 && Array.isArray(src[k])) res[m][k] = src[k]; });
    });
    res.evidence = Array.isArray(o.evidence) ? o.evidence : [];
    res.identity = o.identity && IDENTITY.indexOf(o.identity.state) >= 0 ? o.identity : base.identity;
    res.createdAt = str(o.createdAt); res.updatedAt = str(o.updatedAt);
    res.suggestions = Array.isArray(o.suggestions) ? o.suggestions : [];
    return finalizeRow(res);
  }

  function evidenceMatches(row, ev) {
    if (!ev || !row.email || ev.address !== row.email) return false;
    var host = hostOf(ev.url);
    var companyOk = !!ev.company && normalizeOrg(ev.company) === normalizeOrg(row.org) && !!normalizeOrg(row.org);
    var siteOk = hostMatches(host, emailDomain(row.email)) || hostMatches(host, hostOf(row.website));
    return companyOk || siteOk;
  }

  function computeStatus(row) {
    if (!row.email) return 'missing';
    if (!isEmailFormat(row.email)) return 'invalid';
    var dom = emailDomain(row.email);
    var web = hostOf(row.website);
    if (web && !isFreeDomain(dom) && !hostMatches(dom, web) && !hostMatches(web, dom)) return 'domain-mismatch';
    if (row.identity.state !== 'rejected' && row.evidence.some(function (e) { return evidenceMatches(row, e); })) return 'official-source-candidate';
    return 'format-ok';
  }

  function finalizeRow(row) {
    row.private = !!row.email && isFreeDomain(emailDomain(row.email));
    row.delivery = 'unknown'; row.autoSend = false;
    row.status = computeStatus(row);
    return row;
  }

  function candidateValues(list) {
    var seen = newMap(), vals = [];
    (list || []).forEach(function (c) { var k = str(c.value); if (!seen[k]) { seen[k] = 1; vals.push(k); } });
    return vals;
  }

  /* ---------- planImport ---------- */
  function planImport(currentRows, newRows, meta) {
    meta = meta || {};
    var source = meta.source, fileLabel = cleanText(meta.fileLabel, 200), at = str(meta.at);
    var res = { rows: [], counts: { added: 0, merged: 0, unchanged: 0, conflicts: 0, skipped: 0, suggestions: 0 }, changes: [], warnings: [], error: '' };
    var rows = (Array.isArray(currentRows) ? currentRows : []).map(cloneRow);
    res.rows = rows;
    if (ALL_SOURCES.indexOf(source) < 0) { res.error = 'invalid-source'; res.warnings.push('알 수 없는 출처입니다.'); return res; }
    if (!Array.isArray(newRows)) { res.error = 'invalid-rows'; return res; }
    if (newRows.length > MAX_ROWS) { res.error = 'too-many-rows'; res.warnings.push('행이 5,000개를 넘습니다.'); return res; }
    if (rows.length + newRows.length > MAX_ROWS * 4) { res.error = 'db-too-large'; res.warnings.push('보관 한도를 넘습니다.'); return res; }

    var byKey = newMap();
    rows.forEach(function (r) { byKey[r.key] = r; });

    newRows.forEach(function (raw, idx) {
      var n = newMap();
      FIELDS.forEach(function (f) { n[f] = cleanText(raw && raw[f], f === 'note' ? 1000 : 300); });
      n.email = normalizeEmail(n.email);
      if (!n.name && !n.org && !n.email) { res.counts.skipped++; return; }
      if (!n.email && !n.name && !n.org) { res.counts.skipped++; return; }
      var key = rowKey(n);
      var row = byKey[key];
      var isNew = !row;
      var changedFields = [], conflictFields = [];
      if (isNew) {
        row = blankRow(key);
        row.email = n.email; row.org = n.org; row.createdAt = at;
        byKey[key] = row; rows.push(row);
      }
      if (row.sources.indexOf(source) < 0) { row.sources.push(source); if (!isNew) changedFields.push('sources'); }
      var fl = fileLabel;
      if (fl && row.files.indexOf(fl) < 0) { row.files.push(fl); if (!isNew) changedFields.push('files'); }
      MERGE_FIELDS.forEach(function (f) {
        var v = n[f];
        if (!v) return;
        var list = row.provenance[f] || (row.provenance[f] = []);
        var has = list.some(function (c) { return c.value === v && c.source === source && c.fileLabel === fl; });
        if (!has) { list.push({ value: v, source: source, fileLabel: fl, at: at }); changedFields.push(f); }
        if (!row[f]) { row[f] = v; }
        else if (row[f] !== v) {
          var vals = candidateValues(list);
          if (vals.length > 1) {
            var prev = row.conflicts[f] ? row.conflicts[f].length : 0;
            row.conflicts[f] = vals.map(function (x) {
              return { value: x, current: x === row[f], from: list.filter(function (c) { return c.value === x; }) };
            });
            if (!has) conflictFields.push(f);
            void prev;
          }
        }
      });
      finalizeRow(row);
      if (isNew) {
        res.counts.added++;
        res.changes.push({ id: row.id, type: 'added', line: raw && raw.line || idx + 2 });
      } else if (changedFields.length) {
        row.updatedAt = at;
        res.counts.merged++;
        res.changes.push({ id: row.id, type: 'merged', fields: changedFields });
      } else res.counts.unchanged++;
      if (conflictFields.length) {
        res.counts.conflicts++;
        res.changes.push({ id: row.id, type: 'conflict', fields: conflictFields });
      }
    });

    rebuildSuggestions(rows);
    var sc = 0;
    rows.forEach(function (r) { sc += r.suggestions.length; });
    res.counts.suggestions = sc;
    if (res.counts.conflicts) res.warnings.push('값이 다른 항목 ' + res.counts.conflicts + '건: 기존 값을 유지하고 후보로 보관했습니다.');
    return res;
  }

  /* suggestions only: never auto-merged */
  function rebuildSuggestions(rows) {
    var byDomain = newMap(), byName = newMap(), byEmail = newMap();
    rows.forEach(function (r) {
      r.suggestions = [];
      var d = emailDomain(r.email);
      if (d && !isFreeDomain(d)) (byDomain[d] || (byDomain[d] = [])).push(r);
      var nm = normalizeName(r.name);
      if (nm) (byName[nm] || (byName[nm] = [])).push(r);
      if (r.email) (byEmail[r.email] || (byEmail[r.email] = [])).push(r);
    });
    function add(map, type) {
      Object.keys(map).forEach(function (k) {
        var g = map[k];
        if (g.length < 2 || g.length > 50) return;
        g.forEach(function (a) {
          g.forEach(function (b) {
            if (a === b) return;
            if (type === 'same-name' && a.key === b.key) return;
            if (a.suggestions.some(function (s) { return s.id === b.id && s.type === type; })) return;
            a.suggestions.push({ type: type, id: b.id });
          });
        });
      });
    }
    add(byEmail, 'same-email-other-org');
    add(byDomain, 'same-domain');
    add(byName, 'same-name');
  }

  /* ---------- verification UI helpers (operator-recorded only) ---------- */
  function findIndex(rows, id) {
    for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return i;
    return -1;
  }
  function validIso(s) {
    s = str(s).trim();
    if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) return false;
    var t = Date.parse(s);
    return !isNaN(t);
  }
  /* ev: {url, observedAt, address, company?, note?}. Records what the operator observed publicly.
   * Never infers; never sets delivery. Returns {rows, ok, error, evidenceMatch}. */
  function addEvidence(rows, id, ev) {
    var list = (Array.isArray(rows) ? rows : []).map(cloneRow);
    var res = { rows: list, ok: false, error: '', evidenceMatch: false };
    var i = findIndex(list, id);
    if (i < 0) { res.error = 'not-found'; return res; }
    ev = ev || {};
    var url = str(ev.url).trim();
    if (!/^https?:\/\//i.test(url) || !hostOf(url)) { res.error = 'invalid-url'; return res; }
    if (!validIso(ev.observedAt)) { res.error = 'invalid-observedAt'; return res; }
    var address = normalizeEmail(ev.address);
    if (!isEmailFormat(address)) { res.error = 'invalid-address'; return res; }
    var row = list[i];
    var rec = { url: url.slice(0, 500), observedAt: str(ev.observedAt).trim(), address: address,
      company: cleanText(ev.company, 200), note: cleanText(ev.note, 500), kind: 'observed-public', recordedBy: 'operator', autoVerified: false, delivery: 'unknown' };
    if (row.evidence.some(function (e) { return e.url === rec.url && e.address === rec.address && e.observedAt === rec.observedAt; })) {
      res.ok = true; res.evidenceMatch = evidenceMatches(row, rec); return res;
    }
    row.evidence.push(rec);
    finalizeRow(row);
    res.ok = true; res.evidenceMatch = evidenceMatches(row, rec);
    return res;
  }
  function removeEvidence(rows, id, index) {
    var list = (Array.isArray(rows) ? rows : []).map(cloneRow);
    var i = findIndex(list, id);
    if (i >= 0 && index >= 0 && index < list[i].evidence.length) { list[i].evidence.splice(index, 1); finalizeRow(list[i]); }
    return list;
  }
  function markIdentity(rows, id, state, meta) {
    var list = (Array.isArray(rows) ? rows : []).map(cloneRow);
    var i = findIndex(list, id);
    if (i < 0 || IDENTITY.indexOf(state) < 0) return { rows: list, ok: false };
    meta = meta || {};
    list[i].identity = { state: state, at: str(meta.at), note: cleanText(meta.note, 300) };
    finalizeRow(list[i]);
    return { rows: list, ok: true };
  }
  function resolveConflict(rows, id, field, value) {
    var list = (Array.isArray(rows) ? rows : []).map(cloneRow);
    var i = findIndex(list, id);
    if (i < 0 || MERGE_FIELDS.indexOf(field) < 0) return { rows: list, ok: false };
    var r = list[i];
    if (candidateValues(r.provenance[field]).indexOf(value) < 0) return { rows: list, ok: false };
    r[field] = value;
    var vals = candidateValues(r.provenance[field]);
    if (vals.length > 1) r.conflicts[field] = vals.map(function (x) { return { value: x, current: x === value, from: r.provenance[field].filter(function (c) { return c.value === x; }) }; });
    else delete r.conflicts[field];
    finalizeRow(r);
    return { rows: list, ok: true };
  }
  function removeRow(rows, id) {
    var list = (Array.isArray(rows) ? rows : []).map(cloneRow).filter(function (r) { return r.id !== id; });
    rebuildSuggestions(list);
    return list;
  }

  /* ---------- spreadsheet-safe export (string only) ---------- */
  function safeCell(v) {
    var s = str(v).replace(/\r\n|\r|\n/g, ' ').replace(/\u0000/g, '');
    if (/^[\s\u00A0]*[=+\-@\t]/.test(s) || /^[\s\u00A0]*[\r]/.test(s)) s = "'" + s;
    return s;
  }
  function csvCell(v, delim) {
    var s = safeCell(v);
    if (s.indexOf('"') >= 0 || s.indexOf(delim) >= 0 || s.indexOf(',') >= 0 || /[\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  var EXPORT_HEADERS = { name: '이름', org: '회사', email: '이메일', phone: '전화', title: '직함', website: '홈페이지', note: '메모', status: '데이터상태', sources: '출처' };
  /* Private addresses stay local: excluded unless opts.includePrivate === true. Delivery is never asserted. */
  function exportCSV(rows, opts) {
    opts = opts || {};
    var delim = opts.delimiter === '\t' ? '\t' : ',';
    var cols = ['name', 'org', 'email', 'phone', 'title', 'website', 'note', 'status', 'sources'];
    var excluded = 0;
    var lines = [cols.map(function (c) { return csvCell(EXPORT_HEADERS[c], delim); }).join(delim)];
    (Array.isArray(rows) ? rows : []).forEach(function (r0) {
      var r = cloneRow(r0);
      if (r.private && opts.includePrivate !== true) { excluded++; return; }
      lines.push(cols.map(function (c) {
        return csvCell(c === 'sources' ? r.sources.join('|') : r[c], delim);
      }).join(delim));
    });
    return { text: '\uFEFF' + lines.join('\r\n') + '\r\n', excluded: excluded };
  }

  function summarize(rows) {
    var s = { total: 0, byStatus: newMap(), bySource: newMap(), private: 0, conflicts: 0 };
    STATUSES.forEach(function (k) { s.byStatus[k] = 0; });
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      s.total++;
      s.byStatus[r.status] = (s.byStatus[r.status] || 0) + 1;
      (r.sources || []).forEach(function (x) { s.bySource[x] = (s.bySource[x] || 0) + 1; });
      if (r.private) s.private++;
      if (Object.keys(r.conflicts || {}).length) s.conflicts++;
    });
    return s;
  }

  var api = {
    VERSION: 1,
    INTERNAL_SOURCES: INTERNAL_SOURCES, PUBLIC_SOURCE: PUBLIC_SOURCE, SOURCES: ALL_SOURCES,
    MAX_ROWS: MAX_ROWS, MAX_BYTES: MAX_BYTES, STATUSES: STATUSES,
    parseCSV: parseCSV, parse: parse, planImport: planImport,
    normalizeEmail: normalizeEmail, isEmailFormat: isEmailFormat, normalizeOrg: normalizeOrg,
    emailDomain: emailDomain, hostOf: hostOf, computeStatus: computeStatus, summarize: summarize,
    addEvidence: addEvidence, removeEvidence: removeEvidence, markIdentity: markIdentity,
    resolveConflict: resolveConflict, removeRow: removeRow,
    safeCell: safeCell, exportCSV: exportCSV, normalizeRows: function (rows) { return (Array.isArray(rows) ? rows : []).map(cloneRow); }
  };
  root.CustomerDBCore = Object.freeze(api);
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CustomerDBCore;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));
