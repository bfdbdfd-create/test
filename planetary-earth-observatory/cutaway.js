/* =============================================================================
   PLANETARY EARTH OBSERVATORY — cutaway.js
   Etappe 2d: Erdinneres-Querschnitt (Cutaway)

   Mechanik:
   - Die Erdoberfläche (earthMat aus main.js) erhält per onBeforeCompile einen
    Weltraum-basierten Discard: Fragmente mit worldPos.x > uCutX verworfen.
     uCutX = 2  => aus, uCutX in [-0.5, 1) => Schnitt tief im Planeten.
   - Im Inneren: verschachtelte Kugelschalen (Mantel 0.998, Außenkern 0.55,
     Innenkern 0.19) mit DoubleSide + identischem Discard. Der Blick in die
     Öffnung trifft zuerst die Fernseite des Innenkerns (hell), dann Außenkern
     (orange), dann Mantel (dunkles Gestein) — so entsteht die ringförmige
     Querschnitts-Ansicht natürlich aus der Geometrie.
   - Mantel mit animiertem Konvektionsschimmer (FBM-Noise, uTime).
   - Wolken werden bei aktivem Schnitt ausgeblendet (würden über der Öffnung
     schweben). Atmosphäre bleibt unangetastet (Limschein-Glühen).
   - UI wird dynamisch ins Steuer-Panel gehängt: Slider #cutaway (0..100),
     Label #v-cutaway, Legende.

   Illustratives Edukatonsmodell: Radien skaliert (echtes Verhältnis:
   Mantelbasis ~0.995 R, Außenkerngrenze ~0.55 R, Innenkerngrenze ~0.19 R —
   hier Mantel 0.998 für randlose Öffnungabdeckung).
   ============================================================================= */
(function (global) {
    'use strict';

    var U_CUT = { value: 2.0 };   // geteilte Uniform: world-x-Schwelle (2 = aus)
    var cutActive = false;
    var cloudsRef = null;

    /* ---------- GLSL-Bausteine ---------- */

    var NOISE_GLSL = [
        'float chash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }',
        'float cnoise(vec3 p){',
        '  vec3 i = floor(p); vec3 f = fract(p); f = f*f*(3.0-2.0*f);',
        '  float a = chash(i), b = chash(i+vec3(1,0,0)), c = chash(i+vec3(0,1,0)), d = chash(i+vec3(1,1,0));',
        '  float e = chash(i+vec3(0,0,1)), g = chash(i+vec3(1,0,1)), h = chash(i+vec3(0,1,1)), k = chash(i+vec3(1,1,1));',
        '  return mix(mix(mix(a,b,f.x), mix(c,d,f.x), f.y), mix(mix(e,g,f.x), mix(h,k,f.x), f.y), f.z);',
        '}',
        'float cfbm(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s += a*cnoise(p); p *= 2.1; a *= 0.5; } return s; }'
    ].join('\n');

    var CUT_VARY_VS = 'varying vec3 vCutWPos;\n';
    var CUT_VS_INJECT = 'void main(){ vCutWPos = (modelMatrix * vec4(position, 1.0)).xyz;';
    var CUT_FS_PARS = 'varying vec3 vCutWPos;\nuniform float uCutX;\n';
    var CUT_FS_INJECT = 'void main(){ if (uCutX < 1.5 && vCutWPos.x > uCutX) discard;';

    function patchShader(shader) {
        if (shader.vertexShader.indexOf('void main(){') < 0) {
            console.warn('cutaway: "void main(){"-Anker nicht gefunden (vertex).');
            return;
        }
        shader.vertexShader = CUT_VARY_VS + shader.vertexShader.replace('void main(){', CUT_VS_INJECT);
        if (shader.fragmentShader.indexOf('void main(){') >= 0) {
            shader.fragmentShader = CUT_FS_PARS + shader.fragmentShader.replace('void main(){', CUT_FS_INJECT);
        }
    }

    /* ---------- Innere Schalen ---------- */

    function shellMaterial(fragBody, radius) {
        var mat = new THREE.ShaderMaterial({
            uniforms: {
                uCutX: U_CUT,
                uTime: { value: 0 },
            },
            vertexShader:
                'varying vec3 vCutWPos;\n' +
                'varying vec3 vPos;\n' +
                'void main(){ vCutWPos = (modelMatrix * vec4(position, 1.0)).xyz; vPos = position; ' +
                'gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader:
                CUT_FS_PARS + '\n' + 'varying vec3 vPos;\n' +
                'uniform float uTime;\n' + NOISE_GLSL + '\n' +
                'void main(){\n' +
                '  if (uCutX < 1.5 && vCutWPos.x > uCutX) discard;\n' +
                fragBody + '\n' +
                '}',
            side: THREE.DoubleSide,
        });
        mat.onBeforeRender = function () {
            mat.uniforms.uTime.value = performance.now() * 0.001;
        };
        return mat;
    }

    /* Mantel: Basalt-Gestein + RADIALER thermischer Gradient (V3: tieferer
       Bereich wärmer -> rot-stichiger zu kühl-bräunlich nach oben) plus
       rotierender Konvektionsschimmer. Radius >= 0 (Modellobjekt, kein Messdaten-Implicit). */
    var MANTLE_FRAG = [
        'vec3 p = normalize(vPos);',
        'float depth = 1.0 - smoothstep(0.55, 0.998, length(vPos));',
        'vec3 coldRock = mix(vec3(0.10, 0.06, 0.05), vec3(0.22, 0.11, 0.07), cfbm(p * 6.0));',
        'vec3 hotRock  = mix(vec3(0.38, 0.12, 0.05), vec3(0.55, 0.20, 0.07), cfbm(p * 9.0));',
        'vec3 rock = mix(coldRock, hotRock, depth);',
        'float n = cfbm(p * 5.0 + vec3(0.0, uTime * 0.05, 0.0));',
        'float n2 = cfbm(p * 11.0 - vec3(uTime * 0.03, 0.0, 0.0));',
        'float heat = smoothstep(0.45, 0.85, n * 0.65 + n2 * 0.35) * (0.35 + 0.65 * depth);',
        'vec3 glow = vec3(1.0, 0.30, 0.06);',
        'vec3 col = mix(rock, glow, heat * 0.55);',
        'gl_FragColor = vec4(col, 1.0);'
    ].join('\n');

    /* Außenkern: flüssiges, pulsierendes Orange */
    var OUTCORE_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cfbm(p * 7.0 + vec3(uTime * 0.08));',
        'float pulse = 0.85 + 0.15 * sin(uTime * 0.7);',
        'vec3 col = mix(vec3(1.0, 0.42, 0.05), vec3(1.0, 0.72, 0.18), n) * pulse;',
        'gl_FragColor = vec4(col, 1.0);'
    ].join('\n');

    /* Innenkern: fast weißlich-gelb, feines Korn */
    var INCORE_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cnoise(p * 24.0 + vec3(uTime * 0.05));',
        'vec3 col = mix(vec3(1.0, 0.92, 0.55), vec3(1.0, 0.99, 0.85), n);',
        'gl_FragColor = vec4(col, 1.0);'
    ].join('\n');

    /* ---- Stage 7: weitere Innere-Strukturen (schematisches EDU-Modell) ----
       Alle radiometrisch skaliert (Illustrativ, dataKind=MODEL). Bewusst
       separate Schalen-Meshes statt Ray-Marching: keine aufwendige GPU-
       Technik ohne Messung; die Schalen-Optik trägt die Anforderungen. */

    /* Lithosphäre: dünne, kalte, bräunlich-graue Krusten-Hülle (0.998–0.985) */
    var LITHO_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cfbm(p * 9.0);',
        'vec3 rock = mix(vec3(0.20, 0.16, 0.13), vec3(0.32, 0.26, 0.20), n);',
        'gl_FragColor = vec4(rock, 1.0);'
    ].join('\n');

    /* Übergangszone (410–660 km): bläulich, subtile Unruhe (0.985–0.80) */
    var TRANS_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cnoise(p * 6.0 + vec3(uTime * 0.02));',
        'float band = 0.5 + 0.5 * sin(p.y * 40.0 + uTime * 0.3);',
        'vec3 col = mix(vec3(0.10, 0.20, 0.34), vec3(0.16, 0.30, 0.46), n * 0.7 + band * 0.3);',
        'gl_FragColor = vec4(col, 1.0);'
    ].join('\n');

    /* Mantel-Plume: aufsteigender, heißer Kegel (animiert) — an 2 festen Stellen */
    var PLUME_FRAG = [
        'vec3 p = normalize(vPos);',
        'float up = smoothstep(-0.2, 1.0, p.y);',           // nur Oberhalb -> Plume steigt
        'float n = cfbm(p * 4.0 + vec3(0.0, uTime * 0.15, 0.0));',
        'float heat = up * (0.5 + 0.5 * n);',
        'vec3 col = mix(vec3(0.9, 0.25, 0.05), vec3(1.0, 0.7, 0.2), heat);',
        'gl_FragColor = vec4(col, heat * 0.85);'
    ].join('\n');

    /* Subduktion: schiefe, tauchende kalte Platte (dunkel, kühle Färbung).
       V3: warmes Aufheizung-Band am oberen (eintauchenden) Rand -> liest sich
       als kalte Platte, die im Mantel langsam aufgewärmt wird (illustrativ). */
    var SUBDUCT_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cnoise(p * 8.0);',
        'vec3 cold = mix(vec3(0.05, 0.08, 0.14), vec3(0.12, 0.16, 0.22), n);',
        'float warmEdge = smoothstep(0.72, 0.86, length(vPos));',
        'cold = mix(cold, vec3(0.45, 0.20, 0.10), warmEdge * 0.5);',
        'gl_FragColor = vec4(cold, 1.0);'
    ].join('\n');

    /* Mittelozeanischer Rücken: heller Rift-Graben (warm, aufbrechend) */
    var RIDGE_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cnoise(p * 12.0 + vec3(uTime * 0.04));',
        'vec3 hot = mix(vec3(0.5, 0.2, 0.08), vec3(0.85, 0.45, 0.15), n);',
        'gl_FragColor = vec4(hot, 1.0);'
    ].join('\n');

    /* ---------- Stage 7: Geometrie-Helfer für neue Schichten ---------- */

    // Mantel-Plume: aufsteigender Kegel (oben), animiert
    function makePlume(px, py, pz) {
        var geo = new THREE.ConeGeometry(0.12, 0.55, 24, 8, true);
        var mat = shellMaterial(PLUME_FRAG);
        mat.transparent = true;
        mat.depthWrite = false;
        var m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        m.scale.set(1, 1.6, 1);       // länglicher Kegel
        m.renderOrder = 4;
        return m;
    }

    // Subduktion: schiefe, tauchende Platte (Partialsphäre-Segment)
    function makeSubduction() {
        var geo = new THREE.SphereGeometry(0.86, 32, 16, 0, Math.PI * 0.6, Math.PI * 0.25, Math.PI * 0.35);
        var mat = shellMaterial(SUBDUCT_FRAG);
        var m = new THREE.Mesh(geo, mat);
        m.rotation.z = -0.5;          // schräg eintauchend
        m.renderOrder = 0;
        return m;
    }

    // Mittelozeanischer Rücken: heller Rift-Chunk (Partialsphäre)
    function makeRidge() {
        var geo = new THREE.SphereGeometry(0.90, 24, 12, 0, Math.PI * 0.5, Math.PI * 0.4, Math.PI * 0.2);
        var mat = shellMaterial(RIDGE_FRAG);
        var m = new THREE.Mesh(geo, mat);
        m.rotation.y = 0.8;
        m.renderOrder = 0;
        return m;
    }

    /* ---------- Interaction-Targets (Stage 7) ---------- */
    var interactionRegistered = false;

    function regTarget(mesh, key, name, meta) {
        if (!global.__earthScene || !global.__earthScene.interaction) return null;
        /* FIX (Integration Audit A1): interaction.register() erwartet ein EINZIGES
           Objekt {id, object, ...} (interaction.js:129), keine 3-Argument-Signatur.
           Vorher schlug daher JEDE Cutaway-Registrierung still fehl.
           Zusaetzlich: Plumes haben denselben Typ-Schluessel -> eindeutige ID pro
           Mesh (plume_a / plume_b), module:'cutaway' fuer unregisterModule(),
           und ein object-Referenz-Feld. */
        var m = meta || {};
        var id = 'cutaway:' + key;
        if (byIdIds[id]) id = 'cutaway:' + key + ':' + (shellSeq++);
        byIdIds[id] = true;
        try {
            return global.__earthScene.interaction.register({
                id: id,
                object: mesh,
                type: m.type || 'unknown',
                name: m.name || name || id,
                lat: (typeof m.lat === 'number') ? m.lat : null,
                lon: (typeof m.lon === 'number') ? m.lon : null,
                properties: m.properties || {},
                source: m.source || 'unbekannt',
                timestamp: m.timestamp || new Date().toISOString(),
                quality: m.quality || 'n/a',
                classification: m.classification || 'MODEL',
                dataKind: m.dataKind || 'MODEL',
                module: 'cutaway'
            });
        } catch (e) { return null; }
    }
    var byIdIds = Object.create(null);
    var shellSeq = 0;

    function registerInteraction(shells) {
        if (interactionRegistered) return;
        interactionRegistered = true;
        var I = global.__earthScene && global.__earthScene.interaction;
        if (!I || typeof I.register !== 'function') return;
        var TS = new Date().toISOString();
        var src = 'Schematisches Erdinneres-Modell (Standard-Referenzen: PREM/IRD, illustrativ)';
        function meta(name, type, radius, depth, temp, klass) {
            return {
                id: 'cutaway:' + type, type: type, name: name,
                lat: null, lon: null,
                properties: { radiusKm: radius, depthKm: depth, temperatureC: temp, klassifikation: klass },
                source: src, timestamp: TS, quality: 'illustrativ',
                classification: 'MODEL', dataKind: 'MODEL'
            };
        }
        regTarget(shells.mantle, 'mantle', 'Erdmantel', meta('Erdmantel', 'mantle', 3480, 35, 3000, 'Modell'));
        regTarget(shells.outCore, 'outcore', 'Außenkern', meta('Außenkern', 'outer_core', 3480, 2890, 4000, 'Modell'));
        regTarget(shells.inCore, 'incore', 'Innenkern', meta('Innenkern', 'inner_core', 1220, 5150, 5400, 'Modell'));
        regTarget(shells.litho, 'lithosphere', 'Lithosphäre', meta('Lithosphäre', 'lithosphere', 3480, 0, 500, 'Modell'));
        regTarget(shells.trans, 'transition_zone', 'Übergangszone', meta('Übergangszone', 'transition_zone', 2700, 410, 1600, 'Modell'));
        regTarget(shells.plumeA, 'plume_a', 'Mantel-Plume (A)', meta('Mantel-Plume (A)', 'mantle_plume', null, 660, 1600, 'Modell'));
        regTarget(shells.plumeB, 'plume_b', 'Mantel-Plume (B)', meta('Mantel-Plume (B)', 'mantle_plume', null, 660, 1600, 'Modell'));
        regTarget(shells.subduct, 'subduction', 'Subduktionszone', meta('Subduktionszone', 'subduction_zone', null, 0, 300, 'Modell'));
        regTarget(shells.ridge, 'ridge', 'Mittelozeanischer Rücken', meta('Mittelozeanischer Rücken', 'mid_ocean_ridge', null, 0, 1300, 'Modell'));
    }

    /* ---------- UI ---------- */

    function buildUI() {
        var panel = document.getElementById('panel');
        if (!panel) return;
        uiRoot = document.createElement('div');
        uiRoot.className = 'module-cutaway';
        var h = document.createElement('h2');
        h.textContent = 'Erdinneres (Querschnitt)';
        uiRoot.appendChild(h);
        panel.appendChild(uiRoot);

        var ctl = document.createElement('div');
        ctl.className = 'ctl';
        ctl.innerHTML =
            '<label>Querschnitt <span class="val" id="v-cutaway">aus</span></label>' +
            '<input type="range" id="cutaway" min="0" max="100" step="1" value="0">';
        uiRoot.appendChild(ctl);

        var legend = document.createElement('div');
        legend.className = 'hint';
        legend.id = 'cutaway-legend';
        legend.style.display = 'none';
        legend.innerHTML =
            '<span style="color:#ffec8c">&#9679;</span> Innenkern &nbsp;' +
            '<span style="color:#ff8c1a">&#9679;</span> Außenkern &nbsp;' +
            '<span style="color:#7a3b1e">&#9679;</span> Mantel';
        uiRoot.appendChild(legend);

        var slider = document.getElementById('cutaway');
        var label = document.getElementById('v-cutaway');
        slider.addEventListener('input', function () {
            var v = parseFloat(slider.value);      // 0..100
            var u = v / 100;
            if (u <= 0) {
                setCut(0);
                if (label) label.textContent = 'aus';
                legend.style.display = 'none';
            } else {
                setCut(u);
                if (label) label.textContent = v.toFixed(0) + '%';
                legend.style.display = '';
            }
        });
    }

    function setCut(u) {
        cutActive = u > 0;
        // Schnittebene: world-x-Schwelle; u=1 => cutX=-0.5 (tiefer Keil weg)
        U_CUT.value = cutActive ? (1.0 - 1.5 * u) : 2.0;
        if (cloudsRef) cloudsRef.visible = !cutActive;
    }

    /* ---------- Init ---------- */

    var uiRoot = null;          // UI-Container (dispose)
    var shellMeshes = [];       // Mantel/OutCore/InCore (dispose)
    var disposed = false;

    // --- Phase E: dispose() — entfernt nur THIS-Modul, nicht Freigaben -----
    function dispose() {
        if (disposed) return;
        disposed = true;
        try {
            // Shader-Patch der Erd-Material-Zurücknahme (geteiltes Material!)
            if (typeof earthMat !== 'undefined' && earthMat) {
                delete earthMat.uniforms.uCutX;
                earthMat.onBeforeCompile = function (shader) {
                    // Original: kein Cutaway-Patch
                };
                earthMat.needsUpdate = true;
            }
        } catch (e) {}
        // Eigene Schalen entfernen + freigeben
        for (var i = 0; i < shellMeshes.length; i++) {
            var m = shellMeshes[i];
            if (m.geometry) m.geometry.dispose();
            if (m.material) { if (m.material.uniforms) { /* uTime geteilt? nein, eigne Shell-Mats */ } m.material.dispose(); }
            if (m.parent) m.parent.remove(m);
        }
        shellMeshes.length = 0;
        // Stage 7: Interaction-Targets abmelden (keine verwaisten Register)
        try {
            if (interactionRegistered && global.__earthScene && global.__earthScene.interaction &&
                typeof global.__earthScene.interaction.unregisterModule === 'function') {
                global.__earthScene.interaction.unregisterModule('cutaway');
            }
        } catch (e) {}
        interactionRegistered = false;
        // FIX (Integration Audit A1): ID-Zaehlwerk zuruecksetzen, damit eine
        // Re-Initialisierung die stabilen IDs (cutaway:mantle etc.) reproduziert.
        byIdIds = Object.create(null);
        shellSeq = 0;
        if (uiRoot && uiRoot.parentNode) uiRoot.parentNode.removeChild(uiRoot);
        uiRoot = null;
        if (typeof window !== 'undefined') { try { delete window.__cutaway; } catch (e) { window.__cutaway = undefined; } }
        if (global.__moduleInit) global.__moduleInit.cutaway = false; // Re-Init erlauben
    }

    function init() {
        // Greift auf die top-level-Bindings von main.js zu (gleiches globales
        // Skript-Scope-Lexical-Environment).
        var ok = (typeof earthMat !== 'undefined') && earthMat &&
                 (typeof scene !== 'undefined') && scene;
        if (!ok) {
            console.warn('cutaway: main.js-Globals (earthMat/scene) nicht gefunden — übersprungen.');
            return;
        }
        try { cloudsRef = (typeof clouds !== 'undefined') ? clouds : null; } catch (e) { cloudsRef = null; }

        // Erd-Shader patchen (Discard + geteilte uCutX-Uniform)
        earthMat.uniforms.uCutX = U_CUT;
        earthMat.onBeforeCompile = patchShader;
        earthMat.needsUpdate = true;

        // Verschachtelte Innenschalen
        var mantle = new THREE.Mesh(new THREE.SphereGeometry(0.998, 64, 64), shellMaterial(MANTLE_FRAG));
        var outCore = new THREE.Mesh(new THREE.SphereGeometry(0.55, 48, 48), shellMaterial(OUTCORE_FRAG));
        var inCore = new THREE.Mesh(new THREE.SphereGeometry(0.19, 32, 32), shellMaterial(INCORE_FRAG));
        mantle.renderOrder = 1; outCore.renderOrder = 2; inCore.renderOrder = 3;
        scene.add(mantle); scene.add(outCore); scene.add(inCore);
        shellMeshes.push(mantle, outCore, inCore);

        /* ---- Stage 7: weitere Schichten + Interaction-Targets ---- */
        // Lithosphäre: dünne Hülle knapp unter der Erdkruste
        var litho = new THREE.Mesh(new THREE.SphereGeometry(0.985, 48, 48), shellMaterial(LITHO_FRAG));
        litho.renderOrder = 0; scene.add(litho); shellMeshes.push(litho);
        // Übergangszone: zwischen Lithosphäre und Unterem Mantel
        var trans = new THREE.Mesh(new THREE.SphereGeometry(0.80, 48, 48), shellMaterial(TRANS_FRAG));
        trans.renderOrder = 0; scene.add(trans); shellMeshes.push(trans);

        // Mantel-Plumes: 2 aufsteigende Kegel (oben, animiert)
        var plumeA = makePlume(0.55, 0.35, 0.25);   // Position + Radius
        var plumeB = makePlume(-0.40, -0.30, 0.20);
        scene.add(plumeA); scene.add(plumeB); shellMeshes.push(plumeA, plumeB);

        // Subduktion: schiefe, tauchende Platte (Partialsphäre-Bereich)
        var subduct = makeSubduction();
        scene.add(subduct); shellMeshes.push(subduct);

        // Mittelozeanischer Rücken: heller Rift-Chunk
        var ridge = makeRidge();
        scene.add(ridge); shellMeshes.push(ridge);

        registerInteraction({ mantle: mantle, outCore: outCore, inCore: inCore,
            litho: litho, trans: trans, plumeA: plumeA, plumeB: plumeB,
            subduct: subduct, ridge: ridge });

        buildUI();

        // Für Tests / Debug Zugriff
        window.__cutaway = {
            setCut: setCut,
            dispose: dispose,
            uniforms: { uCutX: U_CUT },
            shells: { mantle: mantle, outCore: outCore, inCore: inCore },
            isActive: function () { return cutActive; },
        };
        console.log('cutaway.js: Erdinneres-Querschnitt aktiv (Slider #cutaway).');
    }

    // Kein setTimeout als Integrationsmechanismus: explizite Readiness via
    // __earthSceneReady, sonst DOMContentLoaded, mit Duplikat-Schutz.
    function guardedInit() {
        if (global.__moduleInit && global.__moduleInit.cutaway) return;
        if (global.__moduleInit) global.__moduleInit.cutaway = true;
        // Zentrale API: registerModule('cutaway', init, dispose) — Init genau 1×
        var es = global.__earthScene;
        if (es && es.registerModule && typeof THREE !== 'undefined') {
            try { es.registerModule('cutaway', function () { init(); }, dispose); return; }
            catch (e) { /* Fallback:guardedInit unten */ }
        }
        var run = function () { init(); };
        if (global.__earthSceneReady) global.__earthSceneReady(run);
        else if (document.readyState === 'loading')
            document.addEventListener('DOMContentLoaded', run);
        else run();
    }
    guardedInit();
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));