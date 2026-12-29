/* Vertragstest Phase B: main.js mit minimalem THREE/DOM-Stub ausführen und
   die window.__earthScene-API prüfen (Registrierung, Duplikat-Schutz,
   removeModule/dispose, latLonToTarget, Readiness-Callback).
   Aufruf: node test_earthscene.js  (Exit 0 = bestanden) */
const fs = require('fs');

/* --- THREE-Stub --- */
function obj3d() { return {
  children: [], position: { x: 0, y: 0, z: 0, set(){}, copy(){}, normalize(){}, multiplyScalar(){}, lerp(){}, length: 1 },
  rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1, set(){} },
  add(o) { this.children.push(o); return this; },
  remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); },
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
}
const THREE = {
  WebGLRenderer: function () { return { setPixelRatio(){}, setSize(){}, domElement: obj3d(),
    render(){}, capabilities: { getMaxAnisotropy: () => 16 }, info: { memory: {}, render: {} }, dispose(){},
    addEventListener(){}, removeEventListener(){} }; },
  Scene: function () { return obj3d(); },
  PerspectiveCamera: function () { const c = obj3d(); c.aspect = 1; c.updateProjectionMatrix = () => {}; return c; },
  OrbitControls: function () { return Object.assign(obj3d(), { update(){}, target: new Vec3(), enableDamping: true,
    dampingFactor: 0, minDistance: 0, maxDistance: 0, enablePan: true,
    addEventListener(){}, removeEventListener(){} }); },
  Vector3: Vec3,
  Vector2: function (x = 0, y = 0) {
    this.x = x; this.y = y;
    this.set = function (a, b) { this.x = a; this.y = b; return this; };
    this.copy = function (v) { this.x = v.x; this.y = v.y; return this; };
    this.clone = function () { return new THREE.Vector2(this.x, this.y); };
  },
  Group: obj3d, Mesh: function (g, m) { const o = obj3d(); o.geometry = g; o.material = m; return o; },
  Points: function (g, m) { const o = obj3d(); o.geometry = g; o.material = m; return o; },
  Clock: function () { return { getDelta: () => 0.016 }; },
  Color: function () { return { setHex(){}, setHSL(){}, getHexString: () => 'fff', r: 1, g: 1, b: 1,
    lerp(){}, offsetHSL(){}, multiplyScalar(){}, set() { return this; } }; },
  ShaderMaterial: function (p) { const o = obj3d(); Object.assign(o, p); o.uniforms = p.uniforms || {}; return o; },
  MeshBasicMaterial: function (p) { return Object.assign(obj3d(), p, { uniforms: {}, dispose(){} }); },
  MeshStandardMaterial: function (p) { return Object.assign(obj3d(), p, { uniforms: {}, dispose(){} }); },
  SphereGeometry: obj3d, IcosahedronGeometry: obj3d,
  BufferGeometry: function () { const o = obj3d(); o.setAttribute = () => {}; o.setFromPoints = () => {}; o.dispose = () => {}; return o; },
  BufferAttribute: function (a) { return { array: a, count: a.length ? a.length : 0, needsUpdate: false, setXYZ(){},
    getX: (i) => a[i * 3], getY: (i) => a[i * 3 + 1], getZ: (i) => a[i * 3 + 2] }; },
  Float32BufferAttribute: function () { return { array: [], count: 0, needsUpdate: false }; },
  CanvasTexture: function () { return { wrapS: 0, wrapT: 0, needsUpdate: false, anisotropy: 1, colorSpace: '', image: {}, dispose(){} }; },
  TextureLoader: function () { return { setCrossOrigin(){}, setPath(){}, load(url, ok) { /* Callback bewusst NICHT synchron: main.js erwartet asynchrones Verhalten (cloudMat erst nach earthMat initialisiert) */ } }; },
  RepeatWrapping: 1000, ClampToEdgeWrapping: 1001, SRGBColorSpace: 'srgb',
  DoubleSide: 2, AdditiveBlending: 2, FrontSide: 0, BackSide: 1,
  LinearFilter: 1006, LinearMipmapLinearFilter: 1008,
  Raycaster: function () { return { setFromCamera(){}, intersectObjects: () => [] }; },
  Sphere: function () { return { containsPoint: () => false }; },
  MathUtils: { lerp: (a, b, t) => a + (b - a) * t, clamp: (v, a, b) => Math.max(a, Math.min(b, v)), degToRad: d => d * Math.PI / 180 },
};
// Automatische Auffang-Factory: jede nicht explizit gestubte THREE.Klasse wird ein
// generisches obj3d-Konstrukt (verhindert "is not a constructor"-Fehler bei neuen Klassen).
const THREE_EXPLICIT = new Set(Object.keys(THREE));
const THREE_REAL = { Scene: true, PerspectiveCamera: true, WebGLRenderer: true, OrbitControls: true, Mesh: true, Points: true, ShaderMaterial: true, MeshBasicMaterial: true, MeshStandardMaterial: true };
const THREE_PROXY = new Proxy(THREE, {
  get(t, p) {
    if (p in t) return t[p];
    if (typeof p === 'string' && /^[A-Z]/.test(p)) {
      const ctor = function (a, b) { const o = obj3d(); if (a && typeof a === 'object') o.geometry = a; if (b) o.material = b; return o; };
      Object.defineProperty(ctor, 'name', { value: p });
      t[p] = ctor;
      return ctor;
    }
    return undefined;
  },
});
Object.defineProperty(global, 'THREE', { get: () => THREE_PROXY, set: () => {}, configurable: true });
global.THREE = THREE_PROXY;

/* --- DOM-Stub --- */
const elements = {};
function makeEl(id) {
  return elements[id] || (elements[id] = {
    id, value: '1', textContent: '', innerHTML: '', style: {},
    classList: { add(){}, remove(){}, toggle(){}, contains: () => false },
    addEventListener(){}, appendChild(){}, removeChild(){},
    getContext: () => ({ fillRect(){}, clearRect(){}, fillText(){}, beginPath(){}, arc(){}, fill(){},
      stroke(){}, moveTo(){}, lineTo(){}, createLinearGradient: () => ({ addColorStop(){} }) }),
    width: 200, height: 100, checked: true, options: [], setAttribute(){}, querySelector: () => null,
    parentElement: null,
  });
}
global.window = global;
global.addEventListener = () => {};
global.document = {
  readyState: 'complete',
  getElementById: makeEl,
  createElement: (t) => makeEl('dyn_' + t + '_' + Math.random()),
  addEventListener() {}, body: makeEl('body'),
};
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.performance = { now: () => Date.now() };
// THREE bleibt der Proxy (siehe oben) — nicht durch das Rohobjekt ersetzen!
global.PlateData = { PLATES: [] };
global.PlateView = null; // plates3d nicht geladen -> Fallbackpfad

/* --- main.js ausführen --- */
const code = fs.readFileSync('main.js', 'utf8');
try { (0, eval)(code); } catch (e) { console.error('MAIN.JS LAUFZEITFEHLER:', e.stack || e.message); process.exit(1); }

/* --- Vertragstests --- */
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) fails++; }
check('__earthScene gesetzt', !!window.__earthScene);
check('__earthScene ist THREE.Scene (isObject3D)', !!(window.__earthScene && window.__earthScene.isObject3D));
check('.camera vorhanden', !!window.__earthScene.camera);
check('.renderer vorhanden', !!window.__earthScene.renderer);
check('.earth vorhanden', !!window.__earthScene.earth);
check('.earthRadius === 1', window.__earthScene.earthRadius === 1);
check('.latLonToTarget(0,0) ~ (1,0,0)', (() => { const v = window.__earthScene.latLonToTarget(0, 0); return Math.abs(v.x - 1) < 1e-9 && Math.abs(v.y) < 1e-9 && Math.abs(v.z) < 1e-9; })());
check('.latLonToTarget(90,0) ~ (0,1,0)', (() => { const v = window.__earthScene.latLonToTarget(90, 0); return Math.abs(v.y - 1) < 1e-9; })());
check('registerModule neu ok', window.__earthScene.registerModule('t1', () => {}, () => {}) === true);
check('registerModule Duplikat abgelehnt', window.__earthScene.registerModule('t1', () => {}, () => {}) === false);
let disposed = false;
window.__earthScene.registerModule('t2', () => {}, () => { disposed = true; });
check('removeModule ok', window.__earthScene.removeModule('t2') === true);
check('disposeFn wurde aufgerufen', disposed === true);
check('removeModule Unbekanntes false', window.__earthScene.removeModule('nope') === false);
check('__earthSceneReady feuert synchron wenn bereit', (() => { let got = null; window.__earthSceneReady(s => got = s); return got === window.__earthScene; })());
console.log(fails === 0 ? 'ALLE VERTRAGSTESTS BESTANDEN' : fails + ' FEHLER');
process.exit(fails === 0 ? 0 : 1);
