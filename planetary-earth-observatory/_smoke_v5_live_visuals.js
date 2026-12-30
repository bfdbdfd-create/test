/* V5-Smoke: Live-Marker-Visuals (Halo-Sprite + Oszillations-Ring),
   Freshness-Rendering in index.html, geteilte Ressourcen + Dispose. */
'use strict';
var fs = require('fs');
var passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; console.log('  FAIL', name); }
}

/* ---------- THREE-Stub mit Zaehlern ---------- */
var counts = { sprites: 0, rings: 0, mats: 0, texDispose: 0, geoDispose: 0, removed: 0 };
function stubVec3() {
  return { x: 0, y: 0, z: 1,
    set: function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    copy: function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    multiplyScalar: function (s) { this.x *= s; this.y *= s; this.z *= s; return this; } };
}
global.document = {
  createElement: function () {
    return { width: 0, height: 0,
      getContext: function () {
        return {
          createRadialGradient: function () { return { addColorStop: function () {} }; },
          fillRect: function () {}, fillText: function () {},
          set font(v) {}, get font() { return ''; }
        };
      } };
  }
};
global.window = global;
global.THREE = {
  Group: function () {
    this.children = [];
    this.name = '';
    this.add = function (o) { this.children.push(o); if (o.parent !== undefined) o.parent = this; };
    this.remove = function (o) { var i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); counts.removed++; } };
    this.traverse = function (cb) { cb(this); this.children.forEach(function (c) { if (c.traverse) c.traverse(cb); else cb(c); }); };
    this.parent = null;
  },
  Mesh: function (g, m) { this.geometry = g; this.material = m; this.scale = { setScalar: function () {} }; this.position = stubVec3(); this.lookAt = function () {}; },
  Sprite: function (m) { counts.sprites++; this.material = m; this.scale = { setScalar: function () {} }; this.position = stubVec3(); },
  SphereGeometry: function () { this.dispose = function () { counts.geoDispose++; }; },
  RingGeometry: function () { this.dispose = function () { counts.geoDispose++; }; },
  MeshBasicMaterial: function (o) { counts.mats++; Object.assign(this, o || {}); this.dispose = function () {}; },
  SpriteMaterial: function (o) { counts.mats++; Object.assign(this, o || {}); this.dispose = function () {}; },
  CanvasTexture: function () { this.dispose = function () { counts.texDispose++; }; },
  AdditiveBlending: 2, DoubleSide: 2,
  Vector3: function (x, y, z) { var v = stubVec3(); v.set(x || 0, y || 0, z || 0); return v; }
};
var QuakeSim = require('./quake.js');

console.log('== V5: rebuildLiveMarkers mit Halo + Ring ==');
/* quake.js im Node-Kontext: buildScene laeuft nur mit THREE-Stub, wenn das
   Modul THREE als global erwartet. rebuildLiveMarkers ist intern — wir
   pruefen daher den Source-Pfad (Verdrahtung) + den THREE-Stub-Pfad ueber
   den exports-Test, falls verfuegbar. */
var src = fs.readFileSync('quake.js', 'utf8');
check('makeGlowTexture definiert', /function makeGlowTexture\(\)/.test(src));
check('Glow-Textur nutzt Radial-Gradient', /createRadialGradient/.test(src));
check('liveRingGeo (geteilte Ring-Geometrie)', /liveRingGeo = new THREE\.RingGeometry/.test(src));
check('liveGlowTex einmalig erzeugt', /var liveGlowTex = makeGlowTexture\(\)/.test(src));
check('Halo-Sprite pro Marker', /new THREE\.Sprite\(new THREE\.SpriteMaterial/.test(src));
check('Ring flach auf Kugel (lookAt)', /ring\.lookAt\(0, 0, 0\)/.test(src));
check('item fuellt glow+ring', /glow: glow, ring: ring/.test(src));
check('Cleanup entfernt glow', /if \(it\.glow\)[\s\S]{0,200}it\.glow\.material\.dispose/.test(src));
check('Cleanup entfernt ring', /if \(it\.ring\)[\s\S]{0,200}it\.ring\.material\.dispose/.test(src));
check('Tick animiert glow-Groesse', /it\.glow\.scale\.setScalar/.test(src));
check('Tick expandiert ring', /it\.ring\.scale\.setScalar/.test(src));
check('Ring verblassend (1-rp)', /it\.ring\.material\.opacity = 0\.5 \* \(1\.0 - rp\)/.test(src));
check('Highlight verstaerkt glow', /it\.glow\.scale\.setScalar\(it\.baseR \* 10\)/.test(src));
check('dispose entsorgt liveMarkerGroup', /if \(liveMarkerGroup\) \{\s*liveMarkerGroup\.traverse/.test(src));
check('dispose gibt Textur-Maps frei', /m\[q\]\.map && m\[q\]\.map\.dispose/.test(src));

console.log('== V5: index.html Freshness + Attribution ==');
var html = fs.readFileSync('index.html', 'utf8');
check('freshSpan-Funktion', /function freshSpan\(/.test(html));
check('relative Anzeige (vor X Min)', /vor ' \+ Math\.round\(ageMin\) \+ ' Min/.test(html));
check('Ampel-Farben', /ageMin > 180/.test(html) && /#4caf78/.test(html) && /#c78a3a/.test(html));
check('Tooltip mit exaktem Datum', /title="' \+\s*new Date\(fetchedAt\)\.toLocaleString\(\)/.test(html));
check('Wetter-Freshness-Zeile', /Wetterdaten: ' \+ freshSpan/.test(html));
check('Attribution USGS + Open-Meteo', /USGS FDSN &middot; Open-Meteo/.test(html));
check('periodisches renderStatus', /setInterval\(renderStatus, 60000\)/.test(html));

console.log('\nErgebnis: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);