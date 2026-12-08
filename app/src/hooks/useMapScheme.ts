import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { haversineMeters, type LatLng } from '@/domain/geo';
import { effectiveMapScheme, schemeForElevation, sunElevation, type Scheme } from '@/domain/sun';
import { useTheme } from '@/lib/themeContext';

/** Neuberechnung des Sonnenstands, solange eine Karte angezeigt wird */
export const MAP_SCHEME_CHECK_MS = 60_000;
/**
 * Ab dieser Ortsänderung wird sofort neu berechnet, z. B. wenn nach dem Start aus DEFAULT_REGION die eigene Position
 * kommt. 20 km verschieben den Sonnenuntergang um gut eine Minute; kleinere Bewegungen wartet der nächste Tick ab.
 */
export const RELOCATE_M = 20_000;

const bySunAt = (location: LatLng, previous: Scheme | null) =>
  schemeForElevation(sunElevation(new Date(), location.lat, location.lng), previous);

/**
 * Wirksamer Kartenmodus (3.4): „Hell“/„Dunkel“ gelten sofort, bei „System“ entscheidet der Sonnenstand am Standort.
 * Berechnet beim Anzeigen, danach alle 60 s, sobald die App wieder in den Vordergrund kommt und bei einem
 * Ortswechsel über RELOCATE_M. Der Standort darf sich laufend ändern, ohne dass Zeitgeber neu starten.
 */
export function useMapScheme(location: LatLng): Scheme {
  const { preference } = useTheme();
  const [bySun, setBySun] = useState(() => ({ scheme: bySunAt(location, null), at: location }));
  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  });

  // Großer Ortswechsel: Anpassung während des Renderns statt im Effekt (kein Zwischenbild mit altem Modus)
  if (haversineMeters(bySun.at, location) > RELOCATE_M) {
    setBySun({ scheme: bySunAt(location, bySun.scheme), at: location });
  }

  useEffect(() => {
    const update = () =>
      setBySun((previous) => ({ scheme: bySunAt(locationRef.current, previous.scheme), at: locationRef.current }));
    const timer = setInterval(update, MAP_SCHEME_CHECK_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') update();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  return effectiveMapScheme(preference, bySun.scheme);
}
