/** Fahrzeuge ohne Positionsmeldung seit mehr als 15 s gelten als "Signal verloren" (FA-12). */
export const STALE_AFTER_MS = 15_000;

export function isStale(lastSeenMs: number, now: number, staleAfterMs = STALE_AFTER_MS): boolean {
  return now - lastSeenMs > staleAfterMs;
}

const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '–';
  if (meters < 1000) return `${Math.max(0, Math.round(meters / 10) * 10)} m`;
  if (meters < 10_000) return `${numberFormat.format(meters / 1000)} km`;
  return `${Math.round(meters / 1000)} km`;
}

/**
 * Entfernung zum Vorlesen (Screenreader), gerundet wie formatDistance: „300 Meter“, „1,5 Kilometer“.
 * dative: „in 300 Metern“, „in 12 Kilometern“.
 */
export function spokenDistance(meters: number, dative = false): string {
  const text = formatDistance(meters);
  if (text.endsWith(' km')) return `${text.slice(0, -3)} ${dative ? 'Kilometern' : 'Kilometer'}`;
  if (text.endsWith(' m')) return `${text.slice(0, -2)} ${dative ? 'Metern' : 'Meter'}`;
  return text;
}

/** Uhrzeit in Gerätezeit: „14:35“; ungültige Werte → „–“ */
export function formatClock(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '–';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '–';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function formatAgo(lastSeenMs: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - lastSeenMs) / 1000));
  if (seconds < 60) return `vor ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `vor ${minutes} min`;
  return `vor ${Math.round(minutes / 60)} h`;
}

/** Zwei Buchstaben für den Kartenmarker: "Jonas" → "JO", "Marie Kurz" → "MK". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** Relative Luminanz nach WCAG 2.1 für #RRGGBB; ungültige Werte → null */
function relativeLuminance(hex: string): number | null {
  const value = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrastverhältnis zweier Farben (#RRGGBB) nach WCAG 2.1, von 1 bis 21 (NFA-07). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  if (la === null || lb === null) throw new Error(`Ungültige Farbe: ${la === null ? a : b}`);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Lesbare Textfarbe (schwarz/weiß) für eine Hintergrundfarbe nach WCAG-Luminanz (NFA-07). */
export function contrastTextColor(hex: string): '#000000' | '#FFFFFF' {
  const luminance = relativeLuminance(hex);
  if (luminance === null) return '#FFFFFF';
  // Kontrast zu Weiß vs. Schwarz vergleichen
  return (1.05 / (luminance + 0.05)) >= ((luminance + 0.05) / 0.05) ? '#FFFFFF' : '#000000';
}

/** Datum für den Fahrtenverlauf: "07.12.2026" (Ortszeit); ungültige Werte → "–" */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '–';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}
