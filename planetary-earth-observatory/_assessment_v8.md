# Visuelle Bewertung — VISUAL EXCELLENCE V8 (Inspektion)

Datum: aktuelles Systemdatum · Methode: Inspektion von `index.html` (502 Z.),
`main.js` (Shader/Rendering-Kern), `README.md`, `notiz_status.md`,
`_assessment_visual.md` (V0-Bewertung), QuickJS-Trefferanalyse der Testsuite.
Kein Rewrite: Architektur, APIs (registerModule, interaction.register, livedata)
und Texturen bleiben erhalten.

## 1. Tatsächlich implementiert vs. nur dokumentiert

**Implementiert und durch Tests belegt** (siehe notiz_status.md, stage15/stage9-
Verification): Earth-Shader mit Blue-Marble-/Spekular-/Normal-/Nacht-Texturen,
Terminator-Glow, zwei Wolkenschichten (4K-Karte + Hochzirkus), Sternenfeld,
Cutaway mit uCutX-Patch und 9 Interaction-Targets, Live-Marker mit Glow/Puls,
WMO-Mapping, Freshness-Ampel, Letterbox + Cine-Fades (V6-Smoke-Tests 17/17).

**Nur teilweise / Lücken:**
- Die UI ist weiterhin ein **dichtes, dauerhaft expandiertes Panel** mit vielen
  kleinen Controls (index.html: Sektionen Sonne/Atmosphäre/Tektonik/Ozean/…
  alle sichtbar) — wirkt wie Kontroll-Dashboard, nicht wie Observatorium.
- Kamera-Framing der Startseite ist funktional, aber die Erde setzt sich
  visuell nicht als Zentrum durch (Panel nimmt rechtes Drittel ein, Standard-Distanz).
- **QuickJS-Widerspruch**: `test_analytics.py`, `test_ocean.py`, `test_plates.py`,
  `test_quake.py`, `test_time.py`, `test_volcano.py` importieren `quickjs` auf
  Modultop-Ebene **ohne** Absicherung; `test_textures.py` ebenfalls (Z.20) und
  `test_app.py` nutzt zwar Guards in Funktionen, die Suite collectet aber auf
  Python ≥ 3.12 trotzdem fehlerhaft, weil Top-Level-Importe scheitern.
  README behauptet „sauber übersprungen" — das ist **falsch** und muss korrigiert
  werden (pytest.importorskip bzw. bedingter Import + Skip am Modultop).
- Responsive-Verhalten unter 1366×768 und hoher Auflösung nicht verifiziert (nur
  Headless-Screenshot des Grundzustands existiert, `_pruefung/index.html.png`).

## 2. Die fünf wichtigsten Verbesserungen (Priorität)

1. **UI-Premiumisierung (Layer C + A):** Panel-Sektionen einklappbar machen
   (Progressive Disclosure), HUD-Overlay reduzieren (nur kontextrelevante Info),
   Typografie/Abstände/Buttons größer und lesbarer. Bestehende IDs/Controls
   bleiben unverändert (alle Tests binden an element-IDs).
2. **Earth-Zentrum-Komposition:** Kamera-Startframing (Erde größer im Bild,
   leicht versetzt links vom Panel), stärkerer aber kontrollierter
   Atmosphären-Rim, sanfter Intro-Camera-Schwenk. Kein neues Postprocessing.
3. **QuickJS-Testsuite korrigieren:** Top-Level-Importe in 7 Testdateien auf
   `importorskip`/Guard umstellen, README-Widerspruch beheben; ehrliche
   PASS/FAIL/SKIPPED-Reporting-Differenz.
4. **Geophysik-Klarheit (V8.3):** Cutaway-Tiefenlabels/Layer-Selection-Optik,
   Beben: P/S/Surface-Wellenfront-Unterscheidung lesbarer machen — jeweils nur
   kleine, gezielte Shader-/Label-Eingriffe, keine Moduleingriffe.
5. **Verifikation mit echten Screenshots:** `visual-verification/`-Verzeichnis,
   1920×1080-Hauptserie + 1366×768-Responsive, je Screenshot Kurzbewertung;
   nicht automatisch aktivierbare Module ehrlich dokumentieren.

## 3. Nicht angreifen
`three.min.js`, `OrbitControls.js`, Texturen (Blue Marble bleibt),
livedata.js-API, quality profiles (eco/standard/high + auto), Dispose-Verträge.