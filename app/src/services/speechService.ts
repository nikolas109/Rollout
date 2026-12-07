import * as Speech from 'expo-speech';

let muted = false;

/** Ansagen gelten für die ganze App-Sitzung (nicht gespeichert). */
export function isSpeechMuted(): boolean {
  return muted;
}

export function setSpeechMuted(value: boolean) {
  muted = value;
  if (value) void Speech.stop();
}

/** Deutsche Sprachausgabe; neue Ansagen unterbrechen ältere, damit nichts Veraltetes vorgelesen wird. */
export function say(text: string) {
  if (muted) return;
  void Speech.stop();
  Speech.speak(text, { language: 'de-DE', rate: 1.0 });
}
