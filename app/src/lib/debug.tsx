// Debug-Modus für Entwicklung und Tests: zeigt oben rechts die aktuelle Seite und den aktiven Modus
// und nummeriert alle Buttons der sichtbaren Seite (oben → unten, links → rechts), damit man sie in
// Fehlerberichten und Prompts eindeutig benennen kann. Ein-/Ausschalten über das ⋯-Menü der Startseite.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused, usePathname } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStyles, type StyleTokens } from '@/lib/themeContext';

const STORAGE_KEY = 'convoyconnect.debug';
const MEASURE_EVERY_MS = 800;
/** Buttons mit weniger Höhenunterschied gelten als eine Zeile (dann zählt links → rechts) */
const ROW_TOLERANCE = 12;

type Measurable = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void };
type Entry = { label: string; target: Measurable | null };

type DebugContextValue = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  numbers: Record<string, number>;
  register: (id: string, entry: Entry) => void;
  unregister: (id: string) => void;
  setMode: (id: string, mode: string | null) => void;
};

const DebugContext = createContext<DebugContextValue | null>(null);

/** Seitenname zum aktuellen Pfad (Expo Router) */
export function screenName(pathname: string): string {
  if (pathname === '/') return 'Startseite';
  if (pathname === '/welcome') return 'Willkommen';
  if (pathname === '/profile') return 'Profil & Fahrzeug';
  if (pathname === '/join') return 'Kolonne beitreten';
  if (pathname === '/convoy/new') return 'Kolonne erstellen';
  const convoy = pathname.match(/^\/convoy\/[^/]+(\/(\w+))?$/);
  if (convoy) {
    const sub = convoy[2];
    if (!sub) return 'Lobby';
    if (sub === 'map') return 'Live-Karte';
    if (sub === 'members') return 'Teilnehmende';
    if (sub === 'route') return 'Route bearbeiten';
    if (sub === 'plan') return 'Neue Fahrt planen';
    if (sub === 'permissions') return 'Berechtigungen';
    if (sub === 'moderation') return 'Moderator-Dashboard';
  }
  return pathname;
}

/** Nummern nach Position: oben → unten, innerhalb einer Zeile links → rechts */
export function numberByPosition(items: { id: string; x: number; y: number }[]): Record<string, number> {
  const sorted = [...items].sort((a, b) => (Math.abs(a.y - b.y) < ROW_TOLERANCE ? a.x - b.x : a.y - b.y));
  return Object.fromEntries(sorted.map((item, i) => [item.id, i + 1]));
}

export function DebugProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(false);
  const [numbers, setNumbers] = useState<Record<string, number>>({});
  const [modes, setModes] = useState<Record<string, string>>({});
  const entries = useRef(new Map<string, Entry>());

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((value) => setEnabledState(value === '1'));
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    if (!next) setNumbers({});
    AsyncStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  }, []);

  const register = useCallback((id: string, entry: Entry) => {
    entries.current.set(id, entry);
  }, []);
  const unregister = useCallback((id: string) => {
    entries.current.delete(id);
  }, []);

  const setMode = useCallback((id: string, mode: string | null) => {
    setModes((prev) => {
      if ((prev[id] ?? null) === mode) return prev;
      const next = { ...prev };
      if (mode) next[id] = mode;
      else delete next[id];
      return next;
    });
  }, []);

  const pathname = usePathname();
  const page = screenName(pathname);
  const modeText = Object.values(modes).join(' · ');
  const lastLog = useRef('');

  // Positionen regelmäßig neu messen: Layout ändert sich durch Scrollen, Banner, Menüs usw.
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const measureAll = async () => {
      const list = [...entries.current.entries()];
      const measured = await Promise.all(
        list.map(
          ([id, entry]) =>
            new Promise<{ id: string; x: number; y: number; label: string } | null>((resolve) => {
              if (!entry.target) return resolve(null);
              entry.target.measureInWindow((x, y, w, h) => resolve(w > 0 || h > 0 ? { id, x, y, label: entry.label } : null));
            }),
        ),
      );
      if (!active) return;
      const visible = measured.filter((m): m is NonNullable<typeof m> => m !== null);
      const next = numberByPosition(visible);
      setNumbers((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));

      // Zuordnung Nummer → Button ins Expo-Log, damit sich "Lobby #3" im Code wiederfinden lässt
      const table = visible
        .sort((a, b) => next[a.id] - next[b.id])
        .map((m) => `  #${next[m.id]} ${m.label}`)
        .join('\n');
      const log = `[Debug] ${page}${modeText ? ` (${modeText})` : ''}\n${table}`;
      if (log !== lastLog.current) {
        lastLog.current = log;
        console.log(log);
      }
    };
    measureAll();
    const timer = setInterval(measureAll, MEASURE_EVERY_MS);
    return () => {
      active = false;
      clearInterval(timer);
      lastLog.current = '';
    };
  }, [enabled, page, modeText]);

  const value = useMemo<DebugContextValue>(
    () => ({ enabled, setEnabled, numbers, register, unregister, setMode }),
    [enabled, setEnabled, numbers, register, unregister, setMode],
  );

  return (
    <DebugContext.Provider value={value}>
      {children}
      {enabled ? <DebugOverlay page={page} mode={modeText} /> : null}
    </DebugContext.Provider>
  );
}

const NOOP_CONTEXT: DebugContextValue = {
  enabled: false,
  setEnabled: () => {},
  numbers: {},
  register: () => {},
  unregister: () => {},
  setMode: () => {},
};

export function useDebug(): DebugContextValue {
  return useContext(DebugContext) ?? NOOP_CONTEXT;
}

/**
 * Meldet einen aktiven Modus (z. B. "Demo-Modus: Folgen") für die Debug-Anzeige oben rechts,
 * solange die Seite sichtbar ist. text = null: kein Modus. Rendert nichts.
 */
export function DebugMode({ text }: { text: string | null }) {
  const { enabled } = useDebug();
  return enabled && text ? <DebugModeInner text={text} /> : null;
}

function DebugModeInner({ text }: { text: string }) {
  const { setMode } = useDebug();
  const focused = useIsFocused();
  const id = useId();
  useEffect(() => {
    setMode(id, focused ? text : null);
    return () => setMode(id, null);
  }, [id, text, focused, setMode]);
  return null;
}

/**
 * Nummern-Badge für einen Button. In jedes klickbare Element setzen; rendert nichts,
 * solange der Debug-Modus aus ist (dann auch keine Navigation-Hooks, z. B. in Tests).
 */
export function DebugTag({ label }: { label: string }) {
  const { enabled } = useDebug();
  return enabled ? <DebugTagInner label={label} /> : null;
}

function DebugTagInner({ label }: { label: string }) {
  const styles = useStyles(createStyles);
  const { numbers, register, unregister } = useDebug();
  const focused = useIsFocused();
  const id = useId();
  const ref = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    // Nur Buttons der gerade sichtbaren Seite zählen (der Stack hält ältere Seiten im Hintergrund)
    if (!focused) return;
    register(id, { label, target: ref.current });
    return () => unregister(id);
  }, [focused, id, label, register, unregister]);

  const number = focused ? numbers[id] : undefined;
  return (
    <View ref={ref} pointerEvents="none" style={styles.tag}>
      {number !== undefined ? <Text style={styles.tagText}>{number}</Text> : null}
    </View>
  );
}

function DebugOverlay({ page, mode }: { page: string; mode: string }) {
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  // Normale Ebene statt FullWindowOverlay: Das eigene iOS-Fenster fing Taps auf darunterliegende Buttons ab
  return (
    <View pointerEvents="none" style={[styles.overlay, { top: insets.top + 2 }]}>
      <Text style={styles.overlayPage}>🐞 {page}</Text>
      {mode ? <Text style={styles.overlayMode}>{mode}</Text> : null}
    </View>
  );
}

// Farben des Overlays bleiben fest (Gelb); nur die Schrift kommt aus dem Theme (Systemschrift bei Ladefehler)
const createStyles = ({ fonts }: StyleTokens) =>
  StyleSheet.create({
    tag: {
      position: 'absolute',
      top: 2,
      left: 2,
      // Feste Größe, damit das Badge schon vor der ersten Nummer messbar ist
      minWidth: 18,
      height: 15,
      zIndex: 10,
    },
    tagText: {
      backgroundColor: '#FACC15',
      color: '#000000',
      fontSize: 11,
      fontFamily: fonts.extrabold,
      paddingHorizontal: 4,
      borderRadius: 6,
      overflow: 'hidden',
      textAlign: 'center',
    },
    overlay: {
      position: 'absolute',
      right: 6,
      maxWidth: '60%',
      alignItems: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.75)',
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
      zIndex: 1000,
      elevation: 1000,
    },
    overlayPage: { color: '#FACC15', fontSize: 12, fontFamily: fonts.extrabold },
    overlayMode: { color: '#F8FAFC', fontSize: 11, fontFamily: fonts.semibold },
  });
