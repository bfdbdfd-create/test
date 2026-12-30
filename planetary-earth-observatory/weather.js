/* =============================================================================
   PLANETARY EARTH OBSERVATORY — weather.js
   Etappe 4, Punkt 9: Wetter — Hurrikan (Spirale + Eye), Jetstream, Blitze

   1) REINE PHYSIK (Node-testbar, THREE-frei):
      - Jetstream-Pfade mit Rossby-artiger Wellenlage (subtropisch/polar, N/S)
      - Hurrikan-Geneseregel (SST >= 26.5 C, |lat| 5..30) + potenzielle Staerke
      - Logarithmische Spirale fuer Band-Partikel
   2) VISUALS (nur mit THREE + DOM):
      - Hurrikan: Spiral-Arme (Points) + Eye-Wall-Ring + dunkles Auge,
        zyklonal gedreht (Nordhemisphere gegen den Uhrzeigersinn)
      - Jetstream: gewellter Pfad-Linie + entlangstromende Partikel
      - Blitze: kurze additive Flash-Kugeln + Event 'weather:lightning'
   Globalisierung: window.WeatherSim + guardedInit (Modul-Flag 'weather')
   ============================================================================= */
(function (global) {
  'use strict';

  var DEG = Math.PI / 180;

  function latLonToVec(lat, lon, r) {
    var la = lat * DEG, lo = lon * DEG;
    return { x: r * Math.cos(la) * Math.cos(lo), y: r * Math.sin(la), z: r * Math.cos(la) * Math.sin(lo) };
  }

  /* ---------------- Jetstream (pure) ---------------- */
  var JETS = [
    { id: 'stj-n', name: 'Subtropischer Jetstream (N)', baseLat: 32,  ampDeg: 6, waveN: 5, phase: 0.0, coreMs: 48 },
    { id: 'stj-s', name: 'Subtropischer Jetstream (S)', baseLat: -32, ampDeg: 5, waveN: 4, phase: 1.3, coreMs: 42 },
    { id: 'pj-n',  name: 'Polarer Jetstream (N)',       baseLat: 55,  ampDeg: 8, waveN: 6, phase: 2.1, coreMs: 58 },
    { id: 'pj-s',  name: 'Polarer Jetstream (S)',       baseLat: -55, ampDeg: 7, waveN: 5, phase: 0.7, coreMs: 52 }
  ];

  /* Stage 11: optional t (s) -> Rossby-Amplituden-Modulation + langsame Phasendrift */
  function jetLat(lonDeg, jet, t) {
    jet = jet || JETS[0];
    t = t || 0;
    var amp = jet.ampDeg * (1 + 0.35 * Math.sin(t * 0.045 + jet.phase * 2));
    var phase = jet.phase + t * 0.015;
    return jet.baseLat + amp * Math.sin(lonDeg * DEG * jet.waveN + phase);
  }
  function jetSpeedMs(jet) { return jet ? jet.coreMs : 0; }
  function jetPath(jet, samples, t) {
    samples = samples || 180;
    var pts = [];
    for (var i = 0; i <= samples; i++) {
      var lon = (i / samples) * 360 - 180;
      pts.push({ lon: lon, lat: jetLat(lon, jet, t) });
    }
    return pts;
  }

  /* ---------------- Hurrikan (pure) ---------------- */
  function hurricanePossible(sstC, lat) {
    return typeof sstC === 'number' && sstC >= 26.5 && Math.abs(lat) >= 5 && Math.abs(lat) <= 30;
  }
  function hurricaneIntensityMs(sstC) {
    /* Ill. potenzielle Intensitaet: waechst ~linear mit SST-Ueberschuss */
    if (typeof sstC !== 'number' || sstC < 26.5) return 0;
    return Math.min(70, (sstC - 26.5) * 6 + 15);
  }
  var stormCounter = 0;
  function makeStorm(lat, lon, sstC) {
    var inten = hurricaneIntensityMs(sstC == null ? 29 : sstC);
    if (inten <= 0) return null;
    stormCounter += 1;
    return {
      id: 'storm-' + stormCounter,
      lat: lat, lon: lon,
      intensityMs: inten,
      radiusDeg: 6 + inten * 0.08,
      arms: 2,
      spin: (lat >= 0 ? 1 : -1), /* zyklonal: N-Hemis gegen den Uhrzeigersinn */
      phase: Math.random() * Math.PI * 2,
      /* Stage 11: Lebenszyklus-Zustand */
      life: 0,                        /* Sekunden seit Genese */
      peakMs: inten,                  /* potenzielle Maximalintensitaet (SST) */
      phaseName: 'genesis',           /* genesis -> mature -> decay */
      speedMs: 5.5 + Math.random() * 3.5   /* Wanderungsgeschwindigkeit (~20-45 km/h) */
    };
  }

  /* Stage 11: Lebenszyklus-Update (rein, THREE-frei testbar).
     Genesis: Intensitaet waechst Richtung peak (SST-abhaengig);
     Mature: nahe peak, leichten Fluktuationen;
     Decay: Intensitaet bricht (kueleres Wasser / Landuebertritt), Dissipation.
     Rueckgabe: {done} wenn der Sturm dissipiert ist. */
  function stormLifeStep(st, sstC, dt) {
    if (!st) return { done: true };
    dt = dt || 0;
    st.life += dt;
    var peak = st.peakMs || hurricaneIntensityMs(29);
    if (st.phaseName === 'genesis') {
      st.intensityMs += (peak - st.intensityMs) * Math.min(1, dt * 0.08);
      if (st.life > 12 && st.intensityMs > peak * 0.9) st.phaseName = 'mature';
    } else if (st.phaseName === 'mature') {
      st.intensityMs = Math.max(12, peak + Math.sin(st.life * 0.5) * 2);
      /* SST-Kopplung: kaltes Wasser -> frueher Uebergang in Decay */
      var sst = (typeof sstC === 'number') ? sstC : 29;
      if (sst < 26.5 || (st.life > 40 && Math.random() < dt * 0.05)) st.phaseName = 'decay';
    } else { /* decay */
      st.intensityMs -= st.intensityMs * Math.min(1, dt * 0.06);
      st.radiusDeg *= (1 - Math.min(1, dt * 0.01));
    }
    /* Westwaertsdrift (Trade Winds), leichte Polewaertswanderung */
    var cosL = Math.max(0.25, Math.cos(st.lat * DEG));
    st.lon -= (st.speedMs * dt) / (111 * cosL);
    st.lat += st.spin * -0.004 * dt * 60 * 0.1; /* sanfte Polewaertsumkurving */
    if (st.lon < -180) st.lon += 360;
    if (st.lon > 180) st.lon -= 360;
    var done = st.phaseName === 'decay' && st.intensityMs < 8;
    return { done: done };
  }
  /* Logarithmische Spirale: r = r0 * exp(b * theta) */
  function spiralPoint(theta, r0, b) {
    return { r: r0 * Math.exp(b * theta), theta: theta };
  }

  var WeatherSim = {
    JETS: JETS,
    jetLat: jetLat,
    jetSpeedMs: jetSpeedMs,
    jetPath: jetPath,
    hurricanePossible: hurricanePossible,
    hurricaneIntensityMs: hurricaneIntensityMs,
    makeStorm: makeStorm,
    stormLifeStep: stormLifeStep,
    spiralPoint: spiralPoint,
    latLonToVec: latLonToVec
  };
  global.WeatherSim = WeatherSim;

  /* ---------------- Visuals ---------------- */
  var scene = null, group = null;
  var storms = [];   /* {s, holder, swirl, t, dur} */
  var jetObjs = [];  /* {jet, line, pts, phases, path} */
  var flashes = [];  /* {mesh, t, dur} */
  var flashTimer = 2.0;
  var disposed = false, ceHandle = 0;
  var busOffs = [];

  function initVisuals() {
    if (typeof global.THREE === 'undefined') return null;
    if (typeof document === 'undefined' || !document.getElementById('canvas-container')) return null;

    var T = global.THREE;
    scene = (global.__earthScene && global.__earthScene.isObject3D) ? global.__earthScene : null;
    group = new T.Group();
    if (scene) scene.add(group);

    buildJets(T);

    if (global.CineEngine && global.CineEngine.start) {
      ceHandle = global.CineEngine.start(function (dt) { stepWeather(dt); }, 'weather');
    }
    return group;
  }

  function buildJets(T) {
    JETS.forEach(function (jet) {
      var path = jetPath(jet, 240);
      var pos = new Float32Array(path.length * 3);
      for (var i = 0; i < path.length; i++) {
        var v = latLonToVec(path[i].lat, path[i].lon, 1.02);
        pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      }
      var geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      /* Visuelle Hierarchie: Jetstream bleibt dezent */
      var mat = new T.LineBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.3 });
      var line = new T.Line(geo, mat);
      group.add(line);

      var NP = 90;
      var ppos = new Float32Array(NP * 3);
      var phases = new Float32Array(NP);
      for (var k = 0; k < NP; k++) phases[k] = Math.random();
      var pgeo = new T.BufferGeometry();
      pgeo.setAttribute('position', new T.BufferAttribute(ppos, 3));
      var pmat = new T.PointsMaterial({ color: 0xdff2ff, size: 0.006, transparent: true, opacity: 0.9, depthWrite: false });
      var pts = new T.Points(pgeo, pmat);
      group.add(pts);

      jetObjs.push({ jet: jet, line: line, pts: pts, phases: phases, path: path });
    });
  }

  function spawnStorm(lat, lon, sstC) {
    if (typeof global.THREE === 'undefined' || !group) return null;
    var s = makeStorm(lat, lon, sstC);
    if (!s) return null;
    var T = global.THREE;
    var holder = new T.Group();
    var center = latLonToVec(lat, lon, 1.01);
    holder.position.set(center.x, center.y, center.z);
    holder.lookAt(center.x * 2, center.y * 2, center.z * 2);

    var rIn = s.radiusDeg * DEG * 0.12, rOut = s.radiusDeg * DEG * 0.3;
    var ring = new T.Mesh(
      new T.RingGeometry(rIn, rOut, 32),
      new T.MeshBasicMaterial({ color: 0xeaf6ff, side: T.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false }));
    holder.add(ring);
    var eye = new T.Mesh(
      new T.CircleGeometry(rIn * 0.9, 20),
      new T.MeshBasicMaterial({ color: 0x0a1420, side: T.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false }));
    eye.position.z = 0.001;
    holder.add(eye);

    /* Spiralarme als Partikel (logarithmisch aufgewickelt) */
    var swirl = new T.Group();
    var NP = 500;
    var ppos = new Float32Array(NP * 3);
    for (var i = 0; i < NP; i++) {
      var arm = i % s.arms;
      var th = 0.4 + Math.random() * 3.2;               /* theta 0.4..3.6 */
      var r = s.radiusDeg * DEG * (0.15 + 0.85 * (th / 3.6));
      var a = th * 1.6 + arm * Math.PI;                 /* Windung + Armversatz */
      ppos[i * 3] = Math.cos(a) * r;
      ppos[i * 3 + 1] = Math.sin(a) * r;
      ppos[i * 3 + 2] = 0;
    }
    var sgeo = new T.BufferGeometry();
    sgeo.setAttribute('position', new T.BufferAttribute(ppos, 3));
    var smat = new T.PointsMaterial({ color: 0xffffff, size: 0.005, transparent: true, opacity: 0.85, depthWrite: false });
    var pts = new T.Points(sgeo, smat);
    swirl.add(pts);
    holder.add(swirl);
    group.add(holder);

    /* Stage 11: Sturm-Spur (Track-Linie, waechst mit der Wanderung) */
    var trail = [];
    var TRAIL_MAX = 90;
    var tgeo = new T.BufferGeometry();
    tgeo.setAttribute('position', new T.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
    tgeo.setDrawRange(0, 0);
    var tmat = new T.LineBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.5, depthWrite: false });
    var trailLine = new T.Line(tgeo, tmat);
    if (group) group.add(trailLine);

    var st = { s: s, holder: holder, swirl: swirl, t: 0, dur: 90, trail: trail, trailPts: trailLine, lastPhase: s.phaseName };
    storms.push(st);
    return st;
  }

  function removeStorm(st) {
    try {
      st.swirl.children.forEach(function (c) {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
      st.holder.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      if (st.trailPts && st.trailPts.parent) st.trailPts.parent.remove(st.trailPts);
      if (st.holder.parent) st.holder.parent.remove(st.holder);
    } catch (e) {}
  }

  function triggerFlash(lat, lon) {
    if (!group || typeof global.THREE === 'undefined') return;
    var T = global.THREE;
    var v = latLonToVec(lat, lon, 1.02);
    var m = new T.Mesh(
      new T.SphereGeometry(0.008, 8, 8),
      new T.MeshBasicMaterial({ color: 0xfff7c0, transparent: true, opacity: 0.95, blending: T.AdditiveBlending, depthWrite: false }));
    m.position.set(v.x, v.y, v.z);
    group.add(m);
    flashes.push({ mesh: m, t: 0, dur: 0.18 });
    if (global.CineEngine && global.CineEngine.emit) {
      global.CineEngine.emit('weather:lightning', { lat: lat, lon: lon });
    }
  }

  function stepWeather(dt) {
    var i, k;
    /* Jetstream-Partikel Stromen lassen (visuell skaliert) */
    for (i = 0; i < jetObjs.length; i++) {
      var jo = jetObjs[i];
      var adv = dt * 0.02 * (jo.jet.coreMs / 50);
      var arr = jo.pts.geometry.attributes.position.array;
      var n = jo.path.length - 1;
      for (k = 0; k < jo.phases.length; k++) {
        jo.phases[k] = (jo.phases[k] + adv) % 1;
        var f = jo.phases[k] * n;
        var i0 = Math.floor(f), i1 = Math.min(n, i0 + 1), fr = f - i0;
        var a = jo.path[i0], b = jo.path[i1];
        var v = latLonToVec(a.lat + (b.lat - a.lat) * fr, a.lon + (b.lon - a.lon) * fr, 1.021);
        arr[k * 3] = v.x; arr[k * 3 + 1] = v.y; arr[k * 3 + 2] = v.z;
      }
      jo.pts.geometry.attributes.position.needsUpdate = true;
    }
    /* Hurrikane: Lebenszyklus (Stage 11) + zyklonale Rotation */
    for (i = storms.length - 1; i >= 0; i--) {
      var st = storms[i];
      st.swirl.rotation.z += st.s.spin * dt * (0.25 + st.s.intensityMs / 150);
      st.t += dt;
      /* Stage 11: Lebenszyklus-Update mit SST-Kopplung (simuliertes SST-Feld:
         Basis 29 C am Aequator, Abfall zu den Polen; Stuerme nur in warmen Gewaessern) */
      var sstAt = 29 - Math.abs(st.s.lat) * 0.12;
      var lifeRes = stormLifeStep(st.s, sstAt, dt);
      /* Sturm-Spur: letzte Positionen (max 90) als Linie */
      if (st.trail && st.trailPts) {
        st.trail.push({ lat: st.s.lat, lon: st.s.lon });
        if (st.trail.length > 90) st.trail.shift();
        var ta = st.trailPts.geometry.attributes.position.array;
        var tn = st.trail.length;
        for (k = 0; k < tn; k++) {
          var tv = latLonToVec(st.trail[k].lat, st.trail[k].lon, 1.012);
          ta[k * 3] = tv.x; ta[k * 3 + 1] = tv.y; ta[k * 3 + 2] = tv.z;
        }
        st.trailPts.geometry.setDrawRange(0, tn);
        st.trailPts.geometry.attributes.position.needsUpdate = true;
      }
      if (st.s.phaseName !== st.lastPhase) {
        st.lastPhase = st.s.phaseName;
        if (global.CineEngine && global.CineEngine.emit) {
          global.CineEngine.emit('weather:storm-phase', { id: st.s.id, phase: st.s.phaseName, lat: st.s.lat, lon: st.s.lon });
        }
      }
      if (lifeRes.done || st.t > st.dur) { removeStorm(st); storms.splice(i, 1); }
    }
    /* Blitz-Flashes ausblenden/entfernen */
    for (i = flashes.length - 1; i >= 0; i--) {
      var fl = flashes[i];
      fl.t += dt;
      var fade = 1 - fl.t / fl.dur;
      fl.mesh.material.opacity = Math.max(0, fade) * 0.95;
      if (fl.t >= fl.dur) {
        if (fl.mesh.parent) fl.mesh.parent.remove(fl.mesh);
        flashes.splice(i, 1);
      }
    }
    /* Blitz-Scheduler: haeufiger in der Naehe aktiver Stuerme */
    flashTimer -= dt;
    if (flashTimer <= 0 && group) {
      var target;
      if (storms.length && Math.random() < 0.7) {
        var s0 = storms[Math.floor(Math.random() * storms.length)].s;
        target = { lat: s0.lat + (Math.random() - 0.5) * 4, lon: s0.lon + (Math.random() - 0.5) * 4 };
        flashTimer = 0.8 + Math.random() * 2.0;
      } else {
        target = { lat: (Math.random() - 0.5) * 120, lon: (Math.random() - 0.5) * 360 };
        flashTimer = 2.5 + Math.random() * 5;
      }
      triggerFlash(target.lat, target.lon);
    }
  }

  /* ---------------- Bus-Events (auch ohne Visuals) ---------------- */
  if (global.CineEngine && global.CineEngine.on) {
    busOffs.push(global.CineEngine.on('weather:storm', function (p) {
      global.__weatherLastEvent = { type: 'storm', lat: p && p.lat, lon: p && p.lon, sst: p && p.sst };
      if (group) spawnStorm(p.lat, p.lon, p.sst);
    }));
  }

  /* ---------------- Init / Dispose ---------------- */
  function run() {
    initVisuals();
  }
  function guardedInit() {
    if (global.__moduleInit && global.__moduleInit.weather) return;
    if (!global.__moduleInit) global.__moduleInit = {};
    global.__moduleInit.weather = true;
    var es = global.__earthScene;
    if (es && es.registerModule) {
      try { es.registerModule('weather', function () { initVisuals(); }, dispose); return; } catch (e) {}
    }
    if (global.__earthSceneReady) { global.__earthSceneReady(run); return; }
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
      else run();
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (global.CineEngine && ceHandle) {
      try { global.CineEngine.stop(ceHandle); } catch (e) {}
      ceHandle = 0;
    }
    busOffs.forEach(function (off) { try { off(); } catch (e) {} });
    busOffs.length = 0;
    for (var i = storms.length - 1; i >= 0; i--) removeStorm(storms[i]);
    storms.length = 0;
    for (i = flashes.length - 1; i >= 0; i--) {
      if (flashes[i].mesh.parent) flashes[i].mesh.parent.remove(flashes[i].mesh);
    }
    flashes.length = 0;
    if (group && group.parent) group.parent.remove(group);
  }
  WeatherSim.dispose = dispose;
  WeatherSim.spawnStorm = spawnStorm;

  guardedInit();
})(typeof window !== 'undefined' ? window : globalThis);