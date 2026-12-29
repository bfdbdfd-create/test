/* =============================================================================
   PLANETARY EARTH OBSERVATORY — plates.js
   Etappe 2: Tektonische Platten — Daten + Kinematik-Modul (KEIN Three.js-Code)

   wissenschaftliches modell (dokumentation):
   -----------------------------------------------------------------------------
   Annahmen des Modells:
   - Die Lithosphäre besteht aus 10 simplifizierten, starren platten
     (vereinfachung der realen ~15 hauptplatten; Kleinstplatten fehlen).
   - Jede Platte bewegt sich als rotation auf der kugeloberfläche
     (eulerscher rotationssatz). Die rotation wird NICHT aus vermessenen
     euler-polen vorgegeben, sondern aus einem ankerpunkt + geschwindigkeit
     (azimut) abgeleitet: omega = (r_unit x v) / R  (minimalnorm-lösung,
     d.h. der euler-pol liegt senkrecht zum ankerpunkt).
   - Geschwindigkeiten und ankerpunkte sind Größenordnungen aus
     MORVEL/Nuvel-1-artigen plattengeschwindigkeiten (cm/a),
     GERUNDET auf zwei signifikante stellen — illustrativesEducationsmodell,
     keine vermessungsgenaue reconstruction.
   - Grenzen sind vereinfachte polylines (keine präzise geodätische Geometrie).

   gültige funktionen:
   - omega-Vektor (rad/Myr) pro platte, aus anker+geschwindigkeit
   - geschwindigkeitsfeld v(lat, lon) einer platte (oste/norden, cm/a)
   - endgültige rotation eines punktes nach t Myr (starr, exakt auf der kugel)
   - relative geschwindigkeit zweier platten an einem grenzpunkt
     (= geschwindigkeit, mit der material an einergrenze auseinander-,
     übereinander- oder seitlich aneinander vorbeigeht)

   known limitations:
   - keine deformation in der intraplate (starre platten — reale platten
     deformieren), keine platten-generation/-vernichtung an grenzen,
     kinematik ist rein illustrativ-langzeit-extrapolation.
   ============================================================================= */
(function (global) {
    'use strict';

    var EARTH_RADIUS_KM = 6371.0088;
    var DEG = Math.PI / 180;

    function deg2rad(d) { return d * DEG; }
    function rad2deg(r) { return r / DEG; }

    /* ---- Vektor-Helfer (Flachobjekte {x,y,z}) ---- */
    function vadd(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
    function vsub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
    function vmul(a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; }
    function vcross(a, b) {
        return {
            x: a.y * b.z - a.z * b.y,
            y: a.z * b.x - a.x * b.z,
            z: a.x * b.y - a.y * b.x
        };
    }
    function vdot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
    function vnorm(a) { return Math.sqrt(vdot(a, a)); }
    function vunit(a) { var n = vnorm(a); return n > 0 ? vmul(a, 1 / n) : { x: 0, y: 0, z: 0 }; }

    function latLonToVec(lat, lon) {
        var la = deg2rad(lat), lo = deg2rad(lon);
        return {
            x: Math.cos(la) * Math.cos(lo),
            y: Math.cos(la) * Math.sin(lo),
            z: Math.sin(la)
        };
    }

    function vecToLatLon(v) {
        var n = vnorm(v) || 1;
        var x = v.x / n, y = v.y / n, z = v.z / n;
        return {
            lat: rad2deg(Math.asin(Math.max(-1, Math.min(1, z)))),
            lon: rad2deg(Math.atan2(y, x))
        };
    }

    /* Lokale Tangentialbasen (Standard-Geodäsie): Ost und Nord */
    function basisEast(lat, lon) {
        var la = deg2rad(lat), lo = deg2rad(lon);
        return { x: -Math.sin(lo), y: Math.cos(lo), z: 0 };
    }
    function basisNorth(lat, lon) {
        var la = deg2rad(lat), lo = deg2rad(lon);
        return {
            x: -Math.sin(la) * Math.cos(lo),
            y: -Math.sin(la) * Math.sin(lo),
            z: Math.cos(la)
        };
    }

    /* ============================================================================
       PLATTEN-DATENSATZ
       anchor:     Ankerpunkt (lat, lon) — Referenzpunkt der Platte
       speedCmYr:  Geschwindigkeit in cm/Jahr (cm/a)
       azimuthDeg: Kompass-Richtung (0 = Nord, 90 = Ost)
       type:       'oceanic' | 'continental' | 'mixed'
       ============================================================================ */
    var PLATE_DEFS = [
        { id: 'PAC', name: 'Pazifische Platte', anchor: { lat: 0, lon: -160 }, speedCmYr: 7.0, azimuthDeg: 300, type: 'oceanic', color: 0x2e6f9e },
        { id: 'NAZ', name: 'Nazca-Platte', anchor: { lat: -20, lon: -95 }, speedCmYr: 7.5, azimuthDeg: 85, type: 'oceanic', color: 0x3d8b6f },
        { id: 'IND', name: 'Indo-Australische Platte', anchor: { lat: -20, lon: 90 }, speedCmYr: 6.0, azimuthDeg: 15, type: 'mixed', color: 0x9a7b2f },
        { id: 'PHS', name: 'Philippinische See-Platte', anchor: { lat: 15, lon: 135 }, speedCmYr: 8.0, azimuthDeg: 320, type: 'oceanic', color: 0x7a4fa3 },
        { id: 'AUC', name: 'Arabische Platte', anchor: { lat: 23, lon: 45 }, speedCmYr: 2.5, azimuthDeg: 60, type: 'mixed', color: 0xa35f3d },
        { id: 'AFR', name: 'Afrikanische Platte', anchor: { lat: 5, lon: 20 }, speedCmYr: 2.2, azimuthDeg: 75, type: 'mixed', color: 0xb08d2a },
        { id: 'SAM', name: 'Südamerikanische Platte', anchor: { lat: -15, lon: -60 }, speedCmYr: 2.5, azimuthDeg: 285, type: 'mixed', color: 0x2f8f4e },
        { id: 'ANT', name: 'Antarktische Platte', anchor: { lat: -75, lon: 20 }, speedCmYr: 0.5, azimuthDeg: 90, type: 'mixed', color: 0x6f8fa3 },
        { id: 'EUR', name: 'Eurasische Platte', anchor: { lat: 55, lon: 60 }, speedCmYr: 0.8, azimuthDeg: 95, type: 'mixed', color: 0x8f6f4e },
        { id: 'NAM', name: 'Nordamerikanische Platte', anchor: { lat: 45, lon: -100 }, speedCmYr: 1.5, azimuthDeg: 255, type: 'mixed', color: 0x4e7f8f }
    ];

    /* Ableitung des Eulerschen Rotationsvektors pro Platte:
       omega [rad/Myr] = (r_unit x v) / R
       v [cm/a] -> [m/Myr]: 1 cm/a = 1e4 m/Myr
       R in Metern. */
    var PLATES = PLATE_DEFS.map(function (p) {
        var rUnit = latLonToVec(p.anchor.lat, p.anchor.lon);
        /* Geschwindigkeitsvektor in 3D aus Azimut (Kompass): */
        var E = basisEast(p.anchor.lat, p.anchor.lon);
        var N = basisNorth(p.anchor.lat, p.anchor.lon);
        var az = deg2rad(p.azimuthDeg);
        var vTangent = vadd(vmul(E, Math.sin(az)), vmul(N, Math.cos(az))); // Einheitsvektor Richtung
        var vMPerMyr = p.speedCmYr * 1e4;                                  // m/Myr
        var Rm = EARTH_RADIUS_KM * 1000;
        var omega = vmul(vcross(rUnit, vTangent), vMPerMyr / Rm);          // rad/Myr

        /* Eulerscher Pol: Schnittpunkt der Rotationsachse mit der Erdoberfläche.
           Kandidaten +/-omega; der positive Pol liegt auf der kontraktiven
           Seite (vektor zeigt gegen die Bewegung). */
        var poleA = vecToLatLon(omega);
        var poleB = vecToLatLon(vmul(omega, -1));
        var pole = vdot(omega, rUnit) >= 0 ? poleB : poleA;

        return {
            id: p.id, name: p.name, type: p.type, color: p.color,
            anchor: p.anchor, speedCmYr: p.speedCmYr, azimuthDeg: p.azimuthDeg,
            omega: omega,               // Rotationsvektor [rad/Myr]
            omegaMag: vnorm(omega),     // Betrag [rad/Myr]
            eulerPole: pole             // {lat, lon} des Eulerschen Pols
        };
    });

    function plateById(id) {
        for (var i = 0; i < PLATES.length; i++) if (PLATES[i].id === id) return PLATES[i];
        return null;
    }

    /* Geschwindigkeit eines Punktes auf der Platte `id` in cm/a,
       zerlegt in lokale Oste-/Nordkomponenten. */
    function velocityAt(plateId, lat, lon) {
        var p = plateById(plateId);
        if (!p) return null;
        /* Geschwindigkeit eines Punktes auf der Platte `id` in cm/a.
           Umrechnung: v[km/Myr] = omega [rad/Myr] * R [km];
           1 km/Myr = 1e5 cm / 1e6 a = 0.1 cm/a. */
        var r = latLonToVec(lat, lon);                 // Einheitsvektor
        var vCmPerYear = vmul(vcross(p.omega, r), EARTH_RADIUS_KM * 0.1);
        var E = basisEast(lat, lon), N = basisNorth(lat, lon);
        return {
            east: vdot(vCmPerYear, E),
            north: vdot(vCmPerYear, N),
            speed: vnorm(vCmPerYear)
        };
    }

    /* Relative Geschwindigkeit zweier Platten an einem Punkt (cm/a).
       Größe/Richtung beschreibt, mit welcher Relativgeschwindigkeit
       Material an der Grenze zwischen beiden Platten auseinander-,
       übereinander- oder seitlich aneinander vorbeigeht. */
    function relativeVelocity(plateIdA, plateIdB, lat, lon) {
        var va = velocityAt(plateIdA, lat, lon);
        var vb = velocityAt(plateIdB, lat, lon);
        if (!va || !vb) return null;
        var dE = vb.east - va.east;
        var dN = vb.north - va.north;
        return { east: dE, north: dN, speed: Math.sqrt(dE * dE + dN * dN) };
    }

    /* Rotiert einen Punkt starr mit der Platte `id` um t Myr.
       Rotation nach Rodriques Formel, exakt auf der Einheitskugel. */
    function rotatePoint(plateId, lat, lon, tMyr) {
        var p = plateById(plateId);
        if (!p) return null;
        var r = latLonToVec(lat, lon);
        var axis = vunit(p.omega);
        var theta = p.omegaMag * tMyr; // rad
        var c = Math.cos(theta), s = Math.sin(theta);
        var dot = vdot(axis, r);
        var rx = axis.x * dot * (1 - c) + (r.x * c - axis.y * r.z * s + axis.z * r.y * s);
        var ry = axis.y * dot * (1 - c) + (r.y * c - axis.z * r.x * s + axis.x * r.z * s);
        var rz = axis.z * dot * (1 - c) + (r.z * c - axis.x * r.y * s + axis.y * r.x * s);
        return vecToLatLon({ x: rx, y: ry, z: rz });
    }

    /* ============================================================================
       GRENZEN (vereinfachte Polylines, illustrative Geometrie)
       type: 'divergent' | 'convergent' | 'transform'
       subduction: true  = ozeanische Subduktion (Graben), sonst Kontinentkollision
       plates: [idA, idB] — benachbarte Platten für Relativgeschwindigkeiten
       ============================================================================ */
    var BOUNDARIES = [
        {
            name: 'Mittelatlantischer Rücken', type: 'divergent', plates: ['NAM', 'EUR'],
            points: [[78, -2], [70, -8], [64, -18], [55, -30], [45, -28], [36, -34], [26, -44], [16, -46], [6, -42], [0, -30], [-6, -26], [-16, -16], [-26, -14], [-36, -16], [-46, -14], [-55, -12]]
        },
        {
            name: 'Ostpazifischer Rücken', type: 'divergent', plates: ['PAC', 'NAM'],
            points: [[26, -110], [16, -106], [6, -104], [-4, -106], [-14, -110], [-24, -113], [-34, -113], [-44, -112], [-52, -118]]
        },
        {
            name: 'Pazifisch-Antarktischer Rücken', type: 'divergent', plates: ['PAC', 'ANT'],
            points: [[-52, -125], [-56, -140], [-58, -158], [-60, -175], [-61, 175], [-60, 160], [-58, 148]]
        },
        {
            name: 'Südostindischer Rücken', type: 'divergent', plates: ['IND', 'ANT'],
            points: [[-30, 70], [-36, 80], [-42, 92], [-46, 104], [-49, 118], [-53, 132], [-57, 148], [-60, 162]]
        },
        {
            name: 'Centralindischer Rücken', type: 'divergent', plates: ['IND', 'AFR'],
            points: [[-26, 68], [-16, 66], [-6, 62], [4, 60], [11, 56]]
        },
        {
            name: 'Südwestindischer Rücken', type: 'divergent', plates: ['IND', 'AFR'],
            points: [[-30, 66], [-36, 54], [-42, 40], [-47, 26], [-51, 14]]
        },
        {
            name: 'Peru-Chile-Graben', type: 'convergent', subduction: true, plates: ['NAZ', 'SAM'],
            points: [[4, -80], [-6, -82], [-16, -77], [-26, -71], [-36, -73], [-45, -76]]
        },
        {
            name: 'Mittelamerika-Graben', type: 'convergent', subduction: true, plates: ['COC', 'NAM'],
            points: [[20, -106], [15, -95], [12, -89], [8, -84], [5, -78]]
        },
        {
            name: 'Kaskadien-Subduktion', type: 'convergent', subduction: true, plates: ['PAC', 'NAM'],
            points: [[48, -127], [43, -126], [39, -125]]
        },
        {
            name: 'Aleuten-Graben (Ost)', type: 'convergent', subduction: true, plates: ['PAC', 'NAM'],
            points: [[52, -175], [53, 172], [52, 162], [51, 156]]
        },
        {
            name: 'Japan-Graben', type: 'convergent', subduction: true, plates: ['PHS', 'EUR'],
            points: [[45, 152], [38, 145], [32, 142], [30, 140]]
        },
        {
            name: 'Mariana-Graben', type: 'convergent', subduction: true, plates: ['PAC', 'PHS'],
            points: [[35, 143], [25, 146], [15, 147]]
        },
        {
            name: 'Tonga-Kermadec-Graben', type: 'convergent', subduction: true, plates: ['PAC', 'IND'],
            points: [[-15, -174], [-22, -173], [-30, -177], [-36, 178]]
        },
        {
            name: 'Sunda-Graben', type: 'convergent', subduction: true, plates: ['IND', 'EUR'],
            points: [[5, 95], [-5, 100], [-10, 112], [-10, 124]]
        },
        {
            name: 'Philippinengraben', type: 'convergent', subduction: true, plates: ['PAC', 'PHS'],
            points: [[20, 129], [12, 127], [5, 128]]
        },
        {
            name: 'Himalaya-Kollision', type: 'convergent', subduction: false, plates: ['IND', 'EUR'],
            points: [[32, 72], [30, 80], [29, 88], [28, 96]]
        },
        {
            name: 'San-Andreas-Verwerfung', type: 'transform', plates: ['PAC', 'NAM'],
            points: [[40, -124], [37, -122], [35, -120], [33, -117]]
        },
        {
            name: 'Alpine-Verwerfung (Neuseeland)', type: 'transform', plates: ['PAC', 'IND'],
            points: [[-44, 168], [-42, 172]]
        },
        {
            name: 'Nordanatolische Störungszone', type: 'transform', plates: ['AUC', 'EUR'],
            points: [[41, 30], [40, 35], [39, 41], [38, 44]]
        },
        {
            name: 'Rücken Indik-Afrika Übergang (Aden)', type: 'divergent', plates: ['AUC', 'AFR'],
            points: [[14, 44], [13, 48], [12, 52]]
        }
    ];

    var TYPE_COLORS = {
        divergent: 0xff7a3c,   // warm: Spreadingszentrum
        convergent: 0xff3c5c,  // rot: Subduktion/Kollision
        transform: 0x3cff9a    // grün: Strike-Slip
    };

    var TYPE_LABELS = {
        divergent: 'Divergent (Spreadingszentrum)',
        convergent: 'Konvergent (Subduktion/Kollision)',
        transform: 'Transform (Strike-Slip)'
    };

    /* Konsistenz-Prüfung (für Tests): omega-Betrag plausibel?
       Physikalische Obergrenze: die schnellste Platte (Pazifische, ~10 cm/a)
       entspricht |omega| = v/R ~ 5e-6 rad/a = 5e-3 rad/Myr. Toleranz 2e-2. */
    function validate() {
        var problems = [];
        PLATES.forEach(function (p) {
            if (!(p.omegaMag > 0)) problems.push(p.id + ': omega=0');
            if (p.omegaMag > 2e-2) problems.push(p.id + ': omega zu groß');
            var v = velocityAt(p.id, p.anchor.lat, p.anchor.lon);
            if (Math.abs(v.speed - p.speedCmYr) > 0.15) problems.push(p.id + ': Anker-Geschwindigkeit weicht ab');
        });
        return problems;
    }

    var api = {
        EARTH_RADIUS_KM: EARTH_RADIUS_KM,
        PLATES: PLATES,
        BOUNDARIES: BOUNDARIES,
        TYPE_COLORS: TYPE_COLORS,
        TYPE_LABELS: TYPE_LABELS,
        plateById: plateById,
        velocityAt: velocityAt,
        relativeVelocity: relativeVelocity,
        rotatePoint: rotatePoint,
        latLonToVec: latLonToVec,
        vecToLatLon: vecToLatLon,
        validate: validate,
        helpers: { vadd: vadd, vsub: vsub, vmul: vmul, vcross: vcross, vdot: vdot, vnorm: vnorm, vunit: vunit }
    };

    /* Export: Browser (window) oder Node (tests via quickjs/module) */
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (global) {
        global.PlateData = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));