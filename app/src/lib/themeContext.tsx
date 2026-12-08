// Theme zur Laufzeit: Wahl „System“/„Hell“/„Dunkel“ (gespeichert wie lib/debug.tsx), wirksames Schema, Palette und Schrift.
// Karten bekommen über MapThemeScope eine eigene Palette nach Kartenmodus (hooks/useMapScheme.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import type { Scheme, SchemePreference } from '@/domain/sun';
import { fonts as FONTS, palettes, SYSTEM_FONTS, type Fonts, type Palette } from '@/lib/theme';

const STORAGE_KEY = 'convoyconnect.colorScheme';
/** Antwortet AsyncStorage nicht, startet die App nach dieser Frist mit „System“ statt leer zu bleiben */
export const PREFERENCE_TIMEOUT_MS = 1000;

export type Theme = {
  /** Gespeicherte Wahl im ☰-Menü */
  preference: SchemePreference;
  setPreference: (preference: SchemePreference) => void;
  /** Wirksames Schema dieses Bereichs (Oberfläche bzw. Karte im MapThemeScope) */
  scheme: Scheme;
  colors: Palette;
  fonts: Fonts;
  /** Gespeicherte Wahl ist gelesen */
  ready: boolean;
};

/** Ohne Provider (z. B. in Tests): helle Palette, Wahl „system“ */
const DEFAULT_THEME: Theme = {
  preference: 'system',
  setPreference: () => {},
  scheme: 'light',
  colors: palettes.light,
  fonts: FONTS,
  ready: true,
};

const ThemeContext = createContext<Theme>(DEFAULT_THEME);

const isPreference = (value: unknown): value is SchemePreference => value === 'system' || value === 'light' || value === 'dark';

/** Schema der Oberfläche: bei „System“ der Systemmodus (auch bei Wechsel zur Laufzeit), sonst die Wahl */
export function uiScheme(preference: SchemePreference, system: string | null | undefined): Scheme {
  if (preference !== 'system') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

export function ThemeProvider({ children, systemFonts = false }: { children: ReactNode; systemFonts?: boolean }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<SchemePreference>('system');
  const [ready, setReady] = useState(false);
  // Hat jemand schon gewählt, bevor der gespeicherte Wert gelesen ist, gewinnt die neue Wahl
  const chosen = useRef(false);

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) setReady(true);
    }, PREFERENCE_TIMEOUT_MS);
    AsyncStorage.getItem(STORAGE_KEY)
      // Auch nach Ablauf der Frist gilt die gespeicherte Wahl noch (einmaliger Wechsel statt verlorener Einstellung)
      .then((value) => {
        if (active && !chosen.current && isPreference(value)) setPreferenceState(value);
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

  // Native Teile (Alerts, Tastatur, Android-Navigationsleiste) folgen der Wahl; „System“ hebt die Vorgabe auf
  useEffect(() => {
    if (!ready) return;
    Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
  }, [preference, ready]);

  const setPreference = useCallback((next: SchemePreference) => {
    chosen.current = true;
    setPreferenceState(next);
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
  }, []);

  const scheme = uiScheme(preference, system);
  const value = useMemo<Theme>(
    () => ({
      preference,
      setPreference,
      scheme,
      colors: palettes[scheme],
      fonts: systemFonts ? SYSTEM_FONTS : FONTS,
      ready,
    }),
    [preference, setPreference, scheme, systemFonts, ready],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Alles innerhalb von MapView: Palette nach Kartenmodus statt nach App-Theme (Polylines, Marker-Inhalte).
 * Wahl, Schrift und Setter bleiben die des äußeren Themes.
 */
export function MapThemeScope({ scheme, children }: { scheme: Scheme; children: ReactNode }) {
  // Nur die Teile des äußeren Themes, die auf der Karte gelten: Ein Wechsel nur des App-Schemas rendert Marker nicht neu
  const { preference, setPreference, fonts, ready } = useContext(ThemeContext);
  const value = useMemo<Theme>(
    () => ({ preference, setPreference, fonts, ready, scheme, colors: palettes[scheme] }),
    [preference, setPreference, fonts, ready, scheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export type StyleTokens = { colors: Palette; fonts: Fonts };

type StyleFactory<T> = (tokens: StyleTokens) => T;

/** Styles je factory, Palette und Schrift: alle Instanzen einer Komponente teilen sich ein Style-Objekt */
const styleCache = new WeakMap<StyleFactory<unknown>, WeakMap<Palette, WeakMap<Fonts, unknown>>>();

function cachedStyles<T>(factory: StyleFactory<T>, colors: Palette, fonts: Fonts): T {
  let byPalette = styleCache.get(factory);
  if (!byPalette) styleCache.set(factory, (byPalette = new WeakMap()));
  let byFonts = byPalette.get(colors);
  if (!byFonts) byPalette.set(colors, (byFonts = new WeakMap()));
  if (!byFonts.has(fonts)) byFonts.set(fonts, factory({ colors, fonts }));
  return byFonts.get(fonts) as T;
}

/** Styles pro Theme: factory auf Modulebene definieren, sie läuft je Palette und Schrift nur einmal. */
export function useStyles<T>(factory: StyleFactory<T>): T {
  const { colors, fonts } = useTheme();
  return cachedStyles(factory, colors, fonts);
}

/** Kopfzeile und Inhalt der Stack-Navigatoren aus dem wirksamen Theme (Root- und Kolonnen-Layout) */
export function useStackScreenOptions() {
  const { colors, fonts } = useTheme();
  return useMemo(
    () => ({
      headerStyle: { backgroundColor: colors.background },
      headerTintColor: colors.text,
      headerTitleStyle: { fontFamily: fonts.bold },
      contentStyle: { backgroundColor: colors.background },
    }),
    [colors, fonts],
  );
}
