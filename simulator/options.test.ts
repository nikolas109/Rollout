// B-11: Prüfung der Simulator-Optionen und robustes Abonnieren des Kanals
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subscribePrivateChannel, type ChannelClient, type SubscribableChannel } from './channel.ts';
import { DEFAULT_DRIVERS, LAG_DRIVER, parseOptions } from './options.ts';

test('Standardwerte ohne Optionen: 80 km/h, 60 s, 250 m, vier Fahrzeuge mit Lea am Ende', () => {
  const result = parseOptions({});
  assert.ok(result.ok);
  assert.equal(result.options.speedKmh, 80);
  assert.equal(result.options.speedMps, 80 / 3.6);
  assert.equal(result.options.holdS, 60);
  assert.equal(result.options.spacingM, 250);
  assert.deepEqual(result.options.profiles, [...DEFAULT_DRIVERS.slice(0, 3), LAG_DRIVER]);
});

test('--speed abc, leer, 0 oder negativ wird mit verständlicher Meldung abgelehnt (kein NaN)', () => {
  for (const speed of ['abc', '', '0', '-20', 'Infinity']) {
    const result = parseOptions({ speed });
    assert.equal(result.ok, false, `--speed ${speed}`);
    if (!result.ok) assert.match(result.error, /--speed/);
  }
});

test('--hold, --spacing und --vehicles werden ebenfalls geprüft', () => {
  assert.equal(parseOptions({ hold: 'x' }).ok, false);
  assert.equal(parseOptions({ hold: '-1' }).ok, false);
  assert.equal(parseOptions({ spacing: 'weit' }).ok, false);
  assert.equal(parseOptions({ vehicles: 'drei' }).ok, false);
  assert.equal(parseOptions({ vehicles: '2.5' }).ok, false);
  assert.equal(parseOptions({ vehicles: '0' }).ok, false);
  assert.equal(parseOptions({ hold: '0' }).ok, true);
});

test('--vehicles über der Standardbesetzung wird wie bisher auf das Maximum begrenzt', () => {
  const result = parseOptions({ vehicles: '99' });
  assert.ok(result.ok);
  assert.equal(result.options.profiles.length, DEFAULT_DRIVERS.length + 1);
});

test('--drivers mit doppelten Namen wird abgelehnt (sonst gemeinsame Sitzung)', () => {
  const result = parseOptions({ drivers: 'Julian=BMW M2,Maxi=Lexus IS200,Julian=Golf' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /doppelte Namen: Julian/);
});

test('--drivers mit eindeutigen Namen wird übernommen', () => {
  const result = parseOptions({ drivers: 'Julian=BMW M2, Maxi' });
  assert.ok(result.ok);
  assert.deepEqual(
    result.options.profiles.map((p) => [p.name, p.model]),
    [
      ['Julian', 'BMW M2'],
      ['Maxi', null],
    ],
  );
  assert.equal(parseOptions({ drivers: '=Golf' }).ok, false);
});

type FakeChannel = SubscribableChannel & { topic: string };

function fakeClient(options: { setAuthError?: Error; state?: string }): ChannelClient<FakeChannel> {
  return {
    realtime: { setAuth: () => (options.setAuthError ? Promise.reject(options.setAuthError) : Promise.resolve()) },
    channel: (topic) => ({
      topic,
      subscribe: (cb) => setTimeout(() => cb(options.state ?? 'SUBSCRIBED'), 0),
    }),
  };
}

test('Fehler aus setAuth landet als Ablehnung in der Promise (keine unbehandelte Ablehnung)', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    await assert.rejects(subscribePrivateChannel(fakeClient({ setAuthError: new Error('Token abgelaufen') }), 'convoy:x', 'Lea'), /Token abgelaufen/);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Kanal: SUBSCRIBED liefert den Kanal, CHANNEL_ERROR lehnt ab, ausbleibende Antwort läuft in den Timeout', async () => {
  const channel = await subscribePrivateChannel(fakeClient({}), 'convoy:x', 'Lea');
  assert.equal(channel.topic, 'convoy:x');
  await assert.rejects(subscribePrivateChannel(fakeClient({ state: 'CHANNEL_ERROR' }), 'convoy:x', 'Lea'), /CHANNEL_ERROR/);
  await assert.rejects(subscribePrivateChannel(fakeClient({ state: 'JOINING' }), 'convoy:x', 'Lea', 20), /Kanal-Timeout für Lea/);
});
