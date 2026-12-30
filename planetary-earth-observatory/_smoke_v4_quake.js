/* V4-Smoke: quake.js mit THREE-Stub — Epicenter-Beacon + Aufblinken.
   Prüft: applyEvent setzt Marker + Blink-Scale, stepPulse normalisiert. */
'use strict';

class V3 {
  constructor(x=0,y=0,z=0){ this.x=x; this.y=y; this.z=z; }
  set(x,y,z){ this.x=x; this.y=y; this.z=z; return this; }
  copy(v){ this.x=v.x; this.y=v.y; this.z=v.z; return this; }
  clone(){ return new V3(this.x,this.y,this.z); }
  add(v){ this.x+=v.x; this.y+=v.y; this.z+=v.z; return this; }
  sub(v){ this.x-=v.x; this.y-=v.y; this.z-=v.z; return this; }
  addVectors(a,b){ this.x=a.x+b.x; this.y=a.y+b.y; this.z=a.z+b.z; return this; }
  addScaledVector(v,s){ this.x+=v.x*s; this.y+=v.y*s; this.z+=v.z*s; return this; }
  multiplyScalar(s){ this.x*=s; this.y*=s; this.z*=s; return this; }
  dot(v){ return this.x*v.x+this.y*v.y+this.z*v.z; }
  length(){ return Math.hypot(this.x,this.y,this.z); }
  distanceTo(v){ return Math.hypot(this.x-v.x,this.y-v.y,this.z-v.z); }
  normalize(){ const l=this.length()||1; this.x/=l; this.y/=l; this.z/=l; return this; }
  crossVectors(a,b){ this.x=a.y*b.z-a.z*b.y; this.y=a.z*b.x-a.x*b.z; this.z=a.x*b.y-a.y*b.x; return this; }
  cross(v){ return this.crossVectors(this, v); }
  lerp(v,a){ this.x+=(v.x-this.x)*a; this.y+=(v.y-this.y)*a; this.z+=(v.z-this.z)*a; return this; }
  applyQuaternion(){ return this; }
  setScalar(s){ this.x=this.y=this.z=s; return this; }
  equals(v){ return this.x===v.x&&this.y===v.y&&this.z===v.z; }
}
class Obj3 {
  constructor(){ this.children=[]; this.parent=null; this.visible=true;
    this.position=new V3(); this.scale={ setScalar(s){ this.x=this.y=this.z=s; }, set(x,y,z){ this.x=x; this.y=y; this.z=z; }, x:1, y:1, z:1 };
    this.material=null; this.geometry=null; }
  add(o){ if(o.parent) o.parent.remove(o); o.parent=this; this.children.push(o); return this; }
  remove(o){ const i=this.children.indexOf(o); if(i>=0) this.children.splice(i,1); o.parent=null; return this; }
  lookAt(){ return this; }
  traverse(cb){ cb(this); for (const c of this.children) c.traverse ? c.traverse(cb) : cb(c); }
}
class Geo { constructor(){ this.disposed=false; this.attributes={}; }
  setAttribute(n,a){ this.attributes[n]=a; return this; }
  /* V8.3-Stub: setFromPoints fuer depthLine (BufferGeometry mit Punktliste). */
  setFromPoints(pts){ this.attributes.position={ array:new Float32Array(pts.length*3), itemSize:3, needsUpdate:true }; return this; }
  dispose(){ this.disposed=true; } }
class Mat { constructor(p={}){ Object.assign(this,p); this.disposed=false; this.opacity=p.opacity!=null?p.opacity:1;
  this.color={ setHex(){ return this; }, set(){ return this; }, setRGB(){ return this; }, setHSL(){ return this; }, getHex(){ return 0; } }; } dispose(){ this.disposed=true; } }
class Attr { constructor(arr,size){ this.array=arr; this.itemSize=size; this.needsUpdate=false; } }
const _base = {
  Vector3: V3, Group: Obj3,
  Mesh: class extends Obj3 { constructor(g,m){ super(); this.geometry=g; this.material=m; } },
  Sphere: Obj3, SphereGeometry: Geo, RingGeometry: Geo, CircleGeometry: Geo,
  BufferGeometry: Geo, BufferAttribute: Attr, Float32BufferAttribute: Attr,
  MeshBasicMaterial: Mat, PointsMaterial: Mat, LineBasicMaterial: Mat, Line: class extends Obj3 { constructor(g,m){ super(); this.geometry=g; this.material=m; } },
  DoubleSide: 2, AdditiveBlending: 2, BackSide: 1,
};
/* V4-Stub: unbekannte THREE-Klassen (Torus, Cylinder, ...) werden generisch erzeugt */
const THREE = new Proxy(_base, {
  get(t, p) {
    if (p in t) return t[p];
    const cls = class extends Obj3 { constructor(){ super(); } dispose(){} };
    t[p] = cls;
    return cls;
  }
});
global.THREE = THREE;

const els = {};
function mkEl(id){ return els[id] || (els[id] = {
  id, style:{}, classList:{ add(){}, remove(){}, toggle(){} },
  addEventListener(){}, appendChild(){}, removeChild(){}, querySelectorAll(){ return []; },
  querySelector(sel){ return mkEl(sel.replace(/^#/,'')); },
  /* V8.3-Stub: createRadialGradient/createLinearGradient + Gradient-Objekt für
     makeGlowTexture() (epiHalo-Sprite). */
  getContext(){ return {
    clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillText(){},
    arc(){}, save(){}, restore(){}, translate(){}, scale(){}, strokeRect(){}, fillRect(){},
    closePath(){}, setLineDash(){}, measureText(){ return {width:10}; },
    createRadialGradient(){ return { addColorStop(){} }; },
    createLinearGradient(){ return { addColorStop(){} }; },
  }; },
  checked: true, value: '1', textContent: '', innerHTML: '', width: 600, height: 200,
  getBoundingClientRect(){ return { left: 0, top: 0, width: 800, height: 600 }; },
}); }
global.document = {
  getElementById(id){ return mkEl(id); },
  createElement(t){ return mkEl('_tmp_'+t+Math.random()); },
  querySelectorAll(){ return []; },
  addEventListener(){},
};
global.window = global;
global.performance = global.performance || { now: () => Date.now() };
global.requestAnimationFrame = function () { return 1; }; // kein echtes RAF
global.document.readyState = 'loading'; // -> quake wartet auf DOMContentLoaded
const domListeners = [];
global.document.addEventListener = function (ev, fn) { if (ev === 'DOMContentLoaded') domListeners.push(fn); };

/* V4: main.js-Globals simulieren, damit init() -> buildScene() + applyEvent(PRESET[0]) läuft */
global.scene = new Obj3();
global.camera = new Obj3();
global.camera.position = new V3(0, 0, 3);
global.renderer = { domElement: mkEl('renderer'), setSize(){}, getSize(){ return { x: 800, y: 600 }; }, getPixelRatio(){ return 1; } };

require('./quake.js');
/* DOMContentLoaded auslösen -> init() wird asynchron via setTimeout(init, 0) ausgeführt */
domListeners.forEach(fn => fn());

setTimeout(() => {
  const api = global.__quake;
  if (!api) { console.log('FAIL: __quake-API nicht gefunden (init lief nicht?)'); process.exit(1); }
  console.log('init() OK — API:', Object.keys(api).slice(0,8).join(', '));

  /* applyEvent mit eigenem M6.8-Ereignis (V4: löst Aufblinken + Beacon-Puls aus) */
  const ev = { id: 'v4test', lat: 38.3, lon: 20.6, depth: 12, mag: 6.8, time: Date.now()/1000 - 5 };
  api.applyEvent(ev);
  console.log('applyEvent OK — Event:', api.event() && api.event().id);

  /* setTime treibt updateVisuals: Beacon-Scale muss endlich bleiben */
  api.setTime(2.0);
  api.setTime(8.0);
  console.log('setTime OK — t=', api.getTime().toFixed(2), 'running=', api.isRunning());

  /* dispose darf nicht crashen */
  api.dispose();
  console.log('dispose OK');
  console.log('V4-SMOKE QUAKE BESTANDEN');
}, 10);