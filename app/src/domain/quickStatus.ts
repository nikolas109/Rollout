/** Schnellstatus (FA-14, US-MI-05): erscheint am Fahrzeug und verschwindet nach 10 Minuten. */
export type QuickStatus = 'fuel' | 'break' | 'breakdown';

export const QUICK_STATUS: Record<QuickStatus, { icon: string; label: string }> = {
  fuel: { icon: '⛽', label: 'Tankstopp' },
  break: { icon: '☕', label: 'Pause' },
  breakdown: { icon: '⚠️', label: 'Panne' },
};

export const QUICK_STATUS_TTL_MS = 10 * 60 * 1000;

export function activeQuickStatus(status: QuickStatus | null | undefined, setAt: string | null | undefined, now: number): QuickStatus | null {
  if (!status || !setAt) return null;
  const since = Date.parse(setAt);
  return Number.isFinite(since) && now - since < QUICK_STATUS_TTL_MS ? status : null;
}

export const VEHICLE_TAG: Record<'lead' | 'sweep', { icon: string; label: string }> = {
  lead: { icon: '⬆️', label: 'Führung' },
  sweep: { icon: '⬇️', label: 'Schluss' },
};
