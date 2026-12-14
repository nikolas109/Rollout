// Demo-Kolonne: Startpunkte um den eigenen Standort (Fallback Treffpunkt) und Wahl des Anfahrtswegs.
import { DEMO_SPAWN_MIN_M, DEMO_SPAWN_RADIUS_AROUND_USER_M, DEMO_SPAWN_RADIUS_M } from '@/domain/demoFleet';
import { haversineMeters, toLngLat, type LatLng } from '@/domain/geo';
import type { RouteResult } from '@/lib/types';
import { findApproach, startDemoFleetTrip, stopDemoFleet } from '../demoFleetService';
import { calculateRoute } from '../routingService';

jest.mock('../routingService', () => ({ calculateRoute: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabaseUrl: 'http://localhost', supabaseKey: 'key' }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn(() => mockClient()) }));

/** Minimaler Supabase-Client für die Demo-Fahrer: Anmeldung, Profil, Beitritt; die Fahrt gilt sofort als beendet. */
function mockClient() {
  let users = 0;
  const query = {
    upsert: jest.fn(async () => ({ error: null })),
    select: () => query,
    eq: () => query,
    order: async () => ({ data: [] }),
    single: async () => ({ data: { status: 'ended', route_geometry: null, route_updated_at: null }, error: null }),
  };
  return {
    auth: {
      onAuthStateChange: jest.fn(),
      refreshSession: jest.fn(async () => ({ data: { user: null } })),
      signInAnonymously: jest.fn(async () => ({ data: { user: { id: `u${++users}` } }, error: null })),
    },
    from: () => query,
    rpc: jest.fn(async () => ({ error: null })),
  };
}

const route = calculateRoute as jest.MockedFunction<typeof calculateRoute>;

const MEETUP: LatLng = { lat: 50.33, lng: 6.94 };
/** Eigener Standort ca. 30 km nördlich des Treffpunkts */
const FAR_USER: LatLng = { lat: 50.33 + 30_000 / 111_195, lng: 6.94 };

function result(points: LatLng[], distance_m: number, approximate = false): RouteResult {
  return { geometry: { type: 'LineString', coordinates: points.map(toLngLat) }, distance_m, duration_s: distance_m / 10, steps: [], approximate };
}

/** Straßenroute vom angefragten Startpunkt zum Treffpunkt mit Länge = factor × Luftlinie (mindestens minM) */
function roadRoute(factor: number, minM = 0) {
  return async ([start, end]: LatLng[]) => result([start, end], Math.max(minM, factor * haversineMeters(start, end)));
}

const requestedStarts = () => route.mock.calls.map(([points]) => points[0]);

beforeEach(() => {
  route.mockReset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => stopDemoFleet());

describe('startDemoFleetTrip: Startbereich der Demo-Fahrer', () => {
  test('mit eigenem Standort liegen alle Startpunkte 250 m bis 2 km um den Standort, Ziel bleibt der Treffpunkt', async () => {
    route.mockImplementation(roadRoute(1.2));
    const startTrip = jest.fn(async () => undefined);
    await startDemoFleetTrip({ convoyId: 'c1', inviteCode: 'ABC123', meetup: MEETUP, spawnCenter: FAR_USER, startTrip });

    expect(route).toHaveBeenCalledTimes(5);
    for (const [points] of route.mock.calls) {
      const d = haversineMeters(FAR_USER, points[0]);
      expect(d).toBeGreaterThanOrEqual(DEMO_SPAWN_MIN_M - 1);
      expect(d).toBeLessThanOrEqual(DEMO_SPAWN_RADIUS_AROUND_USER_M + 1);
      expect(points[points.length - 1]).toEqual(MEETUP);
    }
    expect(startTrip).toHaveBeenCalledTimes(1);
  });

  test.each([null, undefined])('ohne Standort (%s) wie bisher 250 m bis 1 km um den Treffpunkt', async (spawnCenter) => {
    route.mockImplementation(roadRoute(1.2));
    await startDemoFleetTrip({ convoyId: 'c1', inviteCode: 'ABC123', meetup: MEETUP, spawnCenter, startTrip: async () => undefined });

    expect(route).toHaveBeenCalledTimes(5);
    for (const [points] of route.mock.calls) {
      const d = haversineMeters(MEETUP, points[0]);
      expect(d).toBeGreaterThanOrEqual(DEMO_SPAWN_MIN_M - 1);
      expect(d).toBeLessThanOrEqual(DEMO_SPAWN_RADIUS_M + 1);
      expect(points[points.length - 1]).toEqual(MEETUP);
    }
  });

  test('höchstens 4 × 5 = 20 Routing-Anfragen, nacheinander', async () => {
    let running = 0;
    let maxParallel = 0;
    route.mockImplementation(async ([start, end]) => {
      maxParallel = Math.max(maxParallel, ++running);
      await Promise.resolve();
      running--;
      return result([start, end], 1_000_000); // nie passend: alle Versuche werden ausgeschöpft
    });
    await startDemoFleetTrip({ convoyId: 'c1', inviteCode: 'ABC123', meetup: MEETUP, spawnCenter: FAR_USER, startTrip: async () => undefined });
    expect(route).toHaveBeenCalledTimes(20);
    expect(maxParallel).toBe(1);
  });
});

describe('findApproach: Wahl des Anfahrtswegs', () => {
  test('weit entfernter Treffpunkt: Straßenroute bis 1,5 × Luftlinie wird sofort genommen', async () => {
    route.mockImplementation(roadRoute(1.4));
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(1);
    expect(line[0]).toEqual(requestedStarts()[0]);
    expect(line[line.length - 1]).toEqual(MEETUP);
  });

  test('naher Treffpunkt: wie bisher bis 2,5 km sofort, auch wenn das mehr als 1,5 × Luftlinie ist', async () => {
    route.mockImplementation(roadRoute(1, 2500));
    await findApproach(MEETUP, null);
    expect(route).toHaveBeenCalledTimes(1);
  });

  test('jeder Versuch nimmt einen neuen Zufallspunkt; ohne passende Route die kürzeste Straßenroute', async () => {
    const lengths = [50_000, 30_000, 40_000, 60_000];
    route.mockImplementation(async ([start, end]) => {
      const meters = lengths[route.mock.calls.length - 1];
      // Umweg über einen Zwischenpunkt, damit die Linienlänge der angegebenen Länge entspricht (Luftlinie ≤ 1 km)
      const via = { lat: end.lat + meters / 2 / 111_195, lng: end.lng };
      return result([start, via, end], meters + 2000);
    });
    const line = await findApproach(MEETUP, null);
    expect(route).toHaveBeenCalledTimes(4);
    const starts = requestedStarts();
    expect(new Set(starts.map((p) => `${p.lat},${p.lng}`)).size).toBe(4);
    for (const p of starts) {
      const d = haversineMeters(MEETUP, p);
      expect(d).toBeGreaterThanOrEqual(DEMO_SPAWN_MIN_M - 1);
      expect(d).toBeLessThanOrEqual(DEMO_SPAWN_RADIUS_M + 1);
    }
    expect(line[0]).toEqual(starts[1]); // 30 km war die kürzeste
  });

  test('ohne Straßenroute (Routing-Dienst nicht erreichbar) bleibt die Luftlinie des ersten Versuchs', async () => {
    route.mockImplementation(async ([start, end]) => result([start, end], haversineMeters(start, end), true));
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(4);
    expect(line).toEqual([requestedStarts()[0], MEETUP]);
  });

  test('Straßenroute wird der Luftlinie vorgezogen, auch wenn sie zu lang ist', async () => {
    let call = 0;
    route.mockImplementation(async ([start, end]) =>
      ++call === 2 ? result([start, end], 1_000_000) : result([start, end], haversineMeters(start, end), true),
    );
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(4);
    expect(line[0]).toEqual(requestedStarts()[1]);
  });
});
