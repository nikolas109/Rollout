// Leiste zur Hauptroute auf der Live-Karte (Anforderung „Routenansage“, AK 1–4, 7–18)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { formatClock } from '@/domain/format';
import { EARTH_RADIUS_M, pointAlongPolyline, type LatLng } from '@/domain/geo';
import type { RouteStep } from '@/domain/navigation';
import type { useConvoy } from '@/hooks/useConvoy';
import { dark, light } from '@/lib/theme';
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

describe('AK 1: Sichtbarkeit', () => {
  test('sichtbar im normalen Fahrmodus', async () => {
    setConvoy();
    await renderMap();
    expect(bar()).toBeTruthy();
  });

  test('ohne eigene Position nicht gerendert', async () => {
    setConvoy({ own: null });
    await renderMap();
    expect(queryBar()).toBeNull();
  });

  test('bei pausierter Freigabe nicht gerendert', async () => {
    setConvoy({ paused: true });
    await renderMap();
    expect(screen.getByText(/Standortfreigabe pausiert/)).toBeTruthy();
    expect(queryBar()).toBeNull();
  });

  test('nicht bei geplanter Fahrt', async () => {
    setConvoy({ status: 'planned' });
    await renderMap();
    expect(queryBar()).toBeNull();
  });

  test('ausgewähltes Fahrzeug und Einzel-Navigation blenden die Leiste aus', async () => {
    // Anna 400 m entfernt: unter 150 m endete die Navigation sofort („wieder bei Anna“)
    setConvoy({ others: [{ userId: 'anna', lat: along(5400).lat, lng: 7, heading: null, speed: null, lastSeen: Date.now() }] });
    await renderMap();
    await fireEvent.press(screen.getByLabelText('Anna'));
    await settle();
    expect(screen.getByText('Route zu Anna')).toBeTruthy();
    expect(queryBar()).toBeNull();

    await fireEvent.press(screen.getByLabelText('Route zu Anna'));
    await settle();
    expect(screen.getByText('Navigation beenden')).toBeTruthy();
    expect(queryBar()).toBeNull();

    await fireEvent.press(screen.getByText('Navigation beenden'));
    await settle();
    expect(bar()).toBeTruthy();
  });
});

describe('AK 2: Platzierung und Bedienung', () => {
  test('Reihenfolge Demo-Panel → Leiste → unteres Panel', async () => {
    setConvoy({ demo: true });
    await renderMap();
    const container = bar().parent!;
    type Node = NonNullable<ReturnType<typeof bar>['parent']>;
    const indexIn = (el: Node) => {
      let node: Node | null = el;
      while (node && node.parent !== container) node = node.parent;
      return node ? container.children.indexOf(node) : -1;
    };
    const demoIndex = indexIn(screen.getByLabelText('Demo-Modus aktiv'));
    const barIndex = indexIn(bar());
    const panelIndex = indexIn(screen.getByText(/Du teilst deinen Standort/));
    expect(demoIndex).toBeGreaterThanOrEqual(0);
    expect(demoIndex).toBeLessThan(barIndex);
    expect(panelIndex).toBe(barIndex + 1);
  });

  test('nicht antippbar: pointerEvents none, kein Pressable', async () => {
    setConvoy();
    await renderMap();
    expect(bar().props.pointerEvents).toBe('none');
    expect(within(bar()).queryAllByRole('button')).toHaveLength(0);
    // Pressable-Hosts tragen Responder-Handler; die Leiste und ihr Inhalt haben keine
    const nodes: ReturnType<typeof bar>[] = [bar()];
    for (let i = 0; i < nodes.length; i++) {
      expect(nodes[i].props.onResponderRelease).toBeUndefined();
      expect(nodes[i].props.onClick).toBeUndefined();
      nodes.push(...nodes[i].children.filter((c): c is ReturnType<typeof bar> => typeof c === 'object'));
    }
    expect(nodes.length).toBeGreaterThan(2);
  });
});

describe('AK 3, 18: Inhalt und Screenreader', () => {
  test('Hinweis, Entfernung, Ankunft und nächstes Fahrzeug', async () => {
    jest.useFakeTimers({ now: NOW });
    setConvoy();
    await renderMap();
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    const arrival = formatClock(NOW + 600_000);
    expect(within(bar()).getByText('In 300 m: Rechts abbiegen')).toBeTruthy();
    expect(within(bar()).getByText(`5,0 km bis zum Ziel · Ankunft ${arrival}`)).toBeTruthy();
    expect(within(bar()).getByText('Nächstes Fahrzeug 120 m')).toBeTruthy();
    expect(bar().props.accessibilityLabel).toBe(
      `Nächster Hinweis in 300 Metern: Rechts abbiegen. Noch 5,0 Kilometer bis zum Ziel, Ankunft ${arrival}. Nächstes Fahrzeug 120 Meter entfernt.`,
    );
  });

  test('Label als vollständiger Satz wie im Beispiel', () => {
    expect(
      mainRouteBarLabel({
        state: { kind: 'route', next: { instruction: 'Rechts abbiegen', distanceM: 300 }, remainingM: 12_000, remainingS: 600 },
        arrivalAt: new Date(2026, 11, 14, 14, 35).getTime(),
        nearestM: 120,
      }),
    ).toBe('Nächster Hinweis in 300 Metern: Rechts abbiegen. Noch 12 Kilometer bis zum Ziel, Ankunft 14:35. Nächstes Fahrzeug 120 Meter entfernt.');
  });

  test('AK 8: Panel-Text unverändert', async () => {
    setConvoy();
    await renderMap();
    expect(screen.getByText(/Du teilst deinen Standort mit 2 Personen/)).toBeTruthy();
  });
});

describe('AK 4, 12: „Der Hauptroute folgen“', () => {
  test('kein Hinweis mehr vor der Position', async () => {
    setConvoy({ own: along(9000) });
    await renderMap();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
  });

  test('Luftlinien-Fallback: folgen, Restdistanz aus gespeicherter Route, kein erneuter Aufruf', async () => {
    calc.mockImplementation(async () => ({ ...ORS, steps: [], approximate: true }));
    const convoyId = setConvoy();
    const view = await renderMap();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(within(bar()).getByText(/^5,0 km bis zum Ziel · Ankunft/)).toBeTruthy();
    setConvoy({ convoyId, own: along(6000) });
    await view.rerender(ui());
    await settle();
    expect(calc).toHaveBeenCalledTimes(1);
  });

  test('Fehler beim Routing: kein Absturz, kein neuer Versuch', async () => {
    calc.mockImplementation(async () => {
      throw new Error('offline');
    });
    const convoyId = setConvoy();
    const view = await renderMap();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    setConvoy({ convoyId, own: along(6000) });
    await view.rerender(ui());
    await settle();
    expect(calc).toHaveBeenCalledTimes(1);
  });
});

describe('AK 7: nächstes Fahrzeug', () => {
  test('veraltete und eigene Positionen zählen nicht; keins → Angabe ausgeblendet, Rest bleibt', async () => {
    const me = along(5000);
    setConvoy({
      others: [
        { userId: 'anna', lat: me.lat + degLat(80), lng: 7, heading: null, speed: null, lastSeen: Date.now() - 20_000 },
        { userId: 'ben', lat: me.lat, lng: me.lng + degLng(400, me.lat), heading: null, speed: null, lastSeen: Date.now() },
      ],
    });
    const view = await renderMap();
    expect(within(bar()).getByText('Nächstes Fahrzeug 400 m')).toBeTruthy();

    setConvoy({ others: [{ userId: 'anna', lat: me.lat, lng: 7, heading: null, speed: null, lastSeen: Date.now() - 20_000 }] });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).queryByText(/Nächstes Fahrzeug/)).toBeNull();
    expect(within(bar()).getByText(/bis zum Ziel/)).toBeTruthy();
  });
});

describe('AK 9, 10, 11: höchstens ein Aufruf je Routenversion', () => {
  test('mehrfaches Rendern, Positionswechsel, Sekundentakt, erneutes Öffnen → genau 1 Aufruf; neue Version → genau 1 weiterer', async () => {
    jest.useFakeTimers({ now: NOW });
    const convoyId = setConvoy();
    const view = await renderMap();
    expect(calc).toHaveBeenCalledTimes(1);
    expect(calc).toHaveBeenCalledWith([LINE[0], LINE[2]]);

    for (const m of [5100, 5200, 5300]) {
      setConvoy({ convoyId, own: along(m) });
      await view.rerender(ui());
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
    }
    // Karte schließen und erneut öffnen
    await view.unmount();
    setConvoy({ convoyId });
    const reopened = await renderMap();
    expect(calc).toHaveBeenCalledTimes(1);

    setConvoy({ convoyId, routeUpdatedAt: '2026-12-14T11:00:00Z' });
    await reopened.rerender(ui());
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(calc).toHaveBeenCalledTimes(2);
  });

  test('AK 10: neue Routenversion → sofort keine alten Hinweise, bis das neue Ergebnis da ist', async () => {
    const convoyId = setConvoy();
    const view = await renderMap();
    expect(within(bar()).getByText('In 300 m: Rechts abbiegen')).toBeTruthy();

    let resolve: (r: RouteResult) => void = () => undefined;
    calc.mockImplementation(() => new Promise<RouteResult>((r) => (resolve = r)));
    const newDestination = along(8000);
    setConvoy({
      convoyId,
      routeUpdatedAt: '2026-12-14T11:00:00Z',
      waypoints: [WAYPOINTS[0], { type: 'destination', label: 'Neu', ...newDestination }],
      routeLine: [LINE[0], newDestination],
      routeDistanceM: 8000,
    });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
    expect(within(bar()).getByText(/^3,0 km bis zum Ziel/)).toBeTruthy();

    await act(async () => resolve({ ...ORS, steps: [{ ...STEPS[1], instruction: 'Links abbiegen' }] }));
    expect(within(bar()).getByText('In 300 m: Links abbiegen')).toBeTruthy();
  });

  test('AK 11: weniger als 2 Wegpunkte oder kein Ziel → kein Aufruf', async () => {
    setConvoy({ waypoints: [WAYPOINTS[1]] });
    const view = await renderMap();
    setConvoy({ waypoints: [WAYPOINTS[0], { ...WAYPOINTS[1], type: 'stop' }] });
    await view.rerender(ui());
    await settle();
    expect(calc).not.toHaveBeenCalled();
    expect(within(bar()).getByText('Der Hauptroute folgen')).toBeTruthy();
  });
});

describe('AK 13, 14: Luftlinie, ohne Hauptroute, abseits', () => {
  test('keine Geometrie, aber Ziel → Luftlinie mit 50 km/h, kein Hinweis', async () => {
    jest.useFakeTimers({ now: NOW });
    setConvoy({ routeLine: [], own: along(5000) });
    await renderMap();
    // 5 km bei 50 km/h = 6 min
    expect(within(bar()).getByText(`5,0 km bis zum Ziel · Luftlinie · Ankunft ${formatClock(NOW + 360_000)}`)).toBeTruthy();
    expect(within(bar()).queryByText(/^In /)).toBeNull();
    expect(within(bar()).queryByText('Der Hauptroute folgen')).toBeNull();
  });

  test('weder Geometrie noch Ziel → ohne Hauptroute', async () => {
    setConvoy({ routeLine: [], waypoints: [] });
    await renderMap();
    expect(within(bar()).getByText('Keine Hauptroute festgelegt')).toBeTruthy();
    expect(calc).not.toHaveBeenCalled();
  });

  test('mehr als 1 km neben der Route → „Abseits der Route“, Fahrzeugabstand bleibt', async () => {
    const off = { lat: along(5000).lat, lng: 7 + degLng(1500, along(5000).lat) };
    setConvoy({ own: off, others: [{ userId: 'anna', lat: off.lat + degLat(200), lng: off.lng, heading: null, speed: null, lastSeen: Date.now() }] });
    await renderMap();
    expect(within(bar()).getByText('Abseits der Route')).toBeTruthy();
    expect(within(bar()).queryByText(/Ankunft/)).toBeNull();
    expect(within(bar()).queryByText(/^In /)).toBeNull();
    expect(within(bar()).getByText('Nächstes Fahrzeug 200 m')).toBeTruthy();
  });
});

describe('AK 15: Demo-Modus', () => {
  test('simulierte Position bewegt Restdistanz, bei Halt bleibt sie; keine weiteren Aufrufe', async () => {
    const convoyId = setConvoy({ demo: true, own: along(2000) });
    const view = await renderMap();
    expect(within(bar()).getByText(/^8,0 km bis zum Ziel/)).toBeTruthy();
    setConvoy({ convoyId, demo: true, own: along(4000) });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^6,0 km bis zum Ziel/)).toBeTruthy();
    setConvoy({ convoyId, demo: true, own: along(4000) });
    await view.rerender(ui());
    await settle();
    expect(within(bar()).getByText(/^6,0 km bis zum Ziel/)).toBeTruthy();
    expect(calc).toHaveBeenCalledTimes(1);
  });
});

describe('AK 16, 17: Farben und Umbruch', () => {
  test.each([
    ['light', light],
    ['dark', dark],
  ] as const)('%s: Hinweis in navRoute wie das Navigationsfeld, Text aus dem Theme', async (scheme, palette) => {
    mockSystemScheme = scheme;
    setConvoy();
    await renderMap();
    const hint = within(bar()).getByText('In 300 m: Rechts abbiegen');
    expect(flat(hint.props.style).color).toBe(palette.navRoute);
    expect(flat(bar().props.style).backgroundColor).toBe(palette.surface);
    expect(flat(within(bar()).getByText(/bis zum Ziel/).props.style).color).toBe(palette.text);
  });

  test('keine feste Höhe, kein Abschneiden', async () => {
    setConvoy();
    await renderMap();
    const style = flat(bar().props.style);
    expect(style.height).toBeUndefined();
    expect(style.maxHeight).toBeUndefined();
    for (const text of within(bar()).getAllByText(/./)) {
      expect(text.props.numberOfLines).toBeUndefined();
      expect(flat(text.props.style).height).toBeUndefined();
    }
  });
});
