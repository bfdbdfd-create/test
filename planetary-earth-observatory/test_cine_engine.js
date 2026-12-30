/* Node-Tests fuer cine_engine.js — ohne Browser/THREE.
   Aufruf: node test_cine_engine.js ; Exit 0 = alle Tests bestanden. */
'use strict';
var CE = require('./cine_engine.js');
var failures = 0;
var passed = 0;

function ok(cond, name) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failures++; console.log('FAIL  ' + name); }
}

/* 1. Engine-Instanzen unabhaengig */
var e1 = CE.createEngine();
var e2 = CE.createEngine();
ok(e1 !== e2, 'createEngine: separate Instanzen');
ok(typeof e1.step === 'function' && typeof e1.tween === 'function', 'API: step/tween vorhanden');

/* 2. Animationen: start/stop, Delta-Time */
var frames = 0, sum = 0;
var h = e1.start(function (dt) { frames++; sum += dt; });
e1.step(0.016); e1.step(0.016); e1.step(0.016);
ok(frames === 3, 'start(): Callback pro step');
ok(Math.abs(sum - 0.048) < 1e-9, 'dt-Kumulierung korrekt');
ok(e1.stop(h) === true, 'stop(): meldet Animation ab');
ok(e1._debug.animCount() === 0, 'animCount nach stop = 0');
ok(e1.stop(9999) === false, 'stop() mit fremder ID = false');

/* 3. Paused & speed */
var n2 = 0;
e1.start(function () { n2++; });
e1.pause(); e1.step(0.016); e1.step(0.016);
ok(n2 === 0, 'pause(): keine Animationen laufen');
e1.resume(); e1.step(0.016);
ok(n2 === 1, 'resume(): Animation laeuft wieder');
var tBefore = e1.time;
e1.setSpeed(2.0); e1.step(0.05);
ok(Math.abs((e1.time - tBefore) - 0.1) < 1e-9, 'setSpeed(2): simulierte Zeit verdoppelt');
e1.setSpeed(1.0);

/* 4. dt-Deckelung (kein Tunneln bei Tab-Wechsel) */
var bigDt = 0;
e1.start(function (dt) { bigDt = dt; });
e1.step(10.0);
ok(bigDt <= 0.1 + 1e-9, 'step(): dt hart gedeckelt auf 0.1s');

/* 5. Modul-Kontrolle
   WICHTIG: geteilte Zaehlvariablen across engines sind in Node tab-
   kaputt (Cross-Engine-Interferenz). Isolierte Engines + eigene Zaehler. */
var e1b = CE.createEngine();
var quakeHits = 0, otherHits = 0;
e1b.start(function () { quakeHits++; }, 'quake');
e1b.start(function () { otherHits++; }, 'other');
e1b.setModuleEnabled('quake', false);
e1b.step(0.016);
ok(quakeHits === 0, 'setModuleEnabled(false): Modulanimation pausiert');
ok(otherHits === 1, 'fremdes Modul laeuft waehrendessen');
e1b.setModuleEnabled('quake', true);
e1b.step(0.016);
ok(quakeHits === 1, 'setModuleEnabled(true): Modulanimation laeuft wieder');
e1b.setModuleSpeed('quake', 0.5);
var before = quakeHits;
e1b.step(0.032); // halbiert: zaehlt wie 0.016 -> ein Frame? nein: dt*0.5, Frame bleibt 1
ok(quakeHits === before + 1, 'setModuleSpeed(0.5): Frame bleibt, dt skaliert');
e1b.setModuleSpeed('quake', 1.0);
e1b.stopModule('quake');
ok(e1b._debug.animCount() === 1, 'stopModule: nur fremde Module bleiben');
e1b.step(0.016);
ok(otherHits === 4, 'fremdes Modul nach stopModule weiter aktiv (4 Frames gesamt)');

/* 6. Event-Bus */
var got = [];
var off = e1.on('quake:new', function (p) { got.push(p); });
e1.emit('quake:new', { mag: 6.4 });
ok(got.length === 1 && got[0].mag === 6.4, 'on/emit: Payload ankommmt');
off();
e1.emit('quake:new', { mag: 9 });
ok(got.length === 1, 'unsubscribe entfernt Listener');
/* Listener wirft nicht durch */
e1.on('bad', function () { throw new Error('x'); });
var threw = false;
try { e1.emit('bad'); } catch (e) { threw = true; }
ok(!threw, 'emit faengt Listener-Fehler ab');

/* 7. Tween mit Easing */
var e3 = CE.createEngine();
var lastK = -1;
var p = e3.tween(1000, function (k) { lastK = k; }, 'linear');
/* 70 Frames a 16ms = 1.12s -> Tween (1.0s) ist fertig */
for (var i = 0; i < 70; i++) e3.step(0.016);
var done3 = p;
ok(p instanceof Promise, 'tween(): gibt Promise zurueck');
ok(e3._debug.animCount() === 0, 'tween raeumt sich selbst ab');
ok(lastK === 1, 'tween endet bei k=1');

/* 8. Easing-Funktionen */
var E = CE.Ease;
ok(E.linear(0) === 0 && E.linear(1) === 1, 'Ease.linear Randwerte');
ok(Math.abs(E.outCubic(1) - 1) < 1e-9 && E.inCubic(0) === 0, 'Ease cubic Randwerte');
ok(Math.abs(E.inOutSine(0.5) - 0.5) < 1e-9, 'Ease.inOutSine(0.5)=0.5');
ok(E.clamp01(-5) === 0 && E.clamp01(5) === 1, 'clamp01');
ok(E.smoothstep(0, 1, 0.5) === 0.5, 'smoothstep Mitte');
var mono = true;
for (var t = 0; t <= 1; t += 0.05) {
  if (E.outCine(t + 0.05) < E.outCine(t)) mono = false;
}
ok(mono, 'outCine monoton');

/* 9. seq: Timeline mit absoluten Offsets */
var e4 = CE.createEngine();
var hits = [];
var sq = e4.seq([[0, function () { hits.push('a'); }],
                 [500, function () { hits.push('b'); }],
                 [1000, function () { hits.push('c'); }]]);
e4.step(0.001); e4.step(0.001); e4.step(0.001); e4.step(0.001); e4.step(0.001); e4.step(0.001); // 6ms
ok(hits.join(',') === 'a', 'seq: nur Schritt bei t=0 gelöst');
for (var j = 0; j < 50; j++) e4.step(0.016); // +800ms -> t=806ms
ok(hits.join(',') === 'a,b', 'seq: Schritt bei 500ms gelöst');
for (var j2 = 0; j2 < 20; j2++) e4.step(0.016); // t > 1000ms
ok(hits.join(',') === 'a,b,c', 'seq: Schritt bei 1000ms gelöst');
ok(e4._debug.animCount() === 0, 'seq raeumt sich nach Ende ab');

/* 10. seq.stop unterbricht */
var e5 = CE.createEngine();
var n5 = 0;
var sq2 = e5.seq([[100, function () { n5++; }]]);
e5.step(0.016);
sq2.stop();
sq2.stop(); // idempotent
for (var j3 = 0; j3 < 30; j3++) e5.step(0.016);
ok(n5 === 0, 'seq.stop(): keine spaeteren Schritte');
ok(e5._debug.animCount() === 0, 'seq.stop raeumt Handle ab');

/* 11. seq pausierbar */
var e6 = CE.createEngine();
var n6 = 0;
e6.seq([[200, function () { n6++; }]]);
e6.step(0.016); e6.step(0.016);
e6.pause();
for (var j4 = 0; j4 < 30; j4++) e6.step(0.016); // wuerde 480ms sein
ok(n6 === 0, 'seq respektiert pause()');
e6.resume();
for (var j5 = 0; j5 < 20; j5++) e6.step(0.016);
ok(n6 === 1, 'seq laeuft nach resume zu Ende');

/* 12. Fehlerhafte Animation wird entfernt, Engine bleibt lebend */
var e7 = CE.createEngine();
var alive7 = 0;
e7.start(function () { throw new Error('boom'); });
e7.start(function () { alive7++; });
e7.step(0.016);
ok(e7._debug.animCount() === 1, 'fehlerhafte Animation entfernt');
ok(alive7 === 1, 'gute Animation lief im selben Frame');
e7.step(0.016);
ok(alive7 === 2, 'Engine laeuft nach Listener-Fehler weiter');

/* 13. Camera-Director (ohne THREE: sanfte No-ops) */
var e8 = CE.createEngine();
var d = CE.createCameraDirector(e8, null, null, { earthRadius: 1.0 });
ok(d.flyTo(48, 11, 2.0, 100) instanceof Promise, 'flyTo ohne Kamera: resolved-Promise');
ok(d.busy() === false, 'Director initial nicht busy');
d.flyTo(48, 11, 2.0, 100).then(function (v) { ok(v === false, 'flyTo ohne Kamera: false (kein Crash)'); });

/* Director mit Fake-Kamera (THREE-frei) */
function fakeVec3(x, y, z) {
  return {
    x: x || 0, y: y || 0, z: z || 0,
    clone: function () { return fakeVec3(this.x, this.y, this.z); },
    set: function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    copy: function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    add: function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; },
    sub: function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; },
    multiplyScalar: function (s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    lerp: function (v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; },
    length: function () { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); },
    lengthSq: function () { return this.x * this.x + this.y * this.y + this.z * this.z; },
    normalize: function () { var L = this.length() || 1; this.x /= L; this.y /= L; this.z /= L; return this; },
    distanceTo: function (v) { var dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); }
  };
}
var cam = { position: fakeVec3(0, 0, 3) };
var ctl = { target: fakeVec3(0, 0, 0) };
var d2 = CE.createCameraDirector(e8, cam, ctl, { earthRadius: 1.0 });
var started = d2.flyTo(48.1, 11.6, 2.0, 500);
ok(d2.busy() === true, 'flyTo mit Fake-Kamera: Director busy');
var startDist = cam.position.length();
/* 2s simulieren -> Annaeherung auf R+alt=3? Start war 3 -> Zielhoehe 3; nutze anderes Ziel */
d2.interrupt(); // laufende Bewegung abbrechen
ok(d2.busy() === false, 'interrupt(): Director wieder frei');
/* neuer Flug mit deutlich anderem Ziel */
d2.flyTo(0, 0, 6.0, 1000);
for (var j6 = 0; j6 < 70; j6++) e8.step(0.016);
ok(cam.position.length() > 5.5, 'flyTo erreicht Zielhoehe (R+alt)');
ok(d2.busy() === false, 'flyTo abgeschlossen: Director frei');

/* 14. CINEMATIC MODE */
var e9 = CE.createEngine();
var cam2 = { position: fakeVec3(0, 0, 3) };
var d3 = CE.createCameraDirector(e9, cam2, { target: fakeVec3() }, { earthRadius: 1.0 });
var sceneLog = [];
var okStart = d3.startCinematic([
  { lat: 10, lon: 20, alt: 2.5, durationMs: 300, holdMs: 100 },
  { lat: -30, lon: 100, alt: 2.0, durationMs: 300, holdMs: 100 },
  { run: function (dir, eng, next) { sceneLog.push('c'); dir.flyTo(0, 0, 4, 200, undefined, next); }, durationMs: 0 }
]);
ok(okStart === true, 'startCinematic: gestartet');
ok(d3.isCinematic() === true, 'isCinematic true');
ok(d3.startCinematic([]) === false, 'zweiter Start WHILE cine abgelehnt');
/* komplette Sequenz abspielen: 1.1s */
for (var j7 = 0; j7 < 80; j7++) e9.step(0.016);
ok(sceneLog.join('') === 'c', 'imperative Szene wurde ausgefuehrt');
ok(d3.isCinematic() === false, 'Sequenz endet automatisch');
/* Unterbrechung mitten in der Sequenz */
d3.startCinematic([
  { lat: 5, lon: 5, alt: 3, durationMs: 5000, holdMs: 100 }
]);
for (var j8 = 0; j8 < 5; j8++) e9.step(0.016);
var stopped = d3.stopCinematic();
ok(stopped === true, 'stopCinematic: laufende Sequenz gestoppt');
ok(d3.isCinematic() === false, 'nach Stopp: nicht mehr im Cine-Mode');
for (var j9 = 0; j9 < 20; j9++) e9.step(0.016);

/* 15. Engine-Events */
var evLog = [];
e9.on('engine:pause', function () { evLog.push('p'); });
e9.on('engine:resume', function () { evLog.push('r'); });
e9.on('engine:speed', function (p) { evLog.push('s' + p.speed); });
e9.pause(); e9.resume(); e9.setSpeed(1.5);
ok(evLog.join(',') === 'p,r,s1.5', 'engine:pause/resume/speed Events');

/* 16. dispose raeumt alles ab */
var eD = CE.createEngine();
eD.start(function () {}); eD.on('x', function () {});
eD.dispose();
ok(eD._debug.animCount() === 0 && eD.paused === true, 'dispose(): Animations leer + pausiert');

/* 17. Singleton-API (Default-Instanz) */
ok(CE.time() === 0 || typeof CE.time() === 'number', 'Singleton: time() numerisch');
var sf = 0;
var sid = CE.start(function () { sf++; }, 'smoke');
CE.step(0.016);
ok(sf === 1, 'Singleton start/step');
CE.stop(sid);

console.log('\n' + passed + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);