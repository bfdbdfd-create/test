/* =============================================================================
   PLANETARY EARTH OBSERVATORY — volcano.js
   Etappe 4: Vulkan-/Magma-Simulator

   Zwei klar getrennte Teile (wie quake.js):
   1) REINE PHYSIK (keine DOM-/THREE-Abhängigkeit, quickjs-testbar):
      - Vulkan-Katalog (reale Vulkane an Subduktionszonen)
      - Magma-Kammer-Modell: Nachfüllrate, Füllstand, Eruptionsaussatz
      - Viskosität aus SiO2-Gehalt (basaltisch dünnflüssig -> rhyolithisch zäh)
      - Eruptionsindex, VEI aus Auswurfvolumen, Eruptionsssäulen-Höhe
        (umgekehrte Zuordnung), Aschereichenweite, Klassifikation
        (hawaiianisch/strombolianisch/vulkanisch/plinianisch/ultraplinianisch)
   2) VISUALISIERUNG (nur wenn THREE + DOM vorhanden):
      - Marker (Keg + Leuchtring) an allen Vulkanpositionen
      - Eruptions-Animation: Lava-Fontänen (additive Punkte), Aschewolke
      - UI im Seitenpanel: Vulkane an/aus, Auswahl, Eruption auslösen,
        Wind, Kammer-Füllstandsanzeige
      - window.__volcano-Hook für Integrationstests
   ============================================================================= */
(function (global) {
  'use strict';

  var R_EARTH_KM = 6371;

  /* ---------------------------------------------------------------------------
     1) Reine Geometrie-Helfer (identisch zu quake.js — bewusst dupliziert,
        damit jedes Modul standalone testbar bleibt)
     --------------------------------------------------------------------------- */
  function latLonToVec(lat, lon, radius) {
    var phi = lat * Math.PI / 180;
    var theta = lon * Math.PI / 180;
    return {
      x: radius * Math.cos(phi) * Math.cos(theta),
      y: radius * Math.sin(phi),
      z: radius * Math.cos(phi) * Math.sin(theta)
    };
  }
  function vecToLatLon(v) {
    var n = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) || 1;
    return {
      lat: Math.asin(Math.max(-1, Math.min(1, v.y / n))) * 180 / Math.PI,
      lon: Math.atan2(v.z, v.x) * 180 / Math.PI
    };
  }
  function greatCircleKm(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
    var dp = p2 - p1, dl = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /* ---------------------------------------------------------------------------
     2) Vulkan-Katalog: reale, aktiv-vulkanische Vulkane SUBDUKTIONSZONEN
        (Ring of Fire + mediterraner Bogen). Alle Felder physikalisch sinnvoll:
        sio2 = SiO2-Gewichtsanteil (0.45 basaltisch ... 0.76 rhyolithisch),
        chamberKm3 = Magma-Kammervolumen, rechargeKm3yr = Nachfüllrate,
        lastVei = letzte bekannte Eruptionsstärke (VEI).
     --------------------------------------------------------------------------- */
  var VOLCANOES = [
    { id: 'fuji',     name: 'Mount Fuji (JP)',      lat: 35.36,  lon: 138.73,  sio2: 0.60, chamberKm3: 40,  rechargeKm3yr: 0.35, lastVei: 5 },
    { id: 'sakuraj',  name: 'Sakurajima (JP)',     lat: 31.59,  lon: 130.66,  sio2: 0.55, chamberKm3: 12,  rechargeKm3yr: 0.60, lastVei: 4 },
    { id: 'pinatubo', name: 'Pinatubo (PH)',       lat: 15.13,  lon: 120.35,  sio2: 0.65, chamberKm3: 60,  rechargeKm3yr: 0.25, lastVei: 6 },
    { id: 'mayon',    name: 'Mayon (PH)',          lat: 13.26,  lon: 123.69,  sio2: 0.54, chamberKm3: 10,  rechargeKm3yr: 0.50, lastVei: 4 },
    { id: 'merapi',   name: 'Merapi (ID)',         lat: -7.54,  lon: 110.44,  sio2: 0.56, chamberKm3: 15,  rechargeKm3yr: 0.45, lastVei: 4 },
    { id: 'krakatau', name: 'Krakatau (ID)',       lat: -6.10,  lon: 105.55,  sio2: 0.62, chamberKm3: 50,  rechargeKm3yr: 0.30, lastVei: 6 },
    { id: 'cotopaxi', name: 'Cotopaxi (EC)',       lat: -0.68,  lon: -78.44,  sio2: 0.63, chamberKm3: 25,  rechargeKm3yr: 0.35, lastVei: 4 },
    { id: 'popo',     name: 'Popocatépetl (MX)',   lat: 19.02,  lon: -98.62,  sio2: 0.60, chamberKm3: 20,  rechargeKm3yr: 0.40, lastVei: 4 },
    { id: 'sthelens', name: 'Mount St. Helens',   lat: 46.20,  lon: -122.19, sio2: 0.62, chamberKm3: 30,  rechargeKm3yr: 0.30, lastVei: 5 },
    { id: 'soufriere',name: 'Soufrière Hills (MS)',lat: 16.68,  lon: -62.18,  sio2: 0.58, chamberKm3: 8,   rechargeKm3yr: 0.55, lastVei: 4 },
    { id: 'vesuv',    name: 'Vesuv (IT)',          lat: 40.82,  lon: 14.43,   sio2: 0.52, chamberKm3: 9,   rechargeKm3yr: 0.20, lastVei: 5 },
    { id: 'etna',     name: 'Etna (IT)',           lat: 37.75,  lon: 14.99,   sio2: 0.48, chamberKm3: 35,  rechargeKm3yr: 0.50, lastVei: 4 }
  ];

  function byId(id) {
    for (var i = 0; i < VOLCANOES.length; i++) if (VOLCANOES[i].id === id) return VOLCANOES[i];
    return null;
  }

  /* ---------------------------------------------------------------------------
     3) Magma-Physik (illustratives, aber monotones/limitkonformes Modell)
     --------------------------------------------------------------------------- */

  /* Viskosität aus SiO2-Gehalt: exponentieller Anstieg
     (Basis ~10^3 Pa·s bei 45 % SiO2, Dekade pro ~4.5 % SiO2). */
  function viscosityFromSiO2(sio2) {
    return 1e3 * Math.pow(10, (sio2 - 0.45) * (1 / 0.045));
  }

  /* Füllstand der Magma-Kammer nach `years` Jahren Nachfüllung
     (Start bei 10 %); saturiert bei 1. */
  function chamberFill(v, years) {
    var f = 0.10 + (v.rechargeKm3yr * Math.max(0, years)) / v.chamberKm3;
    return Math.min(1, f);
  }

  /* Eruptionsindex 0..1: Füllstand multipliziert mit normalisiertem
     Viskositätsfaktor (zähes Magma staut Druck -> explosiver). */
  function eruptionIndex(v, fill) {
    var viscFactor = Math.min(1, (viscosityFromSiO2(v.sio2) - 1e3) / 1e6);
    return Math.max(0, Math.min(1, fill * (0.35 + 0.65 * viscFactor)));
  }

  /* VEI aus Bulk-Erupted-Volume (km3): illustrative Log-Mapping.
     1 km3 -> VEI 4, 0.01 km3 -> VEI 2, 1000 km3 -> VEI 10 (Clip auf 8).
     VEI = 2·log10(veb) + 4. */
  function veiFromVolume(vebKm3) {
    var vei = 2 * Math.log10(Math.max(1e-12, vebKm3)) + 4;
    return Math.max(0, Math.min(8, vei));
  }

  /* Eruptionsssäulen-Höhe (km) aus VEI: umgekehrte Zuordnung.
     Kalibriert: VEI 0 -> 0.08 km, VEI 2 -> 0.5 km, VEI 4 -> 3.1 km,
     VEI 5 -> 7.8 km, VEI 6 -> 19.5 km, VEI 8 -> 122 km (illustrativ).
     Formel: h = 0.5 * 2.5^(VEI - 2), VEI-Clip auf 0. */
  function columnKmFromVei(vei) {
    return 0.5 * Math.pow(2.5, Math.max(0, vei) - 2);
  }
  function veiFromColumnKm(km) {
    // Exakte Umkehrung (Log zu Basis 2.5), Untergrenze VEI=0 bei h<=0.08.
    var vei = 2 + Math.log(Math.max(1e-12, km) / 0.5) / Math.log(2.5);
    return Math.max(0, vei);
  }

  /* Aschereichenweite (km): wörtlich-illustrativ, wächst mit VEI und Wind. */
  function ashSpreadKm(vei, windMs) {
    return 20 * Math.max(0, vei) * (1 + Math.max(0, windMs) / 5);
  }

  /* Klassifikation nach VEI. */
  function classifyEruption(vei) {
    if (vei < 2) return 'hawaiianisch';
    if (vei < 3) return 'strombolianisch';
    if (vei < 4) return 'vulkanisch';
    if (vei < 5) return 'plinianisch';
    if (vei < 7) return 'plinianisch (stark)';
    return 'ultraplinianisch';
  }
  function isPlinian(vei) { return vei >= 4; }

  /* Volle Eruptionsereignisse aus Kammermodell:
     gibt {fill, vebKm3, vei, columnKm, ashKm, type, plinian, index} zurück.
     vebKm3 = ausgebrochenes Volumen = (fill - 0.15) * Kammer, mind. 0. */
  function erupt(v, fill) {
    var f = (typeof fill === 'number') ? fill : chamberFill(v, 1e5);
    var veb = Math.max(0, (f - 0.15) * v.chamberKm3);
    var vei = veb > 0 ? veiFromVolume(veb) : 0;
    var wind = 10; // Referenzwind 10 m/s für Standardangabe
    return {
      fill: f,
      vebKm3: veb,
      vei: vei,
      columnKm: columnKmFromVei(vei),
      ashKm: ashSpreadKm(vei, wind),
      type: classifyEruption(vei),
      plinian: isPlinian(vei),
      index: eruptionIndex(v, f)
    };
  }

  /* ---------------------------------------------------------------------------
     4) Öffentliche API (Physik-Teil — ohne THREE/DOM nutzbar)
     --------------------------------------------------------------------------- */
  var VolcanoSim = {
    R_EARTH_KM: R_EARTH_KM,
    VOLCANOES: VOLCANOES,
    byId: byId,
    latLonToVec: latLonToVec,
    vecToLatLon: vecToLatLon,
    greatCircleKm: greatCircleKm,
    viscosityFromSiO2: viscosityFromSiO2,
    chamberFill: chamberFill,
    eruptionIndex: eruptionIndex,
    veiFromVolume: veiFromVolume,
    columnKmFromVei: columnKmFromVei,
    veiFromColumnKm: veiFromColumnKm,
    ashSpreadKm: ashSpreadKm,
    classifyEruption: classifyEruption,
    isPlinian: isPlinian,
    erupt: erupt
  };
  global.VolcanoSim = VolcanoSim;

  /* ---------------------------------------------------------------------------
     5) Visualisierung + UI (nur im Browser mit THREE)
     --------------------------------------------------------------------------- */
  function initVisuals() {
    if (typeof global.THREE === 'undefined') return null;
    if (typeof document === 'undefined' || !document.getElementById('canvas-container')) return null;

    var EARTH_R = 1; // main.js-Skalierung ( Erdkugel = 1 )
    var group = new global.THREE.Group();
    var markers = {};          // id -> {cone, ring}
    var activeEruptions = [];  // {v, points, plume, t, duration, vei}
    var showVolcanoes = true;
    var windMs = 10;
    var selected = null;
    // Stage 8: Effekt-Steuerungs-Zustand
    var effectIntensity = 1.0;   // 0.2..1.5
    var lavaVisible = true;
    var ashVisible = true;
    var chamberVisible = true;

    function setEffectIntensity(v) { effectIntensity = Math.max(0.2, Math.min(1.5, v)); }
    function setLavaVisible(v) {
      lavaVisible = v;
      activeEruptions.forEach(function (e) { if (e.lava) e.lava.visible = v; });
    }
    function setAshVisible(v) {
      ashVisible = v;
      activeEruptions.forEach(function (e) { if (e.ash) e.ash.visible = v; });
      activeEruptions.forEach(function (e) { if (e.glow) e.glow.visible = v; }); // V4
    }
    function setChamberVisible(v) {
      chamberVisible = v;
      if (magmaChamber && magmaChamber.mesh) magmaChamber.mesh.visible = v;
    }

    // --- Marker erzeugen -----------------------------------------------------
    var coneGeo = new global.THREE.ConeGeometry(0.018, 0.03, 8);
    var coneMat = new global.THREE.MeshBasicMaterial({ color: 0xff5722 });
    var ringGeo = new global.THREE.RingGeometry(0.022, 0.03, 24);
    var ringMat = new global.THREE.MeshBasicMaterial({
      color: 0xff9800, side: global.THREE.DoubleSide,
      transparent: true, opacity: 0.8
    });

    VOLCANOES.forEach(function (v) {
      var pos = latLonToVec(v.lat, v.lon, EARTH_R);
      var n = (function (p) { var l = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z); return { x: p.x / l, y: p.y / l, z: p.z / l }; })(pos);

      var cone = new global.THREE.Mesh(coneGeo, coneMat);
      cone.position.copy(pos);
      cone.quaternion.setFromUnitVectors(new global.THREE.Vector3(0, 1, 0), new global.THREE.Vector3(n.x, n.y, n.z));
      cone.position.addScaledVector(new global.THREE.Vector3(n.x, n.y, n.z), 0.012);

      var ring = new global.THREE.Mesh(ringGeo, ringMat);
      ring.position.copy(pos).addScaledVector(new global.THREE.Vector3(n.x, n.y, n.z), 0.002);
      ring.quaternion.setFromUnitVectors(new global.THREE.Vector3(0, 0, 1), new global.THREE.Vector3(n.x, n.y, n.z));

      group.add(cone); group.add(ring);
      markers[v.id] = { cone: cone, ring: ring, normal: n };

      /* Stage 6: zentrales Interaktions-System — Vulkan als Target registrieren.
         onSelect ruft die vorhandene select()-Logik (Ringe faerben) auf. */
      if (global.__earthScene && global.__earthScene.interaction) {
        try {
          global.__earthScene.interaction.register({
            id: 'volcano:' + v.id,
            object: cone,
            haloScale: 0.10,
            onSelect: function () { select(v.id); },
            type: 'volcano',
            name: v.name || v.id,
            lat: v.lat, lon: v.lon,
            properties: { lastVEI: v.lastVei, SiO2: v.sio2, Kammer_volumen_km3: v.chamberKm3, Recharge_km3_yr: v.rechargeKm3yr },
            source: 'catalog: Holocene-Vulkan-Katalog (app-intern)',
            quality: 'Katalogdaten, ohne Unsicherheitsangabe',
            classification: 'educational',
            dataKind: 'HISTORICAL',
            module: 'volcano'
          });
        } catch (eI) { /* Interaction optional */ }
      }
    });

    // An die Erde anhängen: main.js-Groups suchen oder direkt Scene.
    var parent = null;
    var scene = null;
    if (global.__earthScene && global.__earthScene.isObject3D) scene = global.__earthScene;
    if (!scene) {
      var cc = document.getElementById('canvas-container');
      // Fallback: erst beste Scene aus renderer-Callback; hier direkt suchen.
      scene = null;
    }
    parent = scene || group; // if scene unknown, markers still in `group` for tests
    if (scene) scene.add(group);

    // --- Partikel-Systeme für eine Eruption ---------------------------------
    function makeEruption(v, vei) {
      var pos = latLonToVec(v.lat, v.lon, EARTH_R);
      var n = markers[v.id].normal;

      /* V4: additiver Krater-Glow als weicher Punkt — gibt dem Ausbruch
         eine sichtbare Lichtquelle am Standort, unabhängig von Partikeldichte. */
      var glow = new global.THREE.Points(
        new global.THREE.BufferGeometry().setAttribute(
          'position',
          new global.THREE.Float32BufferAttribute([pos.x * 1.002, pos.y * 1.002, pos.z * 1.002], 3)
        ),
        new global.THREE.PointsMaterial({
          color: 0xffa640,
          size: 0.035 + 0.006 * vei,
          transparent: true,
          opacity: 0.85,
          blending: global.THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      group.add(glow);

      // Stage 8: Partikeldichte skaliert mit Effekt-Intensität
      var count = Math.min(900, Math.round((120 + vei * 120) * effectIntensity));

      // Lava-Fontäne: additive orange Punkte, ballistisch.
      var lavaGeo = new global.THREE.BufferGeometry();
      var lp = new Float32Array(count * 3);
      var lv = [];
      for (var i = 0; i < count; i++) {
        lp[i * 3] = pos.x; lp[i * 3 + 1] = pos.y; lp[i * 3 + 2] = pos.z;
        var spread = 0.05 + 0.02 * vei;
        lv.push({
          x: (Math.random() - 0.5) * spread + n.x * (0.10 + 0.05 * vei),
          y: (Math.random() - 0.5) * spread + n.y * (0.10 + 0.05 * vei),
          z: (Math.random() - 0.5) * spread + n.z * (0.10 + 0.05 * vei)
        });
      }
      lavaGeo.setAttribute('position', new global.THREE.BufferAttribute(lp, 3));
      var lava = new global.THREE.Points(lavaGeo, new global.THREE.PointsMaterial({
        color: 0xff6d00, size: 0.012, transparent: true, opacity: 0.95,
        blending: global.THREE.AdditiveBlending, depthWrite: false
      }));

      // Aschewolke: graue Punkte, steigen langsam + Drift mit Wind.
      var ashCount = Math.min(1200, Math.round((150 + vei * 160) * effectIntensity));
      var ashGeo = new global.THREE.BufferGeometry();
      var ap = new Float32Array(ashCount * 3);
      var av = [];
      for (var j = 0; j < ashCount; j++) {
        ap[j * 3] = pos.x; ap[j * 3 + 1] = pos.y; ap[j * 3 + 2] = pos.z;
        av.push({
          x: (Math.random() - 0.5) * 0.02 + n.x * (0.02 + 0.012 * vei) + windMs * 0.0004,
          y: (Math.random() - 0.5) * 0.02 + n.y * (0.02 + 0.012 * vei),
          z: (Math.random() - 0.5) * 0.02 + n.z * (0.02 + 0.012 * vei)
        });
      }
      ashGeo.setAttribute('position', new global.THREE.BufferAttribute(ap, 3));
      var ash = new global.THREE.Points(ashGeo, new global.THREE.PointsMaterial({
        color: 0x616161, size: 0.02, transparent: true, opacity: 0.65, depthWrite: false
      }));

      return {
        v: v, vei: vei, t: 0, duration: 8 + vei,
        lava: lava, ash: ash, lv: lv, av: av, origin: pos, n: n, glow: glow
      };
    }

    function stepEruption(e, dt) {
      e.t += dt;
      var lp = e.lava.geometry.attributes.position.array;
      for (var i = 0; i < e.lv.length; i++) {
        var lt = e.t;
        // Ballistik mit Erd-Gravitation (illustrativ)
        lp[i * 3]     = e.origin.x + e.lv[i].x * lt;
        lp[i * 3 + 1] = e.origin.y + e.lv[i].y * lt - 0.04 * lt * lt;
        lp[i * 3 + 2] = e.origin.z + e.lv[i].z * lt;
      }
      e.lava.geometry.attributes.position.needsUpdate = true;
      var ap = e.ash.geometry.attributes.position.array;
      for (var j = 0; j < e.av.length; j++) {
        ap[j * 3]     = e.origin.x + e.av[j].x * e.t * 1.6;
        ap[j * 3 + 1] = e.origin.y + e.av[j].y * e.t * 1.6 + 0.004 * e.t;
        ap[j * 3 + 2] = e.origin.z + e.av[j].z * e.t * 1.6;
      }
      e.ash.geometry.attributes.position.needsUpdate = true;
      e.ash.material.opacity = Math.max(0, 0.65 * (1 - e.t / e.duration));
      e.lava.material.opacity = Math.max(0, 0.95 * (1 - e.t / e.duration));
      /* V4: Krater-Glow pulsiert zu Beginn stark und ebbt mit der Eruption ab */
      if (e.glow) {
        var gp = 0.55 + 0.45 * Math.sin(e.t * 7.0);
        e.glow.material.opacity = Math.max(0, 0.85 * (1 - e.t / e.duration) * (0.5 + 0.5 * gp));
      }
    }

    /* --- VFX-3: zentrale VFX-Engine (vfx_engine.js) ----------------------
       Die Engine rendert den visuellen Eruptionseffekt (Lava-Ballistik,
       Glut, Kraterglut, Aschensäule) über ein Sprite-Pool-System; das
       Scientific-Modul behält Zustand/Parameter (VEI, Szenario). Engine
       nicht geladen (Headless-Tests/ältere Auslieferung): Fallback auf die
       klassischen Partikel-Systeme unten — Funktion bleibt erhalten.
       Hinweis: illustratives VFX, KEINE physikalisch exakte Simulation. */
    var vfx = null;
    try {
      if (global.__vfxEngine && global.__vfxEngine.createVfxEngine) {
        vfx = global.__vfxEngine.createVfxEngine(global.THREE);
        vfx.attach(group.parent || group);
        vfx.registerProvider('volcanic', global.__vfxEngine.createVolcanicProvider);
      }
    } catch (eVfx) { vfx = null; }
    var vfxEffects = [];   // laufende Engine-Effekte {eff, origin, normal, vei, scale}

    function spawnVfxEffect(v, vei, e) {
      if (!vfx) return null;
      var pos = e ? e.origin : latLonToVec(v.lat, v.lon, EARTH_R);
      var n = (e && e.n) ? e.n : markers[v.id].normal;
      try {
        var eff = vfx.spawn('volcanic', {
          origin: pos.clone(),
          normal: new global.THREE.Vector3(n.x, n.y, n.z),
          vei: vei,
          scale: 0.7 + vei * 0.12
        });
        if (eff) vfxEffects.push({ eff: eff, vei: vei });
        return eff;
      } catch (eSpawn) { return null; }
    }

    function triggerEruption(id, veiOverride) {
      var v = byId(id);
      if (!v) return null;
      var vei = (typeof veiOverride === 'number') ? veiOverride : Math.max(1, Math.min(8, v.lastVei));
      var e = makeEruption(v, vei);
      /* VFX-3: zusätzlich Engine-Effekt starten (Dedup greift bei doppelter
         Eruption desselben Vulkans — der klassische Pfad läuft weiter). */
      spawnVfxEffect(v, vei, e);
      if (group.parent) { group.parent.add(e.lava); group.parent.add(e.ash); }
      if (e.glow && group.parent) group.parent.add(e.glow); // V4: Krater-Glow
      activeEruptions.push(e);
      if (typeof global.CineEngine !== 'undefined' && global.CineEngine.emit) {
        try { global.CineEngine.emit('volcano:erupt', { id: v.id, vei: vei, lat: v.lat, lon: v.lon }); } catch (eE) {}
      }
      return e;
    }

    /* --- Eruptions-Choreografie (Etappe 12) --------------------------------
       Kamera-Annäherung über den zentralen CameraDirector, glühende Fissuren
       (additive Linien) und ein Event-Bus-Anschluss: extern kann eine
       choreografierte Eruption ausgelöst werden, z. B.
       CineEngine.emit('volcano:erupt', { id:'fuji', vei:4, choreo:true }).
       Fällt der Director weg, bleibt die reine Partikel-Eruption wirksam. */
    var cineApi = (typeof global.CineEngine !== 'undefined' && global.CineEngine) ? global.CineEngine : null;
    var fissures = [];   // aktive Fissur-Objekte {mesh, t, duration}

    function makeFissure(e) {
      /* 4 gebogene Glut-Linien, die sich aus dem Krater entlang der Flanke
         ausbreiten. Additive LineSegments — bewusst dezent (keine Dauer-Glow). */
      var SEG = 24, LEN = 4;
      var pts = new Float32Array((SEG + 1) * 3 * LEN);
      var geo = new global.THREE.BufferGeometry();
      geo.setAttribute('position', new global.THREE.BufferAttribute(pts, 3));
      var mat = new global.THREE.LineBasicMaterial({
        color: 0xff3d00, transparent: true, opacity: 0,
        blending: global.THREE.AdditiveBlending, depthWrite: false
      });
      var mesh = new global.THREE.LineSegments(geo, mat);
      // Tangentenbasis für die Kraterflanke
      var n = e.n;
      var up = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
      var t1 = {
        x: n.y * up.z - n.z * up.y, y: n.z * up.x - n.x * up.z, z: n.x * up.y - n.y * up.x
      };
      var tl = Math.sqrt(t1.x * t1.x + t1.y * t1.y + t1.z * t1.z) || 1;
      t1.x /= tl; t1.y /= tl; t1.z /= tl;
      var t2 = {
        x: n.y * t1.z - n.z * t1.y, y: n.z * t1.x - n.x * t1.z, z: n.x * t1.y - n.y * t1.x
      };
      // 4 Richtungen mit leicht zufälligem Winkel
      var dirs = [];
      for (var d = 0; d < LEN; d++) {
        var ang = d * Math.PI / 2 + Math.random() * 0.6;
        var ca = Math.cos(ang), sa = Math.sin(ang);
        dirs.push({
          x: t1.x * ca + t2.x * sa, y: t1.y * ca + t2.y * sa, z: t1.z * ca + t2.z * sa
        });
      }
      var o = e.origin;
      var f = { mesh: mesh, t: 0, duration: 6, dirs: dirs, seg: SEG, o: o, n: n };
      if (group.parent) group.parent.add(mesh);
      fissures.push(f);
      return f;
    }

    function stepFissures(dt) {
      for (var i = fissures.length - 1; i >= 0; i--) {
        var f = fissures[i];
        f.t += dt;
        var grow = Math.min(1, f.t / 2.2);              // Ausbreitung ~2.2 s
        var fade = 1 - Math.max(0, (f.t - 3.5) / (f.duration - 3.5));
        var arr = f.mesh.geometry.attributes.position.array;
        var w = 0;
        for (var d = 0; d < f.dirs.length; d++) {
          var dr = f.dirs[d];
          for (var s = 0; s <= f.seg; s++) {
            var frac = (s / f.seg) * grow;
            // Krümmung: entlang der Flanke abwärts + kleine Wellige
            var rise = 0.004 + 0.018 * Math.sin(frac * Math.PI);
            var wob = 0.004 * Math.sin(s * 1.7 + f.t * 2.0);
            var px = f.o.x + dr.x * (0.02 + frac * 0.055) - f.n.x * (0.002 + rise) + wob * dr.y;
            var py = f.o.y + dr.y * (0.02 + frac * 0.055) - f.n.y * (0.002 + rise) + wob * dr.z;
            var pz = f.o.z + dr.z * (0.02 + frac * 0.055) - f.n.z * (0.002 + rise) + wob * dr.x;
            arr[w++] = px; arr[w++] = py; arr[w++] = pz;
          }
        }
        f.mesh.geometry.attributes.position.needsUpdate = true;
        f.mesh.material.opacity = 0.75 * grow * Math.max(0, fade);
        if (f.t > f.duration) {
          if (f.mesh.parent) f.mesh.parent.remove(f.mesh);
          if (f.mesh.geometry) f.mesh.geometry.dispose();
          if (f.mesh.material) f.mesh.material.dispose();
          fissures.splice(i, 1);
        }
      }
    }

    /* Choreografierte Eruption: Kamera flyt zum Vulkan, Fissuren + Partikel.
       Szenarien: 'quiet' (VEI 2), 'stromboli' (3), 'plinian' (5), 'catastrophic' (7). */
    var ERUPTION_SCENARIOS = {
      quiet:        { vei: 2, camAlt: 0.09, camDurMs: 2600 },
      stromboli:    { vei: 3, camAlt: 0.08, camDurMs: 2400 },
      plinian:      { vei: 5, camAlt: 0.13, camDurMs: 3000 },
      catastrophic: { vei: 7, camAlt: 0.18, camDurMs: 3400 }
    };
    var choreoBusy = false;

    function choreographedEruption(id, scenarioName) {
      var v = byId(id);
      if (!v) return null;
      var sc = ERUPTION_SCENARIOS[scenarioName] || ERUPTION_SCENARIOS.plinian;
      var e = triggerEruption(id, sc.vei);
      if (!e) return null;
      var f = makeFissure(e);
      if (typeof global.CineEngine !== 'undefined' && global.CineEngine.emit) {
        try { global.CineEngine.emit('volcano:choreo', { id: id, scenario: scenarioName || 'plinian', vei: sc.vei }); } catch (eC) {}
      }
      var director = (global.__earthScene && global.__earthScene.cinemaDirector) || null;
      if (director && director.flyTo && !choreoBusy) {
        choreoBusy = true;
        director.flyTo(v.lat, v.lon, sc.camAlt, sc.camDurMs, 'inOutCubic', function () {
          choreoBusy = false;
        });
      }
      return e;
    }

    function setShow(on) {
      showVolcanoes = !!on;
      group.visible = showVolcanoes;
    }
    function setWind(w) { windMs = Math.max(0, Number(w) || 0); }
    function select(id) {
      selected = id;
      Object.keys(markers).forEach(function (k) {
        var m = markers[k];
        m.ring.material.opacity = (k === id) ? 1.0 : 0.8;
        m.cone.material.color.setHex(k === id ? 0xffc107 : 0xff5722);
      });
    }

    /* --- Stage 8: Magma-Kammer-Visualisierung ----------------------------
       Für den gewählten Vulkan: glühende, pulsierende Kammer unter der
       Erdoberfläche. Additive Sphäre mit FBM-Noise-Shader, Skalierung
       proportional zum Kammervolumen. */
    var magmaChamber = null;
    var CHAMBER_FRAG = [
      'uniform float uTime; uniform float uFill;',
      'varying vec3 vPos;',
      'float h(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}',
      'float n(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
      'return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),',
      'mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}',
      'void main(){',
      '  vec3 p=normalize(vPos);',
      '  float fbm=n(p*6.+vec3(uTime*0.3))*0.5+n(p*12.+vec3(uTime*0.2))*0.3+n(p*24.)*0.2;',
      '  float pulse=0.7+0.3*sin(uTime*2.0);',
      '  vec3 hot=mix(vec3(0.9,0.2,0.05),vec3(1.0,0.6,0.1),fbm);',
      '  float alpha=uFill*(0.5+0.5*pulse)*fbm;',
      '  gl_FragColor=vec4(hot,alpha);',
      '}'
    ].join('\n');
    var CHAMBER_VERT = [
      'varying vec3 vPos;',
      'void main(){ vPos=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }'
    ].join('\n');

    function showMagmaChamber(v, fill) {
      hideMagmaChamber();
      var pos = latLonToVec(v.lat, v.lon, EARTH_R);
      var n = markers[v.id].normal;
      // Kammer radius aus Kammervolumen (skaliert, illustrativ)
      var r = 0.02 + Math.sqrt(v.chamberKm3) * 0.002;
      var geo = new global.THREE.SphereGeometry(r, 24, 24);
      var mat = new global.THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uFill: { value: fill } },
        vertexShader: CHAMBER_VERT, fragmentShader: CHAMBER_FRAG,
        transparent: true, blending: global.THREE.AdditiveBlending, depthWrite: false
      });
      var m = new global.THREE.Mesh(geo, mat);
      // Unter der Erdoberfläche positionieren
      m.position.copy(pos).addScaledVector(new global.THREE.Vector3(n.x, n.y, n.z), -r * 0.5);
      if (group.parent) group.parent.add(m);
      magmaChamber = { mesh: m, mat: mat, t: 0 };
      return m;
    }
    function hideMagmaChamber() {
      if (magmaChamber) {
        if (magmaChamber.mesh.parent) magmaChamber.mesh.parent.remove(magmaChamber.mesh);
        if (magmaChamber.mesh.geometry) magmaChamber.mesh.geometry.dispose();
        if (magmaChamber.mat) magmaChamber.mat.dispose();
        magmaChamber = null;
      }
    }

    // Animation: bevorzugt zentrale CineEngine (Etappe 9, ein gemeinsamer
    // Frame-Takt fuer alle Module); Fallback auf eigenen RAF-Loop, falls
    // cine_engine.js nicht geladen ist (Headless-Tests/aeltere Auslieferung).
    var clock = (typeof global.performance !== 'undefined' && global.performance.now)
      ? function () { return global.performance.now() / 1000; } : function () { return Date.now() / 1000; };
    var last = clock();
    var tickRaf = 0;
    var ceHandle = 0;
    function stepVolcano(dt) {
      if (disposed) return;
      var now = clock();
      for (var i = activeEruptions.length - 1; i >= 0; i--) {
        var e = activeEruptions[i];
        stepEruption(e, dt);
        if (e.t > e.duration) {
          if (e.lava.parent) e.lava.parent.remove(e.lava);
          if (e.ash.parent) e.ash.parent.remove(e.ash);
          if (e.glow) { if (e.glow.parent) e.glow.parent.remove(e.glow); if (e.glow.geometry) e.glow.geometry.dispose(); if (e.glow.material) e.glow.material.dispose(); }
          activeEruptions.splice(i, 1);
        }
      }
      /* VFX-3: Engine-Effekte im gemeinsamen Frame-Takt weiterticken —
         KEIN eigener RAF-Loop; beendete Effekte werden abgeräumt. */
      if (vfx) {
        try { vfx.step(dt); } catch (eVStep) {}
        for (var vi = vfxEffects.length - 1; vi >= 0; vi--) {
          var ve = vfxEffects[vi];
          if (ve.eff.isDone && ve.eff.isDone()) vfxEffects.splice(vi, 1);
        }
      }
      stepFissures(dt);
      // Ringe pulsieren (Zeitbasis der Engine, sonst Clock)
      var tPulse = (window.CineEngine && ceHandle) ? window.CineEngine.time() : now;
      var pulse = 0.7 + 0.3 * Math.sin(tPulse * 2.5);
      ringMat.opacity = 0.55 + 0.35 * pulse;
      // Stage 8: Magma-Kammer-Shader animieren (uTime)
      if (magmaChamber && magmaChamber.mat && magmaChamber.mat.uniforms) {
        magmaChamber.mat.uniforms.uTime.value = tPulse;
      }
    }
    function tickRafLoop() {
      if (disposed) return;
      var now = clock();
      var dt = Math.min(0.1, now - last);
      last = now;
      stepVolcano(dt);
      if (typeof requestAnimationFrame !== 'undefined') { tickRaf = requestAnimationFrame(tickRafLoop); }
    }
    if (global.CineEngine && global.CineEngine.start) {
      ceHandle = global.CineEngine.start(function (dt) { stepVolcano(dt); }, 'volcano');
    } else if (typeof requestAnimationFrame !== 'undefined') {
      tickRaf = requestAnimationFrame(tickRafLoop);
    }

    // --- UI ------------------------------------------------------------------
    var panel = document.getElementById('panel');
    var uiRoot = null; // Phase E: dispose-Container
    if (panel) {
      uiRoot = document.createElement('div');
      uiRoot.className = 'module-volcano';
      var h = document.createElement('div');
      h.className = 'divider';
      var h2 = document.createElement('h2');
      h2.textContent = 'Vulkan-Simulator';
      uiRoot.appendChild(h); uiRoot.appendChild(h2);

      var ctl = document.createElement('div');
      ctl.className = 'ctl';
      ctl.innerHTML =
        '<label><span><input type="checkbox" id="cb-volcanoes" checked> Vulkane anzeigen</span></label>' +
        '<label style="margin-top:6px">Vulkan wählen</label>' +
        '<select id="select-volcano"><option value="">&ndash; keine &ndash;</option>' +
        VOLCANOES.map(function (v) { return '<option value="' + v.id + '">' + v.name + '</option>'; }).join('') +
        '</select>' +
        '<label style="margin-top:8px">Wind <span class="val" id="v-vwind">10 m/s</span></label>' +
        '<input type="range" id="vwind" min="0" max="60" step="1" value="10">' +
        '<label style="margin-top:6px">Szenario</label>' +
        '<select id="select-volc-scenario">' +
        '<option value="">Klassisch (kein Kameraflug)</option>' +
        '<option value="quiet">Ruhig · VEI 2</option>' +
        '<option value="stromboli">Strombolianisch · VEI 3</option>' +
        '<option value="plinian" selected>Plinianisch · VEI 5</option>' +
        '<option value="catastrophic">Katastrophal · VEI 7</option>' +
        '</select>' +
        '<label style="margin-top:8px">Effekt-Intensität <span class="val" id="v-eff">100%</span></label>' +
        '<input type="range" id="eff-intensity" min="20" max="150" step="5" value="100">' +
        '<label style="margin-top:6px"><input type="checkbox" id="cb-lava" checked> Lava-Fontänen</label>' +
        '<label style="margin-top:4px"><input type="checkbox" id="cb-ash" checked> Aschewolke</label>' +
        '<label style="margin-top:4px"><input type="checkbox" id="cb-chamber" checked> Magma-Kammer</label>' +
        '<div class="btn-row" style="margin-top:6px"><button class="btn" id="btn-erupt">Eruption auslösen</button></div>' +
        '<div id="volcano-info" class="hint" style="margin-top:6px">Vulkan wählen, dann Eruption auslösen.</div>';
      uiRoot.appendChild(ctl);
      panel.appendChild(uiRoot);

      var cb = ctl.querySelector('#cb-volcanoes');
      var sel = ctl.querySelector('#select-volcano');
      var wind = ctl.querySelector('#vwind');
      var windVal = ctl.querySelector('#v-vwind');
      var selScen = ctl.querySelector('#select-volc-scenario');
      var btn = ctl.querySelector('#btn-erupt');
      var info = ctl.querySelector('#volcano-info');
      // Stage 8: Effekt-Steuerungen
      var effSlider = ctl.querySelector('#eff-intensity');
      var effVal = ctl.querySelector('#v-eff');
      var cbLava = ctl.querySelector('#cb-lava');
      var cbAsh = ctl.querySelector('#cb-ash');
      var cbChamber = ctl.querySelector('#cb-chamber');

      cb.addEventListener('change', function () { setShow(cb.checked); });
      sel.addEventListener('change', function () { select(sel.value); updateInfo(); });
      wind.addEventListener('input', function () { setWind(wind.value); windVal.textContent = wind.value + ' m/s'; updateInfo(); });
      effSlider.addEventListener('input', function () { effVal.textContent = effSlider.value + '%'; setEffectIntensity(effSlider.value / 100); });
      cbLava.addEventListener('change', function () { setLavaVisible(cbLava.checked); });
      cbAsh.addEventListener('change', function () { setAshVisible(cbAsh.checked); });
      cbChamber.addEventListener('change', function () { setChamberVisible(cbChamber.checked); });
      btn.addEventListener('click', function () {
        if (!selected) { info.textContent = 'Bitte zuerst einen Vulkan wählen.'; return; }
        var v = byId(selected);
        var scenName = (selScen && selScen.value) || '';
        var fill = chamberFill(v, 200); // ~200 Jahre Nachfüllung als Szenario
        // Stage 8: Magma-Kammer anzeigen (glühen, pulsieren)
        showMagmaChamber(v, fill);
        // Szenario gewählt -> choreografierte Eruption (Kamera-Annäherung
        // via Director, Fissuren; VEI intern aus dem Szenario); sonst klassisch.
        var e = null;
        if (scenName && choreographedEruption) e = choreographedEruption(selected, scenName);
        if (!e) e = triggerEruption(selected);
        var r = erupt(v, e && e.vei ? Math.max(fill, e.vei / 5) : Math.max(fill, 0.4));
        info.innerHTML = '<b>' + v.name + '</b><br>VEI ' + r.vei.toFixed(1) + ' · ' + r.type +
          '<br>Säule ~' + r.columnKm.toFixed(1) + ' km · Asche ~' + Math.round(r.ashKm * (1 + windMs / 10)) + ' km Radius' +
          '<br>Kammer: ' + Math.round(fill * 100) + '% · Auswurf ' + r.vebKm3.toFixed(1) + ' km³' +
          (e ? '' : ' (Visualisierung ohne Scene)');
      });

      function updateInfo() {
        if (!selected) { info.textContent = 'Vulkan wählen, dann Eruption auslösen.'; return; }
        var v = byId(selected);
        var r = erupt(v, chamberFill(v, 200));
        info.innerHTML = '<b>' + v.name + '</b> · SiO₂ ' + Math.round(v.sio2 * 100) + '%' +
          '<br>Viskosität ~' + viscosityFromSiO2(v.sio2).toExponential(1) + ' Pa·s' +
          '<br>Kammer ' + v.chamberKm3 + ' km³ · Nachschub ' + v.rechargeKm3yr + ' km³/Jahr' +
          '<br>Eruptionsindex ' + r.index.toFixed(2);
      }
    }

    // --- Phase E: dispose() (Ressourcen freigeben, Re-Init ohne Duplikate) ---
    var disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      try {
        if (typeof global.cancelAnimationFrame !== 'undefined' && tickRaf) global.cancelAnimationFrame(tickRaf);
      } catch (e) {}
      tickRaf = 0;
      /* Engine-Handle abmelden (Etappe 9): kein Tick nach dispose. */
      if (global.CineEngine && ceHandle) {
        try { global.CineEngine.stop(ceHandle); } catch (e2) {}
        ceHandle = 0;
      }
      for (var ei = activeEruptions.length - 1; ei >= 0; ei--) {
        var e = activeEruptions[ei];
        if (e.lava) { if (e.lava.parent) e.lava.parent.remove(e.lava); if (e.lava.geometry) e.lava.geometry.dispose(); if (e.lava.material) e.lava.material.dispose(); }
        if (e.ash) { if (e.ash.parent) e.ash.parent.remove(e.ash); if (e.ash.geometry) e.ash.geometry.dispose(); if (e.ash.material) e.ash.material.dispose(); }
        if (e.glow) { if (e.glow.parent) e.glow.parent.remove(e.glow); if (e.glow.geometry) e.glow.geometry.dispose(); if (e.glow.material) e.glow.material.dispose(); }
      }
      activeEruptions.length = 0;
      /* VFX-3: Engine-Effekte vollständig abbauen (despawn + Engine-Dispose).
         Re-Init: neue createEarthVolcano() erzeugt eine frische Engine. */
      if (vfx) {
        for (var vfi = 0; vfi < vfxEffects.length; vfi++) {
          try { vfx.despawn(vfxEffects[vfi].eff); } catch (eVd) {}
        }
        vfxEffects.length = 0;
        try { vfx.dispose(); } catch (eVx) {}
        vfx = null;
      }
      // Stage 8: Magma-Kammer freigeben
      hideMagmaChamber();
      Object.keys(markers).forEach(function (key) {
        var m = markers[key];
        if (m.ring) { if (m.ring.geometry) m.ring.geometry.dispose(); if (m.ring.material) m.ring.material.dispose(); if (m.ring.parent) m.ring.parent.remove(m.ring); }
        if (m.cone) { if (m.cone.geometry) m.cone.geometry.dispose(); if (m.cone.material) m.cone.material.dispose(); if (m.cone.parent) m.cone.parent.remove(m.cone); }
      });
      if (group) {
        group.traverse(function (o) {
          if (o.geometry && o.geometry.dispose) o.geometry.dispose();
          var mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
          for (var q = 0; q < mats.length; q++) { if (mats[q].map) mats[q].map.dispose(); mats[q].dispose(); }
        });
        if (group.parent) group.parent.remove(group);
      }
      if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
      selected = null;
    }

    // --- Test-Hook ----------------------------------------------------------
    var api = {
      group: group,
      markers: markers,
      triggerEruption: triggerEruption,
      choreographedEruption: choreographedEruption,
      eruptionScenarios: ERUPTION_SCENARIOS,
      activeEruptions: activeEruptions,
      setShow: setShow,
      setWind: setWind,
      select: select,
      // Stage 8: Effekt-Steuerung + Magma-Kammer (Test-Hooks)
      setEffectIntensity: setEffectIntensity,
      setLavaVisible: setLavaVisible,
      setAshVisible: setAshVisible,
      setChamberVisible: setChamberVisible,
      showMagmaChamber: showMagmaChamber,
      hideMagmaChamber: hideMagmaChamber,
      getEffectIntensity: function () { return effectIntensity; },
      // VFX-3 Test-Hook: zentrale VFX-Engine-Instanz (null, falls nicht geladen)
      getVfx: function () { return vfx; },
      dispose: dispose,
      isDisposed: function () { return disposed; },
      isReady: !!(group.parent)
    };
    global.__volcano = api;

    /* --- Event-Bus-Anschluss (Etappe 12) -----------------------------------
       Externe Choreografie auslösen: CineEngine.emit('volcano:erupt',
       { id:'fuji', vei:4 }) — ohne Engine nur Partikel, mit Director-Camera
       zusätzlich choreographedEruption(). Bus.on liefert eine Unsubscribe-
       Closure (kein off(evt,handle)); beim dispose aufrufen. */
    var cineBusOff = null;
    if (global.CineEngine && global.CineEngine.on) {
      try {
        cineBusOff = global.CineEngine.on('volcano:erupt', function (p) {
          if (disposed || !p || !p.id) return;
          var vei = (typeof p.vei === 'number') ? p.vei : null;
          var scen = p.scenario || (vei !== null ? (
            vei <= 2 ? 'quiet' : vei <= 3 ? 'stromboli' : vei <= 5 ? 'plinian' : 'catastrophic') : null);
          if (p.choreo && scen) choreographedEruption(p.id, scen);
          else triggerEruption(p.id, vei);
        });
      } catch (eBus) { cineBusOff = null; }
    }
    var disposeWithBus = function () {
      if (cineBusOff) {
        try { cineBusOff(); } catch (eOff) {}
        cineBusOff = null;
      }
      dispose();
    };
    api.dispose = disposeWithBus;

    return api;
  }

  // Initialisierung: bevorzugt über __earthSceneReady (explizite Readiness),
  // mit Duplikat-Schutz.
  function guardedInit() {
    if (global.__moduleInit && global.__moduleInit.volcano) return;
    if (global.__moduleInit) global.__moduleInit.volcano = true;
    // Zentrale API: registerModule('volcano', init, dispose) — Init genau 1×.
    var es = global.__earthScene;
    if (es && es.registerModule && typeof THREE !== 'undefined') {
      try { es.registerModule('volcano', function () { initVisuals(); }, dispose); return; }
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