import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Role } from '@/domain/permissions';
import { errorMessage, supabase } from '@/lib/supabase';
import type { ConvoyEvent, LivePosition, Member } from '@/lib/types';
import { fetchConvoyBundle, fetchPositions, upsertPosition, type ConvoyBundle } from '@/services/convoyService';
import { watchOwnPosition, type LocationProblem, type LocationWatch, type OwnPosition } from '@/services/locationService';

/** Broadcast alle 2–3 s, DB-Upsert alle 20–30 s (KONZEPT_V2.md 7.1) */
export const BROADCAST_INTERVAL_MS = 2500;
export const PERSIST_INTERVAL_MS = 25_000;

export type Banner = { id: string; text: string; tone: 'info' | 'warning' | 'success' };

type ConvoyContextValue = {
  convoyId: string;
  loading: boolean;
  error: string | null;
  bundle: ConvoyBundle | null;
  myRole: Role | null;
  membersById: Record<string, Member>;
  /** Live-Positionen aller Mitglieder inklusive der eigenen */
  positions: Record<string, LivePosition>;
  ownPosition: OwnPosition | null;
  locationProblem: LocationProblem | null;
  /** Die eigene Person wurde entfernt (US-MO-03) */
  removed: boolean;
  banner: Banner | null;
  dismissBanner: () => void;
  showBanner: (text: string, tone?: Banner['tone']) => void;
  /** Vor eigenem Verlassen/Löschen aufrufen, damit kein "Du wurdest entfernt"-Hinweis erscheint */
  expectExit: () => void;
  reload: () => Promise<void>;
};

const ConvoyContext = createContext<ConvoyContextValue | null>(null);

const NO_POSITIONS: Record<string, LivePosition> = {};

/** Laufende Kanal-Abmeldungen je Topic – überdauern Effekt-Neustarts und Provider-Remounts. */
const pendingRemovals = new Map<string, Promise<unknown>>();

type PositionPayload = { user_id: string; lat: number; lng: number; heading?: number | null; speed?: number | null };

function isPositionPayload(value: unknown): value is PositionPayload {
  const p = value as PositionPayload;
  return !!p && typeof p.user_id === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

function bannerForEvent(event: ConvoyEvent, userId: string): Omit<Banner, 'id'> | null {
  const name = typeof event.payload.display_name === 'string' ? event.payload.display_name : 'Jemand';
  const byMe = event.created_by === userId;
  switch (event.type) {
    case 'route_changed':
      return byMe ? { text: 'Route gespeichert und an alle verteilt.', tone: 'success' } : { text: `⚠ Route geändert von ${name}`, tone: 'warning' };
    case 'role_changed':
      if (event.payload.user_id !== userId) return null;
      return event.payload.role === 'moderator'
        ? { text: '🛡️ Du bist jetzt Moderator.', tone: 'success' }
        : { text: 'Deine Moderatorrechte wurden entzogen.', tone: 'info' };
    case 'member_joined':
      return byMe ? null : { text: `${name} ist der Kolonne beigetreten.`, tone: 'info' };
    case 'member_left':
      return byMe ? null : { text: `${name} hat die Kolonne verlassen.`, tone: 'info' };
    case 'member_removed':
      return { text: `${name} wurde aus der Kolonne entfernt.`, tone: 'info' };
    case 'status':
      return event.payload.status === 'active'
        ? { text: '🚦 Die Fahrt hat begonnen – dein Standort wird jetzt geteilt.', tone: 'success' }
        : { text: '🏁 Die Fahrt wurde beendet. Standortfreigabe ist aus.', tone: 'info' };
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
  const [removed, setRemoved] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const channelReadyRef = useRef(false);
  const ownPositionRef = useRef<OwnPosition | null>(null);
  const membersRef = useRef<Record<string, Member>>({});
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitExpectedRef = useRef(false);
  const expectExit = useCallback(() => {
    exitExpectedRef.current = true;
  }, []);

  const status = bundle?.convoy.status ?? null;
  const membersById = useMemo(
    () => Object.fromEntries((bundle?.members ?? []).map((m) => [m.user_id, m])) as Record<string, Member>,
    [bundle?.members],
  );
  useEffect(() => {
    membersRef.current = membersById;
  }, [membersById]);
  const myRole = membersById[userId]?.role ?? null;

  const reload = useCallback(
    () =>
      fetchConvoyBundle(convoyId)
        .then((next) => {
          setBundle(next);
          setError(next ? null : 'Diese Kolonne gibt es nicht mehr oder du bist kein Mitglied.');
        })
        .catch((e) => setError(errorMessage(e)))
        .finally(() => setLoading(false)),
    [convoyId],
  );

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
      // supabase.channel() liefert einen noch nicht vollständig entfernten Kanal mit gleichem Topic zurück –
      // daher erst auf das Ende des vorherigen Abmeldens warten.
      await pendingRemovals.get(topic);
      const leftover = supabase.getChannels().find((c) => c.topic === `realtime:${topic}`);
      if (leftover) await supabase.removeChannel(leftover);
      await supabase.realtime.setAuth();
      if (disposed) return;

      const created = supabase.channel(topic, { config: { private: true, broadcast: { self: false } } });
      channel = created;
      created
        .on('broadcast', { event: 'pos' }, ({ payload }) => {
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
        // DELETE-Events lassen sich nicht filtern und enthalten nur den Primärschlüssel
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'convoy_members' }, ({ old }) => {
          const row = old as { convoy_id?: string; user_id?: string };
          if (row.convoy_id !== convoyId) return;
          if (row.user_id === userId) {
            if (!exitExpectedRef.current) setRemoved(true);
            return;
          }
          const goneId = row.user_id;
          if (goneId) {
            setPositions((prev) => {
              const next = { ...prev };
              delete next[goneId];
              return next;
            });
          }
          scheduleReload();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'waypoints', filter: `convoy_id=eq.${convoyId}` }, scheduleReload)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'convoy_events', filter: `convoy_id=eq.${convoyId}` }, ({ new: row }) => {
          const info = bannerForEvent(row as ConvoyEvent, userId);
          if (info) showBanner(info.text, info.tone);
          scheduleReload();
        })
        .subscribe((state, err) => {
          if (disposed) return;
          channelReadyRef.current = state === 'SUBSCRIBED';
          if (state === 'SUBSCRIBED') scheduleReload(); // verpasste Änderungen nach (Re-)Connect nachladen (NFA-05)
          if (err) console.warn('Realtime:', state, err.message);
        });
      channelRef.current = created;
    };
    setup().catch((e) => console.warn('Realtime-Kanal konnte nicht geöffnet werden', errorMessage(e)));

    return () => {
      disposed = true;
      channelReadyRef.current = false;
      channelRef.current = null;
      if (channel) {
        const removal = supabase.removeChannel(channel).catch(() => undefined);
        pendingRemovals.set(topic, removal);
        removal.finally(() => {
          if (pendingRemovals.get(topic) === removal) pendingRemovals.delete(topic);
        });
      }
    };
  }, [convoyId, userId, status, removed, scheduleReload, showBanner]);

  // Letzte bekannte Positionen aus der DB, damit später Beitretende sofort alle sehen (7.1 Punkt 2)
  useEffect(() => {
    if (status !== 'active') return;
    fetchPositions(convoyId)
      .then((rows) =>
        setPositions((prev) => {
          const next = { ...prev };
          for (const row of rows) {
            if (row.userId !== userId && (!next[row.userId] || next[row.userId].lastSeen < row.lastSeen)) next[row.userId] = row;
          }
          return next;
        }),
      )
      .catch((e) => console.warn('Positionen konnten nicht geladen werden', errorMessage(e)));
  }, [convoyId, userId, status]);

  // Eigenen Standort nur während aktiver Fahrt erfassen und teilen (FA-08, NFA-04)
  const sharing = status === 'active' && !!myRole && !removed;
  useEffect(() => {
    if (!sharing) return;
    let watch: LocationWatch | null = null;
    let stopped = false;
    let lastPersist = 0;

    const persist = () => {
      const own = ownPositionRef.current;
      if (!own) return;
      lastPersist = Date.now();
      upsertPosition(convoyId, userId, own).catch((e) => console.warn('Position nicht gespeichert', errorMessage(e)));
    };

    watchOwnPosition((p) => {
      ownPositionRef.current = p;
      setOwnPosition(p);
      setPositions((prev) => ({ ...prev, [userId]: { userId, ...p, lastSeen: Date.now() } }));
      if (lastPersist === 0) persist();
    })
      .then((result) => {
        if (stopped) result.watch?.stop();
        else watch = result.watch ?? null;
        setLocationProblem(result.problem ?? null);
      })
      .catch((e) => {
        console.warn('Standort nicht verfügbar', errorMessage(e));
        setLocationProblem('unavailable');
      });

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
      watch?.stop();
      clearInterval(broadcastTimer);
      clearInterval(persistTimer);
    };
  }, [sharing, convoyId, userId]);

  // Positionen existieren nur während einer aktiven Fahrt (NFA-04)
  const visiblePositions = status === 'active' ? positions : NO_POSITIONS;
  const visibleOwnPosition = sharing ? ownPosition : null;

  const value = useMemo<ConvoyContextValue>(
    () => ({
      convoyId,
      loading,
      error,
      bundle,
      myRole,
      membersById,
      positions: visiblePositions,
      ownPosition: visibleOwnPosition,
      locationProblem,
      removed,
      banner,
      dismissBanner,
      showBanner,
      expectExit,
      reload,
    }),
    [convoyId, loading, error, bundle, myRole, membersById, visiblePositions, visibleOwnPosition, locationProblem, removed, banner, dismissBanner, showBanner, expectExit, reload],
  );

  return <ConvoyContext.Provider value={value}>{children}</ConvoyContext.Provider>;
}

export function useConvoy(): ConvoyContextValue {
  const value = useContext(ConvoyContext);
  if (!value) throw new Error('useConvoy muss innerhalb von <ConvoyProvider> verwendet werden.');
  return value;
}
