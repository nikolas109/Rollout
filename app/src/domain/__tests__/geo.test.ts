import { haversineMeters, pointAlongPolyline, polylineLengthMeters, projectOntoPolyline, type LatLng } from '../geo';

// Gerade Nord-Süd-Strecke: 0,01° Breite ≈ 1112 m
const line: LatLng[] = [
  { lat: 50.0, lng: 7.0 },
  { lat: 50.01, lng: 7.0 },
  { lat: 50.02, lng: 7.0 },
];

describe('haversineMeters', () => {
  test('Köln Dom → Bonn Hbf ≈ 25,6 km', () => {
    const d = haversineMeters({ lat: 50.9413, lng: 6.9583 }, { lat: 50.732, lng: 7.0966 });
    expect(d).toBeGreaterThan(25_000);
    expect(d).toBeLessThan(26_000);
  });

  test('gleicher Punkt ergibt 0 und ist symmetrisch', () => {
    const a = { lat: 50.335, lng: 6.947 };
    const b = { lat: 50.4, lng: 7.0 };
    expect(haversineMeters(a, a)).toBe(0);
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
  });
});

describe('projectOntoPolyline', () => {
  test('Punkt neben der Route wird orthogonal auf das richtige Segment projiziert', () => {
    const p = projectOntoPolyline({ lat: 50.015, lng: 7.001 }, line)!;
    expect(p.segmentIndex).toBe(1);
    expect(p.distanceAlongM).toBeCloseTo(haversineMeters(line[0], { lat: 50.015, lng: 7.0 }), -1);
    expect(p.offsetM).toBeGreaterThan(60);
    expect(p.offsetM).toBeLessThan(80);
  });

  test('Punkte vor dem Start bzw. hinter dem Ende werden auf die Endpunkte geklemmt', () => {
    expect(projectOntoPolyline({ lat: 49.99, lng: 7.0 }, line)!.distanceAlongM).toBe(0);
    expect(projectOntoPolyline({ lat: 50.05, lng: 7.0 }, line)!.distanceAlongM).toBeCloseTo(polylineLengthMeters(line), 3);
  });

  test('leere Route liefert null', () => {
    expect(projectOntoPolyline({ lat: 0, lng: 0 }, [])).toBeNull();
  });
});

describe('pointAlongPolyline', () => {
  test('liefert Punkte, deren Projektion wieder die gleiche Strecke ergibt', () => {
    for (const d of [0, 500, 1112, 1800]) {
      const p = pointAlongPolyline(line, d);
      expect(projectOntoPolyline(p, line)!.distanceAlongM).toBeCloseTo(d, 0);
    }
  });

  test('über das Ende hinaus bleibt am Ziel', () => {
    expect(pointAlongPolyline(line, 1e9)).toEqual(line[2]);
  });
});
