/** Sprachansagen für die Navigation (Abschnitt 6.3, optional per expo-speech). */

/** Erste Ansage, sobald der Hinweis näher als … ist */
export const ANNOUNCE_EARLY_M = 800;
/** "Jetzt …"-Ansage */
export const ANNOUNCE_NOW_M = 150;

const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

/** "In 350 Metern" / "In 1,5 Kilometern" – Dativ für den Satzanfang mit "In". */
export function spokenDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(50, Math.round(meters / 50) * 50)} Metern`;
  return `${decimal.format(Math.round(meters / 100) / 10)} Kilometern`;
}

export type Announcement = { key: string; text: string };

/**
 * Liefert die fällige Ansage für einen Abbiegehinweis oder null.
 * Pro Hinweis höchstens eine frühe und eine "Jetzt"-Ansage; nach "Jetzt" keine frühe mehr.
 */
export function nextAnnouncement(
  stepKey: string,
  instruction: string,
  distanceM: number,
  announced: ReadonlySet<string>,
): Announcement | null {
  const nowKey = `${stepKey}:now`;
  const earlyKey = `${stepKey}:early`;
  if (distanceM <= ANNOUNCE_NOW_M) {
    return announced.has(nowKey) ? null : { key: nowKey, text: `Jetzt: ${instruction}` };
  }
  if (distanceM <= ANNOUNCE_EARLY_M && !announced.has(earlyKey) && !announced.has(nowKey)) {
    return { key: earlyKey, text: `In ${spokenDistance(distanceM)}: ${instruction}` };
  }
  return null;
}

/** Stabiler Schlüssel je Hinweis, auch wenn die Route alle 30 s neu berechnet wird. */
export function stepKey(instruction: string, location?: [number, number]): string {
  const where = location ? `${location[0].toFixed(4)},${location[1].toFixed(4)}` : '';
  return `${instruction}@${where}`;
}

/** ORS-Schritttypen 10 = Ankunft, 11 = Abfahrt. Das Ziel bewegt sich – die Ankunft meldet hasReachedTarget. */
export function isAnnounceableStep(type: number | undefined): boolean {
  return type !== 10 && type !== 11;
}
