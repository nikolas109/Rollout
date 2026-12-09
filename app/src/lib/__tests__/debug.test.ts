import { numberByPosition, screenName } from '../debug';

describe('screenName', () => {
  it('benennt alle Seiten der App', () => {
    expect(screenName('/')).toBe('Startseite');
    expect(screenName('/welcome')).toBe('Willkommen');
    expect(screenName('/profile')).toBe('Profil & Fahrzeug');
    expect(screenName('/join')).toBe('Kolonne beitreten');
    expect(screenName('/convoy/new')).toBe('Kolonne erstellen');
    expect(screenName('/convoy/4f708ac1-6182-4d38-a10b-912e723b506c')).toBe('Lobby');
    expect(screenName('/convoy/abc/map')).toBe('Live-Karte');
    expect(screenName('/convoy/abc/members')).toBe('Teilnehmende');
    expect(screenName('/convoy/abc/route')).toBe('Route bearbeiten');
    expect(screenName('/convoy/abc/plan')).toBe('Neue Fahrt planen');
  });

  it('zeigt unbekannte Pfade unverändert', () => {
    expect(screenName('/irgendwas')).toBe('/irgendwas');
  });
});

describe('numberByPosition', () => {
  it('zählt von oben nach unten', () => {
    const numbers = numberByPosition([
      { id: 'unten', x: 0, y: 500 },
      { id: 'oben', x: 0, y: 100 },
      { id: 'mitte', x: 0, y: 300 },
    ]);
    expect(numbers).toEqual({ oben: 1, mitte: 2, unten: 3 });
  });

  it('zählt in einer Zeile von links nach rechts, auch bei leicht versetzter Höhe', () => {
    const numbers = numberByPosition([
      { id: 'rechts', x: 200, y: 100 },
      { id: 'links', x: 10, y: 104 },
      { id: 'darunter', x: 10, y: 200 },
    ]);
    expect(numbers).toEqual({ links: 1, rechts: 2, darunter: 3 });
  });
});
