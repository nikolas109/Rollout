import * as Location from 'expo-location';

export type OwnPosition = { lat: number; lng: number; heading: number | null; speed: number | null };

export type LocationWatch = { stop: () => void };

/**
 * Standort im Vordergrund beobachten (expo-location). Die Berechtigung wird erst beim Start
 * einer Fahrt angefragt (Abschnitt 11.2: Zweckbindung & Transparenz).
 */
export async function watchOwnPosition(onPosition: (p: OwnPosition) => void): Promise<LocationWatch | null> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') return null;

  const subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 5 },
    (location) => {
      const { latitude, longitude, heading, speed } = location.coords;
      onPosition({
        lat: latitude,
        lng: longitude,
        heading: heading != null && heading >= 0 ? heading : null,
        speed: speed != null && speed >= 0 ? speed : null,
      });
    },
  );
  return { stop: () => subscription.remove() };
}
