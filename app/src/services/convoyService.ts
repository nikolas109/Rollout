import { supabase } from '@/lib/supabase';
import type { Convoy, ConvoyBan, ConvoyEvent, LivePosition, Member, RouteResult, Trip, Waypoint } from '@/lib/types';
import { isPermission, type Permission, type StoredRole } from '@/domain/permissions';
import type { QuickStatus } from '@/domain/quickStatus';

const CONVOY_COLUMNS =
  'id, name, status, route_geometry, route_distance_m, route_duration_s, route_updated_at, created_by, created_at, started_at, ended_at';
const PROFILE_COLUMNS = 'id, display_name, vehicle_model, vehicle_color';

function unwrap<T>({ data, error }: { data: T | null; error: unknown }): T {
  if (error) throw error;
  return data as T;
}

function routePayload(route: RouteResult | null) {
  return route
    ? { geometry: route.geometry, distance_m: route.distance_m, duration_s: route.duration_s }
    : null;
}

type PermissionRow = { convoy_id?: string; user_id: string; permission: string };

/** Einträge aus convoy_permissions nach Schlüssel gruppieren; unbekannte Schlüssel werden ignoriert */
function groupPermissions(rows: PermissionRow[], key: (row: PermissionRow) => string): Record<string, Permission[]> {
  const grouped: Record<string, Permission[]> = {};
  for (const row of rows) {
    if (!isPermission(row.permission)) continue;
    (grouped[key(row)] ??= []).push(row.permission);
  }
  return grouped;
}

/** Eigene Kolonnen samt eigener Rolle und eigener Einzelrechte (für die abgeleitete Rolle auf der Startseite) */
export type MyConvoy = { role: StoredRole; permissions: Permission[]; convoy: Convoy };

export async function fetchMyConvoys(userId: string): Promise<MyConvoy[]> {
  const [membersRes, permissionsRes] = await Promise.all([
    supabase.from('convoy_members').select(`role, convoy:convoys(${CONVOY_COLUMNS})`).eq('user_id', userId),
    supabase.from('convoy_permissions').select('convoy_id, user_id, permission').eq('user_id', userId),
  ]);
  const rows = unwrap(membersRes) as unknown as { role: StoredRole; convoy: Convoy | null }[];
  const byConvoy = groupPermissions((unwrap(permissionsRes) ?? []) as PermissionRow[], (r) => r.convoy_id ?? '');
  const statusOrder = { active: 0, planned: 1, ended: 2 } as const;
  return rows
    .filter((r): r is { role: StoredRole; convoy: Convoy } => !!r.convoy)
    .map((r) => ({ role: r.role, permissions: byConvoy[r.convoy.id] ?? [], convoy: r.convoy }))
    .sort(
      (a, b) =>
        statusOrder[a.convoy.status] - statusOrder[b.convoy.status] ||
        b.convoy.created_at.localeCompare(a.convoy.created_at),
    );
}

export type ConvoyBundle = {
  convoy: Convoy;
  members: Member[];
  /** Einzelrechte je Person (user_id); der Ersteller hat keine Einträge, sondern implizit alle Rechte */
  permissions: Record<string, Permission[]>;
  waypoints: Waypoint[];
  /** null, wenn man den Code nicht sehen darf (Recht "invite") */
  inviteCode: string | null;
  lastEvent: ConvoyEvent | null;
  /** Vergangene Fahrten, neueste zuerst (Issue #6) */
  trips: Trip[];
  /** Sperrliste, neueste zuerst; per RLS nur für den Ersteller gefüllt, sonst leer */
  bans?: ConvoyBan[];
};

export async function fetchConvoyBundle(convoyId: string): Promise<ConvoyBundle | null> {
  const [convoyRes, membersRes, permissionsRes, waypointsRes, inviteRes, eventRes, tripsRes, bansRes] = await Promise.all([
    supabase.from('convoys').select(CONVOY_COLUMNS).eq('id', convoyId).maybeSingle(),
    supabase
      .from('convoy_members')
      .select(
        `convoy_id, user_id, role, vehicle_tag, sharing_paused, quick_status, quick_status_at, joined_at, profile:profiles(${PROFILE_COLUMNS})`,
      )
      .eq('convoy_id', convoyId)
      .order('joined_at'),
    supabase.from('convoy_permissions').select('user_id, permission').eq('convoy_id', convoyId),
    supabase.from('waypoints').select('type, label, lat, lng, sequence').eq('convoy_id', convoyId).order('sequence'),
    supabase.from('convoy_invites').select('code').eq('convoy_id', convoyId).maybeSingle(),
    supabase
      .from('convoy_events')
      .select('id, convoy_id, created_by, type, payload, created_at')
      .eq('convoy_id', convoyId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('trips')
      .select('id, destination_label, distance_m, duration_s, participants, started_at, ended_at')
      .eq('convoy_id', convoyId)
      .order('ended_at', { ascending: false })
      .limit(20),
    supabase
      .from('convoy_bans')
      .select('user_id, display_name, banned_at')
      .eq('convoy_id', convoyId)
      .order('banned_at', { ascending: false }),
  ]);

  const convoy = unwrap(convoyRes) as Convoy | null;
  if (!convoy) return null;
  return {
    convoy,
    members: unwrap(membersRes) as unknown as Member[],
    permissions: groupPermissions((unwrap(permissionsRes) ?? []) as PermissionRow[], (r) => r.user_id),
    waypoints: (unwrap(waypointsRes) as (Waypoint & { sequence: number })[]).map(({ type, label, lat, lng }) => ({
      type,
      label,
      lat,
      lng,
    })),
    inviteCode: (inviteRes.data as { code: string } | null)?.code ?? null,
    lastEvent: (eventRes.data as ConvoyEvent | null) ?? null,
    // Verlauf ist Zusatzinfo: fehlt er (z. B. Migration noch nicht eingespielt), bleibt die Kolonne nutzbar
    trips: tripsRes.error ? [] : ((tripsRes.data ?? []) as Trip[]),
    // Ebenso die Sperrliste: Ohne sie bleibt die Kolonne bedienbar, nur „Sperre aufheben“ fehlt
    bans: bansRes.error ? [] : ((bansRes.data ?? []) as ConvoyBan[]),
  };
}

/** Einladungscode direkt nach dem Erstellen (Einladen-Schritt des Assistenten, Issue #5) */
export async function fetchInviteCode(convoyId: string): Promise<string | null> {
  const row = unwrap(await supabase.from('convoy_invites').select('code').eq('convoy_id', convoyId).maybeSingle()) as {
    code: string;
  } | null;
  return row?.code ?? null;
}

export async function fetchPositions(convoyId: string): Promise<LivePosition[]> {
  const rows = unwrap(
    await supabase.from('positions').select('user_id, lat, lng, heading, speed, updated_at').eq('convoy_id', convoyId),
  ) as { user_id: string; lat: number; lng: number; heading: number | null; speed: number | null; updated_at: string }[];
  return rows.map((r) => ({
    userId: r.user_id,
    lat: r.lat,
    lng: r.lng,
    heading: r.heading,
    speed: r.speed,
    lastSeen: Date.parse(r.updated_at),
  }));
}

/** Niederfrequente Persistenz der letzten Position (alle ~25 s, Abschnitt 7.1 Punkt 2) */
export async function upsertPosition(convoyId: string, userId: string, p: Omit<LivePosition, 'userId' | 'lastSeen'>) {
  const { error } = await supabase.from('positions').upsert({
    convoy_id: convoyId,
    user_id: userId,
    lat: p.lat,
    lng: p.lng,
    heading: p.heading,
    speed: p.speed,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const convoyApi = {
  create: (name: string, waypoints: Waypoint[], route: RouteResult | null) =>
    rpc<string>('create_convoy', { p_name: name, p_waypoints: waypoints, p_route: routePayload(route) }),
  join: (code: string) => rpc<string>('join_convoy', { p_code: code }),
  start: (convoyId: string) => rpc<void>('start_convoy', { p_convoy: convoyId }),
  end: (convoyId: string) => rpc<void>('end_convoy', { p_convoy: convoyId }),
  remove: (convoyId: string) => rpc<void>('delete_convoy', { p_convoy: convoyId }),
  leave: (convoyId: string) => rpc<void>('leave_convoy', { p_convoy: convoyId }),
  /** Einzelrecht erteilen oder entziehen – nur der Ersteller */
  setPermission: (convoyId: string, userId: string, permission: Permission, granted: boolean) =>
    rpc<void>('set_permission', { p_convoy: convoyId, p_user: userId, p_permission: permission, p_granted: granted }),
  /** Entfernt und sperrt die Person (Sperrliste); Wiederbeitritt erst nach unbanMember */
  removeMember: (convoyId: string, userId: string) =>
    rpc<void>('remove_member', { p_convoy: convoyId, p_user: userId }),
  /** Sperre aufheben – nur der Ersteller */
  unbanMember: (convoyId: string, userId: string) =>
    rpc<void>('unban_member', { p_convoy: convoyId, p_user: userId }),
  /** Neue Fahrt nach einer beendeten planen (Issue #6) */
  planTrip: (convoyId: string, waypoints: Waypoint[], route: RouteResult | null) =>
    rpc<void>('plan_trip', { p_convoy: convoyId, p_waypoints: waypoints, p_route: routePayload(route) }),
  updateRoute: (convoyId: string, waypoints: Waypoint[], route: RouteResult | null) =>
    rpc<void>('update_route', { p_convoy: convoyId, p_waypoints: waypoints, p_route: routePayload(route) }),
  setQuickStatus: (convoyId: string, status: QuickStatus | null) =>
    rpc<void>('set_quick_status', { p_convoy: convoyId, p_status: status }),
  setSharingPaused: (convoyId: string, paused: boolean) =>
    rpc<void>('set_sharing_paused', { p_convoy: convoyId, p_paused: paused }),
  setVehicleTag: (convoyId: string, userId: string, tag: 'lead' | 'sweep' | null) =>
    rpc<void>('set_vehicle_tag', { p_convoy: convoyId, p_user: userId, p_tag: tag }),
  transferOwnership: (convoyId: string, userId: string) =>
    rpc<void>('transfer_ownership', { p_convoy: convoyId, p_user: userId }),
};
