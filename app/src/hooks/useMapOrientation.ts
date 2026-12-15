// Ausrichtung der Live-Karte im Folge-Modus, geräteweit gemerkt (wie lib/themeContext.tsx).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MapOrientation } from '@/domain/followCamera';

export const ORIENTATION_STORAGE_KEY = 'rollout.mapOrientation';

const isOrientation = (value: unknown): value is MapOrientation => value === 'heading' || value === 'north';

/** Antwortet AsyncStorage nicht, gilt nach dieser Frist „Fahrtrichtung“ (wie PREFERENCE_TIMEOUT_MS in themeContext) */
export const ORIENTATION_TIMEOUT_MS = 1000;

/**
 * Liefert Ausrichtung, Setter und `ready`. Bis der gespeicherte Wert gelesen ist (höchstens ORIENTATION_TIMEOUT_MS)
 * ist `ready` false, damit die Kamera nicht erst in die falsche Ausrichtung dreht. Beim ersten Mal „Fahrtrichtung“.
 * Kommt der gespeicherte Wert nach der Frist, gilt er noch, außer jemand hat inzwischen selbst gewählt.
 */
export function useMapOrientation(): [MapOrientation, (next: MapOrientation) => void, boolean] {
  const [orientation, setState] = useState<MapOrientation>('heading');
  const [ready, setReady] = useState(false);
  const chosen = useRef(false);

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) setReady(true);
    }, ORIENTATION_TIMEOUT_MS);
    AsyncStorage.getItem(ORIENTATION_STORAGE_KEY)
      .then((value) => {
        if (active && !chosen.current && isOrientation(value)) setState(value);
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timeout);
        if (active) setReady(true);
      });
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, []);

  const setOrientation = useCallback((next: MapOrientation) => {
    chosen.current = true;
    setState(next);
    setReady(true);
    AsyncStorage.setItem(ORIENTATION_STORAGE_KEY, next).catch(() => {});
  }, []);

  return [orientation, setOrientation, ready];
}
