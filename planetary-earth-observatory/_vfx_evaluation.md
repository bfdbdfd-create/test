# VFX-1 — Bibliotheks-Evaluation (Planetary Earth Observatory)

Stand: Recherche-Lauf 1. Echte Web-Recherche (DuckDuckGo/GitHub), keine Vermutung.

## Projekt-Basisfakten (belegt)
- **Three.js r149** (`three.min.js`, UMD, global `THREE`; REVISION-String "149" verifiziert,
  keine BatchedMesh/WebGPURenderer/outputColorSpace-APIs → vor r150).
- **Architektur:** globale Klassische-Skripte (kein ES-Modul, kein Bundler). Reihenfolge in
  `index.html`: three.min.js → OrbitControls.js → modules → main.js.
- **Lifecycle:** Jedes Modul liefert ein Objekt mit `init(scene, camera, renderer)`,
  `setVisible(v)`, `stepViz(dt)`, `setQualityProfile(p)`, `applyFxIntensity(k)`, `dispose()`.
  main.js ruft `animate()`-Loop einmalig; Module hängen eigene RAF-Loops nur optional an.
- **Vulkan (volcano.js):** Magma-Kammer, Kanäle, Eruptions-Glow (additiver Sprite, Stage 8,
  Partikeldichte skaliert mit Effekt-Intensität), VEI/SiO2-Physik, `erupt()`, `stepEruption()`,
  sauberes Dispose (`geometry/material.dispose()`), Smoke-Tests vorhanden (`_smoke_v4_volcano.js`).

## Kandidaten-Beurteilung

### A. three.quarks (Alchemist0823) — KANDIDAT, aber NICHT INTEGRIERBAR in r149
- Lizenz: MIT. aktuelles npm-Paket 0.17.0, ~1.4k Stars, aktive Entwicklung.
- **Blocker:** Current-Release baut auf modernem three (WebGLRenderer-Defaults, Farbräume
  post-r152; `outputColorSpace` etc.). Es gibt keine dokumentierte r149-Kompatibilität.
  Ein Vendor-Einbau ohne Build-Schritt und ohne Tests gegen r149 widerspricht
  „Do not assume compatibility" → **abgelehnt** (Technik wird aus dem Projekt referenziert:
  batched sprites, additive blending, Trail-Konzepte).

### B. three-realistic-vfx (Glavin001) — ABGELEHNT (Transitiv-Abhängigkeit)
- „Built on three.quarks" (GitHub-README, verifiziert) → erbt das r149-Blocker-Problem.
- Zusätzlich R3F-orientiert; kein direkter Value-Add gegenüber A.

### C. explosion-factory / Cinder (Foxybotyy) — ABGELEHNT (Reifegrad)
- GitHub-README verifiziert: „Cinder 1.1/1.2, 12–13 Effekte, Editor, Build via npm+build.mjs".
- **Entscheidend:** Das README stellt explizit klar: *„including a volcano that is no longer in
  the library"* → der VolcanicEruption-Effekt existiert in 1.2 **nicht mehr**.
- 0 Stars, 0 Forks, 6 Commits → kein Reifegrad, keine License-Klarheit im Suchindex;
  Build-Schritt (bundled single-file) unvereinbar mit globalem Skript-Setup. **abgelehnt.**

### D. VTK.js (Kitware) — ABGELEHNT für diese Stage
- Scientific-Volume-Rendering (Temperaturfelder, Mantel) prinzipiell stark (BSD-3-Clause),
  aber: eigenes Render-Pipeline-/Offscreen-Setup, keine Three.js-Integrationsbrücke ohne
  erheblichen Glue-Code; der vorhandene Cutaway (cutaway.js, Targets/Plumes/thermische
  Gradienten) erfüllt den Scientific-Zweck bereits. Kein „clear advantage" → **nicht aufgenommen**
  (Re-Evaluation möglich, wenn Volumetrie-Anspruch steigt).

### E. Trinity (portsmouth/jamportz) — ABGELEHNT als Bibliothek, Technik inspiriert
- Eigenständiger GPU-Fluid-Simulator (WebGL-Framebuffers, GLSL, CodeMirror-Editor),
  **kein** Three.js-Ersatzbaustein; Integration = parallele Render-Targets + Composite.
- Für Offline-/Lifecycle-Anforderungen unverhältnismäßig. **Shuttle-Headline-Technik
  (Stable-Fluids-Advektion) wird referenziert**, nicht die Bibliothek.

## Entscheidung
**Eigene, lifecycle-konforme VFX-Engine (`vfx_engine.js`) auf Basis existierender r149-Primitive**
(additive Sprite-Pool, InstancedMesh-fähige Debris-Geometrien, Canvas-Prozedurtexturen),
inspiriert von three.quarks (Emitter-Parameter, Batched Rendering) und Cinder-Feuer-/Rauch-Layering.
Begründung: Versionssicherheit (r149 ohne Umbauten), Offline (kein Vendor-Build nötig),
Lizenz-neutral (eigener Code), ersetzt Scientific-Module nicht, sondern rendert deren Zustand.

## Lizenz-/Offline-Regeln (falls später doch Vendor-Bibliothek)
- MIT/BSD-3-Kompatibilität prüfen, LICENSE-Datei mitliefern, exakte Version pinnen,
  kein Runtime-CDN. Aktuell verletzt **keine** Entscheidung diese Regeln (kein Fremdcode).