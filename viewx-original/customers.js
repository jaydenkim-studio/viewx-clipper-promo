'use strict';
(() => {
const $ = id => document.getElementById(id);
const SRC = {customer_db:'고객 DB', sales:'영업', exec_contacts:'승인된 임원 개인 연락처', company_mail:'수집 회사 메일 DB'};
const ITER = 310000, IDLE_MS = 10 * 60 * 1000, MAX_ROWS = 50000;
const EMAIL_RE = /^[^\s@<>()]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const enc = new TextEncoder(), dec = new TextDecoder();
let pub = {companies: []}, pubDomains = new Set();
let key = null, salt = null, state = null, pending = null, idleT = null;
const esc = s => String(s ?? '');
const say = t => { $('live').textContent = ''; setTimeout(() => $('live').textContent = t, 30); };
const b64 = u => { let s = ''; new Uint8Array(u).forEach(c => s += String.fromCharCode(c)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const el = (t, txt, cls) => { const e = document.createElement(t); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
const domOf = e => (e.split('@')[1] || '').toLowerCase();
const normDom = d => String(d || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');

/* ---------- public archive ---------- */
async function loadPub() {
  try {
    const r = await fetch('./customer-archive.json', {method:'GET', credentials:'same-origin', cache:'no-cache'});
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (j && Array.isArray(j.companies)) pub = j; else if (Array.isArray(j)) pub = {companies: j};
    else throw new Error('shape');
    pub.companies = pub.companies.filter(c => c && typeof c === 'object');
    pubDomains = new Set(pub.companies.map(c => normDom(c.domain || c.website)).filter(Boolean));
    const sts = new Set(); pub.companies.forEach(c => (c.events || []).forEach(e => e.status && sts.add(e.status)));
    sts.forEach(s => { const o = el('option', s); o.value = s; $('pubStatus').append(o); });
    $('pubMeta').textContent = pub.generatedAt ? '생성 ' + pub.generatedAt : '';
  } catch (e) {
    $('pubList').replaceChildren(el('p', '공개 보관소를 불러오지 못했습니다(customer-archive.json 없음 또는 형식 오류).', 'hint'));
    return;
  }
  renderPub();
}
const safeUrl = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e) { return ''; } };
const S = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
let pubPage = 0; const PUB_PS = 20;
function renderPub() {
  const q = $('pubQ').value.trim().toLowerCase(), st = $('pubStatus').value;
  const list = []; let ev = 0;
  for (const c of pub.companies) {
    const evs = (Array.isArray(c.events) ? c.events : []).filter(e => e && typeof e === 'object' && (!st || e.status === st));
    if (st && !evs.length) continue;
    const hay = [c.company, c.domain, c.website, ...evs.map(e => S(e.event) + ' ' + S(e.reason) + ' ' + S(e.profile))].join(' ').toLowerCase();
    if (q && !hay.includes(q)) continue;
    list.push([c, evs]); ev += evs.length;
  }
  const pages = Math.max(1, Math.ceil(list.length / PUB_PS)); pubPage = Math.min(pubPage, pages - 1);
  const chg = (Array.isArray(pub.changes) ? pub.changes : []).filter(x => x && typeof x === 'object');
  $('pubCounts').replaceChildren(...[`회사 ${list.length}`, `이벤트 ${ev}`, `변경 ${chg.length}`, `${pubPage + 1}/${pages} 쪽`].map(t => el('span', t)));
  const out = list.slice(pubPage * PUB_PS, (pubPage + 1) * PUB_PS).map(([c, evs]) => {
    const d = el('div', null, 'item');
    d.append(el('b', S(c.company || c.domain || '(이름 없음)')), el('div', [normDom(S(c.domain || c.website)), evs.length + '건'].filter(Boolean).join(' · ')));
    evs.slice(0, 30).forEach(e => {
      const row = el('div', `${S(e.occurredAt || e.observedAt, 30)} ${S(e.event)} [${S(e.status, 30) || '-'}] ${S(e.reason)}`.trim());
      const u = safeUrl(e.url);
      if (u) { const a = el('a', ' ' + S(e.profile || new URL(u).hostname, 60) + ' 원문'); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; row.append(a); }
      if (e.evidence) { const f = el('details'); f.append(el('summary', '근거 보기'), el('div', S(e.evidence, 600))); row.append(f); }
      if (e.observedAt) row.append(el('div', '관측 ' + S(e.observedAt, 30), 'hint'));
      d.append(row);
    });
    if (evs.length > 30) d.append(el('div', `이벤트 ${evs.length - 30}건 더 있음(검색으로 좁히세요)`, 'hint'));
    return d;
  });
  const nav = el('div', null, 'row');
  const pb = el('button', '이전', 'ghost'), nb = el('button', '다음', 'ghost'); pb.type = nb.type = 'button';
  pb.disabled = pubPage === 0; nb.disabled = pubPage >= pages - 1;
  pb.onclick = () => { pubPage--; renderPub(); }; nb.onclick = () => { pubPage++; renderPub(); };
  nav.append(pb, nb);
  const ch = el('details'); ch.append(el('summary', `변경 이력 (최근 ${Math.min(50, chg.length)}건 / 전체 ${chg.length}건)`));
  const ol = el('ol', null, 'log');
  chg.slice(-50).reverse().forEach(x => ol.append(el('li', [S(x.at || x.observedAt || x.date || x.generatedAt, 30), S(x.type || x.kind, 30), S(x.company, 60), S(x.event || x.reason || x.field, 120)].filter(Boolean).join(' · ') || '(내용 없음)')));
  ch.append(ol);
  $('pubList').replaceChildren(...(out.length ? out : [el('p', '표시할 항목 없음', 'hint')]), nav, ch);
}

/* ---------- crypto / storage ---------- */
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open('leadmesh-customers', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('vault'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function dbGet() { const d = await idb(); return new Promise((res, rej) => { const q = d.transaction('vault').objectStore('vault').get('main'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function dbPut(v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('vault', 'readwrite'); t.objectStore('vault').put(v, 'main'); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function dbDel() { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('vault', 'readwrite'); t.objectStore('vault').delete('main'); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function derive(pass, s) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2', salt:s, iterations:ITER, hash:'SHA-256'}, base, {name:'AES-GCM', length:256}, false, ['encrypt', 'decrypt']);
}
async function seal() {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, enc.encode(JSON.stringify(state)));
  return {kind:'leadmesh-private-vault', v:1, kdf:'PBKDF2-SHA256', iter:ITER, salt:b64(salt), iv:b64(iv), ct:b64(ct)};
}
async function open(box, pass) {
  const s = unb64(box.salt), k = await derive(pass, s);
  const pt = await crypto.subtle.decrypt({name:'AES-GCM', iv:unb64(box.iv)}, k, unb64(box.ct));
  return {s, k, st: JSON.parse(dec.decode(pt))};
}
let rev = 0;
async function save() {
  const run = async () => { const cur = await dbGet(); if (cur && (cur.rev || 0) !== rev) throw new Error("conflict");
    const b = await seal(); b.rev = rev + 1; await dbPut(b); rev = b.rev; };
  if (navigator.locks) await navigator.locks.request("leadmesh-customers-vault", run); else await run();
}

/* ---------- lock / idle ---------- */
function touch() { if (!key) return; clearTimeout(idleT); idleT = setTimeout(lock, IDLE_MS); }
function lock(msg) {
  key = null; salt = null; state = null; pending = null; clearTimeout(idleT);
  $('vault').hidden = true; $('unlockForm').hidden = false; $('lockBtn').hidden = true;
  $('lockState').textContent = '잠김'; $('pass').value = '';
  $('preview').hidden = true; $('file').value = ''; $('verForm').hidden = true;
  $('privSummary').replaceChildren(); $('log').replaceChildren(); $('pvTable').replaceChildren();
  say(typeof msg === 'string' ? msg : '잠겼습니다');
}
['click', 'keydown', 'pointerdown', 'touchstart'].forEach(ev => document.addEventListener(ev, touch, {passive:true}));
document.addEventListener('visibilitychange', () => { if (document.hidden && key) lock('화면을 벗어나 자동 잠금되었습니다'); });
$('lockBtn').onclick = () => lock();

$('unlockForm').onsubmit = async ev => {
  ev.preventDefault(); const pass = $('pass').value, msg = $('unlockMsg'); msg.textContent = '';
  if (pass.length < 8) { msg.textContent = '암호문은 8자 이상이어야 합니다.'; return; }
  try {
    const box = await dbGet();
    if (box) { const o = await open(box, pass); salt = o.s; key = o.k; state = o.st; state.rows = Array.isArray(state.rows) ? state.rows.filter(r => r && typeof r.k === 'string') : []; state.log = Array.isArray(state.log) ? state.log : []; state.ver = Object.assign(Object.create(null), state.ver || {}); rev = box.rev || 0; }
    else { salt = crypto.getRandomValues(new Uint8Array(16)); key = await derive(pass, salt); rev = 0; state = {v:1, rows:[], log:[], seq:0, ver:Object.create(null)}; logEv('vault_created', {}); await save(); }
  } catch (e) { msg.textContent = '암호문이 맞지 않거나 보관함이 손상되었습니다.'; return; }
  $('pass').value = ''; $('unlockForm').hidden = true; $('vault').hidden = false; $('lockBtn').hidden = false;
  $('lockState').textContent = '열림'; touch(); renderPriv(); say('잠금 해제됨');
};

/* ---------- CSV/TSV ---------- */
function parse(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0], d = (first.match(/\t/g) || []).length >= (first.match(/,/g) || []).length && first.includes('\t') ? '\t' : ',';
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === d) { r.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; r.push(f); f = ''; if (r.some(x => x.trim())) rows.push(r); r = []; if (rows.length > MAX_ROWS) throw new Error('rows'); }
    else f += c; }
  r.push(f); if (r.some(x => x.trim())) rows.push(r);
  return rows;
}
const ALIAS = {company:['company','회사','회사명','기업','기업명','조직','org','organization'], email:['email','e-mail','이메일','메일','mail'], contact:['contact','연락처','전화','phone','tel','담당자','name','이름'], domain:['domain','도메인','website','웹사이트','홈페이지','url'], note:['note','notes','메모','비고','memo']};
function mapRows(rows) {
  const h = rows[0].map(x => x.trim().toLowerCase()), idx = {};
  for (const k in ALIAS) idx[k] = h.findIndex(x => ALIAS[k].includes(x));
  const hasHeader = Object.values(idx).some(i => i >= 0);
  const body = hasHeader ? rows.slice(1) : rows;
  if (!hasHeader) { idx.company = 0; idx.email = 1; idx.contact = 2; idx.domain = 3; idx.note = 4; }
  const get = (r, k) => idx[k] >= 0 ? (r[idx[k]] || '').trim().slice(0, 500) : '';
  return {hasHeader, cols: Object.keys(idx).filter(k => idx[k] >= 0), rows: body.map(r => ({company:get(r, 'company'), email:get(r, 'email').toLowerCase(), contact:get(r, 'contact'), domain:normDom(get(r, 'domain')), note:get(r, 'note')})).filter(x => x.company || x.email || x.contact || x.domain || x.note)};
}
const rowKey = r => r.email ? r.company.toLowerCase() + '|' + r.email : (r.domain + '|' + r.company.toLowerCase() + '|' + r.contact + ((r.company || r.contact) ? '' : '|' + r.note.toLowerCase()));
const tagsOf = r => Array.isArray(r.srcs) && r.srcs.length ? r.srcs.filter(t => t && SRC[t.src]) : (SRC[r.src] ? [{src:r.src, at:''}] : []);
const tagLabel = r => tagsOf(r).map(t => SRC[t.src] + (t.at ? ' ' + t.at : '')).join(' + ') || '-';
const hasSrc = (r, s) => !s || tagsOf(r).some(t => t.src === s);
const conflictKeys = rows => { const m = new Map(); rows.forEach(r => { const n = r.company.toLowerCase() || r.domain; if (!n) return; if (!m.has(n)) m.set(n, new Set()); m.get(n).add(r.email || r.contact); }); let c = 0; m.forEach(s => { if (s.size > 1) c++; }); return c; };
const mask = e => !e ? '' : /^[^@]+@[^@]+$/.test(e) ? e.replace(/^(.).*(@.*)$/, '$1***$2') : e.slice(0, 1) + '***';
const maskTxt = s => s ? s.slice(0, 1) + '***' : '';

$('file').onchange = async () => {
  const f = $('file').files[0]; pending = null; $('preview').hidden = true;
  if (!f) return;
  if (f.size > 5 * 1024 * 1024) { say('파일이 너무 큽니다(5MB 이하).'); $('file').value = ''; return; }
  try {
    let text;
    if (/\.xlsx$/i.test(f.name)) {
      if (!window.CustomerDBXlsx || typeof window.CustomerDBXlsx.toCsv !== 'function') { say('XLSX 모듈을 불러오지 못했습니다. CSV로 저장해 올려 주세요.'); $('file').value = ''; return; }
      try { text = await window.CustomerDBXlsx.toCsv(f); if (typeof text !== 'string') text = text && text.csv; if (!text) throw 0; }
      catch (e) { say(e && e.name === 'XlsxError' && e.message ? e.message : 'XLSX를 변환하지 못했습니다. 첫 번째 보이는 시트만 지원합니다.'); $('file').value = ''; return; }
    } else text = await f.text();
    const rows = parse(text); if (!rows.length) throw 0;
    const m = mapRows(rows); if (!m.rows.length) throw 0;
    pending = {src:$('src').value, fmt:/\.xlsx$/i.test(f.name) ? 'XLSX' : 'CSV/TSV', ...m};
    const have = new Set(state.rows.map(x => x.k));
    const seen = new Set(); let dup = 0, bad = 0, noMail = 0;
    m.rows.forEach(r => { const k = rowKey(r); if (have.has(k) || seen.has(k)) dup++; seen.add(k); if (!r.email) noMail++; else if (!EMAIL_RE.test(r.email)) bad++; });
    const cf = conflictKeys(m.rows.concat(state.rows)); pending.stat = {total:m.rows.length, dup, bad, noMail, cf};
    $('pvMeta').textContent = `${SRC[pending.src]} (${pending.fmt}) · 총 ${m.rows.length}행 · 중복 ${dup} · 이메일 문법 오류 ${bad} · 이메일 없음 ${noMail} · 같은 회사·다른 연락처 충돌 ${cf} · 인식된 열: ${m.cols.join(', ') || '없음(위치 기준)'}`;
    const t = $('pvTable'), cap = t.querySelector('caption'); t.replaceChildren(cap);
    const hr = t.insertRow(); ['company', 'email', 'contact', 'domain', 'note'].forEach(k => hr.append(el('th', k)));
    m.rows.slice(0, 5).forEach(r => { const tr = t.insertRow(); [maskTxt(r.company), mask(r.email), maskTxt(r.contact), r.domain ? maskTxt(r.domain) : '', maskTxt(r.note)].forEach(v => tr.insertCell().textContent = v); });
    $('preview').hidden = false; $('confirmBtn').focus();
  } catch (e) { say('파일을 읽을 수 없거나 인식할 행이 없습니다.'); $('file').value = ''; }
};
$('src').onchange = () => { if (pending) $('file').onchange(); };
$('cancelBtn').onclick = () => { pending = null; $('preview').hidden = true; $('file').value = ''; say('취소됨'); };
$('confirmBtn').onclick = async () => {
  if (!pending || !key) return;
  const snap = JSON.stringify(state), today = new Date().toISOString().slice(0, 10);
  const idx = new Map(state.rows.map(x => [x.k, x])); let added = 0, merged = 0, tagsAdded = 0, filled = 0, changed = 0;
  for (const r of pending.rows) { const k = rowKey(r), cur = idx.get(k);
    if (!cur) { const n = {...r, k, src:pending.src, srcs:[{src:pending.src, at:today}]}; state.rows.push(n); idx.set(k, n); added++; continue; }
    merged++; cur.srcs = tagsOf(cur);
    if (!cur.srcs.some(t => t.src === pending.src)) { cur.srcs.push({src:pending.src, at:today}); tagsAdded++; }
    for (const f of ['contact', 'domain', 'note']) { if (!r[f]) continue; if (!cur[f]) { cur[f] = r[f]; filled++; } else if (cur[f] !== r[f]) changed++; } }
  logEv('upload_confirmed', {src:pending.src, fmt:pending.fmt, rows:pending.rows.length, added, dup:merged, tagsAdded, filled, changed, bad:pending.stat.bad, conflicts:pending.stat.cf, noEmail:pending.stat.noMail});
  try { await save(); } catch (e) { state = JSON.parse(snap); state.ver = Object.assign(Object.create(null), state.ver || {}); say(e.message === "conflict" ? "다른 창에서 보관함이 변경되었습니다. 잠근 뒤 다시 여세요. 저장하지 않았습니다." : "저장 실패: 저장하지 않았습니다."); renderPriv(); return; }
  pending = null; $('preview').hidden = true; $('file').value = ''; renderPriv(); say(`${added}건 추가, ${merged}건 병합(출처 태그 ${tagsAdded}, 빈칸 채움 ${filled}, 값 충돌 ${changed}건은 기존 값 유지)`);
};

/* ---------- log (append-only, count-level) ---------- */
function logEv(type, d) {
  state.seq = (state.seq || 0) + 1;
  const prev = state.log.length ? state.log[state.log.length - 1].id : 'genesis';
  state.log.push(Object.freeze({id:crypto.randomUUID(), seq:state.seq, at:new Date().toISOString(), type, prev, ...d}));
}

/* ---------- private view ---------- */
function status(r, dupSet) {
  const s = [];
  if (!r.email) s.push('none'); else if (EMAIL_RE.test(r.email)) { s.push('ok'); if (pubDomains.has(domOf(r.email))) s.push('match'); } else s.push('bad');
  if (dupSet.has(r.k)) s.push('dup');
  return s;
}
function renderPriv() {
  if (!state) return;
  const dupCount = Object.create(null); state.rows.forEach(r => { const e = r.email || ''; if (e) dupCount[e] = (dupCount[e] || 0) + 1; });
  const dupSet = new Set(); state.rows.forEach(r => { if (r.email && dupCount[r.email] > 1) dupSet.add(r.k); });
  const fs = $('fSrc'); if (fs.options.length === 1) Object.entries(SRC).forEach(([k, v]) => { const o = el('option', v); o.value = k; fs.append(o); });
  const fsv = fs.value, fst = $('fSt').value;
  const per = Object.create(null); Object.keys(SRC).forEach(k => per[k] = {n:0, ok:0, bad:0, none:0, match:0});
  let tot = 0;
  state.rows.forEach(r => { if (!hasSrc(r, fsv)) return; const st = status(r, dupSet); if (fst && !st.includes(fst)) return; tot++; tagsOf(r).forEach(t => { const p = per[t.src]; p.n++; st.forEach(x => { if (p[x] != null) p[x]++; }); }); });
  $('privCounts').replaceChildren(...[`표시 ${tot}`, `전체 ${state.rows.length}`, `중복 ${dupSet.size}`, `미확인(전달 미검증) ${state.rows.filter(r => r.email && getVer(r.k) === undefined).length}`, `충돌 ${conflictKeys(state.rows)}`, `검증 기록 ${Object.keys(state.ver||{}).length}`].map(t => el('span', t)));
  $('privSummary').replaceChildren(...Object.entries(SRC).map(([k, v]) => { const p = per[k], d = el('div', null, 'item');
    d.append(el('b', v), el('div', `${p.n}건 · 문법 정상 ${p.ok} · 오류 ${p.bad} · 이메일 없음 ${p.none} · 공개 보관소와 같은 도메인 ${p.match}`), el('div', '전달 여부 미확인 · 공식 상대는 같은 사이트·날짜의 정확한 일치만 확인 가능', 'hint')); return d; }));
  renderVer(dupSet);
  $('log').replaceChildren(...state.log.slice(-30).map(l => { const li = el('li', `#${l.seq} ${l.at.slice(0, 19)} ${l.type}` + (l.type === 'upload_confirmed' ? ` ${SRC[l.src] || ''}(${l.fmt || '-'}) 입력 ${l.rows}·추가 ${l.added}·병합 ${l.dup}·태그 ${l.tagsAdded || 0}·채움 ${l.filled || 0}·충돌 ${l.changed || 0}` : '') + ` [${l.id.slice(0, 8)}]`); return li; }));
}
const hostOk = (url, dom) => { try { const u = new URL(url); if (u.protocol !== 'https:' || u.username || u.password) return false; const h = u.hostname.toLowerCase().replace(/^www\./, ''); return !!dom && (h === dom || h.endsWith('.' + dom)); } catch (e) { return false; } };
const nm = s => String(s || '').trim().toLowerCase();
const archiveExact = r => { if (!r.email) return null; const ed = domOf(r.email), rd = normDom(r.domain);
  for (const c of pub.companies) { const cd = normDom(c.domain || c.website); if (!cd || cd !== ed) continue;
    if (!(rd && rd === cd) && !(r.company && nm(r.company) === nm(c.company))) continue;
    for (const e of (Array.isArray(c.events) ? c.events : [])) if (e && e.contact && nm(e.contact) === r.email && hostOk(safeUrl(e.contactUrl), cd)) return e; }
  return null; };
const getVer = k => Object.prototype.hasOwnProperty.call(state.ver, k) ? state.ver[k] : undefined;
let verRow = null, verPage = 0; const VER_PS = 25;
function renderVer(dupSet) {
  const t = $('verTable'), cap = t.querySelector('caption'); t.replaceChildren(cap);
  const hr = t.insertRow(); ['출처', '이메일', '문법', '공개 보관소 정확 일치(관측일)', '운영자 확인 기록', ''].forEach(x => hr.append(el('th', x)));
  const q = $('verQ').value.trim().toLowerCase(), fsv = $('fSrc').value, fst = $('fSt').value;
  const rows = state.rows.filter(r => { if (!r.email) return false; if (!hasSrc(r, fsv)) return false; if (fst && !status(r, dupSet).includes(fst)) return false;
    return !q || [r.company, r.email, r.domain, r.note, r.contact].join(' ').toLowerCase().includes(q); });
  const pages = Math.max(1, Math.ceil(rows.length / VER_PS)); verPage = Math.min(verPage, pages - 1);
  $('verMeta').textContent = `${rows.length}건 · ${verPage + 1}/${pages} 쪽`;
  $('verPrev').disabled = verPage === 0; $('verNext').disabled = verPage >= pages - 1;
  rows.slice(verPage * VER_PS, (verPage + 1) * VER_PS).forEach(r => { const tr = t.insertRow(), v = getVer(r.k), ae = archiveExact(r);
    tr.insertCell().textContent = tagLabel(r); tr.insertCell().textContent = mask(r.email);
    tr.insertCell().textContent = EMAIL_RE.test(r.email) ? '정상' : '오류';
    tr.insertCell().textContent = ae ? '예 ' + S(ae.observedAt, 30) : '아니오';
    tr.insertCell().textContent = v ? '기록됨 ' + v.date + ' (수신 여부 미확인)' : '미검증';
    const b = el('button', v ? '다시 기록' : '검증 기록', 'ghost'); b.type = 'button'; b.setAttribute('aria-label', tagLabel(r) + ' ' + mask(r.email) + ' 검증 기록');
    b.onclick = () => { verRow = r; $('verWho').textContent = tagLabel(r) + ' · ' + mask(r.email) + ' · 허용 도메인 ' + domOf(r.email); $('verUrl').value = ''; $('verDate').value = new Date().toISOString().slice(0, 10); $('verChk').checked = false; $('verMsg').textContent = ''; $('verForm').hidden = false; $('verUrl').focus(); };
    tr.insertCell().append(b); });
}
$('verQ').oninput = () => { verPage = 0; renderPriv(); };
$('verPrev').onclick = () => { verPage--; renderPriv(); };
$('verNext').onclick = () => { verPage++; renderPriv(); };
$('verCancel').onclick = () => { verRow = null; $('verForm').hidden = true; };
$('verForm').onsubmit = async ev => { ev.preventDefault(); if (!verRow || !key) return; const m = $('verMsg'); m.textContent = '';
  const url = $('verUrl').value.trim(), date = $('verDate').value, dom = domOf(verRow.email);
  if (!$('verChk').checked) { m.textContent = '원문 확인 체크가 필요합니다.'; return; }
  if (!hostOk(url, dom)) { m.textContent = '같은 도메인(' + dom + ')의 https 주소만 기록할 수 있습니다.'; return; }
  if (!date || date > new Date().toISOString().slice(0, 10)) { m.textContent = '확인 날짜가 올바르지 않습니다.'; return; }
  const prev = state.ver[verRow.k]; state.ver[verRow.k] = {url, date, at:new Date().toISOString()}; logEv('verification_recorded', {src:tagsOf(verRow)[0] ? tagsOf(verRow)[0].src : ''});
  try { await save(); } catch (e) { if (prev) state.ver[verRow.k] = prev; else delete state.ver[verRow.k]; state.log.pop(); state.seq--; m.textContent = e.message === 'conflict' ? '다른 창에서 변경됨. 저장하지 않았습니다.' : '저장 실패'; return; }
  verRow = null; $('verForm').hidden = true; renderPriv(); say('검증 기록 저장됨(전달 보장 아님)'); };
$('fSrc').onchange = $('fSt').onchange = () => { verPage = 0; renderPriv(); };
$('pubQ').oninput = $('pubStatus').onchange = () => { pubPage = 0; renderPub(); };

/* ---------- backup ---------- */
$('expBtn').onclick = async () => {
  if (!key) return;
  logEv('backup_exported', {}); await save();
  const blob = new Blob([JSON.stringify(await seal())], {type:'application/json'}), a = el('a');
  a.href = URL.createObjectURL(blob); a.download = 'leadmesh-customers-' + new Date().toISOString().slice(0, 10) + '.enc.json';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); renderPriv(); say('암호화 백업을 내보냈습니다');
};
$('impFile').onchange = async () => {
  const f = $('impFile').files[0]; if (!f || !key) return;
  const pass = prompt('백업의 암호문을 입력하세요(현재 보관함과 병합됩니다).');
  try {
    const box = JSON.parse(await f.text()); if (box.kind !== 'leadmesh-private-vault') throw 0;
    const o = await open(box, pass || ''); const have = new Set(state.rows.map(x => x.k)); let add = 0;
    (o.st.rows || []).forEach(r => { if (r && r.k && !have.has(r.k)) { have.add(r.k); state.rows.push(r); add++; } });
    logEv('backup_imported', {added:add, rows:(o.st.rows || []).length}); await save(); renderPriv(); say(`${add}건 가져옴`);
  } catch (e) { say('가져오기 실패: 파일 형식 또는 암호문 오류'); }
  $('impFile').value = '';
};
$('wipeBtn').onclick = async () => {
  if (!confirm('이 브라우저의 비공개 보관함을 삭제합니다. 백업이 없으면 복구할 수 없습니다.')) return;
  await dbDel(); lock('보관함을 삭제했습니다');
};
$("tplBtn").onclick = () => { const t = "company,email,contact,domain,note\n예시회사,sample@example.com,예시 담당,example.com,마케팅 메모 예시\n";
  const a = el("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + t], {type:"text/csv"})); a.download = "customers-template.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
if (!window.crypto?.subtle || !window.indexedDB) { $('unlockForm').hidden = true; $('lockState').textContent = '미지원'; say('이 브라우저(비보안 연결 포함)는 암호화 저장을 지원하지 않습니다. HTTPS로 여세요.'); }
if (window.CustomerDBXlsx && window.CustomerDBXlsx.note) { const p = el('p', window.CustomerDBXlsx.note, 'hint'); $('upForm').append(p); }
/* ---------- grouped customer sources ledger ---------- */
const KO = {signal:'신호', discovery:'탐색', viewx:'뷰엑스', clipper:'클리퍼', expired:'만료', internal:'내부용', active:'유효', new:'신규', reviewed:'검토 완료', hold:'보류', excluded:'제외'};
const ko = v => { const s = S(v, 40); return KO[s.toLowerCase()] || s; };
const normEv = e => ({profile: e.profile, stage: e.stage || e.kind, status: e.status, signalTitle: e.signalTitle || e.title, signalAt: e.signalAt, observedAt: e.observedAt || e.lastSeenAt,
  id: typeof e.id === 'string' ? e.id : '', existing: e.existingCustomerEvent === true, internalOnly: e.internalOnly === true, sourceUrl: e.sourceUrl || e.url, evidence: e.evidence || (Array.isArray(e.history) && e.history[0] && e.history[0].evidence) || ''});
let src = [], srcPage = 0; const SRC_PS = 20;
const toTs = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };
const ymd = v => { const s = S(v, 40); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s; };
async function loadSrc() {
  const list = $('srcList');
  try {
    const r = await fetch('./customer-sources.json', {method:'GET', credentials:'same-origin', cache:'no-cache'});
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (!j || j.kind !== 'leadmesh-customer-sources' || j.version !== 1 || !Array.isArray(j.companies)) throw new Error('shape');
    src = j.companies.filter(c => c && typeof c === 'object' && S(c.company)).map(c => ({
      c, events: (Array.isArray(c.events) ? c.events : Array.isArray(c.rows) ? c.rows : []).filter(e => e && typeof e === 'object').map(normEv),
      contacts: (Array.isArray(c.contacts) ? c.contacts : []).filter(x => x && typeof x === 'object' && S(x.email))
    }));
    src.forEach(g => { g.last = Math.max(0, ...g.events.map(e => toTs(e.signalAt) || toTs(e.observedAt))); g.profiles = new Set([...(Array.isArray(g.c.profiles) ? g.c.profiles : []), ...g.events.map(e => e.profile)].map(p => S(p, 40)).filter(Boolean)); g.stages = new Set(g.events.map(e => S(e.stage, 40)).filter(Boolean)); });
    src.sort((a, b) => b.last - a.last || S(a.c.company).localeCompare(S(b.c.company), 'ko'));
    const fill = (id, set) => [...set].sort().forEach(v => { const o = el('option', ko(v)); o.value = v; $(id).append(o); });
    fill('srcProfile', new Set(src.flatMap(g => [...g.profiles]))); fill('srcStage', new Set(src.flatMap(g => [...g.stages])));
    fill('srcSeg', new Set(src.map(g => S(g.c.segment, 40)).filter(Boolean)));
    try { if (new URLSearchParams(location.search).get('seller') === 'viewx' && [...$('srcProfile').options].some(o => o.value === 'viewx')) $('srcProfile').value = 'viewx'; } catch (e) {}
    const nE = src.reduce((n, g) => n + g.events.length, 0);
    $('srcMeta').textContent = '전체 기업 ' + src.length + ' · 이벤트 ' + nE + (j.generatedAt ? ' · 생성 ' + ymd(j.generatedAt) : '');
  } catch (e) {
    list.replaceChildren(el('p', '전체 수집 고객 원장을 불러오지 못했습니다(customer-sources.json 없음 또는 형식 오류). 아래 기존 원장은 그대로 확인할 수 있습니다.', 'hint'));
    $('srcCount').textContent = ''; return;
  }
  renderSrc();
}
function srcLink(u, label) {
  const h = safeUrl(u); if (!h) return el('span', (label || '출처') + ': 유효한 https 주소 없음', 'hint');
  const a = el('a', label || h); a.href = h; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a;
}
const g_hasEvFilter = (pf, sg, q) => !!(pf || sg || q), g_hasEvents = g => g.events.length > 0;
function renderSrc() {
  const q = $('srcQ').value.trim().toLowerCase(), pf = $('srcProfile').value, sg = $('srcStage').value, sc = $('srcSeg').value;
  const evOk = (g, e) => (!pf || S(e.profile, 40) === pf || (!e.profile && g.profiles.has(pf))) && (!sg || S(e.stage, 40) === sg) &&
    (!q || (S(g.c.company) + ' ' + S(g.c.website) + ' ' + S(e.signalTitle) + ' ' + S(e.evidence) + ' ' + S(e.sourceUrl)).toLowerCase().includes(q));
  const rows = src.filter(g => (!sc || S(g.c.segment, 40) === sc)).map(g => ({g, ev: g.events.filter(e => evOk(g, e))})).filter(x => x.ev.length || (!g_hasEvFilter(pf, sg, q) && !g_hasEvents(x.g))).map(x => Object.assign(Object.create(x.g), {shown: x.ev}));
  const pages = Math.max(1, Math.ceil(rows.length / SRC_PS)); srcPage = Math.min(srcPage, pages - 1);
  $('srcCount').textContent = '일치 기업 ' + rows.length + '곳';
  $('srcPage').textContent = (srcPage + 1) + ' / ' + pages; $('srcPrev').disabled = srcPage === 0; $('srcNext').disabled = srcPage >= pages - 1;
  const out = rows.slice(srcPage * SRC_PS, (srcPage + 1) * SRC_PS).map(g => {
    const d = el('div', null, 'item srcitem');
    d.append(el('b', S(g.c.company)));
    if (g.c.segment) d.append(el('span', ' ' + S(g.c.segment, 60), 'hint'));
    const w = safeUrl(g.c.website); if (w) { d.append(document.createTextNode(' · ')); d.append(srcLink(w, '웹사이트')); }
    d.append(el('div', [...g.profiles].map(p => '#' + ko(p)).join(' ') + ' · 이벤트 ' + g.shown.length + (g.shown.length !== g.events.length ? '/' + g.events.length : '') + '건', 'hint'));
    const det = el('details'); det.append(el('summary', '이벤트·출처 보기'));
    const ul = el('ul');
    g.shown.slice().sort((a, b) => (toTs(b.signalAt) || toTs(b.observedAt)) - (toTs(a.signalAt) || toTs(a.observedAt))).forEach(e => {
      const li = el('li'); li.append(el('span', ko(e.stage) || '단계 없음', 'badge'));
      if (e.profile) li.append(el('span', ko(e.profile), 'badge'));
      if (e.existing) li.append(el('span', '기존 고객 · 새 이벤트', 'badge badge-existing'));
      if (e.existing && !e.internalOnly && S(e.profile, 40) === 'viewx' && S(e.stage, 40) === 'signal' && S(e.status, 20).toLowerCase() === 'eligible' && /^[A-Za-z0-9_.:-]{1,120}$/.test(e.id)) {
        const a = el('a', '이 리드 검토', 'review-lead'); a.href = './lead-db.html?seller=viewx&stage=review&lead=' + encodeURIComponent(e.id) + '&q=' + encodeURIComponent(S(g.c.company, 80)); li.append(a, document.createTextNode(' '));
      }
      if (e.status) li.append(el('span', ko(e.status), 'badge badge-' + S(e.status, 20).toLowerCase().replace(/[^a-z]/g, '')));
      li.append(document.createTextNode(S(e.signalTitle, 200) || '(제목 없음)'));
      const dt = [e.signalAt ? '신호 ' + ymd(e.signalAt) : '', e.observedAt ? '확인 ' + ymd(e.observedAt) : ''].filter(Boolean).join(' · ');
      if (dt) li.append(el('div', dt, 'hint'));
      if (e.evidence) li.append(el('div', '근거: ' + S(e.evidence, 300), 'hint'));
      const sl = el('div'); sl.append(srcLink(e.sourceUrl, '출처: ' + (safeUrl(e.sourceUrl) || ''))); li.append(sl); ul.append(li);
    });
    if (!g.shown.length) ul.append(el('li', '이벤트 없음'));
    det.append(ul); d.append(det);
    if (g.contacts.length) {
      const cd = el('details'); cd.append(el('summary', '공식 페이지 게시 이메일 ' + g.contacts.length + '건'));
      const cu = el('ul');
      g.contacts.forEach(x => { const li = el('li'); li.append(el('code', S(x.email, 200))); li.append(document.createTextNode(' · ')); li.append(srcLink(x.url, '게시 페이지')); li.append(el('span', ' · 확인 ' + (ymd(x.checkedAt) || '날짜 없음'), 'hint')); cu.append(li); });
      cu.append(el('li', '페이지에 게시된 문자열 그대로이며 수신 가능·유효 여부는 확인되지 않았습니다.', 'hint'));
      cd.append(cu); d.append(cd);
    }
    return d;
  });
  $('srcList').replaceChildren(...(out.length ? out : [el('p', '조건에 맞는 기업이 없습니다.', 'hint')]));
}
['srcQ', 'srcProfile', 'srcStage', 'srcSeg'].forEach(id => $(id).addEventListener(id === 'srcQ' ? 'input' : 'change', () => { srcPage = 0; renderSrc(); }));
$('srcPrev').onclick = () => { srcPage--; renderSrc(); }; $('srcNext').onclick = () => { srcPage++; renderSrc(); };
loadSrc();
loadPub();
})();
