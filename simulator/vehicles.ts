// Reine Bewegungslogik des Simulators (ohne Netzwerk) – nutzt die Geo-Funktionen der App.
import { pointAlongPolyline, projectOntoPolyline, type LatLng } from '../app/src/domain/geo.ts';

export type SimVehicle = {
  name: string;
  /** Zurückgelegte Strecke entlang der Hauptroute in Metern */
  progressM: number;
  speedMps: number;
  /** Bis zu diesem Zeitpunkt (ms) steht das Fahrzeug, z. B. an einer roten Ampel */
  holdUntil: number;
  /** Bis zu diesem Zeitpunkt (ms) fährt das Fahrzeug schneller, um aufzuschließen */
  catchUpUntil: number;
};

export const CATCH_UP_FACTOR = 1.6;

/** Erstes Fahrzeug fährt vorne; die anderen folgen im Abstand spacingM. */
export function createFleet(names: string[], spacingM: number, speedMps: number): SimVehicle[] {
  return names.map((name, i) => ({
    name,
    progressM: (names.length - 1 - i) * spacingM,
    speedMps,
    holdUntil: 0,
    catchUpUntil: 0,
  }));
}

export function advance(vehicle: SimVehicle, dtS: number, now: number, routeLengthM: number): SimVehicle {
  if (now < vehicle.holdUntil) return vehicle;
  const factor = now < vehicle.catchUpUntil ? CATCH_UP_FACTOR : 1;
  return { ...vehicle, progressM: Math.min(routeLengthM, vehicle.progressM + vehicle.speedMps * factor * dtS) };
}

export function bearingDegrees(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

export function positionOf(vehicle: SimVehicle, line: LatLng[]): LatLng & { heading: number } {
  const here = pointAlongPolyline(line, vehicle.progressM);
  const ahead = pointAlongPolyline(line, vehicle.progressM + 20);
  return { ...here, heading: bearingDegrees(here, ahead) };
}

/** Nach einer Routenänderung (FA-07) fährt das Fahrzeug von seiner aktuellen Position auf der neuen Route weiter. */
export function reproject(vehicle: SimVehicle, oldLine: LatLng[], newLine: LatLng[]): SimVehicle {
  const here = pointAlongPolyline(oldLine, vehicle.progressM);
  return { ...vehicle, progressM: projectOntoPolyline(here, newLine)?.distanceAlongM ?? 0 };
}
