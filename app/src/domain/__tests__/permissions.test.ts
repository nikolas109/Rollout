import { can, canChangeRole, canRemoveMember, type Action, type Role } from '../permissions';

// Erwartete Rechtematrix aus KONZEPT_V2.md, Abschnitt 5.2
const expected: Record<Action, Record<Role, boolean>> = {
  viewMap: { owner: true, moderator: true, member: true },
  navigate: { owner: true, moderator: true, member: true },
  leave: { owner: false, moderator: true, member: true },
  invite: { owner: true, moderator: true, member: false },
  editRoute: { owner: true, moderator: true, member: false },
  planTrip: { owner: true, moderator: true, member: false },
  removeMembers: { owner: true, moderator: true, member: false },
  manageModerators: { owner: true, moderator: false, member: false },
  startEnd: { owner: true, moderator: false, member: false },
  deleteConvoy: { owner: true, moderator: false, member: false },
  tagVehicles: { owner: true, moderator: true, member: false },
  transferOwnership: { owner: true, moderator: false, member: false },
};

describe('Rechtematrix', () => {
  for (const [action, byRole] of Object.entries(expected) as [Action, Record<Role, boolean>][]) {
    for (const [role, allowed] of Object.entries(byRole) as [Role, boolean][]) {
      test(`${role} ${allowed ? 'darf' : 'darf nicht'} ${action}`, () => {
        expect(can(role, action)).toBe(allowed);
      });
    }
  }

  test('ohne Rolle ist nichts erlaubt', () => {
    expect(can(null, 'viewMap')).toBe(false);
  });

  test('Moderator entfernt nur Mitglieder, Ersteller alle außer sich selbst', () => {
    expect(canRemoveMember('moderator', 'member')).toBe(true);
    expect(canRemoveMember('moderator', 'moderator')).toBe(false);
    expect(canRemoveMember('moderator', 'owner')).toBe(false);
    expect(canRemoveMember('owner', 'moderator')).toBe(true);
    expect(canRemoveMember('owner', 'owner')).toBe(false);
    expect(canRemoveMember('member', 'member')).toBe(false);
  });

  test('nur der Ersteller ändert Rollen, nie die eigene Ersteller-Rolle', () => {
    expect(canChangeRole('owner', 'member')).toBe(true);
    expect(canChangeRole('owner', 'owner')).toBe(false);
    expect(canChangeRole('moderator', 'member')).toBe(false);
  });
});
