import { router, useNavigation } from 'expo-router';
import { useCallback } from 'react';

/**
 * Von der Live-Karte (oder einem anderen Screen der Kolonne) zurück in die Lobby (Issue #7).
 * Arbeitet direkt auf dem Stack der Kolonne statt über einen Pfad im Root-Stack. Liegt die Lobby im Stack, geht es dorthin zurück;
 * sonst (Karte als erster Screen, z. B. nach Öffnen über einen Link) ersetzt die Lobby die Karte.
 */
export function useGoToLobby() {
  const navigation = useNavigation();
  return useCallback(() => {
    const state = navigation.getState();
    const hasLobby = state?.routes.some((r) => r.name === 'index') ?? false;
    const params = state?.routes[state.index]?.params;
    navigation.dispatch(
      hasLobby ? { type: 'POP_TO', payload: { name: 'index' } } : { type: 'REPLACE', payload: { name: 'index', params } },
    );
  }, [navigation]);
}

/** Zur Startseite (Übersicht aller Kolonnen), egal wie tief man im Kolonnen-Stack ist. */
export function goToOverview() {
  router.dismissTo('/');
}
