/* Integrationstest (Audit Phase 3/4): livedata.js — B1 Cache-Key/Offline-Wiederherstellung,
 * B2 Scheduler/Race-Schutz, B3 WMO-Mapping. Laedt die ECHTE livedata.js (Module-Export)
 * in Node mit Stubs fuer fetch + localStorage. */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const Module = require('module');

const dir = path.resolve(__dirname);
const src = fs.readFileSync(path.join(dir, 'livedata.js'), 'utf8');

/* ---------------- Loader: livedata.js mit Stubs ausfuehren ---------------- */
function loadLiveData(opts) {
    opts = opts || {};
    const store = Object.create(null);
    const timers = new Map();
    let timerSeq = 1;
    const g = {
        fetch: opts.fetch || (function () { throw new Error('kein fetch-Stub'); }),
        localStorage: {
            getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
            setItem: (k, v) => { store[k] = String(v); },
            removeItem: (k) => { delete store[k]; },
            key: (i) => Object.keys(store)[i] || null,
            get length() { return Object.keys(store).length; }
        },
        console: console,
        setInterval: (fn, ms) => { const t = timerSeq++; timers.set(t, { fn, ms }); return t; },
        clearInterval: (t) => { timers.delete(t); },
        Date: Date, Math: Math, Promise: Promise, JSON: JSON, Error: Error
    };
    g.window = g;
    g.globalThis = g;
    const wrapper = new Function(
        'window', 'globalThis', 'fetch', 'localStorage', 'setInterval', 'clearInterval', 'console', 'module', 'exports',
        src
    );
    const mod = { exports: {} };
    wrapper(g, g, g.fetch, g.localStorage, g.setInterval, g.clearInterval, console, mod, mod.exports);
    return { LiveData: mod.exports, store, timers };
}

function okFetch(url) {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
        current: { temperature_2m: 12.3, relative_humidity_2m: 71, precipitation: 0.2,
            surface_pressure: 1013, weather_code: 61, wind_speed_10m: 14.2,
            wind_direction_10m: 250, time: '2026-12-30T12:00' }
    }) });
}

(async function main() {
    /* ---------- Test 1: WMO-Mapping (B3) ---------- */
    {
        const { LiveData } = loadLiveData();
        const cases = [0, 3, 61, 85, 95, 99, 42, 100, 999, null, undefined, 'x'];
        const res = cases.map((c) => LiveData.wmoDescribe(c));
        assert.strictEqual(res[0].text, 'Klar');
        assert.strictEqual(res[1].text, 'Bedeckt');
        assert.strictEqual(res[2].text, 'Leichter Regen');
        assert.strictEqual(res[3].text, 'Leichte Schneeschauer');
        assert.strictEqual(res[4].text, 'Gewitter');
        assert.strictEqual(res[5].text, 'Gewitter mit Hagel');
        /* Kritischer Audit-Punkt: unbekannte Codes duerfen NICHT als
           'Gewitter mit Hagel' interpretiert werden */
        assert.strictEqual(res[6].known, false, '42 -> unknown');
        assert.strictEqual(res[6].text, 'Unbekannter Wettercode');
        assert.strictEqual(res[7].known, false, '100 -> unknown');
        assert.notStrictEqual(res[7].text, 'Gewitter mit Hagel', '100 nicht als Gewitter/Hagel');
        assert.strictEqual(res[8].known, false);
        assert.strictEqual(res[9].known, false);
        assert.strictEqual(res[10].known, false);
        assert.strictEqual(res[11].known, false);
        /* alle WMO-Codes 0..99 laut Tabelle vorhanden? */
        const required = [0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99];
        for (const c of required) {
            assert.strictEqual(LiveData.wmoDescribe(c).known, true, 'Code ' + c + ' gemappt');
        }
        console.log('B3 WMO-Mapping OK (vollstaendige Codes + ehrliche Unbekannt-Behandlung)');
    }

    /* ---------- Test 2: Live-Abruf schreibt Cache unter dem abgefragten Ort (B1) ---------- */
    {
        const { LiveData, store } = loadLiveData({ fetch: okFetch });
        LiveData.setMode('live');
        const rec = await LiveData.fetchWeather(35.68, 139.76);
        assert.ok(rec, 'rec geliefert');
        assert.ok(store['peo.livedata.weather:35.68,139.76'], 'Cache-Key = abgefragter Ort');
        assert.ok(!store['peo.livedata.weather:52.52,13.41'], 'KEIN Berlin-Cache-Key');
        assert.strictEqual(rec.dataKind, 'LIVE');
        assert.ok(rec.fetchedAt > 0, 'rec.fetchedAt gesetzt');
        assert.strictEqual(rec.lat, 35.68);
        assert.strictEqual(rec.weatherText, 'Leichter Regen', 'Text aus livedata-Mapping');
        assert.strictEqual(rec.weatherCode, 61);
        assert.strictEqual(LiveData.weather.lastKey, '35.68,139.76', 'lastKey gesetzt');
        console.log('B1 Live-Cache-Key OK (ortsspezifisch, kein Berlin, fetchedAt+Text am Record)');
    }

    /* ---------- Test 3: Offline-Wiederherstellung vom ORT des letzten Abrufs (B1) ---------- */
    {
        const cacheRec = {
            lat: 35.68, lon: 139.76, temp: 9.9, weatherCode: 2, weatherText: 'Teilweise bewoelkt',
            time: '2026-12-29T08:00', fetchedAt: 1735459200000, source: 'test', dataKind: 'LIVE'
        };
        const failing = () => Promise.reject(new Error('Netzwerkfehler'));
        const { LiveData, store } = loadLiveData({ fetch: failing });
        store['peo.livedata.weather:35.68,139.76'] = JSON.stringify(cacheRec);
        /* WICHTIG: kein Berlin-Eintrag im Store -> alter Code wuerde null liefern */
        const rec = await LiveData.fetchWeather(35.68, 139.76);
        assert.ok(rec, 'Offline: Wiederherstellung geliefert');
        assert.strictEqual(rec.dataKind, 'OFFLINE_CACHED');
        assert.strictEqual(rec.temp, 9.9, 'Cache-Werte uebernommen');
        assert.strictEqual(rec.fetchedAt, 1735459200000, 'fetchedAt = Cache-Eintrags-Zeitstempel');
        assert.strictEqual(LiveData.weather.offline, true);
        assert.strictEqual(LiveData.weather.fetchedAt, 1735459200000,
            'state.fetchedAt aus Cache-Eintrag (nicht Date.now)');
        /* Ohne Cache ueberhaupt: ehrliches Ergebnis, KEIN Berlin-Fallback */
        const { LiveData: LD2 } = loadLiveData({ fetch: failing });
        const rec2 = await LD2.fetchWeather(40.71, -74.0);
        assert.strictEqual(rec2, null, 'ohne Cache: null (kein Berlin-Fallback)');
        assert.ok(LD2.weather.error, 'ohne Cache: Fehler ehrlich gemeldet');
        console.log('B1 Offline-Wiederherstellung OK (ortsspezifisch, fetchedAt aus Cache, kein Berlin-Fallback)');
    }

    /* ---------- Test 4: Scheduler — Timer-Cleanup (B2) ---------- */
    {
        const { LiveData, timers } = loadLiveData({ fetch: okFetch });
        LiveData.setMode('live');
        assert.strictEqual(timers.size >= 1, true, 'live: Timer gestartet');
        LiveData.setMode('simulation');
        assert.strictEqual(timers.size, 0, 'simulation: Timer gestoppt');
        LiveData.setMode('live');
        const n = timers.size;
        assert.ok(n <= 1, 'live: hoechstens ein Timer');
        LiveData.dispose();
        assert.strictEqual(timers.size, 0, 'dispose(): alle Timer gestoppt');
        console.log('B2 Scheduler OK (Timer-Cleanup bei simulation + dispose, kein Timer-Leak)');
    }

    /* ---------- Test 5: Race-Schutz fetchWeather (B2) ---------- */
    {
        function mkWeather(code, time) {
            return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
                current: { temperature_2m: 1, relative_humidity_2m: 1, precipitation: 0,
                    surface_pressure: 1000, weather_code: code, wind_speed_10m: 1,
                    wind_direction_10m: 0, time: time }
            }) });
        }
        /* langsame Anfrage (Tokio) startet FRUEHER, schnelle (Paris) kommt SPAETER
           zurueck — die langsamere darf state NICHT ueberschreiben */
        const slowFetch = (url) => {
            if (url.indexOf('open-meteo') !== -1) {
                if (url.indexOf('35.68') !== -1) {
                    /* 6 Mikrotask-Ticks Verzoegerung */
                    let p = mkWeather(0, 'slow');
                    for (let i = 0; i < 6; i++) p = p.then((v) => v);
                    return p;
                }
                return mkWeather(3, 'fast');
            }
            return okFetch(url);
        };
        const { LiveData } = loadLiveData({ fetch: slowFetch });
        LiveData.setMode('live');
        const p1 = LiveData.fetchWeather(35.68, 139.76); /* langsam, startet zuerst */
        await new Promise((r) => setTimeout(r, 0));
        const p2 = LiveData.fetchWeather(48.85, 2.35);   /* schnell */
        const r1 = await p1, r2 = await p2;
        assert.strictEqual(r2.time, 'fast', 'schnellere (neuere) Anfrage abgeschlossen');
        assert.strictEqual(LiveData.weather.lastKey, '48.85,2.35',
            'lastKey = neuere Anfrage (veraltete Antwort verworfen)');
        console.log('B2 Race-Schutz OK (veraltete Antwort ueberschreibt lastKey/state nicht)');
    }

    console.log('LIVEDATA-INTEGRATION OK (B1 + B2 + B3)');
})().catch((e) => { console.error('FEHLER:', e); process.exit(1); });