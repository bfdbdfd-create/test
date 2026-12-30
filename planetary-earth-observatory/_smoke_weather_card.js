/* Stage 12c + Audit-B3 Smoke-Test: Wetter-Karte (Open-Meteo) in index.html
   Prueft: Struktur-Verdrahtung, B3-Mapping-Anbindung (LiveData.wmoDescribe), Inline-Syntax. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const dir = path.resolve(__dirname);
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const livedataSrc = fs.readFileSync(path.join(dir, 'livedata.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('OK  ', name); }
  else { fail++; console.log('FAIL', name); }
}

/* 1. Struktur: Elemente + Verdrahtung */
ok('wetter-karte Container', html.includes('id="live-weather-card"'));
ok('wetter-icon', html.includes('id="live-weather-icon"'));
ok('wetter-place', html.includes('id="live-weather-place"'));
ok('wetter-badge', html.includes('id="live-weather-badge"'));
ok('wetter-desc', html.includes('id="live-weather-desc"'));
ok('wetter-grid', html.includes('id="live-weather-grid"'));
ok('wetter-time', html.includes('id="live-weather-time"'));
ok('renderWeatherCard definiert', /function renderWeatherCard\(rec\)/.test(html));
ok('wmoInfo definiert (nutzt LiveData.wmoDescribe)', /function wmoInfo\(rec\)/.test(html) && html.includes('w.wmoDescribe'));
ok('badge Unterscheidet LIVE vs Cache', html.includes("'LIVE'") && html.includes("'CACHE (offline)'"));
ok('cbW-Toggle blendet Karte aus', /if \(cbW\) cbW\.addEventListener/.test(html) && /wCard\.style\.display = 'none'/.test(html));
ok('live:weather Event verdrahtet', /ev\.type === 'weather'/.test(html));
ok('Mode-Wechsel versteckt Karte', html.includes("ev.payload.mode !== 'live' && wCard"));
ok('fehlende Texte beseitigt (kein NICT)', !html.includes('NICT'));

/* B3: altes lokales Index-Clamp-Array entfernt */
ok('kein lokales WMO-Clamp-Array mehr in index.html', !/var WMO = \[/.test(html));
ok('kein "best = WMO[i]" mehr', !html.includes('best = WMO[i]'));

/* 2. Inline-Script extrahieren und Syntax pruefen */
const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
ok('Inline-Script vorhanden', scripts.length >= 1);
let syntaxOk = true;
for (const s of scripts) {
  try { new vm.Script(s); } catch (e) { syntaxOk = false; console.log('   Syntaxfehler:', e.message); }
}
ok('Inline-Script Syntax OK', syntaxOk);

/* 3. B3-Mapping-Logik isoliert ausfuehren: echte livedata.js wmoDescribe */
const ctx = { window: {}, console };
ctx.globalThis = ctx;
ctx.window.LiveData = undefined;
vm.createContext(ctx);
const mod = { exports: {} };
vm.runInContext(livedataSrc, ctx);
const LiveData = ctx.window.LiveData || ctx.LiveData || mod.exports;
ok('livedata.js exportiert wmoDescribe', typeof LiveData.wmoDescribe === 'function');
if (typeof LiveData.wmoDescribe === 'function') {
  ok('WMO 0 -> Klar + Sonne', LiveData.wmoDescribe(0).text === 'Klar' && LiveData.wmoDescribe(0).icon === '☀️');
  ok('WMO 3 -> Bedeckt', LiveData.wmoDescribe(3).text === 'Bedeckt');
  ok('WMO 61 -> Leichter Regen', LiveData.wmoDescribe(61).text === 'Leichter Regen');
  ok('WMO 95 -> Gewitter', LiveData.wmoDescribe(95).text === 'Gewitter');
  ok('WMO 99 -> Gewitter mit Hagel', LiveData.wmoDescribe(99).text === 'Gewitter mit Hagel');
  /* Audit-Kernpunkt: unbekannte Codes NICHT als Gewitter/Hagel */
  ok('WMO 999 -> Unbekannt (nicht Gewitter/Hagel)', LiveData.wmoDescribe(999).text !== 'Gewitter mit Hagel' && LiveData.wmoDescribe(999).known === false);
  ok('WMO null -> Unbekannt', LiveData.wmoDescribe(null).known === false);
}

/* 4. index.html wmoInfo-Adapter isoliert ausfuehren */
const adapter = html.match(/function wmoInfo\(rec\) \{[\s\S]*?\n  \}/);
ok('wmoInfo-Adapter extrahierbar', !!adapter);
if (adapter) {
  const actx = { window: { LiveData: LiveData } };
  vm.createContext(actx);
  vm.runInContext(adapter[0] + '\nthis.wmoInfo = wmoInfo;', actx);
  ok('Adapter: rec mit Code 61 -> richtiger Text', actx.wmoInfo({ weatherCode: 61 }).text === 'Leichter Regen');
  ok('Adapter: rec mit Code 999 -> Unbekannt', actx.wmoInfo({ weatherCode: 999 }).known === false);
}

console.log('---');
console.log('ERGEBNIS:', pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);