import * as Location from 'expo-location';

export type OwnPosition = { lat: number; lng: number; heading: number | null; speed: number | null };

export type LocationWatch = { stop: () => void };

/** permission = Berechtigung verweigert, unavailable = z. B. GPS aus oder Standortgenauigkeit abgelehnt */
export type LocationProblem = 'permission' | 'unavailable';

export type WatchResult = { watch: LocationWatch; problem?: undefined } | { watch?: undefined; problem: LocationProblem };

/**
 * Standort im Vordergrund beobachten (expo-location). Die Berechtigung wird erst beim Start
 * einer Fahrt angefragt (Abschnitt 11.2: Zweckbindung & Transparenz).
 * Lehnt jemand unter Android Googles "Standortgenauigkeit" ab, schlägt die Anfrage mit Dialog fehl –
 * dann wird ohne Dialog (reines GPS) weiter geteilt statt gar nicht.
 */
export async function watchOwnPosition(onPosition: (p: OwnPosition) => void): Promise<WatchResult> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') return { problem: 'permission' };

  const handle = (location: Location.LocationObject) => {
    const { latitude, longitude, heading, speed } = location.coords;
    onPosition({
      lat: latitude,
      lng: longitude,
      heading: heading != null && heading >= 0 ? heading : null,
      speed: speed != null && speed >= 0 ? speed : null,
    });
  };

  // Zuerst mit Systemdialog für bessere Genauigkeit; lehnt die Person ihn ab, ohne Dialog weiter (nutzt dann reines GPS)
  for (const mayShowUserSettingsDialog of [true, false]) {
    try {
      const subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 5, mayShowUserSettingsDialog },
        handle,
      );
      return { watch: { stop: () => subscription.remove() } };
    } catch (error) {
      console.warn('Standort nicht verfügbar:', error instanceof Error ? error.message : error);
    }
  }
  return { problem: 'unavailable' };
}

/** Ist die Standortberechtigung (Vordergrund) inzwischen erteilt? Fragt nicht nach, zeigt also keinen Dialog. */
export async function hasLocationPermission(): Promise<boolean> {
  try {
    return (await Location.getForegroundPermissionsAsync()).status === 'granted';
  } catch {
    return false;
  }
}

/**
 * Einmalige Standortabfrage, z. B. als Treffpunkt im Assistenten (Issue #5).
 * ask = false fragt nicht nach der Berechtigung, sondern nutzt sie nur, wenn sie schon erteilt ist.
 */
export async function getCurrentPosition({ ask }: { ask: boolean }): Promise<{ lat: number; lng: number } | null> {
  try {
    const permission = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
    if (permission.status !== 'granted') return null;
    const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: location.coords.latitude, lng: location.coords.longitude };
  } catch (error) {
    console.warn('Standort nicht verfügbar:', error instanceof Error ? error.message : error);
    return null;
  }
}
