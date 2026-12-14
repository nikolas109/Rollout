import {
  createDemoFleet,
  DEMO_APPROACH_SPEED_MPS,
  DEMO_CONVOY_SPEED_MPS,
  DEMO_FLEET_DRIVERS,
  DEMO_SPACING_M,
  DEMO_SPAWN_MIN_M,
  DEMO_SPAWN_RADIUS_AROUND_USER_M,
  DEMO_SPAWN_RADIUS_M,
  demoFleetDeparted,
  demoFleetPosition,
  randomPointNear,
  stepDemoFleet,
} from '../demoFleet';
import { haversineMeters, polylineLengthMeters, type LatLng } from '../geo';

const MEETUP: LatLng = { lat: 50.33, lng: 6.94 };
/** Gerade Linie nach Norden, Länge ca. metersNorth */
const north = (from: LatLng, metersNorth: number): LatLng[] => [from, { lat: from.lat + metersNorth / 111_195, lng: from.lng }];
/** Anfahrt aus Süden, die am Treffpunkt endet */
const approachOf = (meters: number): LatLng[] => [{ lat: MEETUP.lat - meters / 111_195, lng: MEETUP.lng }, MEETUP];
const ROUTE = north(MEETUP, 10_000);
const ROUTE_LENGTH = polylineLengthMeters(ROUTE);

test('die fünf Demo-Fahrer mit ihren Fahrzeugen', () => {
  expect(DEMO_FLEET_DRIVERS.map((d) => `${d.name}=${d.model}`)).toEqual([
    'Niklas=BMW 240',
    'Dave=VW Golf 7 R',
    'Julian=BMW M2',
    'Maxi=Lexus IS 200',
    'Yannic=Mitsubishi Eclipse',
  ]);
});

test('Spawnpunkte liegen im Ring zwischen Mindestabstand und 1 km um den Treffpunkt', () => {
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 500; i++) {
    const d = haversineMeters(MEETUP, randomPointNear(MEETUP, DEMO_SPAWN_RADIUS_M, DEMO_SPAWN_MIN_M, random));
    expect(d).toBeGreaterThanOrEqual(DEMO_SPAWN_MIN_M - 1);
    expect(d).toBeLessThanOrEqual(DEMO_SPAWN_RADIUS_M + 1);
  }
  expect(haversineMeters(MEETUP, randomPointNear(MEETUP, 1000, 250, () => 0))).toBeCloseTo(250, 0);
  expect(haversineMeters(MEETUP, randomPointNear(MEETUP, 1000, 250, () => 0.999999))).toBeCloseTo(1000, 0);
});

test('um den eigenen Standort liegen Spawnpunkte im Ring zwischen Mindestabstand und 2 km', () => {
  expect(DEMO_SPAWN_RADIUS_AROUND_USER_M).toBe(2000);
  expect(DEMO_SPAWN_RADIUS_M).toBe(1000);
  expect(DEMO_SPAWN_MIN_M).toBe(250);
  const user: LatLng = { lat: 52.52, lng: 13.405 };
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 500; i++) {
    const d = haversineMeters(user, randomPointNear(user, 2000, 250, random));
    expect(d).toBeGreaterThanOrEqual(249);
    expect(d).toBeLessThanOrEqual(2001);
  }
  expect(haversineMeters(user, randomPointNear(user, 2000, 250, () => 0))).toBeCloseTo(250, 0);
  expect(haversineMeters(user, randomPointNear(user, 2000, 250, () => 0.999999))).toBeCloseTo(2000, 0);
});

test('Fahrzeuge fahren zum Treffpunkt und warten dort, solange noch nicht alle angekommen sind', () => {
  let fleet = createDemoFleet([
    { name: 'A', approach: approachOf(100) },
    { name: 'B', approach: approachOf(1000) },
  ]);
  const first = demoFleetPosition(fleet[0], ROUTE);
  expect(first.speed).toBe(DEMO_APPROACH_SPEED_MPS);
  expect(first.heading).toBeCloseTo(0, 0); // nach Norden

  fleet = stepDemoFleet(fleet, 20, ROUTE_LENGTH); // A (100 m) ist da, B (1000 m) noch nicht
  expect(fleet.map((v) => v.phase)).toEqual(['waiting', 'approach']);
  expect(fleet[0].arrivalOrder).toBe(0);
  const waiting = demoFleetPosition(fleet[0], ROUTE);
  expect(haversineMeters(waiting, MEETUP)).toBeLessThan(1);
  expect(waiting.speed).toBe(0);
  expect(demoFleetDeparted(fleet)).toBe(false);

  // A wartet weiter am Treffpunkt
  fleet = stepDemoFleet(fleet, 20, ROUTE_LENGTH);
  expect(fleet[0].phase).toBe('waiting');
  expect(fleet[0].routeProgressM).toBe(0);
});

test('erst wenn alle da sind, fährt die Kolonne in Ankunftsreihenfolge mit Abstand los', () => {
  let fleet = createDemoFleet([
    { name: 'Spät', approach: approachOf(800) },
    { name: 'Früh', approach: approachOf(100) },
  ]);
  for (let i = 0; i < 10; i++) fleet = stepDemoFleet(fleet, 10, ROUTE_LENGTH);
  expect(demoFleetDeparted(fleet)).toBe(true);
  const [late, early] = fleet;
  expect(early.arrivalOrder).toBe(0);
  expect(late.arrivalOrder).toBe(1);
  // Der Erste fährt vorne, der Zweite folgt mit DEMO_SPACING_M Abstand
  expect(early.routeProgressM - late.routeProgressM).toBeCloseTo(DEMO_SPACING_M, 5);

  // Der Hintere steht am Treffpunkt, bis er an der Reihe ist
  while (fleet[0].routeProgressM < 0) {
    expect(haversineMeters(demoFleetPosition(fleet[0], ROUTE), MEETUP)).toBeLessThan(1);
    fleet = stepDemoFleet(fleet, 1, ROUTE_LENGTH);
  }
  fleet = stepDemoFleet(fleet, 10, ROUTE_LENGTH);
  const pos = demoFleetPosition(fleet[1], ROUTE);
  expect(pos.speed).toBe(DEMO_CONVOY_SPEED_MPS);
  expect(pos.heading).toBeCloseTo(0, 0);
});

test('am Ziel bleiben die Fahrzeuge stehen', () => {
  let fleet = createDemoFleet([{ name: 'A', approach: approachOf(50) }]);
  for (let i = 0; i < 100; i++) fleet = stepDemoFleet(fleet, 60, ROUTE_LENGTH);
  expect(fleet[0].routeProgressM).toBe(ROUTE_LENGTH);
  const pos = demoFleetPosition(fleet[0], ROUTE);
  expect(haversineMeters(pos, ROUTE[1])).toBeLessThan(1);
  expect(pos.speed).toBe(0);
});

test('Anfahrt ohne Länge (Spawn direkt am Treffpunkt) zählt sofort als angekommen', () => {
  const fleet = stepDemoFleet(createDemoFleet([{ name: 'A', approach: [MEETUP, MEETUP] }]), 1, ROUTE_LENGTH);
  expect(fleet[0].phase).toBe('convoy');
});
