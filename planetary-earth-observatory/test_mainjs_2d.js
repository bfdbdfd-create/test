/* Hauptanwendungs-Test (Node): main.js mit Mini-DOM/THREE-Stub ausführen und prüfen:
   - init() läuft ohne Laufzeitfehler durch (Renderer, Szene, Kamera)
   - window.__earthScene-API (Extras, earthRadius, latLonToTarget, Modul-Registry)
   - UI-Verdrahtung: Slider-Labels, Rotate-Button, Viewmode/Quality-Wechsel
   - animate() läuft einmal ohne Fehler; uTime wird gesetzt
   Hinweis: Der alte Cutaway-Check (uCut/uCutOn-Clipping in main.js) entfällt, da der
   Querschnitt als eigenständiges Modul in cutaway.js (uCutX, Weltraum-Discard) lebt
   und dort separat abgedeckt ist.
   Aufruf: node test_mainjs_2d.js  (Exit 0 = bestanden) */
var fs = require('fs');
var assert = require('assert');

var listeners = {};
function makeEl(id) {
  return {
    id: id, value: '0', checked: true, textContent: '', innerHTML: '',
    style: { setProperty: function () {}, opacity: '1', width: '0%' },
    classList: { toggle: function () {}, add: function () {}, remove: function () {} },
    addEventListener: function (t, f) { (listeners[id + ':' + t] = listeners[id + ':' + t] || []).push(f); },
    dispatchEvent: function (ev) { (listeners[id + ':' + ev.type] || []).forEach(function (f) { f(ev); }); },
    appendChild: function () {}, remove: function () {},
    getBoundingClientRect: function () { return { left: 0, top: 0, width: 800, height: 600 }; },
    getContext: function () {
      return {
        font: '', textAlign: '', textBaseline: '', shadowColor: '', shadowBlur: 0, fillStyle: '',
        fillText: function () {}, beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {}, clearRect: function () {},
      };
    },
  };
}
var els = {};
global.window = global;
global.addEventListener = function () {}; // main.js nutzt window.addEventListener('resize', ...)
global.document = {
  readyState: 'complete',
  getElementById: function (id) { return els[id] || (els[id] = makeEl(id)); },
  createElement: function (tag) { return makeEl('<' + tag + '>'); },
  addEventListener: function () {},
};
global.performance = { now: function () { return Date.now(); } };
global.innerWidth = 1280; global.innerHeight = 720; global.devicePixelRatio = 1;
global.requestAnimationFrame = function () { return 0; }; // kein Animationsloop
global.setInterval = function () { return 0; };
global.clearInterval = function () {};
global.setTimeout = function () { return 0; };

/* ---- THREE-Stub ---- */
function V3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
V3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
V3.prototype.normalize = function () { return this; };
V3.prototype.multiplyScalar = function () { return this; };
V3.prototype.setScalar = function () { return this; };
V3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
V3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
V3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
V3.prototype.lerp = function () { return this; };
V3.prototype.dot = function () { return 1; };
V3.prototype.distanceTo = function () { return 1; };
V3.prototype.clone = function () { return new V3(this.x, this.y, this.z); };

function obj3d() {
  return {
    position: new V3(), rotation: new V3(), scale: new V3(),
    add: function () {}, remove: function () {}, lookAt: function () {},
    updateProjectionMatrix: function () {},
  };
}

var THREE_STUB = {
  WebGLRenderer: function () {
    this.setSize = function () {}; this.setPixelRatio = function () {};
    this.render = function () {};
    this.domElement = makeEl('canvas');
    this.capabilities = { getMaxAnisotropy: function () { return 16; } };
    this.localClippingEnabled = false;
    this.addEventListener = function () {}; this.removeEventListener = function () {};
  },
  Scene: function () { var o = obj3d(); return o; },
  PerspectiveCamera: function () { var o = obj3d(); o.aspect = 1; o.updateProjectionMatrix = function () {}; return o; },
  OrbitControls: function () {
    return Object.assign(obj3d(), {
      update: function () {}, target: new V3(), enableDamping: true,
      dampingFactor: 0, minDistance: 0, maxDistance: 0, enablePan: true,
      addEventListener: function () {}, removeEventListener: function () {},
    });
  },
  Vector3: V3,
  Vector2: function (x, y) {
    this.x = x || 0; this.y = y || 0;
    this.set = function (a, b) { this.x = a; this.y = b; return this; };
    this.copy = function (v) { this.x = v.x; this.y = v.y; return this; };
    this.clone = function () { return new THREE_STUB.Vector2(this.x, this.y); };
  },
  SphereGeometry: function () { return { dispose: function () {} }; },
  BufferGeometry: function () { this.setAttribute = function () {}; },
  BufferAttribute: function (arr) { this.array = arr; },
  Points: function () { return obj3d(); }, PointsMaterial: function () {},
  Group: function () { return obj3d(); },
  Clock: function () { this.getDelta = function () { return 0.016; }; },
  MathUtils: {
    degToRad: function (d) { return d * Math.PI / 180; },
    lerp: function (a, b, t) { return a + (b - a) * t; },
    clamp: function (v, a, b) { return Math.max(a, Math.min(b, v)); },
  },
  ShaderMaterial: function (opts) {
    var uni = opts.uniforms || {};
    Object.keys(uni).forEach(function (k) {
      var v = uni[k] && uni[k].value;
      if (v && typeof v === 'object' && typeof v.set !== 'function') {
        v.set = function () { return this; };
      }
    });
    this.uniforms = uni;
    this.side = opts.side; this.transparent = opts.transparent;
  },
  Mesh: function () { return obj3d(); },
  MeshBasicMaterial: function () {}, MeshStandardMaterial: function () {},
  CanvasTexture: function () {}, SpriteMaterial: function () {}, Sprite: function () { return obj3d(); },
  ArrowHelper: function () { return { setDirection: function () {}, setLength: function () {} }; },
  TextureLoader: function () {
    return { setCrossOrigin: function () {}, setPath: function () {}, load: function () { /* asynchron, Callback bewusst nie */ } };
  },
  Raycaster: function () { return { setFromCamera: function () {}, intersectObject: function () { return []; } }; },
  Plane: function (normal, constant) { this.normal = normal; this.constant = constant; },
};
THREE_STUB.OrbitControls = THREE_STUB.OrbitControls;

// Proxy: jede nicht explizit gestubte THREE.Klasse (groß geschrieben) wird ein
// generisches Konstrukt — hält den Stub aktuell, wenn main.js wächst.
global.THREE = new Proxy(THREE_STUB, {
  get: function (t, p) {
    if (p in t) return t[p];
    if (typeof p === 'string' && /^[A-Z]/.test(p)) {
      t[p] = function () { return obj3d(); };
      return t[p];
    }
    return undefined; // Konstanten wie AdditiveBlending, SRGBColorSpace ...
  },
});
global.PlateData = { PLATES: [] };
global.PlateView = null; // plates3d.js nicht geladen -> Fallbackpfad

/* ---- main.js im Funktions-Scope laden; Interne via Epilog exponieren ---- */
var main = fs.readFileSync('main.js', 'utf8');
var epilog = [
  ';globalThis.__main = {',
  '  get renderer(){ return renderer; }, get scene(){ return scene; },',
  '  get camera(){ return camera; }, get controls(){ return controls; },',
  '  get earth(){ return earth; }, get clouds(){ return clouds; },',
  '  get earthMat(){ return earthMat; }, get cloudMat(){ return cloudMat; },',
  '  get state(){ return state; }, get animate(){ return animate; },',
  '};',
].join('\n');
new Function(main + epilog)();

var M = globalThis.__main;

/* ---- Assertions ---- */
assert.ok(M.renderer, 'renderer initialisiert');
assert.ok(M.scene, 'scene initialisiert');
assert.ok(M.camera, 'camera initialisiert');
assert.ok(M.earth, 'earth initialisiert');
assert.ok(M.earthMat && M.earthMat.uniforms, 'earthMat mit Uniforms');
assert.ok(M.cloudMat && M.cloudMat.uniforms, 'cloudMat mit Uniforms');

/* __earthScene-API */
var es = global.__earthScene;
assert.ok(es, 'window.__earthScene gesetzt');
assert.strictEqual(es, M.scene, '__earthScene === scene');
assert.ok(es.earth && es.camera && es.renderer, '__earthScene enthält earth/camera/renderer');
assert.strictEqual(es.earthRadius, 1.0, 'earthRadius korrekt');
assert.strictEqual(typeof es.registerModule, 'function', 'registerModule vorhanden');
assert.strictEqual(typeof es.removeModule, 'function', 'removeModule vorhanden');
assert.strictEqual(typeof es.latLonToTarget, 'function', 'latLonToTarget vorhanden');
var v = es.latLonToTarget(0, 0);
assert.ok(Math.abs(v.x - 1) < 1e-9 && Math.abs(v.y) < 1e-9 && Math.abs(v.z) < 1e-9, 'latLonToTarget(0,0) ~ (1,0,0)');

/* Modul-Registry: registrieren, Duplikat ignorieren, entfernen */
var inits = 0, disposes = 0;
assert.strictEqual(es.registerModule('t2d', function () { inits++; }, function () { disposes++; }), true, 'erstes registerModule ok');
es.registerModule('t2d', function () { inits++; }, function () { disposes++; }); // Duplikat
assert.strictEqual(es.removeModule('t2d'), true, 'removeModule ok');
assert.strictEqual(inits, 1, 'init genau einmal (Duplikat ignoriert)');
assert.strictEqual(disposes, 1, 'dispose genau einmal');

/* UI-Verdrahtung */
els['sunlon'].value = '30';
els['sunlon'].dispatchEvent({ type: 'input' });
assert.ok((els['v-sunlon'].textContent || '').indexOf('°') >= 0, 'Slider-Label v-sunlon aktualisiert');

var auto0 = M.state.autoRotate;
els['btn-rotate'].dispatchEvent({ type: 'click' });
assert.notStrictEqual(M.state.autoRotate, auto0, 'btn-rotate toggelt autoRotate');

els['viewmode'].value = '2';
els['viewmode'].dispatchEvent({ type: 'change' }); // darf nicht werfen
els['quality'].value = 'high';
els['quality'].dispatchEvent({ type: 'change' }); // darf nicht werfen

/* animate(): ein Frame ohne Fehler, uTime gesetzt */
var t0 = M.earthMat.uniforms.uTime.value;
M.animate();
assert.ok(M.earthMat.uniforms.uTime.value >= t0, 'uTime wird animiert');

console.log('OK: main.js initialisiert, __earthScene-API und UI-Verdrahtung funktionieren.');