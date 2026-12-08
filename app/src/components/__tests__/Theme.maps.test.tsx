// AK 19–22 und A5: Karten nach Sonnenstand bzw. Wahl, Elemente auf der Karte in der Kartenpalette
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, within } from '@testing-library/react-native';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import Lobby from '@/app/convoy/[id]/index';
import LiveMap from '@/app/convoy/[id]/map';
import type { LatLng } from '@/domain/geo';
import type { useConvoy } from '@/hooks/useConvoy';
import { MAP_SCHEME_CHECK_MS } from '@/hooks/useMapScheme';
import { DARK_MAP_STYLE } from '@/lib/mapStyle';
import { dark, light } from '@/lib/theme';
import { ThemeProvider } from '@/lib/themeContext';
import type { LivePosition, Member } from '@/lib/types';
import { MemberList } from '../MemberList';
import { RouteEditor } from '../RouteEditor';
import { TripWizard } from '../TripWizard';

let mockSystemScheme: 'light' | 'dark' = 'light';
let mockConvoy: ReturnType<typeof useConvoy>;
let mockRouteLine: LatLng[] = [];
let mockMapMounts = 0;

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockSystemScheme }));
jest.mock('expo-status-bar', () => {
  const { Text } = jest.requireActual('react-native');
  return { StatusBar: ({ style }: { style: string }) => <Text testID="status-bar">{style}</Text> };
});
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
  const { forwardRef, useEffect, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const MapView = forwardRef(({ children, userInterfaceStyle, customMapStyle }: { children?: unknown; userInterfaceStyle?: string; customMapStyle?: unknown }, ref: unknown) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), fitToCoordinates: jest.fn() }));
    useEffect(() => {
      mockMapMounts++;
    }, []);
    return (
      <View testID="map" userInterfaceStyle={userInterfaceStyle} customMapStyle={customMapStyle}>
        {children}
      </View>
    );
  });
  const Polyline = ({ strokeColor }: { strokeColor: string }) => <View testID="polyline" strokeColor={strokeColor} />;
  const Marker = ({ children }: { children?: unknown }) => <View>{children}</View>;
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
  fetchInviteCode: jest.fn(async () => 'K7X2QP'),
}));
jest.mock('@/services/routingService', () => ({
  calculateRoute: jest.fn(async () => ({ geometry: { type: 'LineString', coordinates: [] }, distance_m: 0, duration_s: 0, steps: [], approximate: true })),
  openInMapsApp: jest.fn(),
  searchPlaces: jest.fn(async () => []),
}));
jest.mock('@/services/locationService', () => ({ getCurrentPosition: jest.fn(async () => null) }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('expo-linking', () => ({ createURL: (path: string) => `exp://test/--/${path}` }));

const STORAGE_KEY = 'convoyconnect.colorScheme';
const COLOGNE = { lat: 50.94, lng: 6.96 };
/** Sonnenuntergang Köln am 21.06.2026 laut NOAA: 19:50 UTC (siehe domain/__tests__/sun.test.ts) */
const BEFORE_SUNSET = Date.parse('2026-06-21T19:44:00Z');
const NIGHT = Date.parse('2026-06-21T22:00:00Z');
const NOON = Date.parse('2026-06-21T11:30:00Z');
const MINUTE = 60_000;

const flat = (style: unknown) => StyleSheet.flatten(style as never) ?? {};
const settle = () => act(async () => {});
const map = () => screen.getByTestId('map').props;
const mainRouteColor = () => screen.getAllByTestId('polyline')[0].props.strokeColor;

function member(userId: string, name: string, role: 'owner' | 'member'): Member {
  return {
    convoy_id: 'c1',
    user_id: userId,
    role,
    vehicle_tag: null,
    sharing_paused: false,
    quick_status: null,
    quick_status_at: null,
    joined_at: '2026-06-21T10:00:00Z',
    profile: { id: userId, display_name: name, vehicle_model: null, vehicle_color: '#2563EB' },
  };
}

function setConvoy({ status = 'active', own = true }: { status?: 'active' | 'planned'; own?: boolean } = {}) {
  const now = Date.now();
  const list = [member('me', 'Jonas', 'owner'), member('anna', 'Anna', 'member')];
  const positions: Record<string, LivePosition> = {
    me: { userId: 'me', ...COLOGNE, heading: null, speed: null, lastSeen: now },
    // Signal seit 5 Minuten verloren
    anna: { userId: 'anna', lat: 50.93, lng: 6.95, heading: null, speed: null, lastSeen: now - 5 * MINUTE },
  };
  mockRouteLine = [
    { lat: 50.9, lng: 6.9 },
    { lat: 50.98, lng: 7.02 },
  ];
  mockConvoy = {
    convoyId: 'c1',
    loading: false,
    error: null,
    bundle: {
      convoy: {
        id: 'c1',
        name: 'Rheintour',
        status,
        route_geometry: null,
        route_distance_m: null,
        route_duration_s: null,
        route_updated_at: null,
        created_by: 'me',
        created_at: '2026-06-21T10:00:00Z',
        started_at: status === 'active' ? '2026-06-21T10:00:00Z' : null,
        ended_at: null,
      },
      members: list,
      permissions: {},
      waypoints: [{ type: 'destination', label: 'Bonn', lat: 50.73, lng: 7.1 }],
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
    ownPosition: own ? { ...COLOGNE, heading: null, speed: null } : null,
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

async function renderThemed(ui: React.ReactElement, preference?: 'light' | 'dark') {
  if (preference) await AsyncStorage.setItem(STORAGE_KEY, preference);
  await render(<ThemeProvider>{ui}</ThemeProvider>);
  await settle();
}

beforeEach(async () => {
  mockSystemScheme = 'light';
  mockMapMounts = 0;
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('AK 19: Live-Karte wechselt nach Sonnenuntergang ohne Neuaufbau', () => {
  test('„system“: nach Sonnenuntergang und ≥ 60 s dunkel, Panel bleibt im App-Theme, Route in dunkler Palette', async () => {
    jest.useFakeTimers({ now: BEFORE_SUNSET });
    setConvoy();
    await renderThemed(<LiveMap />);
    const panel = () => screen.getByText(/Du teilst deinen Standort/).parent!;

    expect(map().userInterfaceStyle).toBe('light');
    expect(map().customMapStyle).toBeUndefined(); // iOS: Stil nur über userInterfaceStyle
    expect(mainRouteColor()).toBe(light.mainRoute);
    expect(flat(panel().props.style).backgroundColor).toBe(light.surface);
    expect(screen.getByTestId('status-bar').props.children).toBe('dark');

    // 1 min: noch vor dem Untergang (19:45) – bleibt hell
    await act(async () => {
      jest.advanceTimersByTime(MAP_SCHEME_CHECK_MS);
    });
    expect(map().userInterfaceStyle).toBe('light');

    // über den Untergang (19:50) hinaus
    await act(async () => {
      jest.advanceTimersByTime(11 * MINUTE);
    });
    expect(map().userInterfaceStyle).toBe('dark');
    expect(mainRouteColor()).toBe(dark.mainRoute);
    expect(flat(panel().props.style).backgroundColor).toBe(light.surface);
    expect(flat(screen.getByRole('button', { name: 'Route zur Gruppe' }).props.style).backgroundColor).toBe(light.primary);
    // A5: Statusleiste nach Kartenmodus
    expect(screen.getByTestId('status-bar').props.children).toBe('light');
    expect(mockMapMounts).toBe(1);
  });

  test('Android: customMapStyle = DARK_MAP_STYLE nach dem Untergang, davor kein eigener Stil', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.useFakeTimers({ now: BEFORE_SUNSET });
    setConvoy();
    await renderThemed(<LiveMap />);
    expect(map().customMapStyle).toEqual([]);
    await act(async () => {
      jest.advanceTimersByTime(12 * MINUTE);
    });
    expect(map().userInterfaceStyle).toBe('dark');
    expect(map().customMapStyle).toBe(DARK_MAP_STYLE);
    expect(mockMapMounts).toBe(1);
  });

  test('Systemmodus dunkel ändert den Kartenmodus bei „system“ nicht (Sonnenstand entscheidet)', async () => {
    mockSystemScheme = 'dark';
    jest.useFakeTimers({ now: NOON });
    setConvoy();
    await renderThemed(<LiveMap />);
    expect(map().userInterfaceStyle).toBe('light');
    expect(flat(screen.getByText(/Du teilst deinen Standort/).parent!.props.style).backgroundColor).toBe(dark.surface);
  });

  test('ohne eigene Position: Mittelpunkt von Route, Wegpunkten und Positionen', async () => {
    jest.useFakeTimers({ now: NIGHT });
    setConvoy({ own: false });
    await renderThemed(<LiveMap />);
    expect(map().userInterfaceStyle).toBe('dark');
  });
});

describe('AK 21: AppState „active“ berechnet sofort neu', () => {
  test('ohne Zeitgeber-Tick wechselt die Karte beim Zurückkehren in den Vordergrund', async () => {
    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: string) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    jest.useFakeTimers({ now: BEFORE_SUNSET });
    setConvoy();
    await renderThemed(<LiveMap />);
    expect(map().userInterfaceStyle).toBe('light');
    expect(listeners.length).toBeGreaterThan(0);

    // App war im Hintergrund, inzwischen ist es nach Sonnenuntergang (kein Tick des 60-s-Zeitgebers)
    jest.setSystemTime(BEFORE_SUNSET + 20 * MINUTE);
    await act(async () => listeners.forEach((l) => l('background')));
    expect(map().userInterfaceStyle).toBe('light');
    await act(async () => listeners.forEach((l) => l('active')));
    expect(map().userInterfaceStyle).toBe('dark');
  });
});

describe('Wahl „Hell“/„Dunkel“ hat Vorrang vor dem Sonnenstand (F7)', () => {
  test('„Dunkel“ macht die Live-Karte tagsüber dunkel, „Hell“ nachts hell', async () => {
    jest.useFakeTimers({ now: NOON });
    setConvoy();
    await renderThemed(<LiveMap />, 'dark');
    expect(map().userInterfaceStyle).toBe('dark');
    expect(mainRouteColor()).toBe(dark.mainRoute);
    screen.unmount();

    await AsyncStorage.clear();
    jest.setSystemTime(NIGHT);
    await renderThemed(<LiveMap />, 'light');
    expect(map().userInterfaceStyle).toBe('light');
    expect(mainRouteColor()).toBe(light.mainRoute);
  });
});

describe('AK 20: Lobby-Vorschau, RouteEditor und TripWizard', () => {
  const waypoints = [
    { type: 'meetup' as const, label: 'Köln', lat: 50.94, lng: 6.96 },
    { type: 'destination' as const, label: 'Bonn', lat: 50.73, lng: 7.1 },
  ];
  const cases: [string, () => React.ReactElement][] = [
    ['Lobby', () => <Lobby />],
    ['RouteEditor', () => <RouteEditor initial={waypoints} submitLabel="Speichern" onSubmit={async () => {}} />],
    ['TripWizard', () => <TripWizard mode="convoy" submitLabel="Erstellen" onSubmit={async () => 'c1'} onFinish={() => {}} />],
  ];

  test.each(cases)('%s: Wahl „Dunkel“ tagsüber → dunkle Karte', async (_name, ui) => {
    jest.useFakeTimers({ now: NOON });
    setConvoy({ status: 'planned' });
    await renderThemed(ui(), 'dark');
    expect(map().userInterfaceStyle).toBe('dark');
  });

  test.each(cases)('%s: Wahl „Hell“ nachts → helle Karte ohne customMapStyle', async (_name, ui) => {
    jest.useFakeTimers({ now: NIGHT });
    setConvoy({ status: 'planned' });
    await renderThemed(ui(), 'light');
    expect(map().userInterfaceStyle).toBe('light');
    expect(map().customMapStyle).toBeUndefined();
  });

  test.each(cases)('%s auf Android: dunkel mit DARK_MAP_STYLE, hell ohne Stilregeln', async (_name, ui) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.useFakeTimers({ now: NOON });
    setConvoy({ status: 'planned' });
    await renderThemed(ui(), 'dark');
    expect(map().customMapStyle).toBe(DARK_MAP_STYLE);
    screen.unmount();
    await AsyncStorage.clear();
    await renderThemed(ui(), 'light');
    expect(map().customMapStyle).toEqual([]);
  });

  test.each(cases)('%s: „System“ nachts dunkel (Sonnenstand)', async (_name, ui) => {
    jest.useFakeTimers({ now: NIGHT });
    setConvoy({ status: 'planned' });
    await renderThemed(ui());
    expect(map().userInterfaceStyle).toBe('dark');
  });
});

describe('AK 22: Elemente auf der Karte nutzen die Kartenpalette', () => {
  test('App-Theme hell, Kartenmodus dunkel: stale-Label dunkel, Avatar in MemberList hell', async () => {
    jest.useFakeTimers({ now: NIGHT });
    setConvoy();
    const { bundle, positions } = mockConvoy;
    await renderThemed(
      <>
        <LiveMap />
        <View testID="list">
          <MemberList
            convoyId="c1"
            members={bundle!.members}
            permissions={{}}
            myId="me"
            myContext={{ role: 'owner', permissions: [] }}
            positions={positions}
            now={Date.now()}
            showLiveStatus
          />
        </View>
      </>,
    );
    expect(map().userInterfaceStyle).toBe('dark');

    // Marker-Label „vor 5 min“ auf der Karte: surface/text der dunklen Palette
    const staleLabel = within(screen.getByTestId('map')).getByText('vor 5 min');
    expect(flat(staleLabel.props.style)).toMatchObject({ backgroundColor: dark.surface, color: dark.text });

    // Avatare auf der Karte: stale-Fläche und „ICH“-Rand aus der dunklen Palette
    const mapAvatars = within(screen.getByTestId('map')).getAllByTestId('vehicle-avatar').map((a) => flat(a.props.style));
    expect(mapAvatars).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: dark.stale }),
        expect.objectContaining({ borderColor: dark.selectionRing }),
      ]),
    );

    // Zugleich in der Liste: stale der hellen Palette
    const listAvatars = within(screen.getByTestId('list')).getAllByTestId('vehicle-avatar').map((a) => flat(a.props.style));
    expect(listAvatars).toEqual(expect.arrayContaining([expect.objectContaining({ backgroundColor: light.stale })]));
    expect(listAvatars.some((a) => a.backgroundColor === dark.stale)).toBe(false);

    // Polylines in der dunklen Palette, Panel im hellen App-Theme
    expect(mainRouteColor()).toBe(dark.mainRoute);
    expect(flat(screen.getByText(/Du teilst deinen Standort/).parent!.props.style).backgroundColor).toBe(light.surface);
  });
});
