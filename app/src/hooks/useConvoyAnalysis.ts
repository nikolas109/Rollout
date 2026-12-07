import { useEffect, useMemo, useRef, useState } from 'react';
import { computeConvoyOrder, DEFAULT_GAP_CONFIG, updateGapStates, type GapState, type OrderedVehicle } from '@/domain/convoyOrder';
import { fromLngLat, type LatLng } from '@/domain/geo';
import { useConvoy } from './useConvoy';

/** Hauptroute als LatLng-Liste */
export function useRouteLine(): LatLng[] {
  const { bundle } = useConvoy();
  const geometry = bundle?.convoy.route_geometry;
  return useMemo(() => (geometry?.coordinates ?? []).map(fromLngLat), [geometry]);
}

/**
 * Kolonnenreihenfolge und Abriss-Status (FA-11) – der Abriss-Zustand wird jede Sekunde neu bewertet.
 * onDetached wird mit den IDs aufgerufen, die in diesem Takt neu als "abgerissen" gelten.
 */
export function useConvoyAnalysis(onDetached?: (userIds: string[]) => void): {
  now: number;
  ordered: OrderedVehicle[];
  gapStates: GapState;
  routeLine: LatLng[];
} {
  const { positions, bundle } = useConvoy();
  const routeLine = useRouteLine();
  const destination = bundle?.waypoints.find((w) => w.type === 'destination') ?? null;

  const ordered = useMemo(
    () =>
      computeConvoyOrder(
        Object.values(positions).map((p) => ({ userId: p.userId, position: { lat: p.lat, lng: p.lng } })),
        routeLine,
        destination ? { lat: destination.lat, lng: destination.lng } : null,
      ),
    [positions, routeLine, destination],
  );

  const orderedRef = useRef(ordered);
  const onDetachedRef = useRef(onDetached);
  const gapRef = useRef<GapState>({});
  useEffect(() => {
    orderedRef.current = ordered;
    onDetachedRef.current = onDetached;
  });

  const [tick, setTick] = useState<{ now: number; gapStates: GapState }>(() => ({ now: Date.now(), gapStates: {} }));
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      const previous = gapRef.current;
      const next = updateGapStates(previous, orderedRef.current, now, DEFAULT_GAP_CONFIG);
      gapRef.current = next;
      setTick({ now, gapStates: next });
      const newlyDetached = Object.keys(next).filter((id) => next[id].status === 'detached' && previous[id]?.status !== 'detached');
      if (newlyDetached.length > 0) onDetachedRef.current?.(newlyDetached);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return { now: tick.now, ordered, gapStates: tick.gapStates, routeLine };
}
