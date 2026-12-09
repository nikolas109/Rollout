// Prüfung der Kommandozeilen-Optionen des Simulators (ohne Seiteneffekte, testbar)

export type DriverProfile = { name: string; color: string; model: string | null };

export type SimOptions = {
  speedKmh: number;
  speedMps: number;
  holdS: number;
  spacingM: number;
  profiles: DriverProfile[];
};

export type RawOptions = {
  vehicles?: string;
  speed?: string;
  spacing?: string;
  hold?: string;
  drivers?: string;
};

export const DEFAULT_DRIVERS: DriverProfile[] = [
  { name: 'Marie', color: '#DC2626', model: 'Mazda MX-5' },
  { name: 'Tim', color: '#16A34A', model: 'BMW 320i' },
  { name: 'Sarah', color: '#9333EA', model: 'Audi A3' },
  { name: 'Ben', color: '#0891B2', model: 'Ford Focus ST' },
  { name: 'Anna', color: '#DB2777', model: 'Fiat 500' },
];
export const LAG_DRIVER: DriverProfile = { name: 'Lea', color: '#F59E0B', model: 'VW Polo' };

const CUSTOM_COLORS = ['#DC2626', '#16A34A', '#9333EA', '#0891B2', '#DB2777', '#F59E0B', '#4F46E5', '#65A30D'];

/** --drivers "Julian=BMW M2,Maxi=Lexus IS200" → eigene Fahrer statt der Standardbesetzung */
export function parseDrivers(spec: string): DriverProfile[] {
  return spec
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry, i) => {
      const [name, model] = entry.split('=').map((s) => s.trim());
      return { name, color: CUSTOM_COLORS[i % CUSTOM_COLORS.length], model: model || null };
    });
}

/** Zahl aus einer Option; null, wenn sie keine endliche Zahl im erlaubten Bereich ist */
function numberOption(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined) return fallback;
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** Prüft alle Optionen. Fehler werden als verständliche Meldung zurückgegeben (Aufrufer beendet mit Exit-Code 1). */
export function parseOptions(raw: RawOptions): { ok: true; options: SimOptions } | { ok: false; error: string } {
  const speedKmh = numberOption(raw.speed, 80, 1, 300);
  if (speedKmh === null) return { ok: false, error: `--speed erwartet km/h zwischen 1 und 300, erhalten: "${raw.speed}"` };
  const holdS = numberOption(raw.hold, 60, 0, 3600);
  if (holdS === null) return { ok: false, error: `--hold erwartet Sekunden zwischen 0 und 3600, erhalten: "${raw.hold}"` };
  const spacingM = numberOption(raw.spacing, 250, 1, 10_000);
  if (spacingM === null) return { ok: false, error: `--spacing erwartet Meter zwischen 1 und 10000, erhalten: "${raw.spacing}"` };

  let profiles: DriverProfile[];
  if (raw.drivers !== undefined) {
    profiles = parseDrivers(raw.drivers);
    if (profiles.length === 0 || profiles.some((p) => !p.name)) {
      return { ok: false, error: '--drivers erwartet z. B. "Julian=BMW M2,Maxi=Lexus IS200"' };
    }
    // Sitzungen werden pro Name gespeichert (.sim-sessions.json): gleiche Namen würden sich ein Konto teilen
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { name } of profiles) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    if (duplicates.size > 0) {
      return { ok: false, error: `--drivers enthält doppelte Namen: ${[...duplicates].join(', ')}. Jeder Name muss eindeutig sein.` };
    }
  } else {
    const vehicles = numberOption(raw.vehicles, 4, 1, Number.MAX_SAFE_INTEGER);
    if (vehicles === null || !Number.isInteger(vehicles)) {
      return { ok: false, error: `--vehicles erwartet eine ganze Zahl ab 1, erhalten: "${raw.vehicles}"` };
    }
    // Mehr als die Standardbesetzung gibt es nicht (wie bisher: auf das Maximum begrenzt)
    profiles = [...DEFAULT_DRIVERS.slice(0, Math.min(vehicles, DEFAULT_DRIVERS.length + 1) - 1), LAG_DRIVER];
  }

  return { ok: true, options: { speedKmh, speedMps: speedKmh / 3.6, holdS, spacingM, profiles } };
}
