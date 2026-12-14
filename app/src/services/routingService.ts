import { Linking, Platform } from 'react-native';
import { haversineMeters, toLngLat, type LatLng } from '@/domain/geo';
import { FALLBACK_SPEED_MPS } from '@/domain/mainRoute';
import { supabase } from '@/lib/supabase';
import type { RouteResult } from '@/lib/types';

/** Fallback ohne Routing-Dienst: gerade Linie + geschätzte Fahrzeit (Risiko A3 / Abschnitt 13). */
export function straightLineRoute(points: LatLng[]): RouteResult {
  let distance = 0;
  for (let i = 1; i < points.length; i++) distance += haversineMeters(points[i - 1], points[i]);
  return {
    geometry: { type: 'LineString', coordinates: points.map(toLngLat) },
    distance_m: distance,
    duration_s: distance / FALLBACK_SPEED_MPS,
    steps: [],
    approximate: true,
  };
}

/** Route über die Edge Function "route" (OpenRouteService); bei Fehlern Luftlinie. */
export async function calculateRoute(points: LatLng[]): Promise<RouteResult> {
  if (points.length < 2) throw new Error('Für eine Route werden mindestens zwei Punkte benötigt.');
  try {
    const { data, error } = await supabase.functions.invoke('route', {
      body: { coordinates: points.map(toLngLat) },
    });
    if (error) throw error;
    if (!data?.geometry?.coordinates?.length) throw new Error('Leere Route');
    return { ...(data as Omit<RouteResult, 'approximate'>), approximate: false };
  } catch (error) {
    console.warn('Routing-Dienst nicht verfügbar, nutze Luftlinie:', error);
    return straightLineRoute(points);
  }
}

export type PlaceSuggestion = { label: string; name: string; lat: number; lng: number };

/** Adresssuche mit Vorschlägen über die Edge Function "geocode" (HeiGIT/Pelias). */
export async function searchPlaces(text: string, focus?: LatLng): Promise<PlaceSuggestion[]> {
  const { data, error } = await supabase.functions.invoke('geocode', { body: { text, focus } });
  if (error) throw error;
  return (data?.results ?? []) as PlaceSuggestion[];
}

/** Fallback-Navigation per Deeplink in Google Maps / Apple Karten (Abschnitt 6.3) */
export async function openInMapsApp(target: LatLng, label: string) {
  const coords = `${target.lat},${target.lng}`;
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${coords}&dirflg=d&q=${encodeURIComponent(label)}`
      : `google.navigation:q=${coords}`;
  const fallback = `https://www.google.com/maps/dir/?api=1&destination=${coords}&travelmode=driving`;
  try {
    await Linking.openURL(url);
  } catch {
    await Linking.openURL(fallback);
  }
}
