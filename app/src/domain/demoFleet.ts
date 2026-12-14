/**
 * Demo-Kolonne (nur im Debug-Modus): Fünf virtuelle Fahrer tauchen in Straßen bis 2 km um den eigenen Standort auf
 * (ohne Standort bis 1 km um den Treffpunkt), fahren zum Treffpunkt, warten, bis alle angekommen sind, und fahren
 * dann gemeinsam entlang der Hauptroute zum Ziel.
 * Reine Logik ohne Netzwerk, damit sie sich ohne Server testen lässt.
 */
import { bearingDegrees, EARTH_RADIUS_M, pointAlongPolyline, polylineLengthMeters, type LatLng } from './geo';

export type DemoFleetDriver = { name: string; model: string };

export const DEMO_FLEET_DRIVERS: readonly DemoFleetDriver[] = [
  { name: 'Niklas', model: 'BMW 240' },
  { name: 'Dave', model: 'VW Golf 7 R' },
  { name: 'Julian', model: 'BMW M2' },
  { name: 'Maxi', model: 'Lexus IS 200' },
  { name: 'Yannic', model: 'Mitsubishi Eclipse' },
];

/** Spawnpunkte liegen höchstens so weit vom eigenen Standort entfernt (Luftlinie) */
export const DEMO_SPAWN_RADIUS_AROUND_USER_M = 2000;
/** Fallback ohne eigenen Standort: Spawnpunkte höchstens so weit vom Treffpunkt entfernt (Luftlinie) */
export const DEMO_SPAWN_RADIUS_M = 1000;
/** Mindestabstand zum Mittelpunkt des Spawnbereichs (eigener Standort oder Treffpunkt), damit die Anfahrt sichtbar ist */
export const DEMO_SPAWN_MIN_M = 250;
/** Tempo auf dem Weg zum Treffpunkt (Stadtverkehr) */
export const DEMO_APPROACH_SPEED_MPS = 40 / 3.6;
/** Tempo der Kolonne auf der Hauptroute */
export const DEMO_CONVOY_SPEED_MPS = 80 / 3.6;
/** Abstand der Fahrzeuge bei der gemeinsamen Abfahrt */
export const DEMO_SPACING_M = 250;

export type DemoFleetPhase = 'approach' | 'waiting' | 'convoy';

export type DemoFleetVehicle = {
  name: string;
  /** Anfahrtsweg vom Spawnpunkt (erster Punkt, auf einer Straße) zum Treffpunkt */
  approach: LatLng[];
  approachProgressM: number;
  /** Strecke entlang der Hauptroute; negativ = wartet noch am Treffpunkt auf seinen Abfahrtsplatz */
  routeProgressM: number;
  phase: DemoFleetPhase;
  /** Reihenfolge der Ankunft am Treffpunkt (0 = zuerst da, fährt vorne) */
  arrivalOrder: number | null;
};

export type DemoFleetPosition = LatLng & { heading: number; speed: number };

/**
 * Zufälliger Punkt im Kreisring [minM, radiusM] um center (gleichverteilt über die Fläche).
 * random liefert Werte in [0, 1) und ist für Tests austauschbar.
 */
export function randomPointNear(
  center: LatLng,
  radiusM = DEMO_SPAWN_RADIUS_M,
  minM = DEMO_SPAWN_MIN_M,
  random: () => number = Math.random,
): LatLng {
  const distance = Math.sqrt(minM * minM + random() * (radiusM * radiusM - minM * minM));
  const angle = random() * 2 * Math.PI;
  const dLat = (distance * Math.cos(angle)) / EARTH_RADIUS_M;
  const dLng = (distance * Math.sin(angle)) / (EARTH_RADIUS_M * Math.cos((center.lat * Math.PI) / 180));
  return { lat: center.lat + (dLat * 180) / Math.PI, lng: center.lng + (dLng * 180) / Math.PI };
}

export function createDemoFleet(approaches: { name: string; approach: LatLng[] }[]): DemoFleetVehicle[] {
  return approaches.map(({ name, approach }) => ({
    name,
    approach,
    approachProgressM: 0,
    routeProgressM: 0,
    phase: 'approach',
    arrivalOrder: null,
  }));
}

/** Einen Zeitschritt weiterrechnen. routeLengthM = Länge der Hauptroute. */
export function stepDemoFleet(fleet: DemoFleetVehicle[], dtS: number, routeLengthM: number): DemoFleetVehicle[] {
  let arrived = fleet.filter((v) => v.arrivalOrder !== null).length;
  let next = fleet.map((v) => {
    if (v.phase !== 'approach') return v;
    const length = polylineLengthMeters(v.approach);
    const progress = Math.min(length, v.approachProgressM + DEMO_APPROACH_SPEED_MPS * dtS);
    if (progress < length) return { ...v, approachProgressM: progress };
    return { ...v, approachProgressM: length, phase: 'waiting' as const, arrivalOrder: arrived++ };
  });

  // Erst wenn alle am Treffpunkt stehen, fährt die Kolonne los – in der Reihenfolge der Ankunft
  if (next.length > 0 && next.every((v) => v.phase === 'waiting')) {
    next = next.map((v) => ({ ...v, phase: 'convoy' as const, routeProgressM: -(v.arrivalOrder ?? 0) * DEMO_SPACING_M }));
    return next;
  }

  return next.map((v) =>
    v.phase === 'convoy'
      ? { ...v, routeProgressM: Math.min(routeLengthM, v.routeProgressM + DEMO_CONVOY_SPEED_MPS * dtS) }
      : v,
  );
}

/** Alle am Treffpunkt angekommen bzw. schon unterwegs zum Ziel */
export function demoFleetDeparted(fleet: DemoFleetVehicle[]): boolean {
  return fleet.length > 0 && fleet.every((v) => v.phase === 'convoy');
}

/** Position, Richtung und Tempo eines Fahrzeugs; routeLine = Hauptroute */
export function demoFleetPosition(vehicle: DemoFleetVehicle, routeLine: LatLng[]): DemoFleetPosition {
  if (vehicle.phase === 'convoy' && routeLine.length >= 2) {
    const progress = Math.max(0, vehicle.routeProgressM);
    const here = pointAlongPolyline(routeLine, progress);
    const moving = vehicle.routeProgressM > 0 && vehicle.routeProgressM < polylineLengthMeters(routeLine);
    return { ...here, heading: bearingDegrees(here, pointAlongPolyline(routeLine, progress + 20)), speed: moving ? DEMO_CONVOY_SPEED_MPS : 0 };
  }
  const line = vehicle.approach;
  const here = pointAlongPolyline(line, vehicle.approachProgressM);
  const length = polylineLengthMeters(line);
  // Am Ende des Anfahrtswegs die letzte Fahrtrichtung beibehalten
  const from = vehicle.approachProgressM >= length ? pointAlongPolyline(line, length - 20) : here;
  const to = vehicle.approachProgressM >= length ? here : pointAlongPolyline(line, vehicle.approachProgressM + 20);
  return { ...here, heading: bearingDegrees(from, to), speed: vehicle.phase === 'approach' ? DEMO_APPROACH_SPEED_MPS : 0 };
}
