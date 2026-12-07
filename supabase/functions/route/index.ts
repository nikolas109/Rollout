// Edge Function "route": berechnet eine Autoroute über OpenRouteService (KONZEPT_V2.md 6.3, 7.1).
// Der API-Key bleibt serverseitig (Secret ORS_API_KEY) und gelangt nicht in die App.
//
// Request:  POST { "coordinates": [[lng, lat], [lng, lat], ...] }   (2–25 Punkte)
// Response: { "geometry": GeoJSON-LineString, "distance_m": number, "duration_s": number,
//             "steps": [{ "instruction", "distance_m", "duration_s", "type", "name", "location": [lng, lat] }] }

// api.openrouteservice.org ist seit Nov. 2026 abgeschaltet (410 Gone); neue Basis ist api.heigit.org
const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  );
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Nur POST erlaubt.' }, 405);

  const apiKey = Deno.env.get('ORS_API_KEY');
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

  const orsResponse = await fetch(ORS_URL, {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/geo+json, application/json',
    },
    body: JSON.stringify({ coordinates, instructions: true, language: 'de', units: 'm' }),
  });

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
});
