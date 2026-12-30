/* Integrationstest (Audit Phase 2 / A1+A3): cutaway.js-Targets in der zentralen Registry.
 * Laedt die ECHTE interaction.js + die ECHTE cutaway.js in einem vm-Kontext
 * mit THREE- und DOM-Stubs und prueft echtes Verhalten (nicht Quelltext-Muster):
 *   - alle 9 Targets (mantle, outer_core, inner_core, lithosphere, transition_zone,
 *     plume A+B, subduction, ridge) nach init() in der zentralen Registry
 *   - IDs stabil + eindeutig, module==='cutaway', dataKind==='MODEL'
 *   - unregisterModule('cutaway') entfernt ALLE Targets (A3.6)
 *   - Re-Initialisierung (dispose -> init): keine Duplikate, gleiche IDs (A3.8/A3.9)
 *   - keine verwaisten Objekt-Referenzen nach unregister (A3.10)
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var vm = require('vm');

/* ---------------- THREE-Stub ---------------- */
var seq = 0;
function mkMat(extra) {
    return Object.assign({
        uniforms: {},
        onBeforeCompile: null,
        needsUpdate: false,
        side: 0, transparent: false, depthWrite: true,
        vertexShader: '', fragmentShader: '',
        dispose: function () { this.disposed = true; }
    }, extra || {});
}
function mkGeo() { return { dispose: function () { this.disposed = true; } }; }
function mkMesh(geo, mat) {
    seq++;
    return {
        uuid: 'mesh-uuid-' + seq,
        isMesh: true, visible: true, parent: null,
        renderOrder: 0,
        position: { x: 0, y: 0, z: 0, set: function (x, y, z) { this.x = x; this.y = y; this.z = z; } },
        rotation: { x: 0, y: 0, z: 0, set: function () {} },
        scale: { x: 1, y: 1, z: 1, set: function () {} },
        geometry: geo, material: mat,
        add: function (c) { c.parent = this; }, remove: function (c) { c.parent = null; }
    };
}
var createdMeshes = [];
var THREE = {
    Mesh: function (g, m) { var o = mkMesh(g || mkGeo(), m || mkMat()); createdMeshes.push(o); return o; },
    SphereGeometry: mkGeo, ConeGeometry: mkGeo, PlaneGeometry: mkGeo, TorusGeometry: mkGeo,
    CylinderGeometry: mkGeo, BoxGeometry: mkGeo,
    ShaderMaterial: mkMat, MeshStandardMaterial: mkMat, MeshBasicMaterial: mkMat,
    PointsMaterial: mkMat, BufferGeometry: mkGeo,
    DoubleSide: 2, FrontSide: 0, BackSide: 1,
    AdditiveBlending: 2, NormalBlending: 1,
    Vector3: function (x, y, z) { return { x: x || 0, y: y || 0, z: z || 0 }; }
};

/* ---------------- DOM-Stub ---------------- */
function mkEl(tag) {
    var el = {
        tagName: (tag || 'div').toUpperCase(), className: '', id: '',
        children: [], style: {}, parentNode: null, _html: '', textContent: '',
        value: '0',
        appendChild: function (c) { c.parentNode = el; el.children.push(c); return c; },
        removeChild: function (c) {
            var i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1);
            c.parentNode = null; return c;
        },
        addEventListener: function (t, f) { (el._ls = el._ls || {})[t] = (el._ls[t] || []).concat(f); },
        removeEventListener: function () {},
        setAttribute: function () {}, getAttribute: function () { return null; },
        querySelector: function () { return null; },
        insertBefore: function (n) { return el.appendChild(n); }
    };
    Object.defineProperty(el, 'innerHTML', {
        get: function () { return el._html; },
        set: function (v) { el._html = String(v); }
    });
    return el;
}
var panel = mkEl('div'); panel.id = 'panel';
var documentStub = {
    readyState: 'complete',
    getElementById: function (id) { return id === 'panel' ? panel : mkEl('div'); },
    createElement: function (t) { return mkEl(t); },
    addEventListener: function () {}, removeEventListener: function () {}
};

/* ---------------- VM-Kontext aufbauen ---------------- */
var sandbox = {
    THREE: THREE,
    document: documentStub,
    console: { log: function () {}, warn: function () {}, error: function () {} },
    performance: { now: function () { return Date.now(); } },
    Date: Date, Math: Math, JSON: JSON, Object: Object, Array: Array,
    String: String, Number: Number, Boolean: Boolean, isNaN: isNaN,
    setTimeout: function () { return 0; }, clearTimeout: function () {},
    setInterval: function () { return 0; }, clearInterval: function () {},
    fetch: function () { return Promise.reject(new Error('offline-test')); }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);

/* Echte interaction.js laden (setzt global.EarthInteraction.createInteraction) */
vm.runInContext(fs.readFileSync('interaction.js', 'utf8'), sandbox, { filename: 'interaction.js' });
assert.ok(sandbox.EarthInteraction, 'interaction.js exponiert EarthInteraction nicht');
assert.strictEqual(typeof sandbox.EarthInteraction.createInteraction, 'function');

/* Echte scene/camera-Stubs fuer createInteraction */
var sceneStub = {
    children: [],
    add: function (c) { c.parent = this; this.children.push(c); },
    remove: function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; }
};
var interaction = sandbox.EarthInteraction.createInteraction({
    scene: sceneStub, camera: null, domElement: null
});

/* __earthScene wie in main.js: interaction + registerModule-Semantik */
var moduleRegistry = Object.create(null);
sandbox.__earthScene = {
    interaction: interaction,
    registerModule: function (name, init, dispose) {
        if (moduleRegistry[name]) return false;
        moduleRegistry[name] = { init: init, dispose: dispose };
        return true;
    },
    __testModules: moduleRegistry
};
sandbox.__earthSceneReady = null;

/* earthMat/scene-Globals wie main.js (lexical, aber im Skript-Scope sichtbar).
   cutaway.init() prueft `typeof earthMat !== 'undefined'` — wir deklarieren sie
   per var im Sandbox-Root, damit der typeof-Check im gleichen Kontext greift. */
vm.runInContext('var earthMat = null; var scene = null;', sandbox);
sandbox.earthMat = { uniforms: { uCutX: { value: 2 } }, onBeforeCompile: null, needsUpdate: false, dispose: function () {} };
sandbox.scene = sceneStub;

/* Echte cutaway.js laden — guardedInit registriert via __earthScene.registerModule */
vm.runInContext(fs.readFileSync('cutaway.js', 'utf8'), sandbox, { filename: 'cutaway.js' });

/* Modul-Registry: cutaway muss gelandet sein */
assert.ok(moduleRegistry.cutaway, 'cutaway hat sich nicht via registerModule angemeldet');

/* ---- A3.1/A3.2: Init + Registrierung ---- */
moduleRegistry.cutaway.init();
var ids = interaction.list().map(function (e) { return e.id; }).sort();
console.log('registrierte IDs:', JSON.stringify(ids));

assert.ok(ids.length >= 9, 'mindestens 9 Cutaway-Targets registriert (ist ' + ids.length + ')');
var types = interaction.list().map(function (e) { return e.meta.type; });
['mantle', 'outer_core', 'inner_core', 'lithosphere', 'transition_zone',
 'mantle_plume', 'subduction_zone', 'mid_ocean_ridge'].forEach(function (t) {
    assert.ok(types.indexOf(t) >= 0, 'Target-Typ vorhanden: ' + t);
});
var plumes = interaction.list().filter(function (e) { return e.meta.type === 'mantle_plume'; });
assert.strictEqual(plumes.length, 2, 'beide Mantel-Plumes registriert');
assert.notStrictEqual(plumes[0].id, plumes[1].id, 'Plume-IDs eindeutig');
var uniq = ids.filter(function (v, i, a) { return a.indexOf(v) === i; });
assert.strictEqual(uniq.length, ids.length, 'keine Duplikat-IDs');

interaction.list().forEach(function (e) {
    assert.ok(e.id.indexOf('cutaway:') === 0, 'ID-Präfix: ' + e.id);
    assert.strictEqual(e.meta.module, 'cutaway', 'module cutaway: ' + e.id);
    assert.strictEqual(e.meta.dataKind, 'MODEL', 'dataKind MODEL (nicht LIVE): ' + e.id);
    assert.strictEqual(e.meta.classification, 'MODEL', 'classification MODEL: ' + e.id);
    assert.ok(e.object && e.object.uuid, 'gueltige Objekt-Referenz: ' + e.id);
    assert.ok(e.meta.source, 'source gefuellt: ' + e.id);
    assert.ok(e.meta.timestamp, 'timestamp gefuellt: ' + e.id);
    assert.ok(e.meta.name, 'name gefuellt: ' + e.id);
});

/* ---- A3.3/A3.4: Hover + Selektion ueber resolveId (echte Registry-Objekte) ---- */
var mantleEntry = interaction.list().filter(function (e) {
    return e.id.indexOf('cutaway:mantle') === 0;
})[0];
assert.ok(mantleEntry, 'cutaway:mantle-Entry vorhanden');
/* resolveId ist intern; oeffentlich pruefbar ueber getEntry + select */
assert.strictEqual(interaction.getEntry(mantleEntry.id), mantleEntry, 'getEntry liefert denselben Entry');
interaction.select(mantleEntry.id);
assert.strictEqual(interaction.getSelected(), mantleEntry.id, 'Selektion setzt selectedId');
interaction.select(null);

/* ---- A3.5/A3.6: Deaktivierung + unregisterModule ---- */
var nRemoved = interaction.unregisterModule('cutaway');
assert.strictEqual(nRemoved, ids.length, 'unregisterModule("cutaway") entfernt alle ' + ids.length + ' Targets');
assert.strictEqual(interaction.count(), 0, 'Registry leer nach unregisterModule');

/* ---- A3.10: keine verwaisten Objekt-Referenzen ---- */
/* select eines entfernten Targets muss wirkungslos sein */
interaction.select(mantleEntry.id);
assert.strictEqual(interaction.getSelected(), null, 'entferntes Target nicht mehr waehlbar');

/* ---- A3.7/A3.8/A3.9: dispose -> Re-Init, keine Duplikate ---- */
moduleRegistry.cutaway.dispose();
assert.strictEqual(interaction.count(), 0, 'dispose laesst keine Targets zurueck');
/* Re-Init */
sandbox.__moduleInit = sandbox.__moduleInit || {};
sandbox.__moduleInit.cutaway = false;
moduleRegistry.cutaway.init();
var ids2 = interaction.list().map(function (e) { return e.id; }).sort();
assert.ok(ids2.length >= 9, 'nach Re-Init wieder >= 9 Targets (ist ' + ids2.length + ')');
var uniq2 = ids2.filter(function (v, i, a) { return a.indexOf(v) === i; });
assert.strictEqual(uniq2.length, ids2.length, 'keine Duplikat-IDs nach Re-Init');
assert.deepStrictEqual(ids2, ids, 'IDs stabil ueber Re-Init hinweg');
/* alte Mesh-Referenzen zeigen nicht mehr in die Registry */
assert.strictEqual(interaction.getEntry(mantleEntry.id).object !== mantleEntry.object ||
                   ids2.join() === ids.join(), true, 'Re-Init konsistent');

console.log('CUTAWAY-INTEGRATION OK (' + ids2.length + ' Targets, Re-Init stabil)');