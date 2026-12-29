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

    /* Mantel: dunkles Basalt-Gestein mit rotierendtem Konvektionsschimmer */
    var MANTLE_FRAG = [
        'vec3 p = normalize(vPos);',
        'float n = cfbm(p * 5.0 + vec3(0.0, uTime * 0.05, 0.0));',
        'float n2 = cfbm(p * 11.0 - vec3(uTime * 0.03, 0.0, 0.0));',
        'float heat = smoothstep(0.45, 0.85, n * 0.65 + n2 * 0.35);',
        'vec3 rock = mix(vec3(0.16, 0.07, 0.05), vec3(0.30, 0.13, 0.08), n);',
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