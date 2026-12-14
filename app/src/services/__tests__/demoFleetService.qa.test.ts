// QA-Tests für Demo-Kolonne (AK 1–4, 6–9, A4): Grenzwerte, Schwellen, Sequenzialität, Langstrecke und Datenschutz.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import {
  createDemoFleet,
  DEMO_APPROACH_SPEED_MPS,
  DEMO_SPAWN_MIN_M,
  DEMO_SPAWN_RADIUS_AROUND_USER_M,
  DEMO_SPAWN_RADIUS_M,
  demoFleetPosition,
  randomPointNear,
  stepDemoFleet,
} from '@/domain/demoFleet';
import { haversineMeters, polylineLengthMeters, toLngLat, type LatLng } from '@/domain/geo';
import type { RouteResult } from '@/lib/types';
import { findApproach, startDemoFleetTrip, stopDemoFleet } from '../demoFleetService';
import { calculateRoute } from '../routingService';

jest.mock('../routingService', () => ({ calculateRoute: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabaseUrl: 'http://localhost', supabaseKey: 'key' }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

type MockClientSpies = {
  profileUpserts: unknown[];
  positionUpserts: Record<string, unknown>[];
  rpcCalls: { fn: string; params: unknown }[];
  broadcasts: Record<string, unknown>[];
};

function createMockClientFactory(options: { status?: 'active' | 'ended'; routeLine?: LatLng[] } = {}) {
  const status = options.status ?? 'ended';
  const routeLine = options.routeLine ?? [];
  const spies: MockClientSpies = {
    profileUpserts: [],
    positionUpserts: [],
    rpcCalls: [],
    broadcasts: [],
  };
  let users = 0;

  const factory = () => {
    const channel = {
      subscribe: jest.fn((cb: (state: string) => void) => {
        cb('SUBSCRIBED');
      }),
      send: jest.fn((payload: Record<string, unknown>) => {
        spies.broadcasts.push(payload);
      }),
    };

    const from = (table: string) => {
      const query = {
        upsert: jest.fn(async (row: Record<string, unknown>) => {
          if (table === 'profiles') spies.profileUpserts.push(row);
          if (table === 'positions') spies.positionUpserts.push(row);
          return { error: null };
        }),
        select: () => query,
        eq: () => query,
        order: async () => ({ data: routeLine }),
        single: async () => ({
          data: {
            status,
            route_geometry: routeLine.length >= 2 ? { coordinates: routeLine.map(toLngLat) } : null,
            route_updated_at: '2026-12-14T12:00:00Z',
          },
          error: null,
        }),
      };
      return query;
    };

    return {
      auth: {
        onAuthStateChange: jest.fn(),
        refreshSession: jest.fn(async () => ({ data: { user: null } })),
        signInAnonymously: jest.fn(async () => ({ data: { user: { id: `qa-u${++users}` } }, error: null })),
      },
      realtime: { setAuth: jest.fn(async () => undefined) },
      channel: jest.fn(() => channel),
      removeChannel: jest.fn(async () => undefined),
      from,
      rpc: jest.fn(async (fn: string, params: unknown) => {
        spies.rpcCalls.push({ fn, params });
        return { error: null };
      }),
    };
  };

  return { factory, spies };
}

const route = calculateRoute as jest.MockedFunction<typeof calculateRoute>;
const mockedCreateClient = createClient as jest.MockedFunction<typeof createClient>;

const MEETUP: LatLng = { lat: 50.33, lng: 6.94 };
/** Eigener Standort ca. 30 km nördlich des Treffpunkts */
const FAR_USER: LatLng = { lat: 50.33 + 30_000 / 111_195, lng: 6.94 };

function makeRoute(points: LatLng[], distance_m: number, approximate = false): RouteResult {
  return {
    geometry: { type: 'LineString', coordinates: points.map(toLngLat) },
    distance_m,
    duration_s: distance_m / 10,
    steps: [],
    approximate,
  };
}

beforeEach(() => {
  route.mockReset();
  mockedCreateClient.mockReset();
  const { factory } = createMockClientFactory({ status: 'ended' });
  mockedCreateClient.mockImplementation(factory as unknown as typeof createClient);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  stopDemoFleet();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('AK 1 & AK 2: randomPointNear Grenzwerte und Konstanten', () => {
  test('Konstanten entsprechen exakt den Akzeptanzkriterien', () => {
    expect(DEMO_SPAWN_RADIUS_AROUND_USER_M).toBe(2000);
    expect(DEMO_SPAWN_RADIUS_M).toBe(1000);
    expect(DEMO_SPAWN_MIN_M).toBe(250);
  });

  test.each([
    { name: 'Nürburgring (50.33° N)', center: MEETUP },
    { name: 'Berlin (52.52° N)', center: { lat: 52.52, lng: 13.405 } },
    { name: 'Äquator (0°)', center: { lat: 0, lng: 10 } },
  ])('Grenzwerte () => 0 ≈ 250 m und () => 0.999999 ≈ 2000 m mit Toleranz < 1 m ($name)', ({ center }) => {
    const dMin = haversineMeters(center, randomPointNear(center, 2000, 250, () => 0));
    const dMax = haversineMeters(center, randomPointNear(center, 2000, 250, () => 0.999999));
    expect(Math.abs(dMin - 250)).toBeLessThan(1);
    expect(Math.abs(dMax - 2000)).toBeLessThan(1);
  });

  test('Himmelsrichtungen (N/O/S/W) halten an min- und max-Grenze Toleranz < 1 m ein', () => {
    for (const angleRand of [0, 0.25, 0.5, 0.75]) {
      let minCalls = 0;
      const pMin = randomPointNear(MEETUP, 2000, 250, () => (minCalls++ === 0 ? 0 : angleRand));
      expect(Math.abs(haversineMeters(MEETUP, pMin) - 250)).toBeLessThan(1);

      let maxCalls = 0;
      const pMax = randomPointNear(MEETUP, 2000, 250, () => (maxCalls++ === 0 ? 0.999999 : angleRand));
      expect(Math.abs(haversineMeters(MEETUP, pMax) - 2000)).toBeLessThan(1);
    }
  });

  test('viele deterministische random-Werte in [0, 1) liegen stets im Ring 250–2000 m (< 1 m Toleranz)', () => {
    const fixedValues = [0, 0.0001, 0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 0.9999, 0.999999];
    for (const rDist of fixedValues) {
      for (const rAngle of fixedValues) {
        let i = 0;
        const p = randomPointNear(MEETUP, 2000, 250, () => (i++ === 0 ? rDist : rAngle));
        const d = haversineMeters(MEETUP, p);
        expect(d).toBeGreaterThanOrEqual(250 - 1);
        expect(d).toBeLessThanOrEqual(2000 + 1);
      }
    }

    let seed = 42;
    const prng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 1000; i++) {
      const d = haversineMeters(MEETUP, randomPointNear(MEETUP, 2000, 250, prng));
      expect(d).toBeGreaterThanOrEqual(250 - 1);
      expect(d).toBeLessThanOrEqual(2000 + 1);
    }
  });
});

describe('AK 6: findApproach Schwelle exakt max(2500, 1.5 × Luftlinie)', () => {
  test('weit entfernt (1.5 × Luftlinie > 2500): distance_m === 1.5 × Luftlinie wird sofort angenommen', async () => {
    route.mockImplementation(async ([start, end]) => makeRoute([start, end], 1.5 * haversineMeters(start, end)));
    await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(1);
  });

  test('weit entfernt (1.5 × Luftlinie > 2500): distance_m knapp über 1.5 × Luftlinie sucht weiter', async () => {
    let call = 0;
    route.mockImplementation(async ([start, end]) => {
      const threshold = 1.5 * haversineMeters(start, end);
      // 1. Versuch knapp darüber, 2. Versuch exakt auf der Schwelle
      return makeRoute([start, end], ++call === 1 ? threshold + 0.01 : threshold);
    });
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(2);
    expect(line[0]).toEqual(route.mock.calls[1][0][0]);
  });

  test('naher Treffpunkt (1.5 × Luftlinie < 2500): distance_m === 2500 wird sofort angenommen', async () => {
    route.mockImplementation(async ([start, end]) => makeRoute([start, end], 2500));
    await findApproach(MEETUP, null);
    expect(route).toHaveBeenCalledTimes(1);
  });

  test('naher Treffpunkt (1.5 × Luftlinie < 2500): distance_m === 2500.01 sucht weiter bis alle 4 Versuche', async () => {
    route.mockImplementation(async ([start, end]) => makeRoute([start, end], 2500.01));
    await findApproach(MEETUP, null);
    expect(route).toHaveBeenCalledTimes(4);
  });
});

describe('AK 7: Kürzeste Straßenroute oder Luftlinie bei ausschließlich approximate-Routen', () => {
  test('alle 4 Versuche approximate: gibt Luftlinie des ersten Versuchs zurück', async () => {
    route.mockImplementation(async ([start, end]) => makeRoute([start, end], haversineMeters(start, end), true));
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(4);
    expect(line).toEqual([route.mock.calls[0][0][0], MEETUP]);
  });

  test('alle 4 Versuche zu lang, aber Straßenrouten: kürzeste (auch im 4. Versuch) wird gewählt', async () => {
    const detourMeters = [90_000, 80_000, 70_000, 55_000];
    route.mockImplementation(async ([start, end]) => {
      const m = detourMeters[route.mock.calls.length - 1];
      const via = { lat: end.lat + m / 2 / 111_195, lng: end.lng };
      return makeRoute([start, via, end], m + 10_000);
    });
    const line = await findApproach(MEETUP, FAR_USER);
    expect(route).toHaveBeenCalledTimes(4);
    expect(line[0]).toEqual(route.mock.calls[3][0][0]);
  });
});

describe('AK 8: Anfragezählung (≤ 20) und strikte Sequenzialität', () => {
  test('5 Fahrer × 4 Versuche = genau 20 Anfragen, streng nacheinander ohne Überlappung', async () => {
    const events: string[] = [];
    let active = 0;
    let maxParallel = 0;
    let id = 0;
    route.mockImplementation(async ([start, end]) => {
      const myId = ++id;
      active++;
      maxParallel = Math.max(maxParallel, active);
      events.push(`start:${myId}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      events.push(`end:${myId}`);
      active--;
      return makeRoute([start, end], 1_000_000);
    });

    await startDemoFleetTrip({
      convoyId: 'c-seq',
      inviteCode: 'SEQ123',
      meetup: MEETUP,
      spawnCenter: FAR_USER,
      startTrip: async () => undefined,
    });

    expect(route).toHaveBeenCalledTimes(20);
    expect(maxParallel).toBe(1);
    for (let i = 1; i <= 20; i++) {
      expect(events[(i - 1) * 2]).toBe(`start:${i}`);
      expect(events[(i - 1) * 2 + 1]).toBe(`end:${i}`);
    }
  });
});

describe('AK 9: Weiter Treffpunkt (~30 km) – voller Anfahrtsweg mit 40 km/h, keine Kürzung', () => {
  test('30-km-Anfahrtsweg wird ungekürzt übernommen und vollständig mit 40 km/h abgefahren', async () => {
    route.mockImplementation(async ([start, end]) => {
      const air = haversineMeters(start, end);
      const mid = { lat: (start.lat + end.lat) / 2, lng: (start.lng + end.lng) / 2 };
      return makeRoute([start, mid, end], air * 1.1);
    });

    const approach = await findApproach(MEETUP, FAR_USER);
    const totalLengthM = polylineLengthMeters(approach);
    expect(totalLengthM).toBeGreaterThan(28_000);
    expect(totalLengthM).toBeLessThan(33_000);
    expect(approach[approach.length - 1]).toEqual(MEETUP);

    const mainRoute: LatLng[] = [MEETUP, { lat: MEETUP.lat + 5_000 / 111_195, lng: MEETUP.lng }];
    const mainLengthM = polylineLengthMeters(mainRoute);
    let fleet = createDemoFleet([{ name: 'Niklas', approach }]);

    // Nach halber Fahrzeit (ca. 22,5 Min bei 40 km/h) erst auf halbem Weg, keine Kürzung
    const halfSeconds = Math.floor(totalLengthM / DEMO_APPROACH_SPEED_MPS / 2);
    fleet = stepDemoFleet(fleet, halfSeconds, mainLengthM);
    expect(fleet[0].phase).toBe('approach');
    expect(fleet[0].approachProgressM).toBeCloseTo(halfSeconds * DEMO_APPROACH_SPEED_MPS, 1);
    expect(demoFleetPosition(fleet[0], mainRoute).speed).toBeCloseTo(DEMO_APPROACH_SPEED_MPS, 5);

    // Nach voller Fahrzeit Ankunft am Treffpunkt (1 Fahrzeug → direkt convoy ab Treffpunkt)
    const remainingSeconds = Math.ceil((totalLengthM - fleet[0].approachProgressM) / DEMO_APPROACH_SPEED_MPS) + 1;
    fleet = stepDemoFleet(fleet, remainingSeconds, mainLengthM);
    expect(fleet[0].approachProgressM).toBeCloseTo(totalLengthM, 1);
    expect(fleet[0].phase).toBe('convoy');
    expect(haversineMeters(demoFleetPosition(fleet[0], mainRoute), MEETUP)).toBeLessThan(1);
  });
});

describe('A4: Eigener Standort wird weder gespeichert noch gesendet oder geloggt', () => {
  test('spawnCenter-Koordinaten tauchen in keiner Routing-Anfrage, keinem positions-Insert, keinem Broadcast und keinem Log auf', async () => {
    jest.useFakeTimers();
    const userPos: LatLng = { lat: 48.137154, lng: 11.576124 };
    const mainRoute: LatLng[] = [MEETUP, { lat: MEETUP.lat + 5_000 / 111_195, lng: MEETUP.lng }];
    const { factory, spies } = createMockClientFactory({ status: 'active', routeLine: mainRoute });
    mockedCreateClient.mockImplementation(factory as unknown as typeof createClient);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const storageSpy = jest.spyOn(AsyncStorage, 'setItem');

    // Route führt zuerst nach Osten weg, damit die Fahrt in den ersten 26 s nicht zufällig userPos kreuzt
    route.mockImplementation(async ([start, end]) => {
      const via = { lat: start.lat, lng: start.lng + 0.05 };
      const line = [start, via, end];
      return makeRoute(line, haversineMeters(start, end));
    });

    await startDemoFleetTrip({
      convoyId: 'c-privacy',
      inviteCode: 'PRIV12',
      meetup: MEETUP,
      spawnCenter: userPos,
      startTrip: async () => undefined,
    });

    // 26 Ticks zu je 1 s: löst Broadcasts und positions-Upserts (PERSIST_EVERY_MS = 25 s) aus
    for (let i = 0; i < 26; i++) {
      await jest.advanceTimersByTimeAsync(1000);
    }
    stopDemoFleet();
    await jest.advanceTimersByTimeAsync(1000);

    // Sicherstellen, dass tatsächlich gesendet und gespeichert wurde
    expect(route).toHaveBeenCalledTimes(5);
    expect(spies.broadcasts.length).toBeGreaterThan(0);
    expect(spies.positionUpserts.length).toBeGreaterThanOrEqual(5);

    const latStr = String(userPos.lat);
    const lngStr = String(userPos.lng);

    // 1. Keine Routing-Anfrage enthält userPos (alle Startpunkte sind ≥ 250 m entfernt)
    for (const [points] of route.mock.calls) {
      for (const pt of points) {
        expect(pt).not.toEqual(userPos);
        expect(haversineMeters(pt, userPos)).toBeGreaterThanOrEqual(DEMO_SPAWN_MIN_M - 1);
      }
    }

    // 2. Kein positions-Insert enthält userPos
    for (const row of spies.positionUpserts) {
      expect(row.lat).not.toBe(userPos.lat);
      expect(row.lng).not.toBe(userPos.lng);
    }

    // 3. Kein Broadcast enthält userPos
    for (const msg of spies.broadcasts) {
      const payload = msg.payload as { lat: number; lng: number };
      expect(payload.lat).not.toBe(userPos.lat);
      expect(payload.lng).not.toBe(userPos.lng);
    }

    // 4. Keine Profile, RPCs, AsyncStorage-Einträge oder Logs enthalten userPos
    const serialized = JSON.stringify({
      profiles: spies.profileUpserts,
      rpcs: spies.rpcCalls,
      storage: storageSpy.mock.calls,
      logs: [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls],
    });
    expect(serialized).not.toContain(latStr);
    expect(serialized).not.toContain(lngStr);
  });
});
