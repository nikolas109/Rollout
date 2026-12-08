// AK 4, 5, 6, 25: Theme zur Laufzeit (Wahl, Systemmodus, Persistenz) und Schriftfamilien der Basiskomponenten
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Appearance, Pressable, StyleSheet, Text } from 'react-native';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card, Heading } from '@/components/ui';
import { dark, fonts, light } from '@/lib/theme';
import { MapThemeScope, ThemeProvider, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';

let mockSystemScheme: 'light' | 'dark' | null = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockSystemScheme }));

const STORAGE_KEY = 'convoyconnect.colorScheme';
const flat = (style: unknown) => StyleSheet.flatten(style as never) ?? {};

/** Zeigt Wahl und wirksames Schema; Tasten zum Umschalten ohne neu zu mounten */
function Probe() {
  const { preference, scheme, colors, setPreference } = useTheme();
  return (
    <>
      <Text testID="probe">{`${preference}|${scheme}|${colors.background}`}</Text>
      {(['system', 'light', 'dark'] as const).map((value) => (
        <Pressable key={value} accessibilityRole="button" accessibilityLabel={`wähle ${value}`} onPress={() => setPreference(value)} />
      ))}
    </>
  );
}

async function renderWithProvider(children: React.ReactNode = null) {
  await render(
    <ThemeProvider>
      <Probe />
      {children}
    </ThemeProvider>,
  );
  // Gespeicherte Wahl ist gelesen (AsyncStorage-Mock antwortet asynchron)
  await act(async () => {});
}

const probe = () => String(screen.getByTestId('probe').props.children);

beforeEach(async () => {
  mockSystemScheme = 'light';
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

test('AK 4: Wechsel Hell → Dunkel ohne neu zu mounten ändert Button (primary) und Card aus ui.tsx', async () => {
  await renderWithProvider(
    <>
      <Button title="Los" onPress={() => {}} />
      <Card>
        <Text>Inhalt</Text>
      </Card>
    </>,
  );
  await fireEvent.press(screen.getByLabelText('wähle light'));
  const button = screen.getByRole('button', { name: 'Los' });
  const card = screen.getByText('Inhalt').parent!;
  expect(flat(button.props.style).backgroundColor).toBe(light.primary);
  expect(flat(card.props.style).backgroundColor).toBe(light.surface);

  await fireEvent.press(screen.getByLabelText('wähle dark'));
  // Dieselben Instanzen, nur neue Farben
  expect(screen.getByRole('button', { name: 'Los' })).toBe(button);
  expect(flat(screen.getByRole('button', { name: 'Los' }).props.style).backgroundColor).toBe(dark.primary);
  expect(flat(screen.getByText('Inhalt').parent!.props.style).backgroundColor).toBe(dark.surface);
});

describe('AK 5: Wahl „system“ folgt useColorScheme', () => {
  test.each([
    ['dark', dark.background],
    ['light', light.background],
  ] as const)('Systemmodus %s → Palette %s', async (system, background) => {
    mockSystemScheme = system;
    await renderWithProvider();
    expect(probe()).toBe(`system|${system}|${background}`);
  });

  test('Wechsel des Systemmodus zur Laufzeit wirkt sofort', async () => {
    await renderWithProvider();
    expect(probe()).toBe(`system|light|${light.background}`);
    mockSystemScheme = 'dark';
    await screen.rerender(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(probe()).toBe(`system|dark|${dark.background}`);
  });

  test('ohne Systemmodus (null) gilt hell', async () => {
    mockSystemScheme = null;
    await renderWithProvider();
    expect(probe()).toBe(`system|light|${light.background}`);
  });

  test('„Hell“ und „Dunkel“ überschreiben den Systemmodus', async () => {
    mockSystemScheme = 'dark';
    await renderWithProvider();
    await fireEvent.press(screen.getByLabelText('wähle light'));
    expect(probe()).toBe(`light|light|${light.background}`);
    mockSystemScheme = 'light';
    await fireEvent.press(screen.getByLabelText('wähle dark'));
    expect(probe()).toBe(`dark|dark|${dark.background}`);
  });
});

describe('AK 6: Persistenz in AsyncStorage', () => {
  test('die Wahl wird geschrieben', async () => {
    await renderWithProvider();
    await fireEvent.press(screen.getByLabelText('wähle dark'));
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(STORAGE_KEY, 'dark');
    expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe('dark');
  });

  test('beim Start wird ein gespeicherter Wert gelesen und angewendet', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, 'dark');
    await renderWithProvider();
    expect(AsyncStorage.getItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(probe()).toBe(`dark|dark|${dark.background}`);
  });

  test('ohne gespeicherten Wert gilt „system“', async () => {
    mockSystemScheme = 'dark';
    await renderWithProvider();
    expect(probe()).toBe(`system|dark|${dark.background}`);
  });

  test('ungültiger gespeicherter Wert wird ignoriert', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, 'neon');
    await renderWithProvider();
    expect(probe()).toBe(`system|light|${light.background}`);
  });
});

test('ohne Provider: helle Palette und Wahl „system“', async () => {
  await render(<Probe />);
  expect(probe()).toBe(`system|light|${light.background}`);
});

describe('AK 25: Schriftfamilien „Source Sans 3“', () => {
  const familyOf = (text: string) => flat(screen.getByText(text).props.style).fontFamily;

  test('Button: normal semibold, groß extrabold', async () => {
    await render(
      <>
        <Button title="Normal" onPress={() => {}} />
        <Button title="Groß" size="large" onPress={() => {}} />
        <Button title="Klein" size="small" onPress={() => {}} />
      </>,
    );
    expect(familyOf('Normal')).toBe(fonts.semibold);
    expect(familyOf('Groß')).toBe(fonts.extrabold);
    expect(familyOf('Klein')).toBe(fonts.semibold);
    expect(fonts.semibold).toBe('SourceSans3_600SemiBold');
    expect(fonts.extrabold).toBe('SourceSans3_800ExtraBold');
  });

  test('Banner: bold', async () => {
    await render(<Banner banner={{ id: 'b', tone: 'info', text: 'Hinweis' }} />);
    expect(familyOf('Hinweis')).toBe(fonts.bold);
  });

  test('Überschrift aus ui.tsx: bold', async () => {
    await render(<Heading>Titel</Heading>);
    expect(familyOf('Titel')).toBe('SourceSans3_700Bold');
  });
});

describe('Banner-Töne aus der Palette (AK 27, 5.5)', () => {
  test.each([
    ['warning', light.warning, light.onWarning],
    ['success', light.success, light.onSuccess],
    ['info', light.surfaceRaised, light.text],
  ] as const)('%s: Fläche und Text aus Tokens', async (tone, bg, fg) => {
    await render(<Banner banner={{ id: 'b', tone, text: 'Hinweis' }} />);
    expect(flat(screen.getByText('Hinweis').parent!.props.style).backgroundColor).toBe(bg);
    expect(flat(screen.getByText('Hinweis').props.style).color).toBe(fg);
  });

  test('Button danger und accent: Text onDanger bzw. onNavRoute', async () => {
    await render(
      <>
        <Button title="Löschen" variant="danger" onPress={() => {}} />
        <Button title="Route" variant="accent" onPress={() => {}} />
      </>,
    );
    expect(flat(screen.getByText('Löschen').props.style).color).toBe(light.onDanger);
    expect(flat(screen.getByText('Route').props.style).color).toBe(light.onNavRoute);
  });
});

describe('N7: native Teile folgen der Wahl (Appearance.setColorScheme)', () => {
  test('„Dunkel“ und „Hell“ setzen die Vorgabe, „System“ hebt sie auf', async () => {
    const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {});
    await renderWithProvider();
    expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
    await fireEvent.press(screen.getByLabelText('wähle dark'));
    expect(setColorScheme).toHaveBeenLastCalledWith('dark');
    await fireEvent.press(screen.getByLabelText('wähle light'));
    expect(setColorScheme).toHaveBeenLastCalledWith('light');
    await fireEvent.press(screen.getByLabelText('wähle system'));
    expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
    setColorScheme.mockRestore();
  });

  test('gespeicherte Wahl wird beim Start auch nativ gesetzt', async () => {
    const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {});
    await AsyncStorage.setItem(STORAGE_KEY, 'dark');
    await renderWithProvider();
    expect(setColorScheme).toHaveBeenLastCalledWith('dark');
    expect(setColorScheme).not.toHaveBeenCalledWith('light');
    setColorScheme.mockRestore();
  });
});

describe('N8: Kosten beim Wechsel', () => {
  const makeStyles = ({ colors }: StyleTokens) => StyleSheet.create({ box: { backgroundColor: colors.surface } });
  const seen: unknown[] = [];
  function StyleProbe() {
    seen.push(useStyles(makeStyles));
    return null;
  }

  test('useStyles: ein Style-Objekt je Palette, geteilt von allen Instanzen', async () => {
    seen.length = 0;
    await renderWithProvider(
      <>
        <StyleProbe />
        <StyleProbe />
      </>,
    );
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen).size).toBe(1);
    await fireEvent.press(screen.getByLabelText('wähle dark'));
    const afterSwitch = new Set(seen);
    expect(afterSwitch.size).toBe(2);
    await fireEvent.press(screen.getByLabelText('wähle light'));
    expect(new Set(seen).size).toBe(2); // helle Styles aus dem Cache, nicht neu erzeugt
  });

  test('MapThemeScope: Wechsel nur des App-Schemas rendert die Kartenelemente nicht neu', async () => {
    let renders = 0;
    function MarkerContent() {
      renders++;
      const { colors } = useTheme();
      return <Text testID="marker">{colors.surface}</Text>;
    }
    // Feste Kind-Elemente: neu gerendert wird nur, wenn sich der Wert des Scopes ändert
    const scope = (
      <MapThemeScope scheme="dark">
        <MarkerContent />
      </MapThemeScope>
    );
    await render(<ThemeProvider>{scope}</ThemeProvider>);
    await act(async () => {});
    const before = renders;
    mockSystemScheme = 'dark';
    await screen.rerender(<ThemeProvider>{scope}</ThemeProvider>);
    expect(screen.getByTestId('marker').props.children).toBe(dark.surface);
    expect(renders).toBe(before);
  });
});
