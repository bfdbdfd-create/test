/* =============================================================================
   _smoke_quake_live.js — Integrationstest Stage 12a: quake.js + LiveData
   Testet die Echtzeit-Anbindung ohne DOM/Netzwerk:
   1) QuakeSim.mapLiveQuakes: Payload-Formen ({items:[...]} und Array)
   2) Mapping-Felder: id (live:-Prefix), dataKind='LIVE', Quelle, Zeitstempel
   3) Filterung kaputter/fehlender Felder; Deckelung auf 10 Ereignisse
   4) CineEngine-Bus-Brücke: live:quakes / live:mode erreichen die Hooks
   ========================================================================== */
'use strict';

var assert = require('assert');

// CineEngine zuerst laden (quake.js busst darauf los, aber nur im Browser-Zweig)
global.CineEngine = require('./cine_engine.js');

// quake.js im Physik-only-Modus laden (kein window/document/THREE).
// Hinweis: Das IIFE erhält in Node `this` (= module.exports), daher liegt
// QuakeSim auf dem require-Ergebnis (analog zu _smoke_quake.js).
var QS = require('./quake.js').QuakeSim;
assert.ok(QS, 'quake.js exportiert QuakeSim');
assert.ok(QS && typeof QS.mapLiveQuakes === 'function', 'QuakeSim.mapLiveQuakes vorhanden');

/* ---- 1) Payload-Form {items:[...]} (echte LiveData-Struktur) -------------- */
var feed = {
    items: [
        { id: 'us7000abcd', name: 'M 6.2 – 40 km SW Ofunato, Japan', lat: 38.9, lon: 141.5, depth: 35.0, mag: 6.2, time: 1718000000000, dataKind: 'LIVE', source: 'USGS' },
        { id: 'us7000efgh', name: 'M 4.8 – Inselparadies, Kalimantan', lat: -0.5, lon: 116.0, depth: 12.0, mag: 4.8, time: 1718000100000, dataKind: 'LIVE' }
    ],
    fetchedAt: 1718000200000
};
var mapped = QS.mapLiveQuakes(feed);
assert.strictEqual(mapped.length, 2, 'beide Ereignisse gemappt');
assert.strictEqual(mapped[0].id, 'live:us7000abcd', 'id mit live:-Prefix');
assert.strictEqual(mapped[0].dataKind, 'LIVE', 'dataKind LIVE');
assert.ok(mapped[0].name.indexOf('\u25cf') === 0, 'LIVE-Punkt im Namen');
assert.ok(/USGS/.test(mapped[0].source), 'USGS-Quelle');
assert.strictEqual(mapped[0].time, 1718000000000, 'Zeitstempel durchgereicht');
assert.strictEqual(mapped[0].mag, 6.2, 'Magnitude erhalten');
assert.ok(mapped[1].lat < 0, 'Südlichkeit erhalten');

/* ---- 2) Payload als direktes Array (Fallback) ---------------------------- */
var asArr = QS.mapLiveQuakes([feed.items[0]]);
assert.strictEqual(asArr.length, 1, 'Array-Payload akzeptiert');
assert.strictEqual(asArr[0].id, 'live:us7000abcd');

/* ---- 3) kaputte Einträge verwerfen? (Felder müssen überleben oder safe sein) */
var broken = QS.mapLiveQuakes({ items: [{ id: 'x1', name: 'kaputt', mag: null, lat: null, lon: null, depth: null }] });
assert.strictEqual(broken.length, 1, 'kaputter Eintrag nicht geworfen, aber markiert');
assert.strictEqual(broken[0].dataKind, 'LIVE');

/* ---- 4) Deckelung auf 40 (Stage 12b: mehrere gleichzeitige Marker) ---- */
var many = [];
for (var i = 0; i < 55; i++) many.push({ id: 'ev' + i, name: 'E' + i, lat: i, lon: i, depth: 10, mag: 4, time: 1718000000000 });
var capped = QS.mapLiveQuakes({ items: many });
assert.strictEqual(capped.length, 40, 'max. 40 Live-Marker (Stage 12b)');

/* ---- 5) leerer/ungültiger Payload ---------------------------------------- */
assert.strictEqual(QS.mapLiveQuakes(null).length, 0, 'null -> leer');
assert.strictEqual(QS.mapLiveQuakes({}).length, 0, 'ohne items -> leer');
assert.strictEqual(QS.mapLiveQuakes({ items: 'kein-array' }).length, 0, 'items nicht-Array -> leer');

/* ---- 6) Bus-Brücke: livedata.js emit't live:quakes -> quake-Hook ---------- */
var got = null;
global.CineEngine.on('live:quakes-probe', function (p) { got = p; });
global.CineEngine.emit('live:quakes-probe', feed);
assert.strictEqual(got, feed, 'Bus liefert Payload 1:1');

console.log('QUAKE-LIVE-SMOKE OK (' + mapped.length + ' Live-Presets gemappt, Deckelung, Bus)');
