// Folge-Kamera: Fahrtrichtung, kürzeste Drehung, Lage des Fahrzeugs, Animationsdauer
import {
  followCamera,
  followDuration,
  MAX_FOLLOW_MS,
  MIN_FOLLOW_MS,
  offsetPoint,
  shortestRotation,
  travelHeading,
  VEHICLE_MARGIN_PT,
  vehicleOffsetPt,
} from '@/domain/followCamera';
import { bearingDegrees, haversineMeters } from '@/domain/geo';

describe('travelHeading', () => {
  it('übernimmt das GPS-heading ab 2 m/s', () => {
    expect(travelHeading(null, { heading: 90, speed: 2 }, false)).toBe(90);
  });
  it('behält bei GPS unter 2 m/s die bisherige Richtung', () => {
    expect(travelHeading(45, { heading: 200, speed: 1.9 }, false)).toBe(45);
    expect(travelHeading(45, { heading: 200, speed: null }, false)).toBe(45);
  });
  it('behält ohne heading die bisherige Richtung, vor dem ersten gültigen Wert Norden', () => {
    expect(travelHeading(120, { heading: null, speed: 10 }, false)).toBe(120);
    expect(travelHeading(null, { heading: null, speed: 10 }, false)).toBe(0);
  });
  it('nimmt im Demo-Modus jedes heading, auch im Stand', () => {
    expect(travelHeading(10, { heading: 270, speed: 0 }, true)).toBe(270);
    expect(travelHeading(10, { heading: 270, speed: null }, true)).toBe(270);
  });
  it('normalisiert auf 0–360', () => {
    expect(travelHeading(null, { heading: 370, speed: 5 }, false)).toBe(10);
    expect(travelHeading(null, { heading: Number.NaN, speed: 5 }, false)).toBe(0);
  });
});

describe('shortestRotation', () => {
  it('dreht über den kürzeren Winkel', () => {
    expect(shortestRotation(350, 10)).toBe(370);
    expect(shortestRotation(10, 350)).toBe(-10);
    expect(shortestRotation(90, 180)).toBe(180);
  });
  it('bleibt bei gleichem Ziel stehen und ist ab 0° im Norden 0', () => {
    expect(shortestRotation(0, 0)).toBe(0);
    expect(shortestRotation(360, 0)).toBe(0);
  });
  it('dreht höchstens 180°', () => {
    for (const [from, to] of [[0, 180], [45, 300], [720, 1], [-30, 200]]) {
      const result = shortestRotation(from, to);
      expect(((result % 360) + 360) % 360).toBeCloseTo(((to % 360) + 360) % 360);
      expect(Math.abs(result - (((from % 360) + 360) % 360))).toBeLessThanOrEqual(180);
    }
  });
});

describe('vehicleOffsetPt', () => {
  it('setzt das Fahrzeug knapp über den unteren Stapel', () => {
    // 800 hoch, Stapel 200: Ziel y = 800 - 200 - Rand, Versatz zur Mitte (400)
    expect(vehicleOffsetPt(800, 200)).toBe(800 - 200 - VEHICLE_MARGIN_PT - 400);
  });
  it('geht nie über die Mitte und höchstens 30 % der Höhe nach unten', () => {
    expect(vehicleOffsetPt(800, 600)).toBe(0);
    expect(vehicleOffsetPt(1000, 0)).toBe(300);
    expect(vehicleOffsetPt(0, 0)).toBe(0);
  });
});

describe('offsetPoint', () => {
  it('liegt in der gewünschten Richtung und Entfernung', () => {
    const start = { lat: 50, lng: 7 };
    const p = offsetPoint(start, 60, 500);
    expect(haversineMeters(start, p)).toBeCloseTo(500, -1);
    expect(bearingDegrees(start, p)).toBeCloseTo(60, 0);
    expect(offsetPoint(start, 60, 0)).toBe(start);
  });
});

describe('followCamera', () => {
  const me = { lat: 50, lng: 7 };
  it('nach Norden: Fahrzeug in der Mitte, heading 0', () => {
    expect(followCamera({ me, orientation: 'north', travelHeading: 90, currentHeading: 0, offsetPt: 150, metersPerPt: 2 })).toEqual({
      center: me,
      heading: 0,
    });
  });
  it('in Fahrtrichtung: Mittelpunkt voraus, Fahrzeug unten', () => {
    const camera = followCamera({ me, orientation: 'heading', travelHeading: 90, currentHeading: 0, offsetPt: 150, metersPerPt: 2 });
    expect(camera.heading).toBe(90);
    expect(haversineMeters(me, camera.center)).toBeCloseTo(300, -1);
    expect(bearingDegrees(me, camera.center)).toBeCloseTo(90, 0);
  });
  it('ohne Maßstab bleibt das Fahrzeug in der Mitte', () => {
    expect(followCamera({ me, orientation: 'heading', travelHeading: 90, currentHeading: 0, offsetPt: 150, metersPerPt: null }).center).toEqual(me);
  });
  it('dreht über den kürzeren Winkel', () => {
    expect(followCamera({ me, orientation: 'heading', travelHeading: 10, currentHeading: 350, offsetPt: 0, metersPerPt: 1 }).heading).toBe(370);
    expect(followCamera({ me, orientation: 'north', travelHeading: 10, currentHeading: 350, offsetPt: 0, metersPerPt: 1 }).heading).toBe(360);
  });
});

describe('followDuration', () => {
  it('folgt dem Update-Intervall in Grenzen', () => {
    expect(followDuration(1000)).toBe(1000);
    expect(followDuration(2100)).toBe(MAX_FOLLOW_MS);
    expect(followDuration(50)).toBe(MIN_FOLLOW_MS);
    expect(followDuration(null)).toBe(1000);
  });
});
