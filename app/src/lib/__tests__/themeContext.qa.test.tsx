// QA (Ringo), Runde 2: Frist für die gespeicherte Wahl (N1), Wechselwirkung mit Appearance (N7), Style-Cache (N8)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Appearance, StyleSheet, Text } from 'react-native';
import { dark, light } from '@/lib/theme';
import { PREFERENCE_TIMEOUT_MS, ThemeProvider, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';

let mockSystemScheme: 'light' | 'dark' = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockSystemScheme }));

const createStyles = ({ colors }: StyleTokens) => StyleSheet.create({ label: { color: colors.text } });

function Probe() {
  const { preference, scheme, ready, setPreference } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <>
      <Text testID="state" style={styles.label}>{`${preference}/${scheme}/${ready ? 'ready' : 'wait'}`}</Text>
      <Text testID="pick-light" onPress={() => setPreference('light')}>
        hell
      </Text>
      <Text testID="pick-system" onPress={() => setPreference('system')}>
        system
      </Text>
    </>
  );
}

const state = () => screen.getByTestId('state').props.children;
const color = () => StyleSheet.flatten(screen.getByTestId('state').props.style).color;
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

/** getItem, das erst nach `delay` ms mit `value` antwortet */
function slowStorage(value: string | null, delay: number) {
  jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(value), delay)));
}

beforeEach(async () => {
  mockSystemScheme = 'light';
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('N1: Frist für die gespeicherte Wahl', () => {
  test('nach der Frist „System“, ein später gelesener Wert wird einmal nachgezogen', async () => {
    jest.useFakeTimers();
    slowStorage('dark', PREFERENCE_TIMEOUT_MS + 500);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(state()).toBe('system/light/wait');
    await advance(PREFERENCE_TIMEOUT_MS);
    expect(state()).toBe('system/light/ready');
    await advance(500);
    expect(state()).toBe('dark/dark/ready');
    expect(color()).toBe(dark.text);
  });

  test('wählt die Person nach der Frist selbst, überschreibt der späte Wert die Wahl nicht', async () => {
    jest.useFakeTimers();
    slowStorage('dark', PREFERENCE_TIMEOUT_MS + 500);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await advance(PREFERENCE_TIMEOUT_MS);
    await fireEvent.press(screen.getByTestId('pick-light'));
    expect(state()).toBe('light/light/ready');
    await advance(500);
    expect(state()).toBe('light/light/ready');
  });

  test('auch die Wahl „System“ nach der Frist gilt als eigene Wahl', async () => {
    jest.useFakeTimers();
    slowStorage('dark', PREFERENCE_TIMEOUT_MS + 500);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await advance(PREFERENCE_TIMEOUT_MS);
    await fireEvent.press(screen.getByTestId('pick-system'));
    await advance(500);
    expect(state()).toBe('system/light/ready');
  });

  test('Unmount vor der Frist und vor der Antwort: keine Zustandsänderung danach, keine Fehler', async () => {
    jest.useFakeTimers();
    slowStorage('dark', 5 * PREFERENCE_TIMEOUT_MS);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const view = await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => view.unmount());
    await advance(10 * PREFERENCE_TIMEOUT_MS);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('N7: Appearance-Vorgabe', () => {
  test('vor dem Lesen der Wahl wird nichts nativ gesetzt; danach genau die wirksame Wahl', async () => {
    jest.useFakeTimers();
    const set = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {});
    slowStorage('dark', 300);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(set).not.toHaveBeenCalled();
    await advance(300);
    expect(state()).toBe('dark/dark/ready');
    expect(set).toHaveBeenLastCalledWith('dark');
    await fireEvent.press(screen.getByTestId('pick-system'));
    expect(set).toHaveBeenLastCalledWith('unspecified');
  });

  test('bei „System“ bestimmt weiterhin useColorScheme das UI-Schema (AK 5)', async () => {
    jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {});
    mockSystemScheme = 'dark';
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => {});
    expect(state()).toBe('system/dark/ready');
    mockSystemScheme = 'light';
    await screen.rerender(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(state()).toBe('system/light/ready');
    expect(color()).toBe(light.text);
  });
});

describe('N8: Style-Cache', () => {
  test('Hin- und Rückwechsel liefert wieder die passenden Styles (keine veralteten Einträge)', async () => {
    mockSystemScheme = 'dark';
    const view = await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => {});
    const darkStyle = screen.getByTestId('state').props.style;
    expect(color()).toBe(dark.text);
    mockSystemScheme = 'light';
    await view.rerender(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(color()).toBe(light.text);
    mockSystemScheme = 'dark';
    await view.rerender(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(color()).toBe(dark.text);
    expect(screen.getByTestId('state').props.style).toBe(darkStyle);
  });

  test('Systemschrift (Ladefehler) bekommt eigene Styles statt der Source-Sans-Variante', async () => {
    const createFontStyles = ({ fonts }: StyleTokens) => StyleSheet.create({ t: { fontFamily: fonts.bold } });
    function FontProbe() {
      const styles = useStyles(createFontStyles);
      return <Text testID="font" style={styles.t} />;
    }
    const view = await render(
      <ThemeProvider>
        <FontProbe />
      </ThemeProvider>,
    );
    await act(async () => {});
    expect(StyleSheet.flatten(screen.getByTestId('font').props.style).fontFamily).toBe('SourceSans3_700Bold');
    await view.rerender(
      <ThemeProvider systemFonts>
        <FontProbe />
      </ThemeProvider>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('font').props.style).fontFamily).not.toBe('SourceSans3_700Bold');
  });
});
