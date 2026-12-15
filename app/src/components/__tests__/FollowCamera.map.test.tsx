// Folge-Kamera mit Kompass auf der Live-Karte (Anforderung „Folge-Kamera“, AK 1–13, F1–F4)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import type { LatLng } from '@/domain/geo';
import type { useConvoy } from '@/hooks/useConvoy';
import { ORIENTATION_STORAGE_KEY } from '@/hooks/useMapOrientation';
import { ThemeProvider } from '@/lib/themeContext';
import type { Member } from '@/lib/types';

let mockConvoy: ReturnType<typeof useConvoy>;
const mockMap = { animateCamera: jest.fn(), getCamera: jest.fn(), fitToCoordinates: jest.fn(), animateToRegion: jest.fn() };
let mockMapProps: Record<string, (...args: unknown[]) => void> = {};

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
    Stack: { Screen: () => null },
    Redirect: () => null,
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
    useIsFocused: () => true,
    usePathname: () => '/',
    useNavigation: () => ({ getState: () => undefined, dispatch: jest.fn() }),
  };
});
jest.mock('react-native-maps', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const MapView = forwardRef((props: { children?: unknown }, ref: unknown) => {
    mockMapProps = props as never;
    useImperativeHandle(ref, () => mockMap);
    return <View testID="map">{props.children}</View>;
  });
  return { __esModule: true, default: MapView, Marker: () => null, Polyline: () => null };
});
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy }));
jest.mock('@/hooks/useConvoyAnalysis', () => ({
  useRouteLine: () => [],
  useConvoyAnalysis: () => ({ now: Date.now(), ordered: [], gapStates: {}, routeLine: [] }),
}));
jest.mock('@/lib/session', () => ({
  useSession: () => ({ loading: false, userId: 'me', session: {}, profile: { id: 'me', display_name: 'Jonas' } }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {}, isSupabaseConfigured: true, errorMessage: (e: unknown) => String(e) }));
jest.mock('@/services/convoyService', () => ({ convoyApi: { setSharingPaused: jest.fn(), setQuickStatus: jest.fn(), end: jest.fn() } }));
jest.mock('@/services/routingService', () => ({ calculateRoute: jest.fn(), openInMapsApp: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const START: LatLng = { lat: 50, lng: 7 };

function member(userId: string): Member {
  return {
    convoy_id: 'c1',
    user_id: userId,
    role: userId === 'me' ? 'owner' : 'member',
    vehicle_tag: null,
    sharing_paused: false,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-12-14T10:00:00Z',
    profile: { id: userId, display_name: userId, vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

function setConvoy(own: (LatLng & { heading?: number | null; speed?: number | null }) | null, demo = false) {
  const list = [member('me'), member('anna')];
  const ownPosition = own ? { lat: own.lat, lng: own.lng, heading: own.heading ?? null, speed: own.speed ?? null } : null;
  mockConvoy = {
    convoyId: 'c1',
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: 'c1',
        name: 'Rheintour',
        status: 'active',
        route_geometry: null,
        route_distance_m: null,
        route_duration_s: null,
        route_updated_at: null,
        created_by: 'me',
        created_at: '2026-12-14T10:00:00Z',
        started_at: '2026-12-14T10:00:00Z',
        ended_at: null,
      },
      members: list,
      permissions: {},
      waypoints: [],
      inviteCode: null,
      lastEvent: null,
      trips: [],
    },
    myRole: 'owner',
    myPermissions: [],
    myContext: { role: 'owner', permissions: [] },
    permissionsOf: () => [],
    myMember: list[0],
    membersById: Object.fromEntries(list.map((m) => [m.user_id, m])),
    positions: {
      anna: { userId: 'anna', lat: 50.01, lng: 7, heading: null, speed: null, lastSeen: Date.now() },
      ...(ownPosition ? { me: { userId: 'me', ...ownPosition, lastSeen: Date.now() } } : {}),
    },
    ownPosition,
    locationProblem: null,
    connection: 'online',
    demo: { mode: demo ? 'follow' : null, start: jest.fn(), stop: jest.fn(), setMode: jest.fn() },
    removed: false,
    banner: null,
    dismissBanner: jest.fn(),
    showBanner: jest.fn(),
    expectExit: jest.fn(),
    reload: jest.fn(async () => true),
  } as ReturnType<typeof useConvoy>;
}

const ui = () => (
  <ThemeProvider>
    <LiveMap />
  </ThemeProvider>
);
const settle = () => act(async () => {});
const lastCamera = () => mockMap.animateCamera.mock.calls.at(-1);
const follow = () => screen.getByRole('button', { name: /Mir folgen|Folgen beenden/ });

beforeEach(async () => {
  jest.clearAllMocks();
  mockMap.getCamera.mockResolvedValue({ heading: 0, pitch: 0, center: { latitude: 50, longitude: 7 }, altitude: 1000 });
  await AsyncStorage.clear();
});
afterEach(() => jest.useRealTimers());

describe('Folge-Kamera', () => {
  it('folgt beim Öffnen in Fahrtrichtung, ohne Zoom, einmal je Position', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    const view = await render(ui());
    await settle();
    expect(follow().props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'Folgen beenden' })).toBeTruthy();
    const [camera] = lastCamera()!;
    expect(camera).toEqual({ center: { latitude: 50, longitude: 7 }, heading: 90 });
    const calls = mockMap.animateCamera.mock.calls.length;
    setConvoy({ lat: 50, lng: 7.001, heading: 90, speed: 10 });
    await view.rerender(ui());
    await settle();
    expect(mockMap.animateCamera.mock.calls.length).toBe(calls + 1);
    expect(lastCamera()![1].duration).toBeGreaterThan(0);
  });

  it('ignoriert GPS-heading im Stand, nimmt es im Demo-Modus', async () => {
    setConvoy({ ...START, heading: 200, speed: 0.5 });
    const view = await render(ui());
    await settle();
    expect(lastCamera()![0].heading).toBe(0);
    setConvoy({ ...START, lat: 50.0001, heading: 100, speed: 0 }, true);
    await view.rerender(ui());
    await settle();
    expect(lastCamera()![0].heading).toBe(100);
  });

  it('endet per Tipp auf 📍, per Geste und per „Alle Fahrzeuge zeigen“', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();
    await fireEvent.press(follow());
    expect(screen.getByRole('button', { name: 'Mir folgen' })).toBeTruthy();
    await fireEvent.press(follow());
    expect(screen.getByRole('button', { name: 'Folgen beenden' })).toBeTruthy();
    await act(async () => mockMapProps.onPanDrag());
    expect(screen.getByRole('button', { name: 'Mir folgen' })).toBeTruthy();
    await fireEvent.press(follow());
    await fireEvent.press(screen.getByRole('button', { name: 'Menü ausklappen' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Alle Fahrzeuge zeigen' }));
    expect(screen.getByRole('button', { name: 'Mir folgen' })).toBeTruthy();
    expect(mockMap.fitToCoordinates).toHaveBeenCalled();
  });

  it('pausiert ohne eigenen Standort und folgt danach weiter', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    const view = await render(ui());
    await settle();
    setConvoy(null);
    await view.rerender(ui());
    await settle();
    expect(follow().props.accessibilityState).toMatchObject({ disabled: true });
    const calls = mockMap.animateCamera.mock.calls.length;
    setConvoy({ lat: 50.001, lng: 7, heading: 0, speed: 10 });
    await view.rerender(ui());
    await settle();
    expect(mockMap.animateCamera.mock.calls.length).toBe(calls + 1);
    expect(screen.getByRole('button', { name: 'Folgen beenden' })).toBeTruthy();
  });

  it('Demo-Mitführen setzt aus, solange man folgt', async () => {
    jest.useFakeTimers();
    setConvoy({ ...START, heading: 90, speed: 10 }, true);
    await render(ui());
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(mockMap.fitToCoordinates).not.toHaveBeenCalled();
    await fireEvent.press(follow());
    await act(async () => jest.advanceTimersByTime(3_500));
    expect(mockMap.fitToCoordinates).toHaveBeenCalled();
  });

  it('Kompass im Folge-Modus schaltet die Ausrichtung um und merkt sie', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: /Fahrtrichtung ausgerichtet, tippen für Norden/ }));
    await settle();
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50, longitude: 7 }, heading: 0 });
    expect(await AsyncStorage.getItem(ORIENTATION_STORAGE_KEY)).toBe('north');
    expect(screen.getByRole('button', { name: /nach Norden ausgerichtet, tippen für Fahrtrichtung/ })).toBeTruthy();
  });

  it('startet mit der gemerkten Ausrichtung', async () => {
    await AsyncStorage.setItem(ORIENTATION_STORAGE_KEY, 'north');
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();
    expect(lastCamera()![0].heading).toBe(0);
  });

  it('Kompass ohne Folge-Modus dreht nach Norden, ohne die Ausrichtung zu ändern', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();
    await fireEvent.press(follow());
    mockMap.getCamera.mockResolvedValue({ heading: 45, pitch: 0, center: { latitude: 50, longitude: 7 }, altitude: 1000 });
    await act(async () => mockMapProps.onRegionChangeComplete());
    await fireEvent.press(screen.getByRole('button', { name: 'Karte gedreht, tippen für Norden' }));
    expect(lastCamera()).toEqual([{ heading: 0 }, { duration: expect.any(Number) }]);
    expect(screen.getByRole('button', { name: 'Mir folgen' })).toBeTruthy();
    expect(await AsyncStorage.getItem(ORIENTATION_STORAGE_KEY)).toBeNull();
  });

  it('blendet den nativen Kompass aus', async () => {
    setConvoy({ ...START });
    await render(ui());
    await settle();
    expect(mockMapProps.showsCompass).toBe(false);
  });
});
