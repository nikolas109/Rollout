// Logik der Edge Function "geocode" (ohne Deno-Globals, testbar unter Node). Einstieg: index.ts
//
// Request:  POST { "text": "Nürburgring", "focus": { "lat": 50.4, "lng": 6.9 } }   (focus optional)
// Response: { "results": [{ "label": "Nürburgring, Nürburg, RP, Deutschland", "name": "Nürburgring", "lat": ..., "lng": ... }] }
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

const GEOCODE_URL = 'https://api.heigit.org/pelias/v1/autocomplete';

/** Vorschläge beim Tippen (in der App entprellt): großzügig, aber begrenzt */
export const GEOCODE_LIMIT = { limit: 60, windowMs: 60_000 };

export function createGeocodeHandler({
  getApiKey,
  fetchImpl,
  limiter = createRateLimiter(GEOCODE_LIMIT),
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

    let text: unknown;
    let focus: { lat?: unknown; lng?: unknown } | undefined;
    try {
      ({ text, focus } = await req.json());
    } catch {
      return json({ error: 'Ungültiges JSON.' }, 400);
    }
    if (typeof text !== 'string' || text.trim().length < 3 || text.length > 100) {
      return json({ error: 'text muss 3–100 Zeichen lang sein.' }, 400);
    }

    const params = new URLSearchParams({ text: text.trim(), lang: 'de', size: '6', 'boundary.country': 'DEU' });
    if (focus && Number.isFinite(focus.lat) && Number.isFinite(focus.lng)) {
      params.set('focus.point.lat', String(focus.lat));
      params.set('focus.point.lon', String(focus.lng));
    }

    const response = await fetchUpstream(fetchImpl, `${GEOCODE_URL}?${params}`, {
      headers: { Authorization: apiKey, Accept: 'application/json' },
    });
    if (!response) return json({ error: 'Adresssuche nicht erreichbar. Bitte prüfe die Verbindung und versuche es erneut.' }, 502);
    if (!response.ok) {
      console.error('Geocoding-Fehler', response.status, (await response.text()).slice(0, 300));
      return json({ error: 'Adresssuche nicht erreichbar.', status: response.status }, 502);
    }

    const data = await response.json();
    // deno-lint-ignore no-explicit-any
    const results = (data?.features ?? []).map((feature: any) => ({
      label: feature.properties?.label ?? feature.properties?.name ?? 'Unbekannter Ort',
      name: feature.properties?.name ?? feature.properties?.label ?? 'Unbekannter Ort',
      lat: feature.geometry?.coordinates?.[1],
      lng: feature.geometry?.coordinates?.[0],
    })).filter((r: { lat: unknown; lng: unknown }) => Number.isFinite(r.lat) && Number.isFinite(r.lng));

    return json({ results });
  };
}
