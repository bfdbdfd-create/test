# -*- coding: utf-8 -*-
"""Tests für volcano.js — Vulkan-/Magma-Simulator (Etappe 4).

Führt das JS-Modul in quickjs aus (Physik-Teil läuft ohne DOM/THREE) und prüft:
  - Koordinaten-Konversion (latLonToVec <-> vecToLatLon)
  - Viskosität aus SiO2 (monoton, Größenordnung, Grenzen)
  - Magma-Kammer-Füllstand (Start, Nachfüllung, Sättigung bei 1)
  - Eruptionsindex (monoton in Füllstand, Grenzen 0..1)
  - VEI aus Volumen (monoton, begrenzt 0..8)
  - Säulenhöhe <-> VEI (Umkehrfunktion, Monotonie, Größenordnung)
  - Aschereichenweite (monoton in VEI und Wind)
  - Klassifikation (Grenzen hawaiianisch..ultraplinianisch, Plinian-Flag)
  - erupt() Vollereignis (Konsistenz, Veb aus Kammer)
  - Katalog-Validität + Einordnung an Subduktionszonen
"""
import json
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_ctx():
    ctx = quickjs.Context()
    src = (ROOT / "volcano.js").read_text(encoding="utf-8")
    ctx.eval(src)
    return ctx


def js_json(ctx, expr):
    s = ctx.eval(f"JSON.stringify({expr})")
    return json.loads(s)


# ---------------------------------------------------------------------------
# Koordinaten
# ---------------------------------------------------------------------------

def test_latlon_null_prime():
    ctx = load_ctx()
    v = js_json(ctx, "VolcanoSim.latLonToVec(0, 0, 1)")
    assert abs(v["x"] - 1.0) < 1e-9 and abs(v["y"]) < 1e-9 and abs(v["z"]) < 1e-9


def test_roundtrip_latlon():
    ctx = load_ctx()
    for lat, lon in [(35.36, 138.73), (-7.54, 110.44), (40.82, 14.43), (0, -179.9)]:
        ll = js_json(ctx, f"VolcanoSim.vecToLatLon(VolcanoSim.latLonToVec({lat}, {lon}, 1))")
        assert abs(ll["lat"] - lat) < 1e-6, (lat, lon, ll)
        dlon = abs(ll["lon"] - lon) % 360
        if dlon > 180:
            dlon = 360 - dlon
        assert dlon < 1e-6, (lat, lon, ll)


# ---------------------------------------------------------------------------
# Viskosität
# ---------------------------------------------------------------------------

def test_viscosity_monotonic_in_sio2():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=-1, ok=true; for (var s=0.45; s<=0.76; s+=0.01){ var v=VolcanoSim.viscosityFromSiO2(s); if (v<=prev) ok=false; prev=v;} return ok;})()")
    assert r is True


def test_viscosity_magnitudes():
    ctx = load_ctx()
    r = js_json(ctx, "({basalt: VolcanoSim.viscosityFromSiO2(0.45), rhyo: VolcanoSim.viscosityFromSiO2(0.76)})")
    assert r["basalt"] == 1e3 or abs(r["basalt"] - 1e3) < 1e-6, r
    # Rhyolith zäh: deutlich > 10^6 Pa·s (Dekaden-Skala)
    assert r["rhyo"] > 1e6 and r["rhyo"] < 1e10, r


# ---------------------------------------------------------------------------
# Magma-Kammer
# ---------------------------------------------------------------------------

def test_chamber_fill_start_and_saturation():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var v={chamberKm3:10, rechargeKm3yr:1}; return {t0: VolcanoSim.chamberFill(v,0), big: VolcanoSim.chamberFill(v, 1e6)};})()")
    assert abs(r["t0"] - 0.10) < 1e-9
    assert r["big"] == 1, r  # saturiert bei 1


def test_chamber_fill_monotonic_and_capped():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var v={chamberKm3:20, rechargeKm3yr:0.5}; var prev=0; for (var y=0; y<=10000; y+=100){ var f=VolcanoSim.chamberFill(v,y); if (f<prev || f>1) return false; prev=f;} return true;})()")
    assert r is True


# ---------------------------------------------------------------------------
# Eruptionsindex
# ---------------------------------------------------------------------------

def test_eruption_index_bounds_and_monotonic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var v={sio2:0.62, chamberKm3:30, rechargeKm3yr:0.3}; var prev=0; for (var f=0; f<=1.0001; f+=0.05){ var i=VolcanoSim.eruptionIndex(v,f); if (i<0||i>1||i<prev-1e-12) return false; prev=i;} return true;})()")
    assert r is True


def test_eruption_index_higher_for_silicic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var a={sio2:0.48, chamberKm3:30, rechargeKm3yr:0.3}; var b={sio2:0.70, chamberKm3:30, rechargeKm3yr:0.3}; return {low: VolcanoSim.eruptionIndex(a,0.8), high: VolcanoSim.eruptionIndex(b,0.8)};})()")
    assert r["high"] > r["low"], r


# ---------------------------------------------------------------------------
# VEI
# ---------------------------------------------------------------------------

def test_vei_from_volume_monotonic_and_bounded():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=0; for (var v=1e-6; v<=1000; v*=2){ var x=VolcanoSim.veiFromVolume(v); if (x<prev-1e-12 || x<0 || x>8) return false; prev=x;} return true;})()")
    assert r is True


def test_vei_known_anchor():
    ctx = load_ctx()
    v = js_json(ctx, "VolcanoSim.veiFromVolume(1)")
    assert abs(v - 4.0) < 1e-9  # 1 km3 -> VEI 4 (Modell-Verankerung)


# ---------------------------------------------------------------------------
# Säulenhöhe
# ---------------------------------------------------------------------------

def test_column_vei_roundtrip():
    ctx = load_ctx()
    # h(vei) = 0.5·2.5^(vei-2), Umkehrung per Ln (kein log2-Rundungsfehler)
    r = js_json(ctx, "(function(){for (var x=0; x<=8; x+=0.25){ var h=VolcanoSim.columnKmFromVei(x); var y=VolcanoSim.veiFromColumnKm(h); if (Math.abs(x-y)>1e-9) return false;} return true;})()")
    assert r is True


def test_column_monotonic_and_magnitude():
    ctx = load_ctx()
    r = js_json(ctx, "({v2: VolcanoSim.columnKmFromVei(2), v5: VolcanoSim.columnKmFromVei(5), v6: VolcanoSim.columnKmFromVei(6)})")
    assert r["v2"] < r["v5"] < r["v6"]
    assert abs(r["v2"] - 0.5) < 1e-9, r        # Verankerung VEI 2 = 0.5 km
    assert abs(r["v5"] - 0.5 * 2.5 ** 3) < 1e-9, r   # VEI 5 = 7.8 km (Modellformel)
    assert 15 < r["v6"] < 25, r                # VEI 6 ~ 19.5 km (plinian-nah)


# ---------------------------------------------------------------------------
# Asche
# ---------------------------------------------------------------------------

def test_ash_spread_monotonic():
    ctx = load_ctx()
    r1 = js_json(ctx, "VolcanoSim.ashSpreadKm(4, 10)")
    r2 = js_json(ctx, "VolcanoSim.ashSpreadKm(5, 10)")
    r3 = js_json(ctx, "VolcanoSim.ashSpreadKm(5, 40)")
    assert r2 > r1
    assert r3 > r2
    assert r1 >= 0


# ---------------------------------------------------------------------------
# Klassifikation
# ---------------------------------------------------------------------------

def test_classification_boundaries():
    ctx = load_ctx()
    r = js_json(ctx, "({a: VolcanoSim.classifyEruption(1), b: VolcanoSim.classifyEruption(2.5), c: VolcanoSim.classifyEruption(3.5), d: VolcanoSim.classifyEruption(4.5), e: VolcanoSim.classifyEruption(8)})")
    assert r["a"] == "hawaiianisch"
    assert r["b"] == "strombolianisch"
    assert r["c"] == "vulkanisch"
    assert r["d"].startswith("plinianisch")
    assert r["e"] == "ultraplinianisch"


def test_plinian_flag():
    ctx = load_ctx()
    r = js_json(ctx, "({lo: VolcanoSim.isPlinian(3.5), hi: VolcanoSim.isPlinian(4)})")
    assert r["lo"] is False and r["hi"] is True


# ---------------------------------------------------------------------------
# erupt()
# ---------------------------------------------------------------------------

def test_erupt_consistency():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var v=VolcanoSim.byId('pinatubo'); var e=VolcanoSim.erupt(v, 0.9); return {veb: e.vebKm3, vei: e.vei, col: e.columnKm, ash: e.ashKm, type: e.type, plinian: e.plinian};})()")
    # 0.9 * 60 - 0.15*60 = 45 km3
    assert abs(r["veb"] - 45.0) < 1e-9, r
    # VEI = 2·log10(45)+4 = 5.3064... (< 8, kein Clip)
    import math
    expected_vei = 2 * math.log10(45) + 4
    assert abs(r["vei"] - expected_vei) < 1e-9, r
    assert r["col"] > 10, r            # VEI >5 -> große Säule
    assert r["plinian"] is True
    assert "plinianisch" in r["type"]


def test_erupt_small_fill_no_vei():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var v=VolcanoSim.byId('etna'); var e=VolcanoSim.erupt(v, 0.1); return {veb: e.vebKm3, vei: e.vei, col: e.columnKm};})()")
    assert r["veb"] == 0
    assert r["vei"] == 0
    assert abs(r["col"] - 0.08) < 1e-9  # VEI 0 -> 0.08 km (0.5/2.5^2, Formel)


# ---------------------------------------------------------------------------
# Katalog
# ---------------------------------------------------------------------------

def test_catalog_valid():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var bad=[]; VolcanoSim.VOLCANOES.forEach(function(v){ if (!(v.lat>=-90&&v.lat<=90) || !(v.lon>=-180&&v.lon<=180) || !(v.sio2>=0.45&&v.sio2<=0.76) || v.chamberKm3<=0 || v.rechargeKm3yr<=0 || v.lastVei<0 || v.lastVei>8 || !v.id || !v.name) bad.push(String(v.id)); }); return {n: VolcanoSim.VOLCANOES.length, bad: bad};})()")
    assert r["n"] >= 10
    assert r["bad"] == []


def test_volcanoes_at_subduction_zones():
    # Pinatubo (15.13N,120.35E) und Merapi (-7.54,110.44) liegen ~2300 km
    # auseinander (Philippinensee/Java-Graben) — Plausibilitätsanker.
    ctx = load_ctx()
    d = js_json(ctx, "VolcanoSim.greatCircleKm(15.13, 120.35, -7.54, 110.44)")
    assert 2600 < d < 2900, d


def test_vesuv_near_pompeii_reference():
    # Vesuv real 40.821N 14.426E — Katalogwerte dürfen nicht abweichen.
    ctx = load_ctx()
    v = js_json(ctx, "VolcanoSim.byId('vesuv')")
    assert abs(v["lat"] - 40.82) < 0.05 and abs(v["lon"] - 14.43) < 0.05


# ---------------------------------------------------------------------------
# Integration
# ---------------------------------------------------------------------------

def test_index_html_includes_volcano():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert '<script src="volcano.js"></script>' in html
    assert html.index("volcano.js") > html.index("quake.js")  # nach quake.js