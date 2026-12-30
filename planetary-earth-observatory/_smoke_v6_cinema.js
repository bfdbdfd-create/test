/* V6-Smoke: Cinematic Observatory — Documentary-Fade-Events,
   Letterbox-Verdrahtung in main.js, erzählte Narrationen in cine_engine.js. */
'use strict';
var fs = require('fs');
var passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; console.log('  FAIL', name); }
}

console.log('== V6: cine_engine.js ==');
var ce = fs.readFileSync('cine_engine.js', 'utf8');
check('documentary:fade Event emittiert (in)', /e\.emit\('documentary:fade', \{ phase: 'in'/.test(ce));
check('documentary:fade Event emittiert (out)', /e\.emit\('documentary:fade', \{ phase: 'out'/.test(ce));
check('Fade-in vor Scene-Start', /phase: 'in'[\s\S]{0,120}documentary:scene/.test(ce));
check('Narration ohne Tippfehler (Atmosphäre)', /label: 'Atem der Atmosphäre'/.test(ce));
check('Narration temperiert (Golfstrom)', /temperiert das Klima Europas/.test(ce));
check('Narration einzigartiger Moment', /Ein einzigartiger Moment/.test(ce));

console.log('== V6: main.js Letterbox + Fade ==');
var m = fs.readFileSync('main.js', 'utf8');
check('letterboxBar-Funktion', /function letterboxBar\(top\)/.test(m));
check('Balken cine-bar Klasse', /className = 'cine-bar'/.test(m));
check('setCinemaBars (9vh)', /setCinemaBars\(on\)/.test(m) && /9vh/.test(m));
check('softFade-Overlay', /function softFade\(\)/.test(m) && /cine-fade/.test(m));
check('fade-Handler verdrahtet', /CineEngine\.on\('documentary:fade'/.test(m));
check('fade-in setzt Balken', /phase === 'in'\) setCinemaBars\(true\)/.test(m));
check('documentary:end schaltet Balken aus', /documentary:end[\s\S]{0,200}setCinemaBars\(false\)/.test(m));
check('Overlays pointer-events:none', /pointer-events:none/.test(m));

console.log('== V6: Laufzeit-Check der Engine (Node, ohne DOM) ==');
global.window = global;
require('./cine_engine.js');
check('CineEngine exportiert playDocumentary', typeof CineEngine.playDocumentary === 'function');
check('CineEngine exportiert tween/emit', typeof CineEngine.tween === 'function' && typeof CineEngine.emit === 'function');
/* Fade-Event fließt durch den Bus: */
var gotFade = [];
CineEngine.on('documentary:fade', function (p) { gotFade.push(p.phase); });
CineEngine.emit('documentary:fade', { phase: 'in', id: 'x' });
check('Bus liefert fade-Events', gotFade.length === 1 && gotFade[0] === 'in');

console.log('\nErgebnis: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);