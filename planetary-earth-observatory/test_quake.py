# -*- coding: utf-8 -*-
"""Tests für quake.js — Erdbeben-Simulator (Etappe 3).

Führt das JS-Modul in quickjs aus (Physik-Teil läuft ohne DOM/THREE) und prüft:
  - Koordinaten-Konversion (latLonToVec <-> vecToLatLon)
  - Großkreisabstand (Haversine, Symmetrie, Sonderfälle)
  - Laufzeitkurven (P < S < L, monotone Zunahme, Hypozentronabhängigkeit)
  - Seismogramm (Punkt-before-P null, Amplituden-Anordnung, Determinismus)
  - Preset-Stations-Distanzen und Magnituden-Skalierung
"""
import json
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_ctx():
    ctx = quickjs.Context()
    src = (ROOT / "quake.js").read_text(encoding="utf-8")
    ctx.eval(src)
    return ctx


def js_json(ctx, expr):
    """Wie test_plates.js_json: einzeiliger Ausdruck, Ergebnis als JSON."""
    s = ctx.eval(f"JSON.stringify({expr})")
    return json.loads(s)


# ---------------------------------------------------------------------------
# Koordinaten
# ---------------------------------------------------------------------------

def test_latlon_null_prime():
    ctx = load_ctx()
    v = js_json(ctx, "QuakeSim.latLonToVec(0, 0, 1)")
    assert abs(v["x"] - 1.0) < 1e-9 and abs(v["y"]) < 1e-9 and abs(v["z"]) < 1e-9


def test_latlon_north_pole():
    ctx = load_ctx()
    v = js_json(ctx, "QuakeSim.latLonToVec(90, 0, 1)")
    assert abs(v["y"] - 1.0) < 1e-9 and abs(v["x"]) < 1e-9


def test_roundtrip_latlon():
    ctx = load_ctx()
    for lat, lon in [(38.3, 142.4), (-33.45, -70.66), (0, -179.9), (61.2, 149.9)]:
        ll = js_json(ctx, f"QuakeSim.vecToLatLon(QuakeSim.latLonToVec({lat}, {lon}, 1))")
        assert abs(ll["lat"] - lat) < 1e-6, (lat, lon, ll)
        # Längengrad modulbar: atan2 liefert [-180,180]
        dlon = abs(ll["lon"] - lon) % 360
        if dlon > 180:
            dlon = 360 - dlon
        assert dlon < 1e-6, (lat, lon, ll)


def test_vec_unit_length():
    ctx = load_ctx()
    n = js_json(ctx, "(function(){var v=QuakeSim.latLonToVec(51.5,0,2.5); return Math.sqrt(v.x*v.x+v.y*v.y+v.z*v.z);})()")
    assert abs(n - 2.5) < 1e-9


# ---------------------------------------------------------------------------
# Großkreisabstand
# ---------------------------------------------------------------------------

def test_great_circle_known_distance():
    # Wien -> Zürich ~ 590 km (real ca. 592 km Luftlinie)
    ctx = load_ctx()
    d = js_json(ctx, "QuakeSim.greatCircleKm(48.25,16.36,47.38,8.54)")
    assert 560 < d < 620, d


def test_great_circle_antipode():
    ctx = load_ctx()
    d = js_json(ctx, "QuakeSim.greatCircleKm(0,0,0,180)")
    assert abs(d - 20015.1) < 5, d  # pi * 6371 ~ 20015 km


def test_great_circle_symmetry_and_zero():
    ctx = load_ctx()
    r = js_json(ctx, "({a: QuakeSim.greatCircleKm(10,20,30,40), b: QuakeSim.greatCircleKm(30,40,10,20), c: QuakeSim.greatCircleKm(10,20,10,20)})")
    assert abs(r["a"] - r["b"]) < 1e-9
    assert r["c"] == 0


# ---------------------------------------------------------------------------
# Laufzeitkurven
# ---------------------------------------------------------------------------

def test_travel_times_ordering():
    ctx = load_ctx()
    tt = js_json(ctx, "QuakeSim.travelTimes(5000, 30)")
    assert tt["pSec"] < tt["sSec"] < tt["lSec"], tt
    # P bei 5000 km hypotentusa ~ 600 s (vPavg ~ 8-10 km/s)
    assert 400 < tt["pSec"] < 900, tt


def test_travel_times_monotonic_in_distance():
    ctx = load_ctx()
    seq = js_json(ctx, "(function(){var out=[]; for (var d=100; d<=15000; d+=1500) out.push(QuakeSim.travelTimes(d,10)); return out;})()")
    prev = None
    for tt in seq:
        if prev is not None:
            assert tt["pSec"] > prev["pSec"] and tt["sSec"] > prev["sSec"] and tt["lSec"] > prev["lSec"]
        prev = tt


def test_hypocentral_distance_includes_depth():
    ctx = load_ctx()
    a = js_json(ctx, "QuakeSim.hypocentralDist(1000, 0)")
    b = js_json(ctx, "QuakeSim.hypocentralDist(1000, 300)")
    assert b > a
    assert abs(b - (1000 ** 2 + 300 ** 2) ** 0.5) < 1e-9


def test_vs_lower_than_vp():
    ctx = load_ctx()
    ok = js_json(ctx, "QuakeSim.vSavg(3000) < QuakeSim.vPavg(3000) && QuakeSim.vPavg(3000) > 8 && QuakeSim.vPavg(3000) < 12")
    assert ok is True


# ---------------------------------------------------------------------------
# Seismogramm
# ---------------------------------------------------------------------------

def test_seismogram_quiet_before_p():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var s=QuakeSim.makeSeismogram(3000,30,7); var mx=0; for (var i=0;i<s.samples.length;i++){var sp=s.samples[i]; if (sp.t < s.arrivals.p - 2 && Math.abs(sp.v) > mx) mx = Math.abs(sp.v);} return {mx: mx, amp: s.amp};})()")
    assert r["mx"] < 0.15 * r["amp"]


def test_seismogram_arrival_order():
    ctx = load_ctx()
    a = js_json(ctx, "QuakeSim.makeSeismogram(8000, 50, 8).arrivals")
    assert a["p"] < a["s"] < a["l"], a


def test_seismogram_deterministic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var a=QuakeSim.makeSeismogram(4000,20,6.5,7); var b=QuakeSim.makeSeismogram(4000,20,6.5,7); var c=QuakeSim.makeSeismogram(4000,20,6.5,8); var same=true, diff=false; for (var i=0;i<a.samples.length;i+=37){ if (a.samples[i].v !== b.samples[i].v) same=false; if (Math.abs(a.samples[i].v - c.samples[i].v) > 1e-12) diff=true; } return {same:same, diff:diff};})()")
    assert r["same"] is True, "gleiches Seed => identisches Seismogramm"
    assert r["diff"] is True, "unterschiedliche Seed => unterschiedliches Rauschen"


def test_seismogram_amplitude_grows_with_magnitude():
    ctx = load_ctx()
    r = js_json(ctx, "({m6: QuakeSim.makeSeismogram(2000,20,6).amp, m8: QuakeSim.makeSeismogram(2000,20,8).amp})")
    assert r["m8"] > r["m6"]
    # Faktor 10^(0.5*ΔM): M6 -> M8 ist ΔM=2 => 10× (Log-Skala, Bolt-Richtwert)
    assert abs(r["m8"] / r["m6"] - 10) < 0.5, r


def test_seismogram_amplitude_decays_with_distance():
    ctx = load_ctx()
    r = js_json(ctx, "({near: QuakeSim.ampAt(500, 7), far: QuakeSim.ampAt(12000, 7)})")
    assert r["near"] > r["far"]


# ---------------------------------------------------------------------------
# Katalog
# ---------------------------------------------------------------------------

def test_presets_valid():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var bad=[]; QuakeSim.PRESETS.forEach(function(p){ if (!(p.lat>=-90&&p.lat<=90) || !(p.lon>=-180&&p.lon<=180) || p.depth<0 || p.depth>700 || p.mag<4 || p.mag>9.5) bad.push(p.id); }); return {n: QuakeSim.PRESETS.length, bad: bad};})()")
    assert r["n"] >= 5
    assert r["bad"] == []


def test_tohoku_to_wien_distance():
    # Real: Tokio-Wien ~ 8780 km
    ctx = load_ctx()
    d = js_json(ctx, "QuakeSim.greatCircleKm(38.297, 142.373, 48.25, 16.36)")
    assert 8400 < d < 9100, d


def test_stations_valid():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var bad=[]; QuakeSim.STATIONS.forEach(function(s){ if (!(s.lat>=-90&&s.lat<=90) || !(s.lon>=-180&&s.lon<=180) || !s.id || !s.name) bad.push(String(s.id)); }); return {n: QuakeSim.STATIONS.length, bad: bad};})()")
    assert r["n"] >= 6
    assert r["bad"] == []