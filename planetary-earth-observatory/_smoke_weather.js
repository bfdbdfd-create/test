var CE = require('./cine_engine.js');
global.CineEngine = CE;
try { require('./weather.js'); } catch (e) { console.log('require-Fehler:', e.message); process.exit(1); }
console.log('weather.js geladen, WeatherSim:', typeof global.WeatherSim);
var WS = global.WeatherSim;
if (!WS || !Array.isArray(WS.JETS)) { console.log('FEHLER: WeatherSim unvollstaendig'); process.exit(1); }
console.log('jetLat(0, pj-n) =', WS.jetLat(0, WS.JETS[2]).toFixed(2));
console.log('jetPath samples:', WS.jetPath(WS.JETS[0], 10).length);
console.log('hurricanePossible(29,20):', WS.hurricanePossible(29, 20), '| (24,20):', WS.hurricanePossible(24, 20));
var st = WS.makeStorm(20, -55, 29.5);
console.log('makeStorm:', st && st.id, st && Math.round(st.intensityMs), 'm/s, spin', st && st.spin);
if (!st) { console.log('FEHLER: makeStorm liefert null'); process.exit(1); }
var st2 = WS.makeStorm(20, -55, 24); /* zu kalt -> null erwartet */
if (st2 !== null) { console.log('FEHLER: kaltes Wasser durfte keinen Sturm ergeben'); process.exit(1); }
CE.emit('weather:storm', { lat: 20, lon: -55, sst: 29.5 });
if (!global.__weatherLastEvent) { console.log('FEHLER: weather:storm-Listener nicht getriggert'); process.exit(1); }
console.log('Bus weather:storm OK:', JSON.stringify(global.__weatherLastEvent));
CE.emit('mode:change', { mode: 'cinematic' });
console.log('emit mode:change OK');
console.log('WEATHER-SMOKE OK');