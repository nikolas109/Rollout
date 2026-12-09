// QA (Ringo): useMapScheme – Hysterese über die Zeit, Aufräumen der Zeitgeber, Vorrang der Wahl, Standortwechsel
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import type { LatLng } from '@/domain/geo';
import { sunElevation, SUNRISE_ELEVATION, SUNSET_ELEVATION } from '@/domain/sun';
import { MAP_SCHEME_CHECK_MS, useMapScheme } from '@/hooks/useMapScheme';
import { ThemeProvider, useTheme } from '@/lib/themeContext';

const COLOGNE = { lat: 50.94, lng: 6.96 };
const MINUTE = 60_000;

function Probe({ location }: { location: LatLng }) {
  const scheme = useMapScheme(location);
  const { setPreference } = useTheme();
  return (
    <>
      <Text testID="scheme">{scheme}</Text>
      <Text testID="pick-dark" onPress={() => setPreference('dark')}>
        dunkel
      </Text>
      <Text testID="pick-system" onPress={() => setPreference('system')}>
        system
      </Text>
    </>
  );
}

const scheme = () => screen.getByTestId('scheme').props.children;
const settle = () => act(async () => {});
const tick = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

/** Erste Minute (UTC) ab start, in der die Sonnenhöhe in Köln die Bedingung erfüllt */
function firstMinute(start: number, predicate: (elevation: number) => boolean): number {
  for (let t = start; t < start + 24 * 60 * MINUTE; t += MINUTE) {
    if (predicate(sunElevation(new Date(t), COLOGNE.lat, COLOGNE.lng))) return t;
  }
  throw new Error('keine passende Minute');
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Hysterese im Hook über den Morgen (AK 16 im Zusammenspiel mit dem Zeitgeber)', () => {
  // Morgen des 21.12.2026 in Köln: Sonne steigt von unter −0,833° über 0°
  const dawnStart = Date.parse('2026-12-21T05:00:00Z');
  const between = firstMinute(dawnStart, (e) => e > SUNSET_ELEVATION && e < SUNRISE_ELEVATION);
  const risen = firstMinute(dawnStart, (e) => e >= SUNRISE_ELEVATION);

  test('Voraussetzung: es gibt Minuten zwischen −0,833° und 0° vor dem Aufgang', () => {
    expect(between).toBeLessThan(risen);
  });

  test('nachts gestartet: zwischen −0,833° und 0° bleibt die Karte dunkel, erst ab 0° hell', async () => {
    jest.useFakeTimers({ now: between - 10 * MINUTE });
    await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    expect(scheme()).toBe('dark');

    await tick(10 * MINUTE); // jetzt zwischen den Grenzwerten
    expect(sunElevation(new Date(Date.now()), COLOGNE.lat, COLOGNE.lng)).toBeGreaterThan(SUNSET_ELEVATION);
    expect(scheme()).toBe('dark');

    await tick(risen - between + MINUTE);
    expect(scheme()).toBe('light');
  });

  test('beim Anzeigen zwischen −0,833° und 0° (ohne Vorgeschichte): hell', async () => {
    jest.useFakeTimers({ now: between });
    await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    expect(scheme()).toBe('light');
  });
});

describe('Aufräumen (keine Lecks)', () => {
  /** IDs der 60-s-Zeitgeber, die angelegt bzw. beendet wurden */
  function spyIntervals() {
    const setSpy = jest.spyOn(globalThis, 'setInterval');
    const clearSpy = jest.spyOn(globalThis, 'clearInterval');
    const created = (): unknown[] =>
      setSpy.mock.calls.flatMap((call: unknown[], i: number) => (call[1] === MAP_SCHEME_CHECK_MS ? [setSpy.mock.results[i].value] : []));
    const cleared = (): unknown[] => clearSpy.mock.calls.map((call: unknown[]) => call[0]);
    return { created, cleared };
  }

  test('Unmount beendet den 60-s-Zeitgeber und meldet den AppState-Listener ab', async () => {
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove }) as unknown as ReturnType<typeof AppState.addEventListener>);
    jest.useFakeTimers({ now: Date.parse('2026-06-21T12:00:00Z') });
    const intervals = spyIntervals();
    const view = await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    expect(intervals.created()).toHaveLength(1);
    await act(async () => view.unmount());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(intervals.cleared()).toContain(intervals.created()[0]);
  });

  test('ein Standortwechsel startet keine weiteren Zeitgeber oder Listener', async () => {
    const add = jest.spyOn(AppState, 'addEventListener');
    jest.useFakeTimers({ now: Date.parse('2026-06-21T12:00:00Z') });
    const intervals = spyIntervals();
    const view = await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    const listeners = add.mock.calls.length;
    for (let i = 1; i <= 5; i++) {
      await view.rerender(
        <ThemeProvider>
          <Probe location={{ lat: COLOGNE.lat + i * 0.01, lng: COLOGNE.lng }} />
        </ThemeProvider>,
      );
    }
    expect(intervals.created()).toHaveLength(1);
    expect(intervals.cleared()).not.toContain(intervals.created()[0]);
    expect(add.mock.calls.length).toBe(listeners);
  });
});

describe('Standortwechsel und Vorrang', () => {
  test('nach einem Standortwechsel gilt beim nächsten Tick der neue Ort (Tag in Köln, Nacht in Honolulu)', async () => {
    // 21.06.2026 12:00 UTC: in Köln Mittag, in Honolulu (−157,8°) 02:00 Uhr nachts
    jest.useFakeTimers({ now: Date.parse('2026-06-21T12:00:00Z') });
    const view = await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    expect(scheme()).toBe('light');
    await view.rerender(
      <ThemeProvider>
        <Probe location={{ lat: 21.3, lng: -157.8 }} />
      </ThemeProvider>,
    );
    await tick(MAP_SCHEME_CHECK_MS);
    expect(scheme()).toBe('dark');
  });

  test('manuelle Wahl wirkt sofort und „System“ kehrt sofort zum Sonnenstand zurück', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-06-21T12:00:00Z') });
    await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    expect(scheme()).toBe('light');
    await fireEvent.press(screen.getByTestId('pick-dark'));
    expect(scheme()).toBe('dark');
    await fireEvent.press(screen.getByTestId('pick-system'));
    expect(scheme()).toBe('light');
  });
});

describe('Runde 2, N3: Neuberechnung bei Ortswechsel im Render', () => {
  const NOON_UTC = Date.parse('2026-06-21T12:00:00Z');

  test('Sprung über die Datumsgrenze (179,95° → −179,95°, ≈ 11 km) löst keine Sofort-Neuberechnung aus', async () => {
    jest.useFakeTimers({ now: NOON_UTC });
    const intervals = jest.spyOn(globalThis, 'setInterval');
    const view = await render(
      <ThemeProvider>
        <Probe location={{ lat: 0, lng: 179.95 }} />
      </ThemeProvider>,
    );
    await settle();
    const before = scheme();
    await view.rerender(
      <ThemeProvider>
        <Probe location={{ lat: 0, lng: -179.95 }} />
      </ThemeProvider>,
    );
    expect(scheme()).toBe(before);
    expect(intervals.mock.calls.filter((c: unknown[]) => c[1] === MAP_SCHEME_CHECK_MS)).toHaveLength(1);
  });

  test('ungültiger Ort (NaN) führt nicht zu einer Render-Schleife', async () => {
    jest.useFakeTimers({ now: NOON_UTC });
    const view = await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    await view.rerender(
      <ThemeProvider>
        <Probe location={{ lat: Number.NaN, lng: Number.NaN }} />
      </ThemeProvider>,
    );
    expect(scheme()).toBe('light');
    await tick(MAP_SCHEME_CHECK_MS);
    expect(['light', 'dark']).toContain(scheme());
  });

  test('ständig wechselnde ferne Orte: je Render höchstens eine Anpassung, keine Schleife', async () => {
    jest.useFakeTimers({ now: NOON_UTC });
    const view = await render(
      <ThemeProvider>
        <Probe location={COLOGNE} />
      </ThemeProvider>,
    );
    await settle();
    for (let i = 0; i < 6; i++) {
      const location = i % 2 === 0 ? { lat: 21.3, lng: -157.8 } : COLOGNE;
      await view.rerender(
        <ThemeProvider>
          <Probe location={location} />
        </ThemeProvider>,
      );
      expect(scheme()).toBe(i % 2 === 0 ? 'dark' : 'light');
    }
  });
});
