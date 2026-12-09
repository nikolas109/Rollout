// N3: Ein großer Ortswechsel (z. B. eigene Position statt DEFAULT_REGION) wirkt sofort, nicht erst beim 60-s-Tick
import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { haversineMeters, type LatLng } from '@/domain/geo';
import { SUNSET_ELEVATION, sunElevation } from '@/domain/sun';
import { MAP_SCHEME_CHECK_MS, RELOCATE_M, useMapScheme } from '@/hooks/useMapScheme';
import { ThemeProvider } from '@/lib/themeContext';

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));

function Probe({ location }: { location: LatLng }) {
  return <Text testID="scheme">{useMapScheme(location)}</Text>;
}
const scheme = () => screen.getByTestId('scheme').props.children;
const COLOGNE = { lat: 50.94, lng: 6.96 };
const HONOLULU = { lat: 21.3, lng: -157.8 };

async function renderAt(location: LatLng) {
  const view = await render(
    <ThemeProvider>
      <Probe location={location} />
    </ThemeProvider>,
  );
  await act(async () => {});
  return (next: LatLng) =>
    view.rerender(
      <ThemeProvider>
        <Probe location={next} />
      </ThemeProvider>,
    );
}

afterEach(() => jest.useRealTimers());

test('Ortswechsel über RELOCATE_M: sofort neu berechnet, ohne Zeitgeber-Tick', async () => {
  // 21.06.2026 12:00 UTC: Mittag in Köln, 02:00 Uhr nachts in Honolulu
  jest.useFakeTimers({ now: Date.parse('2026-06-21T12:00:00Z') });
  const moveTo = await renderAt(COLOGNE);
  expect(scheme()).toBe('light');
  await moveTo(HONOLULU);
  expect(scheme()).toBe('dark');
});

test('kleine Bewegung unter RELOCATE_M wartet auf den nächsten Tick', async () => {
  // Köln 30 s vor Sonnenuntergang; knapp 20 km östlich ist die Sonne schon unter −0,833°
  const now = Date.parse('2026-06-21T19:49:30Z');
  const east = { lat: COLOGNE.lat, lng: COLOGNE.lng + 0.28 };
  expect(haversineMeters(COLOGNE, east)).toBeLessThan(RELOCATE_M);
  expect(sunElevation(new Date(now), COLOGNE.lat, COLOGNE.lng)).toBeGreaterThan(SUNSET_ELEVATION);
  expect(sunElevation(new Date(now), east.lat, east.lng)).toBeLessThan(SUNSET_ELEVATION);

  jest.useFakeTimers({ now });
  const moveTo = await renderAt(COLOGNE);
  expect(scheme()).toBe('light');
  await moveTo(east);
  expect(scheme()).toBe('light');
  await act(async () => {
    jest.advanceTimersByTime(MAP_SCHEME_CHECK_MS);
  });
  expect(scheme()).toBe('dark');
});
