// QA zu Befund 4: 401 ohne sub darf den CORS-Preflight nicht brechen; das Aufräumen darf die Zählung im laufenden
// Fenster nicht verfälschen.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../functions/_shared/http.ts';
import { createGeocodeHandler } from '../functions/geocode/handler.ts';
import { createRouteHandler } from '../functions/route/handler.ts';

const failIfCalled = async (): Promise<Response> => {
  throw new Error('Upstream darf nicht aufgerufen werden');
};

for (const [name, create] of [
  ['geocode', createGeocodeHandler],
  ['route', createRouteHandler],
] as const) {
  describe(`QA Edge Function ${name}: Preflight und Methoden ohne Anmeldung`, () => {
    test('OPTIONS ohne Authorization: 200 mit allen CORS-Headern, kein Zählereintrag', async () => {
      const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
      const handler = create({ getApiKey: () => 'key', fetchImpl: failIfCalled, limiter });
      const response = await handler(
        new Request('https://example.test/fn', {
          method: 'OPTIONS',
          headers: { Origin: 'http://localhost:8081', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type' },
        }),
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/);
      assert.match(response.headers.get('Access-Control-Allow-Methods') ?? '', /POST/);
      assert.equal(limiter.size(), 0);
    });

    test('Anfrage mit leerem sub oder sub als Zahl: 401, kein Bucket', async () => {
      const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
      const handler = create({ getApiKey: () => 'key', fetchImpl: failIfCalled, limiter });
      for (const claims of [{ sub: '' }, { sub: 42 }, { role: 'service_role' }]) {
        const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
        const response = await handler(
          new Request('https://example.test/fn', {
            method: 'POST',
            headers: { Authorization: `Bearer ${b64({ alg: 'HS256' })}.${b64(claims)}.sig`, 'Content-Type': 'application/json' },
            body: '{}',
          }),
        );
        assert.equal(response.status, 401, JSON.stringify(claims));
        assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      }
      assert.equal(limiter.size(), 0);
    });
  });
}

describe('QA createRateLimiter: Aufräumen verfälscht das laufende Fenster nicht', () => {
  test('ein Eintrag, dessen Fenster beim Aufräumen noch läuft, behält seinen Zähler', () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
    limiter('start', 0); // setzt lastSweep = 0
    assert.deepEqual(limiter('x', 500), { allowed: true });
    assert.deepEqual(limiter('x', 600), { allowed: true });
    // Aufräumen bei 1000: x (Start 500) ist noch gültig und darf nicht zurückgesetzt werden
    limiter('anderer', 1000);
    assert.deepEqual(limiter('x', 1200), { allowed: false, retryAfterS: 1 });
    assert.deepEqual(limiter('x', 1499), { allowed: false, retryAfterS: 1 });
    // Genau bei Ablauf wieder frei
    assert.deepEqual(limiter('x', 1500), { allowed: true });
  });

  test('ein Eintrag, der genau beim Aufräumen abläuft, wird entfernt und startet frisch', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 });
    assert.deepEqual(limiter('a', 0), { allowed: true });
    assert.deepEqual(limiter('a', 999), { allowed: false, retryAfterS: 1 });
    assert.deepEqual(limiter('a', 1000), { allowed: true });
    assert.equal(limiter.size(), 1);
    assert.deepEqual(limiter('a', 1999), { allowed: false, retryAfterS: 1 });
  });

  test('Map bleibt bei vielen Schlüsseln über viele Fenster begrenzt (höchstens zwei Fenster)', () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000 });
    let max = 0;
    for (let t = 0; t < 20_000; t += 10) {
      limiter(`k-${t}`, t);
      max = Math.max(max, limiter.size());
    }
    // 100 neue Schlüssel pro Fenster; ohne Aufräumen wären es 2000
    assert.ok(max <= 200, `maximal ${max} Einträge`);
  });
});
