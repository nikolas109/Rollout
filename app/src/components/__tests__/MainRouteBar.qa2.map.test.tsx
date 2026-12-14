// QA Runde 2: Integrationstests auf der Live-Karte für AK 14 neu und Rundkurs (5 km raus und zurück)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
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

const START: LatLng = { lat: 50, lng: 7 };
const LINE: LatLng[] = [0, 5000, 10_000].map((m) => north(START, m));
const along = (m: number) => pointAlongPolyline(LINE, m);
const STEPS: RouteStep[] = [
  { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [LINE[0].lng, LINE[0].lat] },
  { instruction: 'Rechts abbiegen', distance_m: 0, duration_s: 0, location: [along(6000).lng, along(6000).lat] },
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

function member(userId: string, name: string): Member {
  return {
    convoy_id: 'c-qa2',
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

let counter = 0;

type Setup = {
  convoyId?: string;
  own?: LatLng;
  routeLine?: LatLng[];
  routeDistanceM?: number | null;
  waypoints?: Waypoint[];
  others?: LivePosition[];
};

function setConvoy(setup: Setup = {}) {
  const {
    convoyId = `qa2-c${++counter}`,
    own = along(4000),
    routeLine = LINE,
    routeDistanceM = 10_000,
    waypoints = WAYPOINTS,
    others = [],
  } = setup;
  const list = [member('me', 'Jonas'), member('anna', 'Anna')];
  const positions: Record<string, LivePosition> = Object.fromEntries(others.map((p) => [p.userId, p]));
  positions.me = { userId: 'me', ...own, heading: null, speed: null, lastSeen: Date.now() };
  mockRouteLine = routeLine;
  mockConvoy = {
    convoyId,
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: convoyId,
        name: 'QA2-Tour',
        status: 'active',
        route_geometry: routeLine.length ? { type: 'LineString', coordinates: routeLine.map((p) => [p.lng, p.lat]) } : null,
        route_distance_m: routeDistanceM,
        route_duration_s: 1200,
        route_updated_at: '2026-12-14T10:00:00Z',
        created_by: 'me',
        created_at: '2026-12-14T10:00:00Z',
        started_at: '2026-12-14T10:00:00Z',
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

describe('QA Runde 2 – AK 14 neu: Abseits der Route (> 1 km)', () => {
  test('zeigt „Abseits der Route“, Entfernung zum Ziel und Fahrzeugabstand, aber weder Hinweis noch ETA', async () => {
    const offPos = east(along(4000), 1200);
    setConvoy({
      own: offPos,
      others: [{ userId: 'anna', ...north(offPos, 180), heading: null, speed: null, lastSeen: Date.now() }],
    });
    await renderMap();

    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).getByText('6,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).getByText('Nächstes Fahrzeug 180 m')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).queryByText(/^In /)).toBeNull();
    expect(within(bar()).queryByText('Der Hauptroute folgen')).toBeNull();

    const label: string = bar().props.accessibilityLabel;
    expect(label).toContain('Abseits der Route.');
    expect(label).toContain('Noch 6,0 Kilometer bis zum Ziel.');
    expect(label).toContain('Nächstes Fahrzeug 180 Meter entfernt.');
    expect(label).not.toContain('Ankunft');
  });

  test('abseits ohne anderes Fahrzeug: zeigt Zielentfernung, blendet Fahrzeugabstand aus', async () => {
    const offPos = east(along(4000), 1050);
    setConvoy({ own: offPos, others: [] });
    await renderMap();

    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).getByText('6,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).queryByText(/^In /)).toBeNull();
    expect(within(bar()).queryByText(/Nächstes Fahrzeug/)).toBeNull();
  });

  test('abseits bei route_distance_m = null: Entfernung zum Ziel wird aus Geometrie angezeigt', async () => {
    const offPos = east(along(4000), 1300);
    setConvoy({ own: offPos, routeDistanceM: null, others: [] });
    await renderMap();

    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).getByText('6,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
  });

  test('Übergang auf Route (950 m) → abseits (1050 m) → zurück auf Route (50 m) schaltet korrekt um', async () => {
    const onPos = east(along(4000), 950);
    const other: LivePosition = { userId: 'anna', ...north(onPos, 250), heading: null, speed: null, lastSeen: Date.now() };
    const convoyId = setConvoy({ own: onPos, others: [other] });
    const view = await renderMap();

    // Knapp unter 1 km: reguläre Ansicht mit Hinweis + ETA
    expect(within(bar()).getByText(/Rechts abbiegen/)).toBeTruthy();
    expect(within(bar()).getByText(/6,0 km bis zum Ziel · Ankunft/)).toBeTruthy();

    // Knapp über 1 km: Abseits der Route mit Zielentfernung, ohne Hinweis/ETA, Fahrzeugabstand bleibt
    const offPos = east(along(4000), 1050);
    setConvoy({ convoyId, own: offPos, others: [{ ...other, ...north(offPos, 250) }] });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).getByText('6,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).queryByText(/Rechts abbiegen/)).toBeNull();
    expect(within(bar()).getByText('Nächstes Fahrzeug 250 m')).toBeTruthy();

    // Zurück auf die Route: Hinweis + ETA wieder da
    const backPos = east(along(4000), 50);
    setConvoy({ convoyId, own: backPos, others: [{ ...other, ...north(backPos, 250) }] });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/Rechts abbiegen/)).toBeTruthy();
    expect(within(bar()).getByText(/6,0 km bis zum Ziel · Ankunft/)).toBeTruthy();
  });
});

describe('QA Runde 2 – Rundkurs (5 km raus und zurück) auf der Live-Karte', () => {
  const TURN = north(START, 5000);
  const OUT_AND_BACK: LatLng[] = [START, north(START, 2500), TURN, north(START, 2500), START];
  const LOOP_STEPS: RouteStep[] = [
    { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
    { instruction: 'Am Wendepunkt umkehren', distance_m: 0, duration_s: 0, location: [TURN.lng, TURN.lat] },
    { instruction: 'Ziel erreichen', distance_m: 0, duration_s: 0, location: [START.lng, START.lat] },
  ];

  test('Start mit GPS-Rauschen zeigt volle Distanz und Hinfahrt-Hinweis; nach Rückkehr 0 m', async () => {
    calc.mockImplementation(async () => ({
      geometry: { type: 'LineString', coordinates: OUT_AND_BACK.map((p) => [p.lng, p.lat]) },
      distance_m: 10_000,
      duration_s: 1200,
      steps: LOOP_STEPS,
      approximate: false,
    }));

    const noisyStart = east(north(START, 4), 5);
    const convoyId = setConvoy({
      own: noisyStart,
      routeLine: OUT_AND_BACK,
      routeDistanceM: 10_000,
      waypoints: [
        { type: 'meetup', label: 'Start', ...START },
        { type: 'destination', label: 'Start', ...START },
      ],
    });
    const view = await renderMap();

    expect(within(bar()).getByText(/Am Wendepunkt umkehren/)).toBeTruthy();
    expect(within(bar()).getByText(/^10(,0)? km bis zum Ziel · Ankunft/)).toBeTruthy();

    // Fahrt raus bis 5 km und zurück zum Start
    for (const m of [2000, 5000, 7500, 9500]) {
      setConvoy({ convoyId, own: east(pointAlongPolyline(OUT_AND_BACK, m), 3), routeLine: OUT_AND_BACK, routeDistanceM: 10_000 });
      await view.rerender(ui());
      await settle();
    }
    expect(within(bar()).getByText(/Ziel erreichen/)).toBeTruthy();

    setConvoy({ convoyId, own: START, routeLine: OUT_AND_BACK, routeDistanceM: 10_000 });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^0 m bis zum Ziel/)).toBeTruthy();
  });
});
