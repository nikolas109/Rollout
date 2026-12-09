import { contrastTextColor, formatAgo, formatDate, formatDistance, formatDuration, initials, isStale } from '../format';
import { buildInviteLink, normalizeInviteCode, parseInvitePayload } from '../invite';

describe('Einladungscode', () => {
  test('Eingabe ist tolerant gegenüber Kleinschreibung und Trennzeichen', () => {
    expect(normalizeInviteCode(' k7x-2qp ')).toBe('K7X2QP');
  });

  test('QR-Inhalt: Link oder roher Code', () => {
    expect(parseInvitePayload(buildInviteLink('K7X2QP'))).toBe('K7X2QP');
    expect(parseInvitePayload('exp://192.168.0.2:8081/--/join?code=k7x2qp')).toBe('K7X2QP');
    expect(parseInvitePayload('K7X2QP')).toBe('K7X2QP');
  });

  test('fremde QR-Codes werden ignoriert', () => {
    expect(parseInvitePayload('https://example.com')).toBeNull();
    expect(parseInvitePayload('abc')).toBeNull();
  });
});

describe('Formatierung', () => {
  test('Entfernungen in m und km mit deutschem Dezimalkomma', () => {
    expect(formatDistance(847)).toBe('850 m');
    expect(formatDistance(1420)).toBe('1,4 km');
    expect(formatDistance(23_400)).toBe('23 km');
  });

  test('Datum im Fahrtenverlauf', () => {
    expect(formatDate(new Date(2026, 11, 7, 18, 30).toISOString())).toBe('07.12.2026');
    expect(formatDate('kein Datum')).toBe('–');
  });

  test('Dauer', () => {
    expect(formatDuration(30)).toBe('1 min');
    expect(formatDuration(3900)).toBe('1 h 05 min');
  });

  test('"Signal verloren" nach mehr als 15 s', () => {
    expect(isStale(0, 15_000)).toBe(false);
    expect(isStale(0, 15_001)).toBe(true);
    expect(formatAgo(0, 20_000)).toBe('vor 20 s');
    expect(formatAgo(0, 180_000)).toBe('vor 3 min');
  });

  test('Initialen für Kartenmarker', () => {
    expect(initials('Jonas')).toBe('JO');
    expect(initials('Marie Kurz')).toBe('MK');
    expect(initials('  ')).toBe('?');
  });

  test('Textfarbe mit ausreichendem Kontrast', () => {
    expect(contrastTextColor('#FFFF00')).toBe('#000000');
    expect(contrastTextColor('#1D4ED8')).toBe('#FFFFFF');
  });
});
