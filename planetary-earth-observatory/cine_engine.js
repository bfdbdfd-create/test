/* =============================================================================
   PLANETARY EARTH OBSERVATORY — Cinematic Animation Engine (Etappe 9)
   -----------------------------------------------------------------------------
   Zentrale Animations-Architektur fuer alle Module. KEIN Modul startet eigene
   requestAnimationFrame-Schleufen; alle Animationen laufen ueber:

     var CE = window.CineEngine;
     CE.start(function tick(dt, time){ ... });   // eigene Animation registrieren
     CE.stop(handle);                            // wieder abmelden (Pflicht!)
     CE.emit('quake:new', {...});                // Event-Bus (synchronisiert Module)
     CE.on('quake:new', handler);                // -> liefert unsubscribeFn
     CE.tween(800, k => ..., easeOutCubic).then(...);   // Einmal-Sequenzen
     CE.seq([[0,fn],[800,fn]])                   // Timeline-Sequenz in ms

   Design-Regeln (Art Direction Etappe 9):
   - Delta-Time-basiert (RAF dt, gedeckelt), Geschwindigkeitsregler CE.speed
   - Globale Simulationszeit CE.time (pausierbar, skaliert)
   - Leichter, koennen Module Animationen ein-/ausschalten (CE.modules map)
   - Vollstaiger Cleanup: dispose() meldet alle Handles/Events ab
   - Kein GSAP: minimale Eigeneased-Implementierung, keine neue Abhaengigkeit
   - Post-FX: Quality-Presets steuern Renderer-Parameter; Bloom/Composer
     sind ein vorbereiteter Anker (setupPostFX), aktuell ohne EffectComposer,
     damit die App ohne zusaetzliche three-Dateien laueft.

   THREE ist optional (nur fuer Vector3/Quaternions in CameraDirector-Helfern).
   Die Engine selbst ist THREE-frei testbar (node).
============================================================================= */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------ Easing ----- */
  var Ease = {
    /* Utility-Helfer sind auch am Ease-Objet exponiert (Test-Konvention) */
    clamp01: function (t) { return t < 0 ? 0 : t > 1 ? 1 : t; },
    linear:      function (t) { return t; },
    inQuad:      function (t) { return t * t; },
    outQuad:     function (t) { return t * (2 - t); },
    inOutQuad:   function (t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; },
    inCubic:     function (t) { return t * t * t; },
    outCubic:    function (t) { var u = t - 1; return u * u * u + 1; },
    inOutCubic:  function (t) { return t < 0.5 ? 4 * t * t * t : 1 + Math.pow(-2 * t + 2, 3) / 2; },
    outQuart:    function (t) { var u = t - 1; return 1 - u * u * u * u; },
    inOutSine:   function (t) { return -(Math.cos(Math.PI * t) - 1) / 2; },
    /* Alias (Test-/API-Konvention) */
    inOutQuadSine: function (t) { return -(Math.cos(Math.PI * t) - 1) / 2; },
    outSine:     function (t) { return Math.sin(t * Math.PI / 2); },
    outExpo:     function (t) { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); },
    /* Kinematische "Camera-Punch"-Kurve: schnell raus, sanft landung */
    outCine:     function (t) { return t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 3) * (1 - 0.15 * Math.sin(t * Math.PI)); },
    /* sanfter Pulsauf- und -abbau fuer Glow-Effekte */
    pulse:       function (t) { return Math.sin(t * Math.PI); },
    smoothstep:    function (a, b, t) { var x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); },
    /* gedämpfte Schwingung (Seismic/Wellen) */
    damped:      function (t, damp) { var d = damp || 4.0; return Math.exp(-d * t) * Math.cos(t * Math.PI * 6); }
  };

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function smoothstep(a, b, t) { var x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); }

  /* --------------------------------------------------------- Event-Bus ---- */
  function createBus() {
    var listeners = {};
    return {
      on: function (evt, fn) {
        (listeners[evt] = listeners[evt] || []).push(fn);
        return function off() { // unsubscribe
          var arr = listeners[evt];
          if (!arr) return false;
          var i = arr.indexOf(fn);
          if (i >= 0) arr.splice(i, 1);
          return true;
        };
      },
      emit: function (evt, payload) {
        var arr = listeners[evt];
        if (!arr || !arr.length) return 0;
        var copy = arr.slice(0); // Listener duerfen sich whaehndem Emit abmelden
        for (var i = 0; i < copy.length; i++) {
          try { copy[i](payload || {}, evt); }
          catch (err) { if (global.console) console.warn('[CineEngine] listener "' + evt + '"', err); }
        }
        return copy.length;
      },
      count: function (evt) { return (listeners[evt] || []).length; },
      clear: function () { listeners = {}; }
    };
  }

  /* ------------------------------------------------------------ Engine ---- */
  function createEngine(opts) {
    opts = opts || {};
    var bus = createBus();
    var anims = [];          // { fn, id, module }
    var animSeq = 1;
    var busOn = bus.on;

    var engine = {
      /* ---- Zustand ---- */
      speed: 1.0,            // globaler Animationsgeschwindigkeitsregler
      paused: false,
      time: 0,               // globale (skalierte, pausierte) Animationszeit [s]
      rawTime: 0,            // unskalierte Laufzeit [s]
      dt: 0,                 // letzter skaliert Frame-Schritt [s]
      frame: 0,
      modules: {},           // { name: {enabled, speed} } — Modul-Lokale Kontrolle

      /* ---- Sub-APIs ---- */
      Ease: Ease,
      lerp: lerp,
      clamp01: clamp01,
      smoothstep: smoothstep,

      /* ---- Animationen registrieren/abmelden ---- */
      start: function (fn, moduleName) {
        if (typeof fn !== 'function') return 0;
        var id = animSeq++;
        anims.push({ fn: fn, id: id, module: moduleName || null, enabled: true });
        return id;
      },
      stop: function (id) {
        for (var i = anims.length - 1; i >= 0; i--) {
          if (anims[i].id === id) { anims.splice(i, 1); return true; }
        }
        return false;
      },
      stopModule: function (name) {
        var n = 0;
        for (var i = anims.length - 1; i >= 0; i--) {
          if (anims[i].module === name) { anims.splice(i, 1); n++; }
        }
        return n;
      },

      /* ---- Modulkontrolle (ein-/ausschalten, lokal skalieren) ---- */
      setModuleEnabled: function (name, on) {
        var m = engine.modules[name] || (engine.modules[name] = { enabled: true, speed: 1.0 });
        m.enabled = !!on;
        for (var i = 0; i < anims.length; i++) if (anims[i].module === name) anims[i].enabled = !!on;
      },
      setModuleSpeed: function (name, s) {
        var m = engine.modules[name] || (engine.modules[name] = { enabled: true, speed: 1.0 });
        m.speed = Math.max(0, s || 1);
      },

      /* ---- Events ---- */
      on: function (evt, fn) { return busOn(evt, fn); },
      emit: function (evt, payload) { return bus.emit(evt, payload); },

      /* ---- Tween: Einmal-Animation ueber ms mit Easing.
         onDone (optional) wird SYNCHRON im letzten Frame gerufen — wichtig
         fuer Sequenz-Weiterverfolgung ohne Microtask-Verzoegerung. ---- */
      tween: function (durationMs, apply, easeName, onDone) {
        var ease = typeof easeName === 'function' ? easeName : (Ease[easeName] || Ease.inOutCubic);
        var dur = Math.max(1, durationMs) / 1000; // in Sekunden (skaliert mit speed)
        var t = 0;
        return new Promise(function (resolve) {
          var handle = engine.start(function (dt) {
            t += dt;
            var k = ease(clamp01(t / dur));
            try { apply(k, t / dur); } catch (err) { engine.stop(handle); throw err; }
            if (t >= dur) {
              engine.stop(handle);
              if (onDone) { try { onDone(k); } catch (e2) { if (global.console) console.warn('[CineEngine] tween.onDone', e2); } }
              resolve(k);
            }
          });
        });
      },

      /* ---- Timeline-Sequenz: [[offsetMs, fn], ...] ----
         Schritt = [startMs, fn(elapsedMs, totalMs)] mit absoluten Startzeiten
         in Millisekunden (Skala: globale Animationszeit). Laeuft im zentralen
         Frame-System (pausierbar, von engine.speed skaliert). Ruegabe:
         { stop() }Handle — idempotent. */
      seq: function (steps) {
        var segs = (steps || []).map(function (s) {
          var at = Array.isArray(s) && typeof s[0] === 'number' ? s[0] : 0;
          var fn = Array.isArray(s) ? (typeof s[1] === 'function' ? s[1] : null) : (typeof s === 'function' ? s : null);
          return { at: at, fn: fn, done: false };
        });
        var totalMs = 0;
        segs.forEach(function (sg) { totalMs = Math.max(totalMs, sg.at); });
        totalMs += 1; // Ende-Schwelle
        var t = 0;               // verstrichene Sequenzzeit [s]
        var handle = 0;
        var stopped = false;
        var self = {
          stop: function () {
            if (stopped) return;
            stopped = true;
            if (handle) { engine.stop(handle); handle = 0; }
          }
        };
        handle = engine.start(function (dt) {
          if (stopped) return;
          t += dt * 1000; // in ms
          for (var i = 0; i < segs.length; i++) {
            var sg = segs[i];
            if (!sg.done && t >= sg.at) {
              sg.done = true;
              if (sg.fn) { try { sg.fn(t, totalMs); } catch (err) { if (global.console) console.warn('[CineEngine] seq', err); } }
            }
          }
          if (t >= totalMs) self.stop();
        });
        return self;
      },

      /* ---- Fortschritts-RAF-Schleife (von main.js getrieben oder intern) ---- */
      step: function (rawDt) {
        var rdt = Math.min(0.1, Math.max(0, rawDt || 0));
        engine.rawTime += rdt;
        engine.frame++;
        if (engine.paused) { engine.dt = 0; return; }
        var dt = rdt * engine.speed;
        engine.dt = dt;
        engine.time += dt;
        var list = anims.slice(0);
        for (var i = 0; i < list.length; i++) {
          var a = list[i];
          /* Modul-Flag wird bei JEDEM Frame neu geprueft: setModuleEnabled
             wirkt sofort, auch fuer Animationen, die nach dem Togglen
             registriert wurden. */
          if (a.module) {
            var mm = engine.modules[a.module];
            if (mm && mm.enabled === false) continue;
          }
          if (!a.enabled) continue;
          if (a.module) {
            var m = engine.modules[a.module];
            if (m && m.speed !== 1) { try { a.fn(dt * m.speed, engine.time); continue; } catch (e1) { if (global.console) console.warn('[CineEngine] anim', e1); continue; } }
          }
          try { a.fn(dt, engine.time); }
          catch (err) {
            if (global.console) console.warn('[CineEngine] anim #' + a.id + ' entfernt:', err);
            /* Nur entfernen, wenn die ANIMATION selbst wirft (nicht der
               Module-Lookup); Snapshots koennten sonst veraltete Eintraege
               erneut ausfuehren. */
            var idx = -1;
            for (var j = 0; j < anims.length; j++) { if (anims[j].id === a.id) { idx = j; break; } }
            if (idx >= 0) anims.splice(idx, 1);
          }
        }
      },

      /* ---- Pausierung ---- */
      pause: function () { engine.paused = true; bus.emit('engine:pause'); },
      resume: function () { engine.paused = false; bus.emit('engine:resume'); },
      setSpeed: function (s) { engine.speed = Math.max(0, s || 1); bus.emit('engine:speed', { speed: engine.speed }); },

      /* ---- Vollstaendiger Cleanup ---- */
      dispose: function () {
        anims.length = 0;
        bus.clear();
        engine.modules = {};
        engine.paused = true;
      },

      /* ---- Debug/Tests ---- */
      _debug: { animCount: function () { return anims.length; } }
    };

    return engine;
  }

  /* ------------------------------------------------- Quality Presets ------- */
  var QUALITY = {
    ultra:      { label: 'Cinematic Ultra',   scale: 2.0,  bloom: 1.0,  clouds: 2, particles: 1.0, stars: 8000, shadowDetail: 1.0 },
    high:       { label: 'High',              scale: 1.5,  bloom: 0.8,  clouds: 2, particles: 0.75, stars: 6000, shadowDetail: 0.8 },
    balanced:   { label: 'Balanced',          scale: 1.0,  bloom: 0.6,  clouds: 1, particles: 0.5,  stars: 5000, shadowDetail: 0.6 },
    scientific: { label: 'Scientific Perf.',  scale: 0.75, bloom: 0.0,  clouds: 1, particles: 0.3,  stars: 3500, shadowDetail: 0.4 }
  };

  /* ------------------------------------------------- Camera Director ------- */
  /* Choreografiert camera.position/target ueber Bogeneinheiten (lat/lon/alt)
     mit Easing; underbrechbar bei Nutzereingabe. THREE optional. */
  function createCameraDirector(engine, camera, controls, opts) {
    opts = opts || {};
    /* Duck-typing: THREE ist optional. Ohne THREE erzeugt der Director
       minimale Vektor-Objekte mit den genutzten Methoden (kompatibel zu
       THREE.Vector3 und zu Test-Fakes). */
    function hasVecOps(v) {
      return v && typeof v.clone === 'function' && typeof v.copy === 'function' &&
             typeof v.lerp === 'function' && typeof v.normalize === 'function';
    }
    function mkVec(x, y, z) {
      if (typeof THREE !== 'undefined' && THREE.Vector3) return new THREE.Vector3(x, y, z);
      return {
        x: x, y: y, z: z,
        clone: function () { return mkVec(this.x, this.y, this.z); },
        set: function (x2, y2, z2) { this.x = x2; this.y = y2; this.z = z2; return this; },
        copy: function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
        add: function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; },
        multiplyScalar: function (s) { this.x *= s; this.y *= s; this.z *= s; return this; },
        lerp: function (v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; },
        length: function () { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); },
        lengthSq: function () { return this.x * this.x + this.y * this.y + this.z * this.z; },
        distanceTo: function (v) { var dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); },
        normalize: function () { var L = this.length() || 1; this.x /= L; this.y /= L; this.z /= L; return this; }
      };
    }
    var R = opts.earthRadius || 1.0;
    var active = false;
    var cineMode = false;
    var interruptible = opts.interruptible !== false;
    var moveHandle = 0;
    var seqHandle = null;

    function latLonToVec(latDeg, lonDeg, radius) {
      var la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
      return mkVec(
        Math.cos(la) * Math.cos(lo) * radius,
        Math.sin(la) * radius,
        Math.cos(la) * Math.sin(lo) * radius);
    }

    var director = {
      /* Kamera zu Ziel-Bereich flyen: pos = lat/lon + hoehe ueber der
         Oberfläche, target = Earthmittelpunkt oder explizites Ziel. */
      flyTo: function (latDeg, lonDeg, alt, durationMs, easeName, onDone) {
        if (!camera || !hasVecOps(camera.position)) {
          if (onDone) Promise.resolve().then(onDone);
          return Promise.resolve(false);
        }
        if (moveHandle) engine.stop(moveHandle);
        var p0 = camera.position.clone();
        var p1 = latLonToVec(latDeg, lonDeg, R + (alt === undefined ? 2.2 : alt));
        /* V8.4: sauberer sphärischer Zwischenbogen — Richtung aus der
           Winkelhalbierenden, Radius aus Mittelradius plus Winkelaufschlag,
           damit die Kamera die Erdoberfläche garantiert nicht schneidet. */
        var r0 = p0.length() || 1e-4, r1 = p1.length() || 1e-4;
        var cosA = (p0.x * p1.x + p0.y * p1.y + p0.z * p1.z) / (r0 * r1);
        cosA = Math.max(-1, Math.min(1, cosA));
        var ang = Math.acos(cosA);
        var mid = p0.clone().multiplyScalar(1 / r0).add(p1.clone().multiplyScalar(1 / r1));
        if (mid.lengthSq() < 1e-9) mid.copy(p1).multiplyScalar(1 / r1);
        mid.normalize();
        var bulge = Math.min(0.9, ang * 0.35);
        var rMid = Math.max((r0 + r1) * 0.5 * (1 + bulge), R + 0.35);
        mid.multiplyScalar(rMid);
        /* V8.4: weicher Look-Target-Übergang statt hartem Center-Snap —
           target flygt von der aktuellen Position sanft zum Planetzentrum,
           damit der Bildausschnitt beim Anflug nicht springt. */
        var t0 = (controls && controls.target && controls.target.clone) ? controls.target.clone() : null;
        var ease = typeof easeName === 'function' ? easeName : (Ease.inOutCubic);
        active = true;
        busEmit('director:move', { active: true });
        return engine.tween(durationMs || 2200, function (k) {
          // Quadratische Bezier p0 -> mid -> p1
          var a = p0.clone().lerp(mid, k);
          var b = mid.clone().lerp(p1, k);
          camera.position.copy(a.lerp(b, k));
          if (controls && controls.target && typeof controls.target.set === 'function') {
            if (t0) {
              controls.target.set(t0.x * (1 - k), t0.y * (1 - k), t0.z * (1 - k));
            } else {
              controls.target.set(0, 0, 0); // Ziel bleibt Planetzentrum (stabil)
            }
          }
          if (k >= 1) {
            active = false;
            moveHandle = 0;
            busEmit('director:move', { active: false });
          }
        }, ease, onDone).then(function () { return true; });
      },

      /* Nahansicht: Ziel + Kamera offset entlang Oberflaechennormal */
      approach: function (latDeg, lonDeg, alt, durationMs) {
        return director.flyTo(latDeg, lonDeg, alt, durationMs, Ease.outCine);
      },

      orbitShot: function (latDeg, radius, durationMs, revolutions) {
        if (!camera || !hasVecOps(camera.position)) return Promise.resolve(false);
        if (moveHandle) engine.stop(moveHandle);
        revolutions = revolutions || 0.35;
        var startLon = 0; // Startphase relativ zu aktueller Kamera-Position
        if (camera.position.lengthSq() > 1e-6) {
          startLon = Math.atan2(camera.position.z, camera.position.x) * 180 / Math.PI;
        }
        var la = latDeg * Math.PI / 180;
        active = true;
        busEmit('director:move', { active: true });
        return engine.tween(durationMs || 8000, function (k) {
          var lon = (startLon + k * revolutions * 360) * Math.PI / 180;
          camera.position.set(
            Math.cos(la) * Math.cos(lon) * radius,
            Math.sin(la) * radius,
            Math.cos(la) * Math.sin(lon) * radius);
          if (k >= 1) { active = false; busEmit('director:move', { active: false }); }
        }, Ease.inOutSine);
      },

      /* CINEMATIC MODE: vorkonfigurierte Szenenabfolge; jede Szene ist ein
       Step mit eigener Dauer; unterbrechbar via stopCinematic() bei JEDEM
       Frame (Nutzereingabe ruft director.interrupt() auf). */
      startCinematic: function (scenes) {
        if (director.busy()) return false;
        cineMode = true;
        busEmit('cinematic:start');
        var idx = 0;
        var cancelled = false;
        var finished = false;
        function next() {
          if (cancelled || finished) return;
          if (!cineMode) return finish(false);
          if (idx >= scenes.length) return finish(true);
          var sc = scenes[idx++];
          if (typeof sc.run === 'function') {
            var r = null;
            try { r = sc.run(director, engine, next); }
            catch (err) { if (global.console) console.warn('[CineEngine] cine scene', err); }
            /* Laeuft die Szene nicht selbst ueber next weiter,
               springe nach durationMs (falls angegeben) weiter. */
            if (!r && sc.durationMs) engine.tween(sc.durationMs, function () {}, Ease.linear, next);
          } else {
            /* Deklarative Szene: {lat,lon,alt,durationMs,holdMs?,pre?,ease?} */
            if (sc.pre) { try { sc.pre(director); } catch (e2) { if (global.console) console.warn(e2); } }
            director.flyTo(sc.lat, sc.lon, sc.alt, sc.durationMs || 3000, sc.ease, function () {
              engine.tween(sc.holdMs || 1500, function () {}, Ease.linear, next);
            });
          }
        }
        function finish(complete) {
          if (finished) return;
          finished = true;
          cineMode = false;
          busEmit('cinematic:end', { complete: !!complete, cancelled: cancelled });
        }
        director._cineCancel = function () { cancelled = true; };
        next();
        return true;
      },
      stopCinematic: function () {
        if (!cineMode) return false;
        if (director._cineCancel) director._cineCancel();
        director._cancelMove();
        cineMode = false;
        busEmit('cinematic:stop');
        return true;
      },
      /* Laufende Kamerafahrt abbrechen (von stopCinematic/interrupt genutzt) */
      _cancelMove: function () {
        if (moveHandle) { engine.stop(moveHandle); moveHandle = 0; }
        if (active) { active = false; busEmit('director:move', { active: false }); }
      },
      /* Unterbrechung durch den Nutzer: Kinobetrieb + laufende Kamera-
         Bewegung sofort beenden (OrbitControls uebernimmt wieder). */
      interrupt: function () {
        var was = director.busy();
        director.stopCinematic();
        if (moveHandle) { engine.stop(moveHandle); moveHandle = 0; }
        active = false;
        if (was) busEmit('director:interrupt');
        return was;
      },
      busy: function () { return cineMode || active; },
      isCinematic: function () { return cineMode; },
      latLonToVec: latLonToVec
    };

    /* interne Event-Hooks des Directors */
    var busEmit = function (evt, payload) { engine.emit(evt, payload); };

    return director;
  }

  /* ------------------------------------------------- CINEMATIC showreel ----- */
  /* Vorkonfigurierte Szenenabfolge fuer den Kinomodus (declarative scenes:
     flyTo wird vom Director interpretiert; pre/post sind Optionen fuer
     Moduls-Choreografie ueber den Event-Bus). */
  var CINEMATIC_SCENES = [
    { id: 'intro',   label: 'Blauer Planet',     lat: 12,  lon: 8,    alt: 2.6, durationMs: 4500, holdMs: 800 },
    { id: 'rift',    label: 'Ostafrikanischer Graben', lat: 8, lon: 38, alt: 1.9, durationMs: 4000, holdMs: 600 },
    { id: 'himalaya',label: 'Himalaya-Front',    lat: 28,  lon: 86,   alt: 2.0, durationMs: 4200, holdMs: 600 },
    { id: 'subdukt', label: 'Anden-Subduktion',  lat: -18, lon: -72,  alt: 1.9, durationMs: 4000, holdMs: 600 },
    { id: 'atlantik',label: 'Golfstrom',         lat: 32,  lon: -48,  alt: 1.8, durationMs: 3800, holdMs: 600 },
    { id: 'pazifik', label: 'Ring of Fire',      lat: 14,  lon: 142,  alt: 2.1, durationMs: 4200, holdMs: 800 },
    { id: 'atmo',    label: 'Atem der Atmosphäre',  lat: -6, lon: -12, alt: 2.4, durationMs: 3800, holdMs: 500 },
    { id: 'nacht',   label: 'Nachtlichter',      lat: 45,  lon: 12,   alt: 2.8, durationMs: 5000, holdMs: 900 },
    { id: 'outro',   label: 'Rueckblick',        lat: 20,  lon: 60,   alt: 3.2, durationMs: 4500 }
  ];

  /* ------------------------------------------------- DOCUMENTARY -------- */
  /* Stage 14: Dokumentarische Kamera-Sequenzen mit Erzähler-Untertiteln.
     Struktur je Szene: { id, label, narration (Untertitel), captionMs,
     lat/lon/alt/durationMs/holdMs (deklarative Fahrt) ODER run(director,
     engine, next) für Choreografie; pre/post = Modul-Hooks (Bus-Events). */
  var DOCUMENTARY_SEQUENCES = [
    {
      id: 'blue-planet', label: 'Der blaue Planet',
      narration: 'Von 4,6 Milliarden Jahren liegt unser Planet im All — ein blauer Punkt aus Wasser und Wolken.',
      lat: 10, lon: 20, alt: 3.0, durationMs: 6000, holdMs: 1200, captionMs: 7000,
      pre: function () { engine.emit('documentary:pre', { module: 'global' }); }
    },
    {
      id: 'interior', label: 'Die Welt im Inneren',
      narration: 'Unter unseren Füßen kocht ein Mantle, der die Kontinente trägt — Hunderte Kilometer tief.',
      lat: 20, lon: 40, alt: 2.2, durationMs: 5000, holdMs: 800, captionMs: 7000,
      pre: function () { engine.emit('cutaway:enable', {}); engine.emit('documentary:pre', { module: 'cutaway' }); },
      post: function () { engine.emit('cutaway:disable', {}); }
    },
    {
      id: 'plate-tectonics', label: 'Die wandernde Haut',
      narration: 'Die Lithosphäre bricht in Platten, die Jahr für Milliarde Jahre um den Planeten driften.',
      lat: -10, lon: -30, alt: 2.4, durationMs: 5000, holdMs: 800, captionMs: 7000,
      pre: function () { engine.emit('plates:enable', {}); engine.emit('documentary:pre', { module: 'plates3d' }); },
      post: function () { engine.emit('plates:disable', {}); }
    },
    {
      id: 'ring-of-fire', label: 'Ring of Fire',
      narration: 'Am Pazifik begegnen sich Kontinente und Ozeane — hier entladen sich Vulkane und Beben.',
      lat: 14, lon: 142, alt: 2.0, durationMs: 5500, holdMs: 800, captionMs: 7000,
      pre: function () { engine.emit('documentary:pre', { module: 'quake' }); }
    },
    {
      id: 'volcano', label: 'Feuer aus der Tiefe',
      narration: 'Magma steigt durch Spalten in der Erdkruste — Vulkanismus als Atem der Erde.',
      lat: -8, lon: 115, alt: 1.7, durationMs: 5000, holdMs: 800, captionMs: 7000,
      pre: function () { engine.emit('volcano:enable', {}); engine.emit('documentary:pre', { module: 'volcano' }); },
      post: function () { engine.emit('volcano:disable', {}); }
    },
    {
      id: 'ocean-circulation', label: 'Strömungen des Ozeans',
      narration: 'Der Golfstrom transportiert Wärme quer über den Atlantik und temperiert das Klima Europas.',
      lat: 32, lon: -48, alt: 2.0, durationMs: 5500, holdMs: 800, captionMs: 7000,
      pre: function () { engine.emit('ocean:enable', {}); engine.emit('documentary:pre', { module: 'ocean' }); }
    },
    {
      id: 'storms', label: 'Geburt eines Sturms',
      narration: 'Über 26-Grad-Wasser drehen sich Zyklone zusammen — die stärksten Wettermaschinen des Planeten.',
      lat: 20, lon: -55, alt: 1.8, durationMs: 5000, holdMs: 900, captionMs: 7000,
      pre: function () { engine.emit('weather:enable', {}); engine.emit('weather:spawn-storm', { lat: 20, lon: -55 }); },
      run: function (director, eng, next) {
        /* Erzählt den Lebenszyklus: Sturm spawnen, sich drehen lassen, dann weiter */
        var sw = eng.tween(9000, function (k) { /* Warten: Zyklon lebt */ }, Ease.inOutSine, next);
        return sw;
      }
    },
    {
      id: 'deep-time', label: 'Tiefe Zeit',
      narration: 'Kontinente kommen zusammen und brechen wieder auf — Pangaea war nur eine Episode der Geschichte.',
      lat: 0, lon: 90, alt: 3.2, durationMs: 6000, holdMs: 1000, captionMs: 7000,
      pre: function () { engine.emit('time:enable', {}); engine.emit('time:event-jump', { myr: -200 }); }
    },
    {
      id: 'epilogue', label: 'Rückblick',
      narration: 'Ein einzigartiger Moment: ein Planet, der sich ändert — und Lebewesen, die ihn erleben.',
      lat: 45, lon: 12, alt: 3.4, durationMs: 6500, holdMs: 1500, captionMs: 8000,
      post: function () { engine.emit('documentary:end', {}); }
    }
  ];

  /* Spielt die Dokumentar-Reihe ab; liefert Promises/Events:
     - 'documentary:scene' {id,label,index,total}
     - 'documentary:caption' {id,text,ms}  (für Untertitel-Overlay in main.js)
     - 'documentary:end' {complete}
     Rueckgabe: false wenn bereits beschaftigt, sonst true. */
  function playDocumentary(director, eng, options) {
    options = options || {};
    var seqs = options.sequences || DOCUMENTARY_SEQUENCES;
    if (!director || !director.startCinematic || director.busy()) return false;
    var total = seqs.length;
    var scenes = seqs.map(function (sc, i) {
      var wrap = {
        id: sc.id,
        run: function (d, e, next) {
          /* V6: weicher Uebergang — main.js blendet das Filz-Overlay beim
             Fade-in ein und beim Halte-Ende wieder aus (Cinematic-Cuts). */
          e.emit('documentary:fade', { phase: 'in', id: sc.id });
          e.emit('documentary:scene', { id: sc.id, label: sc.label, index: i, total: total });
          e.emit('documentary:caption', { id: sc.id, text: sc.narration || '', ms: sc.captionMs || 6000 });
          if (typeof sc.run === 'function') return sc.run(d, e, next);
          if (sc.pre) { try { sc.pre(d); } catch (err) { if (global.console) console.warn('[Documentary] pre', err); } }
          d.flyTo(sc.lat, sc.lon, sc.alt, sc.durationMs || 4000, sc.ease, function () {
            e.emit('documentary:fade', { phase: 'out', id: sc.id });
            if (sc.post) { try { sc.post(); } catch (err) { if (global.console) console.warn('[Documentary] post', err); } }
            e.tween(sc.holdMs || 800, function () {}, Ease.linear, next);
          });
          return null;
        }
      };
      return wrap;
    });
    var started = director.startCinematic(scenes);
    if (started) {
      eng.on('cinematic:end', function (payload) {
        eng.emit('documentary:end', { complete: !!(payload && payload.complete) });
      });
    }
    return started;
  }

  /* ------------------------------------------------- Public singleton ------ */
  var engine = createEngine();

  var API = {
    CINEMATIC_SCENES: CINEMATIC_SCENES,
    DOCUMENTARY_SEQUENCES: DOCUMENTARY_SEQUENCES,
    playDocumentary: playDocumentary,
    createEngine: createEngine,
    createBus: createBus,
    createCameraDirector: createCameraDirector,
    Ease: Ease,
    QUALITY: QUALITY,
    lerp: lerp,
    clamp01: clamp01,
    smoothstep: smoothstep,
    /* Alias-Konvention: Utilities auch am Ease-Objet (Test-Konvention) */
    _ease: Ease,
    /* Default-Instanz */
    get instance() { return engine; },
    /* Kurz-Wrapper fuer die Default-Instanz */
    start: function (fn, mod) { return engine.start(fn, mod); },
    stop: function (id) { return engine.stop(id); },
    on: function (evt, fn) { return engine.on(evt, fn); },
    emit: function (evt, payload) { return engine.emit(evt, payload); },
    tween: function (ms, apply, ease, onDone) { return engine.tween(ms, apply, ease, onDone); },
    pause: function () { engine.pause(); },
    resume: function () { engine.resume(); },
    setSpeed: function (s) { engine.setSpeed(s); },
    step: function (dt) { engine.step(dt); },
    time: function () { return engine.time; },
    dispose: function () { engine.dispose(); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  global.CineEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);