import { computeConvoyOrder, DEFAULT_GAP_CONFIG, updateGapStates, type GapState } from '../convoyOrder';
import { pointAlongPolyline, type LatLng } from '../geo';

const route: LatLng[] = [
  { lat: 50.0, lng: 7.0 },
  { lat: 50.1, lng: 7.0 },
];
const at = (m: number) => pointAlongPolyline(route, m);

describe('computeConvoyOrder', () => {
  test('sortiert in Fahrtrichtung und berechnet Abstand zum Vordermann', () => {
    const ordered = computeConvoyOrder(
      [
        { userId: 'lea', position: at(1000) },
        { userId: 'jonas', position: at(3000) },
        { userId: 'marie', position: at(2800) },
      ],
      route,
      null,
    );
    expect(ordered.map((v) => v.userId)).toEqual(['jonas', 'marie', 'lea']);
    expect(ordered[0].gapToPredecessorM).toBeNull();
    expect(ordered[1].predecessorId).toBe('jonas');
    expect(ordered[1].gapToPredecessorM).toBeCloseTo(200, -1);
    expect(ordered[2].gapToPredecessorM).toBeCloseTo(1800, -1);
  });

  test('ohne Route: Sortierung nach Luftlinie zum Ziel', () => {
    const destination = { lat: 50.1, lng: 7.0 };
    const ordered = computeConvoyOrder(
      [
        { userId: 'hinten', position: { lat: 50.0, lng: 7.0 } },
        { userId: 'vorne', position: { lat: 50.09, lng: 7.0 } },
      ],
      null,
      destination,
    );
    expect(ordered.map((v) => v.userId)).toEqual(['vorne', 'hinten']);
  });
});

describe('updateGapStates (Abriss-Erkennung mit Hysterese)', () => {
  const orderWithGap = (gapM: number) =>
    computeConvoyOrder(
      [
        { userId: 'jonas', position: at(5000) },
        { userId: 'lea', position: at(5000 - gapM) },
      ],
      route,
      null,
    );

  test('kurzes Überschreiten (GPS-Springen) löst keinen Abriss aus', () => {
    let state: GapState = {};
    state = updateGapStates(state, orderWithGap(1500), 0);
    expect(state.lea.status).toBe('pending');
    state = updateGapStates(state, orderWithGap(1500), 5_000);
    expect(state.lea.status).toBe('pending');
    state = updateGapStates(state, orderWithGap(300), 6_000);
    expect(state.lea.status).toBe('ok');
  });

  test('nach 10 s über dem Schwellwert gilt das Fahrzeug als abgerissen', () => {
    let state: GapState = {};
    state = updateGapStates(state, orderWithGap(1500), 0);
    state = updateGapStates(state, orderWithGap(1600), DEFAULT_GAP_CONFIG.holdMs);
    expect(state.lea.status).toBe('detached');
    expect(state.jonas.status).toBe('ok');
  });

  test('wieder "in der Kolonne" erst unter 150 m', () => {
    let state: GapState = { lea: { status: 'detached', since: 0 } };
    state = updateGapStates(state, orderWithGap(400), 20_000);
    expect(state.lea.status).toBe('detached');
    state = updateGapStates(state, orderWithGap(100), 25_000);
    expect(state.lea.status).toBe('ok');
  });
});
