// QA-Tests für die Lobby-Demo-Kolonne (AK 5, 10, 11): Timeout-Grenzen, später Standort, Fehler, Abbruch und gesperrter Button.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Lobby from '@/app/convoy/[id]/index';
import type { useConvoy } from '@/hooks/useConvoy';
import type { LatLng } from '@/domain/geo';
import type { Member } from '@/lib/types';
import { startDemoFleetTrip } from '@/services/demoFleetService';
import { getCurrentPosition } from '@/services/locationService';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
  Stack: { Screen: () => null },
  useIsFocused: () => true,
}));
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy }));
jest.mock('@/hooks/useConvoyAnalysis', () => ({ useRouteLine: () => [] }));
jest.mock('@/lib/session', () => ({ useSession: () => ({ loading: false, userId: 'me' }) }));
jest.mock('@/lib/supabase', () => ({
  supabase: {},
  isSupabaseConfigured: true,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@/lib/debug', () => ({
  useDebug: () => ({ enabled: true }),
  DebugMode: () => null,
  DebugTag: () => null,
}));
jest.mock('@/services/convoyService', () => ({ convoyApi: { start: jest.fn(async () => undefined) } }));
jest.mock('@/services/demoFleetService', () => ({ startDemoFleetTrip: jest.fn(async () => undefined) }));
jest.mock('@/services/locationService', () => ({ getCurrentPosition: jest.fn() }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('expo-linking', () => ({ createURL: (path: string) => `exp://test/--/${path}` }));
jest.mock('react-native-maps', () => {
  const { View } = jest.requireActual('react-native');
  const Child = ({ children }: { children?: unknown }) => <View>{children}</View>;
  return { __esModule: true, default: Child, Marker: Child, Polyline: Child };
});

let mockConvoy: ReturnType<typeof useConvoy>;

const MEETUP: LatLng = { lat: 50.33, lng: 6.94 };
const NOTICE = 'Standort nicht verfügbar – Fahrer starten am Treffpunkt';

function owner(): Member {
  return {
    convoy_id: 'c1',
    user_id: 'me',
    role: 'owner',
    vehicle_tag: null,
    sharing_paused: false,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-12-08T10:00:00Z',
    profile: { id: 'me', display_name: 'Jonas', vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

function setConvoy() {
  const members = [owner()];
  mockConvoy = {
    convoyId: 'c1',
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: 'c1',
        name: 'Eifeltour',
        status: 'planned',
        route_geometry: null,
        route_distance_m: null,
        route_duration_s: null,
        route_updated_at: null,
        created_by: 'me',
        created_at: '2026-12-08T10:00:00Z',
        started_at: null,
        ended_at: null,
      },
      members,
      permissions: {},
      waypoints: [
        { type: 'meetup', label: 'Parkplatz', ...MEETUP },
        { type: 'destination', label: 'Nürburgring', lat: 50.335, lng: 6.947 },
      ],
      inviteCode: 'ABC123',
      lastEvent: null,
      trips: [],
    },
    myRole: 'owner',
    myPermissions: [],
    myContext: { role: 'owner', permissions: [] },
    permissionsOf: () => [],
    myMember: members[0],
    membersById: { me: members[0] },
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
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const alertSpy = jest.spyOn(Alert, 'alert');
const location = getCurrentPosition as jest.MockedFunction<typeof getCurrentPosition>;
const startDemo = startDemoFleetTrip as jest.MockedFunction<typeof startDemoFleetTrip>;

async function openConfirmDialog() {
  await render(<Lobby />);
  await fireEvent.press(screen.getByLabelText('Fahrt im Demo-Modus starten'));
  const buttons = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  return {
    confirmButton: buttons.find((b) => b.text === 'Demo starten'),
    cancelButton: buttons.find((b) => b.text === 'Abbrechen'),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => undefined);
  setConvoy();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('AK 10 & AK 11: Bestätigungsdialog, Abbruch und accessibilityHint', () => {
  test('Abbruch im Bestätigungsdialog ruft weder Standortabfrage noch Demo-Start auf', async () => {
    const { cancelButton } = await openConfirmDialog();
    expect(cancelButton).toBeDefined();
    await act(async () => {
      cancelButton!.onPress?.();
    });
    expect(location).not.toHaveBeenCalled();
    expect(startDemo).not.toHaveBeenCalled();
    expect(mockConvoy.showBanner).not.toHaveBeenCalled();
  });

  test('accessibilityHint und Dialogtext entsprechen AK 10 und AK 11', async () => {
    await render(<Lobby />);
    const button = screen.getByLabelText('Fahrt im Demo-Modus starten');
    expect(button.props.accessibilityHint).toContain('rund um deinen Standort');
    expect(button.props.accessibilityHint).not.toContain('rund um den Treffpunkt');

    await fireEvent.press(button);
    const message = alertSpy.mock.calls.at(-1)?.[1] ?? '';
    expect(message).toContain('2 km');
    expect(message).toContain('deinen Standort');
    expect(message).toContain('Treffpunkt');
  });
});

describe('AK 5: Standortabfrage, Timeout, Fehler, später Standort und Doppeltipp', () => {
  test('startDemoFleetTrip wartet auf getCurrentPosition({ ask: true })', async () => {
    const pending = deferred<LatLng | null>();
    location.mockReturnValue(pending.promise);

    const { confirmButton } = await openConfirmDialog();
    await act(async () => {
      confirmButton!.onPress?.();
    });

    expect(location).toHaveBeenCalledTimes(1);
    expect(location).toHaveBeenCalledWith({ ask: true });
    expect(startDemo).not.toHaveBeenCalled();

    const pos: LatLng = { lat: 51.1, lng: 7.2 };
    await act(async () => {
      pending.resolve(pos);
      await pending.promise;
    });

    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(startDemo.mock.calls[0][0]).toMatchObject({ spawnCenter: pos, meetup: MEETUP });
    expect(mockConvoy.showBanner).not.toHaveBeenCalled();
  });

  test('Timeout nach exakt 10 s: bei 9.999 ms noch kein Start, bei 10.000 ms Hinweis und Fallback', async () => {
    jest.useFakeTimers();
    location.mockReturnValue(new Promise(() => undefined));

    const { confirmButton } = await openConfirmDialog();
    await act(async () => {
      confirmButton!.onPress?.();
    });

    await act(async () => {
      jest.advanceTimersByTime(9_999);
    });
    expect(startDemo).not.toHaveBeenCalled();
    expect(mockConvoy.showBanner).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(mockConvoy.showBanner).toHaveBeenCalledTimes(1);
    expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
  });

  test('spät eintreffender Standort nach Timeout löst keinen zweiten Start aus', async () => {
    jest.useFakeTimers();
    const pending = deferred<LatLng | null>();
    location.mockReturnValue(pending.promise);

    const { confirmButton } = await openConfirmDialog();
    await act(async () => {
      confirmButton!.onPress?.();
    });

    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
    expect(mockConvoy.showBanner).toHaveBeenCalledTimes(1);

    // Standort kommt verspätet an
    await act(async () => {
      pending.resolve({ lat: 51.5, lng: 7.5 });
      await pending.promise;
    });

    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(mockConvoy.showBanner).toHaveBeenCalledTimes(1);
  });

  test('null und Reject (Fehler) zeigen exakten Hinweis und starten trotzdem mit Fallback', async () => {
    location.mockResolvedValueOnce(null);
    const first = await openConfirmDialog();
    await act(async () => {
      first.confirmButton!.onPress?.();
    });
    expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();

    jest.clearAllMocks();
    alertSpy.mockImplementation(() => undefined);
    location.mockRejectedValueOnce(new Error('Standortdienst nicht bereit'));
    const second = await openConfirmDialog();
    await act(async () => {
      second.confirmButton!.onPress?.();
    });
    expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
    expect(startDemo).toHaveBeenCalledTimes(1);
    expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  test('während der Wartezeit ist der Lobby-Button gesperrt und ein erneuter Tipp startet nicht doppelt', async () => {
    const pending = deferred<LatLng | null>();
    location.mockReturnValue(pending.promise);

    const { confirmButton } = await openConfirmDialog();
    await act(async () => {
      confirmButton!.onPress?.();
    });

    const lobbyButton = screen.getByLabelText('Fahrt im Demo-Modus starten');
    expect(lobbyButton.props.accessibilityState).toMatchObject({ disabled: true, busy: true });

    await fireEvent.press(lobbyButton);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(location).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ lat: 50.4, lng: 7.0 });
      await pending.promise;
    });
    expect(startDemo).toHaveBeenCalledTimes(1);
  });
});
