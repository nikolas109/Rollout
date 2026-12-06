// Dunkles Farbschema für den Fahrmodus (KONZEPT_V2.md 8.3); Kontraste nach WCAG 2.1 AA (NFA-07)
export const colors = {
  background: '#0F172A',
  surface: '#1E293B',
  surfaceRaised: '#334155',
  border: '#475569',
  text: '#F8FAFC',
  textMuted: '#CBD5E1',
  primary: '#3B82F6',
  primaryText: '#FFFFFF',
  /** Gemeinsame Hauptroute */
  mainRoute: '#3B82F6',
  /** Einzel-Navigation zu einem Mitglied – deutlich abgesetzt */
  navRoute: '#F97316',
  warning: '#F59E0B',
  danger: '#EF4444',
  success: '#22C55E',
  stale: '#64748B',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

/** Mindestgröße für Touch-Flächen im Fahrmodus (NFA-02: 48 × 48 dp) */
export const MIN_TOUCH = 48;

export const VEHICLE_COLORS = [
  '#2563EB',
  '#DC2626',
  '#16A34A',
  '#F59E0B',
  '#9333EA',
  '#0891B2',
  '#DB2777',
  '#F8FAFC',
  '#111827',
] as const;
