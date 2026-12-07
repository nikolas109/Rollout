import { computeConvoyOrder } from '../convoyOrder';
import { pointAlongPolyline, type LatLng } from '../geo';
import { hasReachedTarget, nextStep, pickGroupTarget, shouldRecalculateRoute } from '../navigation';

const route: LatLng[] = [
  { lat: 50.0, lng: 7.0 },
  { lat: 50.1, lng: 7.0 },
];
const at = (m: number) => pointAlongPolyline(route, m);

describe('shouldRecalculateRoute', () => {
  const target = at(5000);
  const origin = at(0);

  test('erste Berechnung immer', () => {
    expect(shouldRecalculateRoute(null, 0, target, origin)).toBe(true);
  });

  test('nicht neu, solange < 30 s und Ziel < 200 m bewegt', () => {
    expect(shouldRecalculateRoute({ at: 0, target, origin }, 10_000, at(5150), origin)).toBe(false);
  });

  test('neu nach 30 s oder wenn das Ziel > 200 m weiter ist', () => {
    expect(shouldRecalculateRoute({ at: 0, target, origin }, 30_000, target, origin)).toBe(true);
    expect(shouldRecalculateRoute({ at: 0, target, origin }, 1_000, at(5300), origin)).toBe(true);
  });
});

test('hasReachedTarget: unter 150 m ist man wieder bei der Gruppe', () => {
  expect(hasReachedTarget(at(1000), at(1100))).toBe(true);
  expect(hasReachedTarget(at(1000), at(1200))).toBe(false);
});

describe('pickGroupTarget', () => {
  const ordered = computeConvoyOrder(
    [
      { userId: 'jonas', position: at(4000) },
      { userId: 'marie', position: at(3800) },
      { userId: 'lea', position: at(1000) },
    ],
    route,
    null,
  );

  test('wählt das direkt vorausfahrende Fahrzeug', () => {
    expect(pickGroupTarget(ordered, 'lea')).toBe('marie');
  });

  test('Führungsfahrzeug navigiert zum nächstgelegenen Fahrzeug', () => {
    expect(pickGroupTarget(ordered, 'jonas')).toBe('marie');
  });

  test('ohne eigene Position kein Ziel', () => {
    expect(pickGroupTarget(ordered, 'unbekannt')).toBeNull();
  });
});

test('nextStep liefert den nächsten Hinweis vor der eigenen Position', () => {
  const toLngLat = (p: LatLng): [number, number] => [p.lng, p.lat];
  const steps = [
    { instruction: 'Losfahren', distance_m: 0, duration_s: 0, location: toLngLat(at(0)) },
    { instruction: 'Rechts abbiegen', distance_m: 0, duration_s: 0, location: toLngLat(at(3000)) },
    { instruction: 'Ziel erreicht', distance_m: 0, duration_s: 0, location: toLngLat(at(9000)) },
  ];
  const result = nextStep(steps, route, at(2000))!;
  expect(result.step.instruction).toBe('Rechts abbiegen');
  expect(result.distanceM).toBeCloseTo(1000, -1);
});
