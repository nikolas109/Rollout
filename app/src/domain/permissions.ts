/** Anzeigerolle: "moderator" ist abgeleitet (mindestens eine Berechtigung), siehe displayRole. */
export type Role = 'owner' | 'moderator' | 'member';

/** Gespeicherte Rolle in convoy_members.role */
export type StoredRole = 'owner' | 'member';

/** Einzelrechte, die der Ersteller pro Person vergibt (Tabelle convoy_permissions). */
export type Permission = 'invite' | 'editRoute' | 'planTrip' | 'removeMembers' | 'tagVehicles' | 'startEnd';

export const PERMISSIONS: readonly Permission[] = ['invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd'];

/** Rechte immer mit Icon und Text (NFA-07) */
export const PERMISSION_LABEL: Record<Permission, string> = {
  invite: 'Einladen (Code sehen und teilen)',
  editRoute: 'Ziel und Wegpunkte ändern',
  planTrip: 'Neue Fahrt planen',
  removeMembers: 'Mitglieder entfernen',
  tagVehicles: 'Führungs- und Schlussfahrzeug markieren',
  startEnd: 'Fahrt starten und beenden',
};

export const PERMISSION_ICON: Record<Permission, string> = {
  invite: '📨',
  editRoute: '✏️',
  planTrip: '🗺️',
  removeMembers: '🚪',
  tagVehicles: '🏷️',
  startEnd: '🚦',
};

/** Rolle und Einzelrechte einer Person in einer Kolonne */
export type PermissionContext = { role: StoredRole | null | undefined; permissions: readonly Permission[] };

/** Aktionen in der App. Die verbindliche Prüfung erfolgt serverseitig (RLS/RPC). */
export type Action =
  | 'viewMap'
  | 'navigate'
  | 'leave'
  | Permission
  | 'deleteConvoy'
  | 'transferOwnership'
  | 'managePermissions'
  /** Sperrliste sehen und Sperren aufheben */
  | 'unbanMembers';

const PERMISSION_SET: ReadonlySet<string> = new Set(PERMISSIONS);

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && PERMISSION_SET.has(value);
}

export function can(ctx: PermissionContext | null | undefined, action: Action): boolean {
  if (!ctx?.role) return false;
  const { role } = ctx;
  switch (action) {
    case 'viewMap':
    case 'navigate':
      return true;
    case 'leave':
      return role !== 'owner';
    case 'deleteConvoy':
    case 'transferOwnership':
    case 'managePermissions':
    case 'unbanMembers':
      return role === 'owner';
    default:
      return role === 'owner' || ctx.permissions.includes(action);
  }
}

export function displayRole(ctx: PermissionContext): Role {
  if (ctx.role === 'owner') return 'owner';
  return ctx.permissions.length > 0 ? 'moderator' : 'member';
}

/** Den Ersteller nie; der Ersteller alle anderen; mit "removeMembers" nur Personen ohne Berechtigungen (US-MO-03). */
export function canRemoveMember(actor: PermissionContext | null | undefined, target: PermissionContext): boolean {
  if (!actor?.role || target.role === 'owner') return false;
  if (actor.role === 'owner') return true;
  return actor.permissions.includes('removeMembers') && target.permissions.length === 0;
}

export function canManagePermissions(ctx: PermissionContext | null | undefined): boolean {
  return can(ctx, 'managePermissions');
}

/** Zugang zum Moderator-Dashboard: Ersteller oder mindestens eine Berechtigung */
export function canModerate(ctx: PermissionContext | null | undefined): boolean {
  return !!ctx?.role && (ctx.role === 'owner' || ctx.permissions.length > 0);
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Ersteller',
  moderator: 'Moderator',
  member: 'Mitglied',
};

/** Rollen werden immer mit Icon und Text dargestellt (US-R-02, NFA-07). */
export const ROLE_ICON: Record<Role, string> = {
  owner: '👑',
  moderator: '🛡️',
  member: '🚗',
};

export const ROLE_DESCRIPTION: Record<Role, string> = {
  owner: 'Startet und beendet Fahrten, vergibt Berechtigungen und kann alles.',
  moderator: 'Hat vom Ersteller einzelne Berechtigungen erhalten und bedient sie über das Moderator-Dashboard.',
  member: 'Sieht die Live-Karte und kann sich zu anderen Fahrzeugen navigieren lassen.',
};
