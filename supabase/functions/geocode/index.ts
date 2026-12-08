// Edge Function "geocode": Adresssuche mit Vorschlägen beim Tippen über HeiGIT/Pelias (gleicher Key wie "route").
// Logik, Request- und Response-Format: handler.ts
import { createGeocodeHandler } from './handler.ts';

Deno.serve(createGeocodeHandler({ getApiKey: () => Deno.env.get('ORS_API_KEY'), fetchImpl: fetch }));
