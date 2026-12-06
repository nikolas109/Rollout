import {
  convoySpeedMps,
  demoStartProgress,
  stepDemo,
  type DemoMode,
  type DemoState,
} from '@/domain/demoDrive';
import { bearingDegrees, pointAlongPolyline, polylineLengthMeters, projectOntoPolyline, type LatLng } from '@/domain/geo';
import type { OwnPosition } from './locationService';

export type DemoDriver = { stop: () => void; setMode: (mode: DemoMode) => void };

type Other = { position: LatLng; speed: number | null };

const TICK_MS = 1000;

/**
 * Simulierte eigene Fahrt entlang der Hauptroute (Demo-Modus). Liefert Positionen wie das GPS
 * und fährt im Tempo der Kolonne mit; "Anhalten" erzeugt einen Abriss, "Aufholen" schließt wieder auf.
 */
export function startDemoDrive(options: {
  getRouteLine: () => LatLng[];
  getOthers: () => Other[];
  onPosition: (position: OwnPosition) => void;
  onModeChange: (mode: DemoMode) => void;
  /** Modus beim (Neu-)Start, z. B. nach Pausieren und Fortsetzen der Freigabe */
  initialMode?: DemoMode;
}): DemoDriver {
  let line = options.getRouteLine();
  let state: DemoState | null = null;
  let pendingMode: DemoMode | null = options.initialMode ?? null;
  let lastTick = Date.now();

  const progressOf = (p: LatLng, route: LatLng[]) => projectOntoPolyline(p, route)?.distanceAlongM ?? 0;

  const tick = () => {
    const latestLine = options.getRouteLine();
    if (latestLine.length < 2) return;
    if (state && latestLine !== line && line.length >= 2) {
      // Routenänderung (FA-07): von der aktuellen Position aus auf der neuen Route weiterfahren
      state = { ...state, progressM: progressOf(pointAlongPolyline(line, state.progressM), latestLine) };
    }
    line = latestLine;

    const others = options.getOthers();
    const othersProgress = others.map((o) => progressOf(o.position, line));
    if (!state) state = { progressM: demoStartProgress(othersProgress), mode: pendingMode ?? 'follow' };

    const now = Date.now();
    const dt = Math.min(5, (now - lastTick) / 1000);
    lastTick = now;

    const me = state.progressM;
    const ahead = othersProgress.filter((p) => p > me);
    const gap = ahead.length > 0 ? Math.min(...ahead) - me : null;
    const previousMode = state.mode;
    const next = stepDemo(state, dt, convoySpeedMps(others.map((o) => o.speed)), gap, polylineLengthMeters(line));
    const speed = dt > 0 ? (next.progressM - state.progressM) / dt : 0;
    state = next;
    if (state.mode !== previousMode) options.onModeChange(state.mode);

    const here = pointAlongPolyline(line, state.progressM);
    const heading = bearingDegrees(here, pointAlongPolyline(line, state.progressM + 20));
    options.onPosition({ lat: here.lat, lng: here.lng, heading, speed });
  };

  const first = setTimeout(tick, 0);
  const timer = setInterval(tick, TICK_MS);
  return {
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
    setMode: (mode) => {
      if (state) state = { ...state, mode };
      else pendingMode = mode;
      options.onModeChange(mode);
    },
  };
}
