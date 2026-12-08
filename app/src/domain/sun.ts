// Kartenmodus nach Sonnenstand (KONZEPT_V2.md 8.3: „blendet nachts nicht“). Rein und offline, ohne Paket.

/** Hell oder dunkel – für Oberfläche und Karten */
export type Scheme = 'light' | 'dark';

/** Gespeicherte Wahl im ☰-Menü der Startseite */
export type SchemePreference = 'system' | Scheme;

/** Bürgerlicher Sonnenuntergang: Oberkante der Sonne am Horizont inkl. Refraktion */
export const SUNSET_ELEVATION = -0.833;
/** Rückkehr nach hell erst bei voller Höhe 0°, damit die Karte um den Grenzwert nicht flackert */
export const SUNRISE_ELEVATION = 0;

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const MS_PER_DAY = 86_400_000;

/**
 * Sonnenhöhe in Grad über dem Horizont (ohne Refraktion) nach den NOAA-Näherungsformeln
 * (Julianisches Jahrhundert, Deklination, Zeitgleichung, Stundenwinkel; NOAA Solar Calculator).
 */
export function sunElevation(date: Date, lat: number, lng: number): number {
  const ms = date.getTime();
  const julianDay = ms / MS_PER_DAY + 2440587.5;
  const t = (julianDay - 2451545) / 36525;

  const meanLong = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center =
    Math.sin(rad(meanAnomaly)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * meanAnomaly)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * meanAnomaly)) * 0.000289;
  const trueLong = meanLong + center;
  const omega = 125.04 - 1934.136 * t;
  const apparentLong = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(rad(omega));
  const declination = deg(Math.asin(Math.sin(rad(obliquity)) * Math.sin(rad(apparentLong))));

  const y = Math.tan(rad(obliquity / 2)) ** 2;
  const equationOfTime =
    4 *
    deg(
      y * Math.sin(2 * rad(meanLong)) -
        2 * eccentricity * Math.sin(rad(meanAnomaly)) +
        4 * eccentricity * y * Math.sin(rad(meanAnomaly)) * Math.cos(2 * rad(meanLong)) -
        0.5 * y * y * Math.sin(4 * rad(meanLong)) -
        1.25 * eccentricity * eccentricity * Math.sin(2 * rad(meanAnomaly)),
    );

  const utcMinutes = (((ms % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / 60_000;
  const trueSolarTime = (((utcMinutes + equationOfTime + 4 * lng) % 1440) + 1440) % 1440;
  let hourAngle = trueSolarTime / 4 - 180;
  if (hourAngle < -180) hourAngle += 360;

  const cosZenith =
    Math.sin(rad(lat)) * Math.sin(rad(declination)) + Math.cos(rad(lat)) * Math.cos(rad(declination)) * Math.cos(rad(hourAngle));
  const zenith = deg(Math.acos(Math.max(-1, Math.min(1, cosZenith))));
  return 90 - zenith;
}

/**
 * Kartenmodus aus der Sonnenhöhe mit Hysterese: hell → dunkel bei ≤ −0,833°, dunkel → hell erst bei ≥ 0°.
 * Ohne bisherigen Modus: < −0,833° dunkel, sonst hell. Polartag/-nacht ergeben sich ohne Sonderfall.
 */
export function schemeForElevation(elevation: number, previous: Scheme | null): Scheme {
  if (previous === 'light') return elevation <= SUNSET_ELEVATION ? 'dark' : 'light';
  if (previous === 'dark') return elevation >= SUNRISE_ELEVATION ? 'light' : 'dark';
  return elevation < SUNSET_ELEVATION ? 'dark' : 'light';
}

/** Wirksamer Kartenmodus: manuelle Wahl vor Sonnenstand. Der Systemmodus spielt für Karten keine Rolle. */
export function effectiveMapScheme(preference: SchemePreference, bySun: Scheme): Scheme {
  return preference === 'system' ? bySun : preference;
}
