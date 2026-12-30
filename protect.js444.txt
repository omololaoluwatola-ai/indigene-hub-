// INDIGENE protect: stops long-press copy, text selection, right-click menu,
// drag-saving images and common copy/save/print shortcuts.
// Link it once per page, as high up as you can:  <script src="/protect.js"></script>
// Typing boxes (email, password, search, admin forms) still work normally.
(function () {
  var css = document.createElement('style');
  css.textContent =
    'html,body,body *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;}' +
    'input,textarea,select,[contenteditable="true"],[contenteditable="true"] *{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default;}' +
    'img,svg,canvas,video{-webkit-user-drag:none;user-drag:none;}' +
    '@media print{body{display:none!important}}';
  (document.head || document.documentElement).appendChild(css);

  function typing(t) {
    return t && t.closest && t.closest('input,textarea,select,[contenteditable="true"]');
  }
  function block(e) { if (!typing(e.target)) e.preventDefault(); }

  ['contextmenu', 'copy', 'cut', 'dragstart', 'selectstart'].forEach(function (n) {
    document.addEventListener(n, block, true);
  });

  document.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase(), c = e.ctrlKey || e.metaKey;
    if (k === 'f12' || (c && e.shiftKey && ['i', 'j', 'c'].indexOf(k) > -1) || (c && ['u', 's', 'p'].indexOf(k) > -1) ||
        (c && !typing(e.target) && ['c', 'x', 'a'].indexOf(k) > -1)) {
      e.preventDefault();
    }
  }, true);
})();

// Loads the keyboard shortcuts + back-button handling (nav-keys.js) on every page that uses protect.js.
(function () {
  if (window.__ixNavLoading) return; window.__ixNavLoading = true;
  var s = document.createElement('script'); s.src = '/nav-keys.js'; s.defer = true;
  (document.head || document.documentElement).appendChild(s);
})();

// History tab deep link: a CBT opened with ?practice=1.2,3.all starts a timed run of just those sections.
// "1.2" = chapter 1, section 2. "3.all" = the whole of chapter 3. It never touches saved history.
(function () {
  var m = /[?&]practice=([^&#]*)/.exec(location.search);
  if (!m) return;
  document.addEventListener('DOMContentLoaded', function () {
    try {
      if (typeof SUBS === 'undefined' || typeof startFromMenu !== 'function') return;   // not a CBT page
      var ids = [], open = [];
      decodeURIComponent(m[1]).split(',').forEach(function (p) {
        var a = p.split('.'), t = TOPICS[a[0] - 1];
        if (!t) return;
        var subs = a[1] === 'all' ? t.subs : [t.subs[a[1] - 1]];
        subs.forEach(function (s) { if (s) { ids.push(s.id); open.push(t.ti); } });
      });
      // drop ?practice from the address, so a refresh does not start a second run
      var q = location.search.slice(1).split('&').filter(function (x) { return x.indexOf('practice=') !== 0; }).join('&');
      window.history.replaceState(window.history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
      if (!ids.length) return;
      runMode = 'session';
      selSet.clear(); ids.forEach(function (id) { selSet.add(id); });
      open.forEach(function (i) { openCh.add(i); });
      timerOn = true;   // timed for this visit; the student's saved timer choice is not changed
      renderMenu();
      if (loadRun()) {
        // never throw away an unfinished run without asking
        toast('Resume or discard your unfinished run first');
        var no = document.getElementById('rsN');
        if (no) { var old = no.onclick; no.onclick = function () { old(); startFromMenu(); }; }
        return;
      }
      startFromMenu();
    } catch (e) {}
  });
})();
