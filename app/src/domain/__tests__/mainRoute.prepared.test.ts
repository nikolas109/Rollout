// Runde 2: vorbereitete Hauptroute (Rechenzeit), Äquivalenz zu nextStep, Rundkurs, Zielentfernung abseits der Route
import * as geo from '../geo';
import { EARTH_RADIUS_M, pointAlongPolyline, projectOntoPolyline, type LatLng } from '../geo';
import {
  createRouteTracker,
  locateOnRoute,
  mainRouteProgress,
  nextStepOnRoute,
  prepareMainRoute,
  progressOnRoute,
  remainingOnRoute,
  remainingRouteDistance,
} from '../mainRoute';
import { nextStep, type RouteStep } from '../navigation';

const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });
const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });

/** Kurvige Route mit n Punkten (wie im Benchmark von Ringo) */
const winding = (n: number): LatLng[] => [...Array(n)].map((_, i) => ({ lat: 50 + i * 0.0003, lng: 7 + Math.sin(i / 50) * 0.01 }));
const stepsOn = (line: LatLng[], count: number): RouteStep[] =>
  [...Array(count)].map((_, i) => {
    const p = line[Math.floor((i * line.length) / count)];
    return { instruction: `Hinweis ${i}`, distance_m: 0, duration_s: 0, location: [p.lng, p.lat] };
  });

afterEach(() => jest.restoreAllMocks());

describe('Befund 1: gleiche Ergebnisse wie nextStep/projectOntoPolyline', () => {
  const line = winding(400);
  const steps = [...stepsOn(line, 20), { instruction: 'ohne Ort', distance_m: 0, duration_s: 0 }];
  const route = prepareMainRoute(line, steps)!;

  test('vorberechnete Länge und Hinweis-Fortschritte stimmen exakt', () => {
    expect(route.lengthM).toBe(geo.polylineLengthMeters(line));
    expect(route.steps).toHaveLength(20);
    route.steps.forEach((s, i) => {
      const [lng, lat] = steps[i].location!;
      expect(s.alongM).toBe(projectOntoPolyline({ lat, lng }, line)!.distanceAlongM);
    });
  });

  test('nächster Hinweis und Entfernung identisch zu nextStep an vielen Positionen, auch neben der Route', () => {
    const track = createRouteTracker();
    for (let m = 0; m <= route.lengthM + 300; m += 397) {
      for (const side of [0, 35, -400]) {
        const me = east(pointAlongPolyline(line, m), side);
        const expected = nextStep(steps, line, me);
        const projection = projectOntoPolyline(me, line)!;
        for (const location of [locateOnRoute(route, me), track(route, me)]) {
          expect(location.alongM).toBe(projection.distanceAlongM);
          expect(location.offsetM).toBe(projection.offsetM);
          const actual = nextStepOnRoute(route, location.alongM);
          expect(actual).toEqual(expected ? { instruction: expected.step.instruction, distanceM: expected.distanceM } : null);
        }
      }
    }
  });
});

describe('Befund 1: pro Positions-Update genau eine Projektion', () => {
  test('10 000 Punkte, 100 Hinweise: kein projectOntoPolyline, eine Abstandsrechnung je Segment', () => {
    const line = winding(10_000);
    const route = prepareMainRoute(line, stepsOn(line, 100))!;
    const track = createRouteTracker();
    const projections = jest.spyOn(geo, 'projectOntoPolyline');
    const distances = jest.spyOn(geo, 'haversineMeters');

    const me = north(line[9990], 5);
    const location = track(route, me);
    const state = progressOnRoute(route, location, 3_000_000, 100_000);
    remainingOnRoute(route, location, 3_000_000);

    expect(state.kind).toBe('route');
    expect(projections).not.toHaveBeenCalled();
    // genau eine Projektion: ein Abstand je Segment, keine Neuberechnung der Routenlänge
    expect(distances).toHaveBeenCalledTimes(line.length - 1);
  });
});

describe('Befund 3: Rundkurs (Start = Ziel)', () => {
  // 10-km-Rechteck: 2,5 km Nord, 2,5 km Ost, 2,5 km Süd, 2,5 km West zurück zum Start
  const START: LatLng = { lat: 50, lng: 7 };
  const loop: LatLng[] = [START];
  for (const [dn, de] of [
    [2500, 0],
    [0, 2500],
    [-2500, 0],
    [0, -2500],
  ]) {
    const last = loop[loop.length - 1];
    loop.push(east(north(last, dn), de));
  }
  loop[loop.length - 1] = START;
  const total = geo.polylineLengthMeters(loop);
  const steps: RouteStep[] = [
    { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
    { instruction: 'Rechts abbiegen', distance_m: 0, duration_s: 0, location: [loop[1].lng, loop[1].lat] },
    { instruction: 'Ziel erreichen', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
  ];
  // GPS-Rauschen: einige Meter nordöstlich vom Treffpunkt, dadurch näher am letzten Segment (kommt von Osten)
  const noisyStart = east(north(START, 3), 4);

  test('am Treffpunkt mit GPS-Rauschen voller Wert, nicht 0', () => {
    expect(projectOntoPolyline(noisyStart, loop)!.segmentIndex).toBe(loop.length - 2); // die Ursache
    expect(remainingRouteDistance(noisyStart, loop, total)).toBeCloseTo(total, -1);
    const state = mainRouteProgress({ me: noisyStart, routeLine: loop, routeDistanceM: total, routeDurationS: 900, destination: START, steps });
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.remainingM).toBeGreaterThan(total - 20);
    expect(state.remainingS).toBeGreaterThan(890);
    expect(state.next?.instruction).toBe('Rechts abbiegen');
  });

  test('fortlaufende Fahrt: Restdistanz sinkt monoton, am Ende 0 und „Ziel erreichen“ kommt vorher', () => {
    const route = prepareMainRoute(loop, steps)!;
    expect(route.steps.map((s) => Math.round(s.alongM))).toEqual([0, 2500, Math.round(route.lengthM)]);
    const track = createRouteTracker();
    let previous = Infinity;
    let sawFinal = false;
    for (let m = 0; m <= total; m += 100) {
      const me = east(pointAlongPolyline(loop, m), 3);
      const location = track(route, me);
      const remaining = remainingOnRoute(route, location, total);
      expect(remaining).toBeLessThanOrEqual(previous + 1e-6);
      previous = remaining;
      if (nextStepOnRoute(route, location.alongM)?.instruction === 'Ziel erreichen') sawFinal = true;
    }
    expect(track(route, noisyStart).alongM).toBeGreaterThan(total - 20);
    expect(remainingOnRoute(route, track(route, START), total)).toBe(0);
    expect(sawFinal).toBe(true);
  });

  test('inhaltlich neue Geometrie setzt den Tracker zurück: wieder Anfang statt Ende', () => {
    const track = createRouteTracker();
    const route = prepareMainRoute(loop, [])!;
    track(route, pointAlongPolyline(loop, total - 50));
    // anderer Inhalt: zweite Ecke 100 m weiter östlich
    const changed = prepareMainRoute(loop.map((p, i) => (i === 2 ? east(p, 100) : p)), [])!;
    expect(track(changed, noisyStart).alongM).toBeLessThan(20);
  });

  test('dieselbe Geometrie als neues Objekt (Neuladen) behält den Fortschritt', () => {
    const track = createRouteTracker();
    const route = prepareMainRoute(loop, [])!;
    track(route, pointAlongPolyline(loop, total - 50));
    const reloaded = prepareMainRoute(loop.map((p) => ({ ...p })), [])!;
    expect(reloaded.geometryKey).toBe(route.geometryKey);
    expect(track(reloaded, noisyStart).alongM).toBeGreaterThan(total - 20);
  });
});

describe('Befund 2: abseits der Route bleibt die Entfernung zum Ziel', () => {
  test('remainingOnRoute liefert die Restdistanz auch neben der Route', () => {
    const line = [0, 5000, 10_000].map((m) => ({ lat: 50 + degLat(m), lng: 7 }));
    const route = prepareMainRoute(line, [])!;
    const location = locateOnRoute(route, east(pointAlongPolyline(line, 4000), 1500));
    expect(progressOnRoute(route, location, 10_000, 1200)).toEqual({ kind: 'offRoute' });
    expect(remainingOnRoute(route, location, 10_000)).toBeCloseTo(6000, -1);
    expect(remainingOnRoute(route, location, null)).toBeCloseTo(6000, -1);
  });
});
