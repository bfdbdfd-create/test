/* interaction.js — Smoke-Test ohne THREE/DOM:
   Registry-Logik (register/unregister/unregisterModule/replaceAll),
   Meta-Normalisierung (Stable IDs, Pflichtfelder, Defaults),
   Selektions-/Hover-Status, Duplikat-Ersatz, onSelect-Aufruf. */
'use strict';

var assert = require('assert');

/* Minimal-Stubs, damit interaction.js ohne Browser laeuft */
global.window = global;
global.performance = global.performance || { now: function () { return Date.now(); } };

require('./interaction.js');
assert.ok(global.EarthInteraction, 'EarthInteraction Export fehlt');
assert.ok(typeof global.EarthInteraction.createInteraction === 'function', 'createInteraction fehlt');
assert.ok(global.EarthInteraction.KIND, 'KIND fehlt');
assert.ok(global.EarthInteraction.DATA_KIND, 'DATA_KIND fehlt');

var II = global.EarthInteraction;
var api = II.createInteraction({ scene: null, camera: null, domElement: null });

/* --- Dummy-Objekte (kein THREE noetig) --- */
var mkObj = function (id) { return { uuid: id, visible: true, parent: null }; };
var objA = mkObj('objA'), objB = mkObj('objB'), objC = mkObj('objC');

/* --- 1) Registry: register + List + Count --- */
api.register({ id: 'plate:NZ', object: objA, type: 'plate', name: 'Nordplate', lat: 10, lon: 20, module: 'plates' });
api.register({ id: 'volcano:foo', object: objB, type: 'volcano', name: 'Foo', lat: -3, lon: 4, module: 'volcano' });
assert.strictEqual(api.count(), 2, 'count nach 2 Registers');
assert.ok(api.getEntry('plate:NZ'), 'getEntry plate:NZ');
assert.ok(api.getEntry('volcano:foo'), 'getEntry volcano:foo');

/* --- 2) Meta-Normalisierung: Defaults + Pflichtfelder --- */
var e = api.getEntry('plate:NZ');
assert.strictEqual(e.meta.dataKind, 'ILLUSTRATIVE', 'Default dataKind muss ILLUSTRATIVE sein (nie als LIVE)');
assert.strictEqual(e.meta.source, 'unbekannt', 'Default source');
assert.strictEqual(e.meta.classification, 'educational', 'Default classification');
assert.ok(e.meta.timestamp, 'timestamp muss gefuellt sein');
assert.strictEqual(e.meta.module, 'plates', 'module muss erhalten bleiben');

/* --- 3) Duplikat-Ersatz statt Doppelregistrierung --- */
var objA2 = mkObj('objA2');
api.register({ id: 'plate:NZ', object: objA2, module: 'plates' });
assert.strictEqual(api.count(), 2, 'count nach Duplikat-Ersatz (nicht 3)');
assert.strictEqual(api.getEntry('plate:NZ').object, objA2, 'Duplikat ersetzt Objekt');

/* --- 4) onSelect wird aufgerufen (mit Meta) --- */
var got = null;
api.register({ id: 'quake:test', object: objC, module: 'quake', onSelect: function (m) { got = m; } });
assert.strictEqual(api.select('quake:test'), true, 'select muss true liefern');
assert.ok(got && got.id === 'quake:test', 'onSelect wurde mit Meta aufgerufen');
assert.strictEqual(api.getSelected(), 'quake:test', 'selectedId gesetzt');
api.clearSelection();
assert.strictEqual(api.getSelected(), null, 'clearSelection');

/* --- 5) unregisterModule entfernt nur Targets des Moduls --- */
var removed = api.unregisterModule('quake');
assert.strictEqual(removed, 1, 'unregisterModule quake -> 1 Target');
assert.ok(!api.getEntry('quake:test'), 'quake-Target weg');
assert.ok(api.getEntry('plate:NZ') && api.getEntry('volcano:foo'), 'andere Module unberuehrt');

/* --- 6) unregisterAll + Dispose --- */
assert.strictEqual(api.unregisterAll(), 2, 'unregisterAll -> 2');
assert.strictEqual(api.count(), 0, 'Registry leer');
api.init();
api.dispose();
/* Nach Dispose: keine Fehler, Registry bleibt leer */
assert.strictEqual(api.count(), 0, 'count nach dispose');
assert.strictEqual(api.select('plate:NZ'), false, 'select auf fehlendes Objekt -> false');

/* --- 7) KIND/DATA_KIND-Konstanten --- */
assert.strictEqual(II.KIND.PLATE, 'plate');
assert.strictEqual(II.DATA_KIND.LIVE, 'LIVE');
assert.notStrictEqual(II.DATA_KIND.LIVE, II.DATA_KIND.ILLUSTRATIVE, 'LIVE != ILLUSTRATIVE');

console.log('INTERACTION-SMOKE OK');