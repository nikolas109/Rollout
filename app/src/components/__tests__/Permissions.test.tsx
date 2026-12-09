// Oberfläche der granularen Berechtigungen: Lobby-Kopfzeile und ☰, Live-Karte, Moderator-Dashboard,
// Berechtigungen-Bildschirm, Teilnehmerliste und Startseite.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import Home from '@/app/index';
import Lobby from '@/app/convoy/[id]/index';
import LiveMap from '@/app/convoy/[id]/map';
import Moderation from '@/app/convoy/[id]/moderation';
import PermissionsScreen from '@/app/convoy/[id]/permissions';
import { PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/domain/permissions';
import type { useConvoy } from '@/hooks/useConvoy';
import type { ConvoyStatus, Member } from '@/lib/types';
import { convoyApi, fetchMyConvoys } from '@/services/convoyService';
import { MemberList } from '../MemberList';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
    // Kopfzeile direkt in den Baum rendern, damit headerRight prüfbar ist
    Stack: { Screen: ({ options }: { options?: { headerRight?: () => unknown } }) => options?.headerRight?.() ?? null },
    Redirect: ({ href }: { href: string }) => <Text>{`Umleitung ${href}`}</Text>,
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
    useIsFocused: () => true,
    usePathname: () => '/',
    useNavigation: () => ({ getState: () => undefined, dispatch: jest.fn() }),
  };
});
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy }));
jest.mock('@/hooks/useConvoyAnalysis', () => ({
  useRouteLine: () => [],
  useConvoyAnalysis: () => ({ now: Date.now(), ordered: [], gapStates: {}, routeLine: [] }),
}));
jest.mock('@/lib/session', () => ({
  useSession: () => ({
    loading: false,
    userId: 'me',
    session: {},
    profile: { id: 'me', display_name: 'Jonas', vehicle_model: null, vehicle_color: '#2563EB' },
  }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: {},
  isSupabaseConfigured: true,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@/services/convoyService', () => ({
  convoyApi: {
    start: jest.fn(async () => undefined),
    end: jest.fn(async () => undefined),
    leave: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
    setPermission: jest.fn(async () => undefined),
    removeMember: jest.fn(async () => undefined),
    setVehicleTag: jest.fn(async () => undefined),
    transferOwnership: jest.fn(async () => undefined),
    setSharingPaused: jest.fn(async () => undefined),
    setQuickStatus: jest.fn(async () => undefined),
  },
  fetchMyConvoys: jest.fn(async () => []),
}));
jest.mock('@/services/routingService', () => ({ calculateRoute: jest.fn(), openInMapsApp: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('expo-linking', () => ({ createURL: (path: string) => `exp://test/--/${path}` }));
jest.mock('react-native-maps', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const MapView = forwardRef(({ children }: { children?: unknown }, ref: unknown) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), fitToCoordinates: jest.fn() }));
    return <View>{children}</View>;
  });
  const Child = ({ children }: { children?: unknown }) => <View>{children}</View>;
  return { __esModule: true, default: MapView, Marker: Child, Polyline: Child };
});

type ConvoyValue = ReturnType<typeof useConvoy>;
let mockConvoy: ConvoyValue;

const NAMES: Record<string, string> = { me: 'Jonas', boss: 'Petra', anna: 'Anna', ben: 'Ben' };

function member(userId: string, role: 'owner' | 'member'): Member {
  return {
    convoy_id: 'c1',
    user_id: userId,
    role,
    vehicle_tag: null,
    sharing_paused: false,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-12-08T10:00:00Z',
    profile: { id: userId, display_name: NAMES[userId], vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

/** Kontext von useConvoy aus der Sicht von "me" */
function setConvoy({
  role,
  perms = [],
  status = 'planned',
  members,
  permissions = {},
}: {
  role: 'owner' | 'member';
  perms?: Permission[];
  status?: ConvoyStatus;
  members?: Member[];
  permissions?: Record<string, Permission[]>;
}) {
  const list = members ?? (role === 'owner' ? [member('me', 'owner'), member('anna', 'member')] : [member('boss', 'owner'), member('me', 'member')]);
  const allPermissions: Record<string, Permission[]> = { ...permissions, ...(perms.length ? { me: perms } : {}) };
  const permissionsOf = (id: string) => allPermissions[id] ?? [];
  mockConvoy = {
    convoyId: 'c1',
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: 'c1',
        name: 'Eifeltour',
        status,
        route_geometry: null,
        route_distance_m: null,
        route_duration_s: null,
        route_updated_at: null,
        created_by: role === 'owner' ? 'me' : 'boss',
        created_at: '2026-12-08T10:00:00Z',
        started_at: status === 'planned' ? null : '2026-12-08T10:00:00Z',
        ended_at: status === 'ended' ? '2026-12-08T11:00:00Z' : null,
      },
      members: list,
      permissions: allPermissions,
      waypoints: [{ type: 'destination', label: 'Nürburgring', lat: 50.335, lng: 6.947 }],
      inviteCode: role === 'owner' || perms.includes('invite') ? 'K7X2QP' : null,
      lastEvent: null,
      trips: [],
    },
    myRole: role,
    myPermissions: perms,
    myContext: { role, permissions: perms },
    permissionsOf,
    myMember: list.find((m) => m.user_id === 'me') ?? null,
    membersById: Object.fromEntries(list.map((m) => [m.user_id, m])),
    positions: {},
    ownPosition: null,
    locationProblem: null,
    connection: 'online',
    demo: { mode: null, start: jest.fn(), stop: jest.fn(), setMode: jest.fn() },
    removed: false,
    banner: null,
    dismissBanner: jest.fn(),
    showBanner: jest.fn(),
    expectExit: jest.fn(),
    reload: jest.fn(async () => undefined),
  };
}

const alertSpy = jest.spyOn(Alert, 'alert');
const mockedApi = convoyApi as jest.Mocked<typeof convoyApi>;

/** Drückt im zuletzt geöffneten Alert den Button mit diesem Text */
async function pressAlertButton(text: string) {
  const buttons = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((b) => b.text === text);
  expect(button).toBeDefined();
  await act(async () => {
    button!.onPress?.();
  });
}

const isDisabled = (name: string) => !!screen.getByRole('button', { name }).props.accessibilityState?.disabled;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Lobby: Kopfzeile', () => {
  test('Ersteller sieht 🔑, 🛡️ und ☰ – auch allein in der Kolonne', async () => {
    setConvoy({ role: 'owner', members: [member('me', 'owner')] });
    await render(<Lobby />);
    expect(screen.getByLabelText('Berechtigungen')).toBeTruthy();
    expect(screen.getByLabelText('Moderator-Dashboard')).toBeTruthy();
    expect(screen.getByLabelText('Menü')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Berechtigungen'));
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/permissions');
    await fireEvent.press(screen.getByLabelText('Moderator-Dashboard'));
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/moderation');
  });

  test('Mitglied mit Rechten sieht 🛡️ und ☰', async () => {
    setConvoy({ role: 'member', perms: ['tagVehicles'] });
    await render(<Lobby />);
    expect(screen.queryByLabelText('Berechtigungen')).toBeNull();
    expect(screen.getByLabelText('Moderator-Dashboard')).toBeTruthy();
    expect(screen.getByLabelText('Menü')).toBeTruthy();
  });

  test('Mitglied ohne Rechte sieht nur ☰', async () => {
    setConvoy({ role: 'member' });
    await render(<Lobby />);
    expect(screen.queryByLabelText('Berechtigungen')).toBeNull();
    expect(screen.queryByLabelText('Moderator-Dashboard')).toBeNull();
    expect(screen.getByLabelText('Menü')).toBeTruthy();
  });
});

describe('Lobby: ☰-Menü und Inhalt', () => {
  const openMenu = () => fireEvent.press(screen.getByLabelText('Menü'));

  test('Ersteller, geplante Fahrt: Rolleninfo und Löschen, kein Verlassen, keine Live-Karte', async () => {
    setConvoy({ role: 'owner' });
    await render(<Lobby />);
    // Im Inhalt keine Knöpfe zum Verlassen/Löschen und keine antippbare Rolleninfo mehr
    expect(screen.queryByLabelText('Kolonne löschen')).toBeNull();
    expect(screen.queryByLabelText('Was darf meine Rolle?')).toBeNull();
    expect(screen.getAllByLabelText('Rolle: Ersteller')).toHaveLength(2); // Statuskarte und Teilnehmerliste

    await openMenu();
    expect(screen.getByLabelText('ⓘ Was darf meine Rolle?')).toBeTruthy();
    expect(screen.getByLabelText('Kolonne löschen')).toBeTruthy();
    expect(screen.queryByLabelText('Kolonne verlassen')).toBeNull();
    expect(screen.queryByLabelText('🗺️ Zur Live-Karte')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Kolonne löschen'));
    expect(alertSpy).toHaveBeenLastCalledWith('„Eifeltour“ löschen?', 'Die Kolonne verschwindet bei allen Teilnehmenden.', expect.any(Array));
  });

  test('Ersteller, aktive Fahrt: Live-Karte im Menü und im Inhalt, kein Löschen', async () => {
    setConvoy({ role: 'owner', status: 'active' });
    await render(<Lobby />);
    expect(screen.getByRole('button', { name: 'Zur Live-Karte' })).toBeTruthy();
    await openMenu();
    expect(screen.getByLabelText('🗺️ Zur Live-Karte')).toBeTruthy();
    expect(screen.queryByLabelText('Kolonne löschen')).toBeNull();
  });

  test('Mitglied: Verlassen mit Bestätigung, kein Löschen', async () => {
    setConvoy({ role: 'member' });
    await render(<Lobby />);
    expect(screen.queryByLabelText('Kolonne verlassen')).toBeNull();
    await openMenu();
    expect(screen.queryByLabelText('Kolonne löschen')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Kolonne verlassen'));
    expect(alertSpy).toHaveBeenLastCalledWith('Kolonne verlassen?', 'Dein Standort wird sofort nicht mehr geteilt.', expect.any(Array));
    await pressAlertButton('Verlassen');
    await act(async () => undefined);
    expect(mockConvoy.expectExit).toHaveBeenCalled();
    expect(mockedApi.leave).toHaveBeenCalledWith('c1');
  });

  test('Rolleninfo listet bei Moderatoren die eigenen Rechte mit Icon und Text', async () => {
    setConvoy({ role: 'member', perms: ['invite', 'startEnd'] });
    await render(<Lobby />);
    expect(screen.getAllByLabelText('Rolle: Moderator')).toHaveLength(2);
    await openMenu();
    await fireEvent.press(screen.getByLabelText('ⓘ Was darf meine Rolle?'));
    const [title, message] = alertSpy.mock.calls.at(-1)!;
    expect(title).toBe('🛡️ Moderator');
    expect(message).toContain(`📨 ${PERMISSION_LABEL.invite}`);
    expect(message).toContain(`🚦 ${PERMISSION_LABEL.startEnd}`);
    expect(message).not.toContain(PERMISSION_LABEL.editRoute);
  });

  test('Hinweistexte ohne startEnd bzw. planTrip', async () => {
    setConvoy({ role: 'member' });
    const view = await render(<Lobby />);
    expect(
      screen.getByText('⏳ Warte, bis der Ersteller oder eine berechtigte Person die Fahrt startet. Dein Standort wird erst dann geteilt.'),
    ).toBeTruthy();
    setConvoy({ role: 'member', status: 'ended' });
    await view.rerender(<Lobby />);
    expect(screen.getByText('⏳ Der Ersteller oder eine berechtigte Person kann die nächste Fahrt planen.')).toBeTruthy();
  });

  test('mit startEnd startet ein Mitglied die Fahrt mit Bestätigung', async () => {
    setConvoy({ role: 'member', perms: ['startEnd'] });
    await render(<Lobby />);
    await fireEvent.press(screen.getByRole('button', { name: 'Fahrt starten' }));
    expect(alertSpy).toHaveBeenLastCalledWith('Fahrt starten?', expect.stringContaining('2 Teilnehmenden'), expect.any(Array));
    await pressAlertButton('Starten');
    await act(async () => undefined);
    expect(mockedApi.start).toHaveBeenCalledWith('c1');
  });
});

describe('Live-Karte: 🔑 und 🛡️ neben dem ☰', () => {
  test('Ersteller: beide sichtbar, auch bei eingeklapptem ☰', async () => {
    setConvoy({ role: 'owner', status: 'active' });
    await render(<LiveMap />);
    expect(screen.getByLabelText('Berechtigungen')).toBeTruthy();
    expect(screen.getByLabelText('Moderator-Dashboard')).toBeTruthy();
    expect(screen.getByLabelText('Menü ausklappen')).toBeTruthy();
    expect(screen.queryByLabelText('Zur Lobby')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Moderator-Dashboard'));
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/moderation');
  });

  test('Mitglied mit Rechten: nur 🛡️; Fahrt beenden im Menü mit startEnd', async () => {
    setConvoy({ role: 'member', perms: ['startEnd'], status: 'active' });
    await render(<LiveMap />);
    expect(screen.queryByLabelText('Berechtigungen')).toBeNull();
    expect(screen.getByLabelText('Moderator-Dashboard')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Menü ausklappen'));
    await fireEvent.press(screen.getByLabelText('Weitere Aktionen'));
    expect(screen.getByLabelText('🏁 Fahrt beenden')).toBeTruthy();
  });

  test('Mitglied ohne Rechte: weder 🔑 noch 🛡️, kein Fahrt beenden', async () => {
    setConvoy({ role: 'member', status: 'active' });
    await render(<LiveMap />);
    expect(screen.queryByLabelText('Berechtigungen')).toBeNull();
    expect(screen.queryByLabelText('Moderator-Dashboard')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Menü ausklappen'));
    await fireEvent.press(screen.getByLabelText('Weitere Aktionen'));
    expect(screen.queryByLabelText('🏁 Fahrt beenden')).toBeNull();
  });
});

describe('Moderator-Dashboard', () => {
  test('nur editRoute: genau ein Eintrag, andere Funktionen nicht im Baum', async () => {
    setConvoy({ role: 'member', perms: ['editRoute'] });
    await render(<Moderation />);
    expect(screen.getAllByTestId(/^feature-/)).toHaveLength(1);
    expect(screen.getByTestId('feature-editRoute')).toBeTruthy();
    for (const text of ['Neue Fahrt planen', 'Fahrt starten', 'Fahrt beenden', 'Zur Teilnehmerliste', 'Fahrzeuge markieren', 'Einladen']) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(isDisabled('Route bearbeiten')).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Route bearbeiten' }));
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/route');
  });

  test('Ersteller sieht alle 6; kein Löschen, keine Übergabe, keine Berechtigungen', async () => {
    setConvoy({ role: 'owner' });
    await render(<Moderation />);
    for (const p of PERMISSIONS) expect(screen.getByTestId(`feature-${p}`)).toBeTruthy();
    expect(screen.getAllByTestId(/^feature-/)).toHaveLength(6);
    expect(screen.getByText('K7X2QP')).toBeTruthy();
    expect(screen.queryByText(/löschen/i)).toBeNull();
    expect(screen.queryByText(/übertragen/i)).toBeNull();
    expect(screen.queryByLabelText('Berechtigungen')).toBeNull();
  });

  test('geplant: Route bearbeiten bedienbar, neue Fahrt deaktiviert mit Hinweis; Starten mit Bestätigung', async () => {
    setConvoy({ role: 'owner', status: 'planned' });
    await render(<Moderation />);
    expect(isDisabled('Route bearbeiten')).toBe(false);
    expect(isDisabled('Neue Fahrt planen')).toBe(true);
    expect(screen.getByText('Es ist bereits eine Fahrt geplant. Ändere stattdessen deren Route.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Fahrt starten' }));
    expect(alertSpy).toHaveBeenLastCalledWith('Fahrt starten?', expect.any(String), expect.any(Array));
    await pressAlertButton('Starten');
    await act(async () => undefined);
    expect(mockedApi.start).toHaveBeenCalledWith('c1');
  });

  test('beendet: Route bearbeiten deaktiviert mit Hinweis, neue Fahrt bedienbar', async () => {
    setConvoy({ role: 'member', perms: ['editRoute', 'planTrip', 'startEnd'], status: 'ended' });
    await render(<Moderation />);
    expect(isDisabled('Route bearbeiten')).toBe(true);
    expect(screen.getByText('Die Fahrt ist beendet. Plane stattdessen eine neue Fahrt.')).toBeTruthy();
    expect(isDisabled('Neue Fahrt planen')).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Neue Fahrt planen' }));
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/plan');
    expect(isDisabled('Fahrt starten')).toBe(true);
  });

  test('aktiv: Beenden mit Bestätigung', async () => {
    setConvoy({ role: 'member', perms: ['startEnd'], status: 'active' });
    await render(<Moderation />);
    await fireEvent.press(screen.getByRole('button', { name: 'Fahrt beenden' }));
    expect(alertSpy).toHaveBeenLastCalledWith('Fahrt beenden?', expect.stringContaining('2 Teilnehmenden'), expect.any(Array));
    await pressAlertButton('Beenden');
    await act(async () => undefined);
    expect(mockedApi.end).toHaveBeenCalledWith('c1');
  });

  test('removeMembers und tagVehicles führen zur Teilnehmerliste', async () => {
    setConvoy({ role: 'member', perms: ['removeMembers', 'tagVehicles'] });
    await render(<Moderation />);
    await fireEvent.press(screen.getByRole('button', { name: 'Zur Teilnehmerliste' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Fahrzeuge markieren' }));
    expect(router.push).toHaveBeenNthCalledWith(1, '/convoy/c1/members');
    expect(router.push).toHaveBeenNthCalledWith(2, '/convoy/c1/members');
  });

  test('Rechteentzug: Funktion verschwindet, beim letzten Entzug Umleitung zur Lobby', async () => {
    setConvoy({ role: 'member', perms: ['editRoute', 'invite'] });
    const view = await render(<Moderation />);
    expect(screen.getAllByTestId(/^feature-/)).toHaveLength(2);

    setConvoy({ role: 'member', perms: ['invite'] });
    await view.rerender(<Moderation />);
    expect(screen.queryByTestId('feature-editRoute')).toBeNull();
    expect(screen.getByTestId('feature-invite')).toBeTruthy();

    setConvoy({ role: 'member', perms: [] });
    await view.rerender(<Moderation />);
    expect(screen.getByText('Umleitung /convoy/c1')).toBeTruthy();
  });

  test('ohne Rechte: Umleitung zur Lobby', async () => {
    setConvoy({ role: 'member' });
    await render(<Moderation />);
    expect(screen.getByText('Umleitung /convoy/c1')).toBeTruthy();
  });
});

describe('Berechtigungen-Bildschirm', () => {
  const members = [member('me', 'owner'), member('anna', 'member'), member('ben', 'member')];
  const switchFor = (permission: Permission, name: string) => screen.getByLabelText(`${PERMISSION_LABEL[permission]} für ${name}`);
  const checked = (permission: Permission, name: string) => !!switchFor(permission, name).props.accessibilityState?.checked;

  test('6 beschriftete Schalter je Person außer dem Ersteller', async () => {
    setConvoy({ role: 'owner', members, permissions: { anna: ['invite'] } });
    await render(<PermissionsScreen />);
    expect(screen.getAllByRole('switch')).toHaveLength(12);
    for (const p of PERMISSIONS) {
      expect(switchFor(p, 'Anna')).toBeTruthy();
      expect(switchFor(p, 'Ben')).toBeTruthy();
      expect(screen.queryByLabelText(`${PERMISSION_LABEL[p]} für Jonas`)).toBeNull();
      expect(screen.getAllByText(PERMISSION_LABEL[p])).toHaveLength(2);
    }
    expect(screen.queryByText('Jonas')).toBeNull();
    expect(checked('invite', 'Anna')).toBe(true);
    expect(checked('invite', 'Ben')).toBe(false);
    // Abgeleitete Rolle je Person
    expect(screen.getAllByLabelText(/^Rolle:/).map((n) => n.props.accessibilityLabel)).toEqual(['Rolle: Moderator', 'Rolle: Mitglied']);
  });

  test('Tippen wirkt sofort und optimistisch über setPermission', async () => {
    setConvoy({ role: 'owner', members, permissions: { anna: ['invite'] } });
    let resolve: () => void = () => undefined;
    mockedApi.setPermission.mockImplementationOnce(() => new Promise<void>((r) => (resolve = r)));
    await render(<PermissionsScreen />);

    await fireEvent.press(switchFor('editRoute', 'Ben'));
    expect(mockedApi.setPermission).toHaveBeenCalledWith('c1', 'ben', 'editRoute', true);
    expect(checked('editRoute', 'Ben')).toBe(true);
    await act(async () => resolve());
    expect(mockConvoy.reload).toHaveBeenCalled();

    await fireEvent.press(switchFor('invite', 'Anna'));
    expect(mockedApi.setPermission).toHaveBeenLastCalledWith('c1', 'anna', 'invite', false);
  });

  test('bei Fehler springt der Schalter zurück und ein Alert erscheint', async () => {
    setConvoy({ role: 'owner', members });
    mockedApi.setPermission.mockRejectedValueOnce(new Error('Dafür fehlt dir die Berechtigung.'));
    await render(<PermissionsScreen />);
    await fireEvent.press(switchFor('startEnd', 'Anna'));
    await act(async () => undefined);
    expect(checked('startEnd', 'Anna')).toBe(false);
    expect(alertSpy).toHaveBeenCalledWith('Berechtigung nicht geändert', 'Dafür fehlt dir die Berechtigung.');
  });

  test('Doppeltippen während offener Anfrage löst keinen zweiten Aufruf aus', async () => {
    setConvoy({ role: 'owner', members });
    let resolve: () => void = () => undefined;
    mockedApi.setPermission.mockImplementationOnce(() => new Promise<void>((r) => (resolve = r)));
    await render(<PermissionsScreen />);

    await fireEvent.press(switchFor('editRoute', 'Ben'));
    expect(switchFor('editRoute', 'Ben').props.accessibilityState).toMatchObject({ checked: true, disabled: true, busy: true });
    await fireEvent.press(switchFor('editRoute', 'Ben'));
    expect(mockedApi.setPermission).toHaveBeenCalledTimes(1);
    expect(checked('editRoute', 'Ben')).toBe(true);
    // Andere Schalter bleiben bedienbar
    expect(switchFor('invite', 'Ben').props.accessibilityState?.disabled).toBe(false);

    await act(async () => resolve());
    expect(switchFor('editRoute', 'Ben').props.accessibilityState).toMatchObject({ checked: true, disabled: false, busy: false });
    await fireEvent.press(switchFor('editRoute', 'Ben'));
    expect(mockedApi.setPermission).toHaveBeenCalledTimes(2);
    expect(mockedApi.setPermission).toHaveBeenLastCalledWith('c1', 'ben', 'editRoute', false);
  });

  test('nach Erfolg bleibt der neue Wert stehen, auch wenn das Neuladen scheitert', async () => {
    setConvoy({ role: 'owner', members });
    // reload fängt Fehler intern ab und lässt das Bundle unverändert
    (mockConvoy.reload as jest.Mock).mockImplementationOnce(async () => undefined);
    await render(<PermissionsScreen />);
    await fireEvent.press(switchFor('startEnd', 'Anna'));
    await act(async () => undefined);
    expect(mockedApi.setPermission).toHaveBeenCalledWith('c1', 'anna', 'startEnd', true);
    expect(mockConvoy.reload).toHaveBeenCalled();
    expect(checked('startEnd', 'Anna')).toBe(true);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getAllByLabelText(/^Rolle:/)[0].props.accessibilityLabel).toBe('Rolle: Moderator');
  });

  test('nach Erfolg gilt wieder der Serverstand, sobald das Bundle den Wert bestätigt hat', async () => {
    setConvoy({ role: 'owner', members });
    const view = await render(<PermissionsScreen />);
    await fireEvent.press(switchFor('startEnd', 'Anna'));
    await act(async () => undefined);
    expect(checked('startEnd', 'Anna')).toBe(true);

    // Bundle bestätigt den Wert
    setConvoy({ role: 'owner', members, permissions: { anna: ['startEnd'] } });
    await view.rerender(<PermissionsScreen />);
    expect(checked('startEnd', 'Anna')).toBe(true);

    // Spätere Änderung am Server (z. B. von einem anderen Gerät) wird angezeigt
    setConvoy({ role: 'owner', members });
    await view.rerender(<PermissionsScreen />);
    expect(checked('startEnd', 'Anna')).toBe(false);
  });

  test('ohne weitere Teilnehmende: Hinweis', async () => {
    setConvoy({ role: 'owner', members: [member('me', 'owner')] });
    await render(<PermissionsScreen />);
    expect(screen.getByText('Noch niemand beigetreten. Lade zuerst Personen ein.')).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  test('Nicht-Owner werden zur Lobby umgeleitet, auch mit allen Rechten', async () => {
    setConvoy({ role: 'member', perms: [...PERMISSIONS] });
    await render(<PermissionsScreen />);
    expect(screen.getByText('Umleitung /convoy/c1')).toBeTruthy();
  });
});

describe('Teilnehmerliste', () => {
  const members = [member('ben', 'member'), member('anna', 'member'), member('me', 'owner')];
  const permissions: Record<string, Permission[]> = { anna: ['invite'] };

  test('Ersteller: „Berechtigungen …“ statt „Zum Moderator“, Entfernen für alle anderen, Sortierung nach abgeleiteter Rolle', async () => {
    await render(
      <MemberList convoyId="c1" members={members} permissions={permissions} myId="me" myContext={{ role: 'owner', permissions: [] }} />,
    );
    expect(screen.queryByText('Zum Moderator')).toBeNull();
    expect(screen.queryByText('Rechte entziehen')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Berechtigungen …' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Entfernen' })).toHaveLength(2);
    expect(screen.getAllByLabelText(/^Rolle:/).map((n) => n.props.accessibilityLabel)).toEqual([
      'Rolle: Ersteller',
      'Rolle: Moderator',
      'Rolle: Mitglied',
    ]);
    await fireEvent.press(screen.getAllByRole('button', { name: 'Berechtigungen …' })[0]);
    expect(router.push).toHaveBeenCalledWith('/convoy/c1/permissions');
  });

  test('mit removeMembers: Entfernen nur bei Personen ohne Rechte, keine Berechtigungen-Buttons', async () => {
    const list = [member('me', 'member'), member('anna', 'member'), member('ben', 'member'), member('boss', 'owner')];
    await render(
      <MemberList convoyId="c1" members={list} permissions={{ ...permissions, me: ['removeMembers'] }} myId="me" myContext={{ role: 'member', permissions: ['removeMembers'] }} />,
    );
    expect(screen.queryByRole('button', { name: 'Berechtigungen …' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Entfernen' })).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Entfernen' }));
    expect(alertSpy).toHaveBeenLastCalledWith('Ben entfernen?', expect.any(String), expect.any(Array));
  });

  test('ohne Rechte: keine Verwaltungs-Buttons; mit tagVehicles „Mehr …“', async () => {
    const view = await render(
      <MemberList convoyId="c1" members={members} permissions={permissions} myId="ben" myContext={{ role: 'member', permissions: [] }} />,
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    await view.rerender(
      <MemberList convoyId="c1" members={members} permissions={permissions} myId="ben" myContext={{ role: 'member', permissions: ['tagVehicles'] }} />,
    );
    expect(screen.getAllByRole('button', { name: 'Mehr …' })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Entfernen' })).toBeNull();
  });
});

describe('Startseite', () => {
  test('Mitglied mit mindestens einem Recht erscheint als „🛡️ Moderator“', async () => {
    (fetchMyConvoys as jest.Mock).mockResolvedValueOnce([
      { role: 'member', permissions: ['invite'], convoy: { ...convoyRow('c1', 'Eifeltour') } },
      { role: 'member', permissions: [], convoy: { ...convoyRow('c2', 'Ahrtal') } },
    ]);
    await render(<Home />);
    expect(await screen.findByText('🛡️ Moderator')).toBeTruthy();
    expect(screen.getByText('🚗 Mitglied')).toBeTruthy();
  });
});

function convoyRow(id: string, name: string) {
  return {
    id,
    name,
    status: 'planned' as const,
    route_geometry: null,
    route_distance_m: null,
    route_duration_s: null,
    route_updated_at: null,
    created_by: 'boss',
    created_at: '2026-12-08T10:00:00Z',
    started_at: null,
    ended_at: null,
  };
}
