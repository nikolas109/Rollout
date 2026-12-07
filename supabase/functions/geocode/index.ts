// Edge Function "geocode": Adresssuche mit Vorschlägen beim Tippen über HeiGIT/Pelias (gleicher Key wie "route").
//
// Request:  POST { "text": "Nürburgring", "focus": { "lat": 50.4, "lng": 6.9 } }   (focus optional)
// Response: { "results": [{ "label": "Nürburgring, Nürburg, RP, Deutschland", "name": "Nürburgring", "lat": ..., "lng": ... }] }

const GEOCODE_URL = 'https://api.heigit.org/pelias/v1/autocomplete';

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Nur POST erlaubt.' }, 405);

  const apiKey = Deno.env.get('ORS_API_KEY');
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

  const response = await fetch(`${GEOCODE_URL}?${params}`, {
    headers: { Authorization: apiKey, Accept: 'application/json' },
  });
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
});
