import {
  can,
  canManagePermissions,
  canModerate,
  canRemoveMember,
  displayRole,
  isPermission,
  PERMISSION_ICON,
  PERMISSION_LABEL,
  PERMISSIONS,
  type Action,
  type Permission,
  type PermissionContext,
} from '../permissions';

const owner: PermissionContext = { role: 'owner', permissions: [] };
const member: PermissionContext = { role: 'member', permissions: [] };
const only = (...permissions: Permission[]): PermissionContext => ({ role: 'member', permissions });

const ALL_ACTIONS: Action[] = ['viewMap', 'navigate', 'leave', ...PERMISSIONS, 'deleteConvoy', 'transferOwnership', 'managePermissions'];

describe('can', () => {
  test.each(ALL_ACTIONS)('Ersteller: %s', (action) => {
    expect(can(owner, action)).toBe(action !== 'leave');
  });

  test.each(ALL_ACTIONS)('Mitglied ohne Rechte: %s', (action) => {
    expect(can(member, action)).toBe(['viewMap', 'navigate', 'leave'].includes(action));
  });

  describe.each(PERMISSIONS)('Mitglied nur mit "%s"', (permission) => {
    test.each(ALL_ACTIONS)('%s', (action) => {
      const expected = ['viewMap', 'navigate', 'leave', permission].includes(action);
      expect(can(only(permission), action)).toBe(expected);
    });
  });

  test('Mitglied mit allen 6 Rechten darf weder löschen noch übertragen noch Rechte vergeben', () => {
    const all = only(...PERMISSIONS);
    for (const p of PERMISSIONS) expect(can(all, p)).toBe(true);
    expect(can(all, 'deleteConvoy')).toBe(false);
    expect(can(all, 'transferOwnership')).toBe(false);
    expect(can(all, 'managePermissions')).toBe(false);
  });

  test('ohne Mitgliedschaft ist nichts erlaubt', () => {
    expect(can(null, 'viewMap')).toBe(false);
    expect(can(undefined, 'invite')).toBe(false);
    expect(can({ role: null, permissions: ['invite'] }, 'invite')).toBe(false);
  });
});

describe('displayRole', () => {
  test('Ersteller bleibt Ersteller, auch ohne Einträge', () => {
    expect(displayRole(owner)).toBe('owner');
  });

  test('Mitglied ohne Rechte ist Mitglied', () => {
    expect(displayRole(member)).toBe('member');
  });

  test.each(PERMISSIONS)('Mitglied mit "%s" ist Moderator', (permission) => {
    expect(displayRole(only(permission))).toBe('moderator');
  });
});

describe('canRemoveMember', () => {
  const withRights = only('invite');
  const remover = only('removeMembers');

  test('den Ersteller entfernt niemand', () => {
    expect(canRemoveMember(owner, owner)).toBe(false);
    expect(canRemoveMember(remover, owner)).toBe(false);
    expect(canRemoveMember(only(...PERMISSIONS), owner)).toBe(false);
  });

  test('der Ersteller entfernt alle anderen, auch Personen mit Rechten', () => {
    expect(canRemoveMember(owner, member)).toBe(true);
    expect(canRemoveMember(owner, withRights)).toBe(true);
    expect(canRemoveMember(owner, remover)).toBe(true);
  });

  test('mit "removeMembers" nur Personen ohne Berechtigungen', () => {
    expect(canRemoveMember(remover, member)).toBe(true);
    expect(canRemoveMember(remover, withRights)).toBe(false);
    expect(canRemoveMember(remover, remover)).toBe(false);
  });

  test('ohne "removeMembers" niemanden', () => {
    expect(canRemoveMember(member, member)).toBe(false);
    expect(canRemoveMember(only('invite', 'editRoute', 'planTrip', 'tagVehicles', 'startEnd'), member)).toBe(false);
    expect(canRemoveMember(null, member)).toBe(false);
  });
});

describe('canManagePermissions und canModerate', () => {
  test('Berechtigungen vergibt nur der Ersteller', () => {
    expect(canManagePermissions(owner)).toBe(true);
    expect(canManagePermissions(member)).toBe(false);
    expect(canManagePermissions(only(...PERMISSIONS))).toBe(false);
    expect(canManagePermissions(null)).toBe(false);
  });

  test('Dashboard: Ersteller oder mindestens ein Recht', () => {
    expect(canModerate(owner)).toBe(true);
    expect(canModerate(only('tagVehicles'))).toBe(true);
    expect(canModerate(member)).toBe(false);
    expect(canModerate(null)).toBe(false);
  });
});

test('jedes Recht hat Icon und Text (NFA-07); unbekannte Schlüssel werden erkannt', () => {
  expect(PERMISSIONS).toHaveLength(6);
  for (const p of PERMISSIONS) {
    expect(PERMISSION_ICON[p]).toBeTruthy();
    expect(PERMISSION_LABEL[p]).toBeTruthy();
    expect(isPermission(p)).toBe(true);
  }
  expect(isPermission('deleteConvoy')).toBe(false);
  expect(isPermission(undefined)).toBe(false);
});
