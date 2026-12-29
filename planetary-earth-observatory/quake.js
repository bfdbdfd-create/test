/* =============================================================================
   PLANETARY EARTH OBSERVATORY — quake.js
   Etappe 3: Erdbeben-Simulator (P/S-Wellen, Seismogramm)

   Aufbau:
   1) REINE PHYSIK (ohne THREE/DOM, in quickjs testbar):
      - latLonToVec / vecToLatLon (Konvention wie plates.js/main.js)
      - greatCircleKm (Haversine)
      - travelTimes: vereinfachte Laufzeitkurven P (<  S < Surface)
      - makeSeismogram: deterministisches Seismogramm (P-, S-, L-Phase,
        Amplituden ~ 10^(0.5*M), Distanzabfall, reproduzierbares Rauschen)
      - PRESETS (reale Beben) + STATIONS (Observatorien)
   2) VISUALS (nur im Browser, THREE aus main.js-Scope):
      - Hypozentrum + Epizentrum-Marker, expandierende P/S-Wellenschalen
      - Stationsmarker, Seismogramm-Canvas (3 nächste Stationen)
      - Panel-UI (Preset, Lat/Lon, Tiefe, Magnitude, Speed, Start/Reset)
   Export: window.QuakeSim (Physik) + window.__quake (Debug/Test-Hook)
============================================================================= */
(function (global) {
    'use strict';

    var EARTH_R_KM = 6371;

    /* ---------------- Koordinaten (Konvention wie plates.js/main.js) ------ */

    function latLonToVec(lat, lon, r) {
        if (r === undefined) r = 1;
        var la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
        return {
            x: r * Math.cos(la) * Math.cos(lo),
            y: r * Math.sin(la),
            z: r * Math.cos(la) * Math.sin(lo)
        };
    }

    function vecToLatLon(v) {
        var n = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
        if (!n) return { lat: 0, lon: 0 };
        var lat = Math.asin(Math.max(-1, Math.min(1, v.y / n))) * 180 / Math.PI;
        var lon = Math.atan2(v.z, v.x) * 180 / Math.PI;
        return { lat: lat, lon: lon };
    }

    function greatCircleKm(lat1, lon1, lat2, lon2) {
        var R = EARTH_R_KM;
        var la1 = lat1 * Math.PI / 180, la2 = lat2 * Math.PI / 180;
        var dla = (lat2 - lat1) * Math.PI / 180;
        var dlo = (lon2 - lon1) * Math.PI / 180;
        var a = Math.sin(dla / 2) * Math.sin(dla / 2) +
                Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) * Math.sin(dlo / 2);
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    /* ---------------- Laufzeitkurven (vereinfacht, illustrativ) ----------- */

    function hypocentralDist(distKm, depthKm) {
        return Math.sqrt(distKm * distKm + depthKm * depthKm);
    }

    // Effektive mittlere P-Geschwindigkeit wächst mit Distanz (Kruste->Untermantel)
    function vPavg(d) { return 8.0 + 2.5 * d / (d + 2000); }        // km/s
    function vSavg(d) { return vPavg(d) / 1.75; }                   // S ~ P/1.75
    var V_SURFACE = 3.6;                                            // Rayleigh ~ km/s

    function travelTimes(distKm, depthKm) {
        var d = hypocentralDist(distKm, depthKm);
        return {
            d: d,
            pSec: d / vPavg(d),
            sSec: d / vSavg(d),
            lSec: d / V_SURFACE
        };
    }

    /* ---------------- Seismogramm (deterministisch) ----------------------- */

    function seedRand(seed) {
        var s = Math.abs(Math.floor(seed)) % 2147483647;
        if (s <= 0) s += 2147483646;
        return function () {
            s = s * 16807 % 2147483647;
            return (s - 1) / 2147483646;
        };
    }

    // Bolt-M-artige Amplitudenskalierung: 10^(0.5*M), Distanzabfall ~ (1+d0/(d0+d))^1.3
    function ampAt(distKm, mag) {
        return Math.pow(10, 0.5 * mag + 1.5) *
               Math.pow(1000 / (1000 + distKm), 1.3);
    }

    var PHASES = [
        { key: 'P', amp: 1.0, rise: 1.5, decay: 12,  freq: 2.0,   get: function (tt) { return tt.pSec; } },
        { key: 'S', amp: 2.8, rise: 2.5, decay: 45,  freq: 0.9,   get: function (tt) { return tt.sSec; } },
        { key: 'L', amp: 4.5, rise: 6.0, decay: 120, freq: 0.055, get: function (tt) { return tt.lSec; } }
    ];

    function makeSeismogram(distKm, depthKm, mag, seed) {
        seed = (seed === undefined) ? 42 : seed;
        var tt = travelTimes(distKm, depthKm);
        var A = ampAt(distKm, mag);
        var dt = 1;
        var dur = Math.min(1200, Math.ceil(tt.lSec + 260));
        var rnd = seedRand(seed);
        var out = [];
        for (var t = 0; t <= dur; t += dt) {
            var v = (rnd() - 0.5) * 0.02 * A;      // Grundrauschen
            for (var i = 0; i < PHASES.length; i++) {
                var ph = PHASES[i];
                var t0 = ph.get(tt);
                if (t < t0) continue;
                var x = t - t0;
                var env = ph.amp * A * (1 - Math.exp(-x / ph.rise)) * Math.exp(-x / ph.decay);
                v += env * Math.sin(2 * Math.PI * ph.freq * x);
            }
            out.push({ t: t, v: v });
        }
        return {
            samples: out, dt: dt, duration: dur, amp: A,
            arrivals: { p: tt.pSec, s: tt.sSec, l: tt.lSec }
        };
    }

    /* ---------------- Kataloge -------------------------------------------- */

    var PRESETS = [
        { id: 'tohoku2011',  name: 'Tōhoku, Japan 2011', lat: 38.297, lon: 142.373, depth: 29, mag: 9.1 },
        { id: 'maule2010',   name: 'Maule, Chile 2010',  lat: 35.846, lon: -72.704, depth: 30, mag: 8.8 },
        { id: 'sumatra2004', name: 'Sumatra 2004',       lat: 3.295,  lon: 95.982,  depth: 30, mag: 9.1 },
        { id: 'alaska1964',  name: 'Alaska 1964',        lat: 61.02,  lon: -147.65, depth: 25, mag: 9.2 },
        { id: 'basel1356',   name: 'Basel 1356 (hist.)', lat: 47.56,  lon: 7.59,    depth: 12, mag: 6.6 }
    ];

    var STATIONS = [
        { id: 'WIE', name: 'Wien',      lat: 48.25,  lon: 16.36 },
        { id: 'BFO', name: 'Potsdam',   lat: 52.38,  lon: 13.07 },
        { id: 'BAS', name: 'Basel',     lat: 47.56,  lon: 7.59 },
        { id: 'NAI', name: 'Nairobi',   lat: -0.03,  lon: 36.82 },
        { id: 'CAN', name: 'Canberra',  lat: -35.28, lon: 149.14 },
        { id: 'SCL', name: 'Santiago',  lat: -33.45, lon: -70.66 },
        { id: 'ANC', name: 'Anchorage', lat: 61.20,  lon: -149.90 },
        { id: 'TYN', name: 'Tokio',     lat: 35.68,  lon: 139.76 }
    ];

    var QuakeSim = {
        EARTH_R_KM: EARTH_R_KM,
        latLonToVec: latLonToVec,
        vecToLatLon: vecToLatLon,
        greatCircleKm: greatCircleKm,
        hypocentralDist: hypocentralDist,
        vPavg: vPavg,
        vSavg: vSavg,
        travelTimes: travelTimes,
        ampAt: ampAt,
        makeSeismogram: makeSeismogram,
        PRESETS: PRESETS,
        STATIONS: STATIONS
    };

    global.QuakeSim = QuakeSim;

    // Physik-only-Modus (quickjs/Node ohne DOM/THREE): kein UI aufbauen.
    if (typeof window === 'undefined' || typeof document === 'undefined' ||
        typeof THREE === 'undefined') {
        return;
    }

    /* =======================================================================
       VISUALS + UI (nur Browser)
       Greift auf die top-level-Bindings von main.js zu (scene, camera,
       renderer — gleiches globales Lexical-Environment wie cutaway.js).
    ======================================================================= */

    var V_P_VIS = 8.5;   // km/s für Wellenschalen-Visualisierung
    var V_S_VIS = 4.9;
    var SCENE_KM = 2.6;  // Wellen sichtbar bis zum 2.6-fachen Erdradius

    var root = null;
    var epiVec = null, hypoVec = null;
    var epiMarker = null, hypoMarker = null, pShell = null, sShell = null;
    var stationMeshes = {};
    /* Etappe 9 — Choreografie: Surface-Ring, P/S-Arrival-Bursts,
       Camera-Director-Annäherung, Modus-Umschaltung. */
    var surfaceRing = null;
    var arrivalFlashes = [];   // { mesh, t0 }
    var choreoMode = true;     // UI-Toggle "Kamera-Annäherung"
    var choreoOffBus = null;   // Bus-Listener (main.js kann Choreo aus)
    var lastModeEvent = null;  // letzter Modus-Wechsel (quakeMode)

    var evt = null;              // {name, lat, lon, depth, mag}
    var traces = [];             // 3 nächste Stationen inkl. Seismogramm
    var tSim = 0, maxDur = 0;
    var running = false, speed = 10;
    var rafId = null, lastNow = 0;
    /* Handle fuer die zentrale CineEngine-Registrierung (Etappe 9). */
    var ceHandle = 0;
    var canvas = null, ctx2d = null;
    var ui = {};

    /* ---------- Szenenaufbau ---------- */

    function makeTextSprite(text, color) {
        var cv = document.createElement('canvas');
        cv.width = 256; cv.height = 64;
        var g = cv.getContext('2d');
        g.font = '600 34px "Segoe UI", Arial, sans-serif';
        g.fillStyle = color || '#cfe8ff';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(text, 128, 32);
        var tex = new THREE.CanvasTexture(cv);
        var spr = new THREE.Sprite(new THREE.SpriteMaterial({
            map: tex, transparent: true, depthWrite: false
        }));
        spr.scale.set(0.28, 0.07, 1);
        return spr;
    }

    function buildScene() {
        root = new THREE.Group();
        root.name = 'quake-root';

        epiMarker = new THREE.Mesh(
            new THREE.SphereGeometry(0.012, 16, 16),
            new THREE.MeshBasicMaterial({ color: 0xff3355 })
        );
        epiMarker.visible = false;
        root.add(epiMarker);

        hypoMarker = new THREE.Mesh(
            new THREE.SphereGeometry(0.008, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xffaa33 })
        );
        hypoMarker.visible = false;
        root.add(hypoMarker);

        pShell = new THREE.Mesh(
            new THREE.SphereGeometry(1, 32, 24),
            new THREE.MeshBasicMaterial({
                color: 0x39c4ff, transparent: true, opacity: 0.22,
                blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
            })
        );
        pShell.visible = false;
        root.add(pShell);

        sShell = new THREE.Mesh(
            new THREE.SphereGeometry(1, 32, 24),
            new THREE.MeshBasicMaterial({
                color: 0xffa030, transparent: true, opacity: 0.30,
                blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
            })
        );
        sShell.visible = false;
        root.add(sShell);

        /* Surface-Welle (Ring an der Erdoberfläche, wächst vom Epizentrum) */
        surfaceRing = new THREE.Mesh(
            new THREE.TorusGeometry(1, 0.012, 10, 72),
            new THREE.MeshBasicMaterial({
                color: 0xff5566, transparent: true, opacity: 0.5,
                blending: THREE.AdditiveBlending, depthWrite: false
            })
        );
        surfaceRing.visible = false;
        root.add(surfaceRing);

        STATIONS.forEach(function (st) {
            var m = new THREE.Mesh(
                new THREE.SphereGeometry(0.006, 10, 10),
                new THREE.MeshBasicMaterial({ color: 0x3cff9a })
            );
            var v = QuakeSim.latLonToVec(st.lat, st.lon, 1.005);
            m.position.set(v.x, v.y, v.z);
            var lbl = makeTextSprite(st.id, '#3cff9a');
            lbl.position.set(v.x * 1.05, v.y * 1.05, v.z * 1.05);
            root.add(m); root.add(lbl);
            stationMeshes[st.id] = m;
        });

        scene.add(root);
    }

    /* ---------- Ereignis anwenden ---------- */

    function selectStations(lat, lon) {
        var arr = STATIONS.map(function (st) {
            return {
                st: st,
                dist: QuakeSim.greatCircleKm(lat, lon, st.lat, st.lon)
            };
        });
        arr.sort(function (a, b) { return a.dist - b.dist; });
        return arr.slice(0, 3);
    }

    function applyEvent(ev) {
        evt = ev;
        tSim = 0; running = false;

        var rH = 1 - (ev.depth / EARTH_R_KM);
        epiVec = QuakeSim.latLonToVec(ev.lat, ev.lon, 1.0);
        hypoVec = QuakeSim.latLonToVec(ev.lat, ev.lon, rH);
        epiMarker.position.set(epiVec.x, epiVec.y, epiVec.z);
        hypoMarker.position.set(hypoVec.x, hypoVec.y, hypoVec.z);
        epiMarker.visible = true;
        hypoMarker.visible = ev.depth > 2;

        traces = selectStations(ev.lat, ev.lon).map(function (rec, i) {
            return {
                st: rec.st,
                dist: rec.dist,
                color: ['#7fd4ff', '#ffd166', '#ff7b72'][i],
                seis: QuakeSim.makeSeismogram(rec.dist, ev.depth, ev.mag,
                                              1000 + i * 17 + ev.depth)
            };
        });
        maxDur = 0;
        traces.forEach(function (tr) { maxDur = Math.max(maxDur, tr.seis.duration); });

        /* Arrival-Bursts für alle Stationen planen (P-Ankunftszeit) */
        arrivalFlashes.forEach(function (f) {
            root.remove(f.mesh);
            if (f.mesh.geometry) f.mesh.geometry.dispose();
            if (f.mesh.material) f.mesh.material.dispose();
        });
        arrivalFlashes = [];
        traces.forEach(function (tr) {
            var tP = tr.seis.arrivals.p;
            if (typeof tP === 'number' && isFinite(tP) && tP > 0) {
                spawnArrivalFlash(tr.st.id, tP);
            }
        });

        updateInfo();
        drawSeismo();
        updateTimeLabel();
    }

    /* ---------- Simulation ---------- */

    function trigger() {
        if (!evt) return;
        tSim = 0; running = true;
        lastNow = performance.now();
        /* Zentrale CineEngine (Etappe 9): ein Frame-Takt fuer alle Module.
           Fallback: eigener RAF-Loop, falls cine_engine.js fehlt. */
        if (global.CineEngine && global.CineEngine.start && !ceHandle) {
            ceHandle = global.CineEngine.start(function (dt) { stepQuake(dt); }, 'quake');
        } else if (!rafId) {
            rafId = requestAnimationFrame(loop);
        }
        /* Event-Bus: andere Module (Kamera, Marker) koennen auf new quake
           reagieren — synchronisierte Choreografie ohne Direkt-Kopplung. */
        if (global.CineEngine && evt) {
            try { global.CineEngine.emit('quake:new', { lat: evt.lat, lon: evt.lon, depthKm: evt.depthKm, mag: evt.mag }); } catch (e) {}
        }
    }

    function reset() {
        tSim = 0; running = false;
        pShell.visible = false; sShell.visible = false;
        if (surfaceRing) surfaceRing.visible = false;
        for (var fa = 0; fa < arrivalFlashes.length; fa++) {
            root.remove(arrivalFlashes[fa].mesh);
            if (arrivalFlashes[fa].mesh.geometry) arrivalFlashes[fa].mesh.geometry.dispose();
            if (arrivalFlashes[fa].mesh.material) arrivalFlashes[fa].mesh.material.dispose();
        }
        arrivalFlashes = [];
        camAnnounced = false;
        if (evt) epiMarker.visible = true;
        drawSeismo();
        updateTimeLabel();
    }

    /* ---------- Choreografie (Etappe 9) ---------- */

    /* Surface-Welle: Ring an der Erdoberfläche, wächst vom Epizentrum
       mit der langsamen Surface-Geschwindigkeit (~3,5 km/s). */
    function updateSurfaceRing() {
        if (!surfaceRing || !evt) return;
        var kmPerRad = EARTH_R_KM; // Oberflächengrößkreis in km
        var ang = (3.5 * tSim) / kmPerRad; // Winkelabstand des Wellenfronts
        // Ring in Epizentrums-Ebene, normal zeigt radial nach außen
        surfaceRing.visible = tSim > 0 && ang < Math.PI * 0.9;
        if (!surfaceRing.visible) return;
        surfaceRing.position.copy(epiVec);
        surfaceRing.lookAt(surfaceRing.position.clone().multiplyScalar(2));
        surfaceRing.scale.setScalar(Math.max(0.001, ang));
        surfaceRing.material.opacity = 0.5 * Math.max(0, 1 - ang / (Math.PI * 0.9));
    }

    /* Kurzer Leucht-Burst an einer Station, wenn P-Welle ankommt
       (Arrival-Zeit aus dem Seismogramm, sim-Sekunden). */
    function spawnArrivalFlash(stId, tArr) {
        var m = stationMeshes[stId];
        if (!m || !global.THREE) return;
        var b = new THREE.Mesh(
            new THREE.SphereGeometry(0.02, 12, 12),
            new THREE.MeshBasicMaterial({
                color: 0x39c4ff, transparent: true, opacity: 0.85,
                blending: THREE.AdditiveBlending, depthWrite: false
            })
        );
        b.position.copy(m.position);
        root.add(b);
        arrivalFlashes.push({ mesh: b, born: tArr, life: 3.0 });
    }

    function stepArrivalFlashes() {
        for (var i = arrivalFlashes.length - 1; i >= 0; i--) {
            var f = arrivalFlashes[i];
            var age = tSim - f.born;
            if (age < 0) continue;
            if (age > f.life) {
                root.remove(f.mesh);
                if (f.mesh.geometry) f.mesh.geometry.dispose();
                if (f.mesh.material) f.mesh.material.dispose();
                arrivalFlashes.splice(i, 1);
                continue;
            }
            var k = age / f.life;
            f.mesh.scale.setScalar(1 + k * 3.5);
            f.mesh.material.opacity = 0.85 * (1 - k);
        }
    }

    /* Kamera-Annäherung über den CineEngine-Event-Bus ('quake:new' hört der
       CameraDirector in main.js an — keine Direkt-Kopplung). choreoMode=false
       oder ein aktiver fremder quakeMode unterbinden den Start; der Director
       bricht bei Nutzereingriff selbst ab (unterbrechbar). */
    var camAnnounced = false;
    function maybeFlyToEpicenter() {
        if (!choreoMode || !evt || camAnnounced) return;
        if (lastModeEvent && lastModeEvent.mode && lastModeEvent.mode !== 'quake') return;
        var CE = global.CineEngine;
        if (!CE || !CE.emit) return;
        camAnnounced = true;
        try {
            CE.emit('quake:focus', {
                lat: evt.lat, lon: evt.lon, mag: evt.mag,
                dist: 0.55 + Math.min(0.9, evt.mag * 0.08), durMs: 2600
            });
        } catch (e) { /* Bus nicht bereit — Simulation läuft trotzdem */ }
    }

    /* Ein Simulationsschritt — gemeinsam fuer Engine- und RAF-Pfad. */
    function stepQuake(dtReal) {
        if (!(dtReal > 0)) dtReal = 0;
        var now = performance.now();
        if (running && evt) {
            tSim += dtReal * speed;
            if (tSim >= maxDur) { tSim = maxDur; running = false; }
            updateVisuals(now);
            drawSeismo();
            updateTimeLabel();
        } else if (evt && epiMarker.visible) {
            // Epizentrum-Puls weiterlaufen lassen
            var s = 1 + 0.35 * Math.sin(now * 0.006);
            epiMarker.scale.setScalar(s);
        }
    }

    function loop(now) {
        rafId = requestAnimationFrame(loop);
        var dtReal = Math.min(0.1, (now - lastNow) / 1000);
        lastNow = now;
        stepQuake(dtReal);
    }

    function updateVisuals(now) {
        if (!evt) return;
        var rP = V_P_VIS * tSim / EARTH_R_KM;   // Erdradien
        var rS = V_S_VIS * tSim / EARTH_R_KM;

        pShell.position.copy(hypoVec);
        sShell.position.copy(hypoVec);
        pShell.visible = tSim > 0 && rP < SCENE_KM;
        sShell.visible = tSim > 0 && rS < SCENE_KM;
        if (pShell.visible) pShell.scale.setScalar(Math.max(0.001, rP));
        if (sShell.visible) sShell.scale.setScalar(Math.max(0.001, rS));
        // Auslaufenden Schalen verblassen lassen
        pShell.material.opacity = 0.22 * Math.max(0, 1 - rP / SCENE_KM);
        sShell.material.opacity = 0.30 * Math.max(0, 1 - rS / SCENE_KM);

        var s = 1 + 0.35 * Math.sin(now * 0.006);
        epiMarker.scale.setScalar(s);

        /* Choreografie (Etappe 9): Surface-Ring, Arrival-Bursts, Kamera */
        updateSurfaceRing();
        stepArrivalFlashes();
        maybeFlyToEpicenter();
    }

    /* ---------- Seismogramm-Canvas ---------- */

    function drawSeismo() {
        if (!ctx2d) return;
        var W = canvas.width, H = canvas.height;
        ctx2d.fillStyle = '#070c12';
        ctx2d.fillRect(0, 0, W, H);
        if (!traces.length) {
            ctx2d.fillStyle = '#5a7184';
            ctx2d.font = '12px monospace';
            ctx2d.fillText('Kein Ereignis — Preset wählen & Start', 20, H / 2);
            return;
        }
        var winSec = 240;
        var tEnd = Math.max(tSim, winSec);
        var tStart = tEnd - winSec;
        var rowH = H / traces.length;

        traces.forEach(function (tr, i) {
            var midY = rowH * i + rowH / 2;
            var maxA = tr.seis.amp * 5.0;
            var pxPer = (rowH * 0.36) / Math.max(1e-9, maxA);

            // Zeilentrenner + Label
            ctx2d.strokeStyle = '#1c2836';
            ctx2d.beginPath(); ctx2d.moveTo(0, rowH * i); ctx2d.lineTo(W, rowH * i); ctx2d.stroke();
            ctx2d.fillStyle = '#8fa8b8';
            ctx2d.font = '10px monospace';
            ctx2d.fillText(tr.st.name + ' ' + Math.round(tr.dist) + ' km',
                           6, rowH * i + 11);

            // Ankunfts-Marker (P cyan, S orange, L rot)
            [['p', '#39c4ff', 'P'], ['s', '#ffa030', 'S'], ['l', '#ff5566', 'L']].forEach(function (m) {
                var t0 = tr.seis.arrivals[m[0]];
                if (t0 >= tStart && t0 <= tEnd) {
                    var x = (t0 - tStart) / winSec * W;
                    ctx2d.strokeStyle = m[1];
                    ctx2d.setLineDash([3, 3]);
                    ctx2d.beginPath(); ctx2d.moveTo(x, rowH * i + 2); ctx2d.lineTo(x, rowH * (i + 1) - 2); ctx2d.stroke();
                    ctx2d.setLineDash([]);
                    ctx2d.fillStyle = m[1];
                    ctx2d.fillText(m[2], x + 2, rowH * (i + 1) - 6);
                }
            });

            // Spur
            var s0 = Math.max(0, Math.floor(tStart));
            var s1 = Math.min(tr.seis.samples.length - 1, Math.ceil(tEnd));
            ctx2d.strokeStyle = tr.color;
            ctx2d.lineWidth = 1;
            ctx2d.beginPath();
            for (var idx = s0; idx <= s1; idx++) {
                var sp = tr.seis.samples[idx];
                var x = (sp.t - tStart) / winSec * W;
                var y = midY - sp.v * pxPer;
                if (idx === s0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
            }
            ctx2d.stroke();

            // Abspielposition
            if (running || tSim > 0) {
                var xp = (tSim - tStart) / winSec * W;
                if (xp >= 0 && xp <= W) {
                    ctx2d.strokeStyle = '#e8f4ff';
                    ctx2d.beginPath(); ctx2d.moveTo(xp, rowH * i); ctx2d.lineTo(xp, rowH * (i + 1)); ctx2d.stroke();
                }
            }
        });
    }

    // --- Phase E: dispose() — entfernt nur quake-eigene Objekte ----------
    var uiRoot = null;
    var disposed = false;
    function dispose() {
        if (disposed) return;
        disposed = true;
        running = false;
        /* Engine-Handle abmelden (Etappe 9), sonst tickte die Simulation
           nach dispose weiter oder pruefte tote Referenzen. */
        if (global.CineEngine && ceHandle) {
            try { global.CineEngine.stop(ceHandle); } catch (e) {}
            ceHandle = 0;
        }
        // Eigene Root-Gruppe (Marker, Wellen, Pfeile) entfernen + freigeben
        if (root) {
            root.traverse(function (o) {
                if (o.geometry && o.geometry.dispose) o.geometry.dispose();
                var mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
                for (var q = 0; q < mats.length; q++) { if (mats[q].map) mats[q].map.dispose(); mats[q].dispose(); }
            });
            if (root.parent) root.parent.remove(root);
        }
        root = null; epiMarker = null; hypoMarker = null; pShell = null; sShell = null;
        surfaceRing = null; arrivalFlashes = [];
        // Bus-Listener (Etappe 9) abmelden
        if (typeof choreoOffBus === 'function') { try { choreoOffBus(); } catch (e) {} choreoOffBus = null; }
        // Seismogramm-Canvas & UI entfernen
        if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
        uiRoot = null;
        evt = null;
        if (typeof window !== 'undefined') { try { delete window.__quake; } catch (e) { window.__quake = undefined; } }
    }

    /* ---------- UI ---------- */

    function buildUI() {
        var panel = document.getElementById('panel');
        if (!panel) return;
        uiRoot = document.createElement('div');
        uiRoot.className = 'module-quake';
        var h = document.createElement('h2');
        h.textContent = 'Erdbeben-Simulator';
        uiRoot.appendChild(h);
        panel.appendChild(uiRoot);

        var ctl = document.createElement('div');
        ctl.className = 'ctl';
        ctl.innerHTML =
            '<label>Ereignis</label>' +
            '<select id="quake-preset"></select>' +
            '<label>Spez. Lat <span class="val" id="v-qlat"></span></label>' +
            '<input type="range" id="quake-lat" min="-90" max="90" step="0.5" value="38.3">' +
            '<label>Spez. Lon <span class="val" id="v-qlon"></span></label>' +
            '<input type="range" id="quake-lon" min="-180" max="180" step="0.5" value="142.4">' +
            '<label>Tiefe <span class="val" id="v-qdepth"></span></label>' +
            '<input type="range" id="quake-depth" min="0" max="700" step="1" value="29">' +
            '<label>Magnitude <span class="val" id="v-qmag"></span></label>' +
            '<input type="range" id="quake-mag" min="4" max="9.5" step="0.1" value="9.1">' +
            '<label style="display:flex;align-items:center;gap:6px;margin-top:8px">' +
            '<input type="checkbox" id="quake-choreo" checked> ' +
            'Kamera-Ann&auml;herung (cinematic focus)</label>' +
            '<label>Zeitraffer <span class="val" id="v-qspeed"></span></label>' +
            '<select id="quake-speed">' +
            '<option value="1">1&times;</option>' +
            '<option value="10" selected>10&times;</option>' +
            '<option value="60">60&times;</option>' +
            '<option value="240">240&times;</option>' +
            '</select>';
        uiRoot.appendChild(ctl);

        var btns = document.createElement('div');
        btns.className = 'btn-row';
        btns.innerHTML =
            '<button class="btn" id="quake-start">&#9654; Beben auslösen</button>' +
            '<button class="btn" id="quake-reset">&#8634; Reset</button>';
        uiRoot.appendChild(btns);

        ui.time = document.createElement('div');
        ui.time.className = 'hint';
        ui.time.id = 'quake-time';
        panel.appendChild(ui.time);

        canvas = document.createElement('canvas');
        canvas.id = 'quake-trace';
        canvas.width = 272; canvas.height = 216;
        canvas.style.width = '100%';
        canvas.style.marginTop = '6px';
        canvas.style.border = '1px solid #1c2836';
        canvas.style.borderRadius = '4px';
        uiRoot.appendChild(canvas);
        ctx2d = canvas.getContext('2d');

        var legend = document.createElement('div');
        legend.className = 'hint';
        legend.innerHTML =
            '<span style="color:#39c4ff">&#9679;</span> P-Welle &nbsp;' +
            '<span style="color:#ffa030">&#9679;</span> S-Welle &nbsp;' +
            '<span style="color:#ff5566">&#9679;</span> Surface &nbsp;' +
            '<span style="color:#3cff9a">&#9679;</span> Stationen' +
            '<div style="margin-top:6px;border-top:1px solid #1c2836;padding-top:5px">' +
            '<b>Modell:</b> Laufzeitkurven aus <i>homogenen Durchschnitts-' +
            'geschwindigkeiten</i> (v<sub>P</sub>(d), v<sub>S</sub> = v<sub>P</sub>/1,75). ' +
            'Simplified physical approximation &ndash; kein layered-Erdmodell ' +
            '(keine Sprungschichten REF/410/660 km), keine realen Reisezeit-Kurven.</div>';
        uiRoot.appendChild(legend);

        ui.info = document.createElement('div');
        ui.info.className = 'hint';
        ui.info.id = 'quake-info';
        panel.appendChild(ui.info);

        // Preset-Dropdown füllen
        ui.preset = document.getElementById('quake-preset');
        PRESETS.forEach(function (p) {
            var o = document.createElement('option');
            o.value = p.id; o.textContent = p.name;
            ui.preset.appendChild(o);
        });

        ui.lat = document.getElementById('quake-lat');
        ui.lon = document.getElementById('quake-lon');
        ui.depth = document.getElementById('quake-depth');
        ui.mag = document.getElementById('quake-mag');
        ui.speed = document.getElementById('quake-speed');
        ui.vLat = document.getElementById('v-qlat');
        ui.vLon = document.getElementById('v-qlon');
        ui.vDepth = document.getElementById('v-qdepth');
        ui.vMag = document.getElementById('v-qmag');
        ui.vSpeed = document.getElementById('v-qspeed');
        ui.choreo = document.getElementById('quake-choreo');
        if (ui.choreo) {
            choreoMode = ui.choreo.checked;
            ui.choreo.addEventListener('change', function () { choreoMode = ui.choreo.checked; });
        }
        /* Modus-Umschaltung (Etappe 9): main.js / CINEMATIC-Mode kann über den
           Bus einen fremden Modus melden ('mode:change'); während dessen
           (mode !== 'quake') bleibt die Kamera-Annäherung stumm. */
        if (global.CineEngine && global.CineEngine.on) {
            try {
                choreoOffBus = global.CineEngine.on('mode:change', function (p) {
                    lastModeEvent = (p && typeof p.mode === 'string') ? p : null;
                    if (lastModeEvent && lastModeEvent.mode !== 'quake') camAnnounced = false;
                    else camAnnounced = false;
                });
            } catch (eBus) { choreoOffBus = null; }
        }

        function fromSliders(name) {
            applyEvent({
                name: name || 'Eigener Ort',
                lat: parseFloat(ui.lat.value),
                lon: parseFloat(ui.lon.value),
                depth: parseFloat(ui.depth.value),
                mag: parseFloat(ui.mag.value)
            });
            syncLabels();
        }
        function syncLabels() {
            ui.vLat.textContent = parseFloat(ui.lat.value).toFixed(1) + '°';
            ui.vLon.textContent = parseFloat(ui.lon.value).toFixed(1) + '°';
            ui.vDepth.textContent = ui.depth.value + ' km';
            ui.vMag.textContent = 'M ' + parseFloat(ui.mag.value).toFixed(1);
            ui.vSpeed.textContent = ui.speed.value + '×';
        }

        ui.preset.addEventListener('change', function () {
            var p = null;
            PRESETS.forEach(function (q) { if (q.id === ui.preset.value) p = q; });
            if (!p) return;
            ui.lat.value = p.lat; ui.lon.value = p.lon;
            ui.depth.value = p.depth; ui.mag.value = p.mag;
            fromSliders(p.name);
        });
        [ui.lat, ui.lon, ui.depth, ui.mag].forEach(function (el) {
            el.addEventListener('input', function () {
                ui.preset.value = '';
                fromSliders();
            });
        });
        ui.speed.addEventListener('input', function () {
            speed = parseInt(ui.speed.value, 10);
            syncLabels();
        });
        document.getElementById('quake-start').addEventListener('click', trigger);
        document.getElementById('quake-reset').addEventListener('click', reset);

        syncLabels();
    }

    function updateInfo() {
        if (!ui.info || !evt) return;
        var html =
            '<b>' + evt.name + '</b><br>' +
            'Epizentrum: ' + evt.lat.toFixed(1) + '&deg;, ' + evt.lon.toFixed(1) + '&deg; &middot; ' +
            'Tiefe ' + evt.depth + ' km &middot; M ' + evt.mag.toFixed(1) + '<br>';
        traces.forEach(function (tr) {
            var tt = QuakeSim.travelTimes(tr.dist, evt.depth);
            html += '<span style="color:' + tr.color + '">&#9679;</span> ' +
                tr.st.name + ': ' + Math.round(tr.dist) + ' km &mdash; ' +
                'P ' + Math.round(tt.pSec) + 's, S ' + Math.round(tt.sSec) + 's, L ' +
                Math.round(tt.lSec) + 's<br>';
        });
        ui.info.innerHTML = html;
    }

    function updateTimeLabel() {
        if (!ui.time) return;
        ui.time.textContent = 'T + ' + tSim.toFixed(0) + ' s' +
            (running ? ' (läuft, ' + speed + '×)' : (tSim >= maxDur ? ' — fertig' : ''));
    }

    /* ---------- Init ---------- */

    function init() {
        var ok = (typeof scene !== 'undefined') && scene &&
                 (typeof camera !== 'undefined') && camera &&
                 (typeof renderer !== 'undefined') && renderer;
        if (!ok) {
            console.warn('quake: main.js-Globals (scene/camera/renderer) nicht gefunden — übersprungen.');
            return;
        }
        if (disposed) { disposed = false; } // Re-Init nach dispose erlaubt
        if (root) { dispose(); disposed = false; } // doppelte init() -> vorher aufräumen
        buildScene();
        buildUI();
        // Startzustand: Tōhoku vorgeladen (noch nicht ausgelöst)
        applyEvent(PRESETS[0]);

        window.__quake = {
            trigger: trigger,
            reset: reset,
            applyEvent: applyEvent,
            setTime: function (t) { tSim = Math.max(0, Math.min(maxDur, t)); updateVisuals(performance.now()); drawSeismo(); updateTimeLabel(); },
            event: function () { return evt; },
            traces: function () { return traces; },
            getTime: function () { return tSim; },
            isRunning: function () { return running; },
            dispose: dispose
        };
        console.log('quake.js: Erdbeben-Simulator aktiv (P/S-Wellen + Seismogramm).');
    }

    window.__quakeModuleGuard = window.__quakeModuleGuard || {};
    if (window.__quakeModuleGuard.initDone) {
        // Init bereits gelaufen (Duplikat-Schutz)
    } else if (global.__earthScene && global.__earthScene.registerModule &&
               typeof scene !== 'undefined' && scene) {
        // Zentrale API: registerModule('quake', init, dispose) — Init genau 1×
        window.__quakeModuleGuard.initDone = true;
        try { global.__earthScene.registerModule('quake', init, dispose); }
        catch (e) { console.warn('[quake] registerModule', e); }
    } else if (document.readyState === 'loading') {
        window.__quakeModuleGuard.initDone = true;
        document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 0); });
    } else {
        window.__quakeModuleGuard.initDone = true;
        setTimeout(init, 0);
    }
})(typeof window !== 'undefined' ? window : this);