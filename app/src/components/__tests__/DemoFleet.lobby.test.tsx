// Demo-Kolonne in der Lobby: Standortabfrage vor dem Start, Hinweis und Fallback ohne Standort.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Lobby from '@/app/convoy/[id]/index';
import type { useConvoy } from '@/hooks/useConvoy';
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

const MEETUP = { lat: 50.33, lng: 6.94 };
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

const alertSpy = jest.spyOn(Alert, 'alert');
const location = getCurrentPosition as jest.MockedFunction<typeof getCurrentPosition>;
const startDemo = startDemoFleetTrip as jest.MockedFunction<typeof startDemoFleetTrip>;

async function confirmDemo() {
  await render(<Lobby />);
  await fireEvent.press(screen.getByLabelText('Fahrt im Demo-Modus starten'));
  const button = alertSpy.mock.calls.at(-1)?.[2]?.find((b) => b.text === 'Demo starten');
  expect(button).toBeDefined();
  await act(async () => {
    button!.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => undefined);
  setConvoy();
});

afterEach(() => jest.useRealTimers());

test('Dialog und Bedienhinweis nennen den Startbereich um den eigenen Standort und den Fallback', async () => {
  await render(<Lobby />);
  const button = screen.getByLabelText('Fahrt im Demo-Modus starten');
  expect(button.props.accessibilityHint).toMatch(/rund um deinen Standort/);
  expect(button.props.accessibilityHint).not.toMatch(/rund um den Treffpunkt/);
  await fireEvent.press(button);
  const message = alertSpy.mock.calls.at(-1)?.[1] ?? '';
  expect(message).toMatch(/bis 2 km um deinen Standort/);
  expect(message).toMatch(/ohne Standort: bis 1 km um den Treffpunkt/);
  expect(location).not.toHaveBeenCalled(); // erst nach der Bestätigung
});

test('Standort bekannt: Abfrage mit Berechtigungsdialog, Fahrer starten um den Standort, kein Hinweis', async () => {
  const here = { lat: 50.5, lng: 7.1 };
  location.mockResolvedValue(here);
  await confirmDemo();
  expect(location).toHaveBeenCalledWith({ ask: true });
  expect(startDemo).toHaveBeenCalledTimes(1);
  expect(startDemo.mock.calls[0][0]).toMatchObject({ convoyId: 'c1', inviteCode: 'ABC123', meetup: MEETUP, spawnCenter: here });
  expect(mockConvoy.showBanner).not.toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledTimes(1); // kein Fehlerdialog
});

test('kein Standort (null): Hinweis und Demo startet trotzdem mit Startpunkten um den Treffpunkt', async () => {
  location.mockResolvedValue(null);
  await confirmDemo();
  expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
  expect(startDemo).toHaveBeenCalledTimes(1);
  expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
  expect(startDemo.mock.calls[0][0].meetup).toEqual(MEETUP);
});

test('Standortabfrage wirft: Hinweis und Fallback statt Abbruch', async () => {
  location.mockRejectedValue(new Error('GPS aus'));
  await confirmDemo();
  expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
  expect(startDemo).toHaveBeenCalledTimes(1);
  expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
  expect(alertSpy).toHaveBeenCalledTimes(1);
});

test('Standortabfrage hängt: nach 10 s Hinweis und Fallback', async () => {
  jest.useFakeTimers();
  location.mockReturnValue(new Promise(() => undefined));
  await confirmDemo();
  await act(async () => {
    jest.advanceTimersByTime(9_900);
  });
  expect(startDemo).not.toHaveBeenCalled();
  await act(async () => {
    jest.advanceTimersByTime(200);
  });
  expect(mockConvoy.showBanner).toHaveBeenCalledWith(NOTICE, expect.anything());
  expect(startDemo).toHaveBeenCalledTimes(1);
  expect(startDemo.mock.calls[0][0].spawnCenter ?? null).toBeNull();
});
