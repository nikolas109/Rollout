export type Role = 'owner' | 'moderator' | 'member';

/** Aktionen der Rechtematrix (KONZEPT_V2.md 5.2). Die verbindliche Prüfung erfolgt serverseitig (RLS/RPC). */
export type Action =
  | 'viewMap'
  | 'navigate'
  | 'leave'
  | 'invite'
  | 'editRoute'
  | 'planTrip'
  | 'removeMembers'
  | 'manageModerators'
  | 'startEnd'
  | 'deleteConvoy'
  | 'tagVehicles'
  | 'transferOwnership';

const MATRIX: Record<Action, readonly Role[]> = {
  viewMap: ['owner', 'moderator', 'member'],
  navigate: ['owner', 'moderator', 'member'],
  leave: ['moderator', 'member'],
  invite: ['owner', 'moderator'],
  editRoute: ['owner', 'moderator'],
  /** Neue Fahrt in derselben Kolonne planen (Issue #6) */
  planTrip: ['owner', 'moderator'],
  removeMembers: ['owner', 'moderator'],
  manageModerators: ['owner'],
  startEnd: ['owner'],
  deleteConvoy: ['owner'],
  tagVehicles: ['owner', 'moderator'],
  transferOwnership: ['owner'],
};

export function can(role: Role | null | undefined, action: Action): boolean {
  return !!role && MATRIX[action].includes(role);
}

/** Ersteller entfernt alle außer sich selbst, Moderatoren nur Mitglieder (US-MO-03). */
export function canRemoveMember(actor: Role | null | undefined, target: Role): boolean {
  if (actor === 'owner') return target !== 'owner';
  if (actor === 'moderator') return target === 'member';
  return false;
}

export function canChangeRole(actor: Role | null | undefined, target: Role): boolean {
  return actor === 'owner' && target !== 'owner';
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
  owner: 'Startet und beendet die Fahrt, vergibt Moderatorrechte und kann alles, was Moderatoren können.',
  moderator: 'Lädt ein, ändert Ziel und Wegpunkte, plant neue Fahrten und kann Mitglieder entfernen.',
  member: 'Sieht die Live-Karte und kann sich zu anderen Fahrzeugen navigieren lassen.',
};
