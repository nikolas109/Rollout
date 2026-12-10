import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';
import type { ExitReason } from '@/domain/convoyExit';
import type { DemoMode } from '@/domain/demoDrive';
import { fromLngLat, type LatLng } from '@/domain/geo';
import type { Permission, PermissionContext, StoredRole } from '@/domain/permissions';
import { QUICK_STATUS, VEHICLE_TAG, type QuickStatus } from '@/domain/quickStatus';
import { prepareTopic, releaseChannel } from '@/lib/realtime';
import { errorMessage, supabase } from '@/lib/supabase';
import type { ConvoyEvent, LivePosition, Member } from '@/lib/types';
import { fetchConvoyBundle, fetchPositions, upsertPosition, type ConvoyBundle } from '@/services/convoyService';
import { startDemoDrive, type DemoDriver } from '@/services/demoDriveService';
import {
  hasLocationPermission,
  watchOwnPosition,
  type LocationProblem,
  type LocationWatch,
  type OwnPosition,
} from '@/services/locationService';

/** Broadcast alle 2–3 s, DB-Upsert alle 20–30 s (KONZEPT_V2.md 7.1) */
export const BROADCAST_INTERVAL_MS = 2500;
export const PERSIST_INTERVAL_MS = 25_000;

export type Banner = { id: string; text: string; tone: 'info' | 'warning' | 'success' };

export type Connection = 'connecting' | 'online' | 'offline';

export type DemoControls = {
  /** null = aus; sonst Fahrmodus des simulierten eigenen Fahrzeugs */
  mode: DemoMode | null;
  start: () => void;
  stop: () => void;
  setMode: (mode: DemoMode) => void;
};

type ConvoyContextValue = {
  convoyId: string;
  loading: boolean;
  error: string | null;
  bundle: ConvoyBundle | null;
  /** Gespeicherte Rolle (owner/member); die Anzeigerolle liefert displayRole(myContext) */
  myRole: StoredRole | null;
  /** Eigene Einzelrechte (beim Ersteller leer – er hat implizit alle) */
  myPermissions: Permission[];
  /** Rolle und Rechte für can(), displayRole() usw. */
  myContext: PermissionContext;
  /** Einzelrechte einer beliebigen Person der Kolonne */
  permissionsOf: (userId: string) => Permission[];
  myMember: Member | null;
  membersById: Record<string, Member>;
  /** Live-Positionen aller Mitglieder inklusive der eigenen (ohne pausierte Freigaben) */
  positions: Record<string, LivePosition>;
  ownPosition: OwnPosition | null;
  locationProblem: LocationProblem | null;
  /** Verbindung des Realtime-Kanals (NFA-05) */
  connection: Connection;
  demo: DemoControls;
  /** Die eigene Person hat keinen Zugriff mehr auf die Kolonne (entfernt, gelöscht, anderswo verlassen, US-MO-03) */
  removed: boolean;
  banner: Banner | null;
  dismissBanner: () => void;
  showBanner: (text: string, tone?: Banner['tone']) => void;
  /** Vor eigenem Verlassen/Löschen aufrufen, damit kein Hinweis erscheint; expectExit(false), wenn es scheitert */
  expectExit: (expected?: boolean) => void;
  /** Liefert true, wenn danach ein Stand angezeigt wird, der nach dem Aufruf geladen wurde; sonst false */
  reload: () => Promise<boolean | void>;
};

/** Austritt aus der Kolonne (getrennt vom Hauptkontext; genutzt von ExitWatcher) */
type ConvoyExitValue = {
  /** Grund, warum man keinen Zugriff mehr hat; null, solange man Mitglied ist */
  exitReason: ExitReason | null;
  /** Meldet einen Austritt (z. B. persönlicher Hinweis vom Server); ignoriert, wenn er selbst ausgelöst wurde */
  reportExit: (reason: ExitReason) => void;
};

const ConvoyContext = createContext<ConvoyContextValue | null>(null);
const ConvoyExitContext = createContext<ConvoyExitValue | null>(null);

const NO_POSITIONS: Record<string, LivePosition> = {};
const NO_PERMISSIONS: Permission[] = [];

type PositionPayload = { user_id: string; lat: number; lng: number; heading?: number | null; speed?: number | null };

function isPositionPayload(value: unknown): value is PositionPayload {
  const p = value as PositionPayload;
  return !!p && typeof p.user_id === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

/**
 * Banner zu einem Event der Kolonne. bannedName liefert Namen aus der Sperrliste (nur beim Ersteller gefüllt):
 * member_unbanned enthält keinen Namen, weil alle Mitglieder das Event lesen, die Sperrliste aber nur der Ersteller.
 */
export function bannerForEvent(
  event: ConvoyEvent,
  userId: string,
  bannedName?: (userId: string) => string | undefined,
): Omit<Banner, 'id'> | null {
  const name = typeof event.payload.display_name === 'string' ? event.payload.display_name : 'Jemand';
  const byMe = event.created_by === userId;
  switch (event.type) {
    case 'route_changed':
      return byMe ? { text: 'Route gespeichert und an alle verteilt.', tone: 'success' } : { text: `⚠ Route geändert von ${name}`, tone: 'warning' };
    case 'permission_changed': {
      if (event.payload.user_id !== userId) return null;
      const granted = event.payload.granted === true;
      const remaining = typeof event.payload.remaining === 'number' ? event.payload.remaining : 0;
      if (!granted && remaining === 0) return { text: 'Du hast keine Moderationsrechte mehr.', tone: 'info' };
      return { text: '🛡️ Deine Berechtigungen wurden geändert.', tone: granted ? 'success' : 'info' };
    }
    case 'member_joined':
      return byMe ? null : { text: `${name} ist der Kolonne beigetreten.`, tone: 'info' };
    case 'member_left':
      return byMe ? null : { text: `${name} hat die Kolonne verlassen.`, tone: 'info' };
    case 'member_removed':
      return { text: `${name} wurde aus der Kolonne entfernt.`, tone: 'info' };
    case 'member_unbanned': {
      if (!byMe) return null;
      const unbannedId = typeof event.payload.user_id === 'string' ? event.payload.user_id : null;
      const unbanned =
        (unbannedId ? bannedName?.(unbannedId) : undefined) ??
        (typeof event.payload.display_name === 'string' ? event.payload.display_name : null);
      return unbanned
        ? { text: `Sperre für ${unbanned} aufgehoben. ${unbanned} kann wieder beitreten.`, tone: 'success' }
        : { text: 'Sperre aufgehoben. Die Person kann wieder beitreten.', tone: 'success' };
    }
    case 'status':
      if (event.payload.status === 'active') return { text: '🚦 Die Fahrt hat begonnen – dein Standort wird jetzt geteilt.', tone: 'success' };
      if (event.payload.status === 'planned') {
        return byMe ? { text: 'Neue Fahrt geplant.', tone: 'success' } : { text: `🗺️ Neue Fahrt geplant von ${name}`, tone: 'info' };
      }
      return { text: '🏁 Die Fahrt wurde beendet. Standortfreigabe ist aus.', tone: 'info' };
    case 'quick_status': {
      if (byMe) return null;
      const status = QUICK_STATUS[event.payload.status as QuickStatus];
      if (!status) return null;
      return { text: `${status.icon} ${name}: ${status.label}`, tone: event.payload.status === 'breakdown' ? 'warning' : 'info' };
    }
    case 'owner_transferred':
      return event.payload.user_id === userId
        ? { text: '👑 Du bist jetzt Ersteller dieser Kolonne.', tone: 'success' }
        : { text: `👑 ${name} ist jetzt Ersteller.`, tone: 'info' };
    case 'vehicle_tag': {
      if (event.payload.user_id !== userId || !event.payload.tag) return null;
      const tag = VEHICLE_TAG[event.payload.tag as 'lead' | 'sweep'];
      return tag ? { text: `${tag.icon} Du bist jetzt ${tag.label}sfahrzeug.`, tone: 'info' } : null;
    }
    default:
      return null;
  }
}

export function ConvoyProvider({ convoyId, userId, children }: { convoyId: string; userId: string; children: ReactNode }) {
  const [bundle, setBundle] = useState<ConvoyBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, LivePosition>>({});
  const [ownPosition, setOwnPosition] = useState<OwnPosition | null>(null);
  const [locationProblem, setLocationProblem] = useState<LocationProblem | null>(null);
  const [exitReason, setExitReason] = useState<ExitReason | null>(null);
  const removed = exitReason !== null;
  const [banner, setBanner] = useState<Banner | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [demoMode, setDemoMode] = useState<DemoMode | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const channelReadyRef = useRef(false);
  const ownPositionRef = useRef<OwnPosition | null>(null);
  const membersRef = useRef<Record<string, Member>>({});
  const positionsRef = useRef<Record<string, LivePosition>>({});
  const routeLineRef = useRef<LatLng[]>([]);
  const demoDriverRef = useRef<DemoDriver | null>(null);
  const demoModeRef = useRef<DemoMode | null>(null);
  // Status für Realtime-Handler, die nicht bei jedem Statuswechsel neu registriert werden
  const statusRef = useRef<string | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitExpectedRef = useRef(false);
  // Namen gesperrter Personen bleiben nach dem Aufheben bekannt, damit das Banner zu member_unbanned sie nennen kann
  // (das Neuladen nach dem Event entfernt den Eintrag aus bundle.bans)
  const bannedNamesRef = useRef(new Map<string, string>());
  const expectExit = useCallback((expected = true) => {
    exitExpectedRef.current = expected;
  }, []);
  const reportExit = useCallback((reason: ExitReason) => {
    if (exitExpectedRef.current) return;
    setExitReason((prev) => prev ?? reason);
  }, []);
  // Reihenfolge-Schutz beim Neuladen (direktes reload() und entprelltes Neuladen laufen parallel)
  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const appliedOkRef = useRef(false);
  const hadBundleRef = useRef(false);

  const status = bundle?.convoy.status ?? null;
  const membersById = useMemo(
    () => Object.fromEntries((bundle?.members ?? []).map((m) => [m.user_id, m])) as Record<string, Member>,
    [bundle?.members],
  );
  useEffect(() => {
    membersRef.current = membersById;
  }, [membersById]);
  const myMember = membersById[userId] ?? null;
  const myRole = myMember?.role ?? null;
  // Rechte kommen mit dem Bundle; Änderungen (permission_changed, owner_transferred) laden es über convoy_events neu
  const permissionsByUser = bundle?.permissions;
  const permissionsOf = useCallback((id: string) => permissionsByUser?.[id] ?? NO_PERMISSIONS, [permissionsByUser]);
  const myPermissions = permissionsOf(userId);
  const myContext = useMemo<PermissionContext>(() => ({ role: myRole, permissions: myPermissions }), [myRole, myPermissions]);
  const myPaused = !!myMember?.sharing_paused;

  // Hauptroute für den Demo-Modus; ohne berechnete Route entlang der Wegpunkte
  const routeLine = useMemo(() => {
    const coordinates = bundle?.convoy.route_geometry?.coordinates;
    if (coordinates && coordinates.length >= 2) return coordinates.map(fromLngLat);
    return (bundle?.waypoints ?? []).map((w) => ({ lat: w.lat, lng: w.lng }));
  }, [bundle?.convoy.route_geometry, bundle?.waypoints]);
  useEffect(() => {
    routeLineRef.current = routeLine;
  }, [routeLine]);
  useEffect(() => {
    positionsRef.current = positions;
  }, [positions]);
  useEffect(() => {
    demoModeRef.current = demoMode;
  }, [demoMode]);
  // Nach dem Ende einer Fahrt (ended, planned, null) bleibt nichts aus ihr übrig: keine Positionen (NFA-04),
  // kein Demo-Modus (endet mit der Fahrt). Pausieren ändert den Status nicht und behält beides.
  // Angepasst während des Renderns statt im Effekt (kein Zwischenrender mit altem Stand). Geleert wird bei jedem
  // Statuswechsel, also auch beim Start der nächsten Fahrt: Ein Broadcast, der zwischen diesem Render und dem
  // Setzen von statusRef noch durchkommt, gelangt so nicht in die neue Fahrt.
  const [prevStatus, setPrevStatus] = useState(status);
  if (status !== prevStatus) {
    setPrevStatus(status);
    setPositions((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    if (status !== 'active') setDemoMode(null);
  }
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    for (const ban of bundle?.bans ?? []) bannedNamesRef.current.set(ban.user_id, ban.display_name);
  }, [bundle?.bans]);

  const reload = useCallback((): Promise<boolean> => {
    const seq = ++requestSeqRef.current;
    return fetchConvoyBundle(convoyId)
      .then((next) => {
        // Eine ältere Antwort überschreibt nie einen neueren, bereits übernommenen Stand
        if (seq < appliedSeqRef.current) return appliedOkRef.current;
        appliedSeqRef.current = seq;
        appliedOkRef.current = !!next;
        if (next) {
          hadBundleRef.current = true;
          setBundle(next);
          setError(null);
          return true;
        }
        setError('Diese Kolonne gibt es nicht mehr oder du bist kein Mitglied.');
        // War die Kolonne schon geladen, ist man inzwischen draußen (z. B. offline entfernt, Hinweis verpasst).
        // Der letzte Stand bleibt stehen; alle Screens verlassen die Kolonne über exitReason (ExitWatcher).
        if (hadBundleRef.current) reportExit('unavailable');
        else setBundle(null);
        return false;
      })
      .catch((e) => {
        if (seq > appliedSeqRef.current) setError(errorMessage(e));
        return false;
      })
      .finally(() => setLoading(false));
  }, [convoyId, reportExit]);

  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(reload, 250);
  }, [reload]);

  const dismissBanner = useCallback(() => setBanner(null), []);
  const showBanner = useCallback((text: string, tone: Banner['tone'] = 'info') => {
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    setBanner({ id: `${Date.now()}`, text, tone });
    bannerTimer.current = setTimeout(() => setBanner(null), tone === 'warning' ? 15_000 : 8_000);
  }, []);

  useEffect(() => {
    reload();
    return () => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
    };
  }, [reload]);

  // Ein privater Kanal pro Kolonne für Broadcasts und Postgres Changes. Die Rechte (z. B. "darf senden")
  // werden beim Beitritt gecacht – daher bei jedem Statuswechsel neu abonnieren.
  useEffect(() => {
    if (!status || removed) return;
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    const topic = `convoy:${convoyId}`;

    const setup = async () => {
      await prepareTopic(topic);
      if (disposed) return;
      setConnection('connecting');

      const created = supabase.channel(topic, { config: { private: true, broadcast: { self: false } } });
      channel = created;
      created
        .on('broadcast', { event: 'pos' }, ({ payload }) => {
          // Senderechte prüft Realtime nur beim Beitritt; späte Broadcasts nach Fahrtende nicht übernehmen
          if (statusRef.current !== 'active') return;
          if (!isPositionPayload(payload) || payload.user_id === userId || !membersRef.current[payload.user_id]) return;
          setPositions((prev) => ({
            ...prev,
            [payload.user_id]: {
              userId: payload.user_id,
              lat: payload.lat,
              lng: payload.lng,
              heading: payload.heading ?? null,
              speed: payload.speed ?? null,
              lastSeen: Date.now(),
            },
          }));
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'convoys', filter: `id=eq.${convoyId}` }, scheduleReload)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'convoy_members', filter: `convoy_id=eq.${convoyId}` }, scheduleReload)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'convoy_members', filter: `convoy_id=eq.${convoyId}` }, scheduleReload)
        // Kein DELETE-Abo auf convoy_members: DELETE-Events lassen sich nicht filtern, jede App sähe alle Austritte.
        // Andere Austritte kommen über convoy_events, der eigene über den persönlichen Kanal (exitNoticeService)
        // bzw. über das Neuladen (reload findet die Kolonne nicht mehr).
        .on('postgres_changes', { event: '*', schema: 'public', table: 'waypoints', filter: `convoy_id=eq.${convoyId}` }, scheduleReload)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'convoy_events', filter: `convoy_id=eq.${convoyId}` }, ({ new: row }) => {
          const event = row as ConvoyEvent;
          const info = bannerForEvent(event, userId, (id) => bannedNamesRef.current.get(id));
          if (info) showBanner(info.text, info.tone);
          const goneId = event.payload?.user_id;
          if ((event.type === 'member_left' || event.type === 'member_removed') && typeof goneId === 'string') {
            setPositions((prev) => {
              if (!prev[goneId]) return prev;
              const next = { ...prev };
              delete next[goneId];
              return next;
            });
          }
          scheduleReload();
        })
        .subscribe((state, err) => {
          if (disposed) return;
          channelReadyRef.current = state === 'SUBSCRIBED';
          // realtime-js verbindet sich nach Abbrüchen selbst neu und meldet dann wieder SUBSCRIBED
          setConnection(state === 'SUBSCRIBED' ? 'online' : 'offline');
          // Verpasste Änderungen nach (Re-)Connect nachladen (NFA-05). Bei CHANNEL_ERROR ebenfalls: Lehnt der Server
          // den Beitritt ab, weil man kein Mitglied mehr ist, erkennt das Neuladen den Austritt.
          if (state === 'SUBSCRIBED' || state === 'CHANNEL_ERROR') scheduleReload();
          if (err) console.warn('Realtime:', state, err.message);
        });
      channelRef.current = created;
    };
    setup().catch((e) => {
      console.warn('Realtime-Kanal konnte nicht geöffnet werden', errorMessage(e));
      if (!disposed) setConnection('offline');
    });

    return () => {
      disposed = true;
      channelReadyRef.current = false;
      channelRef.current = null;
      if (channel) releaseChannel(topic, channel);
    };
    // myPaused: Senderechte werden beim Kanalbeitritt gecacht, daher nach Pausieren/Fortsetzen neu beitreten
  }, [convoyId, userId, status, removed, myPaused, scheduleReload, showBanner]);

  // Letzte bekannte Positionen aus der DB, damit später Beitretende sofort alle sehen (7.1 Punkt 2)
  useEffect(() => {
    if (status !== 'active') return;
    let cancelled = false;
    fetchPositions(convoyId)
      .then((rows) => {
        // Antwort trifft nach Fahrtende ein: nicht in den geleerten Stand mischen
        if (cancelled) return;
        setPositions((prev) => {
          const next = { ...prev };
          for (const row of rows) {
            if (row.userId !== userId && (!next[row.userId] || next[row.userId].lastSeen < row.lastSeen)) next[row.userId] = row;
          }
          return next;
        });
      })
      .catch((e) => console.warn('Positionen konnten nicht geladen werden', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [convoyId, userId, status]);

  // Eigenen Standort nur während aktiver Fahrt und nicht pausierter Freigabe erfassen und teilen (FA-08, FA-16, NFA-04)
  const sharing = status === 'active' && !!myRole && !removed && !myPaused;
  const demoActive = sharing && demoMode !== null;
  useEffect(() => {
    if (!sharing) return;
    let watch: LocationWatch | null = null;
    let stopped = false;
    let appStateSubscription: NativeEventSubscription | null = null;
    let lastPersist = 0;

    const persist = () => {
      const own = ownPositionRef.current;
      if (!own) return;
      lastPersist = Date.now();
      upsertPosition(convoyId, userId, own).catch((e) => console.warn('Position nicht gespeichert', errorMessage(e)));
    };

    const onPosition = (p: OwnPosition) => {
      ownPositionRef.current = p;
      setOwnPosition(p);
      setPositions((prev) => ({ ...prev, [userId]: { userId, ...p, lastSeen: Date.now() } }));
      if (lastPersist === 0) persist();
    };

    if (demoActive) {
      // Demo-Modus: simulierte Fahrt statt GPS – keine Standortberechtigung nötig
      demoDriverRef.current = startDemoDrive({
        getRouteLine: () => routeLineRef.current,
        getOthers: () =>
          Object.values(positionsRef.current)
            .filter((p) => p.userId !== userId && !membersRef.current[p.userId]?.sharing_paused)
            .map((p) => ({ position: { lat: p.lat, lng: p.lng }, speed: p.speed })),
        onPosition,
        onModeChange: setDemoMode,
        initialMode: demoModeRef.current ?? 'follow',
      });
    } else {
      let starting = false;
      let problem: LocationProblem | null = null;
      const startWatch = () => {
        starting = true;
        watchOwnPosition(onPosition)
          .then((result) => {
            if (stopped) {
              result.watch?.stop();
              return;
            }
            watch = result.watch ?? null;
            problem = result.problem ?? null;
            setLocationProblem(problem);
          })
          .catch((e) => {
            console.warn('Standort nicht verfügbar', errorMessage(e));
            problem = 'unavailable';
            setLocationProblem(problem);
          })
          .finally(() => {
            starting = false;
          });
      };
      // Nach „Standort erlauben“ in den Systemeinstellungen (oder GPS einschalten) beim Zurückkehren in die App
      // erneut versuchen. Bei fehlender Berechtigung nur, wenn sie inzwischen erteilt ist – sonst erschiene
      // bei jedem Wechsel in die App wieder der Systemdialog.
      appStateSubscription = AppState.addEventListener('change', (next) => {
        if (next !== 'active' || stopped || watch || starting || !problem) return;
        if (problem === 'permission') {
          hasLocationPermission().then((granted) => {
            if (granted && !stopped && !watch && !starting) startWatch();
          });
        } else {
          startWatch();
        }
      });
      startWatch();
    }

    const broadcastTimer = setInterval(() => {
      const own = ownPositionRef.current;
      const channel = channelRef.current;
      if (!own || !channel || !channelReadyRef.current) return;
      channel.send({ type: 'broadcast', event: 'pos', payload: { user_id: userId, ...own, ts: Date.now() } });
    }, BROADCAST_INTERVAL_MS);
    const persistTimer = setInterval(persist, PERSIST_INTERVAL_MS);

    return () => {
      stopped = true;
      ownPositionRef.current = null;
      appStateSubscription?.remove();
      watch?.stop();
      demoDriverRef.current?.stop();
      demoDriverRef.current = null;
      clearInterval(broadcastTimer);
      clearInterval(persistTimer);
      // Beim Wechsel der Quelle (Demo ↔ GPS) keine veraltete, ggf. simulierte eigene Position weiter anzeigen
      setOwnPosition(null);
      setPositions((prev) => {
        if (!prev[userId]) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    };
  }, [sharing, demoActive, convoyId, userId]);

  const demo = useMemo<DemoControls>(
    () => ({
      mode: demoActive ? demoMode : null,
      start: () => setDemoMode('follow'),
      stop: () => setDemoMode(null),
      setMode: (mode) => {
        if (demoDriverRef.current) demoDriverRef.current.setMode(mode);
        else setDemoMode(mode);
      },
    }),
    [demoActive, demoMode],
  );

  // Positionen existieren nur während einer aktiven Fahrt (NFA-04); pausierte Freigaben werden ausgeblendet (FA-16)
  const visiblePositions = useMemo(() => {
    if (status !== 'active') return NO_POSITIONS;
    const visible: Record<string, LivePosition> = {};
    for (const [id, position] of Object.entries(positions)) {
      const member = membersById[id];
      if (member && !member.sharing_paused) visible[id] = position;
    }
    return visible;
  }, [status, positions, membersById]);
  const visibleOwnPosition = sharing ? ownPosition : null;

  const value = useMemo<ConvoyContextValue>(
    () => ({
      convoyId,
      loading,
      error,
      bundle,
      myRole,
      myPermissions,
      myContext,
      permissionsOf,
      myMember,
      membersById,
      positions: visiblePositions,
      ownPosition: visibleOwnPosition,
      locationProblem: sharing && !demoActive ? locationProblem : null,
      connection,
      demo,
      removed,
      banner,
      dismissBanner,
      showBanner,
      expectExit,
      reload,
    }),
    [
      convoyId,
      loading,
      error,
      bundle,
      myRole,
      myPermissions,
      myContext,
      permissionsOf,
      myMember,
      membersById,
      visiblePositions,
      visibleOwnPosition,
      sharing,
      demoActive,
      locationProblem,
      connection,
      demo,
      removed,
      banner,
      dismissBanner,
      showBanner,
      expectExit,
      reload,
    ],
  );

  const exitValue = useMemo<ConvoyExitValue>(() => ({ exitReason, reportExit }), [exitReason, reportExit]);

  return (
    <ConvoyContext.Provider value={value}>
      <ConvoyExitContext.Provider value={exitValue}>{children}</ConvoyExitContext.Provider>
    </ConvoyContext.Provider>
  );
}

export function useConvoy(): ConvoyContextValue {
  const value = useContext(ConvoyContext);
  if (!value) throw new Error('useConvoy muss innerhalb von <ConvoyProvider> verwendet werden.');
  return value;
}

export function useConvoyExit(): ConvoyExitValue {
  const value = useContext(ConvoyExitContext);
  if (!value) throw new Error('useConvoyExit muss innerhalb von <ConvoyProvider> verwendet werden.');
  return value;
}
