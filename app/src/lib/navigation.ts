import { router } from 'expo-router';

/**
 * Von der Live-Karte in die Lobby der Kolonne (Issue #7).
 * dismissTo geht zurück, wenn die Lobby im Stack liegt, und ersetzt sonst die Karte durch die Lobby –
 * router.back() tut nichts, wenn die Karte der erste Screen ist (z. B. nach Öffnen über einen Link).
 */
export function goToLobby(convoyId: string) {
  router.dismissTo(`/convoy/${convoyId}`);
}

/** Zur Startseite (Übersicht aller Kolonnen), egal wie tief man im Kolonnen-Stack ist. */
export function goToOverview() {
  router.dismissTo('/');
}
