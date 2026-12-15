// QA-Tests für die Domänenlogik der Folge-Kamera (AK 4, AK 5, F3, F4)
import {
  followCamera,
  followDuration,
  MAX_FOLLOW_MS,
  MIN_FOLLOW_MS,
  MIN_GPS_SPEED_MS,
  offsetPoint,
  shortestRotation,
  travelHeading,
  VEHICLE_MARGIN_PT,
  vehicleOffsetPt,
} from '@/domain/followCamera';
import { bearingDegrees, haversineMeters } from '@/domain/geo';

describe('travelHeading (AK 5: Fahrtrichtung, Stillstand, null-heading)', () => {
  it('übernimmt GPS-heading exakt ab der Grenze von 2 m/s und darüber', () => {
    expect(MIN_GPS_SPEED_MS).toBe(2);
    expect(travelHeading(null, { heading: 135, speed: 2 }, false)).toBe(135);
    expect(travelHeading(135, { heading: 270, speed: 2.01 }, false)).toBe(270);
    expect(travelHeading(270, { heading: 0, speed: 12 }, false)).toBe(0);
  });

  it('behandelt heading = 0 als gültigen Kurs (Norden), nicht als fehlend', () => {
    expect(travelHeading(180, { heading: 0, speed: 5 }, false)).toBe(0);
    expect(travelHeading(180, { heading: 0, speed: 0 }, true)).toBe(0);
  });

  it('ignoriert GPS-heading bei Stillstand (speed < 2 m/s, negativ, null oder NaN)', () => {
    expect(travelHeading(85, { heading: 250, speed: 1.99 }, false)).toBe(85);
    expect(travelHeading(85, { heading: 250, speed: 0 }, false)).toBe(85);
    expect(travelHeading(85, { heading: 250, speed: -1 }, false)).toBe(85);
    expect(travelHeading(85, { heading: 250, speed: null }, false)).toBe(85);
    expect(travelHeading(85, { heading: 250, speed: Number.NaN }, false)).toBe(85);
  });

  it('fällt vor dem ersten gültigen Wert auf Norden (0°) zurück', () => {
    expect(travelHeading(null, { heading: 210, speed: 0.5 }, false)).toBe(0);
    expect(travelHeading(null, { heading: null, speed: 15 }, false)).toBe(0);
    expect(travelHeading(null, { heading: null, speed: 0 }, true)).toBe(0);
  });

  it('behält bei heading = null die bisherige Richtung in GPS- und Demo-Modus', () => {
    expect(travelHeading(312, { heading: null, speed: 20 }, false)).toBe(312);
    expect(travelHeading(312, { heading: null, speed: 10 }, true)).toBe(312);
    expect(travelHeading(0, { heading: null, speed: 10 }, false)).toBe(0);
  });

  it('nimmt im Demo-Modus das heading auch im Stand oder ohne speed an', () => {
    expect(travelHeading(45, { heading: 180, speed: 0 }, true)).toBe(180);
    expect(travelHeading(45, { heading: 180, speed: 1.5 }, true)).toBe(180);
    expect(travelHeading(45, { heading: 180, speed: null }, true)).toBe(180);
    expect(travelHeading(45, { heading: 180, speed: -2 }, true)).toBe(180);
  });

  it('normalisiert negative und überlaufende Winkel auf [0, 360)', () => {
    expect(travelHeading(null, { heading: 360, speed: 5 }, false)).toBe(0);
    expect(travelHeading(null, { heading: 725, speed: 5 }, false)).toBe(5);
    expect(travelHeading(null, { heading: -10, speed: 5 }, false)).toBe(350);
    expect(travelHeading(null, { heading: -360, speed: 5 }, false)).toBe(0);
  });

  it('ignoriert nicht-endliche heading-Werte (NaN, Infinity, -Infinity)', () => {
    expect(travelHeading(75, { heading: Number.NaN, speed: 10 }, false)).toBe(75);
    expect(travelHeading(75, { heading: Number.POSITIVE_INFINITY, speed: 10 }, false)).toBe(75);
    expect(travelHeading(75, { heading: Number.NEGATIVE_INFINITY, speed: 10 }, true)).toBe(75);
    expect(travelHeading(null, { heading: Number.POSITIVE_INFINITY, speed: 10 }, true)).toBe(0);
  });
});

describe('shortestRotation (F4: kürzeste Drehung an 0°/360°-Grenzen)', () => {
  it('überschreitet die 0°/360°-Grenze im Uhrzeigersinn über den kurzen Weg', () => {
    expect(shortestRotation(350, 10)).toBe(370);
    expect(shortestRotation(359, 1)).toBe(361);
    expect(shortestRotation(359.5, 0.5)).toBeCloseTo(360.5);
    expect(shortestRotation(350, 0)).toBe(360);
    expect(shortestRotation(181, 0)).toBe(360);
  });

  it('überschreitet die 0°/360°-Grenze gegen den Uhrzeigersinn über den kurzen Weg', () => {
    expect(shortestRotation(10, 350)).toBe(-10);
    expect(shortestRotation(1, 359)).toBe(-1);
    expect(shortestRotation(0.5, 359.5)).toBeCloseTo(-0.5);
    expect(shortestRotation(0, 350)).toBe(-10);
    expect(shortestRotation(179, 0)).toBe(0);
  });

  it('dreht bei genau 180° Differenz genau 180° und landet auf dem Zielwinkel', () => {
    const cases: [number, number][] = [
      [0, 180],
      [180, 0],
      [90, 270],
      [270, 90],
      [350, 170],
    ];
    for (const [from, to] of cases) {
      const result = shortestRotation(from, to);
      const normFrom = ((from % 360) + 360) % 360;
      const normTo = ((to % 360) + 360) % 360;
      expect(((result % 360) + 360) % 360).toBeCloseTo(normTo);
      expect(Math.abs(result - normFrom)).toBe(180);
    }
  });

  it('behandelt nicht normalisierte Eingänge (z. B. nach vorheriger Drehung über 360° oder unter 0°)', () => {
    expect(shortestRotation(370, 10)).toBe(10);
    expect(shortestRotation(-10, 350)).toBe(350);
    expect(shortestRotation(370, 350)).toBe(-10);
    expect(shortestRotation(-10, 10)).toBe(370);
    expect(shortestRotation(720, 0)).toBe(0);
  });
});

describe('vehicleOffsetPt und offsetPoint (F3: Lage des Fahrzeugs)', () => {
  it('berechnet den Versatz knapp über dem unteren Stapel und kappt bei 30 % der Höhe', () => {
    // 800 hoch, Stapel 200: Mitte 400, Ziel 800 - 200 - margin = 530 -> Versatz 130 (< 240)
    expect(vehicleOffsetPt(800, 200)).toBe(800 - 200 - VEHICLE_MARGIN_PT - 400);
    // Sehr kleiner Stapel -> gekappt auf 30 % von 800 = 240
    expect(vehicleOffsetPt(800, 20)).toBe(240);
  });

  it('wird nie negativ, auch bei hohem unterem Stapel oder ungültiger Kartenhöhe', () => {
    expect(vehicleOffsetPt(800, 400)).toBe(0);
    expect(vehicleOffsetPt(800, 900)).toBe(0);
    expect(vehicleOffsetPt(0, 100)).toBe(0);
    expect(vehicleOffsetPt(-200, 0)).toBe(0);
  });

  it('verschiebt offsetPoint in alle vier Himmelsrichtungen korrekt', () => {
    const start = { lat: 50.94, lng: 6.96 };
    const north = offsetPoint(start, 0, 500);
    expect(north.lat).toBeGreaterThan(start.lat);
    expect(north.lng).toBeCloseTo(start.lng, 6);
    expect(haversineMeters(start, north)).toBeCloseTo(500, -1);

    const east = offsetPoint(start, 90, 500);
    expect(east.lat).toBeCloseTo(start.lat, 6);
    expect(east.lng).toBeGreaterThan(start.lng);
    expect(haversineMeters(start, east)).toBeCloseTo(500, -1);
    expect(bearingDegrees(start, east)).toBeCloseTo(90, 0);

    const south = offsetPoint(start, 180, 500);
    expect(south.lat).toBeLessThan(start.lat);
    expect(south.lng).toBeCloseTo(start.lng, 6);

    const west = offsetPoint(start, 270, 500);
    expect(west.lat).toBeCloseTo(start.lat, 6);
    expect(west.lng).toBeLessThan(start.lng);
    expect(bearingDegrees(start, west)).toBeCloseTo(270, 0);
  });
});

describe('followCamera (F3, F4: Ausrichtung, Versatz ohne Maßstab, Drehung)', () => {
  const me = { lat: 50.94, lng: 6.96 };

  it('setzt das Fahrzeug im Norden-Modus auch bei bekanntem Maßstab in die Bildschirmmitte', () => {
    const cam = followCamera({
      me,
      orientation: 'north',
      travelHeading: 135,
      currentHeading: 20,
      offsetPt: 180,
      metersPerPt: 3,
    });
    expect(cam.center).toEqual(me);
    expect(cam.heading).toBe(0);
  });

  it('hält im Fahrtrichtung-Modus ohne gültigen Maßstab (null, 0, negativ) das Fahrzeug in der Mitte', () => {
    for (const metersPerPt of [null, 0, -2]) {
      const cam = followCamera({
        me,
        orientation: 'heading',
        travelHeading: 90,
        currentHeading: 0,
        offsetPt: 150,
        metersPerPt,
      });
      expect(cam.center).toEqual(me);
      expect(cam.heading).toBe(90);
    }
  });

  it('verschiebt im Fahrtrichtung-Modus den Mittelpunkt voraus, wenn Maßstab und Versatz > 0 sind', () => {
    const cam = followCamera({
      me,
      orientation: 'heading',
      travelHeading: 180,
      currentHeading: 180,
      offsetPt: 200,
      metersPerPt: 1.5,
    });
    expect(cam.heading).toBe(180);
    expect(haversineMeters(me, cam.center)).toBeCloseTo(300, -1);
    expect(bearingDegrees(me, cam.center)).toBeCloseTo(180, 0);
  });

  it('dreht beim Wechsel von 350° auf Norden über 360° statt 350° rückwärts', () => {
    const cam = followCamera({
      me,
      orientation: 'north',
      travelHeading: 350,
      currentHeading: 350,
      offsetPt: 150,
      metersPerPt: 2,
    });
    expect(cam.center).toEqual(me);
    expect(cam.heading).toBe(360);
  });
});

describe('followDuration (F4, AK 4: Animationsdauer)', () => {
  it('fällt bei null oder nicht-endlichen Werten auf 1000 ms zurück', () => {
    expect(followDuration(null)).toBe(1000);
    expect(followDuration(Number.NaN)).toBe(1000);
    expect(followDuration(Number.POSITIVE_INFINITY)).toBe(1000);
    expect(followDuration(Number.NEGATIVE_INFINITY)).toBe(1000);
  });

  it('begrenzt auf MIN_FOLLOW_MS und MAX_FOLLOW_MS und rundet auf ganze Millisekunden', () => {
    expect(followDuration(0)).toBe(MIN_FOLLOW_MS);
    expect(followDuration(-500)).toBe(MIN_FOLLOW_MS);
    expect(followDuration(MIN_FOLLOW_MS - 1)).toBe(MIN_FOLLOW_MS);
    expect(followDuration(1234.6)).toBe(1235);
    expect(followDuration(MAX_FOLLOW_MS + 1)).toBe(MAX_FOLLOW_MS);
    expect(followDuration(30_000)).toBe(MAX_FOLLOW_MS);
  });
});
