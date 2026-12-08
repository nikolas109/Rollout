// Testumgebung: echtes Postgres (PGlite/WASM) mit minimalen Supabase-Stubs, damit die Migrationen
// unverändert ausgeführt und RLS/RPCs als Rolle "authenticated" geprüft werden können.
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

const SUPABASE_STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;

  create schema realtime;
  create table realtime.messages (
    id bigserial primary key,
    topic text not null,
    extension text not null,
    event text,
    payload jsonb
  );
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$
    select nullif(current_setting('realtime.topic', true), '')
  $$;
  grant usage on schema realtime to anon, authenticated;
  grant select, insert on realtime.messages to authenticated;
  grant usage on sequence realtime.messages_id_seq to authenticated;
  grant execute on function realtime.topic() to anon, authenticated;
  -- Wie realtime.send in Supabase: Broadcast aus der Datenbank, landet als Zeile in realtime.messages
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
  returns void language sql as $$
    insert into realtime.messages (topic, extension, event, payload) values ($3, 'broadcast', $2, $1)
  $$;

  create publication supabase_realtime;
`;

export type Tx = Transaction;

const migrationFiles = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();

/** Spielt die Migrationen ein; mit "before" nur die, deren Dateiname davor liegt (Test von Datenübernahmen). */
export async function createDatabase(options: { before?: string } = {}): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUBS);
  for (const file of migrationFiles().filter((f) => !options.before || f < options.before)) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
  return db;
}

/** Spielt eine einzelne Migration nach (Dateiname beginnt mit prefix). */
export async function applyMigration(db: PGlite, prefix: string): Promise<void> {
  const file = migrationFiles().find((f) => f.startsWith(prefix));
  if (!file) throw new Error(`Migration ${prefix} nicht gefunden`);
  await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
}

/** Führt fn als angemeldete Person (Rolle "authenticated") in einer Transaktion aus. */
export async function asUser<T>(
  db: PGlite,
  userId: string | null,
  fn: (tx: Tx) => Promise<T>,
  options: { realtimeTopic?: string } = {},
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    await tx.query(`select set_config('realtime.topic', $1, true)`, [options.realtimeTopic ?? '']);
    await tx.exec(userId ? 'set local role authenticated' : 'set local role anon');
    return fn(tx);
  });
}

export async function createUser(db: PGlite, displayName: string): Promise<string> {
  const id = randomUUID();
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@test.local`]);
  await asUser(db, id, (tx) =>
    tx.query('insert into public.profiles (id, display_name, vehicle_model) values ($1, $2, $3)', [
      id,
      displayName,
      'Testwagen',
    ]),
  );
  return id;
}

export async function rpc<T = unknown>(
  db: PGlite,
  userId: string | null,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const names = Object.keys(args);
  const params = names.map((name, i) => `${name} => $${i + 1}`).join(', ');
  const values = names.map((name) => {
    const value = args[name];
    return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
  });
  return asUser(db, userId, async (tx) => {
    const result = await tx.query<{ result: T }>(`select public.${fn}(${params}) as result`, values);
    return result.rows[0]?.result as T;
  });
}

export const sampleWaypoints = [
  { type: 'meetup', label: 'Parkplatz Start', lat: 50.73, lng: 7.1 },
  { type: 'stop', label: 'Tankstopp', lat: 50.5, lng: 7.0 },
  { type: 'destination', label: 'Nürburgring', lat: 50.335, lng: 6.947 },
];

export const sampleRoute = {
  geometry: {
    type: 'LineString',
    coordinates: [
      [7.1, 50.73],
      [7.0, 50.5],
      [6.947, 50.335],
    ],
  },
  distance_m: 52000,
  duration_s: 3100,
};
