export type LatLng = { lat: number; lng: number };

/** GeoJSON-Koordinate: [Längengrad, Breitengrad] */
export type LngLatTuple = [number, number];

export const EARTH_RADIUS_M = 6_371_000;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Haversine-Distanz zwischen zwei GPS-Punkten in Metern (KONZEPT_V2.md 7.5, Schritt 1). */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function fromLngLat([lng, lat]: LngLatTuple): LatLng {
  return { lat, lng };
}

export function toLngLat({ lat, lng }: LatLng): LngLatTuple {
  return [lng, lat];
}

export function polylineLengthMeters(line: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += haversineMeters(line[i - 1], line[i]);
  return total;
}

export type Projection = {
  /** Zurückgelegte Strecke entlang der Route bis zum Lotfußpunkt */
  distanceAlongM: number;
  /** Abstand des Punktes zur Route */
  offsetM: number;
  segmentIndex: number;
  point: LatLng;
};

/**
 * Orthogonale Projektion eines Punktes auf eine Polylinie (KONZEPT_V2.md 7.5, Schritt 2).
 * Für die kurzen Segmente einer Autoroute genügt eine lokale äquirektanguläre Näherung.
 */
export function projectOntoPolyline(point: LatLng, line: LatLng[]): Projection | null {
  if (line.length === 0) return null;
  if (line.length === 1) {
    return { distanceAlongM: 0, offsetM: haversineMeters(point, line[0]), segmentIndex: 0, point: line[0] };
  }

  let best: Projection | null = null;
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const cosLat = Math.cos(toRad((a.lat + b.lat) / 2));
    const bx = (b.lng - a.lng) * cosLat;
    const by = b.lat - a.lat;
    const px = (point.lng - a.lng) * cosLat;
    const py = point.lat - a.lat;
    const lenSq = bx * bx + by * by;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
    const foot = { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
    const segmentLength = haversineMeters(a, b);
    const offset = haversineMeters(point, foot);
    if (!best || offset < best.offsetM) {
      best = { distanceAlongM: walked + t * segmentLength, offsetM: offset, segmentIndex: i, point: foot };
    }
    walked += segmentLength;
  }
  return best;
}

/** Punkt in einer bestimmten Entfernung entlang der Polylinie (für Simulator und Tests). */
export function pointAlongPolyline(line: LatLng[], distanceM: number): LatLng {
  if (line.length === 0) throw new Error('Leere Polylinie');
  if (distanceM <= 0) return line[0];
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const segment = haversineMeters(line[i - 1], line[i]);
    if (walked + segment >= distanceM) {
      const t = segment === 0 ? 0 : (distanceM - walked) / segment;
      return {
        lat: line[i - 1].lat + t * (line[i].lat - line[i - 1].lat),
        lng: line[i - 1].lng + t * (line[i].lng - line[i - 1].lng),
      };
    }
    walked += segment;
  }
  return line[line.length - 1];
}

/** Fahrtrichtung von a nach b in Grad (0 = Norden, im Uhrzeigersinn). */
export function bearingDegrees(a: LatLng, b: LatLng): number {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Kartenausschnitt, der alle Punkte enthält (mit Rand). */
export function regionForPoints(points: LatLng[], paddingFactor = 1.4) {
  if (points.length === 0) return null;
  // Schleife statt Math.min(...array): Spread überschreitet bei sehr langen Routen das Argument-Limit (Stack-Überlauf)
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const { lat, lng } of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(0.01, (maxLat - minLat) * paddingFactor),
    longitudeDelta: Math.max(0.01, (maxLng - minLng) * paddingFactor),
  };
}

export type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

/** Kartenausschnitt, wenn noch keine Punkte bekannt sind (Eifel/Rheinland) */
export const DEFAULT_REGION: Region = { latitude: 50.45, longitude: 6.95, latitudeDelta: 0.8, longitudeDelta: 0.8 };

/** Mittelpunkt eines Kartenausschnitts; ohne Ausschnitt der von DEFAULT_REGION */
export function regionCenter(region: Region | null | undefined): LatLng {
  const { latitude, longitude } = region ?? DEFAULT_REGION;
  return { lat: latitude, lng: longitude };
}

/**
 * Standort für den Sonnenstand einer Karte: (1) eigene Position, (2) Mittelpunkt der Punkte (Route, Wegpunkte,
 * Positionen), (3) Mittelpunkt von DEFAULT_REGION.
 */
export function mapLocation(own: LatLng | null | undefined, points: LatLng[] = []): LatLng {
  if (own) return { lat: own.lat, lng: own.lng };
  return regionCenter(regionForPoints(points));
}
