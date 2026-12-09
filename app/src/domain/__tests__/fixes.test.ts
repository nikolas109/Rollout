// QA-Befunde in der Domänenlogik: B-2 (kaputte %-Kodierung im QR-Code), B-9 (sehr lange Routen), B-5 (Austrittsgründe)
import { exitMessage, parseExitNotice } from '../convoyExit';
import { regionForPoints, type LatLng } from '../geo';
import { parseInvitePayload } from '../invite';

describe('B-2: parseInvitePayload mit kaputter %-Kodierung', () => {
  test.each(['convoyconnect://join?code=%E0%A4%A', 'https://x.de/join?code=%', 'convoyconnect://join?code=%ZZ'])('%s → null statt URIError', (data) => {
    expect(() => parseInvitePayload(data)).not.toThrow();
    expect(parseInvitePayload(data)).toBeNull();
  });

  test('gültige Kodierung funktioniert weiterhin', () => {
    expect(parseInvitePayload('convoyconnect://join?code=K7X%202QP')).toBe('K7X2QP');
  });
});

describe('B-9: regionForPoints bei sehr langen Routen', () => {
  test('eine Million Punkte ohne Stack-Überlauf, mit korrektem Ausschnitt', () => {
    const points: LatLng[] = Array.from({ length: 1_000_000 }, (_, i) => ({ lat: 50 + (i % 1000) / 1000, lng: 7 + (i % 500) / 1000 }));
    let region: ReturnType<typeof regionForPoints> = null;
    expect(() => (region = regionForPoints(points, 1))).not.toThrow();
    expect(region!.latitude).toBeCloseTo(50.4995, 6);
    expect(region!.longitude).toBeCloseTo(7.2495, 6);
    expect(region!.latitudeDelta).toBeCloseTo(0.999, 6);
    expect(region!.longitudeDelta).toBeCloseTo(0.499, 6);
  });
});

describe('B-5: Austrittsgründe', () => {
  test('parseExitNotice akzeptiert nur bekannte Gründe vom Server', () => {
    expect(parseExitNotice({ convoy_id: 'c1', reason: 'removed' })).toEqual({ convoyId: 'c1', reason: 'removed' });
    expect(parseExitNotice({ convoy_id: 'c1', reason: 'deleted' })).toEqual({ convoyId: 'c1', reason: 'deleted' });
    expect(parseExitNotice({ convoy_id: 'c1', reason: 'left' })).toEqual({ convoyId: 'c1', reason: 'left' });
    expect(parseExitNotice({ convoy_id: 'c1', reason: 'unavailable' })).toBeNull();
    expect(parseExitNotice({ convoy_id: 1, reason: 'removed' })).toBeNull();
    expect(parseExitNotice(null)).toBeNull();
    expect(parseExitNotice('removed')).toBeNull();
  });

  test('gelöscht heißt nicht mehr „Du wurdest entfernt“', () => {
    expect(exitMessage('deleted', 'Eifeltour')).toEqual({ title: 'Kolonne gelöscht', message: '„Eifeltour“ wurde vom Ersteller gelöscht.' });
    expect(exitMessage('deleted', null).message).toBe('Die Kolonne wurde vom Ersteller gelöscht.');
    expect(exitMessage('removed', 'Eifeltour').message).toMatch(/^Du wurdest aus „Eifeltour“ entfernt\. .*Sperre aufhebt\.$/);
    expect(exitMessage('left', null).message).toBe('Du hast die Kolonne auf einem anderen Gerät verlassen.');
    expect(exitMessage('removed', null).message).toMatch(/^Du wurdest aus der Kolonne entfernt./);
    expect(exitMessage('unavailable', 'Eifeltour').title).toBe('Kolonne nicht verfügbar');
  });
});
