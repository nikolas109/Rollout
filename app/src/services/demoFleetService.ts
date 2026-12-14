import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import {
  createDemoFleet,
  DEMO_FLEET_DRIVERS,
  DEMO_SPAWN_MIN_M,
  DEMO_SPAWN_RADIUS_AROUND_USER_M,
  DEMO_SPAWN_RADIUS_M,
  demoFleetPosition,
  randomPointNear,
  stepDemoFleet,
  type DemoFleetDriver,
  type DemoFleetVehicle,
} from '@/domain/demoFleet';
import { fromLngLat, haversineMeters, pointAlongPolyline, polylineLengthMeters, projectOntoPolyline, type LatLng } from '@/domain/geo';
import { supabaseKey, supabaseUrl } from '@/lib/supabase';
import { VEHICLE_COLORS } from '@/lib/theme';
import { calculateRoute } from './routingService';

/**
 * Demo-Kolonne (nur im Debug-Modus, Start aus der Lobby). Jeder virtuelle Fahrer ist ein echter anonymer
 * Nutzer mit eigenem Supabase-Client – es gelten dieselben RLS-Regeln wie für die App und den Simulator.
 * Der Dienst läuft unabhängig vom Bildschirm weiter und endet, sobald die Fahrt beendet wird.
 */

const SESSIONS_KEY = 'convoyconnect.demoFleet.sessions';
const TICK_MS = 1000;
const BROADCAST_EVERY_TICKS = 2;
const PERSIST_EVERY_MS = 25_000;
const POLL_EVERY_MS = 5_000;
/** So oft wird ein neuer Zufallspunkt probiert, wenn der Routing-Dienst für einen Punkt keine Straße findet */
const SPAWN_ATTEMPTS = 4;
/**
 * Anfahrtswege bis zu dieser Länge oder bis zum 1,5-fachen der Luftlinie (Spawnpunkt → Treffpunkt) werden sofort
 * genommen; längere nur, wenn kein passender gefunden wurde
 */
const MAX_APPROACH_M = 2500;
const MAX_APPROACH_DETOUR = 1.5;
const START_TIMEOUT_MS = 60_000;

type Driver = DemoFleetDriver & { client: SupabaseClient; userId: string; channel?: RealtimeChannel };

let current: { stop: () => void } | null = null;

async function loadSessions(): Promise<Record<string, string>> {
  try {
    return JSON.parse((await AsyncStorage.getItem(SESSIONS_KEY)) ?? '{}');
  } catch {
    return {};
  }
}

/** Anmeldung eines Fahrers; gespeicherte Sitzungen werden wiederverwendet, damit nicht bei jeder Demo neue Nutzer entstehen. */
async function login(profile: DemoFleetDriver, color: string, sessions: Record<string, string>): Promise<Driver> {
  const client = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false, storageKey: `convoyconnect.demo.${profile.name}` },
  });
  client.auth.onAuthStateChange((_event, session) => {
    if (!session?.refresh_token || sessions[profile.name] === session.refresh_token) return;
    sessions[profile.name] = session.refresh_token;
    AsyncStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions)).catch(() => undefined);
  });

  let userId: string | undefined;
  const saved = sessions[profile.name];
  if (saved) {
    const { data } = await client.auth.refreshSession({ refresh_token: saved });
    userId = data.user?.id;
  }
  if (!userId) {
    const { data, error } = await client.auth.signInAnonymously();
    if (error || !data.user) throw new Error(`Anmeldung für ${profile.name} fehlgeschlagen: ${error?.message ?? 'kein Nutzer'}`);
    userId = data.user.id;
  }

  const { error } = await client
    .from('profiles')
    .upsert({ id: userId, display_name: profile.name, vehicle_model: profile.model, vehicle_color: color });
  if (error) throw new Error(`Profil für ${profile.name}: ${error.message}`);
  return { ...profile, client, userId };
}

/**
 * Zufälliger Spawnpunkt in einer Straße samt Anfahrtsweg zum Treffpunkt (erster Punkt der Route liegt auf der Straße).
 * Mit spawnCenter liegt der Zufallspunkt im Ring bis 2 km um diesen Punkt (eigener Standort), sonst bis 1 km um den Treffpunkt.
 * Exportiert für Tests.
 */
export async function findApproach(meetup: LatLng, spawnCenter?: LatLng | null): Promise<LatLng[]> {
  const center = spawnCenter ?? meetup;
  const radiusM = spawnCenter ? DEMO_SPAWN_RADIUS_AROUND_USER_M : DEMO_SPAWN_RADIUS_M;
  let onRoad: LatLng[] | null = null;
  let fallback: LatLng[] | null = null;
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    const start = randomPointNear(center, radiusM, DEMO_SPAWN_MIN_M);
    const route = await calculateRoute([start, meetup]);
    const line = route.geometry.coordinates.map(fromLngLat);
    if (!route.approximate && line.length >= 2) {
      // Kurze Anfahrt bevorzugen (Einbahnstraßen und Umwege können sonst ein Vielfaches der Luftlinie ergeben);
      // bei weit entferntem Treffpunkt ist ein entsprechend langer Weg gewollt
      if (route.distance_m <= Math.max(MAX_APPROACH_M, MAX_APPROACH_DETOUR * haversineMeters(start, meetup))) return line;
      if (!onRoad || polylineLengthMeters(line) < polylineLengthMeters(onRoad)) onRoad = line;
    }
    fallback ??= line;
  }
  // Ohne Routing-Dienst (kein ORS-Key) bleibt nur die Luftlinie vom Zufallspunkt
  return onRoad ?? fallback!;
}

type ConvoyRow = { status: 'planned' | 'active' | 'ended'; route_geometry: { coordinates: [number, number][] } | null; route_updated_at: string | null };

async function loadConvoy(client: SupabaseClient, convoyId: string): Promise<{ convoy: ConvoyRow; line: LatLng[] }> {
  const { data, error } = await client.from('convoys').select('status, route_geometry, route_updated_at').eq('id', convoyId).single();
  if (error) throw error;
  const convoy = data as ConvoyRow;
  let line = (convoy.route_geometry?.coordinates ?? []).map(fromLngLat);
  if (line.length < 2) {
    const { data: waypoints } = await client.from('waypoints').select('lat, lng').eq('convoy_id', convoyId).order('sequence');
    line = (waypoints ?? []).map((w) => ({ lat: w.lat, lng: w.lng }));
  }
  return { convoy, line };
}

async function subscribe(driver: Driver, convoyId: string): Promise<RealtimeChannel> {
  await driver.client.realtime.setAuth();
  const channel = driver.client.channel(`convoy:${convoyId}`, { config: { private: true } });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Kanal-Timeout für ${driver.name}`)), 15_000);
    channel.subscribe((state, err) => {
      if (state === 'SUBSCRIBED') {
        clearTimeout(timeout);
        resolve(channel);
      } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
        clearTimeout(timeout);
        reject(new Error(`Kanal für ${driver.name}: ${state} ${err?.message ?? ''}`));
      }
    });
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Läuft, bis die Fahrt endet oder stop() aufgerufen wird. */
async function drive(drivers: Driver[], convoyId: string, approaches: LatLng[][], isStopped: () => boolean) {
  const control = drivers[0].client;
  let state = await loadConvoy(control, convoyId);
  const waitUntil = Date.now() + START_TIMEOUT_MS;
  while (state.convoy.status !== 'active') {
    if (isStopped() || state.convoy.status === 'ended' || Date.now() > waitUntil) return;
    await sleep(1000);
    state = await loadConvoy(control, convoyId);
  }

  // Erst bei aktiver Fahrt abonnieren: Die Senderechte werden beim Beitritt zum Kanal geprüft
  for (const driver of drivers) driver.channel = await subscribe(driver, convoyId);

  let line = state.line;
  let routeVersion = state.convoy.route_updated_at;
  let fleet: DemoFleetVehicle[] = createDemoFleet(drivers.map((d, i) => ({ name: d.name, approach: approaches[i] })));
  let lastTick = Date.now();
  let lastPersist = 0;
  let lastPoll = Date.now();
  let tick = 0;

  try {
    while (!isStopped()) {
      await sleep(TICK_MS);
      const now = Date.now();
      const dt = Math.min(5, (now - lastTick) / 1000);
      lastTick = now;
      tick++;
      fleet = stepDemoFleet(fleet, dt, polylineLengthMeters(line));

      const persist = now - lastPersist >= PERSIST_EVERY_MS;
      if (persist) lastPersist = now;
      fleet.forEach((vehicle, i) => {
        const driver = drivers[i];
        const pos = demoFleetPosition(vehicle, line);
        if ((tick + i) % BROADCAST_EVERY_TICKS === 0) {
          driver.channel?.send({
            type: 'broadcast',
            event: 'pos',
            payload: { user_id: driver.userId, lat: pos.lat, lng: pos.lng, heading: pos.heading, speed: pos.speed, ts: now },
          });
        }
        if (persist) {
          driver.client
            .from('positions')
            .upsert({
              convoy_id: convoyId,
              user_id: driver.userId,
              lat: pos.lat,
              lng: pos.lng,
              heading: pos.heading,
              speed: pos.speed,
              updated_at: new Date(now).toISOString(),
            })
            .then(({ error }) => error && console.warn(`[Demo-Kolonne] Position ${driver.name}: ${error.message}`));
        }
      });

      if (now - lastPoll >= POLL_EVERY_MS) {
        lastPoll = now;
        try {
          const latest = await loadConvoy(control, convoyId);
          if (latest.convoy.status !== 'active') return;
          if (latest.convoy.route_updated_at !== routeVersion && latest.line.length >= 2) {
            // Routenänderung: von der aktuellen Position aus auf der neuen Hauptroute weiterfahren
            const oldLine = line;
            fleet = fleet.map((v) =>
              v.phase === 'convoy' && v.routeProgressM > 0
                ? { ...v, routeProgressM: projectOntoPolyline(pointAlongPolyline(oldLine, v.routeProgressM), latest.line)?.distanceAlongM ?? 0 }
                : v,
            );
            line = latest.line;
            routeVersion = latest.convoy.route_updated_at;
          }
        } catch (e) {
          console.warn('[Demo-Kolonne] Kolonne konnte nicht geladen werden:', e);
        }
      }
    }
  } finally {
    for (const driver of drivers) {
      if (driver.channel) await driver.client.removeChannel(driver.channel).catch(() => undefined);
    }
  }
}

/**
 * Meldet die Demo-Fahrer an, lässt sie per Code beitreten, sucht für jeden einen Spawnpunkt in einer Straße
 * im Ring von 250 m bis 2 km um spawnCenter (eigener Standort) und startet dann über startTrip die Fahrt.
 * Ohne spawnCenter liegen die Spawnpunkte wie bisher 250 m bis 1 km um den Treffpunkt. Die Fahrzeuge fahren
 * zum Treffpunkt, warten dort aufeinander und fahren gemeinsam zum Ziel. spawnCenter dient nur der Wahl der
 * Spawnpunkte und wird weder gespeichert noch gesendet.
 */
export async function startDemoFleetTrip(options: {
  convoyId: string;
  inviteCode: string;
  meetup: LatLng;
  spawnCenter?: LatLng | null;
  startTrip: () => Promise<void>;
}): Promise<void> {
  stopDemoFleet();
  const sessions = await loadSessions();
  const drivers: Driver[] = [];
  for (const [i, profile] of DEMO_FLEET_DRIVERS.entries()) {
    drivers.push(await login(profile, VEHICLE_COLORS[i % VEHICLE_COLORS.length], sessions));
  }
  for (const driver of drivers) {
    const { error } = await driver.client.rpc('join_convoy', { p_code: options.inviteCode });
    if (error) throw new Error(`${driver.name} kann nicht beitreten: ${error.message}`);
  }
  const approaches: LatLng[][] = [];
  // Nacheinander statt parallel, um das Anfragelimit des Routing-Dienstes zu schonen
  while (approaches.length < drivers.length) approaches.push(await findApproach(options.meetup, options.spawnCenter));

  await options.startTrip();

  let stopped = false;
  const handle = { stop: () => (stopped = true) };
  current = handle;
  drive(drivers, options.convoyId, approaches, () => stopped)
    .catch((e) => console.warn('[Demo-Kolonne] beendet mit Fehler:', e))
    .finally(() => {
      if (current === handle) current = null;
    });
}

/** Laufende Demo-Kolonne anhalten (die Fahrer bleiben Mitglieder der Kolonne). */
export function stopDemoFleet(): void {
  current?.stop();
  current = null;
}

export function isDemoFleetRunning(): boolean {
  return current !== null;
}
