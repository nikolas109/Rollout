// QA (Ringo): sunElevation gegen eine unabhängige Formel (Astronomical Almanac, Niedrigpräzision, ±0,01°),
// über Jahre, Breiten, negative Längen und die Datumsgrenze. Dazu Robustheit bei ungültigen Eingaben.
import { schemeForElevation, sunElevation } from '@/domain/sun';

const R = Math.PI / 180;

/** Sonnenhöhe nach der Niedrigpräzisionsformel des Astronomical Almanac (GMST, Rektaszension, Deklination) */
function almanacElevation(ms: number, lat: number, lng: number): number {
  const n = ms / 86_400_000 + 2440587.5 - 2451545;
  const L = 280.46 + 0.9856474 * n;
  const g = R * (357.528 + 0.9856003 * n);
  const lambda = R * (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const eps = R * (23.439 - 0.0000004 * n);
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) * 15;
  const h = R * (gmst + lng) - ra;
  const phi = R * lat;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h)) / R;
}

describe('sunElevation stimmt mit einer unabhängigen Formel überein', () => {
  const days = ['2000-01-01', '2024-02-29', '2026-03-20', '2026-06-21', '2026-09-23', '2026-12-08', '2026-12-31', '2040-07-01'];
  const places: [string, number, number][] = [
    ['Köln', 50.94, 6.96],
    ['New York (negative Länge)', 40.71, -74.01],
    ['Honolulu', 21.31, -157.86],
    ['Sydney (Südhalbkugel)', -33.87, 151.21],
    ['Datumsgrenze Ost', 0, 179.99],
    ['Datumsgrenze West', 0, -179.99],
    ['Ushuaia', -54.8, -68.3],
    ['Tromsø', 69.65, 18.96],
  ];

  test.each(places)('%s: zu jeder vollen Stunde ≤ 0,05° Abweichung', (_name, lat, lng) => {
    for (const day of days) {
      for (let h = 0; h < 24; h++) {
        const ms = Date.parse(`${day}T00:00:00Z`) + h * 3_600_000;
        expect(Math.abs(sunElevation(new Date(ms), lat, lng) - almanacElevation(ms, lat, lng))).toBeLessThan(0.05);
      }
    }
  });

  test('Länge 180° und −180° ergeben denselben Wert', () => {
    const d = new Date('2026-06-21T12:00:00Z');
    expect(sunElevation(d, 10, 180)).toBeCloseTo(sunElevation(d, 10, -180), 9);
  });

  test('Ergebnis hängt nicht von der Zeitzone des Geräts ab (nur vom UTC-Zeitpunkt)', () => {
    const utc = new Date(Date.UTC(2026, 11, 21, 15, 28));
    const same = new Date('2026-12-21T16:28:00+01:00');
    expect(sunElevation(utc, 50.94, 6.96)).toBe(sunElevation(same, 50.94, 6.96));
  });

  test('vor 1970 (negativer Zeitstempel) korrekt', () => {
    const ms = Date.parse('1969-07-20T20:17:00Z');
    expect(Math.abs(sunElevation(new Date(ms), 50.94, 6.96) - almanacElevation(ms, 50.94, 6.96))).toBeLessThan(0.05);
  });
});

describe('Robustheit', () => {
  test('Pole liefern Werte im Bereich −90 bis 90', () => {
    const d = new Date('2026-06-21T12:00:00Z');
    for (const lat of [90, -90]) {
      const e = sunElevation(d, lat, 0);
      expect(e).toBeGreaterThanOrEqual(-90);
      expect(e).toBeLessThanOrEqual(90);
    }
  });

  test('ungültiges Datum (NaN) behält den bisherigen Modus bzw. gilt ohne Vorgeschichte als hell', () => {
    const e = sunElevation(new Date(Number.NaN), 50, 7);
    expect(schemeForElevation(e, 'dark')).toBe('dark');
    expect(schemeForElevation(e, 'light')).toBe('light');
    expect(schemeForElevation(e, null)).toBe('light');
  });
});
