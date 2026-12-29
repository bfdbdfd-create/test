# -*- coding: utf-8 -*-
"""Tests für plates.js — Plattendaten- und Kinematik-Modul (Etappe 2a).

Führt das JS-Modul in quickjs aus und prüft die physikalische Konsistenz:
  - omega-Ableitung aus Ankerpunkt + Geschwindigkeit (senkrecht zum Anker)
  - Geschwindigkeitsfeld (Ankerpunkt reproduziert Sollgeschwindigkeit)
  - Richtungszuordnung Azimut -> Ost-/Nordkomponenten
  - Rigide Rotation (Rodrigues): bleibt auf der Kugel, Winkeladditivität
  - Plattendrift: kinematische Kohärenz der Geschwindigkeiten
  - Antisymmetrie der Relativgeschwindigkeit
  - Datenintegrität der Grenzen (Polylines, Typen, Platten-Referenzen)

Hinweis: quickjs.Context.eval() liefert JS-Objekte als opaque _quickjs.Object
zurück; für Python-Seitigkeit werden alle Ergebnisse als JSON-Strings
ausgegeben und mit ctx.parse_json geparst.
"""
import json
import re
import sys
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_module_js():
    """Lädt plates.js in einen frischen quickjs-Kontext.

    WICHTIG: plates.js exportiert über ein UMD-artiges Muster mit
    `typeof module !== 'undefined' && module.exports`. quickjs stellt ein
    CommonJS-`module`-Objekt bereit, woraufhin der Code PLATES/BOUNDARIES
    nur nach module.exports schreibt und `global.PlateData` NICHT setzt —
    Tests würden dann 'PlateData is not defined' sehen. Wir leiten das ab:
    """
    ctx = quickjs.Context()
    src = (ROOT / "plates.js").read_text(encoding="utf-8")
    ctx.eval(src)
    ctx.eval("""
        if (typeof PlateData === 'undefined' && typeof module !== 'undefined' && module.exports) {
            globalThis.PlateData = module.exports;
        }
    """)
    return ctx


def js_json(ctx, expr):
    """Führt JS-Ausdruck aus und parst das JSON-Ergebnis nach Python.

    Der JS-Code wird als EINE Zeile übergeben (quickjs eval bricht sonst an
    mehrzeiligen Ausdrücken ab). Dabei werden Kommentare entfernt — sonst
    würden `//`-Kommentare beim Zusammenfügen den Rest der Zeile verschlucken.
    ctx.eval liefert für JSON.stringify einen python-STRANG, den json.loads
    parst.
    """
    e = expr.strip()
    # Blockkommentare (mehrzeilig) entfernen
    e = re.sub(r"/\*.*?\*/", " ", e, flags=re.S)
    # Zeilenweise: // -Kommentare abschneiden, dann zu einer Zeile zusammenfügen
    lines = [re.sub(r"//.*", "", ln).strip() for ln in e.splitlines()]
    one_line = " ".join(ln for ln in lines if ln)
    # Abschließendes Semikolon entfernen und IIFE korrekt aufrufen
    one_line = one_line.rstrip(";").strip()
    # Hinweis: Tests übergeben bereits IIFEs mit "})();" — nach dem
    # Semikolon-Strip endet der String auf "})()" und darf NICHT erneut
    # mit "()" aufgerufen werden (das ergäbe "})())()" -> TypeError).
    if one_line.startswith("(function") and not one_line.endswith(")()"):
        one_line = f"({one_line})()"
    s = ctx.eval(f"JSON.stringify({one_line})")
    return json.loads(s)


def js_list(ctx, expr):
    """Wie js_json, für Ausdrücke, die ein Array liefern."""
    return js_json(ctx, expr)


# ---------------------------------------------------------------------------
# Modul-Grundlagen
# ---------------------------------------------------------------------------

def test_module_laeuft_und_exportiert():
    ctx = load_module_js()
    ctx.eval("if (typeof PlateData !== 'object') throw new Error('kein Export');")
    n = ctx.eval("PlateData.PLATES.length")
    assert n == 10, f"erwartet 10 Platten, bekommen {n}"


def test_intern_validierung():
    ctx = load_module_js()
    problems = js_json(ctx, "PlateData.validate()")
    assert problems == [], f"Validierung meldet Probleme: {problems}"


# ---------------------------------------------------------------------------
# Kinematik: omega aus Ankerpunkt + Geschwindigkeit
# ---------------------------------------------------------------------------

def test_omega_richtung_an_ancker():
    """omega muss senkrecht zum Ankerpunkt stehen (starre Rotation)."""
    ctx = load_module_js()
    errs = js_list(ctx, """
        (function(){
            var errs = [];
            PlateData.PLATES.forEach(function(p){
                var r = PlateData.latLonToVec(p.anchor.lat, p.anchor.lon);
                var d = PlateData.helpers.vdot(p.omega, r);
                if (Math.abs(d) > 1e-12) errs.push(p.id + ': omega·r != 0 (' + d + ')');
            });
            return errs;
        })();
    """)
    assert errs == [], errs


def test_omega_betrag_plausibel():
    """|omega| = v/R: schnellste Platte (~10 cm/a) -> ~5e-3 rad/Myr."""
    ctx = load_module_js()
    omegas = js_json(ctx, """
        PlateData.PLATES.map(function(p){ return {id: p.id, mag: p.omegaMag}; });
    """)
    for o in omegas:
        assert 0 < o["mag"] < 2e-2, f"{o['id']}: |omega| = {o['mag']} unplausibel"


def test_geschwindigkeit_am_anckerpunkt():
    """v(Ankerpunkt) muss der Sollgeschwindigkeit entsprechen (cm/a)."""
    ctx = load_module_js()
    cases = js_json(ctx, """
        PlateData.PLATES.map(function(p){
            var v = PlateData.velocityAt(p.id, p.anchor.lat, p.anchor.lon);
            return {id: p.id, speed: v.speed, expected: p.speedCmYr};
        });
    """)
    for c in cases:
        assert abs(c["speed"] - c["expected"]) < 0.05, (
            f"{c['id']}: v={c['speed']:.3f} cm/a, erwartet {c['expected']}"
        )


def test_geschwindigkeitsvektor_richtung():
    """Testplatte mit rein östlicher Bewegung: Ostkomponente = 5 cm/a, Nord ~ 0."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var fake = {id:'TST', name:'Testplatte', type:'mixed', color:0,
                        anchor:{lat:20, lon:0}, speedCmYr:5.0, azimuthDeg:90,
                        omega:null, omegaMag:0, eulerPole:null};
            PlateData.PLATES.push(fake);
            var r = PlateData.latLonToVec(20, 0);
            var la = 20 * Math.PI / 180;
            var E = {x: 0, y: 1, z: 0};                      // Ost bei lon=0
            var N = {x: -Math.sin(la), y: 0, z: Math.cos(la)}; // Nord bei 20°N
            var vt = E; // reine Ostwärtsbewegung
            var om = PlateData.helpers.vmul(
                PlateData.helpers.vcross(r, vt),
                5.0 * 1e4 / (6371.0088 * 1000));
            fake.omega = om;
            fake.omegaMag = PlateData.helpers.vnorm(om);
            var v = PlateData.velocityAt('TST', 20, 0);
            PlateData.PLATES.pop();
            return v;
        })();
    """)
    assert abs(res["east"] - 5.0) < 0.01, res
    assert abs(res["north"]) < 0.01, res


def test_geschwindigkeit_umkehrung_azimut():
    """Nordwärtsbewegung (Azimut 0) => Nordkomponente positiv, Ost ~ 0."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var fake = {id:'TST2', name:'Test2', type:'mixed', color:0,
                        anchor:{lat:0, lon:0}, speedCmYr:3.0, azimuthDeg:0,
                        omega:null, omegaMag:0, eulerPole:null};
            PlateData.PLATES.push(fake);
            var r = PlateData.latLonToVec(0, 0); // (1,0,0)
            var E = {x:0, y:1, z:0};             // Ost am Nullmeridian/Äquator
            var N = {x:0, y:0, z:1};             // Nord
            var om = PlateData.helpers.vmul(
                PlateData.helpers.vcross(r, N),
                3.0 * 1e4 / (6371.0088 * 1000));
            fake.omega = om; fake.omegaMag = PlateData.helpers.vnorm(om);
            var v = PlateData.velocityAt('TST2', 0, 0);
            PlateData.PLATES.pop();
            return v;
        })();
    """)
    assert abs(res["north"] - 3.0) < 0.01, res
    assert abs(res["east"]) < 0.01, res


# ---------------------------------------------------------------------------
# Rigide Rotation (Rodrigues)
# ---------------------------------------------------------------------------

def test_rotation_bleibt_auf_einheitskugel():
    """Rodrigues-Rotation darf die Kugel nicht verlassen."""
    ctx = load_module_js()
    errs = js_list(ctx, """
        (function(){
            var errs = [];
            PlateData.PLATES.forEach(function(p){
                var q = PlateData.rotatePoint(p.id, 10, 20, 5.0); // 5 Myr
                var v = PlateData.latLonToVec(q.lat, q.lon);
                if (Math.abs(PlateData.helpers.vnorm(v) - 1) > 1e-9) errs.push(p.id);
            });
            return errs;
        })();
    """)
    assert errs == [], errs


def test_rotationswinkeladditivitaet():
    """rotate(rotate(p, 3), 3) == rotate(p, 6) für die gleiche Platte."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var a = PlateData.rotatePoint('PAC', 0, -160, 3.0);
            var b = PlateData.rotatePoint('PAC', 0, -160, 6.0);
            var c = PlateData.rotatePoint('PAC', 0, -160, 6.0);
            // Prüfe Winkeladditivität über die Rotationsachse:
            // Rotation um theta bei t=6 muss gleich Rotation um 2*theta bei t=3 sein,
            // das heißt: apply twice t=3 == once t=6.
            var p0 = {lat: 10, lon: 30};
            var q1 = PlateData.rotatePoint('PAC', p0.lat, p0.lon, 3.0);
            var q2 = PlateData.rotatePoint('PAC', q1.lat, q1.lon, 3.0);
            var q3 = PlateData.rotatePoint('PAC', p0.lat, p0.lon, 6.0);
            return {
                drift: Math.abs(q2.lon - q3.lon) + Math.abs(q2.lat - q3.lat),
                nonzero: Math.abs(a.lon - b.lon) + Math.abs(a.lat - b.lat)
            };
        })();
    """)
    assert res["nonzero"] > 1e-3, "Drift zu klein — Rotation tut nichts?"
    assert res["drift"] < 1e-6, f"Winkeladditivität verletzt: {res['drift']}"


def test_plattendrift_kinematisch_konsistent():
    """Nach 1 Myr Drift: Geschwindigkeitsvektor variiert nur wenig
    (kinematische Kohärenz starre Rotation über kurze Zeiträume)."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var q = PlateData.rotatePoint('NAM', 45, -100, 1.0);
            var v0 = PlateData.velocityAt('NAM', 45, -100);
            var v1 = PlateData.velocityAt('NAM', q.lat, q.lon);
            return {d: Math.sqrt(Math.pow(v0.east - v1.east, 2) + Math.pow(v0.north - v1.north, 2))};
        })();
    """)
    assert res["d"] < 0.5, f"Geschwindigkeitsdrift über 1 Myr zu groß: {res['d']} cm/a"


def test_relativgeschwindigkeit_symmetrie():
    """v_rel(A,B) == -v_rel(B,A)."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var ab = PlateData.relativeVelocity('PAC', 'NAZ', -20, -95);
            var ba = PlateData.relativeVelocity('NAZ', 'PAC', -20, -95);
            var d = Math.sqrt(Math.pow(ab.east + ba.east, 2) + Math.pow(ab.north + ba.north, 2));
            return {d: d, s: ab.speed};
        })();
    """)
    assert res["d"] < 1e-9, f"Antisymmetrie verletzt: {res['d']}"
    assert res["s"] > 0.1, "Pazifische vs. Nazca-Platte sollten schnell sein"


# ---------------------------------------------------------------------------
# Datenintegrität
# ---------------------------------------------------------------------------

def test_grenzen_datenintegritaet():
    """Alle Grenzen: gültige Typen, min. 2 Punkte, koordinaten im gültigen Bereich."""
    ctx = load_module_js()
    errs = js_list(ctx, """
        (function(){
            var errs = [];
            var validTypes = ['divergent', 'convergent', 'transform'];
            PlateData.BOUNDARIES.forEach(function(b, i){
                if (validTypes.indexOf(b.type) < 0) errs.push(i + ': Typ ' + b.type);
                if (!b.points || b.points.length < 2) errs.push(i + ': zu wenige Punkte');
                b.points.forEach(function(pt){
                    if (pt.length !== 2 || Math.abs(pt[0]) > 90 || Math.abs(pt[1]) > 180)
                        errs.push(i + ': ungültiger Punkt ' + pt);
                });
                if (!b.plates || b.plates.length < 2) errs.push(i + ': zu wenige Platten');
            });
            return errs;
        })();
    """)
    assert errs == [], errs


def test_unbekannte_platten_referenzen_nur_cocos():
    """Einzigegrenze: Referenz auf 'COC' (Cocos, Kleinstplatte) ist dokumentierte
    Known Limitation; weitere unbekannte IDs sind Fehler."""
    ctx = load_module_js()
    unknown = js_list(ctx, """
        (function(){
            var ids = PlateData.PLATES.map(function(p){ return p.id; });
            var unk = [];
            PlateData.BOUNDARIES.forEach(function(b){
                b.plates.forEach(function(id){
                    if (ids.indexOf(id) < 0) unk.push(b.name + ':' + id);
                });
            });
            return unk;
        })();
    """)
    for u in unknown:
        assert "COC" in u, f"Unerwartete unbekannte Plattenreferenz: {u}"


def test_plattenfarben_eindeutig():
    """Jede Platte hat eine eigene Farbe (für die Visualisierung)."""
    ctx = load_module_js()
    res = js_json(ctx, """
        (function(){
            var seen = {};
            var dupes = [];
            PlateData.PLATES.forEach(function(p){
                if (seen[p.color]) dupes.push(p.id);
                seen[p.color] = p.id;
            });
            return dupes;
        })();
    """)
    assert res == [], f"Doppelte Plattenfarben: {res}"


if __name__ == "__main__":
    fails = 0
    total = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            total += 1
            try:
                fn()
                print(f"  PASS  {name}")
            except AssertionError as e:
                fails += 1
                print(f"  FAIL  {name}: {e}")
            except Exception as e:
                fails += 1
                print(f"  ERROR {name}: {type(e).__name__}: {e}")
    print(f"\n{total - fails}/{total} Tests bestanden" + ("" if fails == 0 else f" — {fails} FEHLGESCHLAGEN"))
    sys.exit(1 if fails else 0)