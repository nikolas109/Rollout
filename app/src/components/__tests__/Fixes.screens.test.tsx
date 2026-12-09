// QA-Befunde in den Screens: B-4 (Verlassen/Löschen scheitert), B-5 (Austrittshinweise), B-6 (Planen parallel),
// D2 (Abriss-Warnung an "startEnd") und D1 (Abschnitt „Gesperrt“ in der Teilnehmerliste).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import Lobby from '@/app/convoy/[id]/index';
import LiveMap from '@/app/convoy/[id]/map';
import PlanTrip from '@/app/convoy/[id]/plan';
import type { ExitReason } from '@/domain/convoyExit';
import type { Permission } from '@/domain/permissions';
import type { useConvoy, useConvoyExit } from '@/hooks/useConvoy';
import type { ConvoyBan, ConvoyStatus, Member } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';
import { ExitWatcher } from '../ExitWatcher';
import { MemberList } from '../MemberList';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
    Stack: { Screen: ({ options }: { options?: { headerRight?: () => unknown } }) => options?.headerRight?.() ?? null },
    Redirect: ({ href }: { href: string }) => <Text>{`Umleitung ${href}`}</Text>,
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
    useIsFocused: () => true,
    usePathname: () => '/',
    useNavigation: () => mockNavigation,
  };
});
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy, useConvoyExit: () => mockExit }));
jest.mock('@/hooks/useConvoyAnalysis', () => ({
  useRouteLine: () => [],
  useConvoyAnalysis: (onDetached?: (ids: string[]) => void) => {
    mockOnDetached = onDetached;
    return { now: Date.now(), ordered: [], gapStates: {}, routeLine: [] };
  },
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
    planTrip: jest.fn(async () => undefined),
    removeMember: jest.fn(async () => undefined),
    unbanMember: jest.fn(async () => undefined),
    setVehicleTag: jest.fn(async () => undefined),
    transferOwnership: jest.fn(async () => undefined),
    setSharingPaused: jest.fn(async () => undefined),
    setQuickStatus: jest.fn(async () => undefined),
  },
}));
jest.mock('@/services/exitNoticeService', () => ({
  watchExitNotices: jest.fn((_userId: string, onNotice: (n: unknown) => void) => {
    mockOnNotice = onNotice;
    return mockUnwatch;
  }),
}));
jest.mock('@/components/TripWizard', () => ({
  TripWizard: (props: { onSubmit: (r: unknown) => Promise<string> }) => {
    mockWizard = props;
    const { Text } = jest.requireActual('react-native');
    return <Text>Assistent</Text>;
  },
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
let mockExit: ReturnType<typeof useConvoyExit>;
let mockOnDetached: ((ids: string[]) => void) | undefined;
let mockOnNotice: ((n: unknown) => void) | undefined;
const mockUnwatch = jest.fn();
let mockWizard: { onSubmit: (r: unknown) => Promise<string> } | undefined;
const mockNavigation = { getState: () => undefined, dispatch: jest.fn() };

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

function setConvoy({ role, perms = [], status = 'planned' }: { role: 'owner' | 'member'; perms?: Permission[]; status?: ConvoyStatus }) {
  const list = role === 'owner' ? [member('me', 'owner'), member('anna', 'member')] : [member('boss', 'owner'), member('me', 'member'), member('anna', 'member')];
  const permissions: Record<string, Permission[]> = perms.length ? { me: perms } : {};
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
      permissions,
      waypoints: [{ type: 'destination', label: 'Nürburgring', lat: 50.335, lng: 6.947 }],
      inviteCode: null,
      lastEvent: null,
      trips: [],
    },
    myRole: role,
    myPermissions: perms,
    myContext: { role, permissions: perms },
    permissionsOf: (id: string) => permissions[id] ?? [],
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
    reload: jest.fn(async () => true),
  };
  mockExit = { exitReason: null, reportExit: jest.fn() };
}

const alertSpy = jest.spyOn(Alert, 'alert');
const api = convoyApi as jest.Mocked<typeof convoyApi>;

async function pressAlertButton(text: string) {
  const buttons = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((b) => b.text === text);
  expect(button).toBeDefined();
  await act(async () => {
    button!.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => undefined);
});

describe('B-4: gescheitertes Verlassen oder Löschen setzt die Erwartung zurück', () => {
  test('Verlassen scheitert: expectExit(false), kein Wegnavigieren, Fehlerhinweis', async () => {
    setConvoy({ role: 'member' });
    api.leave.mockRejectedValueOnce(new Error('offline'));
    await render(<Lobby />);
    await fireEvent.press(screen.getByLabelText('Menü'));
    await fireEvent.press(screen.getByLabelText('Kolonne verlassen'));
    await pressAlertButton('Verlassen');
    expect(mockConvoy.expectExit).toHaveBeenNthCalledWith(1);
    expect(mockConvoy.expectExit).toHaveBeenLastCalledWith(false);
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenLastCalledWith('Aktion nicht möglich', 'offline');
  });

  test('Löschen scheitert ebenso; gelingt es, bleibt die Erwartung und es geht zur Startseite', async () => {
    setConvoy({ role: 'owner' });
    api.remove.mockRejectedValueOnce(new Error('Eine laufende Fahrt muss zuerst beendet werden.'));
    await render(<Lobby />);
    await fireEvent.press(screen.getByLabelText('Menü'));
    await fireEvent.press(screen.getByLabelText('Kolonne löschen'));
    await pressAlertButton('Löschen');
    expect(mockConvoy.expectExit).toHaveBeenLastCalledWith(false);

    jest.clearAllMocks();
    await fireEvent.press(screen.getByLabelText('Menü'));
    await fireEvent.press(screen.getByLabelText('Kolonne löschen'));
    await pressAlertButton('Löschen');
    expect(mockConvoy.expectExit).toHaveBeenCalledTimes(1);
    expect(mockConvoy.expectExit).not.toHaveBeenCalledWith(false);
    expect(router.dismissTo).toHaveBeenCalledWith('/');
  });
});

describe('B-5: ExitWatcher unterscheidet gelöscht, entfernt, verlassen und nicht verfügbar', () => {
  test('persönlicher Hinweis zur eigenen Kolonne wird gemeldet, zu anderen ignoriert; Abmelden beim Unmount', async () => {
    setConvoy({ role: 'member' });
    const view = await render(<ExitWatcher userId="me" />);
    await act(async () => mockOnNotice!({ convoyId: 'andere', reason: 'deleted' }));
    expect(mockExit.reportExit).not.toHaveBeenCalled();
    await act(async () => mockOnNotice!({ convoyId: 'c1', reason: 'removed' }));
    expect(mockExit.reportExit).toHaveBeenCalledWith('removed');
    await view.unmount();
    expect(mockUnwatch).toHaveBeenCalled();
  });

  test.each<[ExitReason, string, RegExp]>([
    ['deleted', 'Kolonne gelöscht', /„Eifeltour“ wurde vom Ersteller gelöscht/],
    ['removed', 'Entfernt', /aus „Eifeltour“ entfernt.*Sperre aufhebt/],
    ['left', 'Kolonne verlassen', /„Eifeltour“ auf einem anderen Gerät verlassen/],
    ['unavailable', 'Kolonne nicht verfügbar', /„Eifeltour“ ist nicht mehr verfügbar/],
  ])('%s: passender Hinweis und zurück zur Startseite', async (reason, title, message) => {
    setConvoy({ role: 'member' });
    const view = await render(<ExitWatcher userId="me" />);
    mockExit = { ...mockExit, exitReason: reason };
    await view.rerender(<ExitWatcher userId="me" />);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toBe(title);
    expect(alertSpy.mock.calls[0][1]).toMatch(message);
    expect(router.dismissTo).toHaveBeenCalledWith('/');

    // Fehlt das Bundle danach, bleibt es bei einem Hinweis
    mockConvoy = { ...mockConvoy, bundle: null };
    await view.rerender(<ExitWatcher userId="me" />);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });
});

describe('B-6: Neue Fahrt planen, während jemand anderes plant', () => {
  test('fremde Planung: Hinweis, dass die Eingaben nicht gespeichert wurden, und zurück in die Lobby', async () => {
    setConvoy({ role: 'member', perms: ['planTrip'], status: 'ended' });
    const view = await render(<PlanTrip />);
    expect(screen.getByText('Assistent')).toBeTruthy();

    setConvoy({ role: 'member', perms: ['planTrip'], status: 'planned' });
    await view.rerender(<PlanTrip />);
    expect(alertSpy).toHaveBeenCalledWith('Fahrt bereits geplant', expect.stringMatching(/nicht gespeichert/));
    expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  });

  test('eigene Planung: kein Hinweis (die Navigation übernimmt onFinish)', async () => {
    setConvoy({ role: 'owner', status: 'ended' });
    const view = await render(<PlanTrip />);
    await act(async () => {
      await mockWizard!.onSubmit({ waypoints: [], route: null });
    });
    expect(api.planTrip).toHaveBeenCalled();
    setConvoy({ role: 'owner', status: 'planned' });
    await view.rerender(<PlanTrip />);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  });

  test('eigene Planung scheitert, weil jemand schneller war: Hinweis und Lobby', async () => {
    setConvoy({ role: 'owner', status: 'ended' });
    const view = await render(<PlanTrip />);
    let reject: (e: Error) => void = () => undefined;
    api.planTrip.mockImplementationOnce(() => new Promise((_, r) => (reject = r)));
    let submit: Promise<string> | undefined;
    await act(async () => {
      submit = mockWizard!.onSubmit({ waypoints: [], route: null });
    });
    setConvoy({ role: 'owner', status: 'planned' });
    await view.rerender(<PlanTrip />);
    expect(alertSpy).not.toHaveBeenCalled();
    await act(async () => {
      reject(new Error('Es ist bereits eine Fahrt geplant.'));
      await submit!.catch(() => undefined);
    });
    expect(alertSpy).toHaveBeenCalledWith('Fahrt bereits geplant', expect.any(String));
    expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('D2: Abriss-Warnung (FA-11) an Ersteller und alle mit "startEnd"', () => {
  test.each<[string, 'owner' | 'member', Permission[], boolean]>([
    ['Ersteller', 'owner', [], true],
    ['Mitglied mit startEnd', 'member', ['startEnd'], true],
    ['Mitglied mit anderen Rechten', 'member', ['editRoute', 'tagVehicles'], false],
    ['Mitglied ohne Rechte', 'member', [], false],
  ])('%s', async (_name, role, perms, warned) => {
    setConvoy({ role, perms, status: 'active' });
    await render(<LiveMap />);
    await act(async () => mockOnDetached!(['anna']));
    if (warned) expect(mockConvoy.showBanner).toHaveBeenCalledWith('⚠ Abgerissen: Anna. Soll die Gruppe warten?', 'warning');
    else expect(mockConvoy.showBanner).not.toHaveBeenCalled();
  });

  test('die betroffene Person selbst bekommt weiterhin ihren eigenen Hinweis', async () => {
    setConvoy({ role: 'member', perms: ['startEnd'], status: 'active' });
    await render(<LiveMap />);
    await act(async () => mockOnDetached!(['me']));
    expect(mockConvoy.showBanner).toHaveBeenCalledWith(expect.stringMatching(/Anschluss verloren/), 'warning');
  });
});

describe('D1: Abschnitt „Gesperrt“ in der Teilnehmerliste', () => {
  const bans: ConvoyBan[] = [{ user_id: 'ben', display_name: 'Ben', banned_at: '2026-12-08T10:30:00Z' }];
  const members = [member('me', 'owner'), member('anna', 'member')];

  test('Ersteller sieht die Sperrliste und hebt eine Sperre nach Rückfrage auf', async () => {
    await render(<MemberList convoyId="c1" members={members} permissions={{}} bans={bans} myId="me" myContext={{ role: 'owner', permissions: [] }} />);
    expect(screen.getByText('🚫 Gesperrt (1)')).toBeTruthy();
    expect(screen.getByText('Ben')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Sperre für Ben aufheben' });
    expect(screen.getByText('Sperre aufheben')).toBeTruthy();
    expect(screen.getByText('🔓 ')).toBeTruthy();

    await fireEvent.press(button);
    expect(alertSpy).toHaveBeenLastCalledWith('Sperre für Ben aufheben?', expect.stringMatching(/wieder mit dem Einladungscode beitreten/), expect.any(Array));
    expect(api.unbanMember).not.toHaveBeenCalled();
    await pressAlertButton('Aufheben');
    expect(api.unbanMember).toHaveBeenCalledWith('c1', 'ben');
  });

  test('Fehler beim Aufheben wird angezeigt', async () => {
    api.unbanMember.mockRejectedValueOnce(new Error('Diese Person ist nicht gesperrt.'));
    await render(<MemberList convoyId="c1" members={members} permissions={{}} bans={bans} myId="me" myContext={{ role: 'owner', permissions: [] }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sperre für Ben aufheben' }));
    await pressAlertButton('Aufheben');
    expect(alertSpy).toHaveBeenLastCalledWith('Aktion nicht möglich', 'Diese Person ist nicht gesperrt.');
  });

  test('Moderatoren (auch mit removeMembers) und Mitglieder sehen keinen Abschnitt; ohne Sperren auch der Ersteller nicht', async () => {
    const view = await render(
      <MemberList convoyId="c1" members={members} permissions={{ me: ['removeMembers'] }} bans={bans} myId="me" myContext={{ role: 'member', permissions: ['removeMembers'] }} />,
    );
    expect(screen.queryByText(/Gesperrt/)).toBeNull();
    await view.rerender(<MemberList convoyId="c1" members={members} permissions={{}} bans={[]} myId="me" myContext={{ role: 'owner', permissions: [] }} />);
    expect(screen.queryByText(/Gesperrt/)).toBeNull();
  });

  test('Entfernen-Rückfrage weist auf die Sperre hin', async () => {
    await render(<MemberList convoyId="c1" members={members} permissions={{}} myId="me" myContext={{ role: 'owner', permissions: [] }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Entfernen' }));
    expect(alertSpy).toHaveBeenLastCalledWith('Anna entfernen?', expect.stringMatching(/Sperre aufhebt/), expect.any(Array));
  });
});

