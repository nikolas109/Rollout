// Edge Functions "geocode" und "route" (B-10): Netzfehler ergeben 502 mit CORS-Headern, Begrenzung pro Person mit 429.
// Die Logik liegt in handler.ts ohne Deno-Globals und läuft daher unter Node.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, userIdFromAuthorization } from '../functions/_shared/http.ts';
import { createGeocodeHandler } from '../functions/geocode/handler.ts';
import { createRouteHandler } from '../functions/route/handler.ts';

const tokenFor = (sub: string) => {
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `Bearer ${b64({ alg: 'HS256' })}.${b64({ sub, role: 'authenticated' })}.signatur`;
};

const post = (body: unknown, user = 'anna') =>
  new Request('https://example.test/fn', {
    method: 'POST',
    headers: { Authorization: tokenFor(user), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const networkDown = async (): Promise<Response> => {
  throw new TypeError('error sending request: dns error');
};

const geocodeBody = { text: 'Nürburgring' };
const routeBody = { coordinates: [[7.1, 50.73], [6.947, 50.335]] };

const handlers = [
  { name: 'geocode', create: createGeocodeHandler, body: geocodeBody },
  { name: 'route', create: createRouteHandler, body: routeBody },
] as const;

const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = original;
  }
};

for (const { name, create, body } of handlers) {
  describe(`Edge Function ${name}`, () => {
    test('Netzfehler beim Upstream: 502 mit CORS-Header und deutscher Meldung statt Absturz', async () => {
      const handler = create({ getApiKey: () => 'key', fetchImpl: networkDown });
      const response = await quiet(() => handler(post(body)));
      assert.equal(response.status, 502);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      assert.equal(response.headers.get('Content-Type'), 'application/json');
      assert.match((await response.json()).error, /nicht erreichbar/);
    });

    test('Begrenzung pro Person: 429 mit Retry-After und CORS; andere Personen bleiben unberührt', async () => {
      let calls = 0;
      const fetchImpl = async () => {
        calls++;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      };
      const handler = create({ getApiKey: () => 'key', fetchImpl, limiter: createRateLimiter({ limit: 2, windowMs: 60_000 }) });
      assert.notEqual((await quiet(() => handler(post(body, 'anna')))).status, 429);
      assert.notEqual((await quiet(() => handler(post(body, 'anna')))).status, 429);
      const limited = await handler(post(body, 'anna'));
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get('Access-Control-Allow-Origin'), '*');
      assert.ok(Number(limited.headers.get('Retry-After')) > 0);
      assert.match((await limited.json()).error, /Zu viele Anfragen/);
      assert.equal(calls, 2, 'begrenzte Anfrage erreicht den Upstream nicht');

      assert.notEqual((await quiet(() => handler(post(body, 'ben')))).status, 429);
    });

    test('OPTIONS (CORS-Preflight) zählt nicht zur Begrenzung', async () => {
      const handler = create({ getApiKey: () => 'key', fetchImpl: networkDown, limiter: createRateLimiter({ limit: 1, windowMs: 60_000 }) });
      for (let i = 0; i < 3; i++) {
        const response = await handler(new Request('https://example.test/fn', { method: 'OPTIONS' }));
        assert.equal(response.status, 200);
      }
    });
  });
}

describe('createRateLimiter', () => {
  test('festes Zeitfenster: nach Ablauf wieder frei', () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
    assert.deepEqual(limiter('a', 0), { allowed: true });
    assert.deepEqual(limiter('a', 100), { allowed: true });
    assert.deepEqual(limiter('a', 400), { allowed: false, retryAfterS: 1 });
    assert.deepEqual(limiter('a', 1000), { allowed: true });
  });
});

describe('userIdFromAuthorization', () => {
  test('liest sub aus dem Bearer-Token; ungültige oder fehlende Tokens ergeben null', () => {
    assert.equal(userIdFromAuthorization(tokenFor('1234-abcd')), '1234-abcd');
    assert.equal(userIdFromAuthorization(null), null);
    assert.equal(userIdFromAuthorization('Bearer kaputt'), null);
    assert.equal(userIdFromAuthorization('Bearer a.###.c'), null);
    // Öffentlicher Schlüssel ohne sub
    const anonKey = `Bearer ${Buffer.from('{}').toString('base64url')}.${Buffer.from('{"role":"anon"}').toString('base64url')}.x`;
    assert.equal(userIdFromAuthorization(anonKey), null);
  });
});

// QA-Befund: Anfragen ohne sub teilten sich einen gemeinsamen Zähler; die Map wurde erst ab 10.000 Einträgen
// und dann bei jeder Anfrage vollständig durchlaufen.
for (const { name, create, body } of handlers) {
  describe(`Edge Function ${name}: Anfragen ohne Nutzer-ID`, () => {
    const anonKey = `Bearer ${Buffer.from('{}').toString('base64url')}.${Buffer.from('{"role":"anon"}').toString('base64url')}.x`;
    for (const [label, authorization] of [['öffentlicher Schlüssel ohne sub', anonKey], ['ohne Authorization', null]] as const) {
      test(`${label}: 401 mit CORS und deutscher Meldung, ohne Upstream und ohne Zählereintrag`, async () => {
        let calls = 0;
        const fetchImpl = async () => {
          calls++;
          return new Response('{}', { status: 200 });
        };
        const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
        const handler = create({ getApiKey: () => 'key', fetchImpl, limiter });
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authorization) headers.Authorization = authorization;
        for (let i = 0; i < 3; i++) {
          const response = await handler(
            new Request('https://example.test/fn', { method: 'POST', headers, body: JSON.stringify(body) }),
          );
          assert.equal(response.status, 401);
          assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
          assert.equal(response.headers.get('Content-Type'), 'application/json');
          assert.match((await response.json()).error, /melde dich an/);
        }
        assert.equal(calls, 0);
        assert.equal(limiter.size(), 0, 'kein gemeinsamer Bucket für Anfragen ohne Anmeldung');
        // Angemeldete Personen sind davon unberührt
        assert.notEqual((await quiet(() => handler(post(body, 'anna')))).status, 401);
      });
    }
  });
}

describe('createRateLimiter: Aufräumen', () => {
  test('abgelaufene Einträge verschwinden nach einem Fensterwechsel, auch unter 10.000 Einträgen', () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000 });
    for (let i = 0; i < 100; i++) limiter(`person-${i}`, 0);
    assert.equal(limiter.size(), 100);
    limiter('neu', 1000);
    assert.equal(limiter.size(), 1, 'nur der neue Eintrag bleibt');
  });

  test('innerhalb eines Fensters kein Scan pro Anfrage: die Map wird höchstens einmal pro Fenster durchlaufen', () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000 });
    limiter('start', 0);
    for (let i = 0; i < 50; i++) limiter(`a-${i}`, 10);
    // Alle Einträge sind ab 1010 abgelaufen. Der Durchlauf bei 1000 entfernt nur "start" (a-* sind noch gültig).
    limiter('b-0', 1000);
    assert.equal(limiter.size(), 51);
    // Bis 2000 läuft kein weiterer Durchlauf, obwohl a-* inzwischen abgelaufen sind
    for (let i = 1; i < 20; i++) limiter(`b-${i}`, 1500);
    assert.equal(limiter.size(), 70);
    // Nächster Fensterwechsel räumt alles Abgelaufene auf (a-*, b-0); b-1..b-19 sind noch gültig
    limiter('c', 2000);
    assert.equal(limiter.size(), 20);
  });

  test('Zählung bleibt nach dem Aufräumen korrekt', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 });
    assert.deepEqual(limiter('a', 0), { allowed: true });
    assert.deepEqual(limiter('b', 1000), { allowed: true });
    assert.deepEqual(limiter('b', 1500), { allowed: false, retryAfterS: 1 });
    assert.deepEqual(limiter('a', 1500), { allowed: true });
  });
});
