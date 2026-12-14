// QA-Testfälle aus Akzeptanzkriterien AK 4–7, 9, 11–14 (Grenzwerte, Normal- und Fehlerfälle)
import { STALE_AFTER_MS } from '../format';
import { EARTH_RADIUS_M, haversineMeters, pointAlongPolyline, type LatLng } from '../geo';
import {
  arrivalAt,
  FALLBACK_SPEED_MPS,
  mainRouteKey,
  mainRoutePoints,
  mainRouteProgress,
  nearestVehicle,
  OFF_ROUTE_M,
  remainingDuration,
  remainingRouteDistance,
  type MainRouteInput,
} from '../mainRoute';
import type { RouteStep } from '../navigation';

const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);

const START: LatLng = { lat: 50, lng: 7 };
const END: LatLng = { lat: 50 + degLat(10_000), lng: 7 };
const LINE: LatLng[] = [0, 2500, 5000, 7500, 10_000].map((m) => ({ lat: 50 + degLat(m), lng: 7 }));
const along = (m: number) => pointAlongPolyline(LINE, m);
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });
const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
const south = (p: LatLng, m: number): LatLng => ({ lat: p.lat - degLat(m), lng: p.lng });

const step = (instruction: string, atM: number): RouteStep => {
  const p = along(atM);
  return { instruction, distance_m: 0, duration_s: 0, location: [p.lng, p.lat] };
};

const baseInput = (overrides: Partial<MainRouteInput> = {}): MainRouteInput => ({
  me: along(5000),
  routeLine: LINE,
  routeDistanceM: 10_000,
  routeDurationS: 1200,
  destination: END,
  steps: [step('Losfahren', 0), step('Rechts abbiegen', 6000), step('Ziel erreichen', 10_000)],
  ...overrides,
});

describe('QA AK 5: Restdistanz-Grenzwerte', () => {
  test('exakt am Startpunkt liefert volle Restdistanz', () => {
    expect(remainingRouteDistance(START, LINE, 10_000)).toBeCloseTo(10_000, 1);
  });

  test('exakt am Zielpunkt liefert 0', () => {
    expect(remainingRouteDistance(END, LINE, 10_000)).toBe(0);
  });

  test('500 m vor Start (noch innerhalb 1 km) in mainRouteProgress: voller Wert und volle ETA', () => {
    const state = mainRouteProgress(baseInput({ me: south(START, 500) }));
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(state.remainingM).toBe(10_000);
    expect(state.remainingS).toBe(1200);
  });

  test('500 m hinter Ziel (noch innerhalb 1 km) in mainRouteProgress: Restdistanz 0 und ETA 0 s', () => {
    const state = mainRouteProgress(baseInput({ me: north(END, 500) }));
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(state.remainingM).toBe(0);
    expect(state.remainingS).toBe(0);
  });

  test('abgewinkelte 10-km-Route (5 km Nord + 5 km Ost): halbe Strecke am Knick = 5000 m (±1 %)', () => {
    const corner = north(START, 5000);
    const lEnd = east(corner, 5000);
    const lRoute: LatLng[] = [START, corner, lEnd];
    const remaining = remainingRouteDistance(corner, lRoute, 10_000);
    expect(Math.abs(remaining - 5000)).toBeLessThanOrEqual(50);
  });

  test('Fehlerfälle: leere Geometrie oder negatives totalM werden sauber begrenzt', () => {
    expect(remainingRouteDistance(START, [], 10_000)).toBe(10_000);
    expect(remainingRouteDistance(START, [], -500)).toBe(0);
    expect(remainingRouteDistance(along(2000), LINE, -100)).toBe(0);
  });
});

describe('QA AK 6: ETA-Grenzwerte und Fehlerfälle', () => {
  test.each([0, null, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'ungültiges route_distance_m (%p) → remainingDuration null, kein Fehler',
    (badDist) => {
      expect(remainingDuration(1200, 5000, badDist)).toBeNull();
      const state = mainRouteProgress(baseInput({ routeDistanceM: badDist }));
      expect(state.kind).toBe('route');
      if (state.kind !== 'route') return;
      expect(state.remainingS).toBeNull();
      expect(Math.abs(state.remainingM - 5000)).toBeLessThanOrEqual(50);
    },
  );

  test.each([null, -10, Number.NaN, Number.POSITIVE_INFINITY])(
    'ungültiges route_duration_s (%p) → remainingDuration null, kein Fehler',
    (badDur) => {
      expect(remainingDuration(badDur, 5000, 10_000)).toBeNull();
      const state = mainRouteProgress(baseInput({ routeDurationS: badDur }));
      expect(state.kind).toBe('route');
      if (state.kind !== 'route') return;
      expect(state.remainingS).toBeNull();
    },
  );

  test('route_duration_s = 0 oder remainingM = 0 → ETA = jetzt (0 s Restzeit)', () => {
    const now = Date.parse('2026-12-14T13:00:00Z');
    expect(remainingDuration(0, 5000, 10_000)).toBe(0);
    expect(arrivalAt(now, 0)).toBe(now);
    expect(remainingDuration(1200, 0, 10_000)).toBe(0);
  });

  test('negatives remainingM wird bei remainingDuration auf 0 begrenzt', () => {
    expect(remainingDuration(1200, -50, 10_000)).toBe(0);
  });
});

describe('QA AK 7: Nächstes Fahrzeug (15-s-Grenze, paused, >= 3 Fahrzeuge)', () => {
  const now = Date.parse('2026-12-14T14:00:00Z');
  const me = along(5000);

  test('genau 15 s (STALE_AFTER_MS) zählt noch; 15 s + 1 ms ist veraltet und zählt nicht', () => {
    expect(STALE_AFTER_MS).toBe(15_000);

    const atBoundary = nearestVehicle(
      me,
      'me',
      [
        { userId: 'exakt15', ...north(me, 100), lastSeen: now - 15_000 },
        { userId: 'frisch', ...north(me, 300), lastSeen: now },
      ],
      now,
    );
    expect(atBoundary?.userId).toBe('exakt15');

    const overBoundary = nearestVehicle(
      me,
      'me',
      [
        { userId: 'zuAlt', ...north(me, 100), lastSeen: now - 15_001 },
        { userId: 'frisch', ...north(me, 300), lastSeen: now },
      ],
      now,
    );
    expect(overBoundary?.userId).toBe('frisch');
  });

  test('>= 3 andere Fahrzeuge: veraltet und pausiert werden ignoriert, nächstes aktives gewinnt', () => {
    const result = nearestVehicle(
      me,
      'me',
      [
        { userId: 'me', ...me, lastSeen: now },
        { userId: 'staleClose', ...north(me, 50), lastSeen: now - 15_001 },
        { userId: 'pausedClose', ...south(me, 80), lastSeen: now, sharingPaused: true },
        { userId: 'activeFar', ...east(me, 900), lastSeen: now - 2000 },
        { userId: 'activeNear', ...south(me, 220), lastSeen: now - 14_999 },
      ],
      now,
    );
    expect(result?.userId).toBe('activeNear');
    expect(result!.distanceM).toBeCloseTo(220, 0);
  });

  test('alle anderen Fahrzeuge veraltet oder pausiert → null', () => {
    const result = nearestVehicle(
      me,
      'me',
      [
        { userId: 'me', ...me, lastSeen: now },
        { userId: 'stale', ...north(me, 50), lastSeen: now - 20_000 },
        { userId: 'paused', ...south(me, 80), lastSeen: now, sharingPaused: true },
      ],
      now,
    );
    expect(result).toBeNull();
  });

  test('anderes Fahrzeug an exakt gleicher Position → distanceM = 0 (nicht null)', () => {
    const result = nearestVehicle(me, 'me', [{ userId: 'same', ...me, lastSeen: now }], now);
    expect(result).toEqual({ userId: 'same', distanceM: 0 });
  });
});

describe('QA AK 9 & 11: Routenversion und Wegpunkte', () => {
  const meetup = { type: 'meetup', ...START };
  const stop1 = { type: 'stop', ...along(3000) };
  const stop2 = { type: 'stop', ...along(7000) };
  const destination = { type: 'destination', ...END };

  test('AK 11: 3 Wegpunkte ohne destination → null', () => {
    expect(mainRoutePoints([meetup, stop1, stop2])).toBeNull();
  });

  test('AK 11: 2 Wegpunkte mit destination (auch ohne meetup) → gültig', () => {
    expect(mainRoutePoints([stop1, destination])).toEqual([along(3000), END]);
  });

  test('AK 9: geänderte Reihenfolge der Wegpunkte ergibt anderen Schlüssel', () => {
    const k1 = mainRouteKey('c1', '2026-12-14T10:00:00Z', [START, along(3000), END]);
    const k2 = mainRouteKey('c1', '2026-12-14T10:00:00Z', [along(3000), START, END]);
    expect(k1).not.toBe(k2);
  });
});

describe('QA AK 13: Luftlinie ohne Geometrie', () => {
  test('eigene Position direkt am Ziel → 0 m, 0 s, kein NaN', () => {
    const state = mainRouteProgress(baseInput({ me: END, routeLine: [], destination: END }));
    expect(state).toEqual({ kind: 'airline', remainingM: 0, remainingS: 0 });
  });

  test('10 km Luftlinie bei 50 km/h → 720 s', () => {
    const state = mainRouteProgress(baseInput({ me: START, routeLine: [], destination: END }));
    expect(state.kind).toBe('airline');
    if (state.kind !== 'airline') return;
    const expectedM = haversineMeters(START, END);
    expect(state.remainingM).toBeCloseTo(expectedM, 3);
    expect(state.remainingS).toBeCloseTo(expectedM / FALLBACK_SPEED_MPS, 3);
    expect(state.remainingS).toBeCloseTo(720, 0);
  });
});

describe('QA AK 14: Abseits der Route – Grenze knapp unter / über 1 km', () => {
  test('knapp unter 1 km (990 m neben der Route) → weiter auf der Route', () => {
    const pos = east(along(5000), OFF_ROUTE_M - 10);
    const state = mainRouteProgress(baseInput({ me: pos }));
    expect(state.kind).toBe('route');
  });

  test('knapp über 1 km (1010 m neben der Route) → offRoute', () => {
    const pos = east(along(5000), OFF_ROUTE_M + 10);
    const state = mainRouteProgress(baseInput({ me: pos }));
    expect(state).toEqual({ kind: 'offRoute' });
  });

  test('über 1 km vor dem Startpunkt → offRoute', () => {
    const pos = south(START, OFF_ROUTE_M + 20);
    const state = mainRouteProgress(baseInput({ me: pos }));
    expect(state).toEqual({ kind: 'offRoute' });
  });

  test('über 1 km hinter dem Zielpunkt → offRoute', () => {
    const pos = north(END, OFF_ROUTE_M + 20);
    const state = mainRouteProgress(baseInput({ me: pos }));
    expect(state).toEqual({ kind: 'offRoute' });
  });
});
