import { haversineMeters, projectOntoPolyline, type LatLng } from './geo';

export type VehiclePosition = { userId: string; position: LatLng };

export type OrderedVehicle = VehiclePosition & {
  /** 0 = Führungsfahrzeug */
  rank: number;
  /** Fortschritt entlang der Hauptroute (bzw. negative Luftlinie zum Ziel als Fallback) */
  progressM: number;
  predecessorId: string | null;
  /** Abstand zum direkten Vordermann; null beim Führungsfahrzeug */
  gapToPredecessorM: number | null;
};

/**
 * Reihenfolge der Kolonne in Fahrtrichtung (KONZEPT_V2.md 7.5, Schritte 2–3):
 * Projektion jeder Position auf die Hauptroute; ohne Route Sortierung nach Luftlinie zum Ziel.
 */
export function computeConvoyOrder(
  vehicles: VehiclePosition[],
  route: LatLng[] | null,
  destination: LatLng | null,
): OrderedVehicle[] {
  const hasRoute = !!route && route.length >= 2;
  const withProgress = vehicles.map((v) => {
    let progressM = 0;
    if (hasRoute) {
      progressM = projectOntoPolyline(v.position, route!)?.distanceAlongM ?? 0;
    } else if (destination) {
      progressM = -haversineMeters(v.position, destination);
    }
    return { ...v, progressM };
  });

  withProgress.sort((a, b) => b.progressM - a.progressM || a.userId.localeCompare(b.userId));

  return withProgress.map((v, rank) => {
    const predecessor = rank > 0 ? withProgress[rank - 1] : null;
    let gap: number | null = null;
    if (predecessor) {
      // Entlang der Route gemessen, aber nie kleiner als die Luftlinie (z. B. wenn jemand von der Route abweicht)
      const along = predecessor.progressM - v.progressM;
      gap = Math.max(along, haversineMeters(v.position, predecessor.position));
    }
    return { ...v, rank, predecessorId: predecessor?.userId ?? null, gapToPredecessorM: gap };
  });
}

export type GapStatus = 'ok' | 'pending' | 'detached';
export type GapState = Record<string, { status: GapStatus; since: number }>;

export type GapConfig = {
  /** Abriss-Schwellwert (FA-11, Standard 1 km) */
  thresholdM: number;
  /** Hysterese gegen GPS-Springen: Schwellwert muss so lange überschritten sein */
  holdMs: number;
  /** Ab diesem Abstand gilt man wieder als "in der Kolonne" (Zustandsdiagramm 7.4) */
  rejoinM: number;
};

export const DEFAULT_GAP_CONFIG: GapConfig = { thresholdM: 1000, holdMs: 10_000, rejoinM: 150 };

/** Zustandsübergänge "In Kolonne" ↔ "Abgerissen" aus Abschnitt 7.4 als reine Funktion. */
export function updateGapStates(
  previous: GapState,
  ordered: OrderedVehicle[],
  now: number,
  config: GapConfig = DEFAULT_GAP_CONFIG,
): GapState {
  const next: GapState = {};
  for (const vehicle of ordered) {
    const prev = previous[vehicle.userId];
    const gap = vehicle.gapToPredecessorM;

    if (prev?.status === 'detached') {
      next[vehicle.userId] = gap !== null && gap > config.rejoinM ? prev : { status: 'ok', since: now };
      continue;
    }

    if (gap !== null && gap > config.thresholdM) {
      const since = prev?.status === 'pending' ? prev.since : now;
      next[vehicle.userId] = { status: now - since >= config.holdMs ? 'detached' : 'pending', since };
    } else {
      next[vehicle.userId] = prev?.status === 'ok' ? prev : { status: 'ok', since: now };
    }
  }
  return next;
}
