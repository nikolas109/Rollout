import { haversineMeters } from './geo';
import type { Waypoint } from '@/lib/types';

/** Geführter Ablauf zum Anlegen einer Kolonne bzw. Planen einer neuen Fahrt (Issue #5, US-E-01). */
export type WizardMode = 'convoy' | 'trip';
export type WizardStep = 'meetup' | 'destination' | 'stops' | 'name' | 'summary' | 'invite';

export type WizardDraft = {
  meetup: Waypoint | null;
  destination: Waypoint | null;
  stops: Waypoint[];
  name: string;
};

export const MAX_STOPS = 20;
/** Treffpunkt und Ziel müssen sich unterscheiden, sonst gibt es keine sinnvolle Hauptroute */
export const MIN_ROUTE_DISTANCE_M = 100;

const STEPS: Record<WizardMode, WizardStep[]> = {
  convoy: ['meetup', 'destination', 'stops', 'name', 'summary', 'invite'],
  // Neue Fahrt in bestehender Kolonne: kein Namensschritt, eingeladen ist schon (Issue #6)
  trip: ['meetup', 'destination', 'stops', 'summary'],
};

export const STEP_TITLE: Record<WizardStep, string> = {
  meetup: 'Wo trefft ihr euch?',
  destination: 'Wohin geht die Fahrt?',
  stops: 'Zwischenstopps',
  name: 'Wie heißt die Kolonne?',
  summary: 'Zusammenfassung',
  invite: 'Mitglieder einladen',
};

export function wizardSteps(mode: WizardMode): WizardStep[] {
  return STEPS[mode];
}

export function emptyDraft(initial: Waypoint[] = []): WizardDraft {
  return {
    meetup: initial.find((w) => w.type === 'meetup') ?? null,
    destination: initial.find((w) => w.type === 'destination') ?? null,
    stops: initial.filter((w) => w.type === 'stop').slice(0, MAX_STOPS),
    name: '',
  };
}

/** Fehlermeldung für den Schritt oder null, wenn "Weiter" erlaubt ist. */
export function validateStep(step: WizardStep, draft: WizardDraft): string | null {
  switch (step) {
    case 'meetup':
      return draft.meetup ? null : 'Bitte lege einen Treffpunkt fest – per Suche, „Mein Standort“ oder Tipp auf die Karte.';
    case 'destination':
      if (!draft.destination) return 'Bitte lege ein Ziel fest – per Suche oder Tipp auf die Karte.';
      if (draft.meetup && haversineMeters(draft.meetup, draft.destination) < MIN_ROUTE_DISTANCE_M) {
        return 'Ziel und Treffpunkt liegen zu nah beieinander.';
      }
      return null;
    case 'stops':
      return draft.stops.length > MAX_STOPS ? `Maximal ${MAX_STOPS} Zwischenstopps.` : null;
    case 'name': {
      const name = draft.name.trim();
      if (!name) return 'Bitte gib der Kolonne einen Namen.';
      return name.length > 60 ? 'Der Name darf höchstens 60 Zeichen lang sein.' : null;
    }
    case 'summary':
      return waypointsOf(draft).length >= 2 && draft.destination ? null : 'Treffpunkt und Ziel fehlen noch.';
    case 'invite':
      return null;
  }
}

/** Erster Schritt, der noch nicht gültig ist (Absicherung vor dem Erstellen), sonst null. */
export function firstInvalidStep(mode: WizardMode, draft: WizardDraft): WizardStep | null {
  return wizardSteps(mode).find((step) => step !== 'invite' && validateStep(step, draft) !== null) ?? null;
}

/** Reihenfolge der Route: Treffpunkt → Zwischenstopps → Ziel (immer ≥ 2 Punkte, wenn gültig) */
export function waypointsOf(draft: WizardDraft): Waypoint[] {
  return [...(draft.meetup ? [draft.meetup] : []), ...draft.stops, ...(draft.destination ? [draft.destination] : [])];
}

/** Namensvorschlag aus dem Ziel: "Nürburgring, Nürburg" → "Ausfahrt Nürburgring" */
export function suggestName(destination: Waypoint | null): string {
  const place = destination?.label.split(',')[0]?.trim();
  if (!place || place === 'Ziel') return '';
  return `Ausfahrt ${place}`.slice(0, 60);
}

export function progressLabel(mode: WizardMode, step: WizardStep): string {
  const steps = wizardSteps(mode);
  return `Schritt ${steps.indexOf(step) + 1} von ${steps.length}`;
}
