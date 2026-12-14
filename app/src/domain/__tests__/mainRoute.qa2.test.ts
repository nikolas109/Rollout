// QA Runde 2: Rundkurs (5 km raus & zurück), echte Umkehr, Abkürzung, Tracker-Reset, Äquivalenz, AK 14 neu
import { EARTH_RADIUS_M, pointAlongPolyline, polylineLengthMeters, projectOntoPolyline, type LatLng } from '../geo';
import {
  createRouteTracker,
  locateOnRoute,
  nextStepOnRoute,
  OFF_ROUTE_M,
  prepareMainRoute,
  progressOnRoute,
  remainingOnRoute,
} from '../mainRoute';
import type { RouteStep } from '../navigation';

const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);
const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });

const START: LatLng = { lat: 50, lng: 7 };

/** Einfache gerade 10-km-Route nach Norden (nicht mehrdeutig) */
const STRAIGHT_10KM: LatLng[] = [0, 2000, 4000, 6000, 8000, 10_000].map((m) => north(START, m));

/**
 * 5 km raus nach Norden und 5 km auf derselben Strecke zurück zum Start (Start = Ziel, Gesamtlänge 10 km).
 */
const TURNAROUND = north(START, 5000);
const OUT_AND_BACK_10KM: LatLng[] = [
  START,
  north(START, 1000),
  north(START, 2000),
  north(START, 3000),
  north(START, 4000),
  TURNAROUND,
  north(START, 4000),
  north(START, 3000),
  north(START, 2000),
  north(START, 1000),
  START,
];

const OUT_AND_BACK_STEPS: RouteStep[] = [
  { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
  { instruction: 'Geradeaus Richtung Norden', distance_m: 0, duration_s: 0, location: [north(START, 2500).lng, north(START, 2500).lat] },
  { instruction: 'Am Wendepunkt umkehren', distance_m: 0, duration_s: 0, location: [TURNAROUND.lng, TURNAROUND.lat] },
  { instruction: 'Zurück Richtung Start', distance_m: 0, duration_s: 0, location: [north(START, 2500).lng, north(START, 2500).lat] },
  { instruction: 'Ziel erreichen', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
];

describe('QA Runde 2: Rundkurs (Start = Ziel, 5 km raus und zurück)', () => {
  const totalM = polylineLengthMeters(OUT_AND_BACK_10KM);
  const route = prepareMainRoute(OUT_AND_BACK_10KM, OUT_AND_BACK_STEPS)!;

  test('am Start mit GPS-Rauschen voller Wert (nicht 0) und erster Hinweis der Hinfahrt', () => {
    const noisyStart = east(north(START, 4), 5);
    const track = createRouteTracker();
    const loc = track(route, noisyStart);
    const remaining = remainingOnRoute(route, loc, totalM);
    const state = progressOnRoute(route, loc, totalM, 1200);

    expect(remaining).toBeGreaterThan(totalM * 0.99);
    expect(remaining).toBeLessThanOrEqual(totalM);
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(state.next?.instruction).toBe('Geradeaus Richtung Norden');
  });

  test('Fahrt in 500-m-Schritten bis zum Ziel: Restdistanz monoton fallend bis 0, Hinweise passen zum Fortschritt', () => {
    const track = createRouteTracker();
    let previousRemaining = Infinity;
    const seenInstructions = new Set<string>();

    for (let m = 0; m <= totalM; m += 500) {
      const me = east(pointAlongPolyline(OUT_AND_BACK_10KM, m), 3);
      const loc = track(route, me);
      const remaining = remainingOnRoute(route, loc, totalM);
      expect(remaining).toBeLessThanOrEqual(previousRemaining + 1e-6);
      previousRemaining = remaining;

      const step = nextStepOnRoute(route, loc.alongM);
      if (step) seenInstructions.add(step.instruction);
    }

    // Am Ziel (Start = Ziel) ist die Restdistanz 0 und kein Hinweis mehr offen
    const endLoc = track(route, START);
    expect(remainingOnRoute(route, endLoc, totalM)).toBe(0);
    expect(nextStepOnRoute(route, endLoc.alongM)).toBeNull();

    // Sowohl Hin- als auch Rückfahrt-Hinweise wurden passend zum Fortschritt angezeigt
    expect(seenInstructions.has('Geradeaus Richtung Norden')).toBe(true);
    expect(seenInstructions.has('Am Wendepunkt umkehren')).toBe(true);
    expect(seenInstructions.has('Zurück Richtung Start')).toBe(true);
    expect(seenInstructions.has('Ziel erreichen')).toBe(true);
  });

  test('Fahrt in feineren 250-m-Schritten über den Wendepunkt: Restdistanz monoton fallend bis 0', () => {
    const track = createRouteTracker();
    let previousRemaining = Infinity;

    for (let m = 0; m <= totalM; m += 250) {
      const me = east(pointAlongPolyline(OUT_AND_BACK_10KM, m), 3);
      const loc = track(route, me);
      const remaining = remainingOnRoute(route, loc, totalM);
      expect(remaining).toBeLessThanOrEqual(previousRemaining + 1e-6);
      previousRemaining = remaining;
    }

    expect(remainingOnRoute(route, track(route, START), totalM)).toBe(0);
  });
});

describe('QA Runde 2: Echte Umkehr auf einfacher gerader Route', () => {
  const steps: RouteStep[] = [
    { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
    { instruction: 'Marke 2 km', distance_m: 0, duration_s: 0, location: [north(START, 2000).lng, north(START, 2000).lat] },
    { instruction: 'Marke 5 km', distance_m: 0, duration_s: 0, location: [north(START, 5000).lng, north(START, 5000).lat] },
  ];
  const route = prepareMainRoute(STRAIGHT_10KM, steps)!;

  test('3 km vorwärts, dann 1,5 km zurück (Rückschritt > 200 m): Restdistanz steigt wieder auf ~8,5 km', () => {
    const track = createRouteTracker();

    // Vorwärts bis 3 km
    for (const m of [0, 1000, 2000, 3000]) {
      track(route, pointAlongPolyline(STRAIGHT_10KM, m));
    }
    const at3km = track(route, pointAlongPolyline(STRAIGHT_10KM, 3000));
    expect(remainingOnRoute(route, at3km, 10_000)).toBeCloseTo(7000, -1);
    expect(nextStepOnRoute(route, at3km.alongM)?.instruction).toBe('Marke 5 km');

    // Echte Umkehr: 1,5 km zurück auf Position 1,5 km (Rückschritt 1500 m > 200 m)
    const afterReverse = track(route, pointAlongPolyline(STRAIGHT_10KM, 1500));
    const remainingAfterReverse = remainingOnRoute(route, afterReverse, 10_000);
    expect(remainingAfterReverse).toBeGreaterThan(8400);
    expect(remainingAfterReverse).toBeLessThan(8600);
    // Der bereits passierte Hinweis bei 2 km liegt wieder vor dem Fahrer
    expect(nextStepOnRoute(route, afterReverse.alongM)?.instruction).toBe('Marke 2 km');
  });

  test('schrittweise Umkehr von 3 km in 500-m-Schritten zurück auf 1,5 km lässt Restdistanz kontinuierlich steigen', () => {
    const track = createRouteTracker();
    track(route, pointAlongPolyline(STRAIGHT_10KM, 3000));

    let prev = remainingOnRoute(route, track(route, pointAlongPolyline(STRAIGHT_10KM, 3000)), 10_000);
    for (const m of [2500, 2000, 1500]) {
      const rem = remainingOnRoute(route, track(route, pointAlongPolyline(STRAIGHT_10KM, m)), 10_000);
      expect(rem).toBeGreaterThan(prev + 400);
      prev = rem;
    }
    expect(prev).toBeCloseTo(8500, -1);
  });
});

describe('QA Runde 2: Abkürzung auf gerader Route', () => {
  const steps: RouteStep[] = [
    { instruction: 'Marke 4 km', distance_m: 0, duration_s: 0, location: [north(START, 4000).lng, north(START, 4000).lat] },
    { instruction: 'Marke 8 km', distance_m: 0, duration_s: 0, location: [north(START, 8000).lng, north(START, 8000).lat] },
  ];
  const route = prepareMainRoute(STRAIGHT_10KM, steps)!;

  test('Sprung von 2 km auf 7 km Fortschritt ergibt Restdistanz 3 km und passenden nächsten Hinweis', () => {
    const track = createRouteTracker();
    const at2km = track(route, pointAlongPolyline(STRAIGHT_10KM, 2000));
    expect(remainingOnRoute(route, at2km, 10_000)).toBeCloseTo(8000, -1);

    const at7km = track(route, pointAlongPolyline(STRAIGHT_10KM, 7000));
    const rem = remainingOnRoute(route, at7km, 10_000);
    expect(Math.abs(rem - 3000)).toBeLessThanOrEqual(50);
    expect(nextStepOnRoute(route, at7km.alongM)?.instruction).toBe('Marke 8 km');
  });
});

describe('QA Runde 2: Neue Geometrie setzt Tracker zurück', () => {
  test('nach Fahrt ans Ende eines Rundkurses beginnt eine neue Geometrie wieder am Start', () => {
    const totalM = polylineLengthMeters(OUT_AND_BACK_10KM);
    const routeA = prepareMainRoute(OUT_AND_BACK_10KM, [])!;
    const track = createRouteTracker();

    // Bis kurz vor das Ziel fahren
    for (const m of [2000, 5000, 8000, 9900]) {
      track(routeA, pointAlongPolyline(OUT_AND_BACK_10KM, m));
    }
    expect(remainingOnRoute(routeA, track(routeA, START), totalM)).toBe(0);

    // Neue Geometrie (anderer Wendepunkt, also anderer Inhalt) → Tracker-Reset
    const routeB = prepareMainRoute(
      OUT_AND_BACK_10KM.map((p) => (p === TURNAROUND ? north(START, 4500) : p)),
      [],
    )!;
    const noisyStart = east(north(START, 3), 4);
    const locAfterReset = track(routeB, noisyStart);
    expect(locAfterReset.alongM).toBeLessThan(20);
    expect(remainingOnRoute(routeB, locAfterReset, totalM)).toBeGreaterThan(totalM - 30);
  });

  test('Wechsel auf eine komplett andere Route setzt den Fortschritt zurück', () => {
    const routeA = prepareMainRoute(STRAIGHT_10KM, [])!;
    const track = createRouteTracker();
    track(routeA, pointAlongPolyline(STRAIGHT_10KM, 8000));

    const otherLine: LatLng[] = [0, 3000, 6000].map((m) => east(START, m));
    const routeB = prepareMainRoute(otherLine, [])!;
    const loc = track(routeB, START);
    expect(loc.alongM).toBeLessThan(1);
    expect(remainingOnRoute(routeB, loc, 6000)).toBeCloseTo(6000, 0);
  });
});

describe('QA Runde 2: Äquivalenz zu projectOntoPolyline auf nicht mehrdeutiger Route', () => {
  // Leicht geschwungene, streng nach Nordosten verlaufende Route (nicht mehrdeutig, ca. 10 km)
  const CURVED_LINE: LatLng[] = Array.from({ length: 41 }, (_, i) => ({
    lat: 50 + degLat(i * 220),
    lng: 7 + degLng(i * 120 + Math.sin(i / 4) * 80, 50),
  }));
  const totalM = polylineLengthMeters(CURVED_LINE);
  const route = prepareMainRoute(CURVED_LINE, [])!;

  test('an 20 Positionen stimmt die Restdistanz mit Gesamtlänge minus projectOntoPolyline().distanceAlongM (±1 m) überein', () => {
    const track = createRouteTracker();
    // 20 gleichmäßig verteilte Positionen zwischen Start und kurz vor Ziel, inkl. leichtem seitlichem Versatz
    const offsets = [0, 15, -20, 40, -10];
    for (let i = 0; i < 20; i++) {
      const m = (i / 19) * (totalM - 50);
      const pos = east(pointAlongPolyline(CURVED_LINE, m), offsets[i % offsets.length]);
      const projected = projectOntoPolyline(pos, CURVED_LINE)!;
      const expectedRemaining = Math.max(0, totalM - projected.distanceAlongM);

      const remLocate = remainingOnRoute(route, locateOnRoute(route, pos), totalM);
      const remTracked = remainingOnRoute(route, track(route, pos), totalM);

      expect(Math.abs(remLocate - expectedRemaining)).toBeLessThanOrEqual(1);
      expect(Math.abs(remTracked - expectedRemaining)).toBeLessThanOrEqual(1);
    }
  });
});

describe('QA Runde 2: AK 14 neu (Abseits > 1 km mit Zielentfernung, ohne Hinweis und ETA)', () => {
  const steps: RouteStep[] = [
    { instruction: 'Rechts abbiegen', distance_m: 0, duration_s: 0, location: [north(START, 6000).lng, north(START, 6000).lat] },
  ];
  const route = prepareMainRoute(STRAIGHT_10KM, steps)!;

  test('knapp über 1 km abseits: offRoute ohne Hinweis/ETA, aber remainingOnRoute liefert Entfernung zum Ziel', () => {
    const pos = east(pointAlongPolyline(STRAIGHT_10KM, 4000), OFF_ROUTE_M + 50);
    const loc = locateOnRoute(route, pos);
    expect(loc.offsetM).toBeGreaterThan(OFF_ROUTE_M);

    const state = progressOnRoute(route, loc, 10_000, 1200);
    expect(state).toEqual({ kind: 'offRoute' });
    expect(remainingOnRoute(route, loc, 10_000)).toBeCloseTo(6000, -1);
    expect(remainingOnRoute(route, loc, null)).toBeCloseTo(6000, -1);
  });

  test('knapp unter 1 km seitlich: noch auf der Route mit Hinweis, Restdistanz und ETA', () => {
    const pos = east(pointAlongPolyline(STRAIGHT_10KM, 4000), OFF_ROUTE_M - 50);
    const loc = locateOnRoute(route, pos);
    expect(loc.offsetM).toBeLessThan(OFF_ROUTE_M);

    const state = progressOnRoute(route, loc, 10_000, 1200);
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(state.next?.instruction).toBe('Rechts abbiegen');
    expect(state.remainingM).toBeCloseTo(6000, -1);
    expect(state.remainingS).toBeCloseTo(720, 0);
  });
});

describe('QA Runde 2: realistische GPS-Folge und Neuladen der Kolonne', () => {
  const totalM = polylineLengthMeters(OUT_AND_BACK_10KM);

  test('Hin und zurück in 10-m-Schritten (GPS alle 5–10 m): Restdistanz fällt monoton bis 0', () => {
    const route = prepareMainRoute(OUT_AND_BACK_10KM, OUT_AND_BACK_STEPS)!;
    const track = createRouteTracker();
    let previousRemaining = Infinity;
    let worst = 0;
    for (let m = 0; m <= totalM; m += 10) {
      const remaining = remainingOnRoute(route, track(route, east(pointAlongPolyline(OUT_AND_BACK_10KM, m), 3)), totalM);
      worst = Math.max(worst, remaining - previousRemaining);
      previousRemaining = remaining;
    }
    // Rückfahrt: Restdistanz darf nicht wieder ansteigen (Toleranz 1 m)
    expect(worst).toBeLessThanOrEqual(1);
    expect(remainingOnRoute(route, track(route, START), totalM)).toBe(0);
  });

  test('Neuladen der Kolonne liefert dieselbe Geometrie als neues Objekt: Fortschritt bleibt erhalten (kurz vor dem Ziel nicht wieder volle Strecke)', () => {
    // Rechteck-Rundkurs 10 km, Treffpunkt = Ziel
    const loop: LatLng[] = [START, north(START, 2500), east(north(START, 2500), 2500), east(START, 2500), START];
    const loopM = polylineLengthMeters(loop);
    const track = createRouteTracker();
    const routeA = prepareMainRoute(loop, [])!;
    for (let m = 0; m <= loopM - 30; m += 100) track(routeA, pointAlongPolyline(loop, m));

    // useRouteLine erzeugt bei jedem Neuladen (z. B. Schnellstatus eines Mitglieds) ein neues Array gleichen Inhalts
    const reloaded = prepareMainRoute(loop.map((p) => ({ ...p })), [])!;
    const nearEnd = east(north(START, 3), 4);
    expect(remainingOnRoute(reloaded, track(reloaded, nearEnd), loopM)).toBeLessThan(50);
  });
});
