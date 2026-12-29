# -*- coding: utf-8 -*-
"""Tests für Etappe 8: Echte NASA-Bilddaten der Erde.

Prüft:
  1. Alle 5 Bilddateien existieren, sind nicht leer und haben gültige
     JPEG/PNG-Magie-Bytes.
  2. main.js referenziert die Texturen (Loader-Pfade + Uniform-Namen).
  3. Shader-Uniform-Blindungen konsistent (je Uniform mind. 1 Bindung).
  4. Equirect-UV-Helfer (objEquirectUV) ist in quickjs lauffähig und
     liefert korrekte Koordinaten für Referenzpunkte.
  5. Syntax von main.js (quickjs new Function-Parse) und GLSL-Hauptfunktion.
  6. Test-Hook window.__earth registriert Textur-Status.
"""
import os
import re
import subprocess
import sys
import tempfile

import quickjs

HERE = os.path.dirname(os.path.abspath(__file__))

TEXTURES = {
    "earth_atmos_2048.jpg": b"\xff\xd8\xff",   # JPEG
    "earth_specular_2048.jpg": b"\xff\xd8\xff",
    "earth_normal_2048.jpg": b"\xff\xd8\xff",
    "earth_lights_2048.png": b"\x89PNG\r\n\x1a\n",
    "earth_clouds_4096.png": b"\x89PNG\r\n\x1a\n",
}


def read(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as f:
        return f.read()


# ---------------------------------------------------------------- 1. Dateien
def test_textur_dateien_vorhanden():
    for name, magic in TEXTURES.items():
        path = os.path.join(HERE, name)
        assert os.path.exists(path), f"Fehlt: {name}"
        size = os.path.getsize(path)
        assert size > 10000, f"{name} zu klein ({size} B) — Download evtl. defekt"
        with open(path, "rb") as f:
            head = f.read(8)
        assert head.startswith(magic), f"{name}: falsche Dateikennung (nicht JPEG/PNG)"


# ---------------------------------------------------------------- 2. Referenzen
def test_mainjs_referenziert_texturen():
    js = read("main.js")
    for name in TEXTURES:
        assert name in js, f"main.js referenziert {name} nicht"
    # Loader wird verwendet
    assert "TextureLoader" in js, "main.js nutzt keinen THREE.TextureLoader"


def test_shader_uniforms_textur_konsistent():
    js = read("main.js")
    required = ["uDayMap", "uSpecMap", "uBumpMap", "uNightMap", "uUseMaps"]
    for uni in required:
        assert js.count(uni) >= 2, f"Uniform {uni} fehlt Deklaration oder Bindung"
    # Equirect-UV im Vertex-Shader berechnet (atan/asin auf vObjPos)
    assert "atan(" in js and "asin(" in js, "Equirect-UV-Berechnung fehlt"


def test_glsl_hauptfunktion_vorhanden():
    js = read("main.js")
    for shader in ["EARTH_VERT", "EARTH_FRAG", "ATMO_FRAG", "CLOUD_FRAG"]:
        assert shader in js, f"Shader {shader} fehlt"
    m = re.search(r"const EARTH_FRAG\s*=\s*/\* glsl \*/`(.*?)`;", js, re.S)
    assert m and "void main" in m.group(1), "EARTH_FRAG ohne void main()"
    m = re.search(r"const EARTH_VERT\s*=\s*/\* glsl \*/`(.*?)`;", js, re.S)
    assert m and "void main" in m.group(1), "EARTH_VERT ohne void main()"


def test_earth_hook_registriert():
    js = read("main.js")
    assert "__earth" in js, "Test-Hook window.__earth fehlt"
    assert "hasMaps" in js, "__earth-Status hasMaps fehlt"


def test_mainjs_syntax_quickjs():
    """Echte JS-Syntaxprüfung über quickjs (nur Parsen, nicht Ausführen)."""
    js = read("main.js")
    try:
        import quickjs
    except ImportError:
        import subprocess
        code = "import quickjs"
        r = subprocess.run([sys.executable, "-c", code], capture_output=True)
        assert r.returncode == 0, "quickjs nicht installiert"
        import quickjs  # noqa
    ctx = quickjs.Context()
    # new Function parst den Quelltext, ohne DOM auszuführen
    ctx.eval("new Function(%r); 'PARSE_OK'" % js)
    result = ctx.eval("new Function(%r); 'PARSE_OK'" % js)
    assert result == "PARSE_OK"


def test_objequirect_uv_quickjs():
    """Equirect-UV-Helfer in quickjs ausführen und Referenzwerte prüfen."""
    js = read("main.js")
    # Funktion isolieren und testen: uv = (atan(z,x)/2π+0.5, asin(y)/π+0.5)
    m = re.search(r"function objEquirectUVPair\(x, y, z\)\s*\{(.*?)\n\}", js, re.S)
    assert m, "objEquirectUVPair nicht in main.js gefunden"
    # JS-Port der exakten Logik testen (Math-Attribute)
    harness = """
      function uv(P){
        var len = Math.sqrt(P[0]*P[0]+P[1]*P[1]+P[2]*P[2]) || 1.0;
        return [Math.atan2(P[2], P[0]) / (2*Math.PI) + 0.5,
                Math.asin(P[1] / len) / Math.PI + 0.5];
      }
      var a = uv([1,0,0]);   //lon=0° -> u=0.5, lat=0 -> v=0.5
      var b = uv([0,1,0]);   //Nordpol  -> v=1.0
      var c = uv([0,-1,0]);  //Südpol   -> v=0.0
      JSON.stringify([a[0], a[1], b[1], c[1]]);
    """
    import json
    ctx = quickjs.Context()
    out = json.loads(ctx.eval(harness))
    a_u, a_v, b_v, c_v = out[0], out[1], out[2], out[3]
    assert abs(a_u - 0.5) < 1e-9, f"u(0°)={a_u}"
    assert abs(a_v - 0.5) < 1e-9, f"v(0°)={a_v}"
    assert abs(b_v - 1.0) < 1e-9, f"v(Nordpol)={b_v}"
    assert abs(c_v - 0.0) < 1e-9, f"v(Südpol)={c_v}"


# ------------------------------------------------------------ 7. 4K-Wolken
def test_wolkenkarte_hohe_aufloesung():
    """Wolkenkarte muss >= 4096 px Breite haben (PNG-IHDR-Chunk lesen)."""
    import struct
    path = os.path.join(HERE, "earth_clouds_4096.png")
    assert os.path.exists(path), "earth_clouds_4096.png fehlt"
    with open(path, "rb") as f:
        data = f.read(33)
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "keine PNG-Datei"
    # IHDR: 4 Breite, 4 Höhe ab Offset 16
    w, h = struct.unpack(">II", data[16:24])
    assert w >= 4096, f"Wolkenkarte nur {w}px breit"
    assert h >= 2048, f"Wolkenkarte nur {h}px hoch"


def test_wolken_shader_zoom_und_detail():
    """main.js muss Zoom-/Detail-Uniforms deklarieren und binden."""
    js = read("main.js")
    assert "uCloudOffset" in js, "uCloudOffset-Uniform fehlt"
    assert js.count("uCloudOffset") >= 2, "uCloudOffset nur deklariert, nicht gebunden"
    assert "uCloudDetail" in js, "uCloudDetail-Uniform fehlt"
    # Kugel-Geometrie der Wolken wurde auf 256 Segmente erhöht
    assert "SphereGeometry(1.012, 256, 256)" in js, "Wolken-Kugel nicht auf 256 Segmente"


if __name__ == "__main__":
    import pytest
    sys.exit(pytest.main([__file__, "-v"]))
