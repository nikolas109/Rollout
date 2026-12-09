// Quelltextregeln des Designs „Graphit & Petrol“: AK 2, 3, 9, 18 (DEFAULT_REGION), 23, 24, 27, 28
import * as theme from '@/lib/theme';
import { VEHICLE_COLOR_NAME } from '@/components/ColorPicker';

// Node-Module ohne @types/node: nur die hier genutzten Funktionen typisieren
type Dirent = { name: string; isDirectory(): boolean };
const fs = jest.requireActual<{
  readdirSync(dir: string, options: { withFileTypes: true }): Dirent[];
  readFileSync(file: string, encoding: 'utf8'): string;
}>('fs');
const path = jest.requireActual<{
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
  dirname(file: string): string;
  sep: string;
}>('path');

const APP = path.resolve(path.dirname(expect.getState().testPath!), '../../..');
const SRC = path.join(APP, 'src');

function sourceFiles(dir = SRC): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}
const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const FILES = sourceFiles().map((file) => ({ name: rel(file), code: read(file) }));

test('AK 2: kein Modul importiert ein statisches Farbobjekt; theme.ts exportiert kein „colors“ mehr', () => {
  expect('colors' in theme).toBe(false);
  for (const { name, code } of FILES) {
    expect({ name, staticColors: /import\s*\{[^}]*\bcolors\b[^}]*\}\s*from\s*'@\/lib\/theme'/.test(code) }).toEqual({ name, staticColors: false });
  }
});

/** Ausnahmen aus 3.3, je Zeile: Datei, Erkennungsmuster der Zeile und die dort erlaubten Werte */
const ALLOWED: { file: string; line: RegExp; values: readonly string[] }[] = [
  // QR-Code und sein Hintergrund
  { file: 'components/InviteCard.tsx', line: /<QRCode [^>]*backgroundColor="#FFFFFF" color="#000000"/, values: ['#FFFFFF', '#000000'] },
  { file: 'components/InviteCard.tsx', line: /^\s*qr: \{[^}]*backgroundColor: '#FFFFFF'/, values: ['#FFFFFF'] },
  // Kamera-Overlay
  { file: 'app/join.tsx', line: /^\s*scanner: \{ flex: 1, backgroundColor: '#000' \},$/, values: ['#000'] },
  { file: 'app/join.tsx', line: /^\s*scanText: \{ color: '#FFF',/, values: ['#FFF'] },
  { file: 'app/join.tsx', line: /^\s*frame: \{[^}]*borderColor: '#FFF'/, values: ['#FFF'] },
  // Debug-Overlay
  { file: 'lib/debug.tsx', line: /^\s*backgroundColor: '#FACC15',$/, values: ['#FACC15'] },
  { file: 'lib/debug.tsx', line: /^\s*color: '#000000',$/, values: ['#000000'] },
  { file: 'lib/debug.tsx', line: /^\s*backgroundColor: 'rgba\(0,0,0,0\.75\)',$/, values: ['rgba('] },
  { file: 'lib/debug.tsx', line: /^\s*overlayPage: \{ color: '#FACC15',/, values: ['#FACC15'] },
  { file: 'lib/debug.tsx', line: /^\s*overlayMode: \{ color: '#F8FAFC',/, values: ['#F8FAFC'] },
  // Rückgabewerte von contrastTextColor
  { file: 'domain/format.ts', line: /^export function contrastTextColor\(hex: string\): '#000000' \| '#FFFFFF' \{$/, values: ['#000000', '#FFFFFF'] },
  { file: 'domain/format.ts', line: /^\s*if \(luminance === null\) return '#FFFFFF';$/, values: ['#FFFFFF'] },
  { file: 'domain/format.ts', line: /\? '#FFFFFF' : '#000000';$/, values: ['#FFFFFF', '#000000'] },
  // Keys von VEHICLE_COLOR_NAME
  { file: 'components/ColorPicker.tsx', line: /^\s*'#[0-9A-F]{6}': '[A-ZÄÖÜ][a-zäöüß]+',$/, values: theme.VEHICLE_COLORS },
];

/** Feste Farben in einer Zeile: Hex, rgb/rgba/hsl/hsla und Farbnamen als Wert einer Farb-Eigenschaft */
function colorLiterals(line: string): string[] {
  // Schatten ist laut 3.3 überall erlaubt, aber nur genau dieser Wert
  const rest = line.replace(/shadowColor: '#000'/g, '');
  const found = [...rest.matchAll(/#[0-9A-Fa-f]{3,8}\b|\b(?:rgba?|hsla?)\(/g)].map((m) => m[0]);
  for (const m of rest.matchAll(/\w*[cC]olor\w*\s*[:=]\s*\{?\s*['"]([a-zA-Z]+)['"]/g)) {
    if (m[1] !== 'transparent') found.push(m[1]);
  }
  return found;
}

test('AK 3: Erkennung fester Farben (Selbsttest)', () => {
  expect(colorLiterals("a: { color: 'white', backgroundColor: \"Red\" }")).toEqual(['white', 'Red']);
  expect(colorLiterals("x: { color: 'rgb(1,2,3)', borderColor: 'hsl(0,0%,0%)', tintColor: 'hsla(1,1%,1%,1)' }")).toEqual([
    'rgb(',
    'hsl(',
    'hsla(',
  ]);
  expect(colorLiterals("shadowColor: '#000', color: '#FFF'")).toEqual(['#FFF']);
  expect(colorLiterals("shadowColor: '#111'")).toEqual(['#111']);
  expect(colorLiterals("<ActivityIndicator color=\"black\" />")).toEqual(['black']);
  expect(colorLiterals("borderColor: 'transparent', color: colors.text")).toEqual([]);
});

test('AK 3: feste Farbwerte nur in den Ausnahmen aus 3.3, je Zeile', () => {
  const found: string[] = [];
  const used = new Set<number>();
  for (const { name, code } of FILES) {
    if (name === 'lib/theme.ts' || name === 'lib/mapStyle.ts') continue;
    code.split('\n').forEach((line, i) => {
      for (const value of colorLiterals(line)) {
        const index = ALLOWED.findIndex((a) => a.file === name && a.line.test(line) && a.values.includes(value));
        if (index >= 0) used.add(index);
        else found.push(name + ':' + (i + 1) + ' ' + value);
      }
    });
  }
  expect(found).toEqual([]);
  // Jede Ausnahme trifft noch eine Zeile (sonst ist sie überflüssig und gehört entfernt)
  expect(ALLOWED.filter((_, i) => !used.has(i)).map((a) => a.file + ' ' + a.line)).toEqual([]);
});

test('AK 27: Demo-Panel ohne feste Farben, Debug-Overlay weiter #FACC15', () => {
  const demo = FILES.find((f) => f.name === 'components/DemoPanel.tsx')!.code;
  expect(demo.split('\n').flatMap(colorLiterals)).toEqual([]);
  expect(FILES.find((f) => f.name === 'lib/debug.tsx')!.code).toContain("'#FACC15'");
});

/** Reine Emoji-/Icon-Texte je Datei; smallText ist ein Größen-Modifikator zu text (mit Familie) */
const ICON_STYLES: Record<string, string[]> = {
  'app/convoy/[id]/index.tsx': ['markerIcon'],
  'app/convoy/[id]/map.tsx': ['waypointIcon', 'quickBadge', 'closeText'],
  'app/convoy/[id]/permissions.tsx': ['icon'],
  'components/PlaceSearch.tsx': ['icon'],
  'components/RouteEditor.tsx': ['markerIcon', 'pointIcon', 'removeText'],
  'components/TripWizard.tsx': ['markerIcon', 'pointIcon', 'removeText'],
  'components/Button.tsx': ['smallText'],
};
/** Inline-Styles mit fontSize, die mit einem Style mit Familie kombiniert werden */
const INLINE_FONT_SIZE: Record<string, RegExp> = {
  'components/RoleBadge.tsx': /style=\{\[styles\.initials, \{ color: contrastTextColor\(background\), fontSize: size \* 0\.36 \}\]\}/,
};
const FAMILY = /fontFamily: fonts\.(regular|semibold|bold|extrabold|black)\b/;
const STYLE_ENTRY = /(\w+): \{([^{}]*)\}/g;
/** Ein Style ist nur Modifikator, wenn er nie allein und nie als erstes Element eines Style-Arrays verwendet wird */
function isModifier(code: string, key: string): boolean {
  const uses = [...code.matchAll(new RegExp(String.raw`(style=\{|\[)?styles\.` + key + String.raw`\b`, 'g'))];
  return uses.length > 0 && uses.every((m) => m[1] === undefined);
}
/** Bereiche der Style-Factories: StyleSheet.create bis zur schließenden Klammer */
const factoryBodies = (code: string) => [...code.matchAll(/StyleSheet\.create\(\{\n([\s\S]*?)\n\s*\}\);/g)].map((m) => m[1]);

test('AK 24: kein fontWeight; Text-Styles haben eine fontFamily aus den Font-Tokens', () => {
  const missing: string[] = [];
  for (const { name, code } of FILES) {
    expect({ name, fontWeight: code.includes('fontWeight') }).toEqual({ name, fontWeight: false });
    const icons = ICON_STYLES[name] ?? [];
    for (const key of icons) expect({ name, key, exists: new RegExp('\\b' + key + ': \\{').test(code) }).toEqual({ name, key, exists: true });

    const bodies = factoryBodies(code);
    for (const body of bodies) {
      for (const [, key, entry] of body.matchAll(STYLE_ENTRY)) {
        if (icons.includes(key) || FAMILY.test(entry)) continue;
        const props = [...entry.matchAll(/(\w+):/g)].map((m) => m[1]);
        // Text-Style: Schriftgröße, Textfarbe oder Textausrichtung. Reine Farb-Modifikatoren (nur color) sind erlaubt.
        const textual = props.some((p) => ['fontSize', 'color', 'letterSpacing', 'textAlign', 'lineHeight'].includes(p));
        const colorOnly = props.length > 0 && props.every((p) => p === 'color');
        if (textual && !(colorOnly && isModifier(code, key))) missing.push(name + ' ' + key);
      }
    }
    // fontSize außerhalb der Factories (Inline-Styles) nur an freigegebenen Stellen
    let outside = code;
    for (const body of bodies) outside = outside.replace(body, '');
    outside.split('\n').forEach((line, i) => {
      if (line.includes('fontSize') && !(INLINE_FONT_SIZE[name]?.test(line) ?? false)) missing.push(name + ':' + (i + 1) + ' inline');
    });
  }
  expect(missing).toEqual([]);
});

test('AK 18: DEFAULT_REGION ist nur an einer Stelle definiert (domain/geo.ts)', () => {
  const definitions = FILES.filter(({ code }) => /(const|let|var)\s+DEFAULT_REGION\b/.test(code)).map((f) => f.name);
  expect(definitions).toEqual(['domain/geo.ts']);
});

test('AK 9: app.json folgt dem Systemmodus, adaptives Icon auf #141414', () => {
  const { expo } = JSON.parse(read(path.join(APP, 'app.json')));
  expect(expo.userInterfaceStyle).toBe('automatic');
  expect(expo.android.adaptiveIcon.backgroundColor).toBe('#141414');
});

test('AK 23: package.json enthält expo-font und @expo-google-fonts/source-sans-3', () => {
  const { dependencies } = JSON.parse(read(path.join(APP, 'package.json')));
  expect(dependencies).toHaveProperty('expo-font');
  expect(dependencies).toHaveProperty('@expo-google-fonts/source-sans-3');
});

test('AK 28: VEHICLE_COLORS und VEHICLE_COLOR_NAME unverändert, Auswahlrahmen nutzt selectionRing', () => {
  expect(theme.VEHICLE_COLORS).toEqual(['#2563EB', '#DC2626', '#16A34A', '#F59E0B', '#9333EA', '#0891B2', '#DB2777', '#F8FAFC', '#111827']);
  expect(Object.keys(VEHICLE_COLOR_NAME)).toEqual([...theme.VEHICLE_COLORS]);
  expect(FILES.find((f) => f.name === 'components/ColorPicker.tsx')!.code).toMatch(/selected: \{[^}]*borderColor: colors\.selectionRing/);
});
