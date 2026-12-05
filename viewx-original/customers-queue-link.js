(function () {
  // Point every seller's link to the unified lead DB, keeping the active seller.
  var el = document.getElementById('leadDbLink'); if (!el) return;
  var s = ''; try { s = (new URLSearchParams(location.search).get('seller') || '').trim().toLowerCase(); } catch (e) {}
  if (s === 'viewx' || s === 'clipper') el.setAttribute('href', './lead-db.html?seller=' + encodeURIComponent(s));
})();
(function () {
  // ViewX only: align header with home navigation. Other sellers keep the old header.
  var s = ''; try { s = (new URLSearchParams(location.search).get('seller') || '').trim().toLowerCase(); } catch (e) {}
  if (s !== 'viewx') return;
  var m = document.getElementById('vxMenu'), more = document.getElementById('vxMore'), b = document.getElementById('vxBack'), q = document.getElementById('leadDbLink');
  if (m) m.hidden = false; if (more) more.hidden = false;
  if (q) q.hidden = true;
  if (b) { b.setAttribute('href', './index.html?seller=viewx'); b.textContent = ''; var i = document.createElement('img'); i.src = './assets/icon.svg'; i.alt = ''; i.width = 22; i.height = 22; var t = document.createElement('span'); t.textContent = ' ← 홈'; b.appendChild(i); b.appendChild(t); b.classList.add('vx-home'); }
})();
