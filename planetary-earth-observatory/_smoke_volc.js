
var CE = require('./cine_engine.js');
global.CineEngine = CE;
// volcano.js im Node-Kontext (kein THREE -> initVisuals gibt null zurueck,
// guardedInit laeuft durch, kein Crash)
try { require('./volcano.js'); } catch (e) { console.log('require-Fehler:', e.message); process.exit(1); }
console.log('volcano.js geladen, VolcanoSim:', typeof global.VolcanoSim);
// Bus-Event ohne Visualisierung darf nicht crashen:
CE.emit('volcano:erupt', { id: 'fuji', vei: 4 });
console.log('emit OK (kein Listener oder Listener lief sauber)');
console.log('VOLC-SMOKE OK');
