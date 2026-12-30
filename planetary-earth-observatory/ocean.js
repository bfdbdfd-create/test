/* =============================================================================
   PLANETARY EARTH OBSERVATORY — ocean.js
   Etappe 5: Ozean-/Atmosphäre-Dynamik

   1) REINE PHYSIK (quickjs-testbar):
      - Meeresströmungen (Real-Beckenhander: Golfstrom, Kuroshio, Humboldt ...)
        als Strömungsgeschwindigkeit (m/s) + Oberflächentemperatur (°C)
      - Windfeld: Westwind-Drift (40-60°) nach Nord, Passat-Drift (0-30°) nach
        West, Ekman-Transport 90° zur Windrichtung
      - Wellenhöhe nach Sverdrup-Munk (ill.): H = 0.245·U·sqrt(U/G)·tanh(...)
      - Sturm-Kategorie (Saffir-Simpson-artig) aus Windgeschwindigkeit
      - Luftfeuchte/Relative-Humidity-Anker (See 85 %, Land 45 %)
      - CO2-Gasaufnahme: pH-Abfall nach Henry-Linie (ill.)
      - Jahreszeiten-Modulation der Einstrahlung nach Deklination
      - Globalisierung: window.OceanSim + window.__ocean (Hook)
   2) VISUALISIERUNG: animierte Strömungsstreifen auf der Kugel,
      UI-Panel (Strömungen an/aus, Wind pflücken, Sturm auslösen).
   ============================================================================= */
(function (global) {
  'use strict';

  var R_EARTH_KM = 6371;
  var G = 9.81;

  /* -------------------------------------------------- helpers */
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }

  function latLonToVec(lat, lon, radius) {
    var phi = lat * Math.PI / 180;
    var theta = lon * Math.PI / 180;
    return {
      x: radius * Math.cos(phi) * Math.cos(theta),
      y: radius * Math.sin(phi),
      z: radius * Math.cos(phi) * Math.sin(theta)
    };
  }

  /* -------------------------------------------------- Strömungen (real) */
  /* speed in m/s, sst in °C, name */
  var CURRENTS = [
    { id: 'gulfstream', name: 'Golfstrom',        lat: 32, lon: -60,  speed: 1.8,  sst: 26 },
    { id: 'northat',    name: 'Nordatlantik-Strom', lat: 45, lon: -35, speed: 0.8, sst: 12 },
    { id: 'kuroshio',   name: 'Kuroshio',         lat: 32, lon: 135,  speed: 1.5,  sst: 25 },
    { id: 'humboldt',   name: 'Humboldt-Strom',   lat: -20, lon: -76, speed: 0.4,  sst: 17 },
    { id: 'benguela',   name: 'Benguela-Strom',   lat: -22, lon: 12,   speed: 0.4,  sst: 18 },
    { id: 'antarctic',  name: 'Antarktischer Zirkumpolarstrom', lat: -55, lon: 0, speed: 0.6, sst: 2 },
    { id: 'agulhas',    name: 'Agulhas-Strom',    lat: -32, lon: 25,   speed: 1.2,  sst: 23 },
    { id: 'equatorial', name: 'Nordäquatorialer Strom', lat: 12, lon: -40, speed: 0.4, sst: 27 }
  ];

  function currentById(id) {
    for (var i = 0; i < CURRENTS.length; i++) if (CURRENTS[i].id === id) return CURRENTS[i];
    return null;
  }

  /* -------------------------------------------------- Windfeld */
  /* Zonal-Komponente des Surface-Winds (m/s, nach ost) als Funktion der
     Breite: Passat-Trades (~30° nach west, -8 m/s), Westwinds in 40-60°
     (+10 m/s), Polar-Ostwind (>65°, -5 m/s). Illustrierende Modelllinie. */
  function zonalWindMs(lat) {
    var a = Math.abs(lat);
    if (a <= 30) return -2 - 6 * Math.sin((a / 30) * Math.PI * 0.5);
    if (a <= 65) return -2 + 12 * Math.sin(((a - 30) / 35) * Math.PI);
    return 10 * (1 - (a - 65) / 25) - 5 * ((a - 65) / 25);
  }

  /* Windvektor an (lat, lon): zonal + storm-Bonus (lokal, decay mit Distanz). */
  function windAt(lat, lon, storm) {
    var u = zonalWindMs(lat);
    var v = 0; // meridianal: Grundmodell zonal
    if (storm && storm.strengthMs > 0) {
      var d = 2 * Math.asin(Math.sqrt(0.5 - 0.5 * Math.cos((lat - storm.lat) * Math.PI / 180)) * 1 +
        0); // grob: Winkeldistanz unten ersetzt
      d = greatCircleDeg(lat, lon, storm.lat, storm.lon);
      var decay = Math.exp(-d / (storm.radiusDeg || 3));
      var ang = Math.atan2(storm.lat - lat, Math.cos(lat * Math.PI / 180) * (storm.lon - lon) + 1e-9);
      u += storm.strengthMs * decay * Math.cos(ang);
      v += storm.strengthMs * decay * Math.sin(ang);
    }
    return { u: u, v: v, speed: Math.sqrt(u * u + v * v) };
  }

  function greatCircleDeg(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
    var dp = p2 - p1, dl = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * 180 / Math.PI;
  }

  /* Ekman-Transport: 90° rechts nördlich / links südlich der windspeed-Richtung. */
  function ekmanTransport(u, v) {
    var f = 1; // Normalisierung (ill.): 90°-Drehung in Abhängigkeit von hemisph.
    // Vorzeichen des Ekman-Tritts hängt von Coriolis ab -> hier geometrisch:
    return { u: v, v: -u, dir90deg: 90 };
  }
  function ekmanTransportSouth(u, v) {
    return { u: -v, v: u, dir90deg: -90 };
  }

  /* -------------------------------------------------- Wellen (Sverdrup-Munk, ill.) */
  /* H in m für Wind U (m/s) über Fetch F (km) mit Dauer-limitiertem Wachstum. */
  function waveHeightMs(windMs, fetchKm) {
    if (windMs <= 0) return 0;
    var u = windMs;
    var g = G;
    var x = (g * fetchKm * 1000) / (u * u);
    // Alpekas-ähnliche Sättigung: H_max = 0.024·U² (ill.), Wachstum ~ sqrt(x)
    var hMax = 0.024 * u * u;
    var h = 0.0016 * u * Math.sqrt(x) * u * 0.25; // Wachstumslinie
    return Math.min(hMax, h);
  }

  /* -------------------------------------------------- Sturm-Kategorien */
  function stormCategory(speedMs) {
    if (speedMs < 17) return 'tropical depression';
    if (speedMs < 33) return 'tropical storm';
    if (speedMs < 49) return 'Kategorie 1';
    if (speedMs < 58) return 'Kategorie 2';
    if (speedMs < 70) return 'Kategorie 3';
    if (speedMs < 78) return 'Kategorie 4';
    return 'Kategorie 5';
  }

  /* -------------------------------------------------- Luftfeuchte */
  /* Relative Feuchte in %: über Ozean 85 % Basis, Land 45 %, mit
     Temperatur-Modulation (warmer Luft mehr absolut-feuchte-cap). */
  function humidityPct(lat, lon, isOcean) {
    var base = isOcean ? 85 : 45;
    var temp = sstAt(lat, lon, isOcean);
    var mod = clamp((temp + 10) / 60, 0, 0.2); // +0..20 % bei warm
    return clamp(base + 15 * mod, 0, 100);
  }

  /* Oberflächentemperatur (°C) des Ozeans: äquatorial 27, polär -1.5,
     mit Strömungs-Anomalie (warm/kalt nach Current-Nähe). */
  function sstAt(lat, lon, isOcean) {
    if (!isOcean) return 15 - 0.9 * Math.abs(lat); // Land-Proxy
    var base = 27 - 0.42 * Math.abs(lat) - 0.008 * lat * lat * 0;
    var anom = 0;
    for (var i = 0; i < CURRENTS.length; i++) {
      var c = CURRENTS[i];
      var d = greatCircleDeg(lat, lon, c.lat, c.lon);
      if (d < 6) anom += (c.sst - base) * Math.exp(-d / 2.5);
    }
    return base + anom;
  }

  /* -------------------------------------------------- CO2 / pH */
  /* Henry-artige Gasaufnahme: Meer nimmt CO2 auf, pH sinkt linear mit
     pCO2-Anomalie (ill.). pco2 in ppm, ausgangspunkt 280 ppm -> pH 8.2. */
  function phFromPpm(ppm) {
    var ph = 8.2 - 0.0009 * Math.max(0, ppm - 280);
    return clamp(ph, 7.0, 8.2);
  }

  /* -------------------------------------------------- Stage 11: Eddies */
  /* Deterministisches Pseudo-Rausch-Feld (m/s) fuer mesoskalige Wirbel
     entlang der Stroemungsfoernte (ill.: interferierende Wellenmodi). */
  function eddyAt(lat, lon, t) {
    t = t || 0;
    var u = 0.9 * Math.sin(lon * 0.21 + t * 0.11) * Math.cos(lat * 0.17 - t * 0.07);
    var v = 0.9 * Math.cos(lon * 0.13 - t * 0.09) * Math.sin(lat * 0.23 + t * 0.05);
    return { u: u, v: v };
  }

  /* -------------------------------------------------- Stage 11: Auftrieb */
  /* Kuesten-Auftriebs-Index (0..1): kalte Strömungen östlicher Beckenraender
     (Humboldt, Benguela, Kalifornien) mit zonal anlandendem Wind. */
  var UPWELLING_ZONES = [
    { lat: -20, lon: -78, name: 'Humboldt' },
    { lat: -22, lon: 12,  name: 'Benguela' },
    { lat: 36,  lon: -122, name: 'Kalifornien' }
  ];
  function upwellingIndex(lat, lon) {
    var best = 0, bestName = null;
    for (var i = 0; i < UPWELLING_ZONES.length; i++) {
      var z = UPWELLING_ZONES[i];
      var d = greatCircleDeg(lat, lon, z.lat, z.lon);
      if (d < 8 && (1 - d / 8) > best) { best = 1 - d / 8; bestName = z.name; }
    }
    return { index: clamp(best, 0, 1), zone: bestName };
  }

  /* -------------------------------------------------- Jahreszeiten */
  /* Einstrahlungs-Faktor (1 = Äquinoktium-Bezug) für Jahreszeit:
     deklination δ nach Tag im Jahr (ill.: 23.44°·sin(360°(284+n)/365));
     Faktor = 1 + 0.35·sin(δ) für Nord-Halbkugel-Sommer. */
  function seasonalFactor(dayOfYear) {
    var dec = 23.44 * Math.sin(2 * Math.PI * (284 + dayOfYear) / 365);
    return { declinationDeg: dec, insolationFactor: 1 + 0.35 * Math.sin(dec * Math.PI / 180) };
  }

  /* -------------------------------------------------- Export Physik */
  var OceanSim = {
    R_EARTH_KM: R_EARTH_KM,
    CURRENTS: CURRENTS,
    currentById: currentById,
    latLonToVec: latLonToVec,
    zonalWindMs: zonalWindMs,
    windAt: windAt,
    greatCircleDeg: greatCircleDeg,
    ekmanTransport: ekmanTransport,
    ekmanTransportSouth: ekmanTransportSouth,
    waveHeightMs: waveHeightMs,
    stormCategory: stormCategory,
    humidityPct: humidityPct,
    sstAt: sstAt,
    phFromPpm: phFromPpm,
    eddyAt: eddyAt,
    upwellingIndex: upwellingIndex,
    UPWELLING_ZONES: UPWELLING_ZONES,
    seasonalFactor: seasonalFactor
  };
  global.OceanSim = OceanSim;

  /* -------------------------------------------------- Visualisierung */
  function initVisuals() {
    if (typeof global.THREE === 'undefined') return null;
    if (typeof document === 'undefined' || !document.getElementById('canvas-container')) return null;

    var EARTH_R = 1;
    var group = new global.THREE.Group();
    var streams = []; // {points, line, c}
    var showStreams = false;
    var windScale = 1;

    // --- Strömungsstreifen --------------------------------------------------
    CURRENTS.forEach(function (c) {
      var origin = latLonToVec(c.lat, c.lon, EARTH_R * 1.002);
      var n = (function (p) { var l = Math.hypot(p.x, p.y, p.z); return { x: p.x / l, y: p.y / l, z: p.z / l }; })(origin);
      // Ost-Richtung an der Position (Tangential)
      var east = { x: -Math.sin(c.lon * Math.PI / 180), y: 0, z: Math.cos(c.lon * Math.PI / 180) };
      var pts = [];
      var len = 8 + Math.round(c.speed * 8);
      for (var i = 0; i <= len; i++) {
        var t = (i / len - 0.5);
        var pos = new global.THREE.Vector3(
          origin.x + east.x * t * 0.25,
          origin.y + east.y * t * 0.25,
          origin.z + east.z * t * 0.25
        ).normalize().multiplyScalar(EARTH_R * 1.003);
        pts.push(pos);
      }
      var geo = new global.THREE.BufferGeometry().setFromPoints(pts);
      var warm = c.sst > 20;
      var mat = new global.THREE.LineBasicMaterial({
        color: warm ? 0x29b6f6 : 0x81d4fa, transparent: true, opacity: 0.85
      });
      var line = new global.THREE.Line(geo, mat);
      group.add(line);
      streams.push({ c: c, line: line, pts: pts });
    });

    // --- Sturm-Marker ------------------------------------------------------
    var stormMarker = null;
    function showStorm(lat, lon, speed) {
      if (stormMarker && stormMarker.parent) stormMarker.parent.remove(stormMarker);
      var pos = latLonToVec(lat, lon, EARTH_R * 1.01);
      var geo = new global.THREE.RingGeometry(0.02, 0.035, 20);
      var mat = new global.THREE.MeshBasicMaterial({
        color: speed >= 33 ? 0xff1744 : 0xffc107, side: global.THREE.DoubleSide,
        transparent: true, opacity: 0.9
      });
      stormMarker = new global.THREE.Mesh(geo, mat);
      stormMarker.position.set(pos.x, pos.y, pos.z);
      var n = latLonToVec(lat, lon, 1);
      stormMarker.lookAt(stormMarker.position.x + n.x, stormMarker.position.y + n.y, stormMarker.position.z + n.z);
      if (group.parent) group.parent.add(stormMarker);
      return stormMarker;
    }

    /* ------------------------------------------------ Etappe 9: Strömungs-Partikel */
    /* Partikel, die als Streamlines entlang des lokalen Strömungsfelds treiben:
       Grundstrom = Ost-Drift, skaliert mit c.speed (Richtung west->ost für
       westwinddriftige Strömungen, umgekehrt an Westküsten). Wirbel: um den
       Punkt herum rotationales Feld (tangential, decay mit Distanz). */
    var flowParticles = null;
    var flowState = [];        // { lon, lat, seed }
    var PARTICLE_COUNT = 420;  // Quality-agnostisch; Preset kann reduzieren
    var swirl = null;          // { lat, lon, strength, radiusDeg, t0 }
    var highlight = null;      // { current, t0 } — Golfstrom-Hervorhebung
    var oceanTickT = 0;

    function currentFlowAt(lat, lon) {
      // Grundfeld: ostwärts, modulierbar, plus Wirbel-Beitrag
      var u = 2.2, v = 0;
      var wob = Math.sin(lon * 3 + lat * 2 + oceanTickT * 0.13) * 0.5;
      v += wob * 0.4;
      // Stage 11: Eddy-Diffusion (mesoskalige Wirbel) als Diffusions-Term
      var ed = eddyAt(lat, lon, oceanTickT);
      u += ed.u; v += ed.v;
      if (swirl) {
        var d = greatCircleDeg(lat, lon, swirl.lat, swirl.lon);
        var rad = swirl.radiusDeg || 8;
        if (d < rad) {
          var k = swirl.strength * (1 - d / rad);
          // tangential (rotationsartig): senkrecht zum Richtungsvektor
          var ang = Math.atan2(swirl.lat - lat,
                     Math.cos(lat * Math.PI / 180) * (swirl.lon - lon) + 1e-9);
          u += k * Math.cos(ang + Math.PI / 2);
          v += k * Math.sin(ang + Math.PI / 2);
        }
      }
      return { u: u, v: v };
    }

    function ensureParticles() {
      if (flowParticles || typeof global.THREE === 'undefined') return;
      var geo = new global.THREE.BufferGeometry();
      var pos = new Float32Array(PARTICLE_COUNT * 3);
      geo.setAttribute('position', new global.THREE.BufferAttribute(pos, 3));
      var mat = new global.THREE.PointsMaterial({
        color: 0xffffff, size: 0.012, transparent: true, opacity: 0.75,
        vertexColors: true,
        blending: global.THREE.AdditiveBlending, depthWrite: false,
        sizeAttenuation: true
      });
      flowParticles = new global.THREE.Points(geo, mat);
      // Stage 11: Vertex-Colors fuer SST-/Auftriebs-Anomalie-Faerbung
      var col = new Float32Array(PARTICLE_COUNT * 3);
      geo.setAttribute('color', new global.THREE.BufferAttribute(col, 3));
      flowParticles.frustumCulled = false;
      // Startpunkte über alle Strömungen verteilt
      flowState = [];
      for (var i = 0; i < PARTICLE_COUNT; i++) {
        var c = CURRENTS[i % CURRENTS.length];
        flowState.push({
          lon: c.lon + (Math.random() - 0.5) * 24,
          lat: clamp(c.lat + (Math.random() - 0.5) * 10, -75, 75),
          speedScale: 0.6 + Math.random() * 0.8,
          life: Math.random() * 20
        });
      }
      group.add(flowParticles);
    }

    function stepFlowParticles(dt) {
      if (!flowParticles || !showStreams) return;
      ensureParticles();
      var arr = flowParticles.geometry.attributes.position.array;
      for (var i = 0; i < PARTICLE_COUNT; i++) {
        var p = flowState[i];
        p.life -= dt;
        if (p.life <= 0) {
          // respawn an zufälliger Strömung
          var c = CURRENTS[(Math.random() * CURRENTS.length) | 0];
          p.lon = c.lon + (Math.random() - 0.5) * 24;
          p.lat = clamp(c.lat + (Math.random() - 0.5) * 10, -75, 75);
          p.life = 14 + Math.random() * 18;
        }
        var f = currentFlowAt(p.lat, p.lon);
        // 1° Long ≈ 111·cos(lat) km; Geschwindigkeit m/s -> Grad/s
        var cosL = Math.max(0.2, Math.cos(p.lat * Math.PI / 180));
        var dLon = (f.u * p.speedScale * dt) / (111 * cosL);
        var dLat = (f.v * p.speedScale * dt) / 111;
        p.lon += dLon * 6; // Zeitraffer-Faktor für sichtbare Bewegung
        p.lat = clamp(p.lat + dLat * 6, -78, 78);
        var v3 = latLonToVec(p.lat, p.lon, EARTH_R * 1.004);
        arr[i * 3] = v3.x; arr[i * 3 + 1] = v3.y; arr[i * 3 + 2] = v3.z;
        // Stage 11: Faerbung — kalt (Auftriebszone) = cyan, warm = ocker
        var up = upwellingIndex(p.lat, p.lon);
        var sstHere = sstAt(p.lat, p.lon, true);
        var tSst = clamp((sstHere - 2) / 26, 0, 1);      // 0 = polar, 1 = tropisch
        var colArr = flowParticles.geometry.attributes.color.array;
        // Basis: kaltblau -> warm, im Auftrieb: gruene Aufwoelbung (Nutzen-Effekt)
        var rC = 0.05 + tSst * 0.85, gC = 0.35 + tSst * 0.25, bC = 0.75 - tSst * 0.45;
        if (up.index > 0.05) {
          var mix = up.index * 0.8;
          rC = rC * (1 - mix) + 0.15 * mix;
          gC = gC * (1 - mix) + 0.85 * mix;
          bC = bC * (1 - mix) + 0.55 * mix;
        }
        colArr[i * 3] = rC; colArr[i * 3 + 1] = gC; colArr[i * 3 + 2] = bC;
      }
      flowParticles.geometry.attributes.position.needsUpdate = true;
      flowParticles.geometry.attributes.color.needsUpdate = true;
      if (swirl && oceanTickT - swirl.t0 > 26) swirl = null; // Wirbel klingt ab
      if (highlight && oceanTickT - highlight.t0 > 24) {
        highlight = null;
        if (glowLine && glowLine.parent) glowLine.parent.remove(glowLine);
        glowLine = null;
      }
    }

    /* Golfstrom-Hervorhebung: pulsierender goldener Streamline-Umriss */
    var glowLine = null;
    function highlightCurrent(id) {
      var c = currentById(id) || currentById('gulfstream');
      if (!c || typeof global.THREE === 'undefined') return;
      if (glowLine && glowLine.parent) glowLine.parent.remove(glowLine);
      var n = 60;
      var pts = [];
      for (var i = 0; i <= n; i++) {
        var lon = c.lon - 28 + (i / n) * 56;
        var lat = c.lat + Math.sin(i / n * Math.PI) * 7 - 2;
        var v3 = latLonToVec(lat, lon, EARTH_R * 1.006);
        pts.push(new global.THREE.Vector3(v3.x, v3.y, v3.z));
      }
      var geo = new global.THREE.BufferGeometry().setFromPoints(pts);
      glowLine = new global.THREE.Line(geo, new global.THREE.LineBasicMaterial({
        color: 0xffd54f, transparent: true, opacity: 0.9,
        blending: global.THREE.AdditiveBlending, depthWrite: false
      }));
      group.add(glowLine);
      highlight = { current: c, t0: oceanTickT };
    }

    function tickOcean(dt) {
      if (disposed) return;
      oceanTickT += dt;
      if (showStreams) {
        stepFlowParticles(dt);
        if (glowLine) {
          glowLine.material.opacity = 0.55 + 0.35 * Math.sin(oceanTickT * 3.2);
        }
      }
    }

    function setShow(on) { showStreams = !!on; group.visible = showStreams; if (on) ensureParticles(); }

    // An die Scene hängen (main.js kann window.__earthScene bereitstellen)
    if (global.__earthScene && global.__earthScene.isObject3D) {
      global.__earthScene.add(group);
    }

    // --- UI ----------------------------------------------------------------
    var uiRoot = null;
    var panel = document.getElementById('panel');
    if (panel) {
      uiRoot = document.createElement('div');
      uiRoot.className = 'module-ocean';
      var h = document.createElement('div');
      h.className = 'divider';
      var h2 = document.createElement('h2');
      h2.textContent = 'Ozean & Atmosphäre';
      uiRoot.appendChild(h); uiRoot.appendChild(h2);

      var ctl = document.createElement('div');
      ctl.className = 'ctl';
      ctl.innerHTML =
        '<label><span><input type="checkbox" id="cb-streams"> Strömungen anzeigen</span></label>' +
        '<label style="margin-top:6px">Sturm auslösen <span class="val" id="v-storm">0 m/s</span></label>' +
        '<input type="range" id="storm" min="0" max="80" step="1" value="0">' +
        '<div class="btn-row" style="margin-top:6px"><button class="btn" id="btn-storm">Setzen (20°N, 60°W)</button>' +
        '<button class="btn" id="btn-upwell">Auftriebszonen zeigen</button></div>' +
        '<div id="ocean-info" class="hint" style="margin-top:6px">Strömungen einschalten oder Sturm setzen.</div>';
      uiRoot.appendChild(ctl);
      panel.appendChild(uiRoot);

      var cb = ctl.querySelector('#cb-streams');
      var storm = ctl.querySelector('#storm');
      var stormVal = ctl.querySelector('#v-storm');
      var btn = ctl.querySelector('#btn-storm');
      var btnUp = ctl.querySelector('#btn-upwell');
      var info = ctl.querySelector('#ocean-info');

      cb.addEventListener('change', function () { setShow(cb.checked); });
      storm.addEventListener('input', function () {
        stormVal.textContent = storm.value + ' m/s';
        windScale = 1 + Number(storm.value) / 40;
        updateInfo();
      });
      btn.addEventListener('click', function () {
        var s = Number(storm.value) || 0;
        if (s <= 0) { info.textContent = 'Wind zuerst hochziehen.'; return; }
        showStorm(20, -60, s);
        var w = windAt(20, -60, { lat: 20, lon: -60, strengthMs: s, radiusDeg: 4 });
        info.innerHTML = '<b>Sturm:</b> ' + stormCategory(w.speed) +
          '<br>Wind ' + w.speed.toFixed(0) + ' m/s · Welle ~' +
          waveHeightMs(w.speed, 300).toFixed(1) + ' m (Fetch 300 km)' +
          '<br>pH-Shift: ' + phFromPpm(280 + 120).toFixed(2) + ' (bei 400 ppm)';
      });
      /* Stage 11: Auftriebszonen — Zonen auflisten und erste highlighting */
      var upwellingMarkers = [];
      btnUp.addEventListener('click', function () {
        // Vorher entfernen
        for (var m = 0; m < upwellingMarkers.length; m++) {
          if (upwellingMarkers[m].parent) upwellingMarkers[m].parent.remove(upwellingMarkers[m]);
          if (upwellingMarkers[m].geometry) upwellingMarkers[m].geometry.dispose();
          if (upwellingMarkers[m].material) upwellingMarkers[m].material.dispose();
        }
        upwellingMarkers = [];
        var names = [];
        if (typeof global.THREE !== 'undefined') {
          for (var z = 0; z < UPWELLING_ZONES.length; z++) {
            var zone = UPWELLING_ZONES[z];
            var v3 = latLonToVec(zone.lat, zone.lon, EARTH_R * 1.005);
            var ring = new global.THREE.Mesh(
              new global.THREE.RingGeometry(2.2, 3.0, 24),
              new global.THREE.MeshBasicMaterial({ color: 0x66ffb2, transparent: true, opacity: 0.8, side: global.THREE.DoubleSide, depthWrite: false })
            );
            ring.position.set(v3.x, v3.y, v3.z);
            ring.lookAt(0, 0, 0);
            group.add(ring);
            upwellingMarkers.push(ring);
            names.push(zone.name + ' (' + zone.lat + '°, ' + zone.lon + '°)');
          }
        }
        info.innerHTML = '<b>Küsten-Auftrieb:</b><br>' + names.join('<br>') +
          '<br><span class="hint">Grüne Ringe = Auftriebszonen (nahrstoffreich, kaltes Wasser).</span>';
      });
      function updateInfo() {
        var s = Number(storm.value) || 0;
        var w = windAt(20, -60, s > 0 ? { lat: 20, lon: -60, strengthMs: s, radiusDeg: 4 } : null);
        info.innerHTML = 'Referenz (20°N, 60°W): Wind ' + w.speed.toFixed(1) +
          ' m/s · SST ' + sstAt(20, -60, true).toFixed(1) + ' °C' +
          (s > 0 ? ' · ' + stormCategory(w.speed) : '');
      }
      updateInfo();
    }

    // --- Test-Hook ---------------------------------------------------------
    // --- Phase E: dispose() — nur ocean-eigene Objekte --------------------
    var disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (group) {
        group.traverse(function (o) {
          if (o.geometry && o.geometry.dispose) o.geometry.dispose();
          var mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
          for (var q = 0; q < mats.length; q++) { if (mats[q].map) mats[q].map.dispose(); mats[q].dispose(); }
        });
        if (group.parent) group.parent.remove(group);
      }
      if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
      uiRoot = null;
      if (typeof global !== 'undefined' && global.__ocean) { try { delete global.__ocean; } catch (e) { global.__ocean = undefined; } }
      if (global.__moduleInit) global.__moduleInit.ocean = false; // Re-Init erlauben
    }

    var api = {
      group: group,
      dispose: dispose,
      isDisposed: function () { return disposed; },
      streams: streams,
      setShow: setShow,
      setWindScale: function (x) { windScale = x; },
      showStorm: showStorm,
      tick: tickOcean,
      spawnSwirl: function (lat, lon, strength) {
        swirl = { lat: lat, lon: lon, strength: Number(strength) || 3.5,
                  radiusDeg: 9, t0: oceanTickT };
      },
      highlightCurrent: highlightCurrent,
      isReady: !!(group.parent)
    };
    global.__ocean = api;
    return api;
  }

  function guardedInit() {
    if (global.__moduleInit && global.__moduleInit.ocean) return;
    if (global.__moduleInit) global.__moduleInit.ocean = true;
    // Zentrale API: registerModule('ocean', init, dispose) — Init genau 1×
    var es = global.__earthScene;
    if (es && es.registerModule && typeof THREE !== 'undefined') {
      try { es.registerModule('ocean', function () { initVisuals(); }, dispose); return; }
      catch (e) { /* Fallback unten */ }
    }
    var run = function () { initVisuals(); };
    if (global.__earthSceneReady) global.__earthSceneReady(run);
    else if (typeof document !== 'undefined' && document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', run);
    else run();
  }
  guardedInit();

})(typeof window !== 'undefined' ? window : globalThis);