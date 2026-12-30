/* =============================================================================
   PLANETARY EARTH OBSERVATORY — livedata.js
   STAGE 12 — Earth Live: Echtzeit-Datenanbindung mit Simulations-Modus

   Designprinzipien (aus Projektvorgabe):
   - KEINE erfundenen Messwerte. Jeder Datenpunkt trägt dataKind='LIVE',
     source (API-URL) und timestamp (Zeitstempel der Quelle bzw. des Abrufs).
   - Offline-Fallback: letzter erfolgreicher Abruf wird im localStorage
     gecacht; bei Netzwerkfehler wird der Cache mit dataKind='OFFLINE_CACHED'
     ausgeliefert und das als SOLCHES gekennzeichnet (nie als LIVE).
   - Modus-Regler: 'simulation' (Presets/Modelle, Standard) | 'live'.
     Der Modus wird über den CineEngine-Event-Bus ('live:mode') signalisiert;
     quake.js und weather.js lauschen darauf.
   - Keine externen Abhängigkeiten: nur fetch (Browser) bzw. injectierbarer
     fetchImpl (Tests). Physik-/UI-Module bleiben unverändert modular.

   API (window.LiveData):
     LiveData.setMode('simulation'|'live')   -> 'live'|'simulation'
     LiveData.getMode()
     LiveData.on(cb) / LiveData.off(id)      -> Events: {type:'mode'|'quakes'|'weather'|'status'}
     LiveData.fetchQuakes(minMag)            -> Promise<statusObj>   (USGS GeoJSON)
     LiveData.fetchWeather(lat, lon)         -> Promise<statusObj>   (Open-Meteo)
     LiveData.quakes / LiveData.weather      -> letzter Stand
     LiveData.cacheStatus()                  -> Cache-Info (Debug/Test)
     LiveData.ingestQuakeGeoJson(json, meta) -> normalisiert Feed (reine Funktion, testbar)
   ============================================================================= */
(function (global) {
    'use strict';

    var USGS_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/1.0_day.geojson';
    var METEO_URL = 'https://api.open-meteo.com/v1/forecast';
    var CACHE_NS = 'peo.livedata.';
    var CACHE_TTL_MS = 15 * 60 * 1000;   /* Cache 15 min gültig für AUTO-Refresh */
    var REFRESH_MS = 60 * 1000;          /* Live-Refresh: 60 s */

    /* B3: Explizites, vollständiges WMO-Code-Mapping (WMO 4677) — zentrale Quelle
       für Text + Icon, damit index.html NICHT mehr nach Index/Clamp suchen muss
       (früher: unbekannte Codes > 99 fälschlich als 'Gewitter mit Hagel'). */
    var WMO_CODES = {
        0:  { text: 'Klar', icon: '☀️' },
        1:  { text: 'Überwiegend klar', icon: '🌤️' },
        2:  { text: 'Teilweise bewölkt', icon: '⛅' },
        3:  { text: 'Bedeckt', icon: '☁️' },
        45: { text: 'Nebel', icon: '🌫️' },
        48: { text: 'Reifnebel', icon: '🌫️' },
        51: { text: 'Leichter Nieselregen', icon: '🌦️' },
        53: { text: 'Mäßiger Nieselregen', icon: '🌦️' },
        55: { text: 'Dichter Nieselregen', icon: '🌦️' },
        56: { text: 'Leichter gefrierender Nieselregen', icon: '🌧️' },
        57: { text: 'Dichter gefrierender Nieselregen', icon: '🌧️' },
        61: { text: 'Leichter Regen', icon: '🌦️' },
        63: { text: 'Mäßiger Regen', icon: '🌧️' },
        65: { text: 'Starker Regen', icon: '🌧️' },
        66: { text: 'Leichter gefrierender Regen', icon: '🌧️' },
        67: { text: 'Starker gefrierender Regen', icon: '🌧️' },
        71: { text: 'Leichter Schneefall', icon: '🌨️' },
        73: { text: 'Mäßiger Schneefall', icon: '🌨️' },
        75: { text: 'Starker Schneefall', icon: '❄️' },
        77: { text: 'Schneekörner', icon: '🌨️' },
        80: { text: 'Leichte Regenschauer', icon: '🌦️' },
        81: { text: 'Mäßige Regenschauer', icon: '🌧️' },
        82: { text: 'Heftige Regenschauer', icon: '⛈️' },
        85: { text: 'Leichte Schneeschauer', icon: '🌨️' },
        86: { text: 'Heftige Schneeschauer', icon: '❄️' },
        95: { text: 'Gewitter', icon: '⛈️' },
        96: { text: 'Gewitter mit leichtem Hagel', icon: '⛈️' },
        99: { text: 'Gewitter mit Hagel', icon: '⛈️' }
    };
    function wmoDescribe(code) {
        var c = (typeof code === 'number') ? code : NaN;
        if (isFinite(c) && WMO_CODES[c]) {
            return { code: c, text: WMO_CODES[c].text, icon: WMO_CODES[c].icon, known: true };
        }
        /* Unbekannte/fehlende Codes: KEINE erfundene Interpretation (Data-Integrity) */
        return {
            code: isFinite(c) ? c : null, text: 'Unbekannter Wettercode', icon: '❔', known: false
        };
    }

    /* ------------------------------------------------------------- Event-Bus */
    var listeners = [];
    var nextId = 1;
    function emit(type, payload) {
        var ev = { type: type, payload: payload };
        for (var i = 0; i < listeners.length; i++) {
            try { listeners[i](ev); } catch (e) { console.warn('LiveData-Listener-Fehler:', e); }
        }
        /* Brücke in den bestehenden CineEngine-Bus (quake.js lauscht dort) */
        try {
            if (global.CineEngine && global.CineEngine.emit) {
                if (type === 'quakes') global.CineEngine.emit('live:quakes', payload);
                if (type === 'weather') global.CineEngine.emit('live:weather', payload);
                if (type === 'mode') global.CineEngine.emit('live:mode', payload);
            }
        } catch (eBus) { /* Bus optional */ }
    }

    function on(cb) {
        if (typeof cb !== 'function') return -1;
        var id = nextId++;
        listeners.push(cb);
        return id;
    }
    function off(id) {
        var idx = id - 1;
        if (idx >= 0 && idx < listeners.length) { listeners[idx] = function () {}; return true; }
        return false;
    }

    /* --------------------------------------------------------------- Zustand */
    var mode = 'simulation';           /* Default: Simulation (Presets) */
    var weatherReqSeq = 0;             /* B2: Race-Schutz für fetchWeather */
    var state = {
        quakes: { items: [], fetchedAt: 0, source: '', offline: false, error: '', count: 0 },
        weather: { items: {}, fetchedAt: 0, source: '', offline: false, error: '' },
        autoRefresh: null
    };

    /* ------------------------------------------------------------- Cache (LS) */
    function lsGet(key) {
        try {
            if (typeof localStorage === 'undefined' || !localStorage) return null;
            var raw = localStorage.getItem(CACHE_NS + key);
            return raw ? JSON.parse(raw) : null;
        } catch (e) { return null; }
    }
    function lsSet(key, obj) {
        try {
            if (typeof localStorage === 'undefined' || !localStorage) return false;
            localStorage.setItem(CACHE_NS + key, JSON.stringify(obj));
            return true;
        } catch (e) { return false; }
    }
    function cacheStatus() {
        var q = lsGet('quakes'), w = lsGet('weather');
        return {
            quakes: q ? { fetchedAt: q.fetchedAt, ageMin: Math.round((Date.now() - q.fetchedAt) / 60000) } : null,
            weather: w ? { fetchedAt: w.fetchedAt, ageMin: Math.round((Date.now() - w.fetchedAt) / 60000) } : null
        };
    }

    /* --------------------------------------- USGS-Geometri e -> Ereignisliste */
    /* Reine Funktion: testbar ohne DOM/THREE/Netzwerk */
    function ingestQuakeGeoJson(json, meta) {
        meta = meta || {};
        if (!json || !json.features || !Array.isArray(json.features)) {
            return { ok: false, error: 'Ungültiges GeoJSON', items: [] };
        }
        var items = [];
        for (var i = 0; i < json.features.length; i++) {
            var f = json.features[i];
            var p = f.properties || {};
            var c = f.geometry && f.geometry.coordinates;
            if (!c || c.length < 3 || typeof p.mag !== 'number') continue;
            items.push({
                id: 'usgs-' + (f.id || i),
                name: p.title || p.place || 'Erdbeben',
                place: p.place || '',
                lat: c[1], lon: c[0], depth: c[2],
                mag: p.mag,
                time: p.time || 0,
                tsunami: !!p.tsunami,
                sig: p.sig || 0,
                source: meta.source || USGS_URL,
                dataKind: meta.offline ? 'OFFLINE_CACHED' : 'LIVE'
            });
        }
        items.sort(function (a, b) { return b.time - a.time; });
        /* Etappe 2: harte Obergrenze — API liefert bis zu 40 Ereignisse,
           livedata deckelt hier direkt (quake.js begrenzt zusaetzlich). */
        var MAX_EVENTS = 40;
        var truncated = items.length > MAX_EVENTS;
        if (truncated) items = items.slice(0, MAX_EVENTS);
        return { ok: true, items: items, count: items.length, truncated: truncated };
    }

    /* --------------------------------------------------------- fetch-Wrapper */
    function makeFetch() {
        if (typeof fetch === 'function') return fetch;
        return null;
    }

    function fetchQuakes(minMag) {
        var f = makeFetch();
        var url = USGS_URL + (minMag ? '?minmag=' + minMag : '');
        if (!f) {
            /* Kein fetch (Node/Test): Cache versuchen */
            return fromCacheQuakes('fetch nicht verfügbar');
        }
        return f(url, { method: 'GET' }).then(function (r) {
            if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
            return r.json();
        }).then(function (json) {
            var res = ingestQuakeGeoJson(json, { source: url });
            if (!res.ok) return fromCacheQuakes(res.error);
            state.quakes = {
                items: res.items, fetchedAt: Date.now(), source: url,
                offline: false, error: '', count: res.count
            };
            lsSet('quakes', state.quakes);
            emit('quakes', state.quakes);
            emit('status', { layer: 'quakes', status: 'ok', count: res.count });
            return state.quakes;
        }).catch(function (err) {
            return fromCacheQuakes(String(err && err.message || err));
        });
    }

    function fromCacheQuakes(reason) {
        var cached = lsGet('quakes');
        if (cached && cached.items && cached.items.length) {
            state.quakes = {
                items: cached.items, fetchedAt: cached.fetchedAt, source: cached.source,
                offline: true, error: reason || '', count: cached.items.length
            };
            emit('quakes', state.quakes);
            emit('status', { layer: 'quakes', status: 'offline_cache', reason: reason });
            return Promise.resolve(state.quakes);
        }
        state.quakes = { items: [], fetchedAt: 0, source: USGS_URL, offline: false, error: reason || 'unbekannt', count: 0 };
        emit('status', { layer: 'quakes', status: 'error', reason: reason });
        return Promise.resolve(state.quakes);
    }

    function fetchWeather(lat, lon) {
        var f = makeFetch();
        /* B2: Race-Schutz — jede fetchWeather erhält eine eindeutige Request-ID;
           Antworten veralteter Request-IDs werden verworfen (Mode-Wechsel oder
           neueres Epizentrum dürfen nicht überschrieben werden). */
        var reqId = ++weatherReqSeq;
        lat = (typeof lat === 'number') ? lat : 52.52;
        lon = (typeof lon === 'number') ? lon : 13.41;
        var url = METEO_URL + '?latitude=' + lat.toFixed(2) + '&longitude=' + lon.toFixed(2) +
            '&current=temperature_2m,relative_humidity_2m,precipitation,surface_pressure,' +
            'weather_code,wind_speed_10m,wind_direction_10m&timezone=auto';
        if (!f) return Promise.resolve(fromCacheWeather('fetch nicht verfügbar', lat, lon));
        return f(url, { method: 'GET' }).then(function (r) {
            if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
            return r.json();
        }).then(function (json) {
            if (reqId !== weatherReqSeq || mode !== 'live') return null; /* veraltete Antwort */
            if (!json || !json.current) throw new Error('Ungültige Antwort');
            var key = lat.toFixed(2) + ',' + lon.toFixed(2);
            var wmo = wmoDescribe(json.current.weather_code); /* B3: explizites Mapping */
            var rec = {
                lat: lat, lon: lon,
                temp: json.current.temperature_2m,
                humidity: json.current.relative_humidity_2m,
                precip: json.current.precipitation,
                pressure: json.current.surface_pressure,
                wind: json.current.wind_speed_10m,
                windDir: json.current.wind_direction_10m,
                weatherCode: (wmo.known ? wmo.code : null),
                weatherText: wmo.text,
                weatherIcon: wmo.icon,
                time: json.current.time,
                fetchedAt: Date.now(),
                source: url,
                dataKind: 'LIVE'
            };
            state.weather.items[key] = rec;
            state.weather.lastKey = key;
            state.weather.fetchedAt = rec.fetchedAt;
            state.weather.source = url;
            state.weather.offline = false;
            state.weather.error = '';
            lsSet('weather:' + key, rec);
            emit('weather', state.weather);
            emit('status', { layer: 'weather', status: 'ok', key: key });
            return rec;
        }).catch(function (err) {
            if (reqId !== weatherReqSeq) return null; /* veralteter Fehler */
            return fromCacheWeather(String(err && err.message || err), lat, lon);
        });
    }

    function fromCacheWeather(reason, lat, lon) {
        /* B1: NICHT mehr hart Berlin. Priorität:
           1) angefragter Ort, 2) zuletzt abgefragter Ort (lastKey),
           3) beliebiger vorhandener Cache-Eintrag. */
        var key = (typeof lat === 'number' && typeof lon === 'number')
            ? lat.toFixed(2) + ',' + lon.toFixed(2)
            : (state.weather.lastKey || null);
        var cached = null, cachedKey = key;
        if (key) cached = lsGet('weather:' + key);
        if (!cached) {
            /* Fallback 1: bereits geladene items */
            for (var k in state.weather.items) { cachedKey = k; cached = state.weather.items[k]; break; }
        }
        if (!cached && typeof localStorage !== 'undefined' && localStorage) {
            /* Fallback 2: localStorage nach weather:-Keys scannen */
            for (var i = 0; i < localStorage.length; i++) {
                var lk = localStorage.key(i);
                if (lk && lk.indexOf(CACHE_NS + 'weather:') === 0) {
                    cachedKey = lk.slice(CACHE_NS.length + 'weather:'.length);
                    cached = lsGet('weather:' + cachedKey);
                    if (cached) break;
                }
            }
        }
        state.weather.error = reason || '';
        if (cached) {
            cached.dataKind = 'OFFLINE_CACHED';
            state.weather.items[cachedKey] = cached;
            state.weather.lastKey = cachedKey;
            state.weather.offline = true;
            /* fetchedAt = Zeitstempel DES Cache-Eintrags (B1): veralteter Cache darf
               nicht als frisch gelten. */
            state.weather.fetchedAt = cached.fetchedAt || 0;
            state.weather.source = cached.source || state.weather.source;
            emit('weather', state.weather);
            emit('status', { layer: 'weather', status: 'offline_cache', reason: reason });
            return Promise.resolve(cached);
        }
        emit('status', { layer: 'weather', status: 'error', reason: reason });
        return Promise.resolve(null);
    }

    /* ------------------------------------------------------------- Modus-Regler */
    function setMode(m) {
        var next = (m === 'live' || m === 'simulation') ? m : 'simulation';
        if (next === mode) return mode;
        mode = next;
        emit('mode', { mode: mode });
        if (mode === 'live') {
            fetchQuakes(1.0).then(function () {
                /* Wetter am Epizentrum des stärksten aktuellen Bebens */
                var strongest = state.quakes.items[0];
                fetchWeather(strongest ? strongest.lat : 52.52, strongest ? strongest.lon : 13.41);
            });
            startAutoRefresh();
        } else {
            stopAutoRefresh();
        }
        return mode;
    }
    function getMode() { return mode; }

    function startAutoRefresh() {
        stopAutoRefresh();
        state.autoRefresh = setInterval(function () {
            if (mode !== 'live') { stopAutoRefresh(); return; }
            fetchQuakes(1.0);
        }, REFRESH_MS);
    }
    function stopAutoRefresh() {
        if (state.autoRefresh) { clearInterval(state.autoRefresh); state.autoRefresh = null; }
    }

    /* ------------------------------------------------------------------ Export */
    var LiveData = {
        USGS_URL: USGS_URL,
        METEO_URL: METEO_URL,
        setMode: setMode,
        getMode: getMode,
        on: on,
        off: off,
        emit: emit,
        fetchQuakes: fetchQuakes,
        fetchWeather: fetchWeather,
        ingestQuakeGeoJson: ingestQuakeGeoJson,
        cacheStatus: cacheStatus,
        wmoDescribe: wmoDescribe,
        startAutoRefresh: startAutoRefresh,
        stopAutoRefresh: stopAutoRefresh,
        dispose: function () { stopAutoRefresh(); listeners.length = 0; },
        get quakes() { return state.quakes; },
        get weather() { return state.weather; }
    };

    global.LiveData = LiveData;
    if (typeof module !== 'undefined' && module.exports) module.exports = LiveData;
})(typeof window !== 'undefined' ? window : globalThis);
