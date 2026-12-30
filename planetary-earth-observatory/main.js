/* =========================================================================
   PLANETARY EARTH OBSERVATORY — Etappe 1: Rendering Core
   Photorealistic, fully procedural Earth (no external textures).
   - Continents, mountains, biomes, deserts, ice caps: 3D simplex-noise terrain
   - Ocean with animated wave normals + sun glint
   - Night-side city lights
   - Fake-Rayleigh atmospheric shell (blue limb, sunset terminator)
   - Procedural cloud layer, differential rotation
   - Star field
   - Adaptive render quality (FPS-driven pixel ratio)
   ========================================================================= */
'use strict';

/* ---------------------------------------------------------------- GLSL --- */

const GLSL_SIMPLEX = /* glsl */`
// 3D Simplex noise - Ashima Arts / Stefan Gustavson (MIT)
vec3 mod289(vec3 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x*34.0)+1.0)*x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2  C = vec2(1.0/6.0, 1.0/3.0);
  const vec4  D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g  = step(x0.yzx, x0.xyz);
  vec3 l  = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm(vec3 p){
  float a = 0.5, s = 0.0;
  for(int i = 0; i < 5; i++){
    s += a * snoise(p);
    p *= 2.02;
    a *= 0.5;
  }
  return s;
}
float ridged(vec3 p){
  float a = 0.5, s = 0.0;
  for(int i = 0; i < 4; i++){
    float n = 1.0 - abs(snoise(p));
    s += a * n * n;
    p *= 2.1;
    a *= 0.5;
  }
  return s;
}
`;

/* Equirect-UV aus Objekt-Richtpunkt: u = atan(z,x)/2π + 0.5, v = asin(y)/π + 0.5.
   JS-Port (testbar): objEquirectUVPair(x, y, z) -> [u, v] */
function objEquirectUVPair(x, y, z){
  const len = Math.sqrt(x*x + y*y + z*z) || 1.0;
  const u = Math.atan2(z, x) / (2 * Math.PI) + 0.5;
  const v = Math.asin(y / len) / Math.PI + 0.5;
  return [u, v];
}

const EARTH_VERT = /* glsl */`
#define PI 3.141592653589793
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vEquirectUV;
void main(){
  vec3 P = normalize(position);
  vObjPos = P;
  vEquirectUV = vec2(atan(P.z, P.x) / (2.0 * PI) + 0.5,
                     asin(clamp(P.y, -1.0, 1.0)) / PI + 0.5);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const EARTH_FRAG = /* glsl */`
precision highp float;
#define PI 3.141592653589793
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vEquirectUV;

uniform vec3  uSunDir;      // normalized, world space
uniform float uTime;
uniform float uGloss;       // ocean glossiness 0..1
uniform float uWave;        // wave amplitude
uniform float uViewMode;    // 0 natural, 1 topo, 2 night lights, 3 atmosphere solo, 4 wireframe/lab
uniform float uUseMaps;     // 0 = prozedural, 1 = echte NASA-Texturen
uniform sampler2D uDayMap;    // NASA Blue Marble (Tag)
uniform sampler2D uSpecMap;  // Wasserlandschaft (weiß = Ozean)
uniform sampler2D uBumpMap;  // Geländestruktur (Bump)
uniform sampler2D uNightMap; // Nachtlichter (Black Marble)

${GLSL_SIMPLEX}

/* Echte Bilddaten: Landmaske + Gelände aus Spec/Bump-Karten.
   Ergebnis wie terrain(): cont, elev, land, detail. */
void terrainFromMaps(vec3 p, vec2 uv, out float cont, out float elev, out float land, out float detail){
  float water = texture2D(uSpecMap, uv).r;          // 1 = Ozean
  land = 1.0 - smoothstep(0.04, 0.16, water);
  // Bump-Helligkeit -> Relief (Berge hell, Küste dunkel)
  float bump = texture2D(uBumpMap, uv).g;
  float relief = clamp((1.0 - water) * 0.55 + (bump - 0.5) * 0.9 + 0.05, 0.0, 1.0);
  cont = land * (0.05 + relief * 0.9);
  elev = relief;
  detail = fbm(p * 14.0);
}

/* Terrain model: returns continent field, elevation, land mask */
void terrain(vec3 p, out float cont, out float elev, out float land, out float detail){
  // Domain-warped FBM continents (large scale plates)
  vec3 q = vec3(
    fbm(p * 1.4 + vec3( 5.2, 1.3, 9.1)),
    fbm(p * 1.4 + vec3(-3.1, 7.7, 2.8)),
    fbm(p * 1.4 + vec3( 8.4, 0.9,-4.6))
  );
  cont = fbm(p * 2.1 + 1.9 * q);
  cont += 0.35 * snoise(p * 5.0 + 3.0 * q);

  land   = smoothstep(0.015, 0.075, cont);
  float relief = max(cont - 0.015, 0.0);
  float mountains = ridged(p * 6.5 + q * 2.0);
  elev = relief * 2.2 + mountains * relief * 2.8;
  detail = fbm(p * 14.0);
}

void main(){
  vec3 P = normalize(vObjPos);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float lat = abs(P.y);                       // 0 equator, 1 pole

  float cont, elev, land, detail;
  if(uUseMaps > 0.5){
    terrainFromMaps(P, vEquirectUV, cont, elev, land, detail);
  } else {
    terrain(P, cont, elev, land, detail);
  }

  float sunDot = dot(N, L);
  float dayFac = smoothstep(-0.12, 0.25, sunDot);

  vec3 mapAlbedo = vec3(0.0);
  vec3 mapCity = vec3(0.0);
  if(uUseMaps > 0.5){
    mapAlbedo = texture2D(uDayMap, vEquirectUV).rgb;
    mapCity   = texture2D(uNightMap, vEquirectUV).rgb;
  }

  /* ---------------- Ocean color ---------------- */
  float shallow = smoothstep(-0.25, 0.015, cont);           // near coast
  vec3 deepCol    = vec3(0.012, 0.065, 0.19);
  vec3 shallowCol = vec3(0.05, 0.35, 0.48);
  vec3 oceanCol   = mix(deepCol, shallowCol, shallow);
  // sun glint sparkle on water
  oceanCol += vec3(0.02, 0.05, 0.08) * max(fbm(P * 40.0 + uTime * 0.03), 0.0) * dayFac;

  /* ---------------- Land biomes ---------------- */
  float temp   = clamp(1.0 - lat * 1.25 - elev * 0.28 + detail * 0.10, 0.0, 1.0);
  float moist  = clamp(fbm(P * 3.0 + vec3(17.0, 3.0, 11.0)) * 0.5 + 0.5 - lat * 0.25 + shallow * 0.2, 0.0, 1.0);

  vec3 tropic   = vec3(0.10, 0.38, 0.10);
  vec3 temperate= vec3(0.22, 0.38, 0.16);
  vec3 desert   = vec3(0.76, 0.62, 0.38);
  vec3 tundra   = vec3(0.45, 0.44, 0.36);
  vec3 snowCol  = vec3(0.92, 0.94, 0.97);
  vec3 rockCol  = vec3(0.42, 0.36, 0.30);

  // desert belts near subtropics (|lat| ~ 0.35-0.5) when dry
  float desertBand = exp(-pow((lat - 0.42) / 0.16, 2.0));
  float arid = clamp(desertBand * (1.0 - moist) * 1.6 + (0.55 - temp) * 0.0, 0.0, 1.0);

  vec3 base = mix(tropic, temperate, smoothstep(0.75, 0.35, temp));
  base = mix(base, tundra, smoothstep(0.28, 0.12, temp));
  base = mix(base, desert, arid * smoothstep(0.25, 0.5, temp));
  // mountains: rock above snow line
  float snowLine = smoothstep(0.85, 1.35 + temp * 1.4, elev);
  base = mix(base, rockCol, smoothstep(0.5, 1.1, elev) * 0.8);
  base = mix(base, snowCol, snowLine);
  // micro variation
  base *= 0.88 + 0.24 * (detail * 0.5 + 0.5);

  // polar ice caps
  float ice = smoothstep(0.88, 0.965, lat + detail * 0.05);
  base = mix(base, snowCol, ice);

  vec3 albedo = mix(oceanCol, base, land);
  if(uUseMaps > 0.5){
    // echte NASA-Aufnahmen übernehmen, Ozeanfarb-Tönung für Tiefe behalten
    albedo = mix(albedo, mapAlbedo, 0.96);
  }
  float oceanMask = 1.0 - land;

  /* ---------------- Lighting ---------------- */
  // soften terminator
  vec3 diffCol = albedo * (0.06 + 1.15 * max(sunDot, 0.0));
  // ambient sky tint on day side
  diffCol += albedo * vec3(0.04, 0.06, 0.10) * dayFac;

  /* Ocean specular (Blinn-Phong with animated normal perturbation) */
  vec3 on = N;
  if(oceanMask > 0.01){
    float w1 = snoise(P * 55.0 + vec3(uTime * 0.35, 0.0, uTime * 0.22));
    float w2 = snoise(P * 90.0 - vec3(0.0, uTime * 0.3, uTime * 0.27));
    vec3 tangent = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + vec3(0.001));
    vec3 bitan = normalize(cross(N, tangent));
    on = normalize(N + tangent * w1 * 0.06 * uWave + bitan * w2 * 0.05 * uWave);
  }
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(on, H), 0.0), mix(30.0, 600.0, uGloss));
  float specStrength = spec * oceanMask * dayFac * (0.5 + uGloss);
  // broader secondary sheen
  float sheen = pow(max(dot(on, H), 0.0), 8.0) * oceanMask * dayFac * 0.10;

  /* ---------------- Night-side city lights ---------------- */
  float nightMask = smoothstep(0.05, -0.18, sunDot);
  float clusters = fbm(P * 9.0 + vec3(31.0, 7.0, 23.0));
  float cityMask = smoothstep(0.15, 0.45, clusters) * land
                 * smoothstep(0.15, 0.75, temp)                    // no lights on ice
                 * (1.0 - smoothstep(0.5, 0.9, lat));
  vec3 cityGlow = vec3(1.0, 0.72, 0.35) * cityMask * nightMask * 1.4;
  if(uUseMaps > 0.5){
    // echte Nachtlichter (Black Marble) ersetzen die prozeduralen Cluster
    cityGlow = mapCity * vec3(1.0, 0.85, 0.6) * nightMask * 2.2;
  }

  /* ---------------- Fresnel atmosphere haze on planet ---------------- */
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 haze = vec3(0.25, 0.5, 1.0) * fres * dayFac * 0.55;

  vec3 color = diffCol + vec3(1.0, 0.95, 0.8) * (specStrength + sheen) + cityGlow + haze;

  /* Dawn/dusk warmth at the terminator (physically motivated: longer atmospheric
     path -> reddened light; subtle so surface detail stays sharp). */
  float termGlow = exp(-pow((abs(sunDot) - 0.01) / 0.14, 2.0));
  color += vec3(1.0, 0.52, 0.26) * termGlow * 0.14;

  /* ---------------- View modes ---------------- */
  if(uViewMode > 0.5 && uViewMode < 1.5){
    // Topography: hypsometric tint, uniform lighting
    float h = clamp(elev * 0.45 + 0.5, 0.0, 1.0);
    vec3 tc = mix(vec3(0.05,0.15,0.35), vec3(0.1,0.45,0.2), smoothstep(0.50,0.53,h));
    tc = mix(tc, vec3(0.55,0.45,0.25), smoothstep(0.58,0.70,h));
    tc = mix(tc, vec3(0.55,0.40,0.35), smoothstep(0.70,0.82,h));
    tc = mix(tc, vec3(0.95,0.95,0.97), smoothstep(0.85,0.95,h));
    color = tc * (0.35 + 0.75 * max(sunDot, 0.0));
  } else if(uViewMode > 1.5 && uViewMode < 2.5){
    // Night lights only
    color = cityGlow + vec3(0.01, 0.015, 0.03) * dayFac;
  } else if(uViewMode > 2.5 && uViewMode < 3.5){
    // Atmosphere solo: darken surface strongly
    color *= 0.12;
  } else if(uViewMode > 3.5){
    // Lab: lat/lon graticule + normal coloring
    float lon = atan(P.z, P.x);
    float lat2 = asin(clamp(P.y, -1.0, 1.0));
    float gl = smoothstep(0.965, 1.0, abs(cos(lon * 12.0))) + smoothstep(0.965, 1.0, abs(cos(lat2 * 12.0)));
    vec3 nc = N * 0.5 + 0.5;
    color = mix(vec3(0.02,0.05,0.09), vec3(0.1,0.6,0.9) * nc, clamp(gl, 0.0, 1.0));
    color = mix(color, vec3(0.9,0.4,0.1) * nc, land * 0.35);
  }

  gl_FragColor = vec4(color, 1.0);
}
`;

const ATMO_VERT = /* glsl */`
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main(){
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ATMO_FRAG = /* glsl */`
precision highp float;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
uniform vec3 uSunDir;
uniform float uStrength;
uniform float uViewMode;
void main(){
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  float sunDot = dot(N, L);
  float dayFac = smoothstep(-0.35, 0.30, sunDot);

  // limb brightening (back side: normal points away from camera)
  float rim = pow(clamp(1.0 + dot(N, V), 0.0, 1.0), 2.5);

  // sunset factor: sun near horizon as seen from shell point
  float horizon = 1.0 - abs(sunDot);
  vec3 dayCol   = vec3(0.30, 0.55, 1.00);
  vec3 sunsetCol= vec3(1.00, 0.45, 0.20);
  vec3 col = mix(dayCol, sunsetCol, pow(clamp(horizon * 1.4, 0.0, 1.0), 2.0) * dayFac * 0.85);

  float boost = (uViewMode > 2.5 && uViewMode < 3.5) ? 2.2 : 1.0;
  float alpha = rim * (0.12 + 0.88 * dayFac) * uStrength * boost;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const CLOUD_VERT = ATMO_VERT;

const CLOUD_FRAG = /* glsl */`
precision highp float;
#define PI 3.141592653589793
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uDensity;
uniform float uAlt;
uniform float uUseCloudMap;    // 1 = echte Wolkenkarte
uniform sampler2D uCloudMap;
uniform vec2 uCloudOffset;     // Zoom/Umschalt-Panorama
uniform float uCloudDetail;    // FBM-Feinfluern ueber der Karte
${GLSL_SIMPLEX}
void main(){
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDir);
  vec3 P = normalize(vWorldPos);

  // slow zonal drift
  float drift = uTime * 0.006;
  vec3 q = P;
  float ang = drift * (1.0 - 0.4 * abs(P.y));
  float ca = cos(ang), sa = sin(ang);
  q.xz = mat2(ca, -sa, sa, ca) * q.xz;

  float cov;
  if(uUseCloudMap > 0.5){
    // echte Wolkenkarte (4096x2048), longitudinal driftet (Rotation der UV).
    // Zoom via uCloudOffset.x (0.5..4), Panorama-Pan via uCloudOffset.y (0..1).
    float zoom = max(uCloudOffset.x, 0.5);
    vec3 cp = normalize(vWorldPos);
    vec2 cuv = vec2(atan(cp.z, cp.x) / (2.0 * PI) * zoom + 0.5 + uCloudOffset.y + uTime * 0.0009,
                    asin(clamp(cp.y, -1.0, 1.0)) / PI * zoom + 0.5);
    // Karte ist vorgerendert mit Alpha-Kanal (weiße Wolken auf transparent).
    // Albedo UND Alpha kombinieren — sonst verschwinden halbdurchsichtige
    // Wolkenränder als harte "Raster"-Flecken (das R-Kanal-onlySampling sah
    // nur die weiche Alpha-Hülle, nicht die eigentliche Wolke).
    vec4 cm = texture2D(uCloudMap, cuv);
    float c = cm.r * cm.a;
    // zweiter FBM-Layer: feine Details ueber der Karte, driftet langsamer
    if(uCloudDetail > 0.5){
      vec3 w = vec3(fbm(q * 3.0 + 5.1), fbm(q * 3.0 + 2.7), fbm(q * 3.0 + 8.3));
      float fine = fbm(q * 7.0 + 1.9 * w + vec3(uTime * 0.003));
      c = c * 0.72 + fine * 0.28 * smoothstep(0.35, 0.75, c); // nur in Kartenhaellern schaerfer
    }
    cov = c * (0.55 + 0.45 * uDensity);
  } else {
    vec3 w = vec3(fbm(q * 2.0 + 4.7), fbm(q * 2.0 + 9.2), fbm(q * 2.0 + 1.3));
    float base = fbm(q * 3.5 + 2.4 * w + vec3(0.0, 0.0, uTime * 0.004));

    // band structure like real circulation (ITCZ, mid-lat belts)
    float bands = 0.6 + 0.4 * sin(P.y * 9.0 + fbm(q * 4.0) * 2.0);
    base = base * bands;
    cov = base;
  }

  // weichere Alpha-Kante (weniger Treppchen bei 4K-Karte)
  float cover = 0.52 / uAlt;
  float a = smoothstep(cover, cover + 0.30, cov * uDensity);
  a *= 0.92;
  if(a < 0.01) discard;

  float sunDot = dot(N, L);
  float dayFac = smoothstep(-0.15, 0.35, sunDot);
  // silver lining near terminator
  float rim = pow(clamp(1.0 - abs(sunDot), 0.0, 1.0), 3.0);

  vec3 col = vec3(1.0) * (0.08 + dayFac);
  col += vec3(1.0, 0.8, 0.6) * rim * dayFac * 0.35;
  // self shadow hint
  col *= 0.9 + 0.1 * fbm(q * 8.0);

  gl_FragColor = vec4(col, a * (0.25 + 0.75 * dayFac) + a * 0.06);
}
`;

/* ------------------------------------------------------- State / globals --- */

const state = {
  sunLon: 35,          // degrees
  sunLat: 15,
  timeScale: 1,
  atmStrength: 1.0,
  cloudDensity: 1.0,
  cloudAlt: 1.0,
  gloss: 0.55,
  wave: 1.0,
  viewMode: 0,
  quality: 'auto',
  autoRotate: false,
  simTime: 0,
  cineQuality: 'high',   // Etappe 5 Punkt 12: Cine-Preset (ultra/high/balanced/scientific)
  fxIntensity: 1.0,      // Etappe 5 Punkt 12: Effekt-Intensitaet (0..1.5)
};

let renderer, scene, camera, controls, earth, clouds, atmosphere, stars;
let plateView = null; // Etappe 2: Tektonik-Layer (plates3d.js)
let earthMat, cloudMat, atmoMat;
let cloudMatHi = null, cloudsHi = null; /* V1: Hochzirkus-Schicht */
let atmoMatInner = null, atmosphereInner = null; // Etappe 11: Multi-Layer-Atmo
let clock, rafId;
/* V8.1: Intro-Fly-in — die Kamera startet weiter entfernt und gleitet
   sanft (ease-out-cubic, ~3.2 s) in das Standard-Framing. Jeder Nutzer-Eingriff
   (Orbit/Zoom/Pan) bricht die Intro-Phase sofort ab. */
const INTRO_FROM = new THREE.Vector3(0.0, 1.6, 7.5);
const INTRO_TO   = new THREE.Vector3(0, 0.8, 3.2);
const INTRO_DUR  = 3.2;
let introT = -1; // <0 = Intro aktiv, >=1 = abgeschlossen
/* Cine-Engine-Anker (Etappe 9): zentrale Animations-Schleife fuer alle
   Module. window.CineEngine wird von cine_engine.js bereitgestellt; falls
   diese Datei fehlt (aeltere Auslieferung), bleibt die App funktional —
   die Module verwenden dann ihren internen RAF-Fallback. */
let cineReady = false;
function cineStep(dt) {
  if (cineReady && window.CineEngine) {
    try { window.CineEngine.step(dt); } catch (err) { console.warn('[earthScene] CineEngine.step', err); }
  }
}
/* Etappe 10: zentraler Kameraregisseur (cine_engine.js CameraDirector).
   Laeuft nur mit vollstaendiger Szene (camera/controls/earth). */
let cineDirector = null;
let cineDirectorBound = false;
let pixelCap = Math.min(window.devicePixelRatio || 1, 2);
let renderScale = 1.0;                 // adaptive factor

/* Etappe 5 Punkt 12: Effekt-Intensitaet (UI-Slider 'fx', 0..1.5).
   Skaliert Glow-/Bloom-artige Uniformen (Atmo-Innenleuchten, Wolken-Kontast).
   Modules koennen den Wert ueber window.__cineFxIntensity abfragen. */
const FX_BASE = {
  atmoInner: 0.55,          // Vorfaktor aus dem atm-Bind (x * FX_BASE.atmoInner)
  cloudContrast: 1.0,       // Referenz fuer cloudMat uDensity
};
function applyFxIntensity(v){
  state.fxIntensity = Math.max(0, Math.min(1.5, v));
  if (typeof atmoMatInner !== 'undefined' && atmoMatInner) {
    atmoMatInner.uniforms.uStrength.value = state.atmStrength * FX_BASE.atmoInner * state.fxIntensity;
  }
  if (typeof cloudMat !== 'undefined' && cloudMat) {
    cloudMat.uniforms.uDensity.value = state.cloudDensity * (0.35 + 0.65 * state.fxIntensity);
    if (cloudMatHi){
      cloudMatHi.uniforms.uDensity.value = state.cloudDensity * 0.35 * (0.35 + 0.65 * state.fxIntensity);
    }
    /* V1: auch die sichtbarkeit der Zirkus-Schicht an die FX-Intensitaet koppeln
       (bei sehr niedriger Intensitaet wird sie ausgeblendet -> weniger Overdraw). */
    if (cloudsHi) cloudsHi.visible = state.cloudDensity > 0.02 && state.fxIntensity > 0.15;
  }
  try {
    if (typeof window !== 'undefined') window.__cineFxIntensity = state.fxIntensity;
  } catch (e) {}
  // An Module-Choreografie weiterreichen (fire-and-forget; kein Listener = no-op)
  try {
    if (window.CineEngine && window.CineEngine.emit) {
      window.CineEngine.emit('fx:intensity', { value: state.fxIntensity });
    }
  } catch (e) {}
}
const fpsHist = [];

/* -------------------------------------------------------------
   MODUL-INTEGRATIONS-VERTRAG (Phase B)
   window.__earthSceneReady(cb): cb wird EXPLIZIT aufgerufen, sobald
   die Hauptszene bereit ist — keine Timings/Delays, keine Race.
   window.__earthScene (nach init): die THREE.Scene selbst (daher
   .isObject3D/.add kompatibel mit ocean.js/volcano.js) PLUS Extras:
     .camera, .renderer, .controls, .earth, .earthRadius (1.0),
     .plates (PlateView|null), .latLonToTarget(latDeg,lonDeg),
     .registerModule(name, initFn, disposeFn)  — Duplikat-Schutz; init() wird
                                                 sofort ausgeführt, wenn die Szene
                                                 bereit ist (sonst Readiness-Callback),
     .removeModule(name)                       — ruft disposeFn,
     .__modules                               — Registry.
   Module rufen ihr initVisuals nur EINMAL (global.__moduleInit-Flag).
   Modell-Klassifikation (Detail: audit.md):
     Ozeanströmungen   = Educational illustration (Katolog-Pfade, KEIN Zirkulationsmodell)
     Klima/CO2→ΔT      = Simplified physical approximation (Proxy, KEINE Klimaprognose)
     Vulkan-Eruption   = Educational illustration (Ballistik ohne Druck-Dynamik)
     P/S-Traveltime    = Simplified physical approximation (homogene mittl. v_P/v_S)
     Erdtexturen       = Visualization of external scientific data
     earth_normal_2048 = Relief-Normale, KEIN Höhen-/Bathymetriemodell.
------------------------------------------------------------- */
window.__earthSceneReady = function (cb) {
  if (window.__earthScene) cb(window.__earthScene);
  else (window.__earthSceneWaiters = window.__earthSceneWaiters || []).push(cb);
};

/* ------------------------------------------------------------ Init -------- */

function init(){
  const container = document.getElementById('canvas-container');

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(pixelCap);
  /* Etappe 11: Filmisches Tone Mapping (ACES) — kinoreifer Kontrast/Kompression
     heller Szenen; Guard für Three.js-Versionen ohne ACESFilmic-Konstante. */
  try {
    if (typeof THREE.ACESFilmicToneMapping !== 'undefined') {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
    } else if (typeof THREE.ReinhardToneMapping !== 'undefined') {
      renderer.toneMapping = THREE.ReinhardToneMapping;
    }
    if (THREE.SRGBColorSpace !== undefined && 'outputColorSpace' in renderer) {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
  } catch (eTm) { console.warn('[earthScene] ToneMapping-Setup', eTm); }
  container.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 500);
  /* V8.1: Intro-Startpunkt (weiter entfernt), danach Fly-in auf das Framing. */
  camera.position.copy(INTRO_FROM);

  controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 1.25;
  controls.maxDistance = 20;
  controls.enablePan = true;

  /* ---- Earth ---- */
  const earthGeo = new THREE.SphereGeometry(1.0, 160, 160);
  earthMat = new THREE.ShaderMaterial({
    vertexShader: EARTH_VERT,
    fragmentShader: EARTH_FRAG,
    uniforms: {
      uSunDir:   { value: new THREE.Vector3(1, 0, 0) },
      uTime:     { value: 0 },
      uGloss:    { value: state.gloss },
      uWave:     { value: state.wave },
      uViewMode: { value: 0 },
      uUseMaps:  { value: 0 },
      uDayMap:   { value: null },
      uSpecMap:  { value: null },
      uBumpMap:  { value: null },
      uNightMap: { value: null },
    },
  });
  loadEarthTextures();
  earth = new THREE.Mesh(earthGeo, earthMat);
  scene.add(earth);

  /* ---- Clouds ---- */
  cloudMat = new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    uniforms: {
      uSunDir:   { value: new THREE.Vector3(1, 0, 0) },
      uTime:     { value: 0 },
      uDensity:  { value: state.cloudDensity },
      uAlt:      { value: state.cloudAlt },
      uUseCloudMap: { value: 0 },
      uCloudMap:    { value: null },
      uCloudOffset: { value: new THREE.Vector2(0.5, 0) },
      uCloudDetail: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
  });
  clouds = new THREE.Mesh(new THREE.SphereGeometry(1.012, 256, 256), cloudMat);
  scene.add(clouds);

  /* V1: zweite, hoehere Zirkus-Schicht — gleiche Shader-Logik, eigene
     (entkoppelte) Rotationsrate -> mehr Tiefe, weniger repetitives Bild.
     Bewusst dezent (niedrige Dichte, hohes Alt -> lichte Fasnern). */
  /* Defensiv: nicht every THREE-Stub (Test-Harness) bietet ShaderMaterial.clone;
     dann faellt die Zirkus-Schicht sauber weg, Kernszene bleibt unveraendert. */
  if (typeof cloudMat.clone === 'function') {
    cloudMatHi = cloudMat.clone();
    cloudMatHi.uniforms.uDensity.value = state.cloudDensity * 0.35;
    if (cloudMatHi.uniforms.uAlt) cloudMatHi.uniforms.uAlt.value = state.cloudAlt * 1.35;
    cloudsHi = new THREE.Mesh(new THREE.SphereGeometry(1.024, 128, 128), cloudMatHi);
    cloudsHi.renderOrder = clouds.renderOrder + 1;
    scene.add(cloudsHi);
  }

  /* ---- Atmosphere shell ---- */
  atmoMat = new THREE.ShaderMaterial({
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
    uniforms: {
      uSunDir:    { value: new THREE.Vector3(1, 0, 0) },
      uStrength:  { value: state.atmStrength },
      uViewMode:  { value: 0 },
    },
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.09, 96, 96), atmoMat);
  scene.add(atmosphere);

  /* ---- Multi-Layer-Atmo (Etappe 11): innerer Scattering-Schimmer + obere
     Dunsthaube. Gleicher Shader, andere Shell-Geometrie/Regimes: der innere
     Layer liefert den dichten blauen Kanten-Scatter (Haze-Fresnel), der
     aeussere die ausgeduennte Corona. Bewusst subtil — kein Dauer-Glow. ---- */
  atmoMatInner = new THREE.ShaderMaterial({
    vertexShader: ATMO_VERT,
    fragmentShader: ATMO_FRAG,
    uniforms: {
      uSunDir:    { value: new THREE.Vector3(1, 0, 0) },
      uStrength:  { value: state.atmStrength * 0.55 },
      uViewMode:  { value: 0 },
    },
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  atmosphereInner = new THREE.Mesh(new THREE.SphereGeometry(1.035, 96, 96), atmoMatInner);
  scene.add(atmosphereInner);

  /* ---- Stars ---- */
  stars = makeStars(9000, 60); /* V1: dichteres Feld, kleinere Punkte */
  scene.add(stars);

  /* ---- Tectonics (Tektonik-Layer) ---- */
  if (window.PlateView && window.PlateData) {
    plateView = window.PlateView.build(scene, camera, renderer);
    plateView.bindUI();
    /* Plattendrift-Play/Pause: animiert den Drift-Slider 0..100 Myr im Loop
       (100 Myr / 20 s = 5 Myr/s). Die Schleife ist über plateDispose stoppbar. */
    const driftEl = document.getElementById('drift');
    const btn = document.getElementById('btn-drift');
    let playing = false;
    let driftRaf = 0;
    const setPlaying = (on) => {
      playing = on;
      if (btn) {
        btn.textContent = on ? '\u23F8 Drift pausieren' : '\u25B6 Drift abspielen';
        btn.classList.toggle('active', on);
      }
    };
    const onDriftClick = () => setPlaying(!playing);
    if (btn) {
      btn.addEventListener('click', onDriftClick);
    }
    let last = performance.now();
    const driftStep = () => {
      if (!driftRaf) return; // gestoppt
      driftRaf = requestAnimationFrame(driftStep);
      if (!playing) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!driftEl) return;
      let v = parseFloat(driftEl.value) + dt * 5.0; // 5 Myr/s
      if (v > 100) v = 0;
      driftEl.value = String(v);
      driftEl.dispatchEvent(new Event('input')); // triggert updateMarkers + Info
    };
    driftRaf = requestAnimationFrame(driftStep);
    /* main-seitiger Anteil des plates-dispose: Drift-Loop + Button-Listener.
       plates3d.dispose() räumt die Layer-Objekte selbst ab. */
    window.plateDispose = function () {
      driftRaf = 0; // Schleife stoppt nach diesem Frame
      if (btn) btn.removeEventListener('click', onDriftClick);
      plateView = null;
    };
    /* Tektonik-Layer als zentrales Modul registrieren (Init lief schon oben
       über build+bindUI; die Registry erhält nur dispose-Kopplung). */
    if (window.__earthScene && window.__earthScene.registerModule) {
      window.__earthScene.registerModule('plates', function () { /* bereits gebaut */ }, window.plateDispose);
    }
  } else {
    console.warn('PlateView/PlateData nicht geladen — Tektonik-Layer deaktiviert.');
  }

  clock = new THREE.Clock();

  window.addEventListener('resize', onResize);
  bindUI();
  updateSunDir();

  /* ---- Modul-Integrations-API (Phase B) ---- */
  scene.__modules = {};
  scene.registerModule = function (name, initFn, disposeFn) {
    if (scene.__modules[name]) {
      console.warn('[earthScene] Modul "' + name + '" bereits registriert — ignoriere Duplikat.');
      return false;
    }
    var entry = { init: initFn, dispose: disposeFn || null, done: false };
    scene.__modules[name] = entry;
    /* Readiness: Szene ist nach init() immer bereit -> Init sofort ausführen
       (keine Delays, keine Race). Läuft die Registrierung vor der Szene (noch
       nicht init), wird done=false gesetzt und der Aufruf über __earthSceneReady
       nachgeholt. */
    if (window.__earthScene) {
      try { entry.init(); entry.done = true; }
      catch (err) { console.warn('[earthScene] init("' + name + '")', err); }
    } else {
      window.__earthSceneReady(function () {
        if (!entry.done) { try { entry.init(); entry.done = true; } catch (e2) { console.warn(e2); } }
      });
    }
    return true;
  };
  scene.removeModule = function (name) {
    var e = scene.__modules[name];
    if (!e) return false;
    /* Stage 6: Interaktions-Targets des Moduls zuerst abmelden (verhindert
       Pointer-Events auf bereits entfernte Objekte / Memory-Leaks). */
    if (scene.interaction && scene.interaction.unregisterModule) {
      try { scene.interaction.unregisterModule(name); } catch (errI) { console.warn(errI); }
    }
    if (e.dispose) { try { e.dispose(); } catch (err) { console.warn('[earthScene] dispose("' + name + '")', err); } }
    delete scene.__modules[name];
    return true;
  };
  scene.latLonToTarget = function (latDeg, lonDeg) {
    var la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
    return new THREE.Vector3(
      Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo));
  };
  scene.earth = earth; scene.camera = camera; scene.renderer = renderer;

  /* Stage 6: zentrale Objekt-Identifikation (interaction.js). Ein einziger
     Raycaster, Registry + Hover/Click, Tooltip/Detail-Karte, optionaler Halo.
     Module registrieren Targets via scene.interaction.register(...) und
     raeumen via unregisterModule(name) auf (wird von removeModule gekapselt). */
  scene.interaction = null;
  if (window.EarthInteraction && window.EarthInteraction.createInteraction) {
    try {
      scene.interaction = window.EarthInteraction.createInteraction({
        scene: scene, camera: camera, renderer: renderer
      });
      scene.interaction.init();
    } catch (eInt) { console.warn('[earthScene] interaction-Init', eInt); }
  }

  /* Etappe 10: zentraler Kameraregisseur (cine_engine.js CameraDirector).
     Ersetzt die ad-hoc-Kamerasteuerung von analytics.js; unterbrechbar per
     interrupt()/stoppCinematic(). API-Handle: scene.cinemaDirector */
  scene.cinemaDirector = null;
  if (window.CineEngine && window.CineEngine.createCameraDirector) {
    try {
      scene.cinemaDirector = window.CineEngine.createCameraDirector(window.CineEngine, camera, controls, {
        earthRadius: 1.0,
        onUserInput: function () { scene.stopCinematic && scene.stopCinematic(); }
      });
    } catch (eDir) { console.warn('[earthScene] CameraDirector-Init', eDir); }
  }
  /* Start/Stop des Showreels — Szenen aus CineEngine.CINEMATIC_SCENES */
  scene.startCinematic = function (scenes) {
    if (!scene.cinemaDirector) { console.warn('[earthScene] kein CineEngine/Director geladen'); return false; }
    var list = scenes && scenes.length ? scenes : (window.CineEngine && window.CineEngine.CINEMATIC_SCENES) || [];
    if (!list.length) return false;
    var started = scene.cinemaDirector.startCinematic(list);
    if (started) { try { window.CineEngine.emit('ui:cinematic', { active: true }); } catch (e3) {} }
    return started;
  };
  scene.stopCinematic = function () {
    if (!scene.cinemaDirector) return false;
    var was = scene.cinemaDirector.isCinematic();
    scene.cinemaDirector.interrupt();
    if (was) { try { window.CineEngine.emit('ui:cinematic', { active: false }); } catch (e4) {} }
    return was;
  };
  scene.isCinematic = function () { return !!(scene.cinemaDirector && scene.cinemaDirector.isCinematic()); };
  /* Etappe 9: Erdbeben-Fokus — quake.js emittiert 'quake:focus' (lat/lon/mag/
     dist/durMs); hier fliegt der zentrale Director hin (unterbrechbar per
     Nutzereingriff -> onUserInput). Während eines Showreels nicht stören. */
  if (window.CineEngine && window.CineEngine.on) {
    try {
      window.CineEngine.on('quake:focus', function (p) {
        if (!scene.cinemaDirector || !p) return;
        if (scene.isCinematic()) return; // Showreel bleibt ungestört
        try {
          scene.cinemaDirector.flyTo(p.lat, p.lon, p.dist || 1.8, p.durMs || 2600);
        } catch (eQ) { console.warn('[earthScene] quake:focus flyTo', eQ); }
      });
    } catch (eQ2) { console.warn('[earthScene] quake:focus Listener', eQ2); }
  }
  /* Phase C: Model-Classification-Register — jedes Berechnungsmodell der
     App wird hier als Klassifikation dokumentiert (keine Illustration als
     Simulation ausgeben). module = Quelle, kind:
       'illustrative'   visuell/ästhetisch, kein physikalisches Modell
       'approximation' physikalisch motiviert, vereinfacht/homogen
       'proxy'          Daten sind Proxy/Rekonstruktion, keine Messung
       'educational'    didaktische Darstellung ohne Vorhersageanspruch */
  scene.modelInfo = {
    terrain:    { kind: 'illustrative',   note: 'Prozedural-relief aus NormalMap-Relief-Terms; keine echten Höhen (Normal-Map ≠ Elevationsmodell).' },
    clouds:     { kind: 'illustrative',   note: 'Karten-/Rausch-Composite, kein Zirkulationsmodell.' },
    atmosphere: { kind: 'illustrative',   note: 'Visuelle Streuungsnäherung, keine radiative Übertragung.' },
    ocean:      { kind: 'educational',    note: 'Synthetische Strömungsfelder mit Namen/Geschwindigkeiten; keine Ozean-Zirkulation.' },
    volcano:    { kind: 'illustrative',   note: 'Partikel-Ballistik mit Erd-Gravitation, vereinfacht.' },
    plates:     { kind: 'approximation',  note: 'Starre Plattenrotation (Euler-Pole), Größenordnungen aus MORVEL/Nuvel-1-artigen Werten.' },
    drift:      { kind: 'educational',    note: 'Kinematische Drift-Illustration (starre Rotation), keine Mantel-Dynamik.' },
    quake:      { kind: 'approximation',  note: 'P/S-Traveltime aus homogenen Durchschnittsgeschwindigkeiten; layered earth only at display level.' },
    timeMachine:{ kind: 'proxy',          note: 'Rekonstruktion der Plattenpositionen, keine Klimaprognose.' },
    climate:    { kind: 'proxy',          note: 'Simplified physical approximation (Proxy), keine Klimaprognose.' },
    cutaway:    { kind: 'educational',    note: 'Schematischer Innenbild-Schnitt, Schichtdicken überhöht.' },
  };
  window.__earthScene = scene; // API-Objekt erst NACH dem Anhängen der Extras veröffentlichen
  scene.earthRadius = 1.0; scene.plates = plateView;
  (window.__earthSceneWaiters || []).forEach(function (cb) { try { cb(scene); } catch (e) { console.warn(e); } });
  window.__earthSceneWaiters = [];

  // fake loading progression (no textures to load, shaders compile instead)
  const bar = document.getElementById('load-bar');
  const status = document.getElementById('load-status');
  let prog = 0;
  const iv = setInterval(() => {
    prog += 12 + Math.random() * 18;
    if(prog >= 100){
      prog = 100;
      clearInterval(iv);
      status.textContent = 'Bereit.';
      const el = document.getElementById('loading');
      /* V2: Overlay waehrend des Fades sofort klickdurchlaessig machen,
         damit UI-Buttons (Navigation etc.) nicht mehr blockiert werden. */
      el.style.pointerEvents = 'none';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 500);
    } else {
      status.textContent = 'Kompiliere Shader…';
    }
    bar.style.width = prog + '%';
  }, 90);

  cineReady = !!window.CineEngine; // Engine-Bruecke aktiv (falls cine_engine.js geladen)
  animate();
}

/* --------------------------------------------- Echte NASA-Texturen --------- */

/* Lädt die Bilddaten (NASA Blue Marble / Black Marble / MODIS-Terrain).
   Bei Erfolg: echte Farben, Landmaske, Relief und Nachtlichter;
   bei Fehler: prozeduraler Fallback (uUseMaps bleibt 0). */
const EARTH_TEXTURE_FILES = {
  day:   'earth_atmos_2048.jpg',
  spec:  'earth_specular_2048.jpg',
  bump:  'earth_normal_2048.jpg',
  night: 'earth_lights_2048.png',
  cloud: 'earth_clouds_4096.png',
};

function loadEarthTextures(){
  if(typeof THREE === 'undefined' || !THREE.TextureLoader){
    console.warn('THREE nicht verfügbar — prozeduraler Fallback aktiv.');
    return;
  }
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  // 4K-Karte: anisotrope Filterung schärft die Wolken bei flachem Betrachtungswinkel
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  let loaded = 0;
  const total = Object.keys(EARTH_TEXTURE_FILES).length;
  const onLoad = (key) => (tex) => {
    loaded++;
    if(!tex || !tex.image){
      // leeres Bild -> Fallback für alle Karten erzwingen
      earthMat.uniforms.uUseMaps.value = 0;
      console.warn('Textur ' + key + ' leer — prozeduraler Fallback aktiv.');
      return;
    }
    tex.wrapS = THREE.RepeatWrapping;   // Längengrad nahtlos
    tex.wrapT = THREE.ClampToEdgeWrapping;
    if(key === 'day'){
      if('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
      earthMat.uniforms.uDayMap.value = tex;
    } else if(key === 'spec'){
      earthMat.uniforms.uSpecMap.value = tex;
    } else if(key === 'bump'){
      earthMat.uniforms.uBumpMap.value = tex;
    } else if(key === 'night'){
      if('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
      earthMat.uniforms.uNightMap.value = tex;
    } else if(key === 'cloud'){
      tex.anisotropy = Math.min(8, maxAniso);
      if('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      cloudMat.uniforms.uCloudMap.value = tex;
      /* V1: Zirkus-Schicht nutzt dieselbe Kartenbasis, hoeher skaliert
         (andere UV-Zoom -> kein deckungsgleiches, repetitives Muster). */
      if (cloudMatHi){
        cloudMatHi.uniforms.uCloudMap.value = tex;
        cloudMatHi.uniforms.uUseCloudMap.value = 1;
        cloudMatHi.uniforms.uCloudOffset.value.set(0.27, 0.61);
      }
    }
    // erst alle Karten bereit: dann umschalten (kein Teil-Rendering)
    if(loaded === total){
      earthMat.uniforms.uUseMaps.value = 1;
      cloudMat.uniforms.uUseCloudMap.value = 1;
      console.info('Echte NASA-Erdtexturen aktiv (' + total + ' Karten).');
    }
  };
  const onError = (key) => () => {
    console.warn('Textur ' + key + ' fehlgeschlagen — prozeduraler Fallback aktiv.');
    earthMat.uniforms.uUseMaps.value = 0;
    cloudMat.uniforms.uUseCloudMap.value = 0;
  };
  for(const key of Object.keys(EARTH_TEXTURE_FILES)){
    loader.load(
      EARTH_TEXTURE_FILES[key],
      onLoad(key),
      undefined,
      onError(key)
    );
  }
}

function makeStars(count, radius){
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  for(let i = 0; i < count; i++){
    // uniform sphere
    const u = Math.random() * 2 - 1;
    const th = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pos[i*3]   = radius * r * Math.cos(th);
    pos[i*3+1] = radius * u;
    pos[i*3+2] = radius * r * Math.sin(th);
    const b = 0.35 + Math.random() * 0.65;
    const tint = Math.random();
    col[i*3]   = b * (tint < 0.15 ? 1.0 : 0.9 + Math.random() * 0.1);
    col[i*3+1] = b * 0.95;
    col[i*3+2] = b * (tint > 0.85 ? 1.0 : 0.9 + Math.random() * 0.1);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({
    /* V1: kleinere Punkte -> feineres, weniger blockiges Sternenfeld. */
    size: 1.0, sizeAttenuation: false, vertexColors: true,
    transparent: true, opacity: 0.92, depthWrite: false,
  });
  return new THREE.Points(geo, mat);
}

/* ------------------------------------------------------------ Sun --------- */

function updateSunDir(){
  const lon = THREE.MathUtils.degToRad(state.sunLon);
  const lat = THREE.MathUtils.degToRad(state.sunLat);
  const dir = new THREE.Vector3(
    Math.cos(lat) * Math.cos(lon),
    Math.sin(lat),
    Math.cos(lat) * Math.sin(lon)
  ).normalize();
  earthMat.uniforms.uSunDir.value.copy(dir);
  cloudMat.uniforms.uSunDir.value.copy(dir);
  if (cloudMatHi) cloudMatHi.uniforms.uSunDir.value.copy(dir); /* V1: Zirkus-Schicht */
  atmoMat.uniforms.uSunDir.value.copy(dir);
  if (atmoMatInner) atmoMatInner.uniforms.uSunDir.value.copy(dir);
}

/* ------------------------------------------------------------ Loop -------- */

function animate(){
  rafId = requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  state.simTime += dt * (1 + state.timeScale * 0.05);

  // sun moves with time scale (Earth rotation illusion)
  if(state.timeScale > 0){
    state.sunLon = (state.sunLon + dt * state.timeScale * 0.4) % 360;
    if(state.sunLon > 180) state.sunLon -= 360;
    updateSunDir();
    const el = document.getElementById('sunlon');
    const v = document.getElementById('v-sunlon');
    if(el && !dragging.sunlon){
      el.value = state.sunLon;
      v.textContent = state.sunLon.toFixed(0) + '°';
    }
  }

  earthMat.uniforms.uTime.value = state.simTime;
  cloudMat.uniforms.uTime.value = state.simTime;
  clouds.rotation.y += dt * 0.004;
  /* V1: Zirkus-Schicht — eigene, langsamere Rotationsrate + geteilter Shader-Takt */
  if (cloudsHi){
    cloudMatHi.uniforms.uTime.value = state.simTime;
    cloudsHi.rotation.y += dt * 0.0026;
  }

  /* Zentrale Animations-Engine: alle Modul-Ticks laufen hier (Etappe 9).
     Leere Engine-Kosten ~0; Module melden sich via CineEngine.start an. */
  cineStep(dt);

  if(state.autoRotate && !dragging.orbit) earth.rotation.y += dt * 0.05;

  /* V8.1: Intro-Fly-in (ease-out-cubic). Läuft vor controls.update(), damit
     der Damping-Effekt auf der intro-gesteuerten Position nicht kollidiert. */
  if (introT >= 0 && introT < 1) {
    introT = Math.min(1, introT + dt / INTRO_DUR);
    const e = 1 - Math.pow(1 - introT, 3);
    camera.position.lerpVectors(INTRO_FROM, INTRO_TO, e);
  } else if (introT >= 1) {
    introT = 2; // abgeschlossen — kein weiterer Check
  }

  controls.update();
  renderer.render(scene, camera);

  trackPerformance(dt);
  updateStats();
}

/* ------------------------------------------------- Adaptive quality -------- */

/* Phase D: drei feste Qualitätsprofile + adaptiver Modus, der zwischen ihnen
   wechselt. Jedes Profil begrenzt die interne Renderauflösung (Pixel-Ratio). */
const QUALITY_PROFILES = {
  eco:      { label: 'Eco (720p)',    scale: 0.6  },
  standard: { label: 'Standard',      scale: 1.0  },
  high:     { label: 'High (2×)',     scale: 2.0  },
};
let qualityProfile = 'standard';   // aktuell aktives Profil (bei auto: Ziel-Profil)

function setQualityProfile(name){
  if(!QUALITY_PROFILES[name]) return false;
  qualityProfile = name;
  renderScale = QUALITY_PROFILES[name].scale;
  applyRenderScale();
  /* Cine-Engine-Presets synchron halten (Etappe 9): Partikeldichte/Bloom-
     Anker skalieren mit dem Render-Profil, damit teure Effekte die Framerate
     nicht gefaehrden. */
  if(window.CineEngine && window.CineEngine.QUALITY){
    const map = { eco: 'scientific', standard: 'balanced', high: 'high' };
    const q = window.CineEngine.QUALITY[map[name] || 'balanced'];
    if(q) window.CineEngine.emit('quality:preset', { name: map[name] || 'balanced', preset: q });
  }
  return true;
}

let statsTimer = 0, fpsShown = 0;

function trackPerformance(dt){
  if(dt > 0){
    fpsHist.push(1 / dt);
    if(fpsHist.length > 120) fpsHist.shift();
  }
  statsTimer += dt;
  if(statsTimer < 2.0) return;
  statsTimer = 0;
  if(state.quality !== 'auto' || fpsHist.length < 60) return;

  const avg = fpsHist.reduce((a, b) => a + b, 0) / fpsHist.length;
  fpsShown = avg;

  /* Adaptiver Profil-Wechsel mit Hysterese (kein Flattern zwischen Stufen):
     < 40 fps → eine Stufe runter (bis eco); > 57 fps → eine Stufe hoch. */
  const order = ['eco', 'standard', 'high'];
  const idx = order.indexOf(qualityProfile);
  if(avg < 40 && idx > 0){
    setQualityProfile(order[idx - 1]);
  } else if(avg > 57 && idx < order.length - 1 && renderScale < QUALITY_PROFILES[order[idx + 1]].scale){
    setQualityProfile(order[idx + 1]);
  } else if(renderScale > QUALITY_PROFILES[qualityProfile].scale + 1e-6){
    renderScale = QUALITY_PROFILES[qualityProfile].scale; // Greifbremse: nie über dem Profil
    applyRenderScale();
  }
}

function applyRenderScale(){
  renderer.setPixelRatio(pixelCap * renderScale);
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function updateStats(){
  const st = {
    fps: document.getElementById('st-fps'),
    res: document.getElementById('st-res'),
    q:   document.getElementById('st-q'),
  };
  if(st.fps && fpsShown > 0) st.fps.textContent = fpsShown.toFixed(0);
  if(st.res){
    const w = Math.round(window.innerWidth * pixelCap * renderScale);
    const h = Math.round(window.innerHeight * pixelCap * renderScale);
    st.res.textContent = w + '×' + h;
  }
  if(st.q) st.q.textContent = state.quality === 'auto'
    ? 'Auto · ' + Math.round(renderScale * 100) + '%'
    : 'Fest ' + state.quality + '×';
}

/* ------------------------------------------------------------ UI ---------- */

const dragging = { sunlon: false, orbit: false };

function bindUI(){
  const bind = (id, valId, fmt, cb) => {
    const el = document.getElementById(id);
    const v = document.getElementById(valId);
    if(!el) return;
    const h = () => {
      const x = parseFloat(el.value);
      if(v) v.textContent = fmt(x);
      cb(x);
    };
    el.addEventListener('input', h);
    h();
  };

  bind('sunlon', 'v-sunlon', x => x.toFixed(0) + '°', x => { state.sunLon = x; updateSunDir(); });
  bind('sunlat', 'v-sunlat', x => x.toFixed(1) + '°', x => { state.sunLat = x; updateSunDir(); });
  bind('timescale', 'v-timescale', x => x.toFixed(0) + '×', x => { state.timeScale = x; });
  bind('atm', 'v-atm', x => x.toFixed(2), x => { state.atmStrength = x; atmoMat.uniforms.uStrength.value = x; if (atmoMatInner) atmoMatInner.uniforms.uStrength.value = x * 0.55; });
  // Wolken-Zoom (Detailtiefe) + Panorama-Pan (Umschalten der Längengrade)
  if(cloudMat){
    cloudMat.uniforms.uCloudOffset.value.set(0.5, 0);
    ['cloudzoom', 'cloudpan'].forEach(id => {
      const el = document.getElementById(id);
      if(!el) return;
      el.addEventListener('input', () => {
        if(id === 'cloudzoom') cloudMat.uniforms.uCloudOffset.value.x = parseFloat(el.value);
        else cloudMat.uniforms.uCloudOffset.value.y = parseFloat(el.value);
      });
    });
  }
  bind('clouds', 'v-clouds', x => x.toFixed(2), x => {
    state.cloudDensity = x;
    cloudMat.uniforms.uDensity.value = x;
    if (cloudMatHi) cloudMatHi.uniforms.uDensity.value = x * 0.35; /* V1: Zirkus-Schicht mitfuehren */
  });
  bind('cloudalt', 'v-cloudalt', x => x.toFixed(2), x => { state.cloudAlt = x; cloudMat.uniforms.uAlt.value = x; });
  bind('gloss', 'v-gloss', x => x.toFixed(2), x => { state.gloss = x; earthMat.uniforms.uGloss.value = x; });
  bind('wave', 'v-wave', x => x.toFixed(2), x => { state.wave = x; earthMat.uniforms.uWave.value = x; });

  document.getElementById('sunlon').addEventListener('pointerdown', () => dragging.sunlon = true);
  window.addEventListener('pointerup', () => dragging.sunlon = false);

  const vm = document.getElementById('viewmode');
  vm.addEventListener('change', () => {
    state.viewMode = parseInt(vm.value, 10);
    earthMat.uniforms.uViewMode.value = state.viewMode;
    atmoMat.uniforms.uViewMode.value = state.viewMode;
    if (atmoMatInner) atmoMatInner.uniforms.uViewMode.value = state.viewMode;
  });

  const q = document.getElementById('quality');
  q.addEventListener('change', () => {
    state.quality = q.value;
    if(state.quality === 'auto'){
      renderScale = 1.0;
      applyRenderScale();
    } else {
      renderScale = parseFloat(state.quality);
      applyRenderScale();
    }
    updateStats();
  });

  /* Etappe 5 Punkt 12: Cine-Preset (#cine-quality). Der Wert liegt bereits auf
     CineEngine-Niveau (eco/standard/high/ultra, siehe CineEngine.QUALITY);
     setQualityProfile() mappt zusaetzlich auf das Render-Profil und emittiert
     'quality:preset' fuer die Engine/Module. */
  const cq = document.getElementById('cine-quality');
  if (cq) {
    cq.value = state.cineQuality;
    cq.addEventListener('change', () => {
      state.cineQuality = cq.value;
      const preset = window.CineEngine && window.CineEngine.QUALITY
        ? window.CineEngine.QUALITY[cq.value] : null;
      setQualityProfile(cq.value === 'ultra' ? 'high' : cq.value);
      /* Render-Skala aus dem Cine-Preset ableiten (Greifbremse greift, wenn
         der manuelle #quality-Wert hoeher liegt). */
      if (window.CineEngine && window.CineEngine.QUALITY) {
        const engineKey = { eco: 'scientific', standard: 'balanced', high: 'high', ultra: 'ultra' }[cq.value] || 'balanced';
        const qp = window.CineEngine.QUALITY[engineKey];
        if (qp && (state.quality !== 'auto' ? parseFloat(state.quality) >= qp.scale : true)) {
          renderScale = qp.scale;
          applyRenderScale();
        }
      }
      if (window.CineEngine && window.CineEngine.emit) {
        window.CineEngine.emit('cine:preset', { name: cq.value, preset: preset || null });
      }
      updateStats();
    });
  }

  /* Etappe 5 Punkt 12: Effekt-Intensitaet (#fx, 0..150%). */
  bind('fx', 'v-fx', x => x.toFixed(0) + '%', x => { applyFxIntensity(x / 100); });

  const btnRot = document.getElementById('btn-rotate');
  btnRot.addEventListener('click', () => {
    state.autoRotate = !state.autoRotate;
    btnRot.classList.toggle('active', state.autoRotate);
  });

  const btnCine = document.getElementById('btn-cinematic');
  if (btnCine) {
    btnCine.addEventListener('click', () => {
      if (scene.isCinematic()) {
        scene.stopCinematic();
      } else {
        scene.startCinematic();
      }
    });
    /* Sync: Button-Zustand folgt dem Showreel (auch bei ends/Unterbrechung) */
    window.CineEngine && window.CineEngine.on && window.CineEngine.on('ui:cinematic', function (p) {
      btnCine.classList.toggle('active', !!(p && p.active));
    });
  }

  /* Stage 14: Dokumentarischer Film — playDocumentary mit Untertitel-Overlay.
     Button + Caption-Overlay werden programmatisch erzeugt (kein HTML-Eingriff). */
  (function setupDocumentary(){
    if (!window.CineEngine || !window.CineEngine.playDocumentary) return;
    /* Untertitel-Overlay */
    var cap = document.createElement('div');
    cap.id = 'doc-caption';
    cap.style.cssText = 'position:fixed;left:50%;bottom:8%;transform:translateX(-50%);' +
      'max-width:70%;padding:10px 18px;background:rgba(0,0,0,.62);color:#f2f2f2;' +
      'font-size:17px;line-height:1.45;text-align:center;border-radius:8px;' +
      'opacity:0;transition:opacity .5s;pointer-events:none;z-index:50;' +
      'font-family:Georgia,serif;letter-spacing:.2px';
    document.body.appendChild(cap);
    /* Szenen-Label oben (wie bei Dokumentationen) */
    var label = document.createElement('div');
    label.id = 'doc-label';
    label.style.cssText = 'position:fixed;top:12%;left:50%;transform:translateX(-50%);' +
      'color:#cfe3ff;font-size:13px;text-transform:uppercase;letter-spacing:3px;' +
      'opacity:0;transition:opacity .6s;pointer-events:none;z-index:50';
    document.body.appendChild(label);
    /* V6: Letterbox-Balken (Kinoproportionen) + weicher Fade bei
       Szenenuebergaengen — wird von 'documentary:fade' getriggert. */
    function letterboxBar(top){
      var b = document.createElement('div');
      b.className = 'cine-bar';
      b.style.cssText = 'position:fixed;left:0;right:0;height:0;background:#000;' +
        (top ? 'top:0;' : 'bottom:0;') +
        'transition:height .9s cubic-bezier(.4,0,.2,1);pointer-events:none;z-index:49';
      document.body.appendChild(b);
      return b;
    }
    var barTop = letterboxBar(true), barBottom = letterboxBar(false);
    var fadeTimer = null;
    function setCinemaBars(on){
      barTop.style.height = on ? '9vh' : '0';
      barBottom.style.height = on ? '9vh' : '0';
    }
    function softFade(){
      if (fadeTimer) clearTimeout(fadeTimer);
      var f = document.getElementById('cine-fade') || (function(){
        var d = document.createElement('div');
        d.id = 'cine-fade';
        d.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;' +
          'transition:opacity .7s;pointer-events:none;z-index:48';
        document.body.appendChild(d);
        return d;
      })();
      f.style.opacity = '0.55';
      fadeTimer = setTimeout(function(){ f.style.opacity = '0'; }, 800);
    }
    var capTimer = null, labelTimer = null;
    function showCaption(text, ms){
      cap.textContent = text || '';
      cap.style.opacity = text ? '1' : '0';
      if (capTimer) clearTimeout(capTimer);
      capTimer = setTimeout(function(){ cap.style.opacity = '0'; }, Math.max(2000, ms || 6000));
    }
    function showLabel(text, ms){
      label.textContent = text || '';
      label.style.opacity = text ? '0.9' : '0';
      if (labelTimer) clearTimeout(labelTimer);
      labelTimer = setTimeout(function(){ label.style.opacity = '0'; }, Math.max(2000, ms || 5000));
    }
    /* Dokumentar-Button neben dem Cinematic-Button */
    var btnDoc = document.createElement('button');
    btnDoc.id = 'btn-documentary';
    btnDoc.textContent = '🎬 Dokumentarischer Film';
    btnDoc.className = 'btn';
    btnDoc.style.cssText = 'margin-top:6px';
    if (btnCine && btnCine.parentNode) btnCine.parentNode.insertBefore(btnDoc, btnCine.nextSibling);
    btnDoc.addEventListener('click', function () {
      if (scene.isCinematic()) { scene.stopCinematic(); return; }
      var started = window.CineEngine.playDocumentary(scene.cinemaDirector, window.CineEngine);
      if (started) { try { window.CineEngine.emit('ui:cinematic', { active: true }); } catch (e1) {} }
    });
    /* Event-Bridge: Szenen -> Label, Untertitel, Ende */
    window.CineEngine.on('documentary:caption', function (p) {
      showCaption(p && p.text, p && p.ms);
    });
    window.CineEngine.on('documentary:scene', function (p) {
      if (p) showLabel(p.index + '/' + p.total + ' · ' + p.label, 5000);
    });
    /* V6: Fade-In beim Szenenbeginn (sanfter Cutoff), Fade-Out am Szenenende. */
    window.CineEngine.on('documentary:fade', function (p) {
      if (!p) return;
      if (p.phase === 'in') setCinemaBars(true);
      softFade();
      if (p.phase === 'out') { /* Balken bleiben bis documentary:end */ }
    });
    window.CineEngine.on('documentary:end', function () {
      showCaption('', 0);
      showLabel('', 0);
      setCinemaBars(false);
      btnDoc.classList.remove('active');
    });
    window.CineEngine.on('ui:cinematic', function (p) {
      btnDoc.classList.toggle('active', !!(p && p.active));
    });
  })();

  document.getElementById('btn-sunset').addEventListener('click', () => {
    state.sunLat = 0.5;
    state.sunLon = 90;
    state.timeScale = 40;
    document.getElementById('sunlat').value = state.sunLat;
    document.getElementById('v-sunlat').textContent = state.sunLat.toFixed(1) + '°';
    document.getElementById('timescale').value = state.timeScale;
    document.getElementById('v-timescale').textContent = state.timeScale + '×';
    updateSunDir();
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    introT = 2; /* Intro abgeschlossen — Reset springt direkt ins Framing */
    camera.position.copy(INTRO_TO);
    controls.target.set(0, 0, 0);
    controls.update();
  });

  controls.addEventListener('start', () => {
    dragging.orbit = true;
    if (introT < 0) introT = 1; /* Nutzer-Eingriff bricht den Intro-Fly-in ab */
  });
  controls.addEventListener('end', () => dragging.orbit = false);
}

function onResize(){
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

/* ------------------------------------------------------------ Test-Hook ---- */

/* Hook für Tests/Externe: Textur-Status, Umschalten, UV-Referenzwerte. */
window.__earth = {
  get hasMaps(){ return earthMat ? earthMat.uniforms.uUseMaps.value === 1 : false; },
  get files(){ return Object.assign({}, EARTH_TEXTURE_FILES); },
  setUseMaps(v){
    if(earthMat) earthMat.uniforms.uUseMaps.value = v ? 1 : 0;
    if(cloudMat) cloudMat.uniforms.uUseCloudMap.value = v ? 1 : 0;
  },
  uvOf(x, y, z){ return objEquirectUVPair(x, y, z); },
  // Wolken-Feineinstellung für Tests/UI: Zoom 0.5..4, Pan 0..1
  setCloudZoom(v){ if(cloudMat) cloudMat.uniforms.uCloudOffset.value.x = Math.max(0.5, v); },
  setCloudPan(v){ if(cloudMat) cloudMat.uniforms.uCloudOffset.value.y = v % 1; },
  get cloudState(){ return cloudMat ? { zoom: cloudMat.uniforms.uCloudOffset.value.x,
    pan: cloudMat.uniforms.uCloudOffset.value.y, detail: cloudMat.uniforms.uCloudDetail.value } : null; },
};

/* ------------------------------------------------------------ Start ------- */

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}