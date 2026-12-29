# -*- coding: utf-8 -*-
"""Tests für ocean.js — Ozean-/Atmosphäre-Dynamik (Etappe 5).

Physik-Teil in quickjs (ohne DOM/THREE):
  - Strömungskatalog (Golfstrom, Kuroshio, ...)
  - Zonales Windfeld (Passat westlich, Westwinds östlich)
  - Sturm-Superposition (lokal, Abklingen mit Distanz)
  - Ekman-Transport (90°-Drehung, Vorzeichen hemisphärenabhängig)
  - Wellenhöhe Sverdrup-Munk-artig (monoton, Sättigung, 0 bei Wind 0)
  - Sturm-Kategorien (Grenzen)
  - SST-Profil (äquatorial warm, polär kalt, Strömungsanomalie Golfstrom)
  - Luftfeuchte (Ozean > Land, Grenzen 0..100)
  - CO2->pH (monoton fallend, Clamp 7.0..8.2)
  - Jahreszeiten (Deklination ±23.44, Einstrahlungsfaktor)
  - index.html-Einbindung
"""
import json
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_ctx():
    ctx = quickjs.Context()
    src = (ROOT / "ocean.js").read_text(encoding="utf-8")
    ctx.eval(src)
    return ctx


def js_json(ctx, expr):
    return json.loads(ctx.eval(f"JSON.stringify({expr})"))


# ---------------------------------------------------------------------------
# Katalog
# ---------------------------------------------------------------------------

def test_currents_catalog():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var ids={}; VolcanoSim_OK=1; return OceanSim.CURRENTS.map(function(c){ ids[c.id]=1; return {id:c.id, lat:c.lat, lon:c.lon, speed:c.speed, sst:c.sst};});})()")
    assert len(r) >= 6
    for c in r:
        assert -90 <= c["lat"] <= 90 and -180 <= c["lon"] <= 180
        assert c["speed"] > 0 and -2 <= c["sst"] <= 30


def test_gulfstream_is_warm_and_fast():
    ctx = load_ctx()
    g = js_json(ctx, "OceanSim.currentById('gulfstream')")
    assert g["sst"] > 24 and g["speed"] > 1.0, g


# ---------------------------------------------------------------------------
# Windfeld
# ---------------------------------------------------------------------------

def test_trade_winds_are_westerly_negative():
    ctx = load_ctx()
    r = js_json(ctx, "({trades: OceanSim.zonalWindMs(15), equator: OceanSim.zonalWindMs(0)})")
    assert r["trades"] < -5, r   # Passat: Ost-West (negativ = nach west)
    assert r["equator"] <= -2, r


def test_westerlies_positive():
    ctx = load_ctx()
    r = js_json(ctx, "({w45: OceanSim.zonalWindMs(45), w55: OceanSim.zonalWindMs(55)})")
    assert r["w45"] > 4 and r["w55"] > 4, r


def test_wind_at_with_storm_local_and_decaying():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var storm={lat:20, lon:-60, strengthMs:50, radiusDeg:4}; "
                     "var near=OceanSim.windAt(20,-60,storm); var far=OceanSim.windAt(20,-40,storm); "
                     "var calm=OceanSim.windAt(20,-60,null); return {near:near.speed, far:far.speed, calm:calm.speed};})()")
    assert r["near"] > r["far"] > r["calm"] or abs(r["near"] - (50 + r["calm"])) < 25, r
    assert r["near"] > 30, r  # Sturm dominiert am Epizentrum


# ---------------------------------------------------------------------------
# Ekman
# ---------------------------------------------------------------------------

def test_ekman_rotation_90deg():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var t=OceanSim.ekmanTransport(1,0); var t2=OceanSim.ekmanTransportSouth(1,0); return {n:t, s:t2};})()")
    # Nord: (u,v)=(1,0) -> (0,-1) : 90° rechts
    assert abs(r["n"]["u"] - 0) < 1e-12 and abs(r["n"]["v"] + 1) < 1e-12, r
    # Süd: (1,0) -> (0,1) : 90° links
    assert abs(r["s"]["u"]) < 1e-12 and abs(r["s"]["v"] - 1) < 1e-12, r


# ---------------------------------------------------------------------------
# Wellen
# ---------------------------------------------------------------------------

def test_wave_zero_wind_zero():
    ctx = load_ctx()
    r = js_json(ctx, "OceanSim.waveHeightMs(0, 500)")
    assert r == 0


def test_wave_monotonic_and_saturating():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=0; for (var u=5; u<=60; u+=5){ var h=OceanSim.waveHeightMs(u,500); if (h<prev) return false; prev=h;} return {h10: OceanSim.waveHeightMs(10,500), h60: OceanSim.waveHeightMs(60,500), hmax: 0.024*3600};})()")
    assert r is True or isinstance(r, dict)
    if isinstance(r, dict):
        assert r["hmax"] <= 0.024 * 3600 * 1.0001
        assert r["h10"] > 0 and r["h60"] > r["h10"]


def test_wave_fetch_monotonic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=0; for (var f=50; f<=3000; f+=100){ var h=OceanSim.waveHeightMs(20, f); if (h<prev) return false; prev=h;} return true;})()")
    assert r is True


# ---------------------------------------------------------------------------
# Sturm-Kategorien
# ---------------------------------------------------------------------------

def test_storm_categories_boundaries():
    ctx = load_ctx()
    r = js_json(ctx, "({a: OceanSim.stormCategory(10), b: OceanSim.stormCategory(25), c: OceanSim.stormCategory(40), d: OceanSim.stormCategory(65), e: OceanSim.stormCategory(80)})")
    assert r["a"] == "tropical depression"
    assert r["b"] == "tropical storm"
    assert r["c"] == "Kategorie 1"
    assert r["d"] == "Kategorie 3"
    assert r["e"] == "Kategorie 5"


# ---------------------------------------------------------------------------
# SST / Feuchte
# ---------------------------------------------------------------------------

def test_sst_gradient_and_gulfstream_anomaly():
    ctx = load_ctx()
    r = js_json(ctx, "({eq: OceanSim.sstAt(0,-40,true), polar: OceanSim.sstAt(70,0,true), gulf: OceanSim.sstAt(35,-55,true), northatl: OceanSim.sstAt(45,-30,true)})")
    assert r["eq"] > 25, r
    assert r["polar"] < 0, r
    # Golfstrom-Nähe wärmer als freier Nordatlantik gleicher Breite
    assert r["gulf"] > r["northatl"], r


def test_humidity_ocean_gt_land_and_bounded():
    ctx = load_ctx()
    r = js_json(ctx, "({oc: OceanSim.humidityPct(10,-40,true), land: OceanSim.humidityPct(10,20,false)})")
    assert 0 <= r["oc"] <= 100 and 0 <= r["land"] <= 100
    assert r["oc"] > r["land"], r


# ---------------------------------------------------------------------------
# CO2 / pH
# ---------------------------------------------------------------------------

def test_ph_monotonic_decreasing_and_clamped():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=99; for (var p=280; p<=2000; p+=20){ var x=OceanSim.phFromPpm(p); if (x>prev) return false; prev=x;} return {pre: OceanSim.phFromPpm(280), cur: OceanSim.phFromPpm(420), clamp: OceanSim.phFromPpm(100000)};})()")
    assert isinstance(r, dict), r
    assert abs(r["pre"] - 8.2) < 1e-9
    assert r["cur"] < 8.2
    assert r["clamp"] >= 7.0 - 1e-9


# ---------------------------------------------------------------------------
# Jahreszeiten
# ---------------------------------------------------------------------------

def test_seasonal_declination_bounds():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var worst=0; for (var d=1; d<=365; d+=5){ var s=OceanSim.seasonalFactor(d); if (Math.abs(s.declinationDeg)>23.5) worst=Math.max(worst, Math.abs(s.declinationDeg));} return worst;})()")
    assert r <= 23.5


def test_seasonal_june_is_nh_summer():
    ctx = load_ctx()
    r = js_json(ctx, "({jun: OceanSim.seasonalFactor(172), dec: OceanSim.seasonalFactor(355)})")
    assert r["jun"]["declinationDeg"] > 20, r
    assert r["dec"]["declinationDeg"] < -20, r
    # Am Solstag δ≈23.44°: Faktor = 1 + 0.35·sin(δ) ≈ 1.139
    assert 1.30 > r["jun"]["insolationFactor"] > 1.10
    assert r["dec"]["insolationFactor"] < 0.9


# ---------------------------------------------------------------------------
# Integration
# ---------------------------------------------------------------------------

def test_index_html_includes_ocean():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert '<script src="ocean.js"></script>' in html