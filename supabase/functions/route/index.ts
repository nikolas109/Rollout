// Edge Function "route": berechnet eine Autoroute über OpenRouteService (KONZEPT_V2.md 6.3, 7.1).
// Der API-Key bleibt serverseitig (Secret ORS_API_KEY) und gelangt nicht in die App.
// Logik, Request- und Response-Format: handler.ts
import { createRouteHandler } from './handler.ts';

Deno.serve(createRouteHandler({ getApiKey: () => Deno.env.get('ORS_API_KEY'), fetchImpl: fetch }));
