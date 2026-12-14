import { DEFAULT_GAP_CONFIG } from './convoyOrder';
import { isStale } from './format';
import { haversineMeters, type LatLng } from './geo';
import type { RouteStep } from './navigation';

/** Geschätzte Geschwindigkeit ohne Routing-Dienst (Luftlinie): 50 km/h */
export const FALLBACK_SPEED_MPS = 50 / 3.6;

/** Ab diesem Abstand zur Hauptroute gilt die eigene Position als „Abseits der Route“ (wie die Abriss-Schwelle) */
export const OFF_ROUTE_M = DEFAULT_GAP_CONFIG.thresholdM;

/** Toleranz, ab der die Projektion als „am Routenende“ gilt (Rundungsunterschiede Geometrie vs. gespeicherte Länge) */
const END_TOLERANCE_M = 1;

type WaypointLike = LatLng & { type: string };

/**
 * Punkte der Hauptroute in gespeicherter Reihenfolge (Treffpunkt → Zwischenstopps → Ziel).
 * null, wenn keine Route berechnet werden kann: weniger als 2 Wegpunkte oder kein Ziel.
 */
export function mainRoutePoints(waypoints: readonly WaypointLike[]): LatLng[] | null {
  if (waypoints.length < 2 || !waypoints.some((w) => w.type === 'destination')) return null;
  return waypoints.map((w) => ({ lat: w.lat, lng: w.lng }));
}

/**
 * Gültigkeitsbereich des Fortschritts: eine Fahrt (started_at) auf einer Routenversion (mainRouteKey). Neue Fahrt,
 * andere Kolonne oder Routenänderung beginnen von vorn, auch bei gleicher Geometrie.
 */
export function progressScope(
  convoyId: string,
  routeUpdatedAt: string | null,
  startedAt: string | null,
  waypoints: readonly LatLng[],
): string {
  return `${mainRouteKey(convoyId, routeUpdatedAt, waypoints)}|${startedAt ?? ''}`;
}

/** Schlüssel einer Routenversion: Kolonne + Zeitpunkt der Routenänderung + Wegpunkt-Koordinaten */
export function mainRouteKey(convoyId: string, routeUpdatedAt: string | null, points: readonly LatLng[]): string {
  return [convoyId, routeUpdatedAt ?? '', points.map((p) => `${p.lat},${p.lng}`).join(';')].join('|');
}

export type MainRouteState =
  /** Auf der Hauptroute: nächster Hinweis (null = „Der Hauptroute folgen“), Restdistanz, Restfahrzeit */
  | { kind: 'route'; next: { instruction: string; distanceM: number } | null; remainingM: number; remainingS: number | null }
  /** Keine Geometrie, aber ein Ziel: Luftlinie und Schätzung mit FALLBACK_SPEED_MPS */
  | { kind: 'airline'; remainingM: number; remainingS: number }
  /**
   * Mehr als OFF_ROUTE_M von der Hauptroute entfernt: kein Hinweis, keine ETA. Die Restdistanz zum Ziel ergänzt
   * die Anzeige über remainingOnRoute (optional, damit der Zustand allein den Hinweis beschreibt).
   */
  | { kind: 'offRoute'; remainingM?: number }
  /** Weder Geometrie noch Ziel */
  | { kind: 'noRoute' };

/**
 * Für Positions-Updates vorbereitete Hauptroute: Segmentlängen, kumulierte Strecke, Gesamtlänge und der Fortschritt
 * jedes Abbiegehinweises. Einmal je (Geometrie, Hinweise) berechnen; pro Update wird nur noch die eigene Position
 * genau einmal projiziert.
 */
export type PreparedRoute = {
  line: LatLng[];
  /** Fingerabdruck des Geometrie-Inhalts (geometryKey) */
  geometryKey: string;
  /** Länge von Segment i (line[i] → line[i + 1]) */
  segmentM: number[];
  /** Strecke vom Start bis line[i] */
  cumulativeM: number[];
  lengthM: number;
  /** Hinweise mit Ort in Originalreihenfolge und ihrem Fortschritt entlang der Route (wie in nextStep) */
  steps: { instruction: string; alongM: number }[];
};

/** null bei weniger als 2 Punkten (dann gibt es keine Route, nur ggf. Luftlinie) */
export function prepareMainRoute(routeLine: LatLng[], steps: readonly RouteStep[]): PreparedRoute | null {
  if (routeLine.length < 2) return null;
  const segmentM: number[] = [];
  const cumulativeM: number[] = [0];
  // Gleiche Summationsreihenfolge wie projectOntoPolyline → identische Werte
  let walked = 0;
  for (let i = 0; i < routeLine.length - 1; i++) {
    const length = haversineMeters(routeLine[i], routeLine[i + 1]);
    segmentM.push(length);
    walked += length;
    cumulativeM.push(walked);
  }
  const prepared: PreparedRoute = { line: routeLine, geometryKey: geometryKey(routeLine), segmentM, cumulativeM, lengthM: walked, steps: [] };
  // Hinweise liegen in Fahrtreihenfolge: bei Mehrdeutigkeit (Rundkurs) zählt der Fortschritt des vorherigen Hinweises
  let previous: number | null = null;
  for (const step of steps) {
    if (!step.location) continue;
    const alongM: number = locateOnRoute(prepared, { lat: step.location[1], lng: step.location[0] }, previous).alongM;
    prepared.steps.push({ instruction: step.instruction, alongM });
    previous = alongM;
  }
  return prepared;
}

export type RouteLocation = { alongM: number; offsetM: number };

/** Weitere Stellen der Route gelten als gleich plausibel, wenn ihr Abstand höchstens so viel größer ist (GPS-Rauschen) */
const AMBIGUOUS_OFFSET_M = 50;
/**
 * Gewicht eines Rückschritts gegenüber einem Vorwärtsschritt: Bei mehreren plausiblen Stellen (Hin- und Rückweg auf
 * derselben Straße, Rundkurs, Serpentinen) gewinnt die nächste Stelle in Fahrtrichtung, außer eine Stelle kurz dahinter
 * ist deutlich näher (GPS-Rauschen im Stand, kurzes Zurücksetzen).
 */
const BACKWARD_WEIGHT = 10;

/**
 * Projektion auf die vorbereitete Route; mit nur einer plausiblen Stelle exakt wie projectOntoPolyline (gleiche Rechnung,
 * vorberechnete Segmentlängen). Plausible Stellen sind lokale Minima des Abstands über die Segmente, höchstens
 * AMBIGUOUS_OFFSET_M schlechter als das beste; Hin- und Rückweg derselben Straße sind so getrennte Stellen.
 * Gibt es mehrere, zählt die Kontinuität zum vorherigen Fortschritt; ohne vorherigen Fortschritt der Anfang der Route.
 */
export function locateOnRoute(route: PreparedRoute, point: LatLng, previousAlongM: number | null = null): RouteLocation {
  const { line, segmentM, cumulativeM } = route;
  const count = line.length - 1;
  const offsets = new Float64Array(count);
  const alongs = new Float64Array(count);
  let best = -1;
  for (let i = 0; i < count; i++) {
    const a = line[i];
    const b = line[i + 1];
    const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
    const bx = (b.lng - a.lng) * cosLat;
    const by = b.lat - a.lat;
    const px = (point.lng - a.lng) * cosLat;
    const py = point.lat - a.lat;
    const lenSq = bx * bx + by * by;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
    offsets[i] = haversineMeters(point, { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) });
    alongs[i] = cumulativeM[i] + t * segmentM[i];
    if (best < 0 || offsets[i] < offsets[best]) best = i;
  }

  const target = previousAlongM ?? 0;
  const cost = (i: number) => {
    const ahead = alongs[i] - target;
    return ahead >= 0 ? ahead : -ahead * BACKWARD_WEIGHT;
  };
  const limit = offsets[best] + AMBIGUOUS_OFFSET_M;
  let chosen = best;
  for (let i = 0; i < count; i++) {
    if (i === best || offsets[i] > limit) continue;
    const localMinimum = (i === 0 || offsets[i] <= offsets[i - 1]) && (i === count - 1 || offsets[i] <= offsets[i + 1]);
    if (localMinimum && cost(i) < cost(chosen)) chosen = i;
  }
  return { alongM: alongs[chosen], offsetM: offsets[chosen] };
}

/** Fingerabdruck des Inhalts einer Geometrie: gleiche Punkte → gleicher Schlüssel, auch als neues Array */
export function geometryKey(line: readonly LatLng[]): string {
  // FNV-1a über die auf 1e-7 Grad (≈ 1 cm) gerundeten Koordinaten
  let hash = 0x811c9dc5;
  for (const { lat, lng } of line) {
    for (const value of [Math.round(lat * 1e7), Math.round(lng * 1e7)]) {
      hash = Math.imul(hash ^ (value & 0xffff), 0x01000193);
      hash = Math.imul(hash ^ ((value >>> 16) & 0xffff), 0x01000193);
    }
  }
  return `${line.length}:${(hash >>> 0).toString(36)}`;
}

/** Zuletzt bekannter Fortschritt auf einer Geometrie (Schlüssel: geometryKey) */
export type RouteProgressMemo = { geometryKey: string; alongM: number };

/** Vorheriger Fortschritt, wenn er zur selben Geometrie (gleicher Inhalt) gehört; sonst null (Neubeginn) */
export function previousAlong(route: PreparedRoute, memo: RouteProgressMemo | null): number | null {
  return memo && memo.geometryKey === route.geometryKey ? memo.alongM : null;
}

/**
 * Verfolgt den Fortschritt über Positions-Updates auf derselben Geometrie, damit Mehrdeutigkeiten (Rundkurs,
 * Serpentinen, Hin- und Rückweg) fortlaufend aufgelöst werden. Maßgeblich ist der Inhalt der Geometrie: Dieselbe
 * Route als neues Objekt (Neuladen der Kolonne) behält den Fortschritt, eine geänderte Route beginnt von vorn.
 */
export function createRouteTracker(): (route: PreparedRoute, me: LatLng) => RouteLocation {
  let memo: RouteProgressMemo | null = null;
  return (route, me) => {
    const location = locateOnRoute(route, me, previousAlong(route, memo));
    memo = { geometryKey: route.geometryKey, alongM: location.alongM };
    return location;
  };
}

/** Gesamtlänge für die Restdistanz: route_distance_m, ohne gültigen Wert die Länge der Geometrie */
function validDistance(routeDistanceM: number | null): routeDistanceM is number {
  return routeDistanceM !== null && Number.isFinite(routeDistanceM) && routeDistanceM > 0;
}

/**
 * Restdistanz entlang der vorbereiteten Route: Gesamtlänge minus Strecke bis zur Projektion, mindestens 0.
 * Liegt die Projektion am Ende der Linie (hinter dem Ziel), ist sie 0.
 */
function remainingFrom(route: PreparedRoute, location: RouteLocation, totalM: number): number {
  if (location.alongM >= route.lengthM - END_TOLERANCE_M) return 0;
  return Math.max(0, totalM - location.alongM);
}

/** Restdistanz zum Ziel aus gespeicherter Route; route_distance_m ungültig → Länge der Geometrie */
export function remainingOnRoute(route: PreparedRoute, location: RouteLocation, routeDistanceM: number | null): number {
  return remainingFrom(route, location, validDistance(routeDistanceM) ? routeDistanceM : route.lengthM);
}

/** Restdistanz entlang einer Route ab einer Position (Gesamtlänge vorgegeben) */
export function remainingRouteDistance(me: LatLng, routeLine: LatLng[], totalM: number): number {
  const route = prepareMainRoute(routeLine, []);
  if (!route) return Math.max(0, totalM);
  return remainingFrom(route, locateOnRoute(route, me), totalM);
}

/** Restfahrzeit anteilig zur Restdistanz; ohne gültige Gesamtlänge oder Fahrzeit null */
export function remainingDuration(routeDurationS: number | null, remainingM: number, routeDistanceM: number | null): number | null {
  if (routeDurationS === null || !Number.isFinite(routeDurationS) || routeDurationS < 0) return null;
  if (!validDistance(routeDistanceM)) return null;
  return routeDurationS * (Math.max(0, remainingM) / routeDistanceM);
}

/** Ankunftszeit (ms) = jetzt + Restfahrzeit */
export function arrivalAt(now: number, remainingS: number | null): number | null {
  return remainingS === null ? null : now + remainingS * 1000;
}

/** Nächster Hinweis vor der Position – gleiche Auswahl wie nextStep, aber mit vorberechnetem Fortschritt */
export function nextStepOnRoute(route: PreparedRoute, alongM: number): { instruction: string; distanceM: number } | null {
  for (const step of route.steps) {
    if (step.alongM > alongM + 10) return { instruction: step.instruction, distanceM: step.alongM - alongM };
  }
  return null;
}

/** Zustand auf der vorbereiteten Hauptroute für eine bereits projizierte Position */
export function progressOnRoute(
  route: PreparedRoute,
  location: RouteLocation,
  routeDistanceM: number | null,
  routeDurationS: number | null,
): MainRouteState {
  if (location.offsetM > OFF_ROUTE_M) return { kind: 'offRoute' };
  const remainingM = remainingOnRoute(route, location, routeDistanceM);
  return {
    kind: 'route',
    next: nextStepOnRoute(route, location.alongM),
    remainingM,
    remainingS: remainingDuration(routeDurationS, remainingM, routeDistanceM),
  };
}

/** Ohne Geometrie: Luftlinie zum Ziel mit FALLBACK_SPEED_MPS, ohne Ziel „ohne Hauptroute“ */
export function airlineProgress(me: LatLng, destination: LatLng | null): MainRouteState {
  if (!destination) return { kind: 'noRoute' };
  const remainingM = haversineMeters(me, destination);
  return { kind: 'airline', remainingM, remainingS: remainingM / FALLBACK_SPEED_MPS };
}

export type MainRouteInput = {
  me: LatLng;
  /** Gespeicherte Geometrie der Hauptroute (route_geometry) */
  routeLine: LatLng[];
  routeDistanceM: number | null;
  routeDurationS: number | null;
  destination: LatLng | null;
  /** Abbiegehinweise der Routenversion; leer, solange keine vorliegen oder bei Luftlinien-Fallback */
  steps: RouteStep[];
};

/**
 * Fortschritt auf der gemeinsamen Hauptroute in einem Schritt (ohne vorherigen Fortschritt). Restdistanz und -zeit
 * stammen immer aus den gespeicherten Werten. Für laufende Updates prepareMainRoute + locateOnRoute + progressOnRoute.
 */
export function mainRouteProgress({ me, routeLine, routeDistanceM, routeDurationS, destination, steps }: MainRouteInput): MainRouteState {
  const route = prepareMainRoute(routeLine, steps);
  if (!route) return airlineProgress(me, destination);
  return progressOnRoute(route, locateOnRoute(route, me), routeDistanceM, routeDurationS);
}

export type VehicleCandidate = LatLng & { userId: string; lastSeen: number; sharingPaused?: boolean };

/**
 * Nächstes anderes Fahrzeug nach Luftlinie, in jeder Richtung. Ausgeschlossen: die eigene Person,
 * veraltete Positionen (isStale) und pausierte Freigaben.
 */
export function nearestVehicle(
  me: LatLng,
  myId: string,
  vehicles: readonly VehicleCandidate[],
  now: number,
): { userId: string; distanceM: number } | null {
  let best: { userId: string; distanceM: number } | null = null;
  for (const v of vehicles) {
    if (v.userId === myId || v.sharingPaused || isStale(v.lastSeen, now)) continue;
    const distanceM = haversineMeters(me, v);
    if (!best || distanceM < best.distanceM) best = { userId: v.userId, distanceM };
  }
  return best;
}
