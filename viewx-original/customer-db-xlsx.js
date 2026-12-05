/* CustomerDBXlsx: browser-only .xlsx -> CSV text. No network, no eval, no formula execution.
 * window.CustomerDBXlsx.toCsv(file) -> Promise<string> (UTF-8 text, RFC4180 quoting, CRLF).
 * Only the FIRST VISIBLE worksheet (workbook order) is imported; other tabs are ignored.
 * Formula cells are imported as empty (cached values ignored). */
(function (root) {
  'use strict';
  var LIM = {
    fileBytes: 5 * 1024 * 1024,
    totalUncompressed: 40 * 1024 * 1024,
    entryUncompressed: 25 * 1024 * 1024,
    entries: 2000,
    rows: 5000,
    cols: 70,
    sharedStrings: 200000,
    cellChars: 32768
  };
  var enc = new TextEncoder();
  function fail(msg) { var e = new Error(msg); e.name = 'XlsxError'; throw e; }

  function u16(v, o) { return v.getUint16(o, true); }
  function u32(v, o) { return v.getUint32(o, true); }

  function readDirectory(buf) {
    var n = buf.byteLength, v = new DataView(buf), i, eocd = -1;
    if (n < 22) fail('XLSX 파일이 올바르지 않습니다.');
    for (i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) {
      if (u32(v, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) fail('XLSX(ZIP) 구조를 찾을 수 없습니다.');
    var count = u16(v, eocd + 10), cdSize = u32(v, eocd + 12), cdOff = u32(v, eocd + 16);
    if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) fail('지원하지 않는 ZIP64 파일입니다.');
    if (count > LIM.entries) fail('ZIP 항목이 너무 많습니다.');
    if (cdOff + cdSize > eocd) fail('ZIP 디렉터리 범위가 올바르지 않습니다.');
    var entries = Object.create(null), p = cdOff, total = 0, dec = new TextDecoder('utf-8', { fatal: true });
    for (i = 0; i < count; i++) {
      if (p + 46 > cdOff + cdSize || u32(v, p) !== 0x02014b50) fail('ZIP 디렉터리가 손상되었습니다.');
      var flags = u16(v, p + 8), method = u16(v, p + 10), csize = u32(v, p + 20), usize = u32(v, p + 24),
        nl = u16(v, p + 28), el = u16(v, p + 30), cl = u16(v, p + 32), lho = u32(v, p + 42);
      if (p + 46 + nl + el + cl > cdOff + cdSize) fail('ZIP 디렉터리가 손상되었습니다.');
      var name;
      try { name = dec.decode(new Uint8Array(buf, p + 46, nl)); } catch (e) { fail('ZIP 파일명이 올바르지 않습니다.'); }
      if (flags & 1) fail('암호화된 파일은 가져올 수 없습니다.');
      if (name.charAt(name.length - 1) !== '/') {
        if (!name || name.charAt(0) === '/' || name.indexOf('\\') >= 0 || name.indexOf('\0') >= 0 ||
          /(^|\/)\.\.?(\/|$)/.test(name) || /^[A-Za-z]:/.test(name)) fail('ZIP 내부 경로가 올바르지 않습니다.');
        if (name.toLowerCase() in entries) fail('ZIP 항목이 중복되었습니다.');
        if (method !== 0 && method !== 8) fail('지원하지 않는 압축 방식입니다.');
        if (usize > LIM.entryUncompressed) fail('압축 해제 크기가 너무 큽니다.');
        if (method === 0 && csize !== usize) fail('ZIP 크기 정보가 올바르지 않습니다.');
        total += usize;
        if (total > LIM.totalUncompressed) fail('압축 해제 총 크기가 너무 큽니다.');
        entries[name.toLowerCase()] = { name: name, method: method, csize: csize, usize: usize, lho: lho };
      }
      p += 46 + nl + el + cl;
    }
    return entries;
  }

  function entryBytes(buf, ent, cdLimit) {
    var v = new DataView(buf);
    if (ent.lho + 30 > buf.byteLength || u32(v, ent.lho) !== 0x04034b50) fail('ZIP 로컬 헤더가 올바르지 않습니다.');
    var start = ent.lho + 30 + u16(v, ent.lho + 26) + u16(v, ent.lho + 28);
    if (start + ent.csize > buf.byteLength) fail('ZIP 데이터 범위가 올바르지 않습니다.');
    return new Uint8Array(buf, start, ent.csize);
  }

  async function readEntryText(buf, ent) {
    var raw = entryBytes(buf, ent), out;
    if (ent.method === 0) {
      out = raw;
    } else {
      if (typeof DecompressionStream !== 'function') fail('이 브라우저는 XLSX 압축 해제를 지원하지 않습니다. 최신 Chrome을 사용하세요.');
      var rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      var chunks = [], got = 0;
      try {
        for (;;) {
          var r = await rd.read();
          if (r.done) break;
          got += r.value.byteLength;
          if (got > ent.usize || got > LIM.entryUncompressed) {
            try { await rd.cancel(); } catch (e) {}
            fail('압축 해제 크기가 선언값을 초과했습니다(ZIP bomb 의심).');
          }
          chunks.push(r.value);
        }
      } catch (e) {
        if (e && e.name === 'XlsxError') throw e;
        fail('XLSX 압축 데이터가 손상되었습니다.');
      }
      if (got !== ent.usize) fail('ZIP 크기 정보가 일치하지 않습니다.');
      out = new Uint8Array(got);
      var o = 0;
      chunks.forEach(function (c) { out.set(c, o); o += c.byteLength; });
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(out); }
    catch (e) { fail('XML 인코딩이 올바르지 않습니다.'); }
  }

  function parseXml(text) {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('허용되지 않는 XML 구조입니다.');
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (!doc || !doc.documentElement || doc.getElementsByTagName('parsererror').length) fail('XML을 해석할 수 없습니다.');
    return doc;
  }
  function kids(el, name) {
    var r = [], c = el.firstElementChild;
    for (; c; c = c.nextElementSibling) if (c.localName === name) r.push(c);
    return r;
  }
  function kid(el, name) { return kids(el, name)[0] || null; }
  function attrNs(el, local) {
    for (var i = 0; i < el.attributes.length; i++) if (el.attributes[i].localName === local && el.attributes[i].prefix) return el.attributes[i].value;
    return null;
  }
  // concatenated text of <t> in <si>/<is>, including rich runs <r><t>, excluding phonetic <rPh>.
  function richText(el) {
    var s = '', c = el.firstElementChild;
    for (; c; c = c.nextElementSibling) {
      if (c.localName === 't') s += c.textContent;
      else if (c.localName === 'r') { var t = kid(c, 't'); if (t) s += t.textContent; }
    }
    return s;
  }

  function colIndex(ref) {
    var m = /^([A-Za-z]+)(\d+)$/.exec(ref || '');
    if (!m) return null;
    var c = 0, L = m[1].toUpperCase();
    for (var i = 0; i < L.length; i++) c = c * 26 + L.charCodeAt(i) - 64;
    return { col: c - 1, row: parseInt(m[2], 10) - 1 };
  }

  function resolveTarget(t) {
    t = String(t || '');
    var parts = (t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t).split('/'), st = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '..') { if (!st.length) fail('시트 경로가 올바르지 않습니다.'); st.pop(); }
      else if (parts[i] !== '.' && parts[i] !== '') st.push(parts[i]);
    }
    return st.join('/');
  }

  function csvField(s) {
    return /[",\r\n]|^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  async function toCsv(file) {
    if (!file || typeof file.arrayBuffer !== 'function') fail('파일이 올바르지 않습니다.');
    var fname = String(file.name || '');
    if (!/\.xlsx$/i.test(fname)) fail('.xlsx 파일만 가져올 수 있습니다. (.xls, .xlsm 불가)');
    if (file.size > LIM.fileBytes) fail('파일이 5MB를 초과합니다.');
    if (file.size < 22) fail('XLSX 파일이 올바르지 않습니다.');
    var buf = await file.arrayBuffer();
    if (buf.byteLength > LIM.fileBytes) fail('파일이 5MB를 초과합니다.');
    var ents = readDirectory(buf), k;
    for (k in ents) {
      if (/(^|\/)vbaproject\.bin$/.test(k) || /^xl\/externallinks\//.test(k) || /^xl\/embeddings\//.test(k) ||
        /^xl\/activex\//.test(k) || /^xl\/macrosheets\//.test(k) || /^xl\/dialogsheets\//.test(k)) {
        fail('매크로·외부 링크·임베디드 개체가 포함된 파일은 가져올 수 없습니다.');
      }
    }
    function need(n) { var e = ents[n]; if (!e) fail('XLSX 필수 구성요소가 없습니다: ' + n); return e; }
    var ct = ents['[content_types].xml'];
    if (!ct) fail('XLSX 필수 구성요소가 없습니다.');
    var ctText = await readEntryText(buf, ct);
    if (/macroEnabled|vbaProject/i.test(ctText)) fail('매크로 포함 파일은 가져올 수 없습니다.');

    var wb = parseXml(await readEntryText(buf, need('xl/workbook.xml'))).documentElement;
    if (kid(wb, 'externalReferences')) fail('외부 참조가 포함된 파일은 가져올 수 없습니다.');
    var sheetsEl = kid(wb, 'sheets');
    if (!sheetsEl) fail('시트가 없습니다.');
    var rels = parseXml(await readEntryText(buf, need('xl/_rels/workbook.xml.rels'))).documentElement, relMap = {}, ri = kids(rels, 'Relationship');
    ri.forEach(function (r) {
      if ((r.getAttribute('TargetMode') || '').toLowerCase() === 'external') fail('외부 참조가 포함된 파일은 가져올 수 없습니다.');
      relMap[r.getAttribute('Id')] = r.getAttribute('Target');
    });
    var first = kids(sheetsEl, 'sheet').filter(function (s) {
      var st = (s.getAttribute('state') || 'visible').toLowerCase();
      return st === 'visible';
    })[0];
    if (!first) fail('표시된 시트가 없습니다.');
    var rid = attrNs(first, 'id');
    if (!rid || !relMap[rid]) fail('시트 연결 정보를 찾을 수 없습니다.');
    var sheetEnt = ents[resolveTarget(relMap[rid]).toLowerCase()];
    if (!sheetEnt) fail('시트 파일을 찾을 수 없습니다.');

    var shared = [];
    var ssEnt = ents['xl/sharedstrings.xml'];
    if (ssEnt) {
      var sis = kids(parseXml(await readEntryText(buf, ssEnt)).documentElement, 'si');
      if (sis.length > LIM.sharedStrings) fail('공유 문자열이 너무 많습니다.');
      shared = sis.map(richText);
    }

    var sd = kid(parseXml(await readEntryText(buf, sheetEnt)).documentElement, 'sheetData');
    var grid = [], maxCol = 0, seqRow = 0;
    if (sd) kids(sd, 'row').forEach(function (row) {
      var ri2 = row.getAttribute('r') ? parseInt(row.getAttribute('r'), 10) - 1 : seqRow;
      if (!(ri2 >= 0)) fail('행 번호가 올바르지 않습니다.');
      seqRow = ri2 + 1;
      var seqCol = 0, vals = null;
      kids(row, 'c').forEach(function (c) {
        var pos = colIndex(c.getAttribute('r')), ci = pos ? pos.col : seqCol;
        seqCol = ci + 1;
        if (ci >= LIM.cols) {
          // ignore only if empty; otherwise reject
          if (kid(c, 'f') || (!kid(c, 'v') && !kid(c, 'is'))) return;
          fail('열이 ' + LIM.cols + '개를 초과합니다.');
        }
        if (kid(c, 'f')) return; // never trust formulas or cached results
        var t = c.getAttribute('t') || 'n', v = kid(c, 'v'), val = '';
        if (t === 'inlineStr') { var is = kid(c, 'is'); val = is ? richText(is) : ''; }
        else if (!v) val = '';
        else if (t === 's') {
          var idx = parseInt(v.textContent, 10);
          if (!(idx >= 0 && idx < shared.length)) fail('공유 문자열 참조가 올바르지 않습니다.');
          val = shared[idx];
        } else if (t === 'b') val = v.textContent.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'e') val = '';
        else if (t === 'str') val = '';
        else val = v.textContent.trim();
        if (val === '') return;
        if (val.length > LIM.cellChars) fail('셀 내용이 너무 깁니다.');
        if (ri2 >= LIM.rows) fail('행이 ' + LIM.rows + '개를 초과합니다.');
        if (!vals) vals = [];
        vals[ci] = val;
        if (ci + 1 > maxCol) maxCol = ci + 1;
      });
      if (vals) grid[ri2] = vals;
    });

    var lines = [], last = grid.length;
    for (var r = 0; r < last; r++) {
      var rowv = grid[r] || [], cells = [];
      for (var c = 0; c < maxCol; c++) cells.push(csvField(rowv[c] || ''));
      lines.push(cells.join(','));
    }
    return lines.join('\r\n') + (lines.length ? '\r\n' : '');
  }

  root.CustomerDBXlsx = Object.freeze({
    toCsv: toCsv,
    limits: Object.freeze(Object.assign({}, LIM)),
    note: '첫 번째 표시된 시트만 가져오며 나머지 탭과 수식 셀은 무시됩니다.'
  });
})(typeof window !== 'undefined' ? window : globalThis);
