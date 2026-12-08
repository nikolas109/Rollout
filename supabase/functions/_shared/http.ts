// Gemeinsame Hilfen der Edge Functions "geocode" und "route". Ohne Deno-Globals, damit sie unter Node testbar sind
// (supabase/tests/edge-functions.test.ts).

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...headers },
  });
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** fetch ohne Ausnahme: null bei Netzfehlern (DNS, Timeout, Verbindungsabbruch) */
export async function fetchUpstream(fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    console.error('Upstream nicht erreichbar', url.split('?')[0], error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Nutzer-ID (sub) aus dem Bearer-Token. Die Signatur prüft bereits das Supabase-Gateway (verify_jwt);
 * hier wird das Token nur gelesen, um pro Person zu begrenzen.
 */
export function userIdFromAuthorization(header: string | null): string | null {
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1];
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4)));
    return typeof claims?.sub === 'string' && claims.sub.length > 0 ? claims.sub : null;
  } catch {
    return null;
  }
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterS: number };

export type RateLimiter = ((key: string, now?: number) => RateLimitResult) & {
  /** Anzahl gespeicherter Zeitfenster (macht das Aufräumen testbar) */
  size: () => number;
};

/**
 * Feste Zeitfenster je Schlüssel, im Speicher der Funktionsinstanz (best effort): Jede Instanz zählt für sich,
 * nach einem Kaltstart beginnt die Zählung neu. Abgelaufene Einträge werden höchstens einmal pro Fensterlänge
 * in einem Durchlauf aufgeräumt: kein Scan pro Anfrage, und die Map hält nur Schlüssel der letzten zwei Fenster.
 */
export function createRateLimiter({ limit, windowMs }: { limit: number; windowMs: number }): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  let lastSweep: number | null = null;
  const check = (key: string, now = Date.now()): RateLimitResult => {
    if (lastSweep === null) {
      lastSweep = now;
    } else if (now - lastSweep >= windowMs) {
      for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
      lastSweep = now;
    }
    const current = windows.get(key);
    if (!current || now - current.start >= windowMs) {
      windows.set(key, { start: now, count: 1 });
      return { allowed: true };
    }
    if (current.count >= limit) {
      return { allowed: false, retryAfterS: Math.max(1, Math.ceil((current.start + windowMs - now) / 1000)) };
    }
    current.count++;
    return { allowed: true };
  };
  return Object.assign(check, { size: () => windows.size });
}

/**
 * Antwort für Anfragen ohne Nutzer-ID (z. B. nur mit dem öffentlichen Schlüssel). Ein gemeinsamer Zähler für alle
 * solchen Anfragen ließe einen einzelnen Aufrufer alle anderen ausbremsen, deshalb werden sie abgewiesen.
 */
export function unauthorized(): Response {
  return json({ error: 'Bitte melde dich an, um diese Funktion zu nutzen.' }, 401);
}

export function tooManyRequests(retryAfterS: number): Response {
  return json(
    { error: `Zu viele Anfragen. Bitte warte ${retryAfterS} Sekunden und versuche es dann erneut.` },
    429,
    { 'Retry-After': String(retryAfterS) },
  );
}
