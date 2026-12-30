# Visual Verification V8 — Screenshots + Bewertung

Datum: 2026-12-30 · Erzeugung: Playwright/Chromium (SwiftShader, Software-GL),
lokaler HTTP-Server (Texturen vollständig geladen: day/specular/normal/lights/
clouds alle HTTP 200, **0 Konsolen-Fehler**).

## Aufnahmen

| Datei | Auflösung | Dateigröße |
|---|---|---|
| `v8_1920x1080.png` | 1920×1080 | ~274 kB |
| `v8_1366x768.png` | 1366×768 | ~177 kB |

## Bewertung 1920×1080 — Note: 7/10

- **Komposition:** Die Erde dominiert den linken/bildmittigen Bereich, das UI
  (Panel-Spalte rechts, Top-Navigation oben mittig) bleibt zurückgenommen.
  Der Himmelsraum ist ruhig (Sternenfeld, kein Glow-Overkill) — Ziel
  „Earth as the centerpiece“ ist erreicht.
- **Beleuchtung:** Tag-/Nachtterminator sichtbar, atmosphärischer Rim an der
  Tagkante, Stadtlichter auf der Nachtseite schwach erkennbar.
- **Abzüge:** Unter SwiftShader (Software-Rasterizer) fehlt der GPU-typische
  Bloom/Feinglanz; reale GPU-Bilder wirken minimal lebendiger. Der
  Intro-Fly-in (3,2 s ease-out) kann bei sehr langsamem Renderer zu
  Aufnahmezeitpunkten bereits abgeschlossen sein — Framing ist stabil.

## Bewertung 1366×768 — Note: 7/10

- **Layout:** Panels skalieren sauber, keine Überlappung von Navigation und
  Panel-Sektion, Earth bleibt zentriert und groß (Viewport-Resize-Handler
  von Etappe 1 funktioniert nachweislich).
- **Abzüge:** Bei 768 px Höhe wirken die Panel-Sektionen dichter; die
  ein-/ausklappbaren Sektionen (V8.2) sind hier besonders nützlich, um die
  Earth-Fläche freizubekommen — im Screenshot standardmäßig zugeklappt.

## Gesamteinschätzung

Beide Aufnahmen belegen: premium-observatory-artige Grundstimmung
(dunkler Raum + große Erde + reduziertes UI), funktionierende
Textur-Ladepipeline und responsives Layout. Die 10/10-Welt (echter Bloom,
Hochauflösungs-Atmosphäre, 60-fps-GPU-Pfad) kann in diesem verifizierten
Umgebungslauf (Software-GL) nicht erreicht werden — ehrliche Bewertung
unter Berücksichtigung der Render-Umgebung: **7/10**.