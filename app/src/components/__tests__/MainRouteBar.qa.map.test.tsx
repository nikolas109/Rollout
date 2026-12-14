// QA-Integrationstests für MainRouteBar auf der Live-Karte (AK 1–4, 6–18, Grenzwerte & Rennbedingungen)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { formatClock, STALE_AFTER_MS } from '@/domain/format';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
import type { useConvoy } from '@/hooks/useConvoy';
import { dark, light } from '@/lib/theme';
import { ThemeProvider } from '@/lib/themeContext';
import type { ConvoyStatus, LivePosition, Member, RouteResult, Waypoint } from '@/lib/types';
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
const LINE: LatLng[] = [0, 5000, 10_000].map((m) => ({ lat: 50 + degLat(m), lng: 7 }));
const along = (m: number) => pointAlongPolyline(LINE, m);
const NOW = Date.parse('2026-12-14T13:00:00Z');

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

function makeMember(userId: string, name: string, paused = false): Member {
  return {
    convoy_id: 'c-qa',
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

let qaConvoyCounter = 0;

type QaSetup = {
  convoyId?: string;
  status?: ConvoyStatus;
  own?: LatLng | null;
  paused?: boolean;
  keepOwnPositionWhenPaused?: boolean;
  waypoints?: Waypoint[];
  routeUpdatedAt?: string | null;
  routeLine?: LatLng[];
  routeDistanceM?: number | null;
  routeDurationS?: number | null;
  members?: Member[];
  others?: LivePosition[];
  demo?: boolean;
};

function setConvoy(setup: QaSetup = {}) {
  const {
    convoyId = `qa-c${++qaConvoyCounter}`,
    status = 'active',
    own = along(5000),
    paused = false,
    keepOwnPositionWhenPaused = false,
    waypoints = WAYPOINTS,
    routeUpdatedAt = '2026-12-14T10:00:00Z',
    routeLine = LINE,
    routeDistanceM = 10_000,
    routeDurationS = 1200,
    members = [makeMember('me', 'Jonas', paused), makeMember('anna', 'Anna'), makeMember('ben', 'Ben'), makeMember('clara', 'Clara')],
    others = [{ userId: 'anna', lat: along(5000).lat + degLat(120), lng: 7, heading: null, speed: null, lastSeen: Date.now() }],
    demo = false,
  } = setup;
  const positions: Record<string, LivePosition> = Object.fromEntries(others.map((p) => [p.userId, p]));
  const hasOwn = own && (!paused || keepOwnPositionWhenPaused);
  if (hasOwn) positions.me = { userId: 'me', ...own, heading: null, speed: null, lastSeen: Date.now() };
  mockRouteLine = routeLine;
  mockConvoy = {
    convoyId,
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: convoyId,
        name: 'QA-Tour',
        status,
        route_geometry: routeLine.length ? { type: 'LineString', coordinates: routeLine.map((p) => [p.lng, p.lat]) } : null,
        route_distance_m: routeDistanceM,
        route_duration_s: routeDurationS,
        route_updated_at: routeUpdatedAt,
        created_by: 'me',
        created_at: '2026-12-14T10:00:00Z',
        started_at: status === 'planned' ? null : '2026-12-14T10:00:00Z',
        ended_at: status === 'ended' ? '2026-12-14T12:00:00Z' : null,
      },
      members,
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
    myMember: members.find((m) => m.user_id === 'me') ?? members[0],
    membersById: Object.fromEntries(members.map((m) => [m.user_id, m])),
    positions,
    ownPosition: hasOwn ? { ...own, heading: null, speed: null } : null,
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
  const view = await render(ui());
  await settle();
  return view;
}
const bar = () => screen.getByTestId('main-route-bar');
const queryBar = () => screen.queryByTestId('main-route-bar');
const flat = (style: unknown) => StyleSheet.flatten(style as never) ?? {};

beforeEach(async () => {
  mockSystemScheme = 'light';
  calc.mockReset();
  calc.mockImplementation(async () => ORS);
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('QA AK 1 & 2: Sichtbarkeits-Grenzwerte, Layout, kein DebugTag', () => {
  test('beendete Fahrt (status: ended) blendet Leiste aus und ruft calculateRoute nicht auf', async () => {
    setConvoy({ status: 'ended' });
    await renderMap();
    expect(queryBar()).toBeNull();
    expect(calc).not.toHaveBeenCalled();
  });

  test('geplante Fahrt (status: planned) ruft calculateRoute nicht auf', async () => {
    setConvoy({ status: 'planned' });
    await renderMap();
    expect(queryBar()).toBeNull();
    expect(calc).not.toHaveBeenCalled();
  });

  test('pausierte Freigabe blendet Leiste aus, auch wenn noch eine eigene Position vorliegt', async () => {
    setConvoy({ paused: true, keepOwnPositionWhenPaused: true });
    await renderMap();
    expect(queryBar()).toBeNull();
  });

  test('Demo-Modus ohne eigene Position blendet Leiste aus', async () => {
    setConvoy({ demo: true, own: null });
    await renderMap();
    expect(queryBar()).toBeNull();
  });

  test('AK 2: Leiste ist nicht absolut positioniert (verdeckt keine Buttons) und enthält keinen DebugTag', async () => {
    setConvoy();
    await renderMap();
    const style = flat(bar().props.style);
    expect(style.position).not.toBe('absolute');
    expect(within(bar()).queryByText(/debug/i)).toBeNull();
  });
});

describe('QA AK 3 & 6: Darstellung ohne ETA (route_distance_m 0/null, route_duration_s null)', () => {
  test.each([
    { routeDistanceM: 0, routeDurationS: 1200 },
    { routeDistanceM: null, routeDurationS: 1200 },
    { routeDistanceM: 10_000, routeDurationS: null },
  ])('keine ETA bei %p: kein Fehler, kein „Ankunft“, Restdistanz und Fahrzeugabstand bleiben', async (cfg) => {
    setConvoy(cfg);
    await renderMap();
    expect(within(bar()).getByText('In 300 m: Rechts abbiegen')).toBeTruthy();
    expect(within(bar()).getByText('5,0 km bis zum Ziel')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).getByText('Nächstes Fahrzeug 120 m')).toBeTruthy();
  });

  test('AK 3: „Nächstes Fahrzeug“ ist kleiner dargestellt als Abbiegehinweis und Restdistanz', async () => {
    setConvoy();
    await renderMap();
    const hintSize = flat(within(bar()).getByText('In 300 m: Rechts abbiegen').props.style).fontSize as number;
    const detailSize = flat(within(bar()).getByText(/bis zum Ziel/).props.style).fontSize as number;
    const smallSize = flat(within(bar()).getByText('Nächstes Fahrzeug 120 m').props.style).fontSize as number;
    expect(smallSize).toBeLessThan(detailSize);
    expect(smallSize).toBeLessThan(hintSize);
  });
});

describe('QA AK 7: Nächstes Fahrzeug (Grenze 15 s, paused, ohne Position, >= 3 Fahrzeuge)', () => {
  test('>= 3 andere Fahrzeuge (ohne Position, veraltet, pausiert, aktiv): nur aktives frisches Fahrzeug zählt', async () => {
    jest.useFakeTimers({ now: NOW });
    const me = along(5000);
    setConvoy({
      own: me,
      members: [
        makeMember('me', 'Jonas', false),
        makeMember('anna', 'Anna', false), // veraltet (15 s + 1 ms)
        makeMember('ben', 'Ben', true), // sharing_paused = true
        makeMember('clara', 'Clara', false), // keine Position in positions
        makeMember('david', 'David', false), // frisch, 350 m
        makeMember('eva', 'Eva', false), // frisch, 700 m
      ],
      others: [
        { userId: 'anna', lat: me.lat + degLat(60), lng: 7, heading: null, speed: null, lastSeen: NOW - STALE_AFTER_MS - 1 },
        { userId: 'ben', lat: me.lat + degLat(80), lng: 7, heading: null, speed: null, lastSeen: NOW },
        { userId: 'david', lat: me.lat + degLat(350), lng: 7, heading: null, speed: null, lastSeen: NOW - STALE_AFTER_MS },
        { userId: 'eva', lat: me.lat + degLat(700), lng: 7, heading: null, speed: null, lastSeen: NOW },
      ],
    });
    await renderMap();
    expect(within(bar()).getByText('Nächstes Fahrzeug 350 m')).toBeTruthy();
  });

  test('genau 15 s alt zählt noch; bei 15 s + 1 ms ausgeblendet wenn kein weiteres Fahrzeug da ist', async () => {
    jest.useFakeTimers({ now: NOW });
    const me = along(5000);
    const convoyId = setConvoy({
      own: me,
      others: [{ userId: 'anna', lat: me.lat + degLat(180), lng: 7, heading: null, speed: null, lastSeen: NOW - STALE_AFTER_MS }],
    });
    const view = await renderMap();
    expect(within(bar()).getByText('Nächstes Fahrzeug 180 m')).toBeTruthy();

    setConvoy({
      convoyId,
      own: me,
      others: [{ userId: 'anna', lat: me.lat + degLat(180), lng: 7, heading: null, speed: null, lastSeen: NOW - STALE_AFTER_MS - 1 }],
    });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).queryByText(/Nächstes Fahrzeug/)).toBeNull();
  });

  test('nur pausierte Fahrzeuge → Angabe „Nächstes Fahrzeug“ ausgeblendet', async () => {
    const me = along(5000);
    setConvoy({
      own: me,
      members: [makeMember('me', 'Jonas', false), makeMember('anna', 'Anna', true)],
      others: [{ userId: 'anna', lat: me.lat + degLat(90), lng: 7, heading: null, speed: null, lastSeen: Date.now() }],
    });
    await renderMap();
    expect(within(bar()).queryByText(/Nächstes Fahrzeug/)).toBeNull();
  });
});

describe('QA AK 9 & 10: Schlüssel, Sitzungsspeicher und Rennbedingungen', () => {
  test('Rennbedingung: altes Promise löst NACH neuem Promise auf → keine alten Hinweise', async () => {
    let resolveV1: (r: RouteResult) => void = () => undefined;
    let resolveV2: (r: RouteResult) => void = () => undefined;
    calc
      .mockImplementationOnce(() => new Promise<RouteResult>((r) => (resolveV1 = r)))
      .mockImplementationOnce(() => new Promise<RouteResult>((r) => (resolveV2 = r)));

    const convoyId = setConvoy({ routeUpdatedAt: '2026-12-14T10:00:00Z' });
    const view = await renderMap();
    expect(calc).toHaveBeenCalledTimes(1);
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();

    // Routenänderung bevor v1 aufgelöst wurde
    setConvoy({ convoyId, routeUpdatedAt: '2026-12-14T10:05:00Z' });
    await view.rerender(ui());
    await settle();
    expect(calc).toHaveBeenCalledTimes(2);
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();

    // v2 löst zuerst auf
    await act(async () => {
      resolveV2({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Neuer Hinweis V2' }] });
    });
    expect(within(bar()).getByText('In 300 m: Neuer Hinweis V2')).toBeTruthy();

    // Altes Promise v1 löst verspätet auf -> darf V2 nicht überschreiben
    await act(async () => {
      resolveV1({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Alter Hinweis V1' }] });
    });
    expect(within(bar()).getByText('In 300 m: Neuer Hinweis V2')).toBeTruthy();
    expect(within(bar()).queryByText(/Alter Hinweis V1/)).toBeNull();
  });

  test('Rennbedingung: altes Promise löst auf, während neues Promise noch offen ist → bleibt „Der Hauptroute folgen“', async () => {
    let resolveV1: (r: RouteResult) => void = () => undefined;
    let resolveV2: (r: RouteResult) => void = () => undefined;
    calc
      .mockImplementationOnce(() => new Promise<RouteResult>((r) => (resolveV1 = r)))
      .mockImplementationOnce(() => new Promise<RouteResult>((r) => (resolveV2 = r)));

    const convoyId = setConvoy({ routeUpdatedAt: '2026-12-14T10:00:00Z' });
    const view = await renderMap();

    setConvoy({ convoyId, routeUpdatedAt: '2026-12-14T10:05:00Z' });
    await view.rerender(ui());
    await settle();

    // Altes Promise v1 löst auf, während v2 noch aussteht
    await act(async () => {
      resolveV1({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Alter Hinweis V1' }] });
    });
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(within(bar()).queryByText(/Alter Hinweis V1/)).toBeNull();

    // Aufräumen
    await act(async () => {
      resolveV2({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Neuer Hinweis V2' }] });
    });
    expect(within(bar()).getByText('In 300 m: Neuer Hinweis V2')).toBeTruthy();
  });

  test('AK 10: Fahrtwechsel (andere Kolonnen-ID) löscht sofort alte Hinweise', async () => {
    const convoyA = setConvoy();
    const view = await renderMap();
    expect(within(bar()).getByText('In 300 m: Rechts abbiegen')).toBeTruthy();

    let resolveB: (r: RouteResult) => void = () => undefined;
    calc.mockImplementationOnce(() => new Promise<RouteResult>((r) => (resolveB = r)));
    setConvoy({ convoyId: `${convoyA}-other` });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(within(bar()).queryByText(/Rechts abbiegen/)).toBeNull();

    await act(async () => {
      resolveB({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Links auf B9' }] });
    });
    expect(within(bar()).getByText('In 300 m: Links auf B9')).toBeTruthy();
  });

  test('AK 9: geänderte Wegpunkt-Koordinaten bei gleichem route_updated_at lösen genau 1 weiteren Aufruf aus', async () => {
    const convoyId = setConvoy({ routeUpdatedAt: '2026-12-14T10:00:00Z' });
    const view = await renderMap();
    expect(calc).toHaveBeenCalledTimes(1);

    const shiftedDest = along(9500);
    setConvoy({
      convoyId,
      routeUpdatedAt: '2026-12-14T10:00:00Z',
      waypoints: [WAYPOINTS[0], { type: 'destination', label: 'Ziel', ...shiftedDest }],
    });
    await view.rerender(ui());
    await settle();
    expect(calc).toHaveBeenCalledTimes(2);
  });
});

describe('QA AK 11 & 12: Wegpunkt-Grenzfälle und Luftlinien-Fallback von calculateRoute', () => {
  test('AK 11: 0 Wegpunkte bei vorhandener Geometrie → kein calculateRoute-Aufruf, „Der Hauptroute folgen“', async () => {
    setConvoy({ waypoints: [] });
    await renderMap();
    expect(calc).not.toHaveBeenCalled();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
  });

  test('AK 12: approximate: true auch mit nicht-leeren steps → „Der Hauptroute folgen“, Restdistanz/ETA aus gespeicherter Route, kein erneuter Aufruf', async () => {
    jest.useFakeTimers({ now: NOW });
    // Fallback liefert abweichende Werte & Dummy-Step -> müssen ignoriert werden
    calc.mockImplementation(async () => ({
      ...ORS,
      distance_m: 99_999,
      duration_s: 9999,
      steps: STEPS,
      approximate: true,
    }));
    const convoyId = setConvoy({ routeDistanceM: 10_000, routeDurationS: 1200, own: along(5000) });
    const view = await renderMap();
    const expectedArrival = formatClock(NOW + 600_000);
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(within(bar()).queryByText(/Rechts abbiegen/)).toBeNull();
    expect(within(bar()).getByText(`5,0 km bis zum Ziel · Ankunft ${expectedArrival}`)).toBeTruthy();

    // Nach Positionsänderung und Zeitfortschritt kein erneuter Aufruf
    setConvoy({ convoyId, routeDistanceM: 10_000, routeDurationS: 1200, own: along(6000) });
    await view.rerender(ui());
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(calc).toHaveBeenCalledTimes(1);
  });
});

describe('QA AK 14: Abseits der Route knapp unter und knapp über 1 km auf der Karte', () => {
  test('990 m neben der Route → noch auf der Route (Hinweis + ETA); 1010 m → „Abseits der Route“ ohne ETA, Fahrzeugabstand bleibt', async () => {
    const base = along(5000);
    const under1km = { lat: base.lat, lng: base.lng + degLng(990, base.lat) };
    const over1km = { lat: base.lat, lng: base.lng + degLng(1010, base.lat) };

    const convoyId = setConvoy({
      own: under1km,
      others: [{ userId: 'anna', lat: under1km.lat + degLat(150), lng: under1km.lng, heading: null, speed: null, lastSeen: Date.now() }],
    });
    const view = await renderMap();
    expect(within(bar()).getByText('In 300 m: Rechts abbiegen')).toBeTruthy();
    expect(within(bar()).getByText(/Ankunft/)).toBeTruthy();
    expect(within(bar()).getByText('Nächstes Fahrzeug 150 m')).toBeTruthy();

    setConvoy({
      convoyId,
      own: over1km,
      others: [{ userId: 'anna', lat: over1km.lat + degLat(150), lng: over1km.lng, heading: null, speed: null, lastSeen: Date.now() }],
    });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).queryByText(/Rechts abbiegen/)).toBeNull();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).getByText('Nächstes Fahrzeug 150 m')).toBeTruthy();
  });
});

describe('QA AK 16, 17, 18: Theme-Farben in allen Zuständen, Umbruch und Screenreader-Sätze', () => {
  test.each([
    ['light', light],
    ['dark', dark],
  ] as const)('%s: alle Farben (border, small, warning bei offRoute) stammen aus dem Theme', async (scheme, palette) => {
    mockSystemScheme = scheme;
    const base = along(5000);
    const off = { lat: base.lat, lng: base.lng + degLng(1500, base.lat) };
    setConvoy({
      own: off,
      others: [{ userId: 'anna', lat: off.lat + degLat(200), lng: off.lng, heading: null, speed: null, lastSeen: Date.now() }],
    });
    await renderMap();
    expect(flat(bar().props.style).backgroundColor).toBe(palette.surface);
    expect(flat(bar().props.style).borderColor).toBe(palette.border);
    expect(flat(within(bar()).getByText('Abseits der Route').props.style).color).toBe(palette.warning);
    expect(flat(within(bar()).getByText('Nächstes Fahrzeug 200 m').props.style).color).toBe(palette.textMuted);
  });

  test('AK 17: lange Hinweise werden nicht abgeschnitten und erlauben Schrift-Skalierung', async () => {
    const longInstruction = 'Im Kreisverkehr die dritte Ausfahrt Richtung Industriegebiet Südwest nehmen und sofort links einordnen';
    calc.mockImplementation(async () => ({
      ...ORS,
      steps: [{ ...STEPS[1], instruction: longInstruction }],
    }));
    setConvoy();
    await renderMap();
    const hint = within(bar()).getByText(`In 300 m: ${longInstruction}`);
    expect(hint.props.numberOfLines).toBeUndefined();
    expect(hint.props.allowFontScaling).not.toBe(false);
  });

  test('AK 18: accessibilityLabel bildet für alle Zustände ganze Sätze ohne doppelte Punkte', () => {
    const arrival = new Date(2026, 11, 14, 14, 35).getTime();

    expect(
      mainRouteBarLabel({
        state: { kind: 'route', next: { instruction: 'Rechts abbiegen.', distanceM: 300 }, remainingM: 5000, remainingS: 600 },
        arrivalAt: arrival,
        nearestM: null,
      }),
    ).toBe('Nächster Hinweis in 300 Metern: Rechts abbiegen. Noch 5,0 Kilometer bis zum Ziel, Ankunft 14:35.');

    expect(
      mainRouteBarLabel({
        state: { kind: 'route', next: null, remainingM: 5000, remainingS: null },
        arrivalAt: null,
        nearestM: null,
      }),
    ).toBe('Der Hauptroute folgen. Noch 5,0 Kilometer bis zum Ziel.');

    expect(
      mainRouteBarLabel({
        state: { kind: 'airline', remainingM: 5000, remainingS: 360 },
        arrivalAt: arrival,
        nearestM: 250,
      }),
    ).toBe('Noch 5,0 Kilometer bis zum Ziel (Luftlinie), Ankunft 14:35. Nächstes Fahrzeug 250 Meter entfernt.');

    expect(
      mainRouteBarLabel({
        state: { kind: 'offRoute' },
        arrivalAt: null,
        nearestM: 120,
      }),
    ).toBe('Abseits der Route. Nächstes Fahrzeug 120 Meter entfernt.');

    expect(
      mainRouteBarLabel({
        state: { kind: 'noRoute' },
        arrivalAt: null,
        nearestM: null,
      }),
    ).toBe('Keine Hauptroute festgelegt.');
  });
});
