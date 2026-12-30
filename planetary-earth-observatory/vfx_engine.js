/* =============================================================================
   PLANETARY EARTH OBSERVATORY — vfx_engine.js
   Zentrale VFX-Integrationsschicht (Stage VFX-2/VFX-3).

   Designprinzipien (siehe _vfx_evaluation.md):
   - Three.js r149 UMD (global THREE), keine Fremd-Laufzeitbibliothek, kein CDN.
   - Scientific-Module (volcano.js …) kontrollieren ZUSTAND/Parameter;
     diese Engine rendert den VISUELLEN Effekt (Emitter, Pool, Lifecycle).
   - KEIN eigener Animationsloop: step(dt) wird vom aufrufenden Modul
     (bzw. main.animate) getaktet — kein doppeltes requestAnimationFrame.
   - Vollständiger Dispose + Re-Init, Qualitätsprofile, Intensitäts-Skala,
     Partikeldichte, Performance-Limiter (harte Obergrenzen pro Provider).

   API (global.__vfxEngine):
     createVfxEngine(THREE)                -> engine
     engine.registerProvider(id, factory) -> Provider-Handle (factory: createVfxProvider)
     engine.spawn('volcanic', opts)        -> Effect | null (Dedup, Budget-Check)
     engine.step(dt, camera)               -> void   (kein eigener Loop!)
     engine.setQualityProfile('eco'|'standard'|'high'|'ultra')
     engine.setIntensity(k01)              -> void
     engine.setVisible(id, bool)           -> void
     engine.count(id) / engine.dispose()   -> void
   ============================================================================= */
(function (root) {
  'use strict';

  /* ---- Qualitätsprofile: Obergrenzen für Partikel/Effekte/Texturen ---- */
  var QUALITY = {
    eco:      { maxParticles: 140,  maxEffects: 2,  smokeRes: 0.5, ember: 0.35 },
    standard: { maxParticles: 320,  maxEffects: 3,  smokeRes: 0.75, ember: 0.6 },
    high:     { maxParticles: 620,  maxEffects: 5,  smokeRes: 1.0,  ember: 1.0 },
    ultra:    { maxParticles: 1000, maxEffects: 8,  smokeRes: 1.0,  ember: 1.0 }
  };

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ---- Prozedur-Texturen (Offline, keine Assets) ---- */
  function radialTexture(THREE, inner, outer) {
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(32, 32, inner, 32, 32, outer);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    var t = new THREE.CanvasTexture(c);
    return t;
  }
  function smokeTexture(THREE) {
    var c = document.createElement('canvas');
    c.width = c.height = 128;
    var g = c.getContext('2d');
    // mehrere weiche, versetzte Kreise -> unregelmäßige Rauchsilhouette
    for (var i = 0; i < 14; i++) {
      var x = 28 + Math.random() * 72, y = 28 + Math.random() * 72, r = 10 + Math.random() * 26;
      var grad = g.createRadialGradient(x, y, 1, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.16)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    return new THREE.CanvasTexture(c);
  }

  /* ------------------------------------------------------------------
     Emitter-Primitive: ein Pool additiver/normaler Sprite-Sprites.
     Partikel = {sprite, vel, life, ttl, grow, spin}
     ------------------------------------------------------------------ */
  function SpritePool(THREE, opts) {
    this.THREE = THREE;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.texture = opts.additive
      ? radialTexture(THREE, 2, 30)
      : smokeTexture(THREE);
    this.pool = [];
    this.active = [];
    this.opts = opts; // {max, additive, size, color, blending, depthWrite}
    for (var i = 0; i < opts.max; i++) {
      var mat = new THREE.SpriteMaterial({
        map: this.texture,
        color: opts.color,
        transparent: true,
        depthWrite: false,
        blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        opacity: 0
      });
      var s = new THREE.Sprite(mat);
      s.visible = false;
      s.userData.p = { vel: new THREE.Vector3(), life: 0, ttl: 0, grow: 0, spin: 0 };
      this.group.add(s);
      this.pool.push(s);
    }
  }
  SpritePool.prototype.emit = function (pos, vel, ttl, size, grow) {
    var s = this.pool.pop();
    if (!s) return null;
    s.visible = true;
    s.position.copy(pos);
    var mat = s.material;
    mat.opacity = 0;
    s.scale.setScalar(size * 0.35);
    var p = s.userData.p;
    p.vel.copy(vel);
    p.life = 0; p.ttl = ttl; p.grow = grow || 0; p.base = size;
    this.active.push(s);
    return s;
  };
  SpritePool.prototype.step = function (dt, wind) {
    for (var i = this.active.length - 1; i >= 0; i--) {
      var s = this.active[i];
      var p = s.userData.p;
      p.life += dt;
      var t = p.life / p.ttl;
      if (t >= 1) {
        s.visible = false;
        this.active.splice(i, 1);
        this.pool.push(s);
        continue;
      }
      // Ballistik + simpler Wind, Auftrieb für Rauch
      p.vel.y += (this.opts.additive ? -2.2 : 0.55) * dt;
      p.vel.addScaledVector(wind || ZERO_V3, dt);
      s.position.addScaledVector(p.vel, dt);
      s.scale.setScalar(p.base * (1 + p.grow * t));
      // Rauch: erst aufblenden, dann ausblenden; Lava: schnell rein, langsam raus
      var o = this.opts.additive
        ? (t < 0.12 ? t / 0.12 : Math.pow(1 - t, 0.6))
        : (t < 0.2 ? t / 0.2 : Math.pow(1 - t, 1.4));
      s.material.opacity = clamp01(o) * (this.opts.maxOpacity || 1);
    }
  };
  SpritePool.prototype.clear = function () {
    while (this.active.length) {
      var s = this.active.pop();
      s.visible = false;
      this.pool.push(s);
    }
    this.group.visible = false;
  };
  SpritePool.prototype.dispose = function () {
    this.clear();
    for (var i = 0; i < this.pool.length; i++) {
      this.pool[i].material.dispose();
    }
    this.texture.dispose();
    this.pool.length = 0;
    if (this.group.parent) this.group.parent.remove(this.group);
  };
  SpritePool.prototype.setDensity = function (k) {
    // Dichte-Skalierung über Opazität-Faktor (pool bleibt intakt -> kein Realloc)
    this.opts.density = clamp01(k);
  };
  var ZERO_V3 = { x: 0, y: 0, z: 0, addScaledVector: function () {} };

  /* ------------------------------------------------------------------
     Vulkanischer Ausbruch — der referenzierte PoC (Stage VFX-2).
     Schichten (bewusst scientific-nah, KEINE physikalisch exakte
     Eruptionssimulation — siehe Abschlussbericht):
       1) Lava-Bombe: additive Funken, Ballistik mit Erdanziehung
       2) Glut/Ember: kleine additive Sprites, langsamere Aufwinde
       3) Feuerglut am Krater: pulsierende additiver Kern
       4) Aschensäule: normale, wachsende Rauch-Sprites mit Auftrieb
     `origin` = Weltposition Krater (auf der Erdoberfläche), `normal`
     = Oberflächennormal-Richtung (Vulkan hängt an der Kugel, nicht
     über ihr schwebend).
     ------------------------------------------------------------------ */
  function createVolcanicProvider(THREE, engine) {
    var q = engine.quality;
    var capLava = Math.max(24, Math.round(q.maxParticles * 0.30));
    var capEmber = Math.max(16, Math.round(q.maxParticles * 0.22));
    var capSmoke = Math.max(18, Math.round(q.maxParticles * 0.48));

    var lava = new SpritePool(THREE, { max: capLava, additive: true, color: 0xff7a26, maxOpacity: 1 });
    var ember = new SpritePool(THREE, { max: capEmber, additive: true, color: 0xffc46b, maxOpacity: 0.85 });
    var smoke = new SpritePool(THREE, { max: capSmoke, additive: false, color: 0x9a8f88, maxOpacity: 0.55 });
    var core = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture(THREE, 2, 30), color: 0xff5a1a,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0
    }));
    core.visible = false;

    var group = new THREE.Group();
    group.add(lava.group); group.add(ember.group); group.add(smoke.group); group.add(core);

    return {
      group: group,
      // opts: {origin:Vec3, normal:Vec3, radiusKm, vei, scale}
      start: function (opts) {
        this.origin = opts.origin.clone();
        this.normal = opts.normal.clone().normalize();
        this.scale = opts.scale || 1;
        this.vei = Math.max(0, Math.min(8, opts.vei || 3));
        this.t = 0;
        this.duration = 14 + this.vei * 3;
        this.accLava = 0; this.accEmber = 0; this.accSmoke = 0;
        core.position.copy(this.origin);
        core.scale.setScalar(0.6 * this.scale);
        core.visible = true;
        group.visible = true;
        lava.group.visible = true; ember.group.visible = true; smoke.group.visible = true;
      },
      step: function (dt, intensity) {
        if (!this.origin) return false;
        this.t += dt;
        var k = clamp01(intensity != null ? intensity : 1) * engine.intensityScale;
        // Phasenkurve: Aufbau (0-15%), Plateau, Abklang (ab 70%)
        var ph = this.t / this.duration;
        var env = ph < 0.15 ? ph / 0.15 : (ph < 0.7 ? 1 : Math.pow(1 - (ph - 0.7) / 0.3, 1.5));
        env *= k;
        var up = this.normal;
        // Emissionsraten VEI-skaliert
        this.accLava += dt * (4 + this.vei * 3) * env;
        this.accEmber += dt * (6 + this.vei * 2) * env;
        this.accSmoke += dt * (3 + this.vei * 2.2) * env;
        var tmp = _v1;
        while (this.accLava >= 1) {
          this.accLava -= 1;
          // Lava-Bombe: kegelförmige Streuung um Normal, VEI => Startgeschw.
          tmp.copy(up).multiplyScalar(1.4 + this.vei * 0.28);
          tmp.x += (Math.random() - 0.5) * 0.5; tmp.y += (Math.random() - 0.5) * 0.5; tmp.z += (Math.random() - 0.5) * 0.5;
          lava.emit(this.origin, tmp, 1.6 + Math.random() * 1.4, (0.10 + Math.random() * 0.12) * this.scale, 0.4);
        }
        while (this.accEmber >= 1) {
          this.accEmber -= 1;
          tmp.copy(up).multiplyScalar(0.5 + Math.random() * 0.8);
          tmp.x += (Math.random() - 0.5) * 0.9; tmp.z += (Math.random() - 0.5) * 0.9;
          ember.emit(this.origin, tmp, 2.2 + Math.random() * 2.0, (0.05 + Math.random() * 0.05) * this.scale, 0.2);
        }
        while (this.accSmoke >= 1) {
          this.accSmoke -= 1;
          tmp.copy(up).multiplyScalar(0.35 + Math.random() * 0.5);
          tmp.x += (Math.random() - 0.5) * 0.35; tmp.z += (Math.random() - 0.5) * 0.35;
          var sp = smoke.emit(this.origin, tmp, 4.5 + Math.random() * 3.5, (0.35 + Math.random() * 0.3) * this.scale, 3.2);
          if (sp) sp.material.rotation = Math.random() * Math.PI * 2;
        }
        // pulsierender Kraterkern
        var pulse = 0.75 + 0.25 * Math.sin(this.t * 9.0);
        core.material.opacity = clamp01(env * pulse * 0.9);
        core.scale.setScalar((0.55 + this.vei * 0.06) * pulse * this.scale);
        lava.step(dt); ember.step(dt); smoke.step(dt);
        if (ph >= 1) {
          // Abklang abgeschlossen: Pool leeren, Effekt beenden
          lava.clear(); ember.clear(); smoke.clear();
          core.visible = false; core.material.opacity = 0;
          group.visible = false;
          this.origin = null;
          return false;
        }
        return true;
      },
      isDone: function () { return !this.origin; },
      setVisible: function (v) {
        group.visible = v && !!this.origin;
        if (!v) { lava.clear(); ember.clear(); smoke.clear(); }
      },
      setIntensity: function () { /* wirkt über engine.intensityScale */ },
      setDensity: function (k) {
        lava.setDensity(k); ember.setDensity(k); smoke.setDensity(k);
      },
      dispose: function () {
        lava.dispose(); ember.dispose(); smoke.dispose();
        core.material.dispose();
        // Kinder-Gruppen explizit lösen (pool.dispose entfernt nur die
        // inneren Sprite-Gruppen aus POOL-gruppen; outer group kann von
        // scene/parent halten, wenn add() sie earlier umbinat).
        if (group.parent) group.parent.remove(group);
        var kids = group.children.slice();
        for (var k = 0; k < kids.length; k++) {
          if (kids[k].parent) kids[k].parent.remove(kids[k]);
        }
        this.origin = null;
      }
    };
  }
  var _v1 = null; // wird lazily mit THREE.Vector3 gefüllt (engine-seitig)

  /* ------------------------------------------------------------------
     Engine: Provider-Registry, Budget, Lifecycle
     ------------------------------------------------------------------ */
  function createVfxEngine(THREE) {
    _v1 = new THREE.Vector3();
    var api = {
      providers: {},           // id -> {create, handle}
      effects: [],             // aktive Effekte
      quality: QUALITY.standard,
      qualityName: 'standard',
      intensityScale: 1,
      scene: null
    };

    api.registerProvider = function (id, factory, opts) {
      // opts.dedup (Standard true): ein aktiver Effekt pro Provider.
      // Provider mit dedup:false (z. B. Test-Dummies) dürfen mehrfach spawen.
      api.providers[id] = { factory: factory, dedup: !(opts && opts.dedup === false) };
    };

    api.attach = function (scene) { api.scene = scene; };

    api.spawn = function (id, opts) {
      var p = api.providers[id];
      if (!p) { console.warn('[vfx] unbekannter Provider:', id); return null; }
      // Dedup: pro Provider maximal 1 aktiver Effekt (Vulkan-Regel Stage VFX-3),
      // sofern der Provider nicht ausdrücklich dedup:false meldet.
      if (p.dedup && api.count(id) >= 1) {
        console.warn('[vfx] Effekt ' + id + ' läuft bereits — Spawn verworfen');
        return null;
      }
      if (api.effects.length >= api.quality.maxEffects) {
        console.warn('[vfx] Effekt-Budget erreicht (' + api.quality.maxEffects + ')');
        return null;
      }
      var eff = p.factory(THREE, api);
      if (eff.group) eff.group.isVfxGroup = true; // Markierung für Tests/Lifecycle-Checks
      var rec = { id: id, eff: eff, visible: true };
      eff.start(opts || {});
      if (api.scene) api.scene.add(eff.group);
      api.effects.push(rec);
      eff.setIntensity && eff.setIntensity(api.intensityScale);
      return eff;
    };

    api.count = function (id) {
      var n = 0;
      for (var i = 0; i < api.effects.length; i++) if (api.effects[i].id === id) n++;
      return n;
    };

    /* Gezielter Abbau eines einzelnen Effekts (Module-Dispose-Pfad).
       Löst Effekt + Gruppe aus dem Graph und disposed dessen Ressourcen. */
    api.despawn = function (eff) {
      for (var i = api.effects.length - 1; i >= 0; i--) {
        var rec = api.effects[i];
        if (rec.eff !== eff) continue;
        if (rec.eff.dispose) rec.eff.dispose();
        if (rec.eff.group) {
          if (rec.eff.group.parent) rec.eff.group.parent.remove(rec.eff.group);
          var kids = rec.eff.group.children.slice();
          for (var k = 0; k < kids.length; k++) {
            if (kids[k].parent) kids[k].parent.remove(kids[k]);
          }
        }
        api.effects.splice(i, 1);
        return true;
      }
      return false;
    };

    api.step = function (dt, camera) {
      for (var i = api.effects.length - 1; i >= 0; i--) {
        var rec = api.effects[i];
        var alive = rec.eff.step(dt, api.intensityScale, camera);
        if (alive === false && rec.eff.isDone && rec.eff.isDone()) {
          // Effekt abgeschlossen: aus Registry nehmen UND Gruppe vom Graph
          // lösen. Ein abgeschlossener Effekt darf keine Ressourcen halten
          // (Performance-Anforderung: inaktive Effekte verbrauchen nichts).
          // Ein künftiger Spawn erzeugt über die Factory eine frische Gruppe.
          api.effects.splice(i, 1);
          if (rec.eff.group && rec.eff.group.parent) {
            rec.eff.group.parent.remove(rec.eff.group);
          }
        }
      }
    };

    api.setQualityProfile = function (name) {
      if (!QUALITY[name]) return;
      api.qualityName = name;
      api.quality = QUALITY[name];
    };

    api.setIntensity = function (k) {
      api.intensityScale = clamp01(k);
    };

    api.setVisible = function (id, v) {
      for (var i = 0; i < api.effects.length; i++) {
        if (api.effects[i].id === id) {
          api.effects[i].visible = v;
          api.effects[i].eff.setVisible && api.effects[i].eff.setVisible(v);
        }
      }
    };

    api.dispose = function () {
      for (var i = 0; i < api.effects.length; i++) {
        var rec = api.effects[i];
        if (rec.eff.dispose) rec.eff.dispose();
        // Robuste Lösung: Root-Group explizit vom Parent lösen UND alle
        // Kind-Gruppen rekursiv vom Graph trennen (Schutz vor verschachtelten
        // Provider-Strukturen, z. B. volcano-Subgruppen).
        if (rec.eff.group) {
          if (rec.eff.group.parent) rec.eff.group.parent.remove(rec.eff.group);
          var kids = rec.eff.group.children.slice();
          for (var k = 0; k < kids.length; k++) {
            if (kids[k].parent) kids[k].parent.remove(kids[k]);
          }
        }
      }
      api.effects.length = 0;
      api.providers = {};
    };

    return api;
  }

  /* Export (globales Skript, konsistent zum restlichen Projekt) */
  root.__vfxEngine = {
    createVfxEngine: createVfxEngine,
    createVolcanicProvider: createVolcanicProvider,
    SpritePool: SpritePool,
    QUALITY: QUALITY
  };
})(typeof window !== 'undefined' ? window : globalThis);