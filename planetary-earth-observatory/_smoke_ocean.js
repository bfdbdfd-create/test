var CE = require('./cine_engine.js');
global.CineEngine = CE;
// ocean.js im Node-Kontext (kein THREE -> initVisuals gibt null zurueck, guardedInit laeuft)
try { require('./ocean.js'); } catch (e) { console.log('require-Fehler:', e.message); process.exit(1); }
console.log('ocean.js geladen, OceanSim:', typeof global.OceanSim);
var OS = global.OceanSim;
if (!OS || !Array.isArray(OS.CURRENTS)) { console.log('FEHLER: OceanSim unvollstaendig'); process.exit(1); }

// Physik-Spotchecks
var gs = OS.currentById ? OS.currentById('gulfstream') : null;
if (!gs) { console.log('FEHLER: Golfstrom nicht gefunden'); process.exit(1); }
console.log('Golfstrom:', gs.name, gs.speed, 'm/s');
var w = OS.windAt ? OS.windAt(50, -30) : null;
console.log('windAt(50,-30):', JSON.stringify(w));
var ph = OS.phFromPpm ? OS.phFromPpm(420) : null;
console.log('phFromPpm(420):', ph);
var st = OS.stormCategory ? OS.stormCategory(45) : null;
console.log('stormCategory(45):', st);

// Bus-Events (ohne Visualisierung nur no-op-kompatibel)
try {
  CE.emit('ocean:swirl', { lat: 30, lon: -55 });
  CE.emit('ocean:highlight', { id: 'gulfstream' });
  CE.emit('mode:change', { mode: 'cinematic' });
  CE.emit('mode:change', { mode: 'ocean' });
  console.log('emit ocean:swirl / ocean:highlight / mode:change OK');
} catch (e) { console.log('FEHLER bei emit:', e.message); process.exit(1); }

console.log('OCEAN-SMOKE OK');