// QA Runde 4 (Integration): Hin- und Rückweg bei Fahrtwechsel, Neuladen mit neuen Geometrie-/Wegpunkt-Objekten, started_at = null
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

function makeOutAndBack(start: LatLng): { line: LatLng[]; waypoints: Waypoint[] } {
  const out = [0, 1000, 2000, 3000, 4000, 5000].map((m) => north(start, m));
  const back = [4000, 3000, 2000, 1000, 0].map((m) => north(start, m));
  const line = [...out, ...back];
  const waypoints: Waypoint[] = [
    { type: 'meetup', label: 'Treffpunkt', ...start },
    { type: 'stop', label: 'Wendepunkt', ...north(start, 5000) },
    { type: 'destination', label: 'Treffpunkt', ...start },
  ];
  return { line, waypoints };
}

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
  startedAt?: string | null;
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

/** Parst die angezeigte Restdistanz aus „X,Y km bis zum Ziel …“ oder „X m bis zum Ziel …“ in Meter */
function readDisplayedRemainingM(): number {
  const text = within(bar()).getByText(/bis zum Ziel/).props.children as string;
  const kmMatch = text.match(/^(\d+(?:,\d+)?)\s*km bis zum Ziel/);
  if (kmMatch) return Math.round(Number(kmMatch[1].replace(',', '.')) * 1000);
  const mMatch = text.match(/^(\d+)\s*m bis zum Ziel/);
  if (mMatch) return Number(mMatch[1]);
  throw new Error(`Unerwartetes Distanzformat: ${text}`);
}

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

describe('QA Runde 4 (Integration): progressScope und useMainRouteLocation', () => {
  test('1. Hin- und Rückweg (5 km raus, gleiche Straße zurück): neue Fahrt (neues started_at) zählt auf dem Hinweg in 250-m-Schritten monoton von 10 km herunter', async () => {
    const start: LatLng = { lat: 51.1, lng: 8.1 };
    const { line, waypoints } = makeOutAndBack(start);
    const cloneLine = () => line.map((p) => ({ ...p }));
    const cloneWaypoints = () => waypoints.map((w) => ({ ...w }));
    const convoyId = 'qa4-out-and-back';
    const routeUpdatedAt = '2026-12-14T09:00:00Z';

    // Fahrt 1 bis zum Ziel (10 km) fahren
    setConvoy({
      convoyId,
      own: start,
      routeLine: cloneLine(),
      waypoints: cloneWaypoints(),
      routeUpdatedAt,
      startedAt: '2026-12-14T10:00:00Z',
    });
    const view1 = await renderMap();
    expect(readDisplayedRemainingM()).toBe(10_000);

    for (const m of [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 9950, 10_000]) {
      setConvoy({
        convoyId,
        own: pointAlongPolyline(line, m),
        routeLine: cloneLine(),
        waypoints: cloneWaypoints(),
        routeUpdatedAt,
        startedAt: '2026-12-14T10:00:00Z',
      });
      await view1.rerender(ui());
      await settle();
    }
    expect(readDisplayedRemainingM()).toBe(0);

    // Karte unmounten
    await view1.unmount();

    // Neue Fahrt: neues started_at, sonst alles gleich
    const trip2StartedAt = '2026-12-14T12:00:00Z';
    setConvoy({
      convoyId,
      own: start,
      routeLine: cloneLine(),
      waypoints: cloneWaypoints(),
      routeUpdatedAt,
      startedAt: trip2StartedAt,
    });
    const view2 = await renderMap();

    let previousDisplayed = readDisplayedRemainingM();
    expect(Math.abs(previousDisplayed - 10_000)).toBeLessThanOrEqual(100);

    // Fahrt in 250-m-Schritten auf dem Hinweg bis 4 km
    for (let progressM = 250; progressM <= 4000; progressM += 250) {
      setConvoy({
        convoyId,
        own: north(start, progressM),
        routeLine: cloneLine(),
        waypoints: cloneWaypoints(),
        routeUpdatedAt,
        startedAt: trip2StartedAt,
      });
      await view2.rerender(ui());
      await settle();

      const displayed = readDisplayedRemainingM();
      const expected = 10_000 - progressM;
      expect(Math.abs(displayed - expected)).toBeLessThanOrEqual(100);
      expect(displayed).toBeLessThan(previousDisplayed);
      previousDisplayed = displayed;
    }
  });

  test('2. Gleiche Fahrt (started_at gleich), Neuladen mit neuen Objekten für Geometrie UND Wegpunkte (gleicher Inhalt) kurz vor Ziel eines Rundkurses -> weiterhin < 100 m', async () => {
    const start: LatLng = { lat: 51.3, lng: 8.3 };
    const { loop, waypoints } = makeLoop(start);
    const cloneLoop = () => loop.map((p) => ({ ...p }));
    const cloneWaypoints = () => waypoints.map((w) => ({ ...w }));
    const convoyId = 'qa4-reload-same-trip';
    const startedAt = '2026-12-14T10:00:00Z';

    setConvoy({ convoyId, own: start, routeLine: cloneLoop(), waypoints: cloneWaypoints(), startedAt });
    const view = await renderMap();
    expect(readDisplayedRemainingM()).toBe(10_000);

    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      setConvoy({
        convoyId,
        own: pointAlongPolyline(loop, m),
        routeLine: cloneLoop(),
        waypoints: cloneWaypoints(),
        startedAt,
      });
      await view.rerender(ui());
      await settle();
    }

    const nearEnd = pointAlongPolyline(loop, 9950);
    expect(readDisplayedRemainingM()).toBeLessThan(100);

    // Neuladen der Kolonne: neue Arrays/Objekte für Geometrie UND Wegpunkte, gleicher Inhalt, gleiches started_at
    setConvoy({
      convoyId,
      own: nearEnd,
      routeLine: cloneLoop(),
      waypoints: cloneWaypoints(),
      startedAt,
    });
    await view.rerender(ui());
    await settle();

    expect(readDisplayedRemainingM()).toBeLessThan(100);
  });

  test('3. started_at = null bei aktiver Fahrt (Altdaten): kein Fehler, Leiste sichtbar', async () => {
    const start: LatLng = { lat: 51.5, lng: 8.5 };
    const { loop, waypoints } = makeLoop(start);
    const convoyId = 'qa4-null-started-at';

    setConvoy({
      convoyId,
      own: start,
      routeLine: loop.map((p) => ({ ...p })),
      waypoints: waypoints.map((w) => ({ ...w })),
      startedAt: null,
    });
    const view = await renderMap();

    expect(bar()).toBeTruthy();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(readDisplayedRemainingM()).toBe(10_000);

    // Auch Positions-Update bei started_at = null läuft fehlerfrei
    setConvoy({
      convoyId,
      own: pointAlongPolyline(loop, 2500),
      routeLine: loop.map((p) => ({ ...p })),
      waypoints: waypoints.map((w) => ({ ...w })),
      startedAt: null,
    });
    await view.rerender(ui());
    await settle();

    expect(bar()).toBeTruthy();
    expect(Math.abs(readDisplayedRemainingM() - 7500)).toBeLessThanOrEqual(100);
  });
});
