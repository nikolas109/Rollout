// AK 7 (Darstellung im ☰-Menü der Startseite), AK 8 (Stack-Optionen und Statusleiste), AK 26 (Laden der Schrift)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import RootLayout from '@/app/_layout';
import ConvoyLayout from '@/app/convoy/[id]/_layout';
import Home from '@/app/index';
import { DebugProvider } from '@/lib/debug';
import { dark, fonts, light, SYSTEM_FONTS } from '@/lib/theme';
import { PREFERENCE_TIMEOUT_MS, ThemeProvider } from '@/lib/themeContext';

let mockSystemScheme: 'light' | 'dark' = 'light';
let mockFonts: [boolean, Error | null] = [true, null];

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockSystemScheme }));
jest.mock('expo-font', () => ({ useFonts: () => mockFonts }));
jest.mock('@expo-google-fonts/source-sans-3', () => ({
  SourceSans3_400Regular: 1,
  SourceSans3_600SemiBold: 2,
  SourceSans3_700Bold: 3,
  SourceSans3_800ExtraBold: 4,
  SourceSans3_900Black: 5,
}));
jest.mock('expo-status-bar', () => {
  const { Text } = jest.requireActual('react-native');
  return { StatusBar: ({ style }: { style: string }) => <Text testID="status-bar">{style}</Text> };
});
jest.mock('expo-router', () => {
  const { Text, View } = jest.requireActual('react-native');
  const { useEffect } = jest.requireActual('react');
  const Stack = ({ screenOptions, children }: { screenOptions: unknown; children: unknown }) => (
    <View testID="stack" screenOptions={screenOptions}>
      {children}
    </View>
  );
  Stack.Screen = function StackScreen() {
    return null;
  };
  return {
    router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
    Stack,
    Redirect: ({ href }: { href: string }) => <Text>{`Umleitung ${href}`}</Text>,
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
    useIsFocused: () => true,
    usePathname: () => '/',
    useLocalSearchParams: () => ({ id: 'c1' }),
  };
});
jest.mock('@/lib/session', () => ({
  SessionProvider: ({ children }: { children: unknown }) => children,
  useSession: () => ({
    loading: false,
    userId: 'me',
    session: {},
    profile: { id: 'me', display_name: 'Jonas', vehicle_model: null, vehicle_color: '#2563EB' },
  }),
}));
jest.mock('@/hooks/useConvoy', () => ({ ConvoyProvider: ({ children }: { children: unknown }) => children }));
jest.mock('@/components/ExitWatcher', () => ({ ExitWatcher: () => null }));
jest.mock('@/lib/supabase', () => ({
  supabase: {},
  isSupabaseConfigured: true,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@/services/convoyService', () => ({ fetchMyConvoys: jest.fn(async () => []) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const STORAGE_KEY = 'convoyconnect.colorScheme';
const flat = (style: unknown) => StyleSheet.flatten(style as never) ?? {};
const settle = () => act(async () => {});

beforeEach(async () => {
  mockSystemScheme = 'light';
  mockFonts = [true, null];
  await AsyncStorage.clear();
});

describe('AK 7: Darstellung im Menü der Startseite', () => {
  async function renderHome() {
    await render(
      <ThemeProvider>
        <Home />
      </ThemeProvider>,
    );
    await settle();
  }
  const option = (name: RegExp) => screen.getByRole('button', { name });

  test('Standard „System“ ist ohne Farbe erkennbar aktiv (✓ und accessibilityState)', async () => {
    await renderHome();
    await fireEvent.press(screen.getByLabelText('Weitere Optionen'));
    // Vorgelesen ohne Emoji und ✓ (N5); sichtbar bleibt das ✓
    expect(option(/Darstellung: System/).props.accessibilityLabel).toBe('Darstellung: System');
    expect(option(/Darstellung: System/).props.accessibilityHint).toMatch(/Karten nachts dunkel/);
    expect(option(/Darstellung: System/).props.accessibilityState).toEqual({ selected: true });
    expect(option(/Darstellung: Hell/).props.accessibilityState).toEqual({ selected: false });
    expect(option(/Darstellung: Dunkel/).props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByText('🌓 Darstellung: System ✓')).toBeTruthy();
  });

  test('2 Taps: ☰ öffnen, „Dunkel“ wählen – wirkt sofort, wird gespeichert und als aktiv markiert', async () => {
    await renderHome();
    const safeArea = () => screen.getByText('Meine Kolonnen').parent!.parent!.parent!;
    const background = () => flat(safeArea().props.style).backgroundColor;
    expect(background()).toBe(light.background);

    await fireEvent.press(screen.getByLabelText('Weitere Optionen')); // Tap 1
    await fireEvent.press(option(/Darstellung: Dunkel/)); // Tap 2
    expect(background()).toBe(dark.background);
    expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe('dark');

    await fireEvent.press(screen.getByLabelText('Weitere Optionen'));
    expect(option(/Darstellung: Dunkel/).props.accessibilityLabel).toBe('Darstellung: Dunkel');
    expect(screen.getByText('🌙 Darstellung: Dunkel ✓')).toBeTruthy();
    expect(option(/Darstellung: Dunkel/).props.accessibilityState).toEqual({ selected: true });
    expect(option(/Darstellung: System/).props.accessibilityState).toEqual({ selected: false });

    await fireEvent.press(option(/Darstellung: Hell/));
    expect(background()).toBe(light.background);
    expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe('light');
  });
});

describe('AK 8: Stack-Optionen und Statusleiste aus dem wirksamen Theme', () => {
  const options = () => screen.getByTestId('stack').props.screenOptions;

  test.each([
    ['light', light, 'dark'],
    ['dark', dark, 'light'],
  ] as const)('Root-Layout bei Systemmodus %s', async (system, palette, statusStyle) => {
    mockSystemScheme = system;
    await render(<RootLayout />);
    await settle();
    expect(options()).toEqual({
      headerStyle: { backgroundColor: palette.background },
      headerTintColor: palette.text,
      headerTitleStyle: { fontFamily: fonts.bold },
      contentStyle: { backgroundColor: palette.background },
    });
    expect(screen.getByTestId('status-bar').props.children).toBe(statusStyle);
  });

  test('gespeicherte Wahl „Dunkel“ überschreibt den hellen Systemmodus', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, 'dark');
    await render(<RootLayout />);
    await settle();
    expect(options().headerStyle).toEqual({ backgroundColor: dark.background });
    expect(screen.getByTestId('status-bar').props.children).toBe('light');
  });

  test.each([
    ['light', light],
    ['dark', dark],
  ] as const)('Kolonnen-Layout bei Systemmodus %s', async (system, palette) => {
    mockSystemScheme = system;
    await render(
      <ThemeProvider>
        <ConvoyLayout />
      </ThemeProvider>,
    );
    await settle();
    expect(options()).toEqual({
      headerStyle: { backgroundColor: palette.background },
      headerTintColor: palette.text,
      headerTitleStyle: { fontFamily: fonts.bold },
      contentStyle: { backgroundColor: palette.background },
    });
  });
});

describe('AK 26: Root-Layout und Schrift', () => {
  test('solange die Schrift lädt: keine Screens, nur eine Fläche in background', async () => {
    mockFonts = [false, null];
    mockSystemScheme = 'dark';
    await render(<RootLayout />);
    await settle();
    expect(screen.queryByTestId('stack')).toBeNull();
    expect(screen.queryByTestId('status-bar')).toBeNull();
    expect(flat(screen.getByTestId('root-loading').props.style).backgroundColor).toBe(dark.background);
  });

  test('bei einem Ladefehler rendert die App trotzdem, mit Systemschrift', async () => {
    mockFonts = [false, new Error('Schrift fehlt')];
    await render(<RootLayout />);
    await settle();
    expect(screen.queryByTestId('root-loading')).toBeNull();
    expect(screen.getByTestId('stack')).toBeTruthy();
    expect(screen.getByTestId('stack').props.screenOptions.headerTitleStyle).toEqual({ fontFamily: undefined });
  });

  test('geladen: Screens mit Source Sans 3', async () => {
    await render(<RootLayout />);
    await settle();
    expect(screen.queryByTestId('root-loading')).toBeNull();
    expect(screen.getByTestId('stack').props.screenOptions.headerTitleStyle).toEqual({ fontFamily: 'SourceSans3_700Bold' });
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('N1: AsyncStorage antwortet nicht', () => {
  test('nach der Frist startet die App mit „System“ statt leer zu bleiben', async () => {
    jest.useFakeTimers();
    jest.mocked(AsyncStorage.getItem).mockImplementationOnce(() => new Promise(() => {}));
    mockSystemScheme = 'dark';
    await render(<RootLayout />);
    expect(screen.queryByTestId('stack')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(PREFERENCE_TIMEOUT_MS);
    });
    expect(screen.getByTestId('stack').props.screenOptions.headerStyle).toEqual({ backgroundColor: dark.background });
  });
});

describe('N2: kein Aufblitzen des Systemschemas beim Start', () => {
  test('gespeichert „Dunkel“, System hell: vor dem Lesen keine helle Fläche, danach die dunkle Ladefläche', async () => {
    let resolve: (value: string | null) => void = () => {};
    jest.mocked(AsyncStorage.getItem).mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    mockFonts = [false, null];
    await render(<RootLayout />);
    expect(screen.queryByTestId('root-loading')).toBeNull();
    expect(screen.queryByTestId('stack')).toBeNull();
    await act(async () => resolve('dark'));
    expect(flat(screen.getByTestId('root-loading').props.style).backgroundColor).toBe(dark.background);
  });
});

describe('N6: Debug-Overlay nutzt die Schrift aus dem Theme', () => {
  test('bei Ladefehler die Systemschrift statt einer nicht geladenen Familie', async () => {
    await AsyncStorage.setItem('convoyconnect.debug', '1');
    await render(
      <ThemeProvider systemFonts>
        <DebugProvider>{null}</DebugProvider>
      </ThemeProvider>,
    );
    await settle();
    expect(flat(screen.getByText('🐞 Startseite').props.style).fontFamily).toBe(SYSTEM_FONTS.extrabold);
  });

  test('geladen: Source Sans 3', async () => {
    await AsyncStorage.setItem('convoyconnect.debug', '1');
    await render(
      <ThemeProvider>
        <DebugProvider>{null}</DebugProvider>
      </ThemeProvider>,
    );
    await settle();
    expect(flat(screen.getByText('🐞 Startseite').props.style).fontFamily).toBe(fonts.extrabold);
  });
});
