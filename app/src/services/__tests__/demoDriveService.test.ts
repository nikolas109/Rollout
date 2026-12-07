import type { DemoMode } from '@/domain/demoDrive';
import type { LatLng } from '@/domain/geo';
import { startDemoDrive } from '../demoDriveService';
import type { OwnPosition } from '../locationService';

const route: LatLng[] = [
  { lat: 50.0, lng: 7.0 },
  { lat: 50.2, lng: 7.0 },
];

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function drive(initialMode?: DemoMode) {
  const positions: OwnPosition[] = [];
  const driver = startDemoDrive({
    getRouteLine: () => route,
    getOthers: () => [],
    onPosition: (p) => positions.push(p),
    onModeChange: () => undefined,
    initialMode,
  });
  return { driver, positions };
}

test('fährt ohne Kolonne mit Standardtempo entlang der Route nach Norden', () => {
  const { driver, positions } = drive();
  jest.advanceTimersByTime(3000);
  driver.stop();
  expect(positions.length).toBeGreaterThanOrEqual(3);
  expect(positions[positions.length - 1].lat).toBeGreaterThan(positions[0].lat);
  expect(positions[1].heading).toBeCloseTo(0, 0);
});

test('nach einem Neustart (z. B. Freigabe fortgesetzt) bleibt "Anhalten" erhalten', () => {
  const { driver, positions } = drive('hold');
  jest.advanceTimersByTime(3000);
  driver.stop();
  expect(new Set(positions.map((p) => p.lat)).size).toBe(1);
});

test('nach stop() kommen keine Positionen mehr', () => {
  const { driver, positions } = drive();
  jest.advanceTimersByTime(1000);
  driver.stop();
  const count = positions.length;
  jest.advanceTimersByTime(5000);
  expect(positions.length).toBe(count);
});
