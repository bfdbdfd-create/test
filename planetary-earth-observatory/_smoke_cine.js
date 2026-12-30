
var CE = require('./cine_engine.js');
var e = CE.createEngine();
var cam = { position: { x:0, y:0.8, z:3.2, lengthSq: function(){return 11.88;}, copy: function(){return this;}, set: function(){return this;}, addScaledVector: function(){return this;}, normalize: function(){return this;} }, lookAt: function(){} };
var d = CE.createCameraDirector(e, cam, { update: function(){}, addEventListener: function(){}, removeEventListener: function(){} }, { earthRadius: 1.0 });
var scenes = CE.CINEMATIC_SCENES;
console.log('scenes:', scenes.length, 'ids:', scenes.map(function(s){return s.id;}).join(','));
var ok = d.startCinematic(scenes);
console.log('started:', ok, 'isCinematic:', d.isCinematic());
for (var i = 0; i < 600; i++) e.step(0.1); // 60 simulierte Sekunden
console.log('nach 60s isCinematic:', d.isCinematic());
d.interrupt();
console.log('nach interrupt isCinematic:', d.isCinematic());
var restart = d.startCinematic(scenes);
console.log('Neustart:', restart);
d.stopCinematic();
console.log('nach stopCinematic:', d.isCinematic());
if (!ok || !restart || d.isCinematic()) { console.log('SMOKE FEHLGESCHLAGEN'); process.exit(1); }
console.log('SMOKE OK');
