// Logik der Edge Function "route" (ohne Deno-Globals, testbar unter Node). Einstieg: index.ts
// Berechnet eine Autoroute über OpenRouteService (KONZEPT_V2.md 6.3, 7.1). Der API-Key bleibt serverseitig.
//
// Request:  POST { "coordinates": [[lng, lat], [lng, lat], ...] }   (2–25 Punkte)
// Response: { "geometry": GeoJSON-LineString, "distance_m": number, "duration_s": number,
//             "steps": [{ "instruction", "distance_m", "duration_s", "type", "name", "location": [lng, lat] }] }
import {
  corsHeaders,
  createRateLimiter,
  fetchUpstream,
  json,
  tooManyRequests,
  unauthorized,
  userIdFromAuthorization,
  type FetchLike,
  type RateLimiter,
} from '../_shared/http.ts';

// api.openrouteservice.org ist seit Nov. 2026 abgeschaltet (410 Gone); neue Basis ist api.heigit.org
const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';

/** Routen werden selten berechnet (Planung, Navigation höchstens alle 30 s) */
export const ROUTE_LIMIT = { limit: 20, windowMs: 60_000 };

function isCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  );
}

export function createRouteHandler({
  getApiKey,
  fetchImpl,
  limiter = createRateLimiter(ROUTE_LIMIT),
}: {
  getApiKey: () => string | undefined;
  fetchImpl: FetchLike;
  limiter?: RateLimiter;
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'Nur POST erlaubt.' }, 405);

    const userId = userIdFromAuthorization(req.headers.get('Authorization'));
    if (!userId) return unauthorized();
    const limit = limiter(userId);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterS);

    const apiKey = getApiKey();
    if (!apiKey) return json({ error: 'ORS_API_KEY ist nicht gesetzt.' }, 503);

    let coordinates: unknown;
    try {
      ({ coordinates } = await req.json());
    } catch {
      return json({ error: 'Ungültiges JSON.' }, 400);
    }
    if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 25 || !coordinates.every(isCoordinate)) {
      return json({ error: 'coordinates muss 2–25 Punkte im Format [lng, lat] enthalten.' }, 400);
    }

    const orsResponse = await fetchUpstream(fetchImpl, ORS_URL, {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify({ coordinates, instructions: true, language: 'de', units: 'm' }),
    });
    if (!orsResponse) return json({ error: 'Routing-Dienst nicht erreichbar. Bitte prüfe die Verbindung und versuche es erneut.' }, 502);
    if (!orsResponse.ok) {
      const detail = await orsResponse.text();
      console.error('ORS-Fehler', orsResponse.status, detail);
      return json({ error: 'Routing-Dienst nicht erreichbar.', status: orsResponse.status }, 502);
    }

    const data = await orsResponse.json();
    const feature = data?.features?.[0];
    if (!feature?.geometry) return json({ error: 'Keine Route gefunden.' }, 404);

    const line: [number, number][] = feature.geometry.coordinates;
    // deno-lint-ignore no-explicit-any
    const steps = (feature.properties?.segments ?? []).flatMap((segment: any) =>
      // deno-lint-ignore no-explicit-any
      (segment.steps ?? []).map((step: any) => ({
        instruction: step.instruction,
        distance_m: step.distance,
        duration_s: step.duration,
        type: step.type,
        name: step.name,
        location: line[step.way_points?.[0] ?? 0],
      })),
    );

    return json({
      geometry: { type: 'LineString', coordinates: line },
      distance_m: feature.properties?.summary?.distance ?? 0,
      duration_s: feature.properties?.summary?.duration ?? 0,
      steps: steps.slice(0, 100),
    });
  };
}
