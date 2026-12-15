// Folge-Kamera der Live-Karte: Fahrtrichtung, kürzeste Drehung, Lage des eigenen Fahrzeugs (Anforderung „Folge-Kamera“)
import { EARTH_RADIUS_M, type LatLng } from '@/domain/geo';

export type MapOrientation = 'heading' | 'north';

/** Unter dieser GPS-Geschwindigkeit ist der Kurs unzuverlässig (Zittern im Stand) */
export const MIN_GPS_SPEED_MS = 2;
/** Grenzen der Kameraanimation: an das Update-Intervall angepasst (GPS etwa 2 s, Demo 1 s) */
export const MIN_FOLLOW_MS = 400;
export const MAX_FOLLOW_MS = 2000;
/** Abstand des eigenen Fahrzeugs zur Oberkante des unteren Stapels (Marker samt Beschriftung) */
export const VEHICLE_MARGIN_PT = 70;
/** Höchstens so weit unter die Mitte, damit oben genug Karte bleibt */
const MAX_OFFSET_SHARE = 0.3;

const normalize = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * Letzte gültige Fahrtrichtung: Ein neues heading gilt, wenn es vorliegt und (nur bei GPS) die Geschwindigkeit
 * mindestens MIN_GPS_SPEED_MS beträgt. Sonst bleibt die bisherige Richtung, vor dem ersten gültigen Wert Norden (0).
 */
export function travelHeading(
  previous: number | null,
  position: { heading: number | null; speed: number | null },
  demo: boolean,
): number {
  const { heading, speed } = position;
  const valid = heading !== null && Number.isFinite(heading) && (demo || (speed !== null && speed >= MIN_GPS_SPEED_MS));
  if (valid) return normalize(heading);
  return previous ?? 0;
}

/**
 * Ziel der Kameradrehung über den kürzeren Winkel: höchstens 180° vom normalisierten `from` entfernt, Ergebnis
 * also zwischen -180 und 540 (nicht normalisiert, damit die Animation nicht über die lange Seite dreht).
 * Steht die Kamera schon in Zielrichtung, kommt der normalisierte Wert zurück (Norden bleibt 0).
 */
export function shortestRotation(from: number, to: number): number {
  const start = normalize(from);
  let delta = normalize(to) - start;
  if (delta > 180) delta -= 360;
  if (delta <= -180) delta += 360;
  return start + delta;
}

/**
 * Versatz des eigenen Fahrzeugs unter die Bildschirmmitte in Punkten: knapp über dem unteren Stapel,
 * höchstens MAX_OFFSET_SHARE der Kartenhöhe, nie über der Mitte.
 */
export function vehicleOffsetPt(mapHeight: number, bottomHeight: number): number {
  if (mapHeight <= 0) return 0;
  const target = mapHeight - bottomHeight - VEHICLE_MARGIN_PT;
  return Math.max(0, Math.min(target - mapHeight / 2, mapHeight * MAX_OFFSET_SHARE));
}

/** Punkt `distanceM` vom Start in Richtung `bearing` (lokale Näherung, genügt für wenige Kilometer) */
export function offsetPoint(start: LatLng, bearing: number, distanceM: number): LatLng {
  if (distanceM === 0) return start;
  const rad = (bearing * Math.PI) / 180;
  const dLat = ((distanceM * Math.cos(rad)) / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = ((distanceM * Math.sin(rad)) / (EARTH_RADIUS_M * Math.cos((start.lat * Math.PI) / 180))) * (180 / Math.PI);
  return { lat: start.lat + dLat, lng: start.lng + dLng };
}

export type FollowCamera = { center: LatLng; heading: number };

/**
 * Kamera für den Folge-Modus. In Fahrtrichtung liegt der Mittelpunkt um den Versatz voraus, damit das Fahrzeug
 * unten sitzt (wie Google Maps); nach Norden liegt das Fahrzeug in der Mitte. Der Versatz steckt im Mittelpunkt
 * statt in mapPadding, damit der Wechsel Mitte↔unten mit derselben Kameraanimation gleitet.
 */
export function followCamera(input: {
  me: LatLng;
  orientation: MapOrientation;
  travelHeading: number;
  currentHeading: number;
  offsetPt: number;
  metersPerPt: number | null;
}): FollowCamera {
  const { me, orientation, currentHeading, offsetPt, metersPerPt } = input;
  if (orientation === 'north') return { center: me, heading: shortestRotation(currentHeading, 0) };
  const heading = shortestRotation(currentHeading, input.travelHeading);
  const distance = metersPerPt && metersPerPt > 0 ? offsetPt * metersPerPt : 0;
  return { center: offsetPoint(me, input.travelHeading, distance), heading };
}

/** Animationsdauer: so lang wie der Abstand der Positions-Updates, begrenzt auf MIN_FOLLOW_MS…MAX_FOLLOW_MS */
export function followDuration(intervalMs: number | null): number {
  if (intervalMs === null || !Number.isFinite(intervalMs)) return 1000;
  return Math.round(Math.min(MAX_FOLLOW_MS, Math.max(MIN_FOLLOW_MS, intervalMs)));
}
