/**
 * Demo-Modus: Das eigene Fahrzeug fährt simuliert entlang der Hauptroute mit der Kolonne mit.
 * So lassen sich Abriss, "Route zur Gruppe" und Aufschließen live auf einem Gerät vorführen,
 * ohne zu fahren und ohne GPS.
 */

export type DemoMode = 'follow' | 'hold' | 'catchUp';
export type DemoState = { progressM: number; mode: DemoMode };

/** Tempo, wenn keine anderen Fahrzeuge ein Tempo melden */
export const DEMO_FALLBACK_SPEED_MPS = 80 / 3.6;
export const DEMO_CATCH_UP_FACTOR = 1.6;
/** Startabstand hinter dem letzten Fahrzeug – unter der 150-m-Schwelle, damit man sofort "in der Kolonne" ist */
export const DEMO_START_GAP_M = 100;
/** Beim Aufholen ab diesem Abstand zum Vordermann wieder normal mitfahren */
export const DEMO_CATCH_UP_DONE_M = 120;

/** Start am Ende der Kolonne (oder am Routenanfang, wenn noch niemand unterwegs ist). */
export function demoStartProgress(othersProgressM: number[]): number {
  if (othersProgressM.length === 0) return 0;
  return Math.max(0, Math.min(...othersProgressM) - DEMO_START_GAP_M);
}

/** Tempo der Kolonne = Median der gemeldeten Geschwindigkeiten (robust gegen einzelne Ausreißer). */
export function convoySpeedMps(speeds: (number | null | undefined)[]): number {
  const valid = speeds.filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s >= 0).sort((a, b) => a - b);
  if (valid.length === 0) return DEMO_FALLBACK_SPEED_MPS;
  const middle = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[middle] : (valid[middle - 1] + valid[middle]) / 2;
}

export function stepDemo(
  state: DemoState,
  dtS: number,
  convoySpeed: number,
  gapToPredecessorM: number | null,
  routeLengthM: number,
): DemoState {
  if (state.mode === 'hold') return state;

  let mode: DemoMode = state.mode;
  let speed = convoySpeed;
  if (mode === 'catchUp') {
    if (gapToPredecessorM !== null && gapToPredecessorM <= DEMO_CATCH_UP_DONE_M) {
      mode = 'follow';
    } else {
      // Auch aufholen, wenn die Kolonne gerade steht
      speed = Math.max(convoySpeed, DEMO_FALLBACK_SPEED_MPS) * DEMO_CATCH_UP_FACTOR;
    }
  }
  return { mode, progressM: Math.min(routeLengthM, state.progressM + speed * dtS) };
}
