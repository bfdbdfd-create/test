/* =============================================================================
   _smoke_livedata.js — Smoke-Test für livedata.js (Node, ohne DOM/Netzwerk)
   Testet: Modus-Regler, ingestQuakeGeoJson, Event-Bus, CineEngine-Brücke,
   Fehler-Handling ohne fetch (Offline-Fallback-Pfad).
   ============================================================================= */
'use strict';
var assert = require('assert');
var LD = require('./livedata.js');

// --- CineEngine-Stub (Bus-Brücke)
var bus = [];
global.CineEngine = {
    emit: function (name, p) { bus.push(name); },
    on: function () { return function () {}; }
};

// 1. Modus-Regler
assert.strictEqual(LD.getMode(), 'simulation', 'Default muss simulation sein');
LD.setMode('live');
assert.strictEqual(LD.getMode(), 'live', 'setMode(live)');
assert.ok(bus.indexOf('live:mode') >= 0, 'live:mode an CineEngine-Bus');
// Hinweis: live:quakes-Brücke feuert erst NACH dem (asynchronen) fetch-Abruf —
// ohne fetch im Node-Test über den Cache-Pfad (siehe Ende des Tests).
LD.setMode('simulation');
assert.strictEqual(LD.getMode(), 'simulation', 'zurück zu simulation');
assert.strictEqual(LD.setMode('kaputt'), 'simulation', 'ungültiger Modus -> simulation');

// 2. ingestQuakeGeoJson (echtes USGS-Format, verifiziert via fetch_url)
var feed = {
    features: [
        { id: 'q1', properties: { mag: 6.2, place: '10 km SSW von Tōhoku, Japan', time: 1735000000000, tsunami: false },
          geometry: { coordinates: [142.4, 38.3, 29.0] } },
        { id: 'q2', properties: { mag: 4.1, place: '30 km NNW von La Serena, Chile', time: 1735000500000 },
          geometry: { coordinates: [-71.3, -29.8, 41.0] } },
        { id: 'q3', properties: { mag: null, place: 'kaputt' }, geometry: { coordinates: [0, 0, 10] } }
    ]
};
var res = LD.ingestQuakeGeoJson(feed, { source: 'test' });
assert.ok(res.ok, 'ingest ok');
assert.strictEqual(res.count, 2, 'mag:null gefiltert');
// Sortierung: neuestes zuerst -> q2 (time 1735000500000) vor q1
assert.strictEqual(res.items[0].id, 'usgs-q2', 'neuestes zuerst');
assert.strictEqual(res.items[1].id, 'usgs-q1');
assert.strictEqual(res.items[1].lat, 38.3);
assert.strictEqual(res.items[1].depth, 29.0);
assert.strictEqual(res.items[1].dataKind, 'LIVE');
assert.ok(res.items[1].time < res.items[0].time, 'neuestes zuerst sortiert');

// Ungültiges GeoJSON
var bad = LD.ingestQuakeGeoJson(null);
assert.strictEqual(bad.ok, false, 'null-GeoJSON abgefangen');

// Offline-Kennzeichnung
var resOff = LD.ingestQuakeGeoJson(feed, { offline: true });
assert.strictEqual(resOff.items[0].dataKind, 'OFFLINE_CACHED', 'offline gekennzeichnet');

// 3. Event-Bus
var events = [];
var sub = LD.on(function (ev) { events.push(ev.type); });
assert.ok(sub > 0, 'on() liefert ID');
LD.emit('status', { layer: 'test' });
assert.ok(events.indexOf('status') >= 0, 'emit/on');
assert.ok(LD.off(sub), 'off()');

// 4. fetchQuakes ohne fetch (Node): Cache-Pfad, kein Absturz
LD.fetchQuakes(1.0).then(function (q) {
    assert.ok(q && typeof q.count === 'number', 'fetchQuakes löst ohne fetch auf');
    // 5. Cache-Status
    var cs = LD.cacheStatus();
    assert.ok(cs && typeof cs === 'object', 'cacheStatus ok');
    console.log('LIVEDATA-SMOKE OK (' + events.length + ' Events, Bus: ' + bus.join(',') + ')');
    process.exit(0);
}).catch(function (e) {
    console.error('FEHLER:', e);
    process.exit(1);
});
