// ConvoyConnect-Simulator (FA-17, KONZEPT_V2.md 12.2): virtuelle Fahrzeuge treten einer Kolonne per Code bei
// und fahren nach dem Fahrtstart entlang der Hauptroute. Jedes Fahrzeug ist ein echter (anonymer) Nutzer –
// es gelten also dieselben RLS-Regeln wie für die App.
//
// Start:  npm start -- --code K7X2QP [--vehicles 4] [--drivers "Julian=BMW M2,Maxi=Lexus IS200"] [--speed 80] [--spacing 250] [--hold 60] [--leave]
// Tasten: l = letztes Fahrzeug (Lea) hält an der Ampel · c = es holt auf · p = Pause/Weiter · q = Beenden
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fromLngLat, polylineLengthMeters, type LatLng } from '../app/src/domain/geo.ts';
import { subscribePrivateChannel } from './channel.ts';
import { parseOptions, type DriverProfile } from './options.ts';
import { advance, createFleet, positionOf, reproject, type SimVehicle } from './vehicles.ts';

const BROADCAST_EVERY_TICKS = 2; // Tick = 1 s → Broadcast alle 2 s
const PERSIST_EVERY_MS = 25_000;
const POLL_EVERY_MS = 5_000;
const SESSIONS_FILE = join(import.meta.dirname, '.sim-sessions.json');

// Standardwerte stehen in options.ts (parseOptions)
const { values: args } = parseArgs({
  options: {
    code: { type: 'string' },
    vehicles: { type: 'string' },
    speed: { type: 'string' },
    spacing: { type: 'string' },
    hold: { type: 'string' },
    leave: { type: 'boolean', default: false },
    drivers: { type: 'string' },
  },
});

const url = process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
const key =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key || !args.code) {
  console.error('Aufruf: npm start -- --code <Einladungscode>  (SUPABASE_URL und SUPABASE_PUBLISHABLE_KEY in simulator/.env)');
  process.exit(1);
}

const parsed = parseOptions(args);
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(1);
}
const { speedKmh, speedMps, holdS, spacingM, profiles } = parsed.options;
const holdMs = holdS * 1000;
/** Das letzte Fahrzeug ist das, das mit [l] an der Ampel zurückfällt */
const lagDriver = profiles[profiles.length - 1];

type Driver = DriverProfile & { client: SupabaseClient; userId: string; channel?: RealtimeChannel };

const savedSessions: Record<string, string> = existsSync(SESSIONS_FILE) ? JSON.parse(readFileSync(SESSIONS_FILE, 'utf8')) : {};
const saveSession = (name: string, refreshToken: string | undefined) => {
  if (!refreshToken) return;
  savedSessions[name] = refreshToken;
  writeFileSync(SESSIONS_FILE, JSON.stringify(savedSessions, null, 2));
};

async function login(profile: DriverProfile): Promise<Driver> {
  const client = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: true } });
  client.auth.onAuthStateChange((_event, session) => saveSession(profile.name, session?.refresh_token));

  let userId: string | undefined;
  const saved = savedSessions[profile.name];
  if (saved) {
    const { data } = await client.auth.refreshSession({ refresh_token: saved });
    userId = data.user?.id;
  }
  if (!userId) {
    // Erfordert aktivierte anonyme Anmeldung (Authentication → Sign In / Providers → Anonymous)
    const { data, error } = await client.auth.signInAnonymously();
    if (error) throw new Error(`Anmeldung für ${profile.name} fehlgeschlagen: ${error.message}`);
    userId = data.user!.id;
  }

  const { error } = await client
    .from('profiles')
    .upsert({ id: userId, display_name: profile.name, vehicle_model: profile.model, vehicle_color: profile.color });
  if (error) throw new Error(`Profil für ${profile.name}: ${error.message}`);
  return { ...profile, client, userId };
}

type ConvoyState = {
  status: 'planned' | 'active' | 'ended';
  route_geometry: { coordinates: [number, number][] } | null;
  route_updated_at: string | null;
};

async function loadConvoy(client: SupabaseClient, convoyId: string): Promise<{ convoy: ConvoyState; line: LatLng[] }> {
  const { data: convoy, error } = await client
    .from('convoys')
    .select('status, route_geometry, route_updated_at')
    .eq('id', convoyId)
    .single();
  if (error) throw error;
  let line = (convoy.route_geometry?.coordinates ?? []).map(fromLngLat);
  if (line.length < 2) {
    const { data: waypoints } = await client.from('waypoints').select('lat, lng').eq('convoy_id', convoyId).order('sequence');
    line = (waypoints ?? []).map((w) => ({ lat: w.lat, lng: w.lng }));
  }
  return { convoy: convoy as ConvoyState, line };
}

function subscribe(driver: Driver, convoyId: string): Promise<RealtimeChannel> {
  return subscribePrivateChannel(driver.client, `convoy:${convoyId}`, driver.name);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const km = (m: number) => `${(m / 1000).toFixed(2)} km`;

async function main() {
  console.log(`🚗 Melde ${profiles.length} virtuelle Fahrzeuge an …`);
  const drivers: Driver[] = [];
  for (const profile of profiles) drivers.push(await login(profile));

  let convoyId = '';
  for (const driver of drivers) {
    const { data, error } = await driver.client.rpc('join_convoy', { p_code: args.code });
    if (error) throw new Error(`${driver.name} kann nicht beitreten: ${error.message}`);
    convoyId = data as string;
  }
  console.log(`✅ Alle in der Kolonne ${convoyId}. Warte auf „Fahrt starten“ in der App …`);

  // Kolonnen sind dauerhaft (Issue #6): Nach einer beendeten Fahrt wird auf die nächste geplante gewartet
  let state = await loadConvoy(drivers[0].client, convoyId);
  if (state.convoy.status === 'ended') console.log('🏁 Die letzte Fahrt ist beendet. Warte, bis eine neue Fahrt geplant und gestartet wird …');
  while (state.convoy.status !== 'active') {
    await sleep(3000);
    state = await loadConvoy(drivers[0].client, convoyId);
  }
  if (state.line.length < 2) throw new Error('Die Kolonne hat keine Route.');

  // Erst jetzt abonnieren: Die Senderechte werden beim Beitritt zum Kanal gecacht (nur bei aktiver Fahrt erlaubt)
  for (const driver of drivers) driver.channel = await subscribe(driver, convoyId);

  let line = state.line;
  let routeLength = polylineLengthMeters(line);
  let routeVersion = state.convoy.route_updated_at;
  let fleet: SimVehicle[] = createFleet(profiles.map((p) => p.name), spacingM, speedMps);
  let paused = false;
  let lastTick = Date.now();
  let lastPersist = 0;
  let lastPoll = Date.now();
  let tick = 0;
  let stopping = false;

  console.log(`🚦 Fahrt läuft! Route ${km(routeLength)}, ${speedKmh} km/h.`);
  console.log(`   Tasten: [l] ${lagDriver.name} hält ${holdS} s an der Ampel · [c] ${lagDriver.name} holt auf · [p] Pause · [q] Beenden`);

  const lagIndex = fleet.length - 1;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\n👋 Simulator wird beendet …');
    for (const driver of drivers) {
      if (driver.channel) await driver.client.removeChannel(driver.channel);
      if (args.leave) await driver.client.rpc('leave_convoy', { p_convoy: convoyId });
    }
    process.exit(0);
  };

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (input: string) => {
      const keyPressed = input.toLowerCase();
      if (keyPressed === 'l') {
        fleet[lagIndex] = { ...fleet[lagIndex], holdUntil: Date.now() + holdMs, catchUpUntil: 0 };
        console.log(`🔴 ${lagDriver.name} steht an der Ampel (${holdS} s) …`);
      } else if (keyPressed === 'c') {
        fleet[lagIndex] = { ...fleet[lagIndex], holdUntil: 0, catchUpUntil: Date.now() + 180_000 };
        console.log(`🟢 ${lagDriver.name} holt auf …`);
      } else if (keyPressed === 'p') {
        paused = !paused;
        console.log(paused ? '⏸ Pause' : '▶ Weiter');
      } else if (keyPressed === 'q' || input === '\u0003') {
        shutdown();
      }
    });
  }
  process.on('SIGINT', shutdown);

  while (!stopping) {
    await sleep(1000);
    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    tick++;
    if (!paused) fleet = fleet.map((v) => advance(v, dt, now, routeLength));

    const persist = now - lastPersist >= PERSIST_EVERY_MS;
    if (persist) lastPersist = now;

    fleet.forEach((vehicle, i) => {
      const driver = drivers[i];
      const pos = positionOf(vehicle, line);
      const moving = !paused && now >= vehicle.holdUntil && vehicle.progressM < routeLength;
      const payload = {
        user_id: driver.userId,
        lat: pos.lat,
        lng: pos.lng,
        heading: pos.heading,
        speed: moving ? vehicle.speedMps : 0,
        ts: now,
      };
      if ((tick + i) % BROADCAST_EVERY_TICKS === 0) {
        driver.channel?.send({ type: 'broadcast', event: 'pos', payload });
      }
      if (persist) {
        driver.client
          .from('positions')
          .upsert({ convoy_id: convoyId, user_id: driver.userId, lat: pos.lat, lng: pos.lng, heading: pos.heading, speed: payload.speed, updated_at: new Date(now).toISOString() })
          .then(({ error }) => error && console.warn(`Upsert ${driver.name}: ${error.message}`));
      }
    });

    if (now - lastPoll >= POLL_EVERY_MS) {
      lastPoll = now;
      try {
        const latest = await loadConvoy(drivers[0].client, convoyId);
        if (latest.convoy.status === 'ended') {
          console.log('🏁 Die Fahrt wurde in der App beendet.');
          await shutdown();
        } else if (latest.convoy.route_updated_at !== routeVersion && latest.line.length >= 2) {
          fleet = fleet.map((v) => reproject(v, line, latest.line));
          line = latest.line;
          routeLength = polylineLengthMeters(line);
          routeVersion = latest.convoy.route_updated_at;
          console.log(`↪ Neue Hauptroute übernommen (${km(routeLength)}).`);
        }
      } catch (e) {
        console.warn('Kolonne konnte nicht geladen werden:', (e as Error).message);
      }
      const status = fleet.map((v) => `${v.name} ${km(v.progressM)}`).join(' · ');
      console.log(`   ${status}`);
    }
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e);
  process.exit(1);
});
