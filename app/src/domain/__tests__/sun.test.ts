// AK 14–18: Sonnenhöhe nach NOAA, Hysterese, Vorrang der Wahl, Standortquelle der Karte
import { DEFAULT_REGION, mapLocation, regionCenter, regionForPoints } from '@/domain/geo';
import { effectiveMapScheme, schemeForElevation, sunElevation, SUNSET_ELEVATION, type Scheme } from '@/domain/sun';

const COLOGNE = { lat: 50.94, lng: 6.96 };
const TROMSO = { lat: 69.65, lng: 18.96 };
const MINUTE = 60_000;

/**
 * Sonnenuntergang Köln (50,94° N, 6,96° O), UTC, auf die Minute gerundet.
 * Quelle: NOAA Solar Calculator (https://gml.noaa.gov/grad/solcalc/) bzw. dessen Tabellenformeln
 * (NOAA_Solar_Calculations_day.xls, Spalte „Sunset Time“), Zenit 90,833°:
 *   21.06.2026 21:50 MESZ = 19:50 UTC, 21.12.2026 16:28 MEZ = 15:28 UTC.
 */
const SUNSET_COLOGNE_JUNE = Date.parse('2026-06-21T19:50:00Z');
const SUNSET_COLOGNE_DECEMBER = Date.parse('2026-12-21T15:28:00Z');

const elevationAt = (ms: number, { lat, lng }: { lat: number; lng: number }) => sunElevation(new Date(ms), lat, lng);

describe('sunElevation (AK 14)', () => {
  test.each([
    ['21.06.', SUNSET_COLOGNE_JUNE],
    ['21.12.', SUNSET_COLOGNE_DECEMBER],
  ])('Köln am %s: 5 min vor Untergang über, 5 min danach unter −0,833°', (_day, sunset) => {
    expect(elevationAt(sunset - 5 * MINUTE, COLOGNE)).toBeGreaterThan(SUNSET_ELEVATION);
    expect(elevationAt(sunset + 5 * MINUTE, COLOGNE)).toBeLessThan(SUNSET_ELEVATION);
  });

  test.each([
    ['21.06.', SUNSET_COLOGNE_JUNE],
    ['21.12.', SUNSET_COLOGNE_DECEMBER],
  ])('Köln am %s: Untergang auf ±2 Minuten genau', (_day, sunset) => {
    expect(elevationAt(sunset - 2 * MINUTE, COLOGNE)).toBeGreaterThan(SUNSET_ELEVATION);
    expect(elevationAt(sunset + 2 * MINUTE, COLOGNE)).toBeLessThan(SUNSET_ELEVATION);
  });

  test('Plausibilität: Mittagshöhe in Köln zur Sommersonnenwende ≈ 90 − 50,94 + 23,44', () => {
    // Wahrer Mittag ≈ 12:00 − 4 min × 6,96 + Zeitgleichung ≈ 11:30 UTC
    const noon = Date.parse('2026-06-21T11:30:00Z');
    expect(elevationAt(noon, COLOGNE)).toBeCloseTo(90 - 50.94 + 23.44, 0);
  });
});

describe('Tromsø: Polartag und Polarnacht ohne Sonderfall (AK 15)', () => {
  const hoursOf = (isoDay: string) => Array.from({ length: 24 }, (_, h) => Date.parse(`${isoDay}T00:00:00Z`) + h * 60 * MINUTE);

  test('21.06.: zu jeder vollen Stunde hell', () => {
    let previous: Scheme | null = null;
    for (const ms of hoursOf('2026-06-21')) {
      expect(schemeForElevation(elevationAt(ms, TROMSO), null)).toBe('light');
      previous = schemeForElevation(elevationAt(ms, TROMSO), previous);
      expect(previous).toBe('light');
    }
  });

  test('21.12.: zu jeder vollen Stunde dunkel', () => {
    let previous: Scheme | null = null;
    for (const ms of hoursOf('2026-12-21')) {
      expect(schemeForElevation(elevationAt(ms, TROMSO), null)).toBe('dark');
      previous = schemeForElevation(elevationAt(ms, TROMSO), previous);
      expect(previous).toBe('dark');
    }
  });
});

describe('Hysterese (AK 16)', () => {
  test('bisher hell: −0,5° bleibt hell, −0,9° wird dunkel', () => {
    expect(schemeForElevation(-0.5, 'light')).toBe('light');
    expect(schemeForElevation(-0.9, 'light')).toBe('dark');
  });

  test('bisher dunkel: −0,3° bleibt dunkel, 0,1° wird hell', () => {
    expect(schemeForElevation(-0.3, 'dark')).toBe('dark');
    expect(schemeForElevation(0.1, 'dark')).toBe('light');
  });

  test('Grenzen: hell → dunkel bei genau −0,833°, dunkel → hell bei genau 0°', () => {
    expect(schemeForElevation(-0.833, 'light')).toBe('dark');
    expect(schemeForElevation(0, 'dark')).toBe('light');
  });

  test('ohne bisherigen Modus: < −0,833° dunkel, sonst hell', () => {
    expect(schemeForElevation(-0.9, null)).toBe('dark');
    expect(schemeForElevation(-0.833, null)).toBe('light');
    expect(schemeForElevation(-0.5, null)).toBe('light');
  });
});

describe('Vorrang der Wahl (AK 17)', () => {
  const night = schemeForElevation(elevationAt(SUNSET_COLOGNE_JUNE + 120 * MINUTE, COLOGNE), null);
  const day = schemeForElevation(elevationAt(SUNSET_COLOGNE_JUNE - 240 * MINUTE, COLOGNE), null);

  test('Voraussetzung: nachts dunkel, tagsüber hell nach Sonnenstand', () => {
    expect(night).toBe('dark');
    expect(day).toBe('light');
  });

  test('„light“ ergibt nachts hell, „dark“ tagsüber dunkel', () => {
    expect(effectiveMapScheme('light', night)).toBe('light');
    expect(effectiveMapScheme('dark', day)).toBe('dark');
  });

  test('„system“ folgt dem Sonnenstand (der Systemmodus ist kein Parameter)', () => {
    expect(effectiveMapScheme('system', night)).toBe('dark');
    expect(effectiveMapScheme('system', day)).toBe('light');
  });
});

describe('Standortquelle der Karte (AK 18)', () => {
  const route = [
    { lat: 50.0, lng: 7.0 },
    { lat: 51.0, lng: 8.0 },
  ];

  test('eigene Position wird bevorzugt', () => {
    expect(mapLocation({ lat: 48.1, lng: 11.6 }, route)).toEqual({ lat: 48.1, lng: 11.6 });
  });

  test('ohne eigene Position: Mittelpunkt der Routenpunkte', () => {
    expect(mapLocation(null, route)).toEqual({ lat: 50.5, lng: 7.5 });
    expect(mapLocation(undefined, route)).toEqual(regionCenter(regionForPoints(route)));
  });

  test('sonst DEFAULT_REGION', () => {
    expect(mapLocation(null, [])).toEqual({ lat: DEFAULT_REGION.latitude, lng: DEFAULT_REGION.longitude });
    expect(regionCenter(null)).toEqual({ lat: 50.45, lng: 6.95 });
  });
});
