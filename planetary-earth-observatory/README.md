# Planetary Earth Observatory

Interaktives 3D-Erdenmodell (WebGL2, Three.js, vollständig clientseitig):
Erdinneres-Querschnitt, Erdbeben-Simulator, Vulkan-/Magma-Simulator,
Ozean-/Atmosphäre-Dynamik, geologische Zeitmaschine, Tektonik-Layer sowie
Klima-/Analytics-Panel. Alle Module sind über die zentrale
`window.__earthScene.registerModule(name, initFn, disposeFn)`-API integriert
(Duplikat-Schutz, `__earthSceneReady`-Warten auf die Szene, echtes `dispose()`
für Remove/Re-Enable ohne Leaks oder Doppel-Objekte).

## Voraussetzungen

- Python 3.10 oder 3.11 (für die Testsuite; 3.12+ möglich, quickjs-Tests werden dann übersprungen)
- Node.js (für `test_earthscene.js`, `test_mainjs_2d.js` und `node --check`-Syntaxprüfung)
- Ein Browser mit WebGL2 (zum Ansehen der App: `index.html` direkt öffnen)

## Installation (Windows PowerShell)

```powershell
# 1) In den Projektordner wechseln
cd C:\Pfad\zum\projekt

# 2) Virtuelle Umgebung anlegen und aktivieren
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3) Python-Abhängigkeiten installieren
pip install -r requirements.txt
```

Hinweis: Falls PowerShell das Aktivieren blockiert, einmalig:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

## Tests

```powershell
# Python-Testsuite (alle Tests)
python -m pytest -q

# Node-Tests
node test_earthscene.js
node test_mainjs_2d.js

# JavaScript-Syntaxprüfung aller Module
node --check main.js
node --check plates.js
node --check plates3d.js
node --check cutaway.js
node --check quake.js
node --check volcano.js
node --check ocean.js
node --check time.js
node --check analytics.js
```

Alle Tests sind in einer frischen virtuellen Umgebung ohne weitere Schritte
lauffähig. Die quickjs-basierten Physik-Tests werden bei fehlendem quickjs
automatisch übersprungen (Node-Tests decken dieselbe Logik ab).

## App starten

`index.html` im Browser öffnen (keine Server nötig, alle Assets sind lokal).