/* =============================================================================
   PLANETARY EARTH OBSERVATORY — analytics.js
   Etappe 7: Klima, Analytics, Cinematic Mode, Politur

   1) REINE PHYSIK (quickjs-testbar):
      - Klima-Proxy: Emission (Gt CO2/Jahr) -> kumulative ppm ->
        Anomalie-Tabelle (Bern-Half-Life-Illustration) -> Temperatur
        (Klima-Sensitivität 0.5 °C pro Verdopplung)
      - Analytics: Platten-Geschwindigkeits-Statistik (min/max/mean) und
        Grenztyp-Verteilung aus PlateData/BOUNDARIES
      - Cinematic-Mode: Keyframe-Kamera-Pfade (spherical), LookAt-Interpolation,
        deterministische Bewertung der Sample-Pfade
   2) VISUALISIERUNG:
      - Analytics-Panel: Platten-Geschwindigkeiten + Grenztypen, Klima-Slider
        (Jahr 2020..2300) mit Anomalie-/Temperaturanzeige
      - Cinematic-Mode: Kamera fliegt 3 vorgefertigte Pfade (Orbit-Dip,
        Subduktions-Zoom, Pol-Überflug); UI-Button + window.__cinema-Hook
   ============================================================================= */
(function (global) {
  'use strict';

  /* -------------------------------------------------- Klima */
  /* Emission in Gt CO2/Jahr (linear); ppm-Zunahme ~ 0.47·Emission
     (illustrierende LINEARE Funktion der Emission, begrenzt +1200 ppm
     über 280 ppm-Basis). */
  var CO2_BASE_PPM = 280;

  function ppmFromEmissionGt(gtPerYear) {
    return CO2_BASE_PPM + Math.min(1200, 0.47 * Math.max(0, gtPerYear));
  }

  /* Anomalie in °C: 0.5 °C pro Verdopplung (280->560), logarithmisch. */
  function tempAnomalyC(ppm) {
    return 0.5 * Math.log2(Math.max(1, ppm) / CO2_BASE_PPM);
  }

  /* Bern-Illustration: Anteil des emittierten CO2, das nach `years`
     Jahren in der Atmosphäre verbleibt:
     f = 0.25 + 0.75·(0.35/0.5)^t  — kurzes + langes Viertel (0.25-Sättigung). */
  function airborneFraction(years) {
    var t = Math.max(0, years);
    return 0.25 + 0.75 * Math.pow(0.35 / 0.5, t);
  }

  /* Vollständiger Klima-Schritt: Emission (Gt/a) + Jahr seit heute. */
  function climateStep(gtPerYear, years) {
    var ppmAdded = ppmFromEmissionGt(gtPerYear) - CO2_BASE_PPM;
    var f = airborneFraction(years);
    var ppmEff = CO2_BASE_PPM + ppmAdded * f;
    return {
      ppm: ppmEff,
      anomalyC: tempAnomalyC(ppmEff),
      airborneFraction: f
    };
  }

  /* -------------------------------------------------- Analytics */
  /* Statistik über Platten-Geschwindigkeiten (cm/a):
     liefert {min, max, mean, n, fastest, slowest}. */
  function plateStats(plates) {
    if (!plates || !plates.length) return null;
    var min = Infinity, max = -Infinity, sum = 0, fastest = null, slowest = null;
    plates.forEach(function (p) {
      var v = p.speedCmYr;
      if (v < min) { min = v; slowest = p; }
      if (v > max) { max = v; fastest = p; }
      sum += v;
    });
    return { min: min, max: max, mean: sum / plates.length, n: plates.length,
             fastest: fastest, slowest: slowest };
  }

  /* Grenztyp-Verteilung: {divergent, convergent, transform} als Anteil. */
  function boundaryStats(boundaries) {
    var counts = { divergent: 0, convergent: 0, transform: 0 };
    (boundaries || []).forEach(function (b) {
      if (counts.hasOwnProperty(b.type)) counts[b.type]++;
    });
    var n = (boundaries || []).length || 1;
    return {
      divergent: counts.divergent / n,
      convergent: counts.convergent / n,
      transform: counts.transform / n,
      counts: counts,
      total: (boundaries || []).length
    };
  }

  /* -------------------------------------------------- Cinematic-Kamera */
  /* Keyframe: {t (s), theta, phi (Kugelwinkel), radius, lookAt:[lat,lon]}.
     Interpolation: cosine-smooth zwischen Keyframes, Kugelkoordinaten
     (theta/phi/radius) -> kartesisch. Deterministisch (kein Zufall). */
  var CINEMATIC_PATHS = {
    orbitDip: [
      { t: 0,  theta: 0.0, phi: 1.2, radius: 3.2, lookAt: [20, -60] },
      { t: 5,  theta: 1.6, phi: 0.9, radius: 2.2, lookAt: [35, 138] },
      { t: 10, theta: 3.2, phi: 1.4, radius: 2.8, lookAt: [-7, 110] },
      { t: 15, theta: 4.8, phi: 1.1, radius: 3.5, lookAt: [46, -122] },
      { t: 20, theta: 6.28, phi: 1.2, radius: 3.0, lookAt: [0, 0] }
    ],
    subductionZoom: [
      { t: 0,  theta: 2.3, phi: 1.3, radius: 3.0, lookAt: [-7, 110] },
      { t: 4,  theta: 2.4, phi: 1.2, radius: 1.8, lookAt: [-7.5, 110.4] },
      { t: 8,  theta: 2.5, phi: 1.1, radius: 1.5, lookAt: [-7.5, 110.4] },
      { t: 12, theta: 2.6, phi: 1.3, radius: 3.0, lookAt: [0, 0] }
    ],
    polarFlyover: [
      { t: 0,  theta: 0.5, phi: 0.35, radius: 2.6, lookAt: [80, 0] },
      { t: 6,  theta: 2.0, phi: 0.15, radius: 1.9, lookAt: [89, 0] },
      { t: 12, theta: 3.6, phi: 0.4, radius: 2.8, lookAt: [60, 100] }
    ]
  };

  function smoothstep(t) { return t * t * (3 - 2 * t); }

  /* Sample eines Pfades bei Zeit t -> {theta, phi, radius, lookAt} */
  function sampleCinematic(pathId, t) {
    var path = CINEMATIC_PATHS[pathId];
    if (!path) return null;
    var tEnd = path[path.length - 1].t;
    t = Math.max(0, Math.min(tEnd, t));
    // Segment finden
    var i = 0;
    while (i < path.length - 2 && path[i + 1].t <= t) i++;
    var a = path[i], b = path[i + 1];
    var u = smoothstep((t - a.t) / Math.max(1e-9, b.t - a.t));
    return {
      theta: a.theta + (b.theta - a.theta) * u,
      phi: a.phi + (b.phi - a.phi) * u,
      radius: a.radius + (b.radius - a.radius) * u,
      lookAt: [a.lookAt[0] + (b.lookAt[0] - a.lookAt[0]) * u,
               a.lookAt[1] + (b.lookAt[1] - a.lookAt[1]) * u]
    };
  }

  /* Kugelkoordinaten -> kartesisch (THREE-Konvention: y = r·sin(phi)?
     hier: phi = Polarwinkel von +y, theta = Azimut in xz-Ebene). */
  function sphericalToVec3(theta, phi, radius) {
    return {
      x: radius * Math.sin(phi) * Math.cos(theta),
      y: radius * Math.cos(phi),
      z: radius * Math.sin(phi) * Math.sin(theta)
    };
  }

  /* -------------------------------------------------- Export */
  var Analytics = {
    CO2_BASE_PPM: CO2_BASE_PPM,
    ppmFromEmissionGt: ppmFromEmissionGt,
    tempAnomalyC: tempAnomalyC,
    airborneFraction: airborneFraction,
    climateStep: climateStep,
    plateStats: plateStats,
    boundaryStats: boundaryStats,
    CINEMATIC_PATHS: CINEMATIC_PATHS,
    sampleCinematic: sampleCinematic,
    sphericalToVec3: sphericalToVec3
  };
  global.Analytics = Analytics;

  /* -------------------------------------------------- Visualisierung */
  function initVisuals() {
    if (typeof document === 'undefined') return null;
    var panel = document.getElementById('panel');
    if (!panel) return null;

    var disposed = false;
    var tickRaf = 0;
    var uiRoot = null;

    /* --- Analytics-Panel --- */
    var h = document.createElement('div');
    h.className = 'divider';
    var h2 = document.createElement('h2');
    h2.textContent = 'Analytics & Klima';
    uiRoot = document.createElement('div');
    uiRoot.className = 'module-analytics';
    uiRoot.appendChild(h); uiRoot.appendChild(h2);

    var ctl = document.createElement('div');
    ctl.className = 'ctl';
    ctl.innerHTML =
      '<label>Emission <span class="val" id="v-emis">10 Gt/a</span></label>' +
      '<input type="range" id="emis" min="0" max="60" step="1" value="10">' +
      '<label style="margin-top:6px">Jahr <span class="val" id="v-year">+100 a</span></label>' +
      '<input type="range" id="year" min="0" max="300" step="5" value="100">' +
      '<div id="climate-info" class="hint" style="margin-top:6px"></div>' +
      '<div id="plate-stats" class="hint" style="margin-top:6px"></div>';
    uiRoot.appendChild(ctl);
    panel.appendChild(uiRoot);

    var emis = ctl.querySelector('#emis');
    var emisVal = ctl.querySelector('#v-emis');
    var year = ctl.querySelector('#year');
    var yearVal = ctl.querySelector('#v-year');
    var climInfo = ctl.querySelector('#climate-info');
    var plateInfo = ctl.querySelector('#plate-stats');

    function updateClimate() {
      var e = Number(emis.value);
      var y = Number(year.value);
      emisVal.textContent = e + ' Gt/a';
      yearVal.textContent = '+' + y + ' a';
      var r = Analytics.climateStep(e, y);
      climInfo.innerHTML = '<b>Klima-Proxy:</b> ' + Math.round(r.ppm) + ' ppm<br>' +
        'Anomalie +' + r.anomalyC.toFixed(2) + ' °C · ' +
        Math.round(r.airborneFraction * 100) + '% des CO2 in Luft';
    }
    emis.addEventListener('input', updateClimate);
    year.addEventListener('input', updateClimate);

    /* Platten-Statistik aus PlateData (falls geladen) */
    function updatePlateStats() {
      var PD = global.PlateData;
      if (!PD || !PD.PLATES) { plateInfo.textContent = 'PlateData nicht geladen.'; return; }
      var st = Analytics.plateStats(PD.PLATES);
      var bs = Analytics.boundaryStats(PD.BOUNDARIES);
      plateInfo.innerHTML = '<b>Platten:</b> ' + st.n + ' · ' +
        st.min.toFixed(1) + '–' + st.max.toFixed(1) + ' cm/a · Ø ' + st.mean.toFixed(1) +
        '<br>schnellste: ' + st.fastest.name + ', langsamste: ' + st.slowest.name +
        '<br><b>Grenzen:</b> ' + bs.counts.divergent + ' div · ' +
        bs.counts.convergent + ' conv · ' + bs.counts.transform + ' transf.';
    }
    updatePlateStats();
    updateClimate();

    /* --- Cinematic Mode --- */
    var cinemaRow = document.createElement('div');
    cinemaRow.className = 'btn-row';
    cinemaRow.style.marginTop = '6px';
    cinemaRow.innerHTML = '<button class="btn" id="btn-cinema">Cinematic: Orbit</button>';
    ctl.appendChild(cinemaRow);

    var cinemaBtn = cinemaRow.querySelector('#btn-cinema');
    var cinemaState = { active: false, pathId: null, t: 0, idx: 0 };
    var pathIds = Object.keys(CINEMATIC_PATHS);

    function startCinema(pathId) {
      cinemaState.active = true;
      cinemaState.pathId = pathId;
      cinemaState.t = 0;
    }
    cinemaBtn.addEventListener('click', function () {
      if (!cinemaState.active) {
        startCinema(pathIds[cinemaState.idx % pathIds.length]);
        cinemaState.idx++;
        cinemaBtn.textContent = 'Cinematic: ' + cinemaState.pathId + ' (läuft)';
      } else {
        cinemaState.active = false;
        cinemaBtn.textContent = 'Cinematic starten';
      }
    });

    // Kamera-Update (wenn main.js scene/camera exposed)
    var last = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    function tick() {
      if (disposed) return;
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (cinemaState.active) {
        var s = sampleCinematic(cinemaState.pathId, cinemaState.t);
        var path = CINEMATIC_PATHS[cinemaState.pathId];
        cinemaState.t += dt;
        if (s && global.__earthScene) {
          var v = sphericalToVec3(s.theta, s.phi, s.radius);
          if (global.__earthScene.camera) {
            global.__earthScene.camera.position.set(v.x, v.y, v.z);
            var la = global.__earthScene.latLonToTarget ? global.__earthScene.latLonToTarget(s.lookAt[0], s.lookAt[1]) : null;
            if (la) global.__earthScene.camera.lookAt(la.x || 0, la.y || 0, la.z || 0);
          }
        }
        if (cinemaState.t > path[path.length - 1].t) {
          cinemaState.active = false;
          cinemaBtn.textContent = 'Cinematic starten';
        }
      }
      if (typeof requestAnimationFrame !== 'undefined') tickRaf = requestAnimationFrame(tick);
    }
    if (typeof requestAnimationFrame !== 'undefined') tickRaf = requestAnimationFrame(tick);

    /* --- Test-Hook --- */
    // --- Phase E: dispose() — stoppt Loop, entfernt Panel -----------------
    function dispose() {
      if (disposed) return;
      disposed = true;
      cinemaState.active = false;
      try {
        if (typeof global.cancelAnimationFrame !== 'undefined' && tickRaf) global.cancelAnimationFrame(tickRaf);
      } catch (e) {}
      tickRaf = 0;
      if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
      uiRoot = null;
      if (global.__analytics) { try { delete global.__analytics; } catch (e) { global.__analytics = undefined; } }
      if (global.__moduleInit) global.__moduleInit.analytics = false;
    }

    var api = {
      dispose: dispose,
      isDisposed: function () { return disposed; },
      updateClimate: updateClimate,
      updatePlateStats: updatePlateStats,
      startCinema: startCinema,
      cinemaState: cinemaState
    };
    global.__analytics = api;
    return api;
  }

  function guardedInit() {
    if (global.__moduleInit && global.__moduleInit.analytics) return;
    if (global.__moduleInit) global.__moduleInit.analytics = true;
    // Zentrale API: registerModule('analytics', init, dispose) — Init genau 1×
    var es = global.__earthScene;
    if (es && es.registerModule) {
      try { es.registerModule('analytics', function () { initVisuals(); }, dispose); return; }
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