import { useEffect, useMemo, useState } from 'react';
import {
  geometryKey,
  locateOnRoute,
  mainRouteKey,
  mainRoutePoints,
  prepareMainRoute,
  previousAlong,
  type PreparedRoute,
  type RouteLocation,
  type RouteProgressMemo,
} from '@/domain/mainRoute';
import type { LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
import type { Waypoint } from '@/lib/types';
import { calculateRoute } from '@/services/routingService';

const NO_STEPS: RouteStep[] = [];

/**
 * Abbiegehinweise je Routenversion, für die App-Sitzung im Speicher. Pro Version höchstens ein Aufruf des
 * Routing-Dienstes – auch nach Fehlern oder Luftlinien-Fallback (dann ohne Hinweise) kein weiterer Versuch.
 */
const cache = new Map<string, Promise<RouteStep[]>>();

function loadSteps(key: string, points: LatLng[]): Promise<RouteStep[]> {
  let pending = cache.get(key);
  if (!pending) {
    pending = new Promise<Awaited<ReturnType<typeof calculateRoute>>>((resolve) => resolve(calculateRoute(points))).then(
      (result) => (result && !result.approximate && Array.isArray(result.steps) ? result.steps : NO_STEPS),
      () => NO_STEPS,
    );
    cache.set(key, pending);
  }
  return pending;
}

/**
 * Abbiegehinweise der gemeinsamen Hauptroute: einmal je Routenversion aus den Wegpunkten neu berechnet.
 * Liefert nur Hinweise der aktuellen Version – nach Routen- oder Fahrtwechsel sofort leer, bis die neuen vorliegen.
 */
export function useMainRouteSteps(
  convoyId: string | undefined,
  routeUpdatedAt: string | null | undefined,
  waypoints: readonly Waypoint[],
  enabled: boolean,
): RouteStep[] {
  const points = useMemo(() => mainRoutePoints(waypoints), [waypoints]);
  const key = enabled && convoyId && points ? mainRouteKey(convoyId, routeUpdatedAt ?? null, points) : null;
  const [loaded, setLoaded] = useState<{ key: string; steps: RouteStep[] } | null>(null);

  useEffect(() => {
    if (!key || !points) return;
    let cancelled = false;
    loadSteps(key, points).then((steps) => {
      if (!cancelled) setLoaded({ key, steps });
    });
    return () => {
      cancelled = true;
    };
  }, [key, points]);

  return key !== null && loaded?.key === key ? loaded.steps : NO_STEPS;
}

/**
 * Vorbereitete Hauptroute je (Hinweise, Geometrie-Inhalt), für die App-Sitzung im Speicher. Die Hinweise sind je
 * Routenversion dasselbe Array (Cache oben); die Geometrie wird am Inhalt erkannt, weil jedes Neuladen der Kolonne
 * ein neues Array gleichen Inhalts liefert. So wird nur bei echter Routenänderung neu vorbereitet, auch nicht beim
 * erneuten Öffnen der Karte.
 */
const preparedCache = new WeakMap<readonly RouteStep[], { geometryKey: string; route: PreparedRoute }>();

export function usePreparedMainRoute(routeLine: LatLng[], steps: RouteStep[]): PreparedRoute | null {
  return useMemo(() => {
    if (routeLine.length < 2) return null;
    const key = geometryKey(routeLine);
    const cached = preparedCache.get(steps);
    if (cached?.geometryKey === key) return cached.route;
    const route = prepareMainRoute(routeLine, steps);
    if (route) preparedCache.set(steps, { geometryKey: key, route });
    return route;
  }, [routeLine, steps]);
}

/**
 * Letzter Fortschritt auf der Hauptroute, gültig nur für dieselbe Fahrt und Routenversion (scope, siehe progressScope)
 * und dieselbe Geometrie. Übersteht Neuladen der Kolonne und erneutes Öffnen der Karte innerhalb der Fahrt.
 */
let lastProgress: (RouteProgressMemo & { scope: string }) | null = null;

/**
 * Eigene Position auf der Hauptroute, fortlaufend über Updates (Rundkurs, Hin- und Rückweg, Serpentinen).
 * Die Berechnung ist rein; den Fortschritt merkt sich erst der Effekt nach dem Rendern.
 */
export function useMainRouteLocation(
  route: PreparedRoute | null,
  scope: string,
  lat: number | undefined,
  lng: number | undefined,
): RouteLocation | null {
  const location = useMemo(() => {
    if (!route || lat === undefined || lng === undefined) return null;
    const previous = lastProgress?.scope === scope ? previousAlong(route, lastProgress) : null;
    return locateOnRoute(route, { lat, lng }, previous);
  }, [route, scope, lat, lng]);
  useEffect(() => {
    if (route && location) lastProgress = { scope, geometryKey: route.geometryKey, alongM: location.alongM };
  }, [route, scope, location]);
  return location;
}
