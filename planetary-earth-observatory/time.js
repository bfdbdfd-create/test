/* =============================================================================
   PLANETARY EARTH OBSERVATORY — time.js
   Etappe 6: Geologische Zeitmaschine

   1) REINE PHYSIK (quickjs-testbar):
      - Zeit-Achse: linear (0..500 Myr) und logarithmisch (1 Myr..500 Myr)
        <-> Reglerposition 0..1, exakte Rücktransformation
      - Geologische Events (Pangaea-Vereinigung/Bruch, Indien-Kollision,
        Isthmus von Panama, Transantarktischer Durchbruch, K/T-Ereignis)
        mit Myr-Angaben
      - Event-Erkennung: nächstes/kommendes Event zur aktuellen Zeit
      - Ozeanweiten-Modell: Weiten-Wachstum über Halbierungs-Exponential
        (Indik ~5000 km halbieren in 45 Myr, Atlantik ~5800 km in 60 Myr),
        Start bei heute
      - Plattendrift-Kopplung: Positionen via PlateData.rotatePoint wenn
        vorhanden (echte Kinematik), sonst Fallback-Lineardrift
   2) VISUALISIERUNG:
      - UI im Panel: Zeit-Slider (log), Play/Pause/Reset, Event-Liste
        mit Markierung des nächsten Events, Info-Box
      - Kopplung an plates3d.setDrift(myry) falls vorhanden (Hook
        window.__plateView bzw. window.PlateView-Instanz)
      - window.__time-Hook für Integrationstests
   ============================================================================= */
(function (global) {
  'use strict';

  /* -------------------------------------------------- Zeit-Achse */
  var T_MAX = 500;          // Myr
  var T_MIN_LOG = 1;        // Myr (log-Untergrenze)

  /* log <-> Position p in [0,1] */
  function posToMyrLog(p) {
    p = Math.max(0, Math.min(1, p));
    var lmin = Math.log(T_MIN_LOG), lmax = Math.log(T_MAX);
    return Math.exp(lmin + (lmax - lmin) * p);
  }
  function myrToPosLog(myr) {
    var lmin = Math.log(T_MIN_LOG), lmax = Math.log(T_MAX);
    var l = Math.log(Math.max(T_MIN_LOG, Math.min(T_MAX, myr)));
    return (l - lmin) / (lmax - lmin);
  }
  function posToMyrLinear(p) {
    return Math.max(0, Math.min(1, p)) * T_MAX;
  }
  function myrToPosLinear(myr) {
    return Math.max(0, Math.min(1, myr / T_MAX));
  }

  /* -------------------------------------------------- Events */
  /* myr: Myr in der Zukunft (positiv) seit heute. */
  var EVENTS = [
    { id: 'kterr',   myr: 0,    name: 'heute (Referenz)',                    desc: 'Gegenwart: Positionen der Platten heute.' },
    { id: 'panamax', myr: 3,    name: 'Isthmus von Panama (Annäherung)',    desc: 'Nord- und Südamerika nähern sich; ab ~3 Myr Landbrücke.' },
    { id: 'transant', myr: 10,  name: 'Transantarktischer Durchbruch',      desc: 'Antarktischer Strom etabliert sich, Antarktis vereist weiter.' },
    { id: 'indiasia', myr: 25,  name: 'Indien-Asien Annäherung',            desc: 'Indische Platte kollidiert weiterhin mit Eurasien, Himalaya wächst.' },
    { id: 'atlpang', myr: 50,   name: 'Atlantik weitet sich um ~290 km',    desc: 'Mittelatlantischer Rücken erzeugt neue Ozeanboden-Kruste.' },
    { id: 'austgen', myr: 100, name: 'Australien vor der Antarktis',        desc: 'Indische Platte driftet nordwärts, Australien nach Norden.' },
    { id: 'californ', myr: 150, name: 'San-Andreas-System: Pazifik nähert sich', desc: 'Der Pazifische Ozean schrumpft unter Nordamerika.' },
    { id: 'himalmax', myr: 250, name: 'Maximale Himalaya-Höhe',             desc: 'Indien hat ~1500 km zurückgelegt; Kette am höchsten.' },
    { id: 'superpang', myr: 500, name: 'Super-Kontinent (Ansatz)',          desc: 'Illustratives Szenario: Plattenkonvergenz formt neuen Superkontinent.' }
  ];

  function eventById(id) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === id) return EVENTS[i];
    return null;
  }

  /* Nächstes Event >= tMyr (bzw. das letzte <= tMyr). */
  function nextEvent(myr) {
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].myr >= myr) return EVENTS[i];
    return EVENTS[EVENTS.length - 1];
  }
  function lastEvent(myr) {
    var e = EVENTS[0];
    for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].myr <= myr) e = EVENTS[i];
    return e;
  }

  /* -------------------------------------------------- Ozeanweiten */
  /* Weite W(t) = W0 ± A·(1 - 2^(-t/tau))  (Sättigung, exponentielles
     Abklingen): positive ampKm wächst (Ozean weitet sich), negative
     ampKm schrumpft (subduktionsdominanter Ozean). */
  var OCEANS = [
    { id: 'atlantik', name: 'Atlantik',    width0Km: 5800, ampKm: 900,  tauMyr: 60 },
    { id: 'indik',    name: 'Indik',       width0Km: 6000, ampKm: 2600, tauMyr: 45 },
    { id: 'pazifik',  name: 'Pazifik',     width0Km: 15000, ampKm: -1200, tauMyr: 90 }
  ];

  function oceanWidthKm(id, tMyr) {
    var t = Math.max(0, tMyr);
    for (var i = 0; i < OCEANS.length; i++) {
      var o = OCEANS[i];
      if (o.id !== id) continue;
      return o.width0Km + o.ampKm * (1 - Math.pow(2, -t / o.tauMyr));
    }
    return null;
  }

  function allWidths(tMyr) {
    return OCEANS.map(function (o) {
      return { id: o.id, name: o.name, widthKm: oceanWidthKm(o.id, tMyr) };
    });
  }

  /* -------------------------------------------------- Plattendrift-Kopplung */
  /* Gibt es window.PlateData (echte Kinematik), nutze rotatePoint. */
  function platePositionsAt(myr) {
    var PD = global.PlateData;
    var out = [];
    var plates = PD ? PD.PLATES : null;
    if (!plates) return out;
    plates.forEach(function (p) {
      var pos = PD.rotatePoint(p.id, p.anchor.lat, p.anchor.lon, Math.max(0, myr));
      if (pos) out.push({ id: p.id, name: p.name, lat: pos.lat, lon: pos.lon });
    });
    return out;
  }

  /* -------------------------------------------------- Stage 13: Vergangenheit */
  /* Negative myr = Vergangheit (Myr vor heute, -500..0). Die Vorwaerts-
     Events oben beschreiben Zukunft; hier die geologische Vergangenheit. */
  var PAST_EVENTS = [
    { id: 'present',  myr: 0,    name: 'heute (Referenz)',                desc: 'Gegenwart: Plattenpositionen heute.' },
    { id: 'panamax_p', myr: -3,  name: 'Isthmus von Panama (~3 Myr)',     desc: 'Landbruecke Nord-/Suedamerika; Grosssaugertausch.' },
    { id: 'medit',    myr: -6,   name: 'Mediterrane Salinitätskrise', desc: 'Mediterran trocknet fast aus, füllt sich neu.' },
    { id: 'mpgo',     myr: -23,  name: 'Antarktisvereisung (~23 Myr)',    desc: 'Suedpolare Eiskappe etabliert sich.' },
    { id: 'himalaya', myr: -40,  name: 'Indien-Asien-Kollision (~40-50 Myr)', desc: 'Himalaya und Tibet beginne zu heben.' },
    { id: 'azeoland', myr: -60,  name: 'Zealandia-Abbruch (~60 Myr)',     desc: 'Kontinentfragment bricht von Australien ab.' },
    { id: 'kter',     myr: -66,  name: 'K/T-Grenz-Ereignis (66 Myr)',     desc: 'Chicxulub-Impakt; Ende der Kreidezeit.' },
    { id: 'atlopen',  myr: -100, name: 'Atlantik weitet sich (~100 Myr)', desc: 'Gondwana-Zerbruch; Atlantik jung und schmal.' },
    { id: 'atlpre',   myr: -180, name: 'Atlantik vor der Aufweitung',     desc: 'Früh-Jura: Panthalassa dominiert.' },
    { id: 'panbreak', myr: -200, name: 'Pangaea-Bruch (~200 Myr)',       desc: 'Zerstörung von Pangaea; Neotethys öffnet.' },
    { id: 'panaform', myr: -300, name: 'Pangaea-Vereinigung (~300 Myr)',  desc: 'Kontinente stoßen zum Superkontinent zusammen.' },
    { id: 'pangaea0', myr: -335, name: 'Pangaea-Vorstufe (~335 Myr)',     desc: 'Kontinentassembleierung beginnt; ill. Rekonstruktion.' },
    { id: 'prekempa', myr: -400, name: 'Vorkambrium-Vorstufe (~400 Myr)', desc: 'Großkontinente formen sich; weiter Ozean, wenige Kontinente.' },
    { id: 'kenorand', myr: -500, name: 'Kenorand-Rekonstruktion (~500 Myr)', desc: 'Assemblage im späten Proterozoikum; illustrativ.' }
  ];

  function pastEventById(id) {
    for (var i = 0; i < PAST_EVENTS.length; i++) if (PAST_EVENTS[i].id === id) return PAST_EVENTS[i];
    return null;
  }

  /* Naeheres Event (kleinster |myr-Delta|) fuer Vergangenheitstiefe. */
  function nearestPastEvent(myr) {
    var best = PAST_EVENTS[0], bd = Infinity;
    for (var i = 0; i < PAST_EVENTS.length; i++) {
      var d = Math.abs(PAST_EVENTS[i].myr - myr);
      if (d < bd) { bd = d; best = PAST_EVENTS[i]; }
    }
    return best;
  }

  /* -------------------------------------------------- Export */
  var TimeMachine = {
    T_MAX: T_MAX,
    T_MIN_LOG: T_MIN_LOG,
    posToMyrLog: posToMyrLog,
    myrToPosLog: myrToPosLog,
    posToMyrLinear: posToMyrLinear,
    myrToPosLinear: myrToPosLinear,
    EVENTS: EVENTS,
    eventById: eventById,
    nextEvent: nextEvent,
    lastEvent: lastEvent,
    OCEANS: OCEANS,
    oceanWidthKm: oceanWidthKm,
    allWidths: allWidths,
    platePositionsAt: platePositionsAt,
    PAST_EVENTS: PAST_EVENTS,
    pastEventById: pastEventById,
    nearestPastEvent: nearestPastEvent
  };
  global.TimeMachine = TimeMachine;

  /* -------------------------------------------------- Visualisierung */
  function initVisuals() {
    if (typeof document === 'undefined') return null;
    var panel = document.getElementById('panel');
    if (!panel) return null;

    var disposed = false;
    var tickRaf = 0;
    var uiRoot = null;
    var playing = false;
    var pos = 0; // Reglerposition log
    var myr = posToMyrLog(pos);
    var speedPerSec = 0.08; // Positionseinheiten/s im Vollplay

    var h = document.createElement('div');
    h.className = 'divider';
    var h2 = document.createElement('h2');
    h2.textContent = 'Geologische Zeitmaschine';
    uiRoot = document.createElement('div');
    uiRoot.className = 'module-time';
    uiRoot.appendChild(h); uiRoot.appendChild(h2);

    var ctl = document.createElement('div');
    ctl.className = 'ctl';
    ctl.innerHTML =
      '<label>Zeit <span class="val" id="v-time">0 Myr</span></label>' +
      '<input type="range" id="timepos" min="0" max="1" step="0.001" value="0">' +
      '<div class="btn-row" style="margin-top:6px">' +
      '<button class="btn" id="btn-play">▶ Play</button>' +
      '<button class="btn" id="btn-reset">Reset</button></div>' +
      '<div id="time-event" class="hint" style="margin-top:6px"></div>' +
      '<div id="time-widths" class="hint" style="margin-top:4px"></div>';
    uiRoot.appendChild(ctl);
    panel.appendChild(uiRoot);

    var slider = ctl.querySelector('#timepos');
    var val = ctl.querySelector('#v-time');
    var btnPlay = ctl.querySelector('#btn-play');
    var btnReset = ctl.querySelector('#btn-reset');
    var evBox = ctl.querySelector('#time-event');
    var wBox = ctl.querySelector('#time-widths');

    /* ---- Etappe 4 (Punkt 11): Timeline-UI + cinematische Event-Übergänge ---- */
    var tl = document.createElement('div');
    tl.className = 'cine-timeline';
    tl.style.cssText = 'position:relative;height:26px;margin-top:8px;';
    tl.appendChild(Object.assign(document.createElement('div'), {
      className: 'tl-track',
      style: { position: 'absolute', left: '0', right: '0', top: '11px', height: '3px',
               background: 'rgba(120,170,255,.25)', borderRadius: '2px' }
    }));
    tl.appendChild(Object.assign(document.createElement('div'), {
      className: 'tl-play',
      style: { position: 'absolute', top: '4px', left: '0%', width: '2px', height: '17px',
               background: '#ffd47a', boxShadow: '0 0 6px #ffd47a' }
    }));
    EVENTS.forEach(function (ev) {
      var p = myrToPosLog(ev.myr);
      var mark = document.createElement('div');
      mark.className = 'tl-mark';
      mark.title = ev.name + ' (' + ev.myr + ' Myr)';
      mark.style.cssText = 'position:absolute;top:8px;width:9px;height:9px;border-radius:50%;' +
        'background:#5aa2ff;transform:translateX(-50%);cursor:pointer;box-shadow:0 0 5px rgba(90,162,255,.8)';
      mark.style.left = (p * 100) + '%';
      mark.addEventListener('click', function () { jumpToEventCinematic(ev); });
      tl.appendChild(mark);
    });
    /* Stage 13: Vergangenheits-Marks (PAST_EVENTS, links vom heutigen Ursprung) */
    var PAST_SPAN = 500; /* Slider bereich links fuer 500 Myr Vergangenheit */
    PAST_EVENTS.forEach(function (ev) {
      var mark = document.createElement('div');
      mark.className = 'tl-mark tl-past';
      mark.title = ev.name + ' (' + (-ev.myr) + ' Myr vor heute)';
      mark.style.cssText = 'position:absolute;top:8px;width:7px;height:7px;border-radius:50%;' +
        'background:#ffb46a;transform:translateX(-50%);cursor:pointer;box-shadow:0 0 4px rgba(255,180,106,.7);opacity:.85';
      /* myr 0 = Position 0; negative Werte -> Anteil des linken PAST_SPAN */
      var pPast = ev.myr === 0 ? 0 : Math.max(0, Math.min(0.5, (ev.myr / PAST_SPAN) * 0.5));
      mark.style.left = (pPast * 100) + '%';
      mark.addEventListener('click', function () { jumpToPastEventCinematic(ev); });
      tl.appendChild(mark);
    });
    uiRoot.appendChild(tl);
    var tlPlay = tl.querySelector('.tl-play');

    /* Cinematischer Übergang: Reglerposition per CineEngine tweedlen (falls
       verfügbar), sonst sofort. Beim Erreichen eines Events wird
       'time:event' emittiert (Bus) — durch neuen Sprung unterbrechbar. */
    var cineJumpToken = 0;
    function jumpToEventCinematic(ev) {
      var targetP = myrToPosLog(ev.myr);
      var fromP = pos;
      cineJumpToken += 1;
      var myToken = cineJumpToken;
      if (global.CineEngine && global.CineEngine.tween) {
        /* Laufender Tween wird verworfen, sobald ein neuer Sprunt startet
           (Token-Check in apply/onDone); tween liefert nur ein Promise. */
        global.CineEngine.tween(1600, function (k) {
          if (myToken !== cineJumpToken) return; // von neuerem Sprung verdrängt
          pos = fromP + (targetP - fromP) * k;
          myr = posToMyrLog(pos);
          slider.value = pos;
          if (tlPlay) tlPlay.style.left = (pos * 100) + '%';
          applyDrift();
        }, 'inOutCubic', function () {
          if (myToken !== cineJumpToken) return;
          emitEventReached(ev);
        });
      } else {
        pos = targetP; myr = posToMyrLog(pos);
        slider.value = pos; applyDrift();
        emitEventReached(ev);
      }
    }
    function emitEventReached(ev) {
      if (global.CineEngine && global.CineEngine.emit) {
        global.CineEngine.emit('time:event', { id: ev.id, myr: ev.myr, name: ev.name });
      }
    }

    /* Stage 13: Vergangenheits-Sprung. Myr ist negativ (vor heute); die
       Vorwärts-Kopplung nutzt rotatePoint(pid, lat, lon, |myr|), hier wird
       über platePositionsAt indirect gekoppelt und der Anzeigetext angepasst. */
    function jumpToPastEventCinematic(ev) {
      var targetP = ev.myr === 0 ? 0 : Math.max(0, Math.min(0.5, (ev.myr / 500) * 0.5));
      var fromP = pos;
      cineJumpToken += 1;
      var myToken = cineJumpToken;
      if (global.CineEngine && global.CineEngine.tween) {
        global.CineEngine.tween(1600, function (k) {
          if (myToken !== cineJumpToken) return;
          pos = fromP + (targetP - fromP) * k;
          /* Im Vergangenheitsbereich: myr = -(pos*2*500) (linear skaliert) */
          myr = pos <= 0.5 ? -(pos * 2 * 500) : posToMyrLog(pos);
          slider.value = pos;
          if (tlPlay) tlPlay.style.left = (pos * 100) + '%';
          applyDrift();
        }, 'inOutCubic', function () {
          if (myToken !== cineJumpToken) return;
          emitEventReached(ev);
        });
      } else {
        pos = targetP;
        myr = pos <= 0.5 ? -(pos * 2 * 500) : posToMyrLog(pos);
        slider.value = pos; applyDrift();
        emitEventReached(ev);
      }
    }

    function applyDrift() {
      // An plates3d koppeln, falls vorhanden
      var api = global.__plateView || (global.PlateView && global.PlateView.instance);
      if (api && typeof api.setDrift === 'function') {
        try { api.setDrift(myr); } catch (e) { /* Scene evtl. nicht bereit */ }
      }
      render();
    }
    function render() {
      if (myr < -0.05) {
        /* Stage 13: Vergangenheits-Anzeige */
        val.textContent = Math.abs(myr).toFixed(0) + ' Myr vor heute';
        var pev = nearestPastEvent(myr);
        evBox.innerHTML = '<b>' + pev.name + '</b><br>' + pev.desc +
          '<br><span class="hint">Vergangenheits-Modus (kinematische Rekonstruktion)</span>';
        wBox.innerHTML = 'Platten-Rekonstruktion: ' + (-myr).toFixed(0) + ' Myr zurück';
        return;
      }
      val.textContent = myr < 10 ? myr.toFixed(1) + ' Myr' : Math.round(myr) + ' Myr';
      var ev = nextEvent(myr);
      var le = lastEvent(myr);
      evBox.innerHTML = '<b>' + ev.name + '</b> in ' + (ev.myr - myr).toFixed(1) + ' Myr<br>' +
        'letztes: ' + le.name + ' (' + le.myr + ' Myr)<br>' + le.desc;
      var ws = allWidths(myr);
      wBox.innerHTML = ws.map(function (w) {
        return w.name + ': ' + Math.round(w.widthKm) + ' km';
      }).join(' · ');
    }

    slider.addEventListener('input', function () {
      pos = Number(slider.value);
      /* Stage 13: links der Mitte = Vergangenheit (linear, 0..-500 Myr),
         rechts = Zukunft (log, wie bisher) */
      myr = pos <= 0.5 ? -(pos * 2 * 500) : posToMyrLog(pos);
      applyDrift();
    });
    btnPlay.addEventListener('click', function () {
      playing = !playing;
      btnPlay.textContent = playing ? '⏸ Pause' : '▶ Play';
    });
    btnReset.addEventListener('click', function () {
      playing = false; pos = 0; myr = 0;
      slider.value = 0; btnPlay.textContent = '▶ Play';
      applyDrift();
    });

    // Animations-Loop
    var last = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    function tick() {
      if (disposed) return;
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playing) {
        pos += speedPerSec * dt;
        if (pos >= 1) { pos = 1; playing = false; btnPlay.textContent = '▶ Play'; }
        myr = posToMyrLog(pos);
        slider.value = pos;
        applyDrift();
      }
      if (typeof requestAnimationFrame !== 'undefined') tickRaf = requestAnimationFrame(tick);
    }
    if (typeof requestAnimationFrame !== 'undefined') tickRaf = requestAnimationFrame(tick);

    render();

    // --- Phase E: dispose() — stoppt den Animation-Loop, entfernt UI -------
    function dispose() {
      if (disposed) return;
      disposed = true;
      try {
        if (typeof global.cancelAnimationFrame !== 'undefined' && tickRaf) global.cancelAnimationFrame(tickRaf);
      } catch (e) {}
      tickRaf = 0;
      if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
      uiRoot = null;
      if (global.__time) { try { delete global.__time; } catch (e) { global.__time = undefined; } }
      if (global.__moduleInit) global.__moduleInit.time = false;
    }

    var api = {
      dispose: dispose,
      isDisposed: function () { return disposed; },
      get myr() { return myr; },
      setPos: function (p) { pos = Math.max(0, Math.min(1, p)); myr = posToMyrLog(pos); slider.value = pos; applyDrift(); },
      play: function () { playing = true; btnPlay.textContent = '⏸ Pause'; },
      pause: function () { playing = false; btnPlay.textContent = '▶ Play'; },
      reset: function () { btnReset.click(); },
      isPlaying: function () { return playing; }
    };
    global.__time = api;
    return api;
  }

  function guardedInit() {
    if (global.__moduleInit && global.__moduleInit.time) return;
    if (global.__moduleInit) global.__moduleInit.time = true;
    // Zentrale API: registerModule('time', init, dispose) — Init genau 1×
    var es = global.__earthScene;
    if (es && es.registerModule) {
      try { es.registerModule('time', function () { initVisuals(); }, dispose); return; }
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