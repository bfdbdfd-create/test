/* =============================================================================
   PLANETARY EARTH OBSERVATORY — plates3d.js
   Tektonik-Layer (Three.js-Visualisierung auf plates.js-Daten)

   Zeichnet:
   - Plattengrenzen als leuchtende Röhren (TubeGeometry), farbcodiert:
       divergent  = orange   (Spreadingszentrum / Rift)
       convergent = rot      (Subduktion / Kollision)
       transform  = grün     (Strike-Slip)
   - Platten-Marker (Ankerpunkt) mit Geschwindigkeitspfeilen (cm/a)
   - Eulersche Rotationspole (violette Oktaeder)
   - Platten-Namen als Sprite-Labels
   - Plattendrift: Zeitachse 0..100 Myr — Marker/Pfeile wandern kinematisch
     (PlateData.rotatePoint, starre Rotation). Grenz-Geometrie bleibt
     statisch, damit die Lesbarkeit erhalten bleibt (dokumentierte
     Vereinfachung: echte Grenzen migrieren mit).
   - Plattenselektion per Dropdown oder Klick auf Pfeil/Marker;
     Info-Panel zeigt kinematische Daten + Relative-Geschwindigkeiten
     zuallen Nachbargrenzen.

   wissenschaftliche Einordnung: illustrativesEducationsmodell (siehe
   plates.js-Dokumentation). Keine Rekonstruktion, keine Prognose.
   ============================================================================= */
(function (global) {
    'use strict';

    var PD = null;        // PlateData-API
    var scene = null;
    var camera = null;

    var root = null;                      // Haupt-Gruppe
    var boundaryGroups = { divergent: [], convergent: [], transform: [] };
    var plates = {};                      // id -> {marker, arrow, label, def}
    var selectedId = null;
    var driftMyr = 0;

    var ui = {};                          // DOM-Referenzen
    var uiBinds = [];                    // {el, ev, fn}-Register für dispose()
    var raycaster = null;
    var pickables = [];                  // Meshes für Klick-Selektion
    var onPointerDown = null;            // Listener-Referenz für dispose()
    var built = false;                   // Idempotenz-Schutz für build()

    var TYPES = ['divergent', 'convergent', 'transform'];
    /* Etappe 4 (Punkt 10): Boundary-Kinematik (Pulse, rift particles, shear) */
    var kinematics = [];       // {kind, objs, phases, t, dir, center, type, boundaryIndex}
    var kinCeHandle = 0;       // CineEngine-Handle der Kinematik-Schleife
    var TYPE_COLOR = { divergent: 0xff7a3c, convergent: 0xff3c5c, transform: 0x3cff9a };
    var POLE_COLOR = 0xb388ff;
    var ANCHOR_COLOR = 0x4fc3f7;

    /* ------------------------------------------------------- Koordinaten --- */

    /* lat/lon (Grad) -> Three.js-Vektor (Y-up), Radius r */
    function toVec3(lat, lon, r) {
        var la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
        var c = Math.cos(la);
        return new THREE.Vector3(
            r * c * Math.cos(lo),
            r * Math.sin(la),
            r * c * Math.sin(lo)
        );
    }

    /* Lokale Ost-/Nord-Richtung als Three.js-Vektoren */
    function basis3(lat, lon) {
        var la = lat * Math.PI / 180, lo = lon * Math.PI / 180;
        var E = new THREE.Vector3(-Math.sin(lo), 0, Math.cos(lo));
        var N = new THREE.Vector3(-Math.sin(la) * Math.cos(lo), Math.cos(la), -Math.sin(la) * Math.sin(lo));
        return { E: E, N: N };
    }

    /* Tangentialgeschwindigkeit (east/north in cm/a) -> 3D-Richtungsvektor */
    function velocityDir3(lat, lon, east, north) {
        var b = basis3(lat, lon);
        var d = new THREE.Vector3()
            .addScaledVector(b.E, east)
            .addScaledVector(b.N, north);
        if (d.lengthSq() < 1e-12) d.set(0, 1, 0);
        return d.normalize();
    }

    /* Great-Circle-Interpolation zwischen zwei lat/lon-Punkten */
    function gcPoint(a, b, t) {
        var va = toVec3(a[0], a[1], 1), vb = toVec3(b[0], b[1], 1);
        var dot = Math.max(-1, Math.min(1, va.dot(vb)));
        var om = Math.acos(dot);
        if (om < 1e-8) return va.clone().lerp(vb, t).normalize();
        var s = Math.sin(om);
        var p = new THREE.Vector3()
            .addScaledVector(va, Math.sin((1 - t) * om) / s)
            .addScaledVector(vb, Math.sin(t * om) / s);
        return p.normalize();
    }

    /* --------------------------------------------------------- Grenzen ----- */

    function buildBoundaries() {
        PD.BOUNDARIES.forEach(function (b, bi) {
            var pts = [];
            var subdiv = 10;
            for (var i = 0; i < b.points.length - 1; i++) {
                for (var s = 0; s < subdiv; s++) {
                    pts.push(gcPoint(b.points[i], b.points[i + 1], s / subdiv));
                }
            }
            pts.push(toVec3(b.points[b.points.length - 1][0], b.points[b.points.length - 1][1], 1));
            // Radius leicht über der Oberfläche
            for (var j = 0; j < pts.length; j++) pts[j].multiplyScalar(1.006);

            var curve = new THREE.CatmullRomCurve3(pts);
            var tubeGeo = new THREE.TubeGeometry(curve, pts.length * 2, 0.0038, 6, false);
            var tubeMat = new THREE.MeshBasicMaterial({
                color: TYPE_COLOR[b.type],
                transparent: true,
                opacity: 0.85,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            });
            var tube = new THREE.Mesh(tubeGeo, tubeMat);
            tube.userData.boundaryIndex = bi;
            root.add(tube);
            boundaryGroups[b.type].push(tube);
            /* Etappe 4 (Punkt 10): Kinematik je Boundary-Typ */
            addBoundaryKinematics(b, pts);
        });
    }

    /* ------------------------------------------------------- Kinematik (Etappe 4, Punkt 10) ------- */
    /* Boundary-Animationen konsistent zum Drift-Modell:
       divergent  -> Rift-Partikel fließen seitlich vom Mittelpunkt weg + Puls
       convergent -> Kontraktions-Puls (Tubes "atmen" zusammen) + Subductions-Tick
       transform  -> Scher-Partikel gleiten entlang des Pfades in Driftrichtung      */
    function addBoundaryKinematics(b, pts) {
        var n = pts.length;
        if (n < 2) return;
        var mid = pts[Math.floor(n / 2)];
        var entry = { kind: b.type, phases: [], t: Math.random() * 10, center: mid, tube: null, pts: pts, points: null };
        if (b.type === 'divergent' || b.type === 'transform') {
            var NP = 48;
            var pos = new Float32Array(NP * 3);
            for (var i = 0; i < NP; i++) entry.phases.push(Math.random());
            var geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            var mat = new THREE.PointsMaterial({
                color: TYPE_COLOR[b.type], size: 0.005, transparent: true, opacity: 0.9,
                depthWrite: false, blending: THREE.AdditiveBlending
            });
            entry.points = new THREE.Points(geo, mat);
            root.add(entry.points);
        }
        kinematics.push(entry);
        if (!kinCeHandle && global.CineEngine && global.CineEngine.start) {
            kinCeHandle = global.CineEngine.start(function (dt) { stepKinematics(dt); }, 'plates-kin');
        }
    }

    function samplePath(pts, f) {
        var n = pts.length - 1;
        var x = Math.max(0, Math.min(0.999999, f)) * n;
        var i0 = Math.floor(x), i1 = Math.min(n, i0 + 1), fr = x - i0;
        var a = pts[i0], b = pts[i1];
        return new THREE.Vector3(
            a.x + (b.x - a.x) * fr,
            a.y + (b.y - a.y) * fr,
            a.z + (b.z - a.z) * fr
        );
    }

    function stepKinematics(dt) {
        kinClock += dt;
        var driftSpeed = 0.05 + driftMyr * 0.0004;   // konsistent zum Drift-Regler (cm/Jahr-Skala)
        for (var k = 0; k < kinematics.length; k++) {
            var e = kinematics[k];
            e.t += dt;
            if (!e.points) continue;
            var arr = e.points.geometry.attributes.position.array;
            var n = e.pts.length;
            var midIdx = (n - 1) / 2;
            for (var i = 0; i < e.phases.length; i++) {
                var ph = e.phases[i];
                var v;
                if (e.kind === 'divergent') {
                    /* Rift: Partikel wandern vom Mittelunkt nach außen und neu auf */
                    ph += dt * (0.05 + driftSpeed);
                    if (ph > 1) ph -= 1;
                    var side = (i % 2 === 0) ? 1 : -1;
                    var f = 0.5 + side * ph * 0.5;
                    v = samplePath(e.pts, f);
                } else {
                    /* Transform: Scher-Partikel gleiten in Driftrichtung entlang des Pfades */
                    ph += dt * driftSpeed * 1.5;
                    if (ph > 1) ph -= 1;
                    v = samplePath(e.pts, ph);
                }
                arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
            }
            e.points.geometry.attributes.position.needsUpdate = true;
        }
        /* Konvergent: sanfter Kontraktions-Puls (visuell, keine Geometrie-Änderung) */
        var pulse = 0.78 + 0.10 * Math.sin(kinClock * 1.4);
        var cg = boundaryGroups.convergent;
        for (var c = 0; c < cg.length; c++) cg[c].material.opacity = pulse;
    }
    var kinClock = 0;

    /* --------------------------------------------------- Platten-Polygone --- */
    /* Stage 10: sphärische Platten-Geometrie aus Eckpunkten.
       Jeder Eintrag in PLATE_POLYGONS: { id, vertices: [[lat,lon],...], color }.
       Die Polygone werden als Triangle-Fan aus dem Schwerpunkt trianguliert
       und auf die Sphäre projiziert. Bei Drift rotieren alle Ecken mit. */
    var PLATE_POLYGONS = [
        { id: 'PAC', name: 'Pazifische Platte', color: 0x1a3a5c,
          vertices: [[-30,180],[-30,-120],[0,-120],[30,-120],[50,-160],[50,160],[30,160],[0,160],[-30,160]] },
        { id: 'NAM', name: 'Nordamerikanische Platte', color: 0x2a4a3a,
          vertices: [[10,-120],[10,-60],[30,-60],[50,-60],[60,-120],[50,-140],[30,-140],[10,-130]] },
        { id: 'EUR', name: 'Eurasische Platte', color: 0x3a3a2a,
          vertices: [[30,-10],[30,60],[45,60],[60,60],[60,-10],[45,-10],[30,-10]] },
        { id: 'AFR', name: 'Afrikanische Platte', color: 0x4a3a2a,
          vertices: [[-35,-20],[-35,50],[0,50],[30,50],[30,-20],[0,-20],[-35,-20]] },
        { id: 'ANT', name: 'Antarktische Platte', color: 0x2a3a4a,
          vertices: [[-60,-180],[-60,180],[-90,180],[-90,-180]] },
        { id: 'IND', name: 'Indo-Australische Platte', color: 0x3a4a3a,
          vertices: [[-10,60],[-10,120],[-35,120],[-35,60]] },
        { id: 'SAM', name: 'Südamerikanische Platte', color: 0x2a4a4a,
          vertices: [[-55,-80],[-55,-30],[0,-30],[10,-60],[0,-80],[-55,-80]] }
    ];

    var platePolygons = {};  // id -> { mesh, group }

    function buildPlatePolygons() {
        PLATE_POLYGONS.forEach(function (poly) {
            if (poly.vertices.length < 3) return;
            // Schwerpunkt berechnen (für Triangle-Fan)
            var cLat = 0, cLon = 0;
            poly.vertices.forEach(function (v) { cLat += v[0]; cLon += v[1]; });
            cLat /= poly.vertices.length; cLon /= poly.vertices.length;
            // Triangle-Fan: Mittelpunkt + Dreiecke
            var positions = [];
            var center = toVec3(cLat, cLon, 1.002);
            for (var i = 0; i < poly.vertices.length; i++) {
                var a = toVec3(poly.vertices[i][0], poly.vertices[i][1], 1.002);
                var b = toVec3(poly.vertices[(i + 1) % poly.vertices.length][0], poly.vertices[(i + 1) % poly.vertices.length][1], 1.002);
                positions.push(center.x, center.y, center.z);
                positions.push(a.x, a.y, a.z);
                positions.push(b.x, b.y, b.z);
            }
            var geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geo.computeVertexNormals();
            var mat = new THREE.MeshBasicMaterial({
                color: poly.color, transparent: true, opacity: 0.25,
                side: THREE.DoubleSide, depthWrite: false
            });
            var mesh = new THREE.Mesh(geo, mat);
            mesh.userData.plateId = poly.id;
            root.add(mesh);
            platePolygons[poly.id] = { mesh: mesh, def: poly };
        });
    }

    /* Stage 10: Polygon-Ecken bei Drift kinematisch rotieren */
    function updatePlatePolygons() {
        Object.keys(platePolygons).forEach(function (pid) {
            var rec = platePolygons[pid];
            var poly = rec.def;
            // Robust: geometrie/attribute/position können in Stubs fehlen
            var posAttr = rec.mesh.geometry && rec.mesh.geometry.attributes && rec.mesh.geometry.attributes.position;
            if (!posAttr || !posAttr.array) return;
            var positions = posAttr.array;
            // Schwerpunkt neu berechnen (rotiert)
            var cLat = 0, cLon = 0;
            poly.vertices.forEach(function (v) { cLat += v[0]; cLon += v[1]; });
            cLat /= poly.vertices.length; cLon /= poly.vertices.length;
            var aRot = PD.rotatePoint(pid, cLat, cLon, driftMyr);
            var center = toVec3(aRot.lat, aRot.lon, 1.002);
            var idx = 0;
            for (var i = 0; i < poly.vertices.length; i++) {
                var vr = PD.rotatePoint(pid, poly.vertices[i][0], poly.vertices[i][1], driftMyr);
                var a = toVec3(vr.lat, vr.lon, 1.002);
                var vi = (i + 1) % poly.vertices.length;
                var vr2 = PD.rotatePoint(pid, poly.vertices[vi][0], poly.vertices[vi][1], driftMyr);
                var b = toVec3(vr2.lat, vr2.lon, 1.002);
                positions[idx++] = center.x; positions[idx++] = center.y; positions[idx++] = center.z;
                positions[idx++] = a.x; positions[idx++] = a.y; positions[idx++] = a.z;
                positions[idx++] = b.x; positions[idx++] = b.y; positions[idx++] = b.z;
            }
            rec.mesh.geometry.attributes.position.needsUpdate = true;
            rec.mesh.geometry.computeVertexNormals();
        });
    }

    /* ------------------------------------------------------- Platten ------- */

    function makeLabelSprite(text) {
        var cv = document.createElement('canvas');
        cv.width = 512; cv.height = 96;
        var g = cv.getContext('2d');
        g.font = '600 44px "Segoe UI", Arial, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.shadowColor = 'rgba(0,0,0,0.9)';
        g.shadowBlur = 10;
        g.fillStyle = '#dff1ff';
        g.fillText(text, 256, 48);
        var tex = new THREE.CanvasTexture(cv);
        tex.minFilter = THREE.LinearFilter;
        var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
        var sp = new THREE.Sprite(mat);
        sp.scale.set(0.30, 0.056, 1);
        return sp;
    }

    function buildPlates() {
        PD.PLATES.forEach(function (p) {
            var grp = new THREE.Group();

            /* Anker-Marker */
            var markerGeo = new THREE.SphereGeometry(0.011, 12, 12);
            var markerMat = new THREE.MeshBasicMaterial({ color: ANCHOR_COLOR });
            var marker = new THREE.Mesh(markerGeo, markerMat);
            marker.userData.plateId = p.id;
            grp.add(marker);
            pickables.push(marker);

            /* Stage 6: zentrale Interaktions-Registry — Platte als Target.
               onSelect nutzt die vorhandene Klick-Selektions-Logik. */
            if (global.__earthScene && global.__earthScene.interaction) {
                var vel = PD.velocityAt(p.id, p.anchor.lat, p.anchor.lon);
                try {
                    global.__earthScene.interaction.register({
                        id: 'plate:' + p.id,
                        object: marker,
                        haloScale: 0.06,
                        onSelect: function (m) {
                            var pid = m.id.replace(/^plate:/, '');
                            selectedId = pid;
                            if (ui.select) ui.select.value = pid;
                            highlight(pid);
                            updateInfo();
                        },
                        type: 'plate',
                        name: p.name,
                        lat: p.anchor.lat, lon: p.anchor.lon,
                        properties: {
                            Typ: p.type,
                            Geschwindigkeit: p.speedCmYr + ' cm/a',
                            Azimut: p.azimuthDeg + '°',
                            Euler_Pol: p.eulerPole.lat.toFixed(1) + '°, ' + p.eulerPole.lon.toFixed(1) + '°'
                        },
                        source: 'MORVEL-Plattenmodell (app-intern)',
                        quality: 'Plattenmodell ohne Unsicherheitsangabe',
                        classification: 'measured present-day motion (vereinfachtes Modell)',
                        dataKind: 'MODEL',
                        module: 'plates'
                    });
                } catch (eI) { /* Interaction optional */ }
            }

            /* Geschwindigkeitspfeil */
            var v = PD.velocityAt(p.id, p.anchor.lat, p.anchor.lon);
            var dir = velocityDir3(p.anchor.lat, p.anchor.lon, v.east, v.north);
            var len = 0.07 + v.speed * 0.018;
            var arrow = new THREE.ArrowHelper(dir, toVec3(p.anchor.lat, p.anchor.lon, 1.008), len, 0xffe08a, 0.035, 0.02);
            grp.add(arrow);
            pickables.push(arrow.line);
            arrow.line.userData.plateId = p.id;

            /* Label */
            var label = makeLabelSprite(p.name);
            grp.add(label);

            root.add(grp);
            plates[p.id] = { def: p, group: grp, marker: marker, arrow: arrow, label: label };
        });

        /* Eulersche Pole */
        PD.PLATES.forEach(function (p) {
            var poleGeo = new THREE.OctahedronGeometry(0.013, 0);
            var poleMat = new THREE.MeshBasicMaterial({ color: POLE_COLOR, wireframe: true });
            var pole = new THREE.Mesh(poleGeo, poleMat);
            pole.position.copy(toVec3(p.eulerPole.lat, p.eulerPole.lon, 1.02));
            pole.userData.plateId = p.id;
            root.add(pole);
            plates[p.id].pole = pole;
            pickables.push(pole);
        });
    }

    /* Drift: Marker + Pfeile + Polygone an kinematisch rotierte Position versetzen */
    function updateMarkers() {
        PD.PLATES.forEach(function (p) {
            var rec = plates[p.id];
            if (!rec) return;
            var a = PD.rotatePoint(p.id, p.anchor.lat, p.anchor.lon, driftMyr);
            var pos = toVec3(a.lat, a.lon, 1.008);
            rec.marker.position.copy(pos);
            var v = PD.velocityAt(p.id, a.lat, a.lon);
            var dir = velocityDir3(a.lat, a.lon, v.east, v.north);
            rec.arrow.position.copy(pos);
            rec.arrow.setDirection(dir);
            rec.arrow.setLength(0.07 + v.speed * 0.018, 0.035, 0.02);
            rec.label.position.copy(pos).multiplyScalar(1.045);
        });
        /* Stage 10: Polygone kinematisch mitrotieren */
        updatePlatePolygons();
    }

    function highlight(id) {
        Object.keys(plates).forEach(function (pid) {
            var rec = plates[pid];
            var sel = pid === id;
            rec.marker.scale.setScalar(sel ? 1.8 : 1.0);
            rec.marker.material.color.setHex(sel ? 0xffffff : ANCHOR_COLOR);
            rec.label.material.opacity = sel ? 1.0 : 0.75;
            if (rec.pole) rec.pole.scale.setScalar(sel ? 1.7 : 1.0);
        });
    }

    /* -------------------------------------------------- Info-Panel --------- */

    function neighborsOf(plateId) {
        var out = [];
        PD.BOUNDARIES.forEach(function (b) {
            if (b.plates.indexOf(plateId) >= 0) {
                var other = b.plates[0] === plateId ? b.plates[1] : b.plates[0];
                // Relative Geschwindigkeit am Grenzmittelpunkt
                var mid = b.points[Math.floor(b.points.length / 2)];
                var rv = PD.relativeVelocity(plateId, other, mid[0], mid[1]);
                out.push({ other: other, boundary: b.name, type: b.type, rel: rv });
            }
        });
        return out;
    }

    function updateInfo() {
        var box = ui.plateInfo;
        if (!box) return;
        if (!selectedId) {
            box.innerHTML = '<div class="hint">Platte wählen (Dropdown oder Klick auf Pfeil/Marker/Pol), um kinematische Daten zu sehen.</div>';
            return;
        }
        var p = PD.plateById(selectedId);
        var v = PD.velocityAt(p.id, p.anchor.lat, p.anchor.lon);
        var nb = neighborsOf(p.id);
        var html = '<div class="pi-name">' + p.name + '</div>' +
            '<div class="pi-row">Typ: <b>' + p.type + '</b></div>' +
            '<div class="pi-row">Geschwindigkeit: <b>' + v.speed.toFixed(1) + ' cm/a</b></div>' +
            '<div class="pi-row">Richtung (Azimut): <b>' + p.azimuthDeg.toFixed(0) + '&deg;</b></div>' +
            '<div class="pi-row">|&omega;| (Rotationsrate): <b>' + (p.omegaMag * 1e6).toFixed(2) + ' &micro;rad/Myr</b></div>' +
            '<div class="pi-row">Eulerscher Pol: <b>' + p.eulerPole.lat.toFixed(1) + '&deg;, ' + p.eulerPole.lon.toFixed(1) + '&deg;</b></div>';
        if (nb.length) {
            html += '<div class="pi-sub">Nachbar grenzen (Relative Geschwindigkeit am Grenzmittelpunkt):</div>';
            nb.forEach(function (n) {
                var oName = PD.plateById(n.other) ? PD.plateById(n.other).name : n.other;
                html += '<div class="pi-row small">' + n.boundary + ' &rarr; ' + oName +
                    ': <b>' + n.rel.speed.toFixed(1) + ' cm/a</b> (' + PD.TYPE_LABELS[n.type].split(' ')[0] + ')</div>';
            });
        }
        box.innerHTML = html;
    }

    /* --------------------------------------------------------- UI ---------- */

    var uiBound = false; // Idempotenz: bindUI nur 1× aktiv

    function bindUI() {
        if (uiBound) return; // kein doppeltes Binden (main.js + guardedInit)
        uiBound = true;
        ui.platesChk = document.getElementById('cb-plates');
        ui.boundChk = document.getElementById('cb-boundaries');
        ui.typeChks = {
            divergent: document.getElementById('cb-divergent'),
            convergent: document.getElementById('cb-convergent'),
            transform: document.getElementById('cb-transform')
        };
        ui.select = document.getElementById('select-plate');
        ui.drift = document.getElementById('drift');
        ui.driftVal = document.getElementById('v-drift');
        ui.plateInfo = document.getElementById('plate-info');

        if (ui.select) {
            PD.PLATES.forEach(function (p) {
                var o = document.createElement('option');
                o.value = p.id; o.textContent = p.name;
                ui.select.appendChild(o);
            });
            bind(ui.select, 'change', function () {
                selectedId = ui.select.value || null;
                highlight(selectedId);
                updateInfo();
            });
        }
        if (ui.drift) {
            bind(ui.drift, 'input', function () {
                driftMyr = parseFloat(ui.drift.value);
                if (ui.driftVal) ui.driftVal.textContent = driftMyr.toFixed(0) + ' Myr';
                updateMarkers();
                updateInfo();
            });
        }
        var applyVis = function () {
            var showPlates = ui.platesChk ? ui.platesChk.checked : true;
            var showBound = ui.boundChk ? ui.boundChk.checked : true;
            Object.keys(plates).forEach(function (pid) {
                plates[pid].group.visible = showPlates;
                if (plates[pid].pole) plates[pid].pole.visible = showPlates;
            });
            TYPES.forEach(function (t) {
                var on = showBound && (ui.typeChks[t] ? ui.typeChks[t].checked : true);
                boundaryGroups[t].forEach(function (m) { m.visible = on; });
            });
        };
        [ui.platesChk, ui.boundChk].concat(TYPES.map(function (t) { return ui.typeChks[t]; }))
            .forEach(function (el) { if (el) el.addEventListener('change', applyVis); });
        applyVis();
    }

    /* ------------------------------------------------- Klick-Selektion ---- */

    function onPointerDown(ev) {
        if (!camera || !renderer.domElement) return;
        var rect = renderer.domElement.getBoundingClientRect();
        var ndc = new THREE.Vector2(
            ((ev.clientX - rect.left) / rect.width) * 2 - 1,
            -((ev.clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        var hits = raycaster.intersectObjects(pickables, false);
        if (hits.length) {
            var id = hits[0].object.userData.plateId;
            if (id) {
                selectedId = id;
                if (ui.select) ui.select.value = id;
                highlight(id);
                updateInfo();
            }
        }
    }

    /* --------------------------------------------------------- API --------- */

    var renderer = null;

    /* Gebundene Listener-Referenzen speichern (für dispose) */
    function bind(el, ev, fn) {
        if (!el) return;
        el.addEventListener(ev, fn);
        uiBinds.push({ el: el, ev: ev, fn: fn });
    }

    /* build() ist idempotent: ein zweiter Aufruf liefert die bestehende API
       zurück, ohne Objekte/Listener zu duplizieren. */
    var api = null;

    function build(sceneRef, cameraRef, rendererRef) {
        PD = global.PlateData;
        if (!PD) throw new Error('PlateData nicht geladen (plates.js fehlt)');
        if (api) return api; // Idempotenz: kein Doppel-Build
        scene = sceneRef; camera = cameraRef; renderer = rendererRef;

        root = new THREE.Group();
        root.name = 'tectonics';
        scene.add(root);

        buildBoundaries();
        buildPlates();
        buildPlatePolygons();
        updateMarkers();
        updatePlatePolygons();

        raycaster = new THREE.Raycaster();
        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        built = true;

        api = {
            setDrift: function (myr) { driftMyr = myr; updateMarkers(); },
            setSelected: function (id) { selectedId = id; if (ui.select) ui.select.value = id; highlight(id); updateInfo(); },
            bindUI: bindUI,
            group: root
        };
        return api;
    }

    /* --- dispose() (Phase E): Scene, Geometrien, Materialien, Texturen,
          Listener und UI-Zustände sauber freigeben. Re-Init erzeugt neue
          Instanzen, ohne Duplikate. Shared resources (Erd-Kugel, Renderer,
          Kamera, plates.js-Daten) bleiben unberührt. --- */
    function dispose() {
        /* Init-Flag IMMER zurücksetzen — auch wenn das Modul gerade nicht
           gebaut ist, damit nach removeModule() ein Re-Init erneut möglich ist
           (initVisuals setzt das Flag beim (Re-)Init wieder auf true). */
        if (global.__moduleInit) global.__moduleInit.plates = false;
        if (!built) return;
        built = false;

        /* Pointer-Listener vom Renderer-DOM entfernen */
        if (renderer && renderer.domElement && onPointerDown) {
            renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        }

        /* UI-Listener abbauen (select/drift/checks über bind()-Register
           sowie direkte bindUI-Listener, die dort noch addEventListener nutzen) */
        uiBinds.forEach(function (b) { try { b.el.removeEventListener(b.ev, b.fn); } catch (e) {} });
        uiBinds = [];

        /* Scene-Objekte entfernen + Geometrien/Materialien/Texturen freigeben */
        if (root) {
            if (root.parent) root.parent.remove(root);
            root.traverse(function (o) {
                if (o.geometry && o.geometry.dispose) o.geometry.dispose();
                var mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
                mats.forEach(function (m) {
                    if (!m) return;
                    if (m.map && m.map.dispose) m.map.dispose();          // Label-CanvasTexturen
                    if (m.dispose) m.dispose();
                });
            });
        }
        root = null;
        boundaryGroups = { divergent: [], convergent: [], transform: [] };
        plates = {};
        pickables = [];
        /* Etappe 4 (Punkt 10): Kinematik-Schleife stoppen + Zustände leeren */
        if (kinCeHandle && global.CineEngine && global.CineEngine.stop) {
            try { global.CineEngine.stop(kinCeHandle); } catch (e) {}
        }
        kinCeHandle = 0;
        kinematics = [];
        kinClock = 0;
        onPointerDown = null;
        selectedId = null;
        driftMyr = 0;
        /* main.js-Drift-Loop + Button-Listener mitstoppen, falls verdrahtet */
        if (typeof global.plateDispose === 'function') {
            var pd = global.plateDispose;
            global.plateDispose = null; // einmalig consumen ( platesDispose ruft dispose nicht rekursiv)
            try { pd(); } catch (e) {}
        }
        ui = {};
        uiBound = false;
        api = null;
        scene = null; camera = null; renderer = null;
        /* PD (PlateData) ist geteilte Daten-Bibliothek -> NICHT freigeben */
    }

    /* --- guardedInit: nutzt die zentrale __earthScene-Registry, falls
          vorhanden; sonst DOMContentLoaded-Fallback. Duplikat-Schutz über
          __moduleInit. --- */
    function initVisuals() {
        if (global.__moduleInit && global.__moduleInit.plates) return;
        global.__moduleInit = global.__moduleInit || {};
        global.__moduleInit.plates = true;
        var es = global.__earthScene;
        if (es && es.camera && es.renderer) {
            var pv = build(es, es.camera, es.renderer);
            if (pv && pv.bindUI) pv.bindUI();
        } else {
            console.warn('[plates3d] Szene nicht bereit — Tektonik-Layer nicht gebaut.');
        }
    }

    function guardedInit() {
        var es = global.__earthScene;
        if (es && es.registerModule && typeof THREE !== 'undefined') {
            try { es.registerModule('plates', initVisuals, dispose); return; }
            catch (e) { /* Fallback unten */ }
        }
        var run = function () { initVisuals(); };
        if (global.__earthSceneReady) global.__earthSceneReady(run);
        else if (typeof document !== 'undefined' && document.readyState === 'loading')
            document.addEventListener('DOMContentLoaded', run);
        else run();
    }
    guardedInit();

    global.PlateView = { build: build, dispose: dispose };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));