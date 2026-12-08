/**
 * Warum die eigene Person eine Kolonne nicht mehr sieht.
 * removed/deleted/left kommen als persönlicher Hinweis vom Server (Kanal "user:<id>"),
 * unavailable erkennt die App selbst, wenn das Neuladen die Kolonne nicht mehr findet (z. B. Hinweis offline verpasst).
 */
export type ExitReason = 'removed' | 'deleted' | 'left' | 'unavailable';

export type ExitNotice = { convoyId: string; reason: Exclude<ExitReason, 'unavailable'> };

const SERVER_REASONS: ReadonlySet<string> = new Set(['removed', 'deleted', 'left']);

/** Prüft die Nutzlast eines Broadcasts "convoy_exit"; alles Unerwartete ergibt null */
export function parseExitNotice(payload: unknown): ExitNotice | null {
  const p = payload as { convoy_id?: unknown; reason?: unknown } | null;
  if (!p || typeof p.convoy_id !== 'string' || typeof p.reason !== 'string' || !SERVER_REASONS.has(p.reason)) return null;
  return { convoyId: p.convoy_id, reason: p.reason as ExitNotice['reason'] };
}

/** Titel und Text des Hinweises beim automatischen Verlassen der Kolonnen-Screens */
export function exitMessage(reason: ExitReason, convoyName: string | null | undefined): { title: string; message: string } {
  const name = convoyName ? `„${convoyName}“` : 'der Kolonne';
  switch (reason) {
    case 'removed':
      return {
        title: 'Entfernt',
        message: `Du wurdest aus ${name} entfernt. Ein erneuter Beitritt ist erst möglich, wenn der Ersteller die Sperre aufhebt.`,
      };
    case 'deleted':
      return { title: 'Kolonne gelöscht', message: `${convoyName ? name : 'Die Kolonne'} wurde vom Ersteller gelöscht.` };
    case 'left':
      return { title: 'Kolonne verlassen', message: `Du hast ${convoyName ? name : 'die Kolonne'} auf einem anderen Gerät verlassen.` };
    case 'unavailable':
      return {
        title: 'Kolonne nicht verfügbar',
        message: `${convoyName ? name : 'Die Kolonne'} ist nicht mehr verfügbar. Sie wurde gelöscht, oder du bist kein Mitglied mehr.`,
      };
  }
}
