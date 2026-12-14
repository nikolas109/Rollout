// Runde 3: Fortschritt und vorbereitete Route hängen am Inhalt der Geometrie, nicht am Objekt (Befund B)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
import type { useConvoy } from '@/hooks/useConvoy';
import { ThemeProvider } from '@/lib/themeContext';
import type { LivePosition, Member, RouteResult, Waypoint } from '@/lib/types';
import { calculateRoute } from '@/services/routingService';
import * as mainRoute from '@/domain/mainRoute';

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

describe('Befund B: Neuladen der Kolonne und erneutes Öffnen der Karte', () => {
  // Eigener Rundkurs (Treffpunkt = Ziel), damit der Sitzungsspeicher anderer Tests nicht greift
  const START: LatLng = { lat: 50.5, lng: 7.5 };
  const east = (p: LatLng, m: number): LatLng => ({ lat: p.lat, lng: p.lng + degLng(m, p.lat) });
  const north = (p: LatLng, m: number): LatLng => ({ lat: p.lat + degLat(m), lng: p.lng });
  const LOOP: LatLng[] = [START, north(START, 2500), east(north(START, 2500), 2500), east(START, 2500), START];
  const WAYPOINTS_LOOP: Waypoint[] = [
    { type: 'meetup', label: 'Parkplatz', ...START },
    { type: 'destination', label: 'Parkplatz', ...START },
  ];
  /** Jedes Neuladen liefert die Geometrie als neues Array mit neuen Punkt-Objekten */
  const reloadedLoop = () => LOOP.map((p) => ({ ...p }));

  test('am Ziel bleibt 0 m trotz Neuladen; keine erneute Vorbereitung, auch nicht nach erneutem Öffnen', async () => {
    const prepare = jest.spyOn(mainRoute, 'prepareMainRoute');
    calc.mockImplementation(async () => ({ ...ORS, steps: [], approximate: true }));
    const at = (own: LatLng) =>
      setConvoy({ convoyId, own, routeLine: reloadedLoop(), routeDistanceM: 10_000, waypoints: WAYPOINTS_LOOP, others: [] });
    const convoyId = setConvoy({ own: START, routeLine: reloadedLoop(), routeDistanceM: 10_000, waypoints: WAYPOINTS_LOOP, others: [] });
    const view = await renderMap();
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel/)).toBeTruthy();

    for (const m of [2000, 4000, 6000, 8000, 9950]) {
      at(east(pointAlongPolyline(LOOP, m), 3));
      await view.rerender(ui());
      await settle();
    }
    const noisyStart = east(north(START, 3), 4);
    at(noisyStart);
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    // Neuladen (z. B. Schnellstatus eines Mitglieds): neues Array gleichen Inhalts
    at(noisyStart);
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    // Karte schließen und wieder öffnen
    await view.unmount();
    at(noisyStart);
    await renderMap();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();

    expect(prepare).toHaveBeenCalledTimes(1);
    prepare.mockRestore();
  });

  test('echte Routenänderung (anderer Inhalt) beginnt von vorn', async () => {
    calc.mockImplementation(async () => ({ ...ORS, steps: [], approximate: true }));
    const changed = LOOP.map((p, i) => (i === 2 ? east(p, 100) : { ...p }));
    setConvoy({ own: east(north(START, 3), 4), routeLine: changed, routeDistanceM: 10_200, waypoints: WAYPOINTS_LOOP, others: [] });
    await renderMap();
    expect(within(bar()).getByText(/^10 km bis zum Ziel/)).toBeTruthy();
  });
});
