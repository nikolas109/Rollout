import { convoySpeedMps, DEMO_CATCH_UP_DONE_M, DEMO_FALLBACK_SPEED_MPS, DEMO_START_GAP_M, demoStartProgress, stepDemo } from '../demoDrive';
import { REJOIN_DISTANCE_M } from '../navigation';
import { activeQuickStatus, QUICK_STATUS_TTL_MS } from '../quickStatus';
import { ANNOUNCE_EARLY_M, isAnnounceableStep, nextAnnouncement, spokenDistance, stepKey } from '../speech';

describe('Demo-Fahrt', () => {
  test('startet hinter dem letzten Fahrzeug – nah genug, um als "in der Kolonne" zu gelten', () => {
    expect(demoStartProgress([2000, 1500, 1750])).toBe(1400);
    expect(DEMO_START_GAP_M).toBeLessThan(REJOIN_DISTANCE_M);
    expect(demoStartProgress([50])).toBe(0);
    expect(demoStartProgress([])).toBe(0);
  });

  test('fährt mit dem Median-Tempo der Kolonne mit', () => {
    expect(convoySpeedMps([20, 22, 0, null, 21])).toBe(20.5);
    expect(convoySpeedMps([])).toBe(DEMO_FALLBACK_SPEED_MPS);
  });

  test('"Anhalten" bleibt stehen, die Kolonne fährt weiter → Abriss entsteht', () => {
    let me = { progressM: 1000, mode: 'hold' as const };
    for (let i = 0; i < 60; i++) me = stepDemo(me, 1, 22, null, 50_000) as typeof me;
    expect(me.progressM).toBe(1000);
  });

  test('"Aufholen" fährt schneller, bis der Vordermann nah ist, dann normal weiter', () => {
    let me = stepDemo({ progressM: 0, mode: 'catchUp' }, 1, 20, 1500, 50_000);
    expect(me.progressM).toBeGreaterThan(20);
    expect(me.mode).toBe('catchUp');
    me = stepDemo(me, 1, 20, DEMO_CATCH_UP_DONE_M - 1, 50_000);
    expect(me.mode).toBe('follow');
  });

  test('holt auch auf, wenn die Kolonne steht, und bleibt am Ziel stehen', () => {
    expect(stepDemo({ progressM: 0, mode: 'catchUp' }, 1, 0, 800, 50_000).progressM).toBeGreaterThan(0);
    expect(stepDemo({ progressM: 49_990, mode: 'follow' }, 10, 22, null, 50_000).progressM).toBe(50_000);
  });
});

describe('Sprachansagen', () => {
  const key = stepKey('Links abbiegen auf B 56', [7.1, 50.7]);

  test('Entfernungen werden für die Ansage gerundet', () => {
    expect(spokenDistance(347)).toBe('350 Metern');
    expect(spokenDistance(10)).toBe('50 Metern');
    expect(spokenDistance(1460)).toBe('1,5 Kilometern');
  });

  test('erst früh, dann "Jetzt" – jede Ansage nur einmal', () => {
    const announced = new Set<string>();
    expect(nextAnnouncement(key, 'Links abbiegen auf B 56', ANNOUNCE_EARLY_M + 100, announced)).toBeNull();

    const early = nextAnnouncement(key, 'Links abbiegen auf B 56', 600, announced)!;
    expect(early.text).toBe('In 600 Metern: Links abbiegen auf B 56');
    announced.add(early.key);
    expect(nextAnnouncement(key, 'Links abbiegen auf B 56', 500, announced)).toBeNull();

    const now = nextAnnouncement(key, 'Links abbiegen auf B 56', 120, announced)!;
    expect(now.text).toBe('Jetzt: Links abbiegen auf B 56');
    announced.add(now.key);
    expect(nextAnnouncement(key, 'Links abbiegen auf B 56', 50, announced)).toBeNull();
  });

  test('der Schlüssel bleibt bei minimal verschobener Neuberechnung gleich', () => {
    expect(stepKey('Rechts', [7.10001, 50.70001])).toBe(stepKey('Rechts', [7.10002, 50.70002]));
  });

  test('Ankunft und Abfahrt werden nicht angesagt (Ziel bewegt sich ständig)', () => {
    expect(isAnnounceableStep(10)).toBe(false);
    expect(isAnnounceableStep(11)).toBe(false);
    expect(isAnnounceableStep(0)).toBe(true);
    expect(isAnnounceableStep(undefined)).toBe(true);
  });
});

describe('Schnellstatus', () => {
  test('ist 10 Minuten sichtbar', () => {
    const setAt = '2026-12-06T12:00:00Z';
    const t0 = Date.parse(setAt);
    expect(activeQuickStatus('fuel', setAt, t0 + 60_000)).toBe('fuel');
    expect(activeQuickStatus('fuel', setAt, t0 + QUICK_STATUS_TTL_MS)).toBeNull();
    expect(activeQuickStatus(null, setAt, t0)).toBeNull();
  });
});
