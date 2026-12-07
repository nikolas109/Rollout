import type { Waypoint } from '@/lib/types';
import {
  emptyDraft,
  firstInvalidStep,
  MAX_STOPS,
  progressLabel,
  suggestName,
  validateStep,
  waypointsOf,
  wizardSteps,
  type WizardDraft,
} from '../tripWizard';

const meetup: Waypoint = { type: 'meetup', label: 'Bonn Hbf', lat: 50.732, lng: 7.097 };
const destination: Waypoint = { type: 'destination', label: 'Nürburgring, Nürburg, RP', lat: 50.335, lng: 6.947 };
const stop: Waypoint = { type: 'stop', label: 'Tankstelle', lat: 50.5, lng: 7.0 };
const draft = (patch: Partial<WizardDraft> = {}): WizardDraft => ({ ...emptyDraft(), ...patch });

describe('Assistent: Schritte', () => {
  test('Kolonne: Treffpunkt → Ziel → Zwischenstopps → Name → Zusammenfassung → Einladen', () => {
    expect(wizardSteps('convoy')).toEqual(['meetup', 'destination', 'stops', 'name', 'summary', 'invite']);
    expect(progressLabel('convoy', 'destination')).toBe('Schritt 2 von 6');
  });

  test('neue Fahrt: ohne Namen und ohne Einladen', () => {
    expect(wizardSteps('trip')).toEqual(['meetup', 'destination', 'stops', 'summary']);
    expect(progressLabel('trip', 'summary')).toBe('Schritt 4 von 4');
  });
});

describe('Assistent: Validierung', () => {
  test('Treffpunkt ist Pflicht', () => {
    expect(validateStep('meetup', draft())).toMatch(/Treffpunkt/);
    expect(validateStep('meetup', draft({ meetup }))).toBeNull();
  });

  test('Ziel ist Pflicht und darf nicht auf dem Treffpunkt liegen', () => {
    expect(validateStep('destination', draft({ meetup }))).toMatch(/Ziel/);
    expect(validateStep('destination', draft({ meetup, destination: { ...meetup, type: 'destination' } }))).toMatch(/zu nah/);
    expect(validateStep('destination', draft({ meetup, destination }))).toBeNull();
  });

  test('Zwischenstopps sind optional, aber begrenzt', () => {
    expect(validateStep('stops', draft())).toBeNull();
    expect(validateStep('stops', draft({ stops: Array(MAX_STOPS + 1).fill(stop) }))).toMatch(/Maximal/);
  });

  test('Name: nicht leer, höchstens 60 Zeichen', () => {
    expect(validateStep('name', draft({ name: '   ' }))).toMatch(/Namen/);
    expect(validateStep('name', draft({ name: 'x'.repeat(61) }))).toMatch(/60/);
    expect(validateStep('name', draft({ name: 'Ausfahrt Eifel' }))).toBeNull();
  });

  test('am Ende gibt es immer eine Hauptroute mit mindestens 2 Punkten', () => {
    const complete = draft({ meetup, destination, stops: [stop], name: 'Eifel' });
    expect(firstInvalidStep('convoy', complete)).toBeNull();
    expect(waypointsOf(complete).map((w) => w.type)).toEqual(['meetup', 'stop', 'destination']);
    expect(firstInvalidStep('convoy', draft({ destination, name: 'Eifel' }))).toBe('meetup');
    expect(firstInvalidStep('trip', draft({ meetup, destination }))).toBeNull();
  });
});

describe('Assistent: Vorbelegung', () => {
  test('neue Fahrt übernimmt die letzte Route', () => {
    const prefilled = emptyDraft([meetup, stop, destination]);
    expect(prefilled.meetup).toBe(meetup);
    expect(prefilled.destination).toBe(destination);
    expect(prefilled.stops).toEqual([stop]);
  });

  test('Namensvorschlag aus dem Ziel', () => {
    expect(suggestName(destination)).toBe('Ausfahrt Nürburgring');
    expect(suggestName(null)).toBe('');
    expect(suggestName({ ...destination, label: 'Ziel' })).toBe('');
  });
});
