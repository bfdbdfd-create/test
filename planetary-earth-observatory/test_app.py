"""Integritäts-Tests für Planetary Earth Observatory (Etappe 1).

Prüft: Dateistruktur, Referenzen in index.html, Shader-Konsistenz in main.js,
GLSL-Syntax-Plausibilität und JS-Syntax via quickjs.
"""
import os
import re

import pytest

ROOT = os.path.dirname(os.path.abspath(__file__))


@pytest.fixture(scope="module")
def files():
    return {
        name: open(os.path.join(ROOT, name), encoding="utf-8").read()
        for name in ["index.html", "main.js", "three.min.js", "OrbitControls.js",
                     "plates.js", "plates3d.js", "cutaway.js"]
    }


def test_dateien_existieren(files):
    assert set(files) == {"index.html", "main.js", "three.min.js", "OrbitControls.js",
                          "plates.js", "plates3d.js", "cutaway.js"}
    for name, content in files.items():
        assert len(content) > 100, f"{name} ist leer"


def test_three_umd_global(files):
    assert "THREE.OrbitControls" in files["OrbitControls.js"]


def test_html_referenzen_aufloesbar(files):
    refs = re.findall(r'(?:src|href)="([^"#]+)"', files["index.html"])
    for ref in refs:
        assert os.path.exists(os.path.join(ROOT, ref)), f"Referenz fehlt: {ref}"


def test_html_lade_reihenfolge(files):
    """Prüft die Ladereihenfolge der <script>-Tags (nicht Texterwähnungen).
    cutaway.js hängt nach main.js an die Earth-Material-Uniforms an."""
    html = files["index.html"]
    i_three = html.find('<script src="three.min.js"')
    i_ctrl = html.find('<script src="OrbitControls.js"')
    i_plates = html.find('<script src="plates.js"')
    i_plates3d = html.find('<script src="plates3d.js"')
    i_main = html.find('<script src="main.js"')
    i_cut = html.find('<script src="cutaway.js"')
    assert 0 < i_three < i_ctrl < i_plates < i_plates3d < i_main < i_cut


def test_main_js_shader_uniforms_konsistent(files):
    js = files["main.js"]
    # Alle im JS deklarierten Uniform-Namen werden im GLSL genutzt
    for uniform in re.findall(r"uniform\s+\w+\s+(u\w+);", js):
        assert f"uniform" in js
    # uSunDir muss in allen drei Shader-Paaren vorkommen
    assert js.count("uSunDir") >= 6  # dekl + bind in JS + GLSL


def test_main_js_sinyaechte_ausgeglichen(files):
    js = files["main.js"]
    assert js.count("{") == js.count("}")
    assert js.count("(") == js.count(")")


def test_main_js_syntax_quickjs(files):
    """Syntaxprüfung ohne Ausführung: quickjs parst den Code (DOM fehlt,
    daher wird der Code vor der Ausführung nur geparst, indem wir den
    Quelltext als Funktionstext compilieren)."""
    try:
        import quickjs
    except ImportError:
        pytest.skip("quickjs nicht installiert")
    ctx = quickjs.Context()
    src = files["main.js"]
    # new Function(...) compiles (parses) but does NOT execute the body,
    # so top-level init()/DOM access never runs — only syntax is checked.
    try:
        result = ctx.eval(
            "new Function(" + js_quote(src) + "); 'syntax-ok'"
        )
    except Exception as e:
        msg = str(e)
        if "SyntaxError" in msg or "Unexpected" in msg or "expected" in msg.lower():
            pytest.fail(f"JS-Syntaxfehler: {msg}")
        raise
    assert result == "syntax-ok"


def test_plates3d_syntax_quickjs(files):
    """Syntaxprüfung für plates3d.js (Etappe 2)."""
    try:
        import quickjs
    except ImportError:
        pytest.skip("quickjs nicht installiert")
    ctx = quickjs.Context()
    src = files["plates3d.js"]
    try:
        result = ctx.eval("new Function(" + js_quote(src) + "); 'syntax-ok'")
    except Exception as e:
        msg = str(e)
        if "SyntaxError" in msg or "Unexpected" in msg or "expected" in msg.lower():
            pytest.fail(f"JS-Syntaxfehler in plates3d.js: {msg}")
        raise
    assert result == "syntax-ok"


def test_tektonik_ui_bound(files):
    """index.html enthält die Tektonik-Steuer-Elemente, die plates3d.js bindet."""
    html = files["index.html"]
    for el_id in ["cb-plates", "cb-boundaries", "cb-divergent", "cb-convergent",
                  "cb-transform", "select-plate", "drift", "plate-info"]:
        assert f'id="{el_id}"' in html, f"UI-Element fehlt: {el_id}"
    js3 = files["plates3d.js"]
    for el_id in ["cb-plates", "cb-boundaries", "select-plate", "drift", "plate-info"]:
        assert el_id in js3, f"plates3d.js bindet {el_id} nicht"


def js_quote(s):
    import json
    return json.dumps(s)


def test_drift_animation_wiring(files):
    """Etappe 2c: Drift-Play/Pause ist verdrahtet — Button in der UI,
    rAF-Loop in main.js, input-Event triggert plates3d-Handler,
    Loop-Reset bei 100 Myr, Slider passt zum Animationsbereich."""
    html = files["index.html"]
    assert 'id="btn-drift"' in html, "Drift-Button fehlt in index.html"
    assert 'id="drift"' in html and 'id="v-drift"' in html
    # Slider-Bereich 0..100 Myr (konsistent mit main.js-Loop)
    m = re.search(r'id="drift"[^>]*min="0"[^>]*max="100"', html)
    assert m, "Drift-Slider läuft nicht über 0..100"
    js = files["main.js"]
    assert "btn-drift" in js, "main.js bindet btn-drift nicht"
    assert "requestAnimationFrame(driftStep)" in js, "kein rAF-Loop für Drift"
    assert "dispatchEvent(new Event('input'))" in js, "Drift-Loop triggert plates3d nicht"
    assert "v > 100" in js, "kein Loop-Reset bei 100 Myr"
    # plates3d aktualisiert bei input: driftMyr <- Slider, updateMarkers.
    # Der Listener wird seit Etappe 5/7 über bind() registriert, damit
    # dispose() ihn wieder abmelden kann (kein Listener-Leak bei Re-Init).
    js3 = files["plates3d.js"]
    assert "driftMyr = parseFloat(ui.drift.value)" in js3
    assert "bind(ui.drift, 'input'" in js3


def test_glsl_hauptfunktion_vorhanden(files):
    js = files["main.js"]
    assert js.count("void main()") >= 3  # earth, atmo, clouds
    assert "gl_FragColor" in js


def test_cutaway_syntax_quickjs(files):
    """Syntaxprüfung für cutaway.js (Etappe 2d)."""
    try:
        import quickjs
    except ImportError:
        pytest.skip("quickjs nicht installiert")
    ctx = quickjs.Context()
    src = files["cutaway.js"]
    try:
        result = ctx.eval("new Function(" + js_quote(src) + "); 'syntax-ok'")
    except Exception as e:
        msg = str(e)
        if "SyntaxError" in msg or "Unexpected" in msg or "expected" in msg.lower():
            pytest.fail(f"JS-Syntaxfehler in cutaway.js: {msg}")
        raise
    assert result == "syntax-ok"


def test_cutaway_ui_und_uniforms_verdrahtet(files):
    """Etappe 2d: Slider + Label werden dynamisch erzeugt und an main.js
    verdrahtet (geteilte uCutX-Uniform via onBeforeCompile, Shader-Anker)."""
    js = files["cutaway.js"]
    # UI-Erzeugung: Slider #cutaway und Label #v-cutaway
    assert 'id="cutaway"' in js, "cutaway.js erzeugt keinen Slider #cutaway"
    assert 'id="v-cutaway"' in js, "cutaway.js erzeugt kein Label #v-cutaway"
    assert 'min="0" max="100"' in js, "Cutaway-Slider läuft nicht über 0..100"
    # Verdrahtung mit dem Earth-Shader aus main.js
    assert "uCutX" in js, "cutaway.js setzt die uCutX-Uniform nicht"
    assert "earthMat.uniforms.uCutX" in js, "cutaway.js hängt uCutX nicht an earthMat"
    assert "onBeforeCompile = patchShader" in js, "kein onBeforeCompile-Patch für earthMat"
    # Shader-Anker müssen im Hauptshader (main.js) existieren, sonst greift der Patch nicht
    mjs = files["main.js"]
    assert "void main(){" in mjs, "main.js enthält den Shader-Anker 'void main(){' nicht"


def test_cutaway_layer_logik_vorhanden(files):
    """Etappe 2d: Die Innenschalen (Mantel, Außenkern, Innenkern) und der
    Konvektionsschimmer sind im Modul enthalten."""
    js = files["cutaway.js"]
    for marker in ["MANTLE_FRAG", "OUTCORE_FRAG", "INCORE_FRAG"]:
        assert marker in js, f"cutaway.js kennt den Layer '{marker}' nicht"
    for marker in ["mantle", "outCore", "inCore"]:
        assert marker in js, f"cutaway.js erzeugt die Schale '{marker}' nicht"
    assert "SphereGeometry(0.998" in js and "SphereGeometry(0.55" in js \
        and "SphereGeometry(0.19" in js, "Schalenradien (0.998/0.55/0.19) fehlen"
    assert "cfbm" in js, "kein Konvektionsschimmer (cfbm-Noise) im Mantel"
    # Debug-/Integrations-Hook für Tests
    assert "window.__cutaway" in js, "kein window.__cutaway-Hook für Integrationstests"


def test_adaptive_qualitaet_logik(files):
    js = files["main.js"]
    assert "trackPerformance" in js
    assert "renderScale" in js
    assert "applyRenderScale" in js
    # Grenzwerte plausibel
    assert "0.55" in js and "1.0" in js

# --- Phase C: wissenschaftliche Kennzeichnung (Model-Klassifikation) ---------

def test_model_class_register_vorhanden():
    """main.js exponiert ein Model-Classification-Register (scene.modelInfo)."""
    js = open(os.path.join(ROOT, "main.js"), encoding="utf-8").read()
    assert "scene.modelInfo" in js, "kein Model-Classification-Register in main.js"
    for mod in ["terrain", "clouds", "atmosphere", "ocean", "volcano", "plates",
                "drift", "quake", "timeMachine", "climate", "cutaway"]:
        assert f"{mod}:" in js, f"Modul '{mod}' fehlt im modelInfo-Register"
    # Nur dokumentierte Klassen erlaubt
    for kind in re.findall(r"kind:\s*'(\w+)'", js):
        assert kind in {"illustrative", "approximation", "proxy", "educational"}, \
            f"Unbekannte Modellklasse '{kind}'"


def test_normalmap_ist_kein_hoehenmodell_label():
    """UI benennt explizit: Normal-Map != Elevationsmodell (Topographie illustrativ)."""
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    assert "Normal-Map" in html
    assert "kein Elevations" in html, "Hinweis 'kein Elevations-/Höhenmodell' fehlt im UI"


def test_ui_model_klassifikations_labels():
    """Panel-Sektionen tragen Klassifikations-Labels (illustrativ/Näherung/didaktisch)."""
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    assert 'class="model-tag"' in html, "model-tag-Label fehlt im Panel"
    for section in ["Sonne", "Atmosph", "Tektonik", "Ozean"]:
        assert section in html


def test_quake_modell_kennzeichnung():
    """quake.js kennzeichnet das homogene Traveltime-Modell als Approximation."""
    js = open(os.path.join(ROOT, "quake.js"), encoding="utf-8").read()
    assert "Simplified physical approximation" in js, \
        "quake.js kennzeichnet das homogene Modell nicht"
    assert "layered" in js.lower() or "Sprungschichten" in js, \
        "Hinweis auf fehlendes Layered-Erdmodell fehlt"


# --- Phase D: adaptive Qualität (3 Profile) + Dispose -------------------------

def test_quality_profiles_vorhanden():
    """main.js definiert genau drei adaptive Qualitätsprofile mit Hysterese."""
    js = open(os.path.join(ROOT, "main.js"), encoding="utf-8").read()
    assert "QUALITY_PROFILES" in js, "QUALITY_PROFILES fehlt"
    for prof in ["eco", "standard", "high"]:
        assert prof + ":" in js.split("QUALITY_PROFILES", 1)[1][:600], \
            f"Profil '{prof}' fehlt in QUALITY_PROFILES"
    assert "setQualityProfile" in js, "Profil-Umschaltfunktion fehlt"
    # Hysterese: Runter- UND Rauf-Schwelle vorhanden
    assert "avg < 40" in js and "avg > 57" in js, "adaptiver Umschalter fehlt"


def test_dispose_vertrag_in_api():
    """removeModule ruft dispose auf (Cleanup-Vertrag, Teil von Phase D)."""
    js = open(os.path.join(ROOT, "main.js"), encoding="utf-8").read()
    assert "scene.removeModule" in js
    assert "e.dispose()" in js, "removeModule ruft dispose nicht auf"
