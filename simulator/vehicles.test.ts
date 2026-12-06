import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, pointAlongPolyline, type LatLng } from '../app/src/domain/geo.ts';
import { advance, createFleet, positionOf, reproject } from './vehicles.ts';

const route: LatLng[] = [
  { lat: 50.0, lng: 7.0 },
  { lat: 50.2, lng: 7.0 },
];
const LENGTH = haversineMeters(route[0], route[1]);
const KMH_80 = 80 / 3.6;

test('Flotte startet hintereinander, erstes Fahrzeug vorne', () => {
  const fleet = createFleet(['Marie', 'Tim', 'Lea'], 200, KMH_80);
  assert.deepEqual(fleet.map((v) => v.progressM), [400, 200, 0]);
});

test('rote Ampel: 60 s Halt bei 80 km/h erzeugt einen Abriss > 1 km (Demo-Schritt 5)', () => {
  let [leader, lea] = createFleet(['Marie', 'Lea'], 200, KMH_80);
  lea = { ...lea, holdUntil: 60_000 };
  for (let t = 1_000; t <= 60_000; t += 1_000) {
    leader = advance(leader, 1, t, LENGTH);
    lea = advance(lea, 1, t, LENGTH);
  }
  assert.ok(leader.progressM - lea.progressM > 1000);
});

test('Aufholen mit erhöhter Geschwindigkeit verringert den Abstand', () => {
  let [leader, lea] = createFleet(['Marie', 'Lea'], 1500, KMH_80);
  lea = { ...lea, catchUpUntil: 120_000 };
  const before = leader.progressM - lea.progressM;
  for (let t = 1_000; t <= 60_000; t += 1_000) {
    leader = advance(leader, 1, t, LENGTH);
    lea = advance(lea, 1, t, LENGTH);
  }
  assert.ok(leader.progressM - lea.progressM < before - 500);
});

test('am Ziel bleiben die Fahrzeuge stehen', () => {
  const [v] = createFleet(['Marie'], 0, KMH_80);
  assert.equal(advance({ ...v, progressM: LENGTH - 5 }, 10, 1, LENGTH).progressM, LENGTH);
});

test('Fahrtrichtung zeigt nach Norden und Route-Wechsel behält die Position', () => {
  const [v] = createFleet(['Marie'], 0, KMH_80);
  const moved = { ...v, progressM: 5000 };
  assert.ok(Math.abs(positionOf(moved, route).heading) < 1);

  const newRoute: LatLng[] = [{ lat: 49.9, lng: 7.0 }, ...route];
  const rerouted = reproject(moved, route, newRoute);
  const a = pointAlongPolyline(route, moved.progressM);
  const b = pointAlongPolyline(newRoute, rerouted.progressM);
  assert.ok(haversineMeters(a, b) < 5);
});
