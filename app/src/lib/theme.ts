// Farbpalette „Graphit & Petrol“ in einer hellen und einer dunklen Variante. Welche gilt, entscheidet der ThemeProvider
// (lib/themeContext.tsx): Oberfläche nach Wahl bzw. Systemmodus, Karten nach Wahl bzw. Sonnenstand (KONZEPT_V2.md 8.3).
// Kontraste nach WCAG 2.1 AA (NFA-07) sind per Unit-Test abgesichert (lib/__tests__/palette.test.ts).
import { Platform } from 'react-native';
import type { Scheme } from '@/domain/sun';

export type Palette = {
  background: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  primaryText: string;
  /** Gemeinsame Hauptroute */
  mainRoute: string;
  /** Einzel-Navigation zu einem Mitglied – deutlich abgesetzt */
  navRoute: string;
  danger: string;
  warning: string;
  success: string;
  /** Avatar bei verlorenem Signal (FA-12) */
  stale: string;
  onDanger: string;
  onWarning: string;
  onSuccess: string;
  /** Text auf navRoute-Fläche (accent-Button, Marker-Label „Ziel“) */
  onNavRoute: string;
  /** Auswahlrahmen im ColorPicker und „ICH“-Rand am Avatar */
  selectionRing: string;
  /** Ausgewählter Schnellstatus (QuickStatusBar), Text darauf: text */
  warningSurface: string;
  /**
   * Normaler Rand am Fahrzeug-Avatar; hebt ihn von der Karte ab (auch bei stale-Fläche oder Fahrzeugfarbe nahe der
   * Kartengrundfarbe). Halbtransparent, im Test über die Grundfarben gemischt: mindestens 3:1.
   */
  avatarBorder: string;
  /** Abdunklung hinter dem Aktionsmenü; dekorativ, Text liegt nie direkt darauf (das Menü hat eine opake surface) */
  backdrop: string;
};

export const light: Palette = {
  background: '#F7F7F5',
  surface: '#FFFFFF',
  surfaceRaised: '#ECECE8',
  border: '#D6D6D0',
  text: '#1C1C1A',
  textMuted: '#5C5C56',
  primary: '#2F5D62',
  primaryText: '#FFFFFF',
  mainRoute: '#2F5D62',
  navRoute: '#A8582A',
  danger: '#B3261E',
  warning: '#8A5A00',
  success: '#2E6B3F',
  stale: '#8A8A84',
  onDanger: '#FFFFFF',
  onWarning: '#FFFFFF',
  onSuccess: '#FFFFFF',
  onNavRoute: '#FFFFFF',
  selectionRing: '#1C1C1A',
  warningSurface: '#F3E6CC',
  avatarBorder: 'rgba(0,0,0,0.6)',
  backdrop: 'rgba(0,0,0,0.5)',
};

export const dark: Palette = {
  background: '#141414',
  surface: '#1E1E1E',
  surfaceRaised: '#2A2A2A',
  border: '#3A3A3A',
  text: '#EDEDEA',
  textMuted: '#A6A6A0',
  primary: '#8DB3B7',
  primaryText: '#141414',
  mainRoute: '#8DB3B7',
  navRoute: '#D9925F',
  danger: '#E8968F',
  warning: '#D9AE5C',
  success: '#8CBF99',
  stale: '#6B6B66',
  onDanger: '#141414',
  onWarning: '#141414',
  onSuccess: '#141414',
  onNavRoute: '#141414',
  selectionRing: '#EDEDEA',
  warningSurface: '#3D3018',
  avatarBorder: 'rgba(255,255,255,0.5)',
  backdrop: 'rgba(0,0,0,0.5)',
};

export const palettes: Record<Scheme, Palette> = { light, dark };

/** Schrift „Source Sans 3“: Familienname je Gewicht (geladen im Root-Layout per useFonts) */
export const fonts = {
  /** 400 */
  regular: 'SourceSans3_400Regular',
  /** 600 */
  semibold: 'SourceSans3_600SemiBold',
  /** 700 */
  bold: 'SourceSans3_700Bold',
  /** 800 */
  extrabold: 'SourceSans3_800ExtraBold',
  /** 900 */
  black: 'SourceSans3_900Black',
} as const;

export type Fonts = Record<keyof typeof fonts, string | undefined>;

/**
 * Ersatz, wenn die Schrift nicht geladen werden konnte: Systemschrift. Android hat Systemfamilien je Gewicht
 * (sans-serif 400, sans-serif-medium 500, sans-serif-black 900); 700 und 800 werden auf die nächste abgebildet.
 * iOS kennt Gewichte der Systemschrift nur über das Gewichtsattribut im Style, das laut AK 24 nicht vorkommt:
 * dort einheitlich regular.
 */
export function systemFonts(os: typeof Platform.OS): Fonts {
  if (os === 'android') {
    return { regular: 'sans-serif', semibold: 'sans-serif-medium', bold: 'sans-serif-medium', extrabold: 'sans-serif-black', black: 'sans-serif-black' };
  }
  return { regular: undefined, semibold: undefined, bold: undefined, extrabold: undefined, black: undefined };
}

export const SYSTEM_FONTS: Fonts = systemFonts(Platform.OS);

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
