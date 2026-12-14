// QA Runde 3: Figur-8, Serpentine mit ±10 m GPS-Rauschen, Annäherung aus 3 km abseits, Rückkehr nach Abseits auf Rundkurs
import { EARTH_RADIUS_M, pointAlongPolyline, polylineLengthMeters, type LatLng } from '../geo';
import {
  createRouteTracker,
  OFF_ROUTE_M,
  prepareMainRoute,
  progressOnRoute,
  remainingOnRoute,
} from '../mainRoute';

const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);
const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });

/** Punkt p um d Meter senkrecht zur Fahrtrichtung (a -> b) versetzen */
function offsetPerpendicular(p: LatLng, a: LatLng, b: LatLng, dMeters: number): LatLng {
  const cosLat = Math.cos((p.lat * Math.PI) / 180);
  const dx = (b.lng - a.lng) * cosLat;
  const dy = b.lat - a.lat;
  const len = Math.hypot(dx, dy);
  if (len === 0) return p;
  // Normalenvektor (-dy/len, dx/len) in lokalen Koordinaten
  const nx = -dy / len;
  const ny = dx / len;
  return {
    lat: p.lat + degLat(ny * dMeters),
    lng: p.lng + degLng(nx * dMeters, p.lat),
  };
}

/** Position entlang einer Polylinie inkl. seitlichem Versatz senkrecht zum aktuellen Segment */
function pointAlongWithLateralOffset(line: readonly LatLng[], distanceM: number, lateralM: number): LatLng {
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const segLen = polylineLengthMeters([a, b]);
    if (distanceM <= walked + segLen || i === line.length - 2) {
      const p = pointAlongPolyline(line as LatLng[], distanceM);
      return offsetPerpendicular(p, a, b, lateralM);
    }
    walked += segLen;
  }
  return line[line.length - 1];
}

describe('QA Runde 3: Figur-8-Route (kreuzt sich selbst)', () => {
  // Kreuzungspunkt im Zentrum C; Segment 0 (West->Ost) kreuzt Segment 3 (Nord->Süd) rechtwinklig bei C.
  // Start = Ziel bei (-500, 0), Gesamtlänge ca. 6000 m.
  const CENTER: LatLng = { lat: 50.2, lng: 7.2 };
  const at = (eastM: number, northM: number): LatLng => north(east(CENTER, eastM), northM);
  const FIGURE_8: LatLng[] = [
    at(-500, 0),
    at(500, 0),      // kreuzt CENTER bei alongM = 500
    at(500, 1000),
    at(0, 1000),
    at(0, -1000),    // kreuzt CENTER erneut bei alongM = 3500
    at(-500, -1000),
    at(-500, 0),     // zurück am Start/Ziel (alongM = 6000)
  ];

  test('Fahrt in 10-m-Schritten mit 3 m seitlichem Versatz: Restdistanz monoton fallend (Toleranz 1 m), am Ende 0', () => {
    const totalM = polylineLengthMeters(FIGURE_8);
    const route = prepareMainRoute(FIGURE_8, [])!;
    const track = createRouteTracker();

    let previousRemaining = Infinity;
    let maxIncrease = 0;

    for (let m = 0; m <= totalM; m += 10) {
      const pos = pointAlongWithLateralOffset(FIGURE_8, m, 3);
      const loc = track(route, pos);
      const remaining = remainingOnRoute(route, loc, totalM);
      if (previousRemaining !== Infinity) {
        maxIncrease = Math.max(maxIncrease, remaining - previousRemaining);
      }
      expect(remaining).toBeLessThanOrEqual(previousRemaining + 1);
      previousRemaining = remaining;
    }

    expect(maxIncrease).toBeLessThanOrEqual(1);

    // Am Ziel (Ende der Figur-8) ist die Restdistanz 0
    const endLoc = track(route, FIGURE_8[FIGURE_8.length - 1]);
    expect(remainingOnRoute(route, endLoc, totalM)).toBe(0);
  });
});

describe('QA Runde 3: Serpentine (parallele Äste 30 m auseinander, 300 m entlang getrennt)', () => {
  // Zwei parallele Äste 30 m auseinander (y = 0 und y = 30), verbunden durch eine Kehre bei x = 300.
  // Bei x = 165 liegen die parallelen Äste 30 m quer und genau 300 m entlang der Route auseinander (135 + 30 + 135).
  const ORIGIN: LatLng = { lat: 50.3, lng: 7.3 };
  const at = (eastM: number, northM: number): LatLng => north(east(ORIGIN, eastM), northM);
  const SERPENTINE: LatLng[] = [
    at(0, 0),
    at(300, 0),
    at(300, 30),
    at(0, 30),
  ];

  test('Fahrt in 5-m-Schritten mit abwechselndem seitlichem GPS-Rauschen ±10 m: Restdistanz monoton fallend (Toleranz 15 m)', () => {
    const totalM = polylineLengthMeters(SERPENTINE);
    const route = prepareMainRoute(SERPENTINE, [])!;
    const track = createRouteTracker();

    let previousRemaining = Infinity;
    let stepIndex = 0;

    for (let m = 0; m <= totalM; m += 5) {
      const lateralNoise = stepIndex % 2 === 0 ? 10 : -10;
      stepIndex++;
      const pos = pointAlongWithLateralOffset(SERPENTINE, m, lateralNoise);
      const loc = track(route, pos);
      const remaining = remainingOnRoute(route, loc, totalM);

      expect(remaining).toBeLessThanOrEqual(previousRemaining + 15);
      previousRemaining = remaining;
    }

    // Am Ende der Serpentine nahe 0 (bzw. 0 direkt am Ziel)
    const endLoc = track(route, SERPENTINE[SERPENTINE.length - 1]);
    expect(remainingOnRoute(route, endLoc, totalM)).toBe(0);
  });
});

describe('QA Runde 3: Start 3 km abseits und senkrechte Annäherung an die Mitte einer 10-km-Route', () => {
  const START: LatLng = { lat: 50.4, lng: 7.4 };
  const STRAIGHT_10KM: LatLng[] = [0, 2000, 4000, 6000, 8000, 10_000].map((m) => north(START, m));
  const MIDPOINT = north(START, 5000);

  test('über 1 km abseits als offRoute erkannt, sobald < 1 km: auf der Route mit Restdistanz ≈ 5 km', () => {
    const totalM = polylineLengthMeters(STRAIGHT_10KM);
    const route = prepareMainRoute(STRAIGHT_10KM, [])!;
    const track = createRouteTracker();

    // Start 3 km östlich der Routenmitte, senkrechte Annäherung
    for (const offsetM of [3000, 2500, 2000, 1500, 1100]) {
      const pos = east(MIDPOINT, offsetM);
      const loc = track(route, pos);
      expect(loc.offsetM).toBeGreaterThan(OFF_ROUTE_M);
      const state = progressOnRoute(route, loc, totalM, 1200);
      expect(state).toEqual({ kind: 'offRoute' });
      // Auch abseits liefert remainingOnRoute die Restdistanz ab Projektion (≈ 5 km)
      expect(Math.abs(remainingOnRoute(route, loc, totalM) - 5000)).toBeLessThanOrEqual(50);
    }

    // Sobald < 1 km von der Hauptroute entfernt: zurück auf der Route mit Restdistanz ≈ 5 km
    for (const offsetM of [900, 500, 0]) {
      const pos = east(MIDPOINT, offsetM);
      const loc = track(route, pos);
      expect(loc.offsetM).toBeLessThan(OFF_ROUTE_M);
      const state = progressOnRoute(route, loc, totalM, 1200);
      expect(state.kind).toBe('route');
      if (state.kind !== 'route') return;
      expect(Math.abs(state.remainingM - 5000)).toBeLessThanOrEqual(50);
    }
  });
});

describe('QA Runde 3: Abseits (> 1 km) auf einem Rundkurs und Rückkehr an eindeutiger Stelle', () => {
  // 10-km-Quadrat-Rundkurs (2500 m je Seite, Start = Ziel)
  const START: LatLng = { lat: 50.5, lng: 7.5 };
  const LOOP: LatLng[] = [
    START,
    north(START, 2500),
    east(north(START, 2500), 2500),
    east(START, 2500),
    START,
  ];

  test('nach Abseits-Phase (> 1 km) liefert Rückkehr an eindeutiger Stelle der Ostseite die korrekte Restdistanz', () => {
    const totalM = polylineLengthMeters(LOOP);
    const route = prepareMainRoute(LOOP, [])!;
    const track = createRouteTracker();

    // Erstes Stück entlang der Westseite fahren (0 -> 1000 m)
    for (const m of [0, 500, 1000]) {
      const loc = track(route, pointAlongPolyline(LOOP, m));
      expect(progressOnRoute(route, loc, totalM, 1200).kind).toBe('route');
    }

    // Route weit verlassen (> 1 km westlich der Westseite)
    const farWest = east(north(START, 1000), -1500);
    const offLoc1 = track(route, farWest);
    expect(offLoc1.offsetM).toBeGreaterThan(OFF_ROUTE_M);
    expect(progressOnRoute(route, offLoc1, totalM, 1200)).toEqual({ kind: 'offRoute' });

    // Weiter abseits (> 1 km östlich der Ostseite)
    const farEast = east(north(START, 1250), 4000);
    const offLoc2 = track(route, farEast);
    expect(offLoc2.offsetM).toBeGreaterThan(OFF_ROUTE_M);
    expect(progressOnRoute(route, offLoc2, totalM, 1200)).toEqual({ kind: 'offRoute' });

    // Rückkehr zur Route an eindeutiger Stelle: Mitte der Ostseite (alongM = 6250 m -> Restdistanz ≈ 3750 m)
    const returnPoint = pointAlongPolyline(LOOP, 6250);
    const backLoc = track(route, returnPoint);
    expect(backLoc.offsetM).toBeLessThan(10);
    const state = progressOnRoute(route, backLoc, totalM, 1200);
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(Math.abs(state.remainingM - 3750)).toBeLessThanOrEqual(50);
  });
});
