# -*- coding: utf-8 -*-
"""Tests für analytics.js — Klima, Analytics, Cinematic Mode (Etappe 7).

Physik-Teil in quickjs (ohne DOM/THREE):
  - Klima: Emission->ppm (linear, begrenzt), Anomalie (log2-Sensitivität),
    airborneFraction (Bern-Illustration: 1.0 -> 0.25, monoton fallend),
    climateStep (Konsistenz), Verankerungen (560 ppm -> +0.5°C)
  - Analytics: plateStats (min/max/mean, Extrem-Platten),
    boundaryStats (Anteile, Summe 1)
  - Cinematic: Keyframe-Pfade (gültige Werte), sampleCinematic
    (Clamps, Endpunkte exakt, Monotonie des Pfads, Determinismus),
    sphericalToVec3 (Radius-Erhaltung)
  - Integration: index.html-Einbindung, Kopplung mit echten PlateData-Daten
"""
import json
import math
from pathlib import Path

import quickjs

ROOT = Path(__file__).parent


def load_ctx():
    ctx = quickjs.Context()
    ctx.eval((ROOT / "analytics.js").read_text(encoding="utf-8"))
    return ctx


def load_ctx_with_plates():
    ctx = quickjs.Context()
    ctx.eval((ROOT / "plates.js").read_text(encoding="utf-8"))
    ctx.eval((ROOT / "analytics.js").read_text(encoding="utf-8"))
    return ctx


def js_json(ctx, expr):
    return json.loads(ctx.eval(f"JSON.stringify({expr})"))


# ---------------------------------------------------------------------------
# Klima
# ---------------------------------------------------------------------------

def test_ppm_linear_and_bounded():
    ctx = load_ctx()
    r = js_json(ctx, "({b: Analytics.ppmFromEmissionGt(0), ten: Analytics.ppmFromEmissionGt(10), big: Analytics.ppmFromEmissionGt(100000)})")
    assert abs(r["b"] - 280) < 1e-9
    assert abs(r["ten"] - (280 + 4.7)) < 1e-6, r
    assert r["big"] == 280 + 1200, r  # Begrenzung +1200 ppm


def test_anomaly_log_sensitivity():
    ctx = load_ctx()
    r = js_json(ctx, "({d: Analytics.tempAnomalyC(280), one: Analytics.tempAnomalyC(560), two: Analytics.tempAnomalyC(1120)})")
    assert abs(r["d"]) < 1e-9
    assert abs(r["one"] - 0.5) < 1e-9       # Verdopplung -> +0.5°C
    assert abs(r["two"] - 1.0) < 1e-9       # 4-fach -> +1.0°C


def test_airborne_fraction_decays_to_quarter():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var prev=1.01; for (var t=0; t<=300; t+=10){ var f=Analytics.airborneFraction(t); if (f>prev || f<0.25-1e-9) return false; prev=f;} return {t0: Analytics.airborneFraction(0), t100: Analytics.airborneFraction(100)};})()")
    assert isinstance(r, dict), r
    assert abs(r["t0"] - 1.0) < 1e-9
    assert r["t100"] < 0.26 and r["t100"] > 0.24, r  # Sättigung bei 0.25


def test_climate_step_consistency():
    ctx = load_ctx()
    r = js_json(ctx, "Analytics.climateStep(10, 100)")
    # ppmAdded = 4.7, f(100)≈0.25 -> ppmEff ≈ 280 + 4.7*0.25
    f = r["airborneFraction"]
    assert abs(r["ppm"] - (280 + 4.7 * f)) < 1e-9, r
    expected_anom = 0.5 * math.log2(r["ppm"] / 280)
    assert abs(r["anomalyC"] - expected_anom) < 1e-9


# ---------------------------------------------------------------------------
# Analytics (mit echten Plattendaten)
# ---------------------------------------------------------------------------

def test_plate_stats_with_real_plates():
    ctx = load_ctx_with_plates()
    r = js_json(ctx, "(function(){var st=Analytics.plateStats(PlateData.PLATES); return {min: st.min, max: st.max, mean: st.mean, n: st.n, fastest: st.fastest.id, slowest: st.slowest.id};})()")
    assert r["n"] >= 6
    assert r["min"] > 0
    assert r["max"] > r["mean"] > r["min"], r
    assert isinstance(r["fastest"], str) and isinstance(r["slowest"], str)


def test_plate_stats_manual():
    ctx = load_ctx()
    r = js_json(ctx, "Analytics.plateStats([{id:'A', speedCmYr: 2}, {id:'B', speedCmYr: 10}, {id:'C', speedCmYr: 6}])")
    assert r["min"] == 2 and r["max"] == 10 and abs(r["mean"] - 6) < 1e-9
    assert r["fastest"]["id"] == "B" and r["slowest"]["id"] == "A"


def test_plate_stats_empty():
    ctx = load_ctx()
    r = js_json(ctx, "Analytics.plateStats([])")
    assert r is None


def test_boundary_stats_with_real_boundaries():
    ctx = load_ctx_with_plates()
    r = js_json(ctx, "(function(){var bs=Analytics.boundaryStats(PlateData.BOUNDARIES); return {d: bs.divergent, c: bs.convergent, t: bs.transform, counts: bs.counts, total: bs.total};})()")
    assert r["total"] >= 6
    assert abs(r["d"] + r["c"] + r["t"] - 1.0) < 1e-9
    assert r["d"] > 0 and r["c"] > 0 and r["t"] > 0  # alle Typen vorhanden


# ---------------------------------------------------------------------------
# Cinematic
# ---------------------------------------------------------------------------

def test_cinematic_paths_valid():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var bad=[]; Object.keys(Analytics.CINEMATIC_PATHS).forEach(function(id){ var p=Analytics.CINEMATIC_PATHS[id]; if (p.length<2) bad.push(id); var prevT=-1; p.forEach(function(k){ if (k.t<=prevT || k.radius<=0 || !(k.phi>0&&k.phi<Math.PI) || k.lookAt.length!==2) bad.push(id+':'+k.t); prevT=k.t;});}); return bad;})()")
    assert r == []


def test_sample_endpoints_exact():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var out={}; Object.keys(Analytics.CINEMATIC_PATHS).forEach(function(id){ var p=Analytics.CINEMATIC_PATHS[id]; var a=Analytics.sampleCinematic(id, 0); var b=Analytics.sampleCinematic(id, p[p.length-1].t); out[id]=[Math.abs(a.theta-p[0].theta)<1e-12 && Math.abs(b.radius-p[p.length-1].radius)<1e-12];}); return out;})()")
    for v in r.values():
        assert v[0] is True, r


def test_sample_clamps():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var p=Analytics.CINEMATIC_PATHS.orbitDip; var neg=Analytics.sampleCinematic('orbitDip', -5); var big=Analytics.sampleCinematic('orbitDip', 9999); var end=Analytics.sampleCinematic('orbitDip', p[p.length-1].t); return {neg: neg.theta === p[0].theta, big: Math.abs(big.radius - end.radius) < 1e-12};})()")
    assert r["neg"] is True and r["big"] is True


def test_sample_deterministic():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var a=Analytics.sampleCinematic('subductionZoom', 3.3); var b=Analytics.sampleCinematic('subductionZoom', 3.3); return JSON.stringify(a)===JSON.stringify(b);})()")
    assert r is True


def test_unknown_path_returns_null():
    ctx = load_ctx()
    r = js_json(ctx, "Analytics.sampleCinematic('gibtsnicht', 1)")
    assert r is None


def test_spherical_preserves_radius():
    ctx = load_ctx()
    r = js_json(ctx, "(function(){var worst=0; for (var th=0; th<6.3; th+=0.3){ for (var ph=0.2; ph<3; ph+=0.5){ var v=Analytics.sphericalToVec3(th, ph, 2.5); var len=Math.sqrt(v.x*v.x+v.y*v.y+v.z*v.z); if (Math.abs(len-2.5)>worst) worst=Math.abs(len-2.5);} } return worst;})()")
    assert r < 1e-9, r


# ---------------------------------------------------------------------------
# Integration
# ---------------------------------------------------------------------------

def test_index_html_includes_analytics():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert '<script src="analytics.js"></script>' in html
    assert html.index("analytics.js") > html.index("time.js")


def test_script_order_in_index():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    order = ["three.min.js", "OrbitControls.js", "plates.js", "plates3d.js", "main.js",
             "cutaway.js", "quake.js", "volcano.js", "ocean.js", "time.js", "analytics.js"]
    idx = -1
    for name in order:
        tag = '<script src="' + name + '"></script>'
        i = html.index(tag)
        assert i > idx, f"Reihenfehler bei {name}"
        idx = i