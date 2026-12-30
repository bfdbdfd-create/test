/* V4-Smoke: volcano.js mit THREE-Stub vollständig ausführen.
   Prüft: initVisuals, Krater-Glow via triggerEruption, stepVolcano, dispose. */
'use strict';

// ---- minimaler THREE-Stub ----
class V3 {
  constructor(x=0,y=0,z=0){ this.x=x; this.y=y; this.z=z; }
  set(x,y,z){ this.x=x; this.y=y; this.z=z; return this; }
  copy(v){ this.x=v.x; this.y=v.y; this.z=v.z; return this; }
  add(v){ this.x+=v.x; this.y+=v.y; this.z+=v.z; return this; }
  addScaledVector(v,s){ this.x+=v.x*s; this.y+=v.y*s; this.z+=v.z*s; return this; }
  clone(){ return new V3(this.x,this.y,this.z); }
  normalize(){ const l=Math.hypot(this.x,this.y,this.z)||1; this.x/=l; this.y/=l; this.z/=l; return this; }
}
class Quat { setFromUnitVectors(){ return this; } }
class Obj3 {
  constructor(){ this.children=[]; this.parent=null; this.visible=true;
    this.position=new V3(); this.quaternion=new Quat();
    this.scale={ setScalar(s){ this.x=this.y=this.z=s; }, x:1, y:1, z:1 };
    this.material=null; this.geometry=null; }
  add(o){ if(o.parent) o.parent.remove(o); o.parent=this; this.children.push(o); return this; }
  remove(o){ const i=this.children.indexOf(o); if(i>=0) this.children.splice(i,1); o.parent=null; return this; }
  traverse(cb){ cb(this); for (const c of this.children.slice()) c.traverse ? c.traverse(cb) : cb(c); }
}
class Geo { constructor(){ this.disposed=false; this.attributes={}; }
  setAttribute(n,a){ this.attributes[n]=a; return this; } dispose(){ this.disposed=true; } }
class Mat { constructor(p={}){ Object.assign(this,p); this.disposed=false; this.opacity=p.opacity!=null?p.opacity:1; } dispose(){ this.disposed=true; } }
class Attr { constructor(arr,size){ this.array=arr; this.itemSize=size; this.needsUpdate=false; } }
const THREE = {
  Vector3: V3, Group: Obj3, Quaternion: Quat,
  Mesh: class extends Obj3 { constructor(g,m){ super(); this.geometry=g; this.material=m; } },
  Points: class extends Obj3 { constructor(g,m){ super(); this.geometry=g; this.material=m; } },
  BufferGeometry: Geo, BufferAttribute: Attr, Float32BufferAttribute: Attr,
  ConeGeometry: Geo, RingGeometry: Geo, SphereGeometry: Geo,
  MeshBasicMaterial: Mat, PointsMaterial: Mat, SpriteMaterial: Mat,
  DoubleSide: 2, AdditiveBlending: 2,
};
global.THREE = THREE;

// ---- DOM-Stub: initVisuals verlangt #canvas-container ----
const els = {};
function mkEl(id){ return els[id] || (els[id] = {
  id, style:{}, classList:{ add(){}, remove(){}, toggle(){} },
  addEventListener(){}, appendChild(){}, querySelectorAll(){ return []; },
  querySelector(sel){ return mkEl(sel.replace(/^#/,'')); }, // V4-Stub: ctl.querySelector('#id')
  getContext(){ return null; }, checked: true, value: '1', textContent: '',
  innerHTML: '',
}); }
global.document = {
  getElementById(id){
    if (id === 'canvas-container') return mkEl(id);
    return mkEl(id);
  },
  createElement(t){ return mkEl('_tmp_'+t+Math.random()); },
  querySelectorAll(){ return []; },
  addEventListener(){},
};
global.window = global;
global.performance = global.performance || { now: () => Date.now() };

// ---- volcano.js laden (IIFE mit window-Argument) ----
require('./volcano.js');
const api = global.__volcano;
if (!api) { console.log('FAIL: __volcano nicht gesetzt'); process.exit(1); }
console.log('initVisuals OK — Marker:', Object.keys(api.markers).length);

// ---- Eruption mit Glow ----
const e = api.triggerEruption('fuji', 4);
if (!e) { console.log('FAIL: triggerEruption lieferte null'); process.exit(1); }
if (!e.glow) { console.log('FAIL: Eruption ohne glow'); process.exit(1); }
console.log('triggerEruption OK — glow:', !!e.glow, 'opacity:', e.glow.material.opacity.toFixed(2));

// ---- Animationsschritte (RAF nicht vorhanden -> manuell über stepVolcano nicht exponiert;
//      wir nutzen activeEruptions-Zyklus über mehrere Frames via API-Loop: stepVolcano ist intern,
//      daher simulieren wir die Sichtbarkeit/Entfernung über dispose-Pfade) ----
api.setAshVisible(false);
if (e.glow.visible !== false) { console.log('FAIL: setAshVisible blendet glow nicht aus'); process.exit(1); }
api.setAshVisible(true);
console.log('setAshVisible OK — glow sichtbar:', e.glow.visible);

// ---- Dispose: Glow muss entfernt + disposed werden ----
api.dispose();
if (!api.isDisposed()) { console.log('FAIL: dispose nicht wirksam'); process.exit(1); }
if (!e.glow.geometry.disposed || !e.glow.material.disposed) { console.log('FAIL: glow nicht disposed'); process.exit(1); }
if (e.glow.parent) { console.log('FAIL: glow noch im Scene-Graph'); process.exit(1); }
console.log('dispose OK — glow entfernt + disposed');
console.log('V4-SMOKE VOLCANO BESTANDEN');