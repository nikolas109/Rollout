// AK 1, 10, 11, 12, 13: Paletten „Graphit & Petrol“, Kontraste nach WCAG 2.1 AA (NFA-07), dunkler Kartenstil
import { contrastRatio, contrastTextColor } from '@/domain/format';
import { DARK_MAP_STYLE } from '@/lib/mapStyle';
import { dark, light, palettes, type Palette } from '@/lib/theme';

const SPEC_LIGHT = {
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
};
const SPEC_DARK = {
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
};
const NEW_TOKENS = ['stale', 'onDanger', 'onWarning', 'onSuccess', 'onNavRoute', 'selectionRing'] as const;

const PALETTES: [string, Palette][] = [
  ['hell', light],
  ['dunkel', dark],
];

describe('Paletten (AK 1, 10)', () => {
  test('hell und dunkel haben identische Keys', () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
    expect(palettes).toEqual({ light, dark });
  });

  test.each(Object.entries(SPEC_LIGHT))('hell: %s = %s', (key, value) => {
    expect(light[key as keyof Palette]).toBe(value);
  });

  test.each(Object.entries(SPEC_DARK))('dunkel: %s = %s', (key, value) => {
    expect(dark[key as keyof Palette]).toBe(value);
  });

  test.each(NEW_TOKENS)('neues Token %s ist in beiden Paletten ein #RRGGBB-Wert', (token) => {
    expect(light[token]).toMatch(/^#[0-9A-F]{6}$/);
    expect(dark[token]).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('contrastRatio nach WCAG 2.1', () => {
  test('Grenzwerte und Symmetrie', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
    expect(contrastRatio('#2F5D62', '#FFFFFF')).toBeCloseTo(contrastRatio('#FFFFFF', '#2F5D62'), 10);
  });

  test('ungültige Farbe wirft', () => {
    expect(() => contrastRatio('rot', '#FFFFFF')).toThrow(/Ungültige Farbe/);
  });
});

describe.each(PALETTES)('Kontraste der Palette %s (AK 11)', (_name, p) => {
  const AA = 4.5;

  test.each(['text', 'textMuted'] as const)('a) %s auf background, surface, surfaceRaised ≥ 4,5:1', (fg) => {
    for (const bg of [p.background, p.surface, p.surfaceRaised]) expect(contrastRatio(p[fg], bg)).toBeGreaterThanOrEqual(AA);
  });

  test.each([
    ['primaryText', 'primary'],
    ['onDanger', 'danger'],
    ['onWarning', 'warning'],
    ['onSuccess', 'success'],
    ['onNavRoute', 'navRoute'],
  ] as const)('b) %s auf %s ≥ 4,5:1', (fg, bg) => {
    expect(contrastRatio(p[fg], p[bg])).toBeGreaterThanOrEqual(AA);
  });

  test.each(['danger', 'warning', 'success', 'navRoute'] as const)('c) %s als Text auf background und surface ≥ 4,5:1', (fg) => {
    expect(contrastRatio(p[fg], p.background)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(p[fg], p.surface)).toBeGreaterThanOrEqual(AA);
  });

  test('d) selectionRing gegen background und surface ≥ 3:1', () => {
    expect(contrastRatio(p.selectionRing, p.background)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(p.selectionRing, p.surface)).toBeGreaterThanOrEqual(3);
  });

  test('e) Schrift von contrastTextColor(stale) auf stale ≥ 4,5:1', () => {
    expect(contrastRatio(contrastTextColor(p.stale), p.stale)).toBeGreaterThanOrEqual(AA);
  });

  test('f) weiteres Token warningSurface (ausgewählter Schnellstatus): text darauf ≥ 4,5:1', () => {
    expect(contrastRatio(p.text, p.warningSurface)).toBeGreaterThanOrEqual(AA);
  });
});

// Hex-Farben aller geometry-Regeln des dunklen Kartenstils
const darkGeometryColors = DARK_MAP_STYLE.filter((rule) => (rule.elementType ?? '').startsWith('geometry'))
  .flatMap((rule) => rule.stylers.map((s) => (s as { color?: string }).color))
  .filter((c): c is string => !!c);

/** Näherungen der hellen Google-Karte (A3): Straße, Land, Fläche, Wasser, Autobahn */
const LIGHT_MAP_REFERENCE = ['#FFFFFF', '#F1F3F4', '#E8EAED', '#AADAFF', '#FDE293'];

describe('Kartenkontraste (AK 12)', () => {
  test('der Test liest Farben aus DARK_MAP_STYLE', () => {
    expect(darkGeometryColors.length).toBeGreaterThanOrEqual(5);
  });

  test.each(['mainRoute', 'navRoute'] as const)('hell: %s ≥ 3:1 gegen die Grundfarben der hellen Karte', (route) => {
    for (const ground of LIGHT_MAP_REFERENCE) expect(contrastRatio(light[route], ground)).toBeGreaterThanOrEqual(3);
  });

  test.each(['mainRoute', 'navRoute'] as const)('dunkel: %s ≥ 3:1 gegen alle geometry-Farben von DARK_MAP_STYLE', (route) => {
    for (const ground of darkGeometryColors) expect(contrastRatio(dark[route], ground)).toBeGreaterThanOrEqual(3);
  });

  test.each(PALETTES)('Marker-Labels in der Kartenpalette %s ≥ 4,5:1', (_name, p) => {
    expect(contrastRatio(p.text, p.surface)).toBeGreaterThanOrEqual(4.5); // Tag und „vor X min“
    expect(contrastRatio(p.onNavRoute, p.navRoute)).toBeGreaterThanOrEqual(4.5); // „Ziel“
    expect(contrastRatio(p.primaryText, p.primary)).toBeGreaterThanOrEqual(4.5); // „DEMO“
  });
});

describe('DARK_MAP_STYLE in neutralem Graphit (AK 13)', () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const isNeutral = (hex: string) => {
    const [r, g, b] = rgb(hex);
    return Math.max(r, g, b) - Math.min(r, g, b) <= 8;
  };
  const colorsOf = (match: (featureType: string) => boolean) =>
    DARK_MAP_STYLE.filter((rule) => match(rule.featureType ?? ''))
      .flatMap((rule) => rule.stylers.map((s) => (s as { color?: string }).color))
      .filter((c): c is string => !!c);

  test('Land, Straße und POI sind neutral grau (R, G, B höchstens 8 auseinander)', () => {
    const relevant = colorsOf((t) => t === '' || t.startsWith('landscape') || t.startsWith('road') || t.startsWith('poi'));
    expect(relevant.length).toBeGreaterThan(5);
    for (const color of relevant) expect({ color, neutral: isNeutral(color) }).toEqual({ color, neutral: true });
  });

  test('keine blau getönten Navy-Werte mehr (Blau nie deutlich über Rot)', () => {
    for (const color of colorsOf(() => true)) {
      const [r, , b] = rgb(color);
      expect({ color, bluish: b - r > 8 }).toEqual({ color, bluish: false });
    }
  });

  test('Land, Straßen und Wasser liegen zwischen etwa #141414 und #3A3A3A', () => {
    const geometry = DARK_MAP_STYLE.filter(
      (rule) => (rule.elementType ?? '').startsWith('geometry') && ['', 'landscape.natural', 'road', 'road.highway', 'water'].includes(rule.featureType ?? ''),
    ).flatMap((rule) => rule.stylers.map((s) => (s as { color?: string }).color as string));
    expect(geometry.length).toBeGreaterThanOrEqual(5);
    for (const color of geometry) {
      const max = Math.max(...rgb(color));
      expect(max).toBeGreaterThanOrEqual(0x12);
      expect(max).toBeLessThanOrEqual(0x3a);
    }
  });
});

/** Halbtransparente Farbe (rgba) über einer Grundfarbe gemischt → #RRGGBB; opake Werte bleiben unverändert */
function over(color: string, ground: string): string {
  const rgba = color.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
  if (!rgba) return color;
  const alpha = Number(rgba[4]);
  const base = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
  const mixed = [1, 2, 3].map((i, k) => Math.round(alpha * Number(rgba[i]) + (1 - alpha) * base[k]));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

describe('Ränder am Fahrzeug-Avatar und Abdunklung (H1, AK 11 f)', () => {
  test('over() mischt nach Alpha', () => {
    expect(over('rgba(0,0,0,0.5)', '#FFFFFF')).toBe('#808080');
    expect(over('#123456', '#FFFFFF')).toBe('#123456');
  });

  // Grundfarben, auf denen ein Avatar liegt: Karte und App-Flächen (Listen, Panels)
  const GROUNDS: [string, Palette, string[]][] = [
    ['hell', light, [...LIGHT_MAP_REFERENCE, light.background, light.surface]],
    ['dunkel', dark, [...darkGeometryColors, dark.background, dark.surface]],
  ];

  test.each(GROUNDS)('%s: avatarBorder, „ICH“-Rand und Abriss-Rand ≥ 3:1 gegen jede Grundfarbe', (_name, p, grounds) => {
    for (const ground of grounds) {
      for (const [token, border] of [
        ['avatarBorder', p.avatarBorder],
        ['selectionRing', p.selectionRing],
        ['warning', p.warning],
      ]) {
        const ratio = contrastRatio(over(border, ground), ground);
        expect({ token, ground, ok: ratio >= 3 }).toEqual({ token, ground, ok: true });
      }
    }
  });

  test('dunkel: stale-Avatar auf dunkler Straße – die Fläche allein reicht nicht, der Rand trägt (≥ 3:1)', () => {
    const street = '#2E2E2E';
    expect(darkGeometryColors.map((c) => c.toUpperCase())).toContain(street);
    expect(contrastRatio(dark.stale, street)).toBeLessThan(3);
    expect(contrastRatio(over(dark.avatarBorder, street), street)).toBeGreaterThanOrEqual(3);
  });

  test('Fahrzeugfarben Schwarz (dunkle Karte) und Weiß (helle Karte) sind über den Rand abgesetzt', () => {
    for (const ground of darkGeometryColors) expect(contrastRatio(over(dark.avatarBorder, ground), ground)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio('#111827', '#1E1E1E')).toBeLessThan(3);
    expect(contrastRatio(over(light.avatarBorder, '#FFFFFF'), '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });

  test.each(PALETTES)('%s: backdrop ist dekorativ – halbtransparent, Menütext liegt auf opaker surface', (_name, p) => {
    expect(p.backdrop).toMatch(/^rgba\(0,0,0,0\.\d+\)$/);
    expect(p.surface).toMatch(/^#[0-9A-F]{6}$/);
    expect(contrastRatio(p.text, p.surface)).toBeGreaterThanOrEqual(4.5);
    // Das Menü hebt sich von der abgedunkelten Fläche wenigstens ab (heller als die Abdunklung)
    expect(contrastRatio(p.surface, over(p.backdrop, p.background))).toBeGreaterThan(1);
  });
});
