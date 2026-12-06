import { haversineMeters, projectOntoPolyline, type LatLng } from './geo';
import type { OrderedVehicle } from './convoyOrder';

/** Neuberechnung der Einzel-Route: alle 30 s oder wenn sich das Ziel > 200 m bewegt hat (US-MI-03). */
export const RECALC_INTERVAL_MS = 30_000;
export const RECALC_DISTANCE_M = 200;
/** "Du bist wieder bei der Gruppe" unter 150 m (Sequenzdiagramm 7.2). */
export const REJOIN_DISTANCE_M = 150;

export type LastCalculation = { at: number; target: LatLng; origin: LatLng };

export function shouldRecalculateRoute(last: LastCalculation | null, now: number, target: LatLng, origin: LatLng): boolean {
  if (!last) return true;
  if (now - last.at >= RECALC_INTERVAL_MS) return true;
  return haversineMeters(last.target, target) > RECALC_DISTANCE_M || haversineMeters(last.origin, origin) > RECALC_DISTANCE_M * 5;
}

export function hasReachedTarget(me: LatLng, target: LatLng): boolean {
  return haversineMeters(me, target) < REJOIN_DISTANCE_M;
}

/**
 * Ziel für "Route zur Gruppe": das direkt vorausfahrende Fahrzeug. Ist man selbst vorne,
 * wird das nächstgelegene andere Fahrzeug gewählt.
 */
export function pickGroupTarget(ordered: OrderedVehicle[], myId: string): string | null {
  const me = ordered.find((v) => v.userId === myId);
  if (!me) return null;
  if (me.predecessorId) return me.predecessorId;
  const others = ordered.filter((v) => v.userId !== myId);
  if (others.length === 0) return null;
  others.sort((a, b) => haversineMeters(me.position, a.position) - haversineMeters(me.position, b.position));
  return others[0].userId;
}

export type RouteStep = {
  instruction: string;
  distance_m: number;
  duration_s: number;
  type?: number;
  name?: string;
  location?: [number, number];
};

/** Nächster Abbiegehinweis vor der aktuellen Position (für das große Hinweis-Banner, 6.3). */
export function nextStep(steps: RouteStep[], routeLine: LatLng[], me: LatLng): { step: RouteStep; distanceM: number } | null {
  if (steps.length === 0 || routeLine.length < 2) return null;
  const myProgress = projectOntoPolyline(me, routeLine)?.distanceAlongM ?? 0;
  for (const step of steps) {
    if (!step.location) continue;
    const progress = projectOntoPolyline({ lat: step.location[1], lng: step.location[0] }, routeLine)?.distanceAlongM ?? 0;
    if (progress > myProgress + 10) return { step, distanceM: progress - myProgress };
  }
  return null;
}
