// QA-Tests für die Folge-Kamera mit Kompass auf der Live-Karte (F1–F4, AK 1–13)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import LiveMap from '@/app/convoy/[id]/map';
import { MAX_FOLLOW_MS } from '@/domain/followCamera';
import type { LatLng } from '@/domain/geo';
import type { useConvoy } from '@/hooks/useConvoy';
import { ORIENTATION_STORAGE_KEY, ORIENTATION_TIMEOUT_MS } from '@/hooks/useMapOrientation';
import { ThemeProvider } from '@/lib/themeContext';
import type { Member } from '@/lib/types';

let mockConvoy: ReturnType<typeof useConvoy>;
const mockMap = {
  animateCamera: jest.fn(),
  getCamera: jest.fn(),
  fitToCoordinates: jest.fn(),
  animateToRegion: jest.fn(),
  coordinateForPoint: jest.fn(),
};
let mockMapRenders = 0;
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
    mockMapRenders += 1;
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

function setConvoy(
  own: (LatLng & { heading?: number | null; speed?: number | null }) | null,
  demo: false | 'follow' | 'hold' | 'catchUp' = false,
) {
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
    demo: { mode: demo || null, start: jest.fn(), stop: jest.fn(), setMode: jest.fn() },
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
const followBtn = () => screen.getByRole('button', { name: /Mir folgen|Folgen beenden/ });
const compassBtn = () => screen.getByRole('button', { name: /Karte .* ausgerichtet|Karte gedreht/ });

beforeEach(async () => {
  jest.clearAllMocks();
  mockMap.getCamera.mockResolvedValue({ heading: 0, pitch: 0, center: { latitude: 50, longitude: 7 }, altitude: 1000 });
  // Standardmäßig ohne gültigen Maßstab, bis ein Test ihn explizit setzt
  mockMap.coordinateForPoint.mockResolvedValue({ latitude: 50, longitude: 7 });
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('F1: Folge-Modus Start, Pause bei me === null und Demo-Intervall', () => {
  it('wartet beim Öffnen mit me === null und folgt automatisch ohne Tipp, sobald me eintrifft', async () => {
    setConvoy(null);
    const view = await render(ui());
    await settle();

    expect(mockMap.animateCamera).not.toHaveBeenCalled();
    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: false, disabled: true });

    // Tipp auf deaktivierten Button tut nichts
    await fireEvent.press(followBtn());
    expect(mockMap.animateCamera).not.toHaveBeenCalled();

    // Sobald me vorliegt, startet das Folgen automatisch ohne Tipp
    setConvoy({ ...START, heading: 120, speed: 10 });
    await view.rerender(ui());
    await settle();

    expect(mockMap.animateCamera).toHaveBeenCalledTimes(1);
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50, longitude: 7 }, heading: 120 });
    expect(followBtn().props.accessibilityLabel).toBe('Folgen beenden');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: true });
    expect(followBtn().props.accessibilityState.disabled).toBeFalsy();
  });

  it('startet nach manuellem Beenden NICHT erneut, wenn me zwischenzeitlich null war', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    const view = await render(ui());
    await settle();

    // Nutzer beendet Folgen manuell
    await fireEvent.press(followBtn());
    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');
    const callsAfterStop = mockMap.animateCamera.mock.calls.length;

    // me wird null (z. B. Wechsel Demo <-> GPS) und kommt wieder
    setConvoy(null);
    await view.rerender(ui());
    await settle();

    setConvoy({ lat: 50.002, lng: 7, heading: 90, speed: 10 });
    await view.rerender(ui());
    await settle();

    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: false });
    expect(mockMap.animateCamera).toHaveBeenCalledTimes(callsAfterStop);
  });

  it('Demo-Modus: 3-s-Intervall feuert während Folgen nicht, nach onPanDrag erst nach 15 s', async () => {
    jest.useFakeTimers();
    setConvoy({ ...START, heading: 90, speed: 10 }, 'follow');
    await render(ui());
    await settle();

    // Während Folgen: auch nach 20 s kein fitToCoordinates
    await act(async () => jest.advanceTimersByTime(20_000));
    expect(mockMap.fitToCoordinates).not.toHaveBeenCalled();

    // Geste beendet Folgen und startet die 15-s-Pause
    await act(async () => mockMapProps.onPanDrag());
    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');

    // Nach 3 s, 9 s, 14,9 s: noch immer kein fitToCoordinates
    await act(async () => jest.advanceTimersByTime(14_900));
    expect(mockMap.fitToCoordinates).not.toHaveBeenCalled();

    // Nach Überschreiten der 15 s (spätestens beim nächsten 3-s-Tick): fitToCoordinates feuert
    await act(async () => jest.advanceTimersByTime(4_000));
    expect(mockMap.fitToCoordinates).toHaveBeenCalled();

    // Erneutes Aktivieren des Folge-Modus stoppt das Demo-Intervall wieder
    mockMap.fitToCoordinates.mockClear();
    await fireEvent.press(followBtn());
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(mockMap.fitToCoordinates).not.toHaveBeenCalled();
  });

  it('Demo-Modus „hold“ (Angehalten): folgt beim Öffnen und übernimmt heading trotz speed = 0', async () => {
    setConvoy({ ...START, heading: 240, speed: 0 }, 'hold');
    await render(ui());
    await settle();

    expect(followBtn().props.accessibilityState).toMatchObject({ selected: true });
    // Von initial 0° nach 240° dreht die Kamera über den kürzeren Winkel (-120° ≡ 240°)
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50, longitude: 7 }, heading: -120 });
  });
});

describe('AK 2, AK 4, F4: Genau ein animateCamera pro Position, kein Zoom, keine Endlosschleife', () => {
  it('ruft animateCamera ohne zoom/altitude auf und genau einmal je neuer Position', async () => {
    jest.useFakeTimers();
    setConvoy({ ...START, heading: 350, speed: 10 });
    const view = await render(ui());
    await settle();

    expect(mockMap.animateCamera).toHaveBeenCalledTimes(1);
    const [firstCam] = lastCamera()!;
    // Von initial 0° nach 350° über den kürzeren Winkel (-10°)
    expect(firstCam).toEqual({ center: { latitude: 50, longitude: 7 }, heading: -10 });
    expect(firstCam).not.toHaveProperty('zoom');
    expect(firstCam).not.toHaveProperty('altitude');

    // Nächste Position 1000 ms später über die 0°/360°-Grenze -> kürzeste Drehung (370°)
    await act(async () => jest.advanceTimersByTime(1000));
    setConvoy({ lat: 50.001, lng: 7, heading: 10, speed: 10 });
    await view.rerender(ui());
    await settle();

    expect(mockMap.animateCamera).toHaveBeenCalledTimes(2);
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50.001, longitude: 7 }, heading: 370 });
    expect(lastCamera()![1]).toEqual({ duration: 1000 });

    // Nächste Position 5000 ms später -> Animationsdauer auf MAX_FOLLOW_MS (2000 ms) begrenzt
    await act(async () => jest.advanceTimersByTime(5000));
    setConvoy({ lat: 50.002, lng: 7, heading: 350, speed: 10 });
    await view.rerender(ui());
    await settle();

    expect(mockMap.animateCamera).toHaveBeenCalledTimes(3);
    expect(lastCamera()![0].heading).toBe(-10);
    expect(lastCamera()![1]).toEqual({ duration: MAX_FOLLOW_MS });
  });

  it('löst durch wiederholte onRegionChangeComplete-Events während des Folgens keine Endlosschleife aus', async () => {
    // 100 pt entsprechen ca. 200 m (2 m/pt)
    let jitter = 0;
    mockMap.coordinateForPoint.mockImplementation(async ({ y }: { x: number; y: number }) => {
      if (y === 400) return { latitude: 50, longitude: 7 };
      // Winzige Abweichung (< 5 %) wie bei wiederholten Kamera-Callbacks
      jitter += 0.00001;
      return { latitude: 50 + 0.0018 + jitter, longitude: 7 };
    });

    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();

    // Kartengröße melden (800 hoch, 400 breit) und Maßstab einmalig messen
    const mapView = screen.getByTestId('map');
    await fireEvent(mapView.parent!, 'layout', { nativeEvent: { layout: { width: 400, height: 800 } } });
    await act(async () => mockMapProps.onMapReady());
    await settle();

    const callsAfterScale = mockMap.animateCamera.mock.calls.length;
    mockMap.getCamera.mockClear();

    // Mehrfache onRegionChangeComplete-Aufrufe dürfen keine neuen animateCamera-Aufrufe auslösen
    for (let i = 0; i < 5; i++) {
      await act(async () => mockMapProps.onRegionChangeComplete());
      await settle();
    }

    expect(mockMap.animateCamera).toHaveBeenCalledTimes(callsAfterScale);
    expect(mockMap.getCamera).not.toHaveBeenCalled();
  });
});

describe('F3: Fahrzeuglage in Fahrtrichtung (unten) vs. Norden (Mitte)', () => {
  it('verschiebt den Kartenmittelpunkt in Fahrtrichtung voraus und setzt ihn im Norden-Modus zurück in die Mitte', async () => {
    // 100 pt vertikal = ~200 m (0.0018° Breite ≈ 200 m -> ~2 m/pt)
    mockMap.coordinateForPoint.mockImplementation(async ({ y }: { x: number; y: number }) =>
      y === 400 ? { latitude: 50, longitude: 7 } : { latitude: 50.0018, longitude: 7 },
    );

    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();

    const mapView = screen.getByTestId('map');
    await fireEvent(mapView.parent!, 'layout', { nativeEvent: { layout: { width: 400, height: 800 } } });
    await act(async () => mockMapProps.onMapReady());
    await settle();

    // In Fahrtrichtung (Osten = 90°): Kartenmittelpunkt liegt östlich von me (Fahrzeug sitzt unten)
    const [headingCam, headingOpts] = lastCamera()!;
    expect(headingCam.heading).toBe(90);
    expect(headingCam.center.longitude).toBeGreaterThan(START.lng);
    expect(headingOpts.duration).toBeGreaterThan(0);

    // Umschalten auf Norden: Fahrzeug zurück in die Bildschirmmitte, animiert
    await fireEvent.press(compassBtn());
    await settle();

    const [northCam, northOpts] = lastCamera()!;
    expect(northCam.center).toEqual({ latitude: START.lat, longitude: START.lng });
    expect(northCam.heading).toBe(0);
    expect(northOpts.duration).toBeGreaterThan(0);

    // Zurück auf Fahrtrichtung: Mittelpunkt wieder voraus
    await fireEvent.press(compassBtn());
    await settle();

    const [backCam] = lastCamera()!;
    expect(backCam.center.longitude).toBeGreaterThan(START.lng);
    expect(backCam.heading).toBe(90);
  });
});

describe('AK 1, AK 3, AK 9, AK 11, AK 12: Barrierefreiheit und Kompass ohne Folgen', () => {
  it('setzt accessibilityLabel und accessibilityState korrekt für 📍 und Kompass sowie Kompassnadel-Rotation', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();

    // Nativer Kompass aus (AK 12)
    expect(mockMapProps.showsCompass).toBe(false);

    // Folgen aktiv, Ausrichtung Fahrtrichtung
    expect(followBtn().props.accessibilityLabel).toBe('Folgen beenden');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: true });
    expect(compassBtn().props.accessibilityLabel).toBe('Karte in Fahrtrichtung ausgerichtet, tippen für Norden');

    // Kompassnadel um -90deg gedreht (AK 9)
    const northText = screen.getByText('N');
    expect(northText.parent!.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '-90deg' }] })]),
    );

    // Umschalten auf Norden
    await fireEvent.press(compassBtn());
    await settle();
    expect(compassBtn().props.accessibilityLabel).toBe('Karte nach Norden ausgerichtet, tippen für Fahrtrichtung');
    expect(screen.getByText('N').parent!.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '0deg' }] })]),
    );

    // Folgen beenden (Karte steht noch nach Norden)
    await fireEvent.press(followBtn());
    await settle();
    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: false });
    expect(compassBtn().props.accessibilityLabel).toBe('Karte nach Norden ausgerichtet');

    // Karte wird per Geste gedreht -> onRegionChangeComplete liest getCamera()
    mockMap.getCamera.mockResolvedValue({ heading: 135, pitch: 0, center: { latitude: 50, longitude: 7 }, altitude: 1000 });
    await act(async () => mockMapProps.onRegionChangeComplete());
    await settle();
    expect(compassBtn().props.accessibilityLabel).toBe('Karte gedreht, tippen für Norden');
    expect(screen.getByText('N').parent!.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '-135deg' }] })]),
    );
  });

  it('Kompass ohne Folgen dreht über den kürzeren Winkel nach Norden und speichert nichts in AsyncStorage', async () => {
    await AsyncStorage.setItem(ORIENTATION_STORAGE_KEY, 'heading');
    setConvoy({ ...START, heading: 350, speed: 10 });
    await render(ui());
    await settle();

    // Folgen per Geste verlassen
    await act(async () => mockMapProps.onPanDrag());
    mockMap.getCamera.mockResolvedValue({ heading: 350, pitch: 0, center: { latitude: 50, longitude: 7 }, altitude: 1000 });
    await act(async () => mockMapProps.onRegionChangeComplete());
    await settle();

    const setItemSpy = jest.spyOn(AsyncStorage, 'setItem');
    setItemSpy.mockClear();

    await fireEvent.press(compassBtn());
    await settle();

    // Kürzeste Drehung von 350° nach Norden = 360°, ohne center/zoom
    const [cam, opts] = lastCamera()!;
    expect(cam).toEqual({ heading: 360 });
    expect(cam).not.toHaveProperty('center');
    expect(cam).not.toHaveProperty('zoom');
    expect(opts.duration).toBeGreaterThan(0);

    // Kein Start des Folge-Modus, keine Änderung an AsyncStorage
    expect(followBtn().props.accessibilityLabel).toBe('Mir folgen');
    expect(followBtn().props.accessibilityState).toMatchObject({ selected: false });
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(ORIENTATION_STORAGE_KEY)).toBe('heading');
    expect(compassBtn().props.accessibilityLabel).toBe('Karte nach Norden ausgerichtet');

    setItemSpy.mockRestore();
  });

  it('bleibt stabil, wenn getCamera oder coordinateForPoint Fehler werfen', async () => {
    mockMap.coordinateForPoint.mockRejectedValue(new Error('map not ready'));
    mockMap.getCamera.mockRejectedValue(new Error('camera unavailable'));

    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();

    const mapView = screen.getByTestId('map');
    await fireEvent(mapView.parent!, 'layout', { nativeEvent: { layout: { width: 400, height: 800 } } });
    await act(async () => mockMapProps.onMapReady());
    await fireEvent.press(followBtn());
    await act(async () => mockMapProps.onRegionChangeComplete());
    await settle();

    // Kein Absturz, Position war mangels Maßstab zentriert
    expect(lastCamera()![0].center).toEqual({ latitude: START.lat, longitude: START.lng });
  });
});

describe('Runde 2: Frist für die gemerkte Ausrichtung (F2) und kein zweiter Render je Position', () => {
  /** Hält nur das Lesen von rollout.mapOrientation an; andere Schlüssel (Theme) liefern sofort null */
  function holdOrientationRead() {
    let release: (value: string | null) => void = () => {};
    const pending = new Promise<string | null>((resolve) => {
      release = resolve;
    });
    jest.spyOn(AsyncStorage, 'getItem').mockImplementation((key: string) => (key === ORIENTATION_STORAGE_KEY ? pending : Promise.resolve(null)));
    return (value: string | null) => release(value);
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('bewegt die Kamera erst nach dem Laden; gespeichertes „north“ gilt schon beim ersten animateCamera', async () => {
    const release = holdOrientationRead();
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();
    expect(mockMap.animateCamera).not.toHaveBeenCalled();

    await act(async () => release('north'));
    await settle();
    expect(mockMap.animateCamera).toHaveBeenCalledTimes(1);
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50, longitude: 7 }, heading: 0 });
  });

  it('antwortet der Speicher nicht, startet das Folgen nach ORIENTATION_TIMEOUT_MS in Fahrtrichtung', async () => {
    jest.useFakeTimers();
    holdOrientationRead();
    setConvoy({ ...START, heading: 90, speed: 10 });
    await render(ui());
    await settle();

    await act(async () => jest.advanceTimersByTime(ORIENTATION_TIMEOUT_MS - 1));
    expect(mockMap.animateCamera).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTime(1));
    expect(mockMap.animateCamera).toHaveBeenCalledTimes(1);
    expect(lastCamera()![0]).toEqual({ center: { latitude: 50, longitude: 7 }, heading: 90 });
  });

  it('führt die Fahrtrichtung während der Frist mit: erste Kamera nutzt das zuletzt gültige heading', async () => {
    const release = holdOrientationRead();
    setConvoy({ ...START, heading: 45, speed: 10 });
    const view = await render(ui());
    await settle();
    // Stillstand: heading ungültig, die zuvor gültige Richtung 45° muss erhalten bleiben
    setConvoy({ lat: 50.001, lng: 7, heading: 200, speed: 0.5 });
    await view.rerender(ui());
    await settle();
    expect(mockMap.animateCamera).not.toHaveBeenCalled();

    await act(async () => release(null));
    await settle();
    expect(mockMap.animateCamera).toHaveBeenCalledTimes(1);
    expect(lastCamera()![0].heading).toBe(45);
  });

  it('rendert die Karte je neuer Position mit gleicher Fahrtrichtung genau einmal und ruft genau ein animateCamera', async () => {
    setConvoy({ ...START, heading: 90, speed: 10 });
    const view = await render(ui());
    await settle();

    for (let i = 1; i <= 3; i++) {
      const rendersBefore = mockMapRenders;
      const callsBefore = mockMap.animateCamera.mock.calls.length;
      setConvoy({ lat: 50 + i * 0.001, lng: 7, heading: 90, speed: 10 });
      await view.rerender(ui());
      await settle();
      expect(mockMapRenders - rendersBefore).toBe(1);
      expect(mockMap.animateCamera.mock.calls.length - callsBefore).toBe(1);
    }
  });
});
