# -*- coding: utf-8 -*-
"""Tests für time.js — Geologische Zeitmaschine (Etappe 6).

Physik-Teil in quickjs (ohne DOM/THREE):
  - Zeit-Achse: log/linear Position <-> Myr, Roundtrips, Grenzen, Monotonie
  - Events: Katalog, nextEvent/lastEvent-Grenzen
  - Ozeanweiten: Atlantik/Indik wachsen monoton, Pazifik schrumpft,
    Sättigung (Halbierungs-Exponential), Grenzen
  - platePositionsAt: Fallback leer ohne PlateData; mit PlateData-Stub
    echte Kinematik (rotatePoint-Kopplung)
  - index.html-Einbindung
"""
import json
import math
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_ctx(with_plate_stub=False):
    ctx = quickjs.Context()
    src = (ROOT / "time.js").read_text(encoding="utf-8")
    ctx.eval(src)
    if with_plate_stub:
        # Minimaler PlateData-Stub: rotatePoint dreht um 1°/Myr
        ctx.eval("""
            globalThis.PlateData = {
                PLATES: [
                    {id:'PAC', name:'Pazifische Platte', anchor:{lat:0, lon:-160}},
                    {id:'EUR', name:'Eurasische Platte', anchor:{lat:55, lon:60}}
                ],
                rotatePoint: function(id, lat, lon, t){
                    return {lat: lat, lon: lon + 0.01 * t};  // 0.01°/Myr nach ost
                }
            };
        """)
    return ctx


def js_json(ctx, expr):
    return json.loads(ctx.eval(f"JSON.stringify({expr})"))


# ---------------------------------------------------------------------------
# Zeit-Achse
# ---------------------------------------------------------------------------

def test_log_axis_bounds():
    ctx = load_ctx()
    r = js_json(ctx, "({p0: TimeMachine.posToMyrLog(0), p1: TimeMachine.posToMyrLog(1), pm: TimeMachine.posToMyrLog(0.5), clip0: TimeMachine.posToMyrLog(-1), clip1: TimeMachine.posToMyrLog(2)})")
    assert abs(r["p0"] - 1) < 1e-9      # log-Untergrenze 1 Myr
    assert abs(r["p1"] - 500) < 1e-6    # Obergrenze 500 Myr (float-tolerant)
    assert abs(r["pm"] - math.exp((math.log(1) + math.log(500)) / 2)) < 1e-9  # Geometrisches Mittel
    assert r["clip0"] == 1 and abs(r["clip1"] - 500) < 1e-6


def test_log_axis_roundtrip():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var worst=0; for (var p=0; p<=1.0001; p+=0.01){ var m=TimeMachine.posToMyrLog(p); var q=TimeMachine.myrToPosLog(m); if (Math.abs(p-q)>worst) worst=Math.abs(p-q);} return worst;})()")
    assert r < 1e-9, r


def test_linear_axis():
    ctx = load_ctx()
    r = js_json(ctx, "({a: TimeMachine.posToMyrLinear(0), b: TimeMachine.posToMyrLinear(1), c: TimeMachine.posToMyrLinear(0.25), d: TimeMachine.myrToPosLinear(125)})")
    assert r["a"] == 0 and r["b"] == 500 and r["c"] == 125
    assert abs(r["d"] - 0.25) < 1e-9


def test_log_monotonic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=0; for (var p=0; p<=1; p+=0.01){ var m=TimeMachine.posToMyrLog(p); if (m<prev) return false; prev=m;} return true;})()")
    assert r is True


# ---------------------------------------------------------------------------
# Events
# ---------------------------------------------------------------------------

def test_events_sorted_and_valid():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=-1; var bad=[]; TimeMachine.EVENTS.forEach(function(e){ if (e.myr<prev || e.myr<0 || !e.id || !e.name || !e.desc) bad.push(String(e.id)); prev=e.myr;}); return {n: TimeMachine.EVENTS.length, bad: bad};})()")
    assert r["n"] >= 6
    assert r["bad"] == []


def test_next_and_last_event():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){return {n0: TimeMachine.nextEvent(0).id, n7: TimeMachine.nextEvent(7).id, n999: TimeMachine.nextEvent(999).id, l7: TimeMachine.lastEvent(7).id, l0: TimeMachine.lastEvent(0).id};})()")
    assert r["n0"] == "kterr"
    assert r["n7"] == "transant"      # 10 Myr ist das nächste Event >= 7
    assert r["n999"] == "superpang"   # jenseits des letzten Events
    assert r["l7"] == "panamax"       # 3 Myr
    assert r["l0"] == "kterr"


def test_event_by_id():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){return {a: TimeMachine.eventById('indiasia').myr, b: TimeMachine.eventById('gibtsnicht')};})()")
    assert r["a"] == 25
    assert r["b"] is None


# ---------------------------------------------------------------------------
# Ozeanweiten
# ---------------------------------------------------------------------------

def test_ocean_widths_monotonic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prevA=0, prevI=0, prevP=1e9; for (var t=0; t<=500; t+=5){ var a=TimeMachine.oceanWidthKm('atlantik',t); var i=TimeMachine.oceanWidthKm('indik',t); var p=TimeMachine.oceanWidthKm('pazifik',t); if (a<prevA-1e-9 || i<prevI-1e-9 || p>prevP+1e-9) return false; prevA=a; prevI=i; prevP=p;} return true;})()")
    assert r is True


def test_ocean_width_anchors_and_saturation():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){return {atl0: TimeMachine.oceanWidthKm('atlantik',0), atl500: TimeMachine.oceanWidthKm('atlantik',500), atl120: TimeMachine.oceanWidthKm('atlantik',120), atl60: TimeMachine.oceanWidthKm('atlantik',60), atl600: TimeMachine.oceanWidthKm('atlantik',600), pac500: TimeMachine.oceanWidthKm('pazifik',500), ind0: TimeMachine.oceanWidthKm('indik',0), pac0: TimeMachine.oceanWidthKm('pazifik',0), bad: TimeMachine.oceanWidthKm('arktis', 10)};})()")
    assert r["atl0"] == 5800 and r["ind0"] == 6000 and r["pac0"] == 15000
    # tau=60: bei t=60 halbe Sättigung: 5800 + 900*0.5 (Atlantik weitet sich)
    assert abs(r["atl60"] - (5800 + 450)) < 1e-6, r
    # bei t=120 (2·tau): 75% Sättigung
    assert abs(r["atl120"] - (5800 + 675)) < 1e-6, r
    # Sättigung: t=500 ~ 99.7% von 900 km; Monoton wachsend bis Sättigung
    assert r["atl500"] > r["atl120"] > r["atl60"] > r["atl0"], r
    assert 6600 < r["atl500"] < 6710 and r["atl600"] < 6710, r
    # Pazifik schrumpft subduktionsdominant (amp negativ) Richtung 13800
    assert r["pac0"] > r["pac500"], r
    assert r["bad"] is None


def test_all_widths():
    ctx = load_ctx()
    r = js_json(ctx, "TimeMachine.allWidths(100)")
    assert len(r) == 3
    for w in r:
        assert w["widthKm"] > 0
        assert isinstance(w["name"], str)


# ---------------------------------------------------------------------------
# Plattendrift-Kopplung
# ---------------------------------------------------------------------------

def test_plate_positions_without_platedata():
    ctx = load_ctx()
    r = js_json(ctx, "TimeMachine.platePositionsAt(50)")
    assert r == []


def test_plate_positions_with_stub():
    ctx = load_ctx(with_plate_stub=True)
    r = js_json(ctx, "TimeMachine.platePositionsAt(100)")
    assert len(r) == 2
    pac = [x for x in r if x["id"] == "PAC"][0]
    # Stub: lon + 0.01°/Myr * 100 = +1.0°
    assert abs(pac["lon"] - (-159.0)) < 1e-6, pac
    assert abs(pac["lat"] - 0.0) < 1e-6


def test_negative_time_clamped():
    ctx = load_ctx()
    r = js_json(ctx, "TimeMachine.oceanWidthKm('atlantik', -100)")
    assert r == 5800  # t>=0 geglättet


# ---------------------------------------------------------------------------
# Integration
# ---------------------------------------------------------------------------

def test_index_html_includes_time():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert '<script src="time.js"></script>' in html
    assert html.index("time.js") > html.index("ocean.js")