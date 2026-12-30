
var CE = require('./cine_engine.js');
global.CineEngine = CE;
var QS = require('./quake.js').QuakeSim || global.QuakeSim;
console.log('quake.js geladen, QuakeSim:', typeof QS);
if (!QS || typeof QS.makeSeismogram !== 'function') { console.log('FEHLER: QuakeSim unvollstaendig'); process.exit(1); }
var s = QS.makeSeismogram(120, 30, 7.0, 1);
console.log('Seismogram OK, arrivals.p =', s.arrivals.p);
var tt = QS.travelTimes(500, 30);
console.log('travelTimes OK:', JSON.stringify(tt).slice(0,120));
CE.emit('quake:focus', { lat: 38.3, lon: 142.4, mag: 9.1, dist: 0.9, durMs: 2600 });
CE.emit('mode:change', { mode: 'cinematic' });
CE.emit('mode:change', { mode: 'quake' });
console.log('emit quake:focus + mode:change OK');
console.log('QUAKE-SMOKE OK');
