# Planetary Earth Observatory

Interaktives 3D-Erdenmodell (WebGL2, Three.js, vollständig clientseitig):
Erdinneres-Querschnitt, Erdbeben-Simulator, Vulkan-/Magma-Simulator,
Ozean-/Atmosphäre-Dynamik, geologische Zeitmaschine, Tektonik-Layer sowie
Klima-/Analytics-Panel. Alle Module sind über die zentrale
`window.__earthScene.registerModule(name, initFn, disposeFn)`-API integriert
(Duplikat-Schutz, Cleanup-Vertrag über `dispose()`), Klick-/Hover-Targets laufen
über das zentrale `interaction.js` (Registry mit `register({id, object, meta})`,
`module: 'cutaway'` / `dataKind: 'MODEL'|'LIVE'`). Live-Daten (USGS-Quakes,
Open-Meteo-Wetter) kommen über `livedata.js` mit Offline-Cache und Simulations-Modus.

## Voraussetzungen
- Moderner Browser mit WebGL2 (für die App selbst: keine Server-Komponente)
- Python 3.10 oder 3.11 (für die Testsuite; 3.12+ möglich, quickjs-Tests werden dann übersprungen)
- Node.js (für `test_earthscene.js`, `test_mainjs_2d.js` und `node --check`-Syntaxprüfung)

## Installation (Tests)
```bash
pip install -r requirements.txt
```

## Tests ausführen
```bash
python -m pytest -q                # Python-Integritäts- und Physik-Suite
node test_earthscene.js            # Szenen-Aufbau-Smoke-Test
node test_mainjs_2d.js             # 2D-Math-Smoke-Test
node test_livedata_integration.js  # Live-Daten: Cache-Key/Offline (B1), Scheduler/Race (B2), WMO (B3)
node test_cutaway_integration.js   # Cutaway-Targets in der zentralen Interaction-Registry (A1+A3)
```

## Hinweis quickjs (Python ≥ 3.12)
Das Paket `quickjs` (1.19.4) compiliert C-Code und ist primär für Python
≤ 3.11 gebaut; unter 3.12/3.13 kann die Installation/der Import fehlschlagen.
In der tatsächlich eingesetzten Umgebung (Python 3.12.10, quickjs 1.19.4)
läuft der Import jedoch — die 130 Suite-Tests (inkl. aller quickjs-Tests)
bestehen vollständig. Alle quickjs-Tests sind über `try/except ImportError`
mit `pytest.skip` abgesichert, damit die Suite auch auf Systemen ohne
quickjs durchläuft (nur die entsprechenden Tests werden übersprungen);
die Node-Tests decken die JS-Logik zusätzlich ab.

## Datenherkunft (Scientific Integrity)
- USGS FDSN (Erdbeben) und Open-Meteo (Wetter) sind die einzigen LIVE-Quellen.
- Jeder Datenpunkt trägt `source`, `timestamp` und `dataKind` (`LIVE`,
  `OFFLINE_CACHED` oder Modellklassen `illustrative`/`approximation`/`proxy`/
  `educational`). Keine erfundenen Messwerte; unbekannte Wettercodes werden
  als „Unbekannt" ausgewiesen (nicht als ein anderer Wetterzustand geraten).
- Offline-Fallback nutzt ausschließlich zuvor abgerufene, ortsspezifische
  Cache-Einträge — kein hartkodierter Beispielort.