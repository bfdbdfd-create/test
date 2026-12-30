/* =========================================================================
   PLANETARY EARTH OBSERVATORY — interaction.js
   STAGE 6 — Zentrale Objekt-Identifikation & Hover-/Click-Interaktion

   Ein einziger, wiederverwendbarer Interaktions-Kern fuer alle Module:
     - Registry: stabile IDs + strukturierte, wissenschaftlich transparente
       Metadaten (Typ, Name, Lat/Lon, Eigenschaften, Quelle, Zeitstempel,
       Qualitaet/Unsicherheit, Klassifikation, Daten-Kategorie).
     - Ein gemeinsamer Raycaster (kein eigener pro Modul -> keine Konflikte).
     - Hover -> Tooltip + Cursor + optionaler 3D-Halo (follow, gated rAF).
     - Klick -> Selektion, Event 'interaction:select' (Module highlighten
       selbst via ihre vorhandene select()-Logik), Detail-Karte.
     - Cleanup: unregisterModule(name) entfernt alle Targets eines Moduls;
       dispose() entfernt Listener, DOM und GPU-Ressourcen.

   THREE-frei testbar: Registry-/Meta-/Selektions-Logik laeuft ohne THREE;
   Raycaster/Halo/DOM werden nur aktiv, wenn THREE bzw. DOM vorhanden sind.
   ========================================================================= */
(function (global) {
  'use strict';

  /* Objekt-Typen (Kategorien, die das System identifizieren kann) */
  var KIND = {
    PLATE:    'plate',
    BOUNDARY: 'boundary',
    QUAKE:    'quake',
    VOLCANO:  'volcano',
    OCEAN:    'ocean',
    WEATHER:  'weather',
    GEOLOGY:  'geology',
    PLACE:    'place'
  };

  /* Daten-Kategorien (Roadmap §5): niemals Illustration als Live messen. */
  var DATA_KIND = {
    LIVE: 'LIVE', HISTORICAL: 'HISTORICAL',
    MODEL: 'MODEL', ILLUSTRATIVE: 'ILLUSTRATIVE'
  };

  var CLICK_MOVE_TOL = 6;    /* px — Drag (OrbitControls) zaehlt nicht als Klick */
  var CLICK_TIME_MAX = 600;  /* ms */

  function nowIso() {
    try { return new Date(Date.now()).toISOString(); } catch (e) { return ''; }
  }
  function now() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function normalizeMeta(input) {
    return {
      id:             input.id,
      type:           input.type || 'unknown',
      name:           input.name || input.id,
      lat:            (typeof input.lat === 'number') ? input.lat : null,
      lon:            (typeof input.lon === 'number') ? input.lon : null,
      properties:     input.properties || {},
      source:         input.source || 'unbekannt',
      timestamp:      input.timestamp || nowIso(),
      quality:        input.quality || 'n/a',
      classification: input.classification || 'educational',
      dataKind:       input.dataKind || DATA_KIND.ILLUSTRATIVE,
      module:         input.module || null,
      onSelect:       (typeof input.onSelect === 'function') ? input.onSelect : null
    };
  }

  function createInteraction(opts) {
    opts = opts || {};
    var scene  = opts.scene || null;
    var camera = opts.camera || null;
    var dom    = opts.domElement || (opts.renderer && opts.renderer.domElement) || null;
    var bus    = (global.CineEngine && typeof global.CineEngine.on === 'function') ? global.CineEngine : null;

    /* ---- Zustand ---- */
    var registry = [];
    var byId = Object.create(null);
    var objectToId = Object.create(null); /* uuid -> id */
    var hoveredId = null;
    var selectedId = null;
    var enabled = true;
    var disposed = false;
    var downX = 0, downY = 0, downT = null;

    /* ---- THREE (lazy) ---- */
    var raycaster = null, pointerNDC = null, tmpVec = null;
    var halo = null, haloTex = null, haloRaf = 0;

    /* ---- DOM ---- */
    var tooltip = null, card = null, styleInjected = false;
    var listeners = [];

    function ensureTHREE() {
      if (raycaster || !global.THREE || !camera) return;
      raycaster = new global.THREE.Raycaster();
      pointerNDC = new global.THREE.Vector2();
      tmpVec = new global.THREE.Vector3();
    }

    function emit(name, data) {
      if (!bus) return;
      try { bus.emit(name, data); } catch (e) { /* Listener-Fehler abfangen */ }
    }

    /* ---- Sichtbarkeit (Eltern-Kette beruecksichtigen) ---- */
    function isPickable(entry) {
      var o = entry && entry.object;
      if (!o) return false;
      var node = o;
      var guard = 0;
      while (node && guard++ < 64) {
        if (node.visible === false) return false;
        node = node.parent;
      }
      return true;
    }

    function resolveId(obj) {
      var node = obj, guard = 0;
      while (node && guard++ < 64) {
        if (node.uuid && objectToId[node.uuid]) return objectToId[node.uuid];
        node = node.parent;
      }
      return null;
    }

    /* ---- Registry ---- */
    function register(input) {
      if (disposed || !input || !input.id || !input.object) return null;
      if (byId[input.id]) unregister(input.id); /* Duplikat ersetzen */
      var meta = normalizeMeta(input);
      var entry = {
        id: meta.id,
        object: input.object,
        meta: meta,
        haloScale: (typeof input.haloScale === 'number') ? input.haloScale : 0.08
      };
      registry.push(entry);
      byId[meta.id] = entry;
      if (input.object.uuid) objectToId[input.object.uuid] = meta.id;
      if (selectedId || hoveredId) startHaloLoop();
      return entry;
    }

    function unregister(id) {
      var entry = byId[id];
      if (!entry) return false;
      var idx = registry.indexOf(entry);
      if (idx >= 0) registry.splice(idx, 1);
      if (entry.object && entry.object.uuid) delete objectToId[entry.object.uuid];
      delete byId[id];
      if (hoveredId === id) { hoveredId = null; hideTooltip(); }
      if (selectedId === id) { selectedId = null; hideCard(); emit('interaction:select', null); }
      if (!selectedId && !hoveredId) stopHaloLoop();
      return true;
    }

    function unregisterModule(name) {
      if (!name) return 0;
      var ids = [];
      for (var i = 0; i < registry.length; i++) {
        if (registry[i].meta.module === name) ids.push(registry[i].id);
      }
      for (var j = 0; j < ids.length; j++) unregister(ids[j]);
      return ids.length;
    }

    function unregisterAll() {
      var ids = registry.map(function (e) { return e.id; });
      for (var i = 0; i < ids.length; i++) unregister(ids[i]);
      return ids.length;
    }

    /* ---- Picking ---- */
    function pick() {
      if (!enabled || disposed || !raycaster || !camera) return null;
      var objects = [];
      for (var i = 0; i < registry.length; i++) {
        if (isPickable(registry[i])) objects.push(registry[i].object);
      }
      if (!objects.length) return null;
      raycaster.setFromCamera(pointerNDC, camera);
      var hits = raycaster.intersectObjects(objects, true);
      for (var h = 0; h < hits.length; h++) {
        var id = resolveId(hits[h].object);
        if (id && byId[id]) {
          return { id: id, entry: byId[id], point: hits[h].point, distance: hits[h].distance };
        }
      }
      return null;
    }

    function updateNDC(e) {
      if (!pointerNDC || !dom || !dom.getBoundingClientRect) return;
      var rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    /* ---- Selektion ---- */
    function select(id) {
      var entry = byId[id];
      if (!entry) return false;
      selectedId = id;
      if (entry.meta.onSelect) { try { entry.meta.onSelect(entry.meta); } catch (e) {} }
      showCard(entry);
      emit('interaction:select', { id: id, meta: entry.meta });
      startHaloLoop();
      return true;
    }
    function clearSelection() {
      if (selectedId) {
        selectedId = null;
        hideCard();
        emit('interaction:select', null);
      }
      if (!hoveredId) stopHaloLoop();
    }

    /* ---- Halo (gated rAF: laeuft nur bei Hover/Selektion) ---- */
    function makeHaloTexture() {
      if (!global.THREE || typeof document === 'undefined') return null;
      var size = 128;
      var c = document.createElement('canvas');
      c.width = c.height = size;
      var ctx = c.getContext('2d');
      if (!ctx) return null;
      var g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.35, 'rgba(120,200,255,0.55)');
      g.addColorStop(1.0, 'rgba(120,200,255,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      return new global.THREE.CanvasTexture(c);
    }
    function ensureHalo() {
      if (halo || !global.THREE || !scene || !scene.add) return;
      ensureTHREE();
      haloTex = makeHaloTexture();
      var mat = new global.THREE.SpriteMaterial({
        map: haloTex, color: 0x66ccff, transparent: true,
        blending: global.THREE.AdditiveBlending, depthWrite: false, depthTest: false
      });
      halo = new global.THREE.Sprite(mat);
      halo.scale.set(0.08, 0.08, 1);
      halo.visible = false;
      halo.renderOrder = 999;
      scene.add(halo);
    }
    function startHaloLoop() {
      if (haloRaf || disposed || typeof requestAnimationFrame === 'undefined') return;
      ensureHalo();
      var loop = function () {
        if (disposed) { haloRaf = 0; return; }
        haloRaf = requestAnimationFrame(loop);
        updateHalo();
      };
      haloRaf = requestAnimationFrame(loop);
    }
    function stopHaloLoop() {
      if (haloRaf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(haloRaf);
      haloRaf = 0;
      if (halo) halo.visible = false;
    }
    function updateHalo() {
      if (!halo || !tmpVec) return;
      var id = selectedId || hoveredId;
      var entry = id ? byId[id] : null;
      if (!entry || !entry.object || !isPickable(entry)) { halo.visible = false; return; }
      if (entry.object.getWorldPosition) entry.object.getWorldPosition(tmpVec);
      halo.position.copy(tmpVec);
      halo.visible = true;
      halo.material.color.setHex(selectedId ? 0xffd54f : 0x66ccff);
      var s = entry.haloScale || 0.08;
      halo.scale.set(s, s, 1);
    }

    /* ---- DOM: Tooltip + Detail-Karte ---- */
    function injectStyle() {
      if (styleInjected || typeof document === 'undefined' || !document.head) return;
      styleInjected = true;
      var css =
        '.ei-tooltip{position:fixed;z-index:9999;pointer-events:none;' +
        'background:rgba(10,16,28,0.92);border:1px solid rgba(90,170,255,0.55);' +
        'border-radius:8px;padding:6px 10px;color:#dce8ff;font:12px/1.35 system-ui,sans-serif;' +
        'box-shadow:0 4px 18px rgba(0,0,0,0.45);max-width:260px;}' +
        '.ei-tooltip .ei-t-name{font-weight:600;color:#8ecbff;}' +
        '.ei-tooltip .ei-t-sub{color:#9fb2d0;font-size:11px;margin-top:2px;}' +
        '.ei-card{position:fixed;left:16px;bottom:16px;z-index:9998;pointer-events:auto;' +
        'background:rgba(10,16,28,0.94);border:1px solid rgba(90,170,255,0.4);border-radius:12px;' +
        'padding:14px 16px;color:#dce8ff;font:12px/1.45 system-ui,sans-serif;' +
        'box-shadow:0 8px 32px rgba(0,0,0,0.5);max-width:320px;}' +
        '.ei-card h3{margin:0 0 6px;font-size:14px;color:#8ecbff;}' +
        '.ei-card .ei-row{margin:2px 0;color:#b9c8e2;}' +
        '.ei-card .ei-k{color:#7fa0c8;}' +
        '.ei-card .ei-badge{display:inline-block;padding:1px 7px;border-radius:10px;font-size:10px;' +
        'margin-left:6px;vertical-align:middle;}' +
        '.ei-badge.LIVE{background:#1b5e20;color:#a5d6a7;}' +
        '.ei-badge.HISTORICAL{background:#4a148c;color:#ce93d8;}' +
        '.ei-badge.MODEL{background:#0d47a1;color:#90caf9;}' +
        '.ei-badge.ILLUSTRATIVE{background:#5d4037;color:#ffcc80;}' +
        '.ei-card .ei-close{position:absolute;top:8px;right:10px;cursor:pointer;color:#7fa0c8;}' +
        '.ei-card .ei-props{margin-top:6px;border-top:1px solid rgba(90,170,255,0.2);padding-top:6px;}';
      var st = document.createElement('style');
      st.textContent = css;
      document.head.appendChild(st);
    }
    function ensureDom() {
      if (tooltip || typeof document === 'undefined' || !document.body) return;
      injectStyle();
      tooltip = document.createElement('div');
      tooltip.className = 'ei-tooltip';
      tooltip.style.display = 'none';
      document.body.appendChild(tooltip);
      card = document.createElement('div');
      card.className = 'ei-card';
      card.style.display = 'none';
      document.body.appendChild(card);
    }
    function showTooltip(entry) {
      if (!tooltip) return;
      var m = entry.meta;
      var coords = (m.lat !== null && m.lon !== null)
        ? (m.lat.toFixed(2) + '°, ' + m.lon.toFixed(2) + '°') : '';
      tooltip.innerHTML =
        '<div class="ei-t-name">' + escapeHtml(m.name) + '</div>' +
        '<div class="ei-t-sub">' + escapeHtml(m.type) + (coords ? ' · ' + coords : '') + '</div>';
      tooltip.style.display = 'block';
    }
    function moveTooltip(e) {
      if (!tooltip) return;
      var x = e.clientX + 14, y = e.clientY + 14;
      var w = tooltip.offsetWidth || 200, h = tooltip.offsetHeight || 40;
      if (x + w > window.innerWidth - 8) x = e.clientX - w - 14;
      if (y + h > window.innerHeight - 8) y = e.clientY - h - 14;
      tooltip.style.left = Math.max(4, x) + 'px';
      tooltip.style.top = Math.max(4, y) + 'px';
    }
    function hideTooltip() { if (tooltip) tooltip.style.display = 'none'; }

    function showCard(entry) {
      if (!card) return;
      var m = entry.meta;
      var coords = (m.lat !== null && m.lon !== null)
        ? (m.lat.toFixed(3) + '°, ' + m.lon.toFixed(3) + '°') : '—';
      var rows =
        '<div class="ei-row"><span class="ei-k">Typ:</span> ' + escapeHtml(m.type) +
          '<span class="ei-badge ' + escapeHtml(m.dataKind) + '">' + escapeHtml(m.dataKind) + '</span></div>' +
        '<div class="ei-row"><span class="ei-k">Koordinaten:</span> ' + coords + '</div>' +
        '<div class="ei-row"><span class="ei-k">Klassifikation:</span> ' + escapeHtml(m.classification) + '</div>' +
        '<div class="ei-row"><span class="ei-k">Quelle:</span> ' + escapeHtml(m.source) + '</div>' +
        '<div class="ei-row"><span class="ei-k">Zeitstempel:</span> ' + escapeHtml(m.timestamp) + '</div>' +
        '<div class="ei-row"><span class="ei-k">Qualität:</span> ' + escapeHtml(m.quality) + '</div>';
      var props = m.properties || {};
      var keys = Object.keys(props);
      if (keys.length) {
        rows += '<div class="ei-props">';
        for (var i = 0; i < keys.length; i++) {
          rows += '<div class="ei-row"><span class="ei-k">' + escapeHtml(keys[i]) + ':</span> ' +
            escapeHtml(String(props[keys[i]])) + '</div>';
        }
        rows += '</div>';
      }
      card.innerHTML =
        '<span class="ei-close" data-ei-close="1">✕</span>' +
        '<h3>' + escapeHtml(m.name) + '</h3>' + rows;
      card.style.display = 'block';
      var close = card.querySelector('[data-ei-close]');
      if (close) close.onclick = function () { clearSelection(); };
    }
    function hideCard() { if (card) card.style.display = 'none'; }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function updateCursor(isOver) {
      if (dom && dom.style) dom.style.cursor = isOver ? 'pointer' : '';
    }

    /* ---- Pointer-Handler ---- */
    function onPointerMove(e) {
      if (!enabled || disposed) return;
      updateNDC(e);
      var hit = pick();
      var id = hit ? hit.id : null;
      if (id !== hoveredId) {
        hoveredId = id;
        if (id) {
          showTooltip(byId[id]);
          emit('interaction:hover', { id: id, meta: byId[id].meta });
        } else {
          hideTooltip();
        }
        if (id || selectedId) startHaloLoop(); else stopHaloLoop();
      }
      if (hoveredId) moveTooltip(e);
      updateCursor(!!id);
    }
    function onPointerDown(e) { downX = e.clientX; downY = e.clientY; downT = now(); }
    function onPointerUp(e) {
      if (!enabled || disposed || downT === null) return;
      var dx = Math.abs(e.clientX - downX), dy = Math.abs(e.clientY - downY);
      var dt = now() - downT;
      downT = null;
      if (dx > CLICK_MOVE_TOL || dy > CLICK_MOVE_TOL || dt > CLICK_TIME_MAX) return; /* Drag */
      updateNDC(e);
      var hit = pick();
      if (hit) select(hit.id); else clearSelection();
    }

    function attach() {
      if (!dom || typeof dom.addEventListener !== 'function') return;
      var pairs = [
        ['pointermove', onPointerMove],
        ['pointerdown', onPointerDown],
        ['pointerup', onPointerUp]
      ];
      for (var i = 0; i < pairs.length; i++) {
        dom.addEventListener(pairs[i][0], pairs[i][1], { passive: true });
        listeners.push(pairs[i]);
      }
    }
    function detach() {
      if (!dom || typeof dom.removeEventListener !== 'function') { listeners = []; return; }
      for (var i = 0; i < listeners.length; i++) {
        dom.removeEventListener(listeners[i][0], listeners[i][1]);
      }
      listeners = [];
    }

    /* ---- Oeffentliche API ---- */
    var api = {
      register: register,
      unregister: unregister,
      unregisterModule: unregisterModule,
      unregisterAll: unregisterAll,
      select: select,
      clearSelection: clearSelection,
      getSelected: function () { return selectedId; },
      getHovered: function () { return hoveredId; },
      getEntry: function (id) { return byId[id] || null; },
      list: function () { return registry.slice(); },
      count: function () { return registry.length; },
      pick: pick,
      isEnabled: function () { return enabled; },
      setEnabled: function (on) {
        enabled = !!on;
        if (!enabled) { hoveredId = null; hideTooltip(); updateCursor(false); }
      },
      KIND: KIND,
      DATA_KIND: DATA_KIND,
      init: function () {
        if (disposed) return;
        ensureDom();
        ensureTHREE();
        attach();
      },
      dispose: function () {
        if (disposed) return;
        disposed = true;
        detach();
        stopHaloLoop();
        registry.length = 0;
        byId = Object.create(null);
        objectToId = Object.create(null);
        hoveredId = null; selectedId = null;
        if (tooltip && tooltip.parentNode) tooltip.parentNode.removeChild(tooltip);
        if (card && card.parentNode) card.parentNode.removeChild(card);
        tooltip = null; card = null;
        if (halo) {
          if (haloTex && haloTex.dispose) haloTex.dispose();
          if (halo.material && halo.material.dispose) halo.material.dispose();
          if (halo.parent) halo.parent.remove(halo);
          halo = null;
        }
      }
    };
    return api;
  }

  global.EarthInteraction = {
    createInteraction: createInteraction,
    KIND: KIND,
    DATA_KIND: DATA_KIND
  };
})(typeof window !== 'undefined' ? window : globalThis);