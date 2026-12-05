(function (root) {
  'use strict';
  var NOTE = '공개 공유본 · 운영 권한이 필요한 기능은 원본에서만 사용 가능';
  var q = ''; try { q = (new URL(root.location.href).searchParams.get('seller') || '').toLowerCase(); } catch (e) {}
  function fail(m) { var e = new Error(m); e.status = 0; return e; }
  var cache = null;
  async function getState() {
    if (q !== 'viewx') throw fail('공개 공유본은 뷰엑스 화면만 제공합니다.');
    if (cache) return cache;
    var r = await fetch('./viewx-state.json', { method: 'GET', cache: 'no-cache', credentials: 'same-origin' });
    if (!r.ok) throw fail('상태를 불러오지 못했습니다(HTTP ' + r.status + ').');
    cache = await r.json(); return cache;
  }
  async function action() { throw fail(NOTE); }
  function info() { return { mode: 'browser', profileId: 'viewx', profileLabel: '뷰엑스', profileExplicit: true, namespace: 'leadmesh-viewx', storage: null, ai: false, guidance: NOTE }; }
  async function nope() { throw fail(NOTE); }
  root.LeadmeshTransport = Object.freeze({ getState: getState, action: action, info: info, exportBackup: nope, importBackup: nope, resetLocal: nope });
})(typeof window !== 'undefined' ? window : globalThis);
