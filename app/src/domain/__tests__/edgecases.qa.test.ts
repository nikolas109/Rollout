// QA: Randfälle der Domain-Logik (leere Listen, ein Punkt, gleiche Koordinaten, NaN, Zeitzonen)
import { computeConvoyOrder, updateGapStates, DEFAULT_GAP_CONFIG } from '../convoyOrder';
import { formatAgo, formatDate, formatDistance, formatDuration, isStale } from '../format';
import { haversineMeters, pointAlongPolyline, polylineLengthMeters, projectOntoPolyline, regionForPoints } from '../geo';
import { nextStep, pickGroupTarget } from '../navigation';
import { activeQuickStatus } from '../quickStatus';

const A = { lat: 50.73, lng: 7.1 };
const B = { lat: 50.335, lng: 6.947 };

describe('geo: Randfälle', () => {
  test('gleiche Koordinaten: Abstand 0, Segment der Länge 0 ohne NaN', () => {
    expect(haversineMeters(A, A)).toBe(0);
    const projection = projectOntoPolyline(B, [A, A]);
    expect(projection).not.toBeNull();
    expect(Number.isFinite(projection!.distanceAlongM)).toBe(true);
    expect(projection!.distanceAlongM).toBe(0);
    expect(pointAlongPolyline([A, A, B], 10)).toEqual(expect.objectContaining({ lat: expect.any(Number) }));
  });

  test('leere Linie und ein Punkt', () => {
    expect(projectOntoPolyline(A, [])).toBeNull();
    expect(projectOntoPolyline(A, [B])).toMatchObject({ distanceAlongM: 0, segmentIndex: 0 });
    expect(polylineLengthMeters([])).toBe(0);
    expect(polylineLengthMeters([A])).toBe(0);
    expect(() => pointAlongPolyline([], 5)).toThrow();
  });

  test('regionForPoints: leer → null, ein Punkt → Mindestausschnitt', () => {
    expect(regionForPoints([])).toBeNull();
    expect(regionForPoints([A])).toEqual({ latitude: A.lat, longitude: A.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 });
  });

  test('Distanz über die Route hinaus liefert den Endpunkt', () => {
    expect(pointAlongPolyline([A, B], 10_000_000)).toEqual(B);
    expect(pointAlongPolyline([A, B], -5)).toEqual(A);
  });
});

describe('format: Randfälle', () => {
  test('NaN und Unendlich als Strich', () => {
    expect(formatDistance(NaN)).toBe('–');
    expect(formatDistance(Infinity)).toBe('–');
    expect(formatDuration(NaN)).toBe('–');
  });

  test('negative und Null-Werte', () => {
    expect(formatDistance(-50)).toBe('0 m');
    expect(formatDuration(0)).toBe('1 min');
    expect(formatAgo(2_000, 1_000)).toBe('vor 0 s');
  });

  test('Grenzwerte der Einheiten', () => {
    expect(formatDistance(999)).toBe('1000 m');
    expect(formatDistance(1000)).toBe('1,0 km');
    expect(formatDistance(10_000)).toBe('10 km');
    expect(formatDuration(59 * 60)).toBe('59 min');
    expect(formatDuration(60 * 60)).toBe('1 h 00 min');
  });

  test('isStale: genau an der Grenze noch frisch', () => {
    expect(isStale(0, 15_000)).toBe(false);
    expect(isStale(0, 15_001)).toBe(true);
  });

  test('formatDate: ungültig → Strich, gültige ISO-Zeit in Ortszeit', () => {
    expect(formatDate('kein Datum')).toBe('–');
    expect(formatDate('2026-12-07T12:00:00Z')).toMatch(/^\d{2}\.12\.2026$/);
  });
});

describe('Kolonnenreihenfolge und Abriss: Randfälle', () => {
  test('keine Fahrzeuge', () => {
    expect(computeConvoyOrder([], [A, B], B)).toEqual([]);
    expect(updateGapStates({}, [], 0)).toEqual({});
  });

  test('ein Fahrzeug ist Führung ohne Vordermann und nie abgerissen', () => {
    const ordered = computeConvoyOrder([{ userId: 'x', position: A }], [A, B], B);
    expect(ordered[0]).toMatchObject({ rank: 0, predecessorId: null, gapToPredecessorM: null });
    let state = updateGapStates({}, ordered, 0);
    state = updateGapStates(state, ordered, 60_000);
    expect(state.x.status).toBe('ok');
  });

  test('ohne Route und ohne Ziel: stabile Reihenfolge nach ID, Abstand per Luftlinie', () => {
    const ordered = computeConvoyOrder(
      [
        { userId: 'b', position: B },
        { userId: 'a', position: A },
      ],
      null,
      null,
    );
    expect(ordered.map((v) => v.userId)).toEqual(['a', 'b']);
    expect(ordered[1].gapToPredecessorM).toBeCloseTo(haversineMeters(A, B));
  });

  test('Hysterese: Abriss erst nach holdMs, Rückkehr erst unter rejoinM', () => {
    // B liegt am Ziel und fährt damit vorne; A ist am Start und fällt zurück
    const far = [
      { userId: 'tail', position: A },
      { userId: 'lead', position: B },
    ];
    const ordered = computeConvoyOrder(far, [A, B], B);
    expect(ordered.map((v) => v.userId)).toEqual(['lead', 'tail']);
    let state = updateGapStates({}, ordered, 0);
    expect(state.lead.status).toBe('ok');
    expect(state.tail.status).toBe('pending');
    state = updateGapStates(state, ordered, DEFAULT_GAP_CONFIG.holdMs - 1);
    expect(state.tail.status).toBe('pending');
    state = updateGapStates(state, ordered, DEFAULT_GAP_CONFIG.holdMs);
    expect(state.tail.status).toBe('detached');
  });

  test('pickGroupTarget: allein bzw. ohne eigene Position → null', () => {
    expect(pickGroupTarget([], 'me')).toBeNull();
    const alone = computeConvoyOrder([{ userId: 'me', position: A }], [A, B], B);
    expect(pickGroupTarget(alone, 'me')).toBeNull();
  });

  test('nextStep ohne Schritte oder mit zu kurzer Linie → null', () => {
    expect(nextStep([], [A, B], A)).toBeNull();
    expect(nextStep([{ instruction: 'Links', distance_m: 1, duration_s: 1, location: [B.lng, B.lat] }], [A], A)).toBeNull();
  });
});

describe('Schnellstatus: Randfälle', () => {
  test('ungültiger Zeitstempel und abgelaufene TTL', () => {
    expect(activeQuickStatus('fuel', 'kaputt', Date.now())).toBeNull();
    const setAt = '2026-12-08T10:00:00Z';
    const t = Date.parse(setAt);
    expect(activeQuickStatus('fuel', setAt, t + 10 * 60 * 1000 - 1)).toBe('fuel');
    expect(activeQuickStatus('fuel', setAt, t + 10 * 60 * 1000)).toBeNull();
    expect(activeQuickStatus(null, setAt, t)).toBeNull();
  });
});
