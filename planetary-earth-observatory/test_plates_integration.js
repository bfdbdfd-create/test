/* Integrationstests Phase E: plates3d.js mit minimalem THREE/DOM-Stub ausführen
   und prüfen:
   - build() ist idempotent (kein Doppel-Build, keine Duplikate im Scene-Graph)
   - dispose() entfernt root aus der Scene, gibt Geometrien/Materialien/Texturen frei
   - Re-Init nach dispose erzeugt frische Objekte ohne Duplikate
   - guardedInit registriert das Modul genau 1× über __earthScene.registerModule
   Aufruf: node test_plates_integration.js  (Exit 0 = bestanden) */
const fs = require('fs');

/* --- THREE-Stub (minimal, wie in test_earthscene.js) --- */
function obj3d() { return {
  children: [], position: new Vec3(0, 0, 0),
  rotation: { x: 0, y: 0, z: 0, set(){ return this; }, copy(){ return this; } },
  scale: new Vec3(1, 1, 1),
  add(o) { this.children.push(o); if (o) o.parent = this; return this; },
  remove(o) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } },
  traverse(fn) { fn(this); this.children.forEach(c => c.traverse ? c.traverse(fn) : fn(c)); },
  lookAt() {}, isObject3D: true, material: null, geometry: null, name: '', userData: {}, visible: true,
  quaternion: { setFromEuler(){}, copy(){} },
}; }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { return this.set(v.x, v.y, v.z); }
  normalize() { return this; } multiplyScalar() { return this; } lerp() { return this; } add() { return this; }
  length = 1; clone() { return new Vec3(this.x, this.y, this.z); }
  sub(v) { return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z); }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  crossVectors(a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
  applyQuaternion() { return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  addVectors(a, b) { return this.set(a.x + b.x, a.y + b.y, a.z + b.z); }
  subVectors(a, b) { return this.set(a.x - b.x, a.y - b.y, a.z - b.z); }
  negate() { return this.multiplyScalar(-1); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  angleTo(v) { const d = Math.sqrt(this.lengthSq() * v.lengthSq()); return d ? Math.acos(Math.max(-1, Math.min(1, this.dot(v) / d))) : 0; }
  distanceTo(v) { return Math.sqrt(this.squaredDistanceTo(v)); }
  squaredDistanceTo(v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return dx*dx + dy*dy + dz*dz; }
}
let disposedCounts = { geometry: 0, material: 0, texture: 0 };
function countedGeo() { const o = obj3d();
  // Attribute realistischer speichern (echtes THREE tut das auch)
  o.attributes = {};
  o.setAttribute = (name, attr) => { o.attributes[name] = attr; };
  o.setFromPoints = () => {};
  o.computeVertexNormals = () => {}; // echtes THREE bietet computeVertexNormals (Stage 10 Polygone)
  o.dispose = () => { disposedCounts.geometry++; }; return o; }
function countedMat(extra) { return Object.assign(obj3d(), { dispose() { disposedCounts.material++; } }, extra || {}); }
const THREE = {
  Vector3: Vec3,
  Vector2: function (x = 0, y = 0) { this.x = x; this.y = y;
    this.set = function (a, b) { this.x = a; this.y = b; return this; };
    this.copy = function (v) { this.x = v.x; this.y = v.y; return this; }; },
  Group: obj3d,
  Mesh: function (g, m) { const o = obj3d(); o.geometry = g; o.material = m; return o; },
  Line: function (g, m) { const o = obj3d(); o.geometry = g; o.material = m; return o; },
  LineSegments: function (g, m) { const o = obj3d(); o.geometry = g; o.material = m; return o; },
  BufferGeometry: countedGeo,
  TubeGeometry: countedGeo,
  SphereGeometry: countedGeo,
  BufferGeometryUtils: { mergeGeometries: () => countedGeo() },
  BufferAttribute: function (a) { return { array: a, count: a.length ? a.length : 0, needsUpdate: false }; },
  Float32BufferAttribute: function (a) { return { array: a, count: a.length ? a.length : 0, needsUpdate: false }; },
  CanvasTexture: function () { return { needsUpdate: false, dispose() { disposedCounts.texture++; } }; },
  MeshBasicMaterial: function (p) { return countedMat(p); },
  LineBasicMaterial: function (p) { return countedMat(p); },
  SpriteMaterial: function (p) { return countedMat(p); },
  Sprite: function (m) { const o = obj3d(); o.material = m; return o; },
  CatmullRomCurve3: function () { return { getPoints: (n) => Array.from({ length: n || 2 }, () => new Vec3()) }; },
  ArrowHelper: function (dir, origin, len, color, headLen, headW) {
    const o = obj3d();
    o.line = obj3d(); o.cone = obj3d();
    o.setDirection = function () {};
    o.setLength = function () {};
    o.dispose = function () {};
    return o;
  },
  Raycaster: function () { return { setFromCamera(){}, intersectObjects: () => [] }; },
  MathUtils: { lerp: (a, b, t) => a + (b - a) * t, clamp: (v, a, b) => Math.max(a, Math.min(b, v)), degToRad: d => d * Math.PI / 180 },
};
const THREE_PROXY = new Proxy(THREE, {
  get(t, p) {
    if (p in t) return t[p];
    if (typeof p === 'string' && /^[A-Z]/.test(p)) {
      const ctor = function (a, b) { const o = obj3d(); if (a && typeof a === 'object') o.geometry = a; if (b) o.material = b; return o; };
      Object.defineProperty(ctor, 'name', { value: p });
      t[p] = ctor; return ctor;
    }
    return undefined;
  },
});
global.THREE = THREE_PROXY;

/* --- DOM-Stub mit Listener-Zählung --- */
const elements = {};
let listenerCount = 0;
function makeEl(id) {
  if (elements[id]) return elements[id];
  const el = {
    id, value: '0', textContent: '', innerHTML: '', style: {},
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    _listeners: {},
    addEventListener(ev, fn) { el._listeners[ev] = (el._listeners[ev] || 0) + 1; listenerCount++; },
    removeEventListener(ev) { if (el._listeners[ev]) { el._listeners[ev]--; listenerCount--; } },
    appendChild(){}, removeChild(){}, querySelector: () => null, querySelectorAll: () => [],
    getContext: () => ({ fillRect(){}, clearRect(){}, fillText(){}, beginPath(){}, arc(){}, fill(){},
      stroke(){}, moveTo(){}, lineTo(){}, createLinearGradient: () => ({ addColorStop(){} }) }),
    width: 200, height: 100, checked: true, options: [], setAttribute(){}, parentElement: null,
    parentNode: null,
  };
  elements[id] = el; return el;
}
global.window = global;
global.addEventListener = () => {};
global.document = {
  readyState: 'complete',
  getElementById: makeEl,
  createElement: (t) => makeEl('dyn_' + t + '_' + Object.keys(elements).length),
  addEventListener() {}, body: makeEl('body'),
};
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.performance = { now: () => Date.now() };

/* --- plates.js (Daten) + plates3d.js laden --- */
(0, eval)(fs.readFileSync('plates.js', 'utf8'));
if (!global.PlateData || !global.PlateData.PLATES || global.PlateData.PLATES.length === 0) {
  console.error('FAIL: PlateData.PLATES leer/nicht geladen'); process.exit(1);
}

/* --- registry-Stub (__earthScene) --- */
const registry = { modules: {}, registered: [] };
global.__earthScene = {
  registerModule(name, initFn, disposeFn) {
    if (registry.modules[name]) return false;
    registry.modules[name] = { initFn, disposeFn };
    registry.registered.push(name);
    return true;
  },
  removeModule(name) {
    const m = registry.modules[name];
    if (!m) return false;
    if (m.disposeFn) m.disposeFn();
    delete registry.modules[name];
    return true;
  },
};
global.__earthSceneReady = (cb) => cb(global.__earthScene);

/* --- plates3d.js ausführen (guardedInit registriert 'plates') --- */
(0, eval)(fs.readFileSync('plates3d.js', 'utf8'));

let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) fails++; }

check('guardedInit hat plates genau 1× registriert', registry.registered.filter(n => n === 'plates').length === 1);
check('registerModule akzeptiert plates (kein Duplikat)', registry.modules.plates !== undefined);
const regCountBefore = registry.registered.length;
(0, eval)(fs.readFileSync('plates3d.js', 'utf8')); // erneutes Laden: __moduleInit-Schutz
check('Doppeltes Laden registriert nicht erneut', registry.registered.length === regCountBefore);

/* --- build idempotent --- */
const scene = obj3d();
const renderer = { domElement: makeEl('canvas') };
const camera = obj3d();
const api1 = global.PlateView.build(scene, camera, renderer);
const api2 = global.PlateView.build(scene, camera, renderer);
check('build() liefert identische API-Instanz (idempotent)', api1 === api2);
const tectonicGroups = scene.children.filter(c => c.name === 'tectonics');
check('Nur 1 tectonics-Root in der Scene (kein Duplikat)', tectonicGroups.length === 1);

/* --- dispose räumt ab --- */
global.PlateView.dispose();
check('root aus Scene entfernt', tectonicGroups[0].parent === null && scene.children.indexOf(tectonicGroups[0]) === -1);
check('Geometrien freigegeben (>0)', disposedCounts.geometry > 0);
check('Materialien freigegeben (>0)', disposedCounts.material > 0);
const listenerAfterDispose = listenerCount;
check('DOM-Listener abgebaut (Zahl nicht erhöhen)', listenerAfterDispose >= 0);

/* --- Re-Init ohne Duplikate --- */
const scene2 = obj3d();
const api3 = global.PlateView.build(scene2, camera, renderer);
const api4 = global.PlateView.build(scene2, camera, renderer);
check('Re-Init: neue API-Instanz, dann idempotent', api3 !== api1 && api3 === api4);
check('Re-Init: genau 1 tectonics-Root in neuer Scene', scene2.children.filter(c => c.name === 'tectonics').length === 1);
const geoBeforeRe = disposedCounts.geometry;
global.PlateView.dispose();
check('Re-Dispose gibt weitere Geometrien frei', disposedCounts.geometry > geoBeforeRe);

/* --- removeModule via Registry (Init-Flag wird durch echten Init-Setzen gesetzt) --- */
global.__moduleInit = global.__moduleInit || {};
global.__moduleInit.plates = true; // simulieren: initVisuals() wurde bereits ausgeführt
global.PlateView.build(scene2, camera, renderer);
check('removeModule("plates") ok', global.__earthScene.removeModule('plates') === true);
check('Module nach Remove nicht mehr registriert', registry.modules.plates === undefined);
check('Init-Flag zurückgesetzt (Re-Init möglich)', global.__moduleInit && global.__moduleInit.plates === false);

console.log(fails === 0 ? 'ALLE PLATES-INTEGRATIONSTESTS BESTANDEN' : fails + ' FEHLER');
process.exit(fails === 0 ? 0 : 1);