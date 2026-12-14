// Leiste zur Hauptroute: Restdistanz, ETA, Zustände, nächstes Fahrzeug und Routenversion (Anforderung „Routenansage“)
import { formatClock, spokenDistance, STALE_AFTER_MS } from '../format';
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

/** Grad Breite für eine Strecke in Metern entlang eines Meridians */
const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
/** Grad Länge für eine Strecke in Metern nach Osten auf Breite lat */
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);

const START: LatLng = { lat: 50, lng: 7 };
const END: LatLng = { lat: 50 + degLat(10_000), lng: 7 };
/** Gerade 10-km-Testroute nach Norden, mit Zwischenpunkten */
const LINE: LatLng[] = [0, 2500, 5000, 7500, 10_000].map((m) => ({ lat: 50 + degLat(m), lng: 7 }));
const along = (m: number) => pointAlongPolyline(LINE, m);
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });

const step = (instruction: string, atM: number): RouteStep => {
  const p = along(atM);
  return { instruction, distance_m: 0, duration_s: 0, location: [p.lng, p.lat] };
};

const input = (overrides: Partial<MainRouteInput> = {}): MainRouteInput => ({
  me: along(5000),
  routeLine: LINE,
  routeDistanceM: 10_000,
  routeDurationS: 1200,
  destination: END,
  steps: [],
  ...overrides,
});

describe('Testroute', () => {
  test('ist 10 km lang', () => {
    expect(haversineMeters(START, END)).toBeCloseTo(10_000, 0);
  });
});

describe('AK 5: Restdistanz', () => {
  test('halbe Strecke → 5000 m (±1 %)', () => {
    const remaining = remainingRouteDistance(along(5000), LINE, 10_000);
    expect(Math.abs(remaining - 5000)).toBeLessThanOrEqual(50);
  });

  test('vor dem Routenstart der volle Wert', () => {
    const before = { lat: 50 - degLat(800), lng: 7 };
    expect(remainingRouteDistance(before, LINE, 10_000)).toBe(10_000);
  });

  test('hinter dem Ziel 0', () => {
    const behind = { lat: END.lat + degLat(800), lng: 7 };
    expect(remainingRouteDistance(behind, LINE, 10_000)).toBe(0);
    // auch wenn die gespeicherte Länge etwas über der Geometrie liegt
    expect(remainingRouteDistance(behind, LINE, 10_400)).toBe(0);
  });

  test('nie negativ', () => {
    expect(remainingRouteDistance(along(9000), LINE, 500)).toBe(0);
  });

  test('mainRouteProgress nutzt route_distance_m', () => {
    const state = mainRouteProgress(input({ me: along(2500) }));
    expect(state.kind).toBe('route');
    if (state.kind !== 'route') return;
    expect(Math.abs(state.remainingM - 7500)).toBeLessThanOrEqual(75);
  });
});

describe('AK 6: Ankunftszeit', () => {
  test('route_duration_s 1200, Restanteil 50 % → jetzt + 600 s', () => {
    const now = Date.parse('2026-12-14T13:00:00Z');
    expect(remainingDuration(1200, 5000, 10_000)).toBe(600);
    expect(arrivalAt(now, remainingDuration(1200, 5000, 10_000))).toBe(now + 600_000);
  });

  test('über mainRouteProgress auf halber Strecke ≈ 600 s', () => {
    const state = mainRouteProgress(input());
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.remainingS).not.toBeNull();
    expect(Math.abs(state.remainingS! - 600)).toBeLessThanOrEqual(6);
  });

  test.each([0, null])('route_distance_m %p → keine ETA, kein Fehler', (distance) => {
    expect(remainingDuration(1200, 5000, distance)).toBeNull();
    expect(arrivalAt(Date.now(), null)).toBeNull();
    const state = mainRouteProgress(input({ routeDistanceM: distance }));
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.remainingS).toBeNull();
    // Restdistanz dann aus der Länge der gespeicherten Geometrie
    expect(Math.abs(state.remainingM - 5000)).toBeLessThanOrEqual(50);
  });

  test('ohne route_duration_s keine ETA', () => {
    const state = mainRouteProgress(input({ routeDurationS: null }));
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.remainingS).toBeNull();
  });
});

describe('Abbiegehinweise (AK 3, 4, 12)', () => {
  const steps = [step('Losfahren', 0), step('Rechts abbiegen auf Hauptstraße', 6000), step('Ziel erreichen', 10_000)];

  test('nächster Hinweis vor der Position mit Entfernung', () => {
    const state = mainRouteProgress(input({ steps }));
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.next?.instruction).toBe('Rechts abbiegen auf Hauptstraße');
    expect(Math.abs(state.next!.distanceM - 1000)).toBeLessThanOrEqual(10);
  });

  test('AK 4: kein weiterer Hinweis vor der Position → null („Der Hauptroute folgen“)', () => {
    const state = mainRouteProgress(input({ me: along(9995), steps: steps.slice(0, 2) }));
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.next).toBeNull();
  });

  test('AK 12: ohne Hinweise (Luftlinien-Fallback) Restdistanz und ETA weiter aus der gespeicherten Route', () => {
    const state = mainRouteProgress(input({ steps: [] }));
    if (state.kind !== 'route') throw new Error(state.kind);
    expect(state.next).toBeNull();
    expect(Math.abs(state.remainingM - 5000)).toBeLessThanOrEqual(50);
    expect(state.remainingS).not.toBeNull();
  });
});

describe('AK 13: keine Geometrie, aber Ziel → Luftlinie mit 50 km/h', () => {
  test.each([[[]], [[START]]])('routeLine %p', (routeLine) => {
    const me = { lat: END.lat - degLat(25_000), lng: 7 };
    const state = mainRouteProgress(input({ me, routeLine, steps: [step('Rechts', 0)] }));
    expect(state.kind).toBe('airline');
    if (state.kind !== 'airline') return;
    expect(state.remainingM).toBeCloseTo(25_000, -1);
    expect(state.remainingS).toBeCloseTo(state.remainingM / FALLBACK_SPEED_MPS, 6);
    expect(FALLBACK_SPEED_MPS * 3.6).toBeCloseTo(50, 10);
  });

  test('weder Geometrie noch Ziel → ohne Hauptroute', () => {
    expect(mainRouteProgress(input({ routeLine: [], destination: null }))).toEqual({ kind: 'noRoute' });
  });
});

describe('AK 14: Abseits der Route ab 1 km', () => {
  test('Schwelle ist DEFAULT_GAP_CONFIG.thresholdM', () => {
    expect(OFF_ROUTE_M).toBe(1000);
  });

  test('1,5 km neben der Route → offRoute', () => {
    expect(mainRouteProgress(input({ me: east(along(5000), 1500) }))).toEqual({ kind: 'offRoute' });
  });

  test('500 m neben der Route → weiter auf der Route', () => {
    expect(mainRouteProgress(input({ me: east(along(5000), 500) })).kind).toBe('route');
  });
});

describe('AK 7: nächstes Fahrzeug', () => {
  const now = Date.parse('2026-12-14T13:00:00Z');
  const me = along(5000);
  const north = (m: number) => ({ lat: me.lat + degLat(m), lng: me.lng });
  const south = (m: number) => ({ lat: me.lat - degLat(m), lng: me.lng });

  test('kleinste Luftlinie in jeder Richtung; eigene, veraltete und pausierte Positionen zählen nicht', () => {
    const result = nearestVehicle(
      me,
      'me',
      [
        { userId: 'me', ...me, lastSeen: now },
        { userId: 'vorne', ...north(500), lastSeen: now },
        { userId: 'hinten', ...south(250), lastSeen: now - 5000 },
        { userId: 'veraltet', ...east(me, 120), lastSeen: now - STALE_AFTER_MS - 1 },
        { userId: 'pausiert', ...east(me, -100), lastSeen: now, sharingPaused: true },
      ],
      now,
    );
    expect(result?.userId).toBe('hinten');
    expect(result!.distanceM).toBeCloseTo(250, 0);
  });

  test('genau 15 s alt zählt noch', () => {
    expect(nearestVehicle(me, 'me', [{ userId: 'a', ...north(120), lastSeen: now - STALE_AFTER_MS }], now)?.userId).toBe('a');
  });

  test('keins vorhanden → null', () => {
    expect(nearestVehicle(me, 'me', [], now)).toBeNull();
    expect(nearestVehicle(me, 'me', [{ userId: 'me', ...me, lastSeen: now }], now)).toBeNull();
  });
});

describe('Routenversion (AK 9, 11)', () => {
  const meetup = { type: 'meetup', label: 'Treffpunkt', ...START };
  const stop = { type: 'stop', label: 'Pause', ...along(5000) };
  const destination = { type: 'destination', label: 'Ziel', ...END };

  test('Punkte in gespeicherter Reihenfolge', () => {
    expect(mainRoutePoints([meetup, stop, destination])).toEqual([START, along(5000), END]);
  });

  test('AK 11: weniger als 2 Wegpunkte oder kein Ziel → null', () => {
    expect(mainRoutePoints([])).toBeNull();
    expect(mainRoutePoints([destination])).toBeNull();
    expect(mainRoutePoints([meetup, stop])).toBeNull();
  });

  test('Schlüssel ändert sich mit Kolonne, route_updated_at und Koordinaten', () => {
    const points = [START, END];
    const key = mainRouteKey('c1', '2026-12-14T10:00:00Z', points);
    expect(mainRouteKey('c1', '2026-12-14T10:00:00Z', [{ ...START }, { ...END }])).toBe(key);
    expect(mainRouteKey('c2', '2026-12-14T10:00:00Z', points)).not.toBe(key);
    expect(mainRouteKey('c1', '2026-12-14T10:05:00Z', points)).not.toBe(key);
    expect(mainRouteKey('c1', '2026-12-14T10:00:00Z', [START, along(5000)])).not.toBe(key);
    expect(mainRouteKey('c1', null, points)).not.toBe(key);
  });
});

describe('Formatierung', () => {
  test('spokenDistance folgt der Rundung von formatDistance', () => {
    expect(spokenDistance(304)).toBe('300 Meter');
    expect(spokenDistance(304, true)).toBe('300 Metern');
    expect(spokenDistance(1540)).toBe('1,5 Kilometer');
    expect(spokenDistance(12_300, true)).toBe('12 Kilometern');
  });

  test('formatClock in Gerätezeit, zweistellig', () => {
    const d = new Date(2026, 11, 14, 9, 5);
    expect(formatClock(d.getTime())).toBe('09:05');
    expect(formatClock(Number.NaN)).toBe('–');
  });
});
