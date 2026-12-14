// Runde 2: Leiste auf der Live-Karte – Zielentfernung abseits der Route (Befund 2), Rundkurs (Befund 3)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
import type { useConvoy } from '@/hooks/useConvoy';
import { ThemeProvider } from '@/lib/themeContext';
import type { LivePosition, Member, RouteResult, Waypoint } from '@/lib/types';
import { calculateRoute } from '@/services/routingService';
import { mainRouteBarLabel } from '../MainRouteBar';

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
/** Gerade 10-km-Route nach Norden */
const LINE: LatLng[] = [0, 5000, 10_000].map((m) => ({ lat: 50 + degLat(m), lng: 7 }));
const along = (m: number) => pointAlongPolyline(LINE, m);
const STEPS: RouteStep[] = [
  { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [LINE[0].lng, LINE[0].lat] },
  { instruction: 'Rechts abbiegen', distance_m: 0, duration_s: 0, location: [along(5300).lng, along(5300).lat] },
];
const ORS: RouteResult = {
  geometry: { type: 'LineString', coordinates: LINE.map((p) => [p.lng, p.lat]) },
  distance_m: 10_000,
  duration_s: 1200,
  steps: STEPS,
  approximate: false,
};
const WAYPOINTS: Waypoint[] = [
  { type: 'meetup', label: 'Start', ...LINE[0] },
  { type: 'destination', label: 'Ziel', ...LINE[2] },
];

function member(userId: string, name: string, paused = false): Member {
  return {
    convoy_id: 'c1',
    user_id: userId,
    role: userId === 'me' ? 'owner' : 'member',
    vehicle_tag: null,
    sharing_paused: paused,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-12-14T10:00:00Z',
    profile: { id: userId, display_name: name, vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

let convoyCounter = 0;

type Setup = {
  convoyId?: string;
  status?: 'active' | 'planned';
  own?: LatLng | null;
  paused?: boolean;
  waypoints?: Waypoint[];
  routeUpdatedAt?: string | null;
  routeLine?: LatLng[];
  routeDistanceM?: number | null;
  others?: LivePosition[];
  demo?: boolean;
};

/** Eigene Kolonnen-ID je Test, damit der Sitzungsspeicher der Hinweise nicht zwischen Tests wirkt */
function setConvoy(setup: Setup = {}) {
  const {
    convoyId = `c${++convoyCounter}`,
    status = 'active',
    own = along(5000),
    paused = false,
    waypoints = WAYPOINTS,
    routeUpdatedAt = '2026-12-14T10:00:00Z',
    routeLine = LINE,
    routeDistanceM = 10_000,
    others = [{ userId: 'anna', lat: along(5000).lat + degLat(120), lng: 7, heading: null, speed: null, lastSeen: Date.now() }],
    demo = false,
  } = setup;
  const list = [member('me', 'Jonas', paused), member('anna', 'Anna'), member('ben', 'Ben')];
  const positions: Record<string, LivePosition> = Object.fromEntries(others.map((p) => [p.userId, p]));
  if (own && !paused) positions.me = { userId: 'me', ...own, heading: null, speed: null, lastSeen: Date.now() };
  mockRouteLine = routeLine;
  mockConvoy = {
    convoyId,
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: convoyId,
        name: 'Rheintour',
        status,
        route_geometry: routeLine.length ? { type: 'LineString', coordinates: routeLine.map((p) => [p.lng, p.lat]) } : null,
        route_distance_m: routeDistanceM,
        route_duration_s: 1200,
        route_updated_at: routeUpdatedAt,
        created_by: 'me',
        created_at: '2026-12-14T10:00:00Z',
        started_at: status === 'active' ? '2026-12-14T10:00:00Z' : null,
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
    ownPosition: own && !paused ? { ...own, heading: null, speed: null } : null,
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
  return convoyId;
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
  calc.mockImplementation(async () => ORS);
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Befund 2: abseits der Route bleibt die Entfernung zum Ziel', () => {
  test('„Abseits der Route“ ohne Hinweis und ETA, mit Zielentfernung und Fahrzeugabstand; Satz für Screenreader', async () => {
    const off = { lat: along(4000).lat, lng: 7 + degLng(1500, along(4000).lat) };
    setConvoy({ own: off, others: [{ userId: 'anna', lat: off.lat + degLat(200), lng: off.lng, heading: null, speed: null, lastSeen: Date.now() }] });
    await renderMap();
    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).getByText('6,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).queryByText(/^In /)).toBeNull();
    expect(within(bar()).getByText('Nächstes Fahrzeug 200 m')).toBeTruthy();
    expect(bar().props.accessibilityLabel).toBe('Abseits der Route. Noch 6,0 Kilometer bis zum Ziel. Nächstes Fahrzeug 200 Meter entfernt.');
  });

  test('Label ohne Restdistanz bleibt wie bisher', () => {
    expect(mainRouteBarLabel({ state: { kind: 'offRoute' }, arrivalAt: null, nearestM: null })).toBe('Abseits der Route.');
  });
});

describe('Befund 3: Rundkurs (Treffpunkt = Ziel)', () => {
  const START: LatLng = { lat: 50, lng: 7 };
  const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });
  const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
  // 10-km-Rechteck im Uhrzeigersinn, das letzte Segment kommt von Osten zum Start zurück
  const LOOP: LatLng[] = [START, north(START, 2500), east(north(START, 2500), 2500), east(START, 2500), START];
  const noisyStart = east(north(START, 3), 4);

  test('am Treffpunkt mit GPS-Rauschen der volle Wert; nach der Runde 0', async () => {
    calc.mockImplementation(async () => ({ ...ORS, steps: [] }));
    const convoyId = setConvoy({
      own: noisyStart,
      routeLine: LOOP,
      routeDistanceM: 10_000,
      waypoints: [
        { type: 'meetup', label: 'Parkplatz', ...START },
        { type: 'destination', label: 'Parkplatz', ...START },
      ],
      others: [],
    });
    const view = await renderMap();
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel · Ankunft/)).toBeTruthy();

    for (const m of [2000, 4000, 6000, 8000, 9900]) {
      setConvoy({ convoyId, own: east(pointAlongPolyline(LOOP, m), 3), routeLine: LOOP, routeDistanceM: 10_000, others: [] });
      await view.rerender(ui());
      await settle();
    }
    expect(within(bar()).getByText(/^100 m bis zum Ziel/)).toBeTruthy();
    setConvoy({ convoyId, own: noisyStart, routeLine: LOOP, routeDistanceM: 10_000, others: [] });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();
  });
});
