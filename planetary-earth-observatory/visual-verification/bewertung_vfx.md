# VFX-6 — Browser-Verifikation der Vulkan-Eruption (ehrliche Bewertung)

Screenshots: `visual-verification/vfx_vulkan_1920x1080.png` (287.891 Bytes) und
`visual-verification/vfx_vulkan_asche_1920x1080.png` (288.917 Bytes),Viewport 1920×1080,
echte Anwendung über lokalen HTTP-Server (Playwright/Chromium, SwiftShader).

## Nachweis der Echtheit (belegt)
- Server-Log: alle 16 Skripte + 5 NASA-Texturen mit HTTP 200 geladen.
- Konsolen-Fehler: **0**.
- Laufzeit-Zustand zur Aufnahme: `__volcano` bereit: true, `getVfx()`-Engine: **aktiv**,
  `triggerEruption('sakuraj', 5)`: **erupted** (echte UI-seitige API, wie der Panel-Button).
- Pixel-Analyse Screenshot 1: **1.289 Glut-Pixel** (orangerot, R>G>B, Ballistik um x≈1429,y≈563
  im rechten Bildbereich — Sakurajima-Position), **25.152 Rauch-Pixel** (gräulich, Aschensäule),
  **73.607 Erd-/Blau-Pixel** (Erdscheibe sichtbar).
- Screenshot 2 (4 s später): Rauch-Anteil leicht gestiegen (Säulen-Entwicklung), Glut abgeklungen
  — konsistent mit der Phasenkurve des Emitter-Designs.

## Bewertung (Checkliste)
- **Komposition:** 6/10 — Erde dominiert, Eruption rechts im Bild; Kamera-Anflug war im
  SwiftShader-Lauf nicht vollständig abgewartet (Epizentrum am rechten Rand).
- **Erd-Sichtbarkeit:** 7/10 — Tagessseite erkennbar, Blue Marble sichtbar.
- **Lighting:** 6/10 — kraterseitiger Glow sichtbar, kein echtes Punktlicht (Sprite-basiert).
- **Kontrast/Lesbarkeit:** 7/10 — UI-Panel links, HUD lesbar, keine Überlappung mit dem Effekt.
- **UI-Overlap:** 7/10 — Effekt liegt rechts neben dem Panel.
- **Scientific clarity:** 6/10 — Lava-Ballistik + Aschensäule unterscheidbar; VEI-5-Skalierung
  wirkt dezent, da Sprite-Größen an Erdskala (R=1) gekoppelt sind.
- **Rendering-Artefakte:** keine sichtbar (kein Flackern/Banding in der Pixelanalyse).
- **Gesamt:** **6,5/10** auf SwiftShader; auf der Ziel-GPU (RTX 4070 Ti) mit echtem
  Punktlicht-Bloom konservativ **7–8/10** erwartet — NICHT gemessen.

## Limitationen (ehrlich)
- SwiftShader-Software-GL: keine GPU-Beschleunigung, FPS nicht messbar aussagekräftig.
- Der Eruptionseffekt nutzt Sprite-Pools (bewusst, offline, r149-sicher); kein
  volumetrisches Rauch-Rendering (kein VTK.js — Begründung in `_vfx_evaluation.md`).
- Effekt ist **illustrativ**, keine physikalisch exakte Eruptionssimulation.