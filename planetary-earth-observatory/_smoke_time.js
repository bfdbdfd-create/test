/* Smoke-Test Etappe 4 Punkt 11: time.js im Node-Kontext mit minimalem DOM-Stub.
   Prueft: guardedInit laeuft, initVisuals baut UI inkl. Timeline-Marks,
   Event-Sprung-Tween (echte CineEngine-Engine) und 'time:event'-Bus. */
var CE = require('./cine_engine.js');
global.CineEngine = CE;

/* --- minimales DOM-Stub (time.js-Bedarf: getElementById('panel'),
       createElement, querySelector auf ID-Klassen-Selektoren) --- */
function mkEl(tag) {
  var el = {
    tagName: (tag || 'div').toUpperCase(),
    children: [], parent: null, style: {}, dataset: {},
    _cls: [], _html: '', textContent: '', title: '',
    value: 0, checked: true, disabled: false, _listeners: {}
  };
  el.appendChild = function (c) { c.parent = el; el.children.push(c); return c; };
  el.removeChild = function (c) { var i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); return c; };
  el.setAttribute = function () {};
  el.getAttribute = function () { return null; };
  el.addEventListener = function (t, fn) { (el._listeners[t] = el._listeners[t] || []).push(fn); };
  el.removeEventListener = function () {};
  el.click = function () { (el._listeners.click || []).forEach(function (fn) { fn({ target: el }); }); };
  el.querySelectorAll = function (sel) { return findAll(el, sel); };
  el.querySelector = function (sel) { return findAll(el, sel)[0] || null; };
  Object.defineProperty(el, 'className', {
    get: function () { return el._cls.join(' '); },
    set: function (v) { el._cls = String(v).split(/\s+/).filter(Boolean); }
  });
  /* innerHTML-Setter: ID-Elemente (timepos, v-time, btn-play, btn-reset,
     time-event, time-widths) als echte Kinder anlegen */
  Object.defineProperty(el, 'innerHTML', {
    get: function () { return el._html; },
    set: function (v) {
      el._html = v;
      var re = /id="([\w-]+)"/g, m;
      while ((m = re.exec(v))) {
        var e = mkEl(m[1].indexOf('btn') === 0 ? 'button' : 'div');
        e.id = m[1];
        el.appendChild(e);
      }
    }
  });
  return el;
}
function findAll(root, sel) {
  var out = [];
  var idm = sel.match(/^#([\w-]+)$/);
  var clsm = sel.match(/^\.([\w-]+)$/);
  (function walk(el) {
    el.children.forEach(function (c) {
      if (idm && c.id === idm[1]) out.push(c);
      else if (clsm && c._cls.indexOf(clsm[1]) >= 0) out.push(c);
      walk(c);
    });
  })(root);
  return out;
}
var panel = mkEl('div'); panel.id = 'panel';
var doc = {
  readyState: 'complete',
  body: panel,
  createElement: mkEl,
  getElementById: function (id) { return id === 'panel' ? panel : null; },
  addEventListener: function () {}
};
global.document = doc;
global.window = global;

/* --- Modul laden --- */
var TS;
try { TS = require('./time.js'); } catch (e) { console.log('require-Fehler:', e.stack); process.exit(1); }
console.log('time.js geladen');

/* --- Engine starten, damit Tweens ticken --- */
var frames = 0;
CE.start(function (dt) { frames++; });

/* --- UI-Check: Timeline mit Marks --- */
var tl = findAll(panel, '.cine-timeline')[0];
if (!tl) { console.log('FEHLER: .cine-timeline nicht im DOM'); process.exit(1); }
var marks = tl.querySelectorAll('.tl-mark');
console.log('Timeline OK, Marks:', marks.length);
if (!marks.length) { console.log('FEHLER: keine Timeline-Marks'); process.exit(1); }
var slider = panel.querySelector('#timepos');
if (!slider) { console.log('FEHLER: #timepos fehlt'); process.exit(1); }

/* --- Event-Sprung via Mark-Klick + Bus-Event --- */
var gotEvent = null;
CE.on('time:event', function (p) { gotEvent = p; });
marks[0].click();
console.log('Mark 0 geklickt (Tween gestartet)');

var t0 = Date.now();
(function loop() {
  CE.step(0.016);
  if (Date.now() - t0 < 2500) return setImmediate(loop);
  finish();
})();

function finish() {
  console.log('Engine-Steps:', frames);
  if (!gotEvent) { console.log('FEHLER: time:event nicht emittiert'); process.exit(1); }
  console.log('time:event OK:', JSON.stringify(gotEvent));
  console.log('TIME-SMOKE OK');
}