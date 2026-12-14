// Runde 4: Gültigkeitsbereich des Fortschritts = eine Fahrt auf einer Routenversion (Befund D, AK 5 und 10)
import { progressScope } from '../mainRoute';

const WP = [
  { lat: 50, lng: 7 },
  { lat: 50, lng: 7 },
];
const base = progressScope('c1', '2026-12-14T10:00:00Z', '2026-12-14T10:05:00Z', WP);

test('gleiche Fahrt und Routenversion → gleicher Bereich, auch mit neuen Objekten (Neuladen)', () => {
  expect(progressScope('c1', '2026-12-14T10:00:00Z', '2026-12-14T10:05:00Z', WP.map((p) => ({ ...p })))).toBe(base);
});

test.each([
  ['neue Fahrt (started_at)', progressScope('c1', '2026-12-14T10:00:00Z', '2026-12-14T12:00:00Z', WP)],
  ['andere Kolonne', progressScope('c2', '2026-12-14T10:00:00Z', '2026-12-14T10:05:00Z', WP)],
  ['Routenänderung (route_updated_at)', progressScope('c1', '2026-12-14T11:30:00Z', '2026-12-14T10:05:00Z', WP)],
  ['andere Wegpunkte', progressScope('c1', '2026-12-14T10:00:00Z', '2026-12-14T10:05:00Z', [WP[0], { lat: 50.1, lng: 7 }])],
  ['ohne Startzeit', progressScope('c1', '2026-12-14T10:00:00Z', null, WP)],
])('%s → neuer Bereich', (_, scope) => {
  expect(scope).not.toBe(base);
});
