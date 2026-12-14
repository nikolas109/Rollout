// QA Runde 3 (Integration): Neuladen & Unmount auf Rundkurs, Fahrtwechsel (started_at), Kolonnenwechsel, route_updated_at
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { useConvoy } from '@/hooks/useConvoy';
import { ThemeProvider } from '@/lib/themeContext';
import type { LivePosition, Member, RouteResult, Waypoint } from '@/lib/types';
import { calculateRoute } from '@/services/routingService';

let mockSystemScheme: 'light' | 'dark' = 'light';
let mockConvoy: ReturnType<typeof useConvoy>;
let mockRouteLine: LatLng[] = [];

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockSystemScheme }));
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
  const { Pressable, View } = jest.requireActual('react-native');
  const MapView = forwardRef(({ children }: { children?: unknown }, ref: unknown) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), fitToCoordinates: jest.fn() }));
    return <View testID="map">{children}</View>;
  });
  const Polyline = () => <View testID="polyline" />;
  const Marker = ({ children, onPress, accessibilityLabel }: { children?: unknown; onPress?: (e: unknown) => void; accessibilityLabel?: string }) => (
    <Pressable accessibilityLabel={accessibilityLabel} onPress={() => onPress?.({ stopPropagation: () => undefined })}>
      {children}
    </Pressable>
  );
  return { __esModule: true, default: MapView, Marker, Polyline };
});
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy }));
jest.mock('@/hooks/useConvoyAnalysis', () => ({
  useRouteLine: () => mockRouteLine,
  useConvoyAnalysis: () => ({ now: Date.now(), ordered: [], gapStates: {}, routeLine: mockRouteLine }),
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
  convoyApi: { setSharingPaused: jest.fn(), setQuickStatus: jest.fn(), end: jest.fn(), start: jest.fn() },
}));
jest.mock('@/services/routingService', () => ({ calculateRoute: jest.fn(), openInMapsApp: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const calc = calculateRoute as jest.MockedFunction<typeof calculateRoute>;

const degLat = (m: number) => (m / EARTH_RADIUS_M) * (180 / Math.PI);
const degLng = (m: number, lat: number) => degLat(m) / Math.cos((lat * Math.PI) / 180);
const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });

function makeLoop(start: LatLng): { loop: LatLng[]; waypoints: Waypoint[] } {
  const loop: LatLng[] = [
    start,
    north(start, 2500),
    east(north(start, 2500), 2500),
    east(start, 2500),
    start,
  ];
  const waypoints: Waypoint[] = [
    { type: 'meetup', label: 'Treffpunkt', ...start },
    { type: 'destination', label: 'Treffpunkt', ...start },
  ];
  return { loop, waypoints };
}

function member(convoyId: string, userId: string, name: string): Member {
  return {
    convoy_id: convoyId,
    user_id: userId,
    role: userId === 'me' ? 'owner' : 'member',
    vehicle_tag: null,
    sharing_paused: false,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-12-14T10:00:00Z',
    profile: { id: userId, display_name: name, vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

type Setup = {
  convoyId: string;
  own: LatLng;
  routeLine: LatLng[];
  waypoints: Waypoint[];
  routeDistanceM?: number;
  routeUpdatedAt?: string | null;
  startedAt?: string;
};

function setConvoy({
  convoyId,
  own,
  routeLine,
  waypoints,
  routeDistanceM = 10_000,
  routeUpdatedAt = '2026-12-14T10:00:00Z',
  startedAt = '2026-12-14T10:00:00Z',
}: Setup) {
  const list = [member(convoyId, 'me', 'Jonas'), member(convoyId, 'anna', 'Anna')];
  const positions: Record<string, LivePosition> = {
    me: { userId: 'me', ...own, heading: null, speed: null, lastSeen: Date.now() },
  };
  mockRouteLine = routeLine;
  mockConvoy = {
    convoyId,
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: convoyId,
        name: 'Rundtour',
        status: 'active',
        route_geometry: { type: 'LineString', coordinates: routeLine.map((p) => [p.lng, p.lat]) },
        route_distance_m: routeDistanceM,
        route_duration_s: 1200,
        route_updated_at: routeUpdatedAt,
        created_by: 'me',
        created_at: '2026-12-14T09:00:00Z',
        started_at: startedAt,
        ended_at: null,
      },
      members: list,
      permissions: {},
      waypoints,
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
    positions,
    ownPosition: { ...own, heading: null, speed: null },
    locationProblem: null,
    connection: 'online',
    demo: { mode: null, start: jest.fn(), stop: jest.fn(), setMode: jest.fn() },
    removed: false,
    banner: null,
    dismissBanner: jest.fn(),
    showBanner: jest.fn(),
    expectExit: jest.fn(),
    reload: jest.fn(async () => true),
  } as ReturnType<typeof useConvoy>;
}

const settle = () => act(async () => {});
const ui = () => (
  <ThemeProvider>
    <LiveMap />
  </ThemeProvider>
);
async function renderMap() {
  const result = await render(ui());
  await settle();
  return result;
}
const bar = () => screen.getByTestId('main-route-bar');

beforeEach(async () => {
  mockSystemScheme = 'light';
  calc.mockReset();
  calc.mockImplementation(
    async (): Promise<RouteResult> => ({
      geometry: { type: 'LineString', coordinates: [] },
      distance_m: 10_000,
      duration_s: 1200,
      steps: [],
      approximate: true,
    }),
  );
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('QA Runde 3 (Integration): Fortschritt bei Neuladen, Unmount, Fahrtwechsel, Kolonnenwechsel und route_updated_at', () => {
  test('5. Neuladen mit gleicher Geometrie als neuem Objekt kurz vor Ziel (< 100 m) und Unmount + erneutes Rendern behält Fortschritt', async () => {
    const start: LatLng = { lat: 51.2, lng: 8.2 };
    const { loop, waypoints } = makeLoop(start);
    const cloneLoop = () => loop.map((p) => ({ ...p }));
    const convoyId = 'qa3-reload-loop';

    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints });
    const view = await renderMap();
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel/)).toBeTruthy();

    // Entlang des Rundkurses bis kurz vor das Ziel (9950 m -> Restdistanz 50 m < 100 m)
    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      setConvoy({ convoyId, own: pointAlongPolyline(loop, m), routeLine: cloneLoop(), waypoints });
      await view.rerender(ui());
      await settle();
    }

    const nearEnd = pointAlongPolyline(loop, 9950);
    const beforeReload = within(bar()).getByText(/^(\d+) m bis zum Ziel/).props.children as string;
    const beforeMeters = Number(beforeReload.match(/^(\d+) m/)?.[1]);
    expect(beforeMeters).toBeLessThan(100);

    // Neuladen der Kolonne mit gleicher Geometrie als neuem Array/Objekten
    setConvoy({ convoyId, own: nearEnd, routeLine: cloneLoop(), waypoints });
    await view.rerender(ui());
    await settle();
    const afterReload = within(bar()).getByText(/^(\d+) m bis zum Ziel/).props.children as string;
    const afterReloadMeters = Number(afterReload.match(/^(\d+) m/)?.[1]);
    expect(afterReloadMeters).toBeLessThan(100);

    // Unmount + erneutes Rendern der Karte -> Fortschritt bleibt erhalten (< 100 m)
    await view.unmount();
    setConvoy({ convoyId, own: nearEnd, routeLine: cloneLoop(), waypoints });
    await renderMap();
    const afterRemount = within(bar()).getByText(/^(\d+) m bis zum Ziel/).props.children as string;
    const afterRemountMeters = Number(afterRemount.match(/^(\d+) m/)?.[1]);
    expect(afterRemountMeters).toBeLessThan(100);
  });

  test('6a. AK 5 & AK 10: Fahrtwechsel in gleicher Kolonne (neues started_at, gleiches route_updated_at & Geometrie) beginnt wieder mit voller Restdistanz (≈ 10 km), nicht 0 m', async () => {
    const start: LatLng = { lat: 51.4, lng: 8.4 };
    const { loop, waypoints } = makeLoop(start);
    const cloneLoop = () => loop.map((p) => ({ ...p }));
    const convoyId = 'qa3-trip-change';
    const routeUpdatedAt = '2026-12-14T09:00:00Z';

    // Fahrt 1 bis ans Ziel fahren (Restdistanz 0 m)
    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints, routeUpdatedAt, startedAt: '2026-12-14T10:00:00Z' });
    const view = await renderMap();
    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      setConvoy({ convoyId, own: pointAlongPolyline(loop, m), routeLine: cloneLoop(), waypoints, routeUpdatedAt, startedAt: '2026-12-14T10:00:00Z' });
      await view.rerender(ui());
      await settle();
    }
    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints, routeUpdatedAt, startedAt: '2026-12-14T10:00:00Z' });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    // Karte unmounten, Fahrtwechsel: gleiche Kolonne, gleiche Geometrie & Wegpunkte, neues started_at, route_updated_at unverändert
    await view.unmount();
    const noisyMeetup = east(north(start, 3), 4);
    setConvoy({
      convoyId,
      own: noisyMeetup,
      routeLine: cloneLoop(),
      waypoints,
      routeUpdatedAt,
      startedAt: '2026-12-14T12:00:00Z',
    });
    await renderMap();

    // Erwartet volle Restdistanz (≈ 10 km), NICHT 0 m
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel/)).toBeTruthy();
  });

  test('6b. AK 5 & AK 10: Andere Kolonne (andere convoy-ID) mit identischer Geometrie beginnt am Treffpunkt mit voller Restdistanz (≈ 10 km), nicht 0 m', async () => {
    const start: LatLng = { lat: 51.6, lng: 8.6 };
    const { loop, waypoints } = makeLoop(start);
    const cloneLoop = () => loop.map((p) => ({ ...p }));

    // Kolonne A bis ans Ziel fahren (Restdistanz 0 m)
    setConvoy({ convoyId: 'qa3-convoy-a', own: start, routeLine: cloneLoop(), waypoints });
    const view = await renderMap();
    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      setConvoy({ convoyId: 'qa3-convoy-a', own: pointAlongPolyline(loop, m), routeLine: cloneLoop(), waypoints });
      await view.rerender(ui());
      await settle();
    }
    setConvoy({ convoyId: 'qa3-convoy-a', own: start, routeLine: cloneLoop(), waypoints });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    // Karte unmounten, andere Kolonne B mit identischer Geometrie am Treffpunkt (mit GPS-Rauschen) öffnen
    await view.unmount();
    const noisyMeetup = east(north(start, 3), 4);
    setConvoy({ convoyId: 'qa3-convoy-b', own: noisyMeetup, routeLine: cloneLoop(), waypoints });
    await renderMap();

    // Erwartet volle Restdistanz (≈ 10 km), NICHT 0 m
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel/)).toBeTruthy();
  });

  test('7. Rundkurs mit geändertem route_updated_at aber gleicher Geometrie: am Treffpunkt volle Restdistanz (≈ 10 km)', async () => {
    const start: LatLng = { lat: 51.8, lng: 8.8 };
    const { loop, waypoints } = makeLoop(start);
    const cloneLoop = () => loop.map((p) => ({ ...p }));
    const convoyId = 'qa3-route-updated';

    // Bis ans Ziel fahren (Restdistanz 0 m)
    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints, routeUpdatedAt: '2026-12-14T10:00:00Z' });
    const view = await renderMap();
    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      setConvoy({ convoyId, own: pointAlongPolyline(loop, m), routeLine: cloneLoop(), waypoints, routeUpdatedAt: '2026-12-14T10:00:00Z' });
      await view.rerender(ui());
      await settle();
    }
    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints, routeUpdatedAt: '2026-12-14T10:00:00Z' });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    // route_updated_at geändert bei gleicher Geometrie, Position wieder am Treffpunkt mit GPS-Rauschen
    const noisyMeetup = east(north(start, 3), 4);
    setConvoy({ convoyId, own: noisyMeetup, routeLine: cloneLoop(), waypoints, routeUpdatedAt: '2026-12-14T11:30:00Z' });
    await view.rerender(ui());
    await settle();

    // Erwartet volle Restdistanz (≈ 10 km), NICHT 0 m
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel/)).toBeTruthy();
  });
});
