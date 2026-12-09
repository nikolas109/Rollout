// QA (Ringo): Theme-Wechsel zur Laufzeit im Root-Layout ohne neues Mounten (AK 4, 5, 8)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import RootLayout from '@/app/_layout';
import Home from '@/app/index';
import { dark, fonts, light } from '@/lib/theme';
import { ThemeProvider } from '@/lib/themeContext';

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

function countStackMounts() {
  // Der Stack-Mock rendert einen View mit testID „stack“; dessen Instanz bleibt bei einem Update gleich
  return screen.getByTestId('stack');
}

describe('Root-Layout: Systemmodus wechselt zur Laufzeit', () => {
  test('Kopfzeile, Inhalt und Statusleiste wechseln, der Stack bleibt dieselbe Instanz', async () => {
    const view = await render(<RootLayout />);
    await settle();
    const before = countStackMounts();
    expect(before.props.screenOptions.headerStyle).toEqual({ backgroundColor: light.background });
    expect(screen.getByTestId('status-bar').props.children).toBe('dark');

    mockSystemScheme = 'dark';
    await view.rerender(<RootLayout />);
    await settle();
    const after = countStackMounts();
    expect(after).toBe(before);
    expect(after.props.screenOptions).toEqual({
      headerStyle: { backgroundColor: dark.background },
      headerTintColor: dark.text,
      headerTitleStyle: { fontFamily: fonts.bold },
      contentStyle: { backgroundColor: dark.background },
    });
    expect(screen.getByTestId('status-bar').props.children).toBe('light');
  });

  test('gespeicherte Wahl „Hell“ ignoriert einen Wechsel des Systemmodus', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, 'light');
    mockSystemScheme = 'dark';
    const view = await render(<RootLayout />);
    await settle();
    expect(screen.getByTestId('stack').props.screenOptions.headerStyle).toEqual({ backgroundColor: light.background });
    mockSystemScheme = 'light';
    await view.rerender(<RootLayout />);
    mockSystemScheme = 'dark';
    await view.rerender(<RootLayout />);
    await settle();
    expect(screen.getByTestId('stack').props.screenOptions.headerStyle).toEqual({ backgroundColor: light.background });
  });

  test('Lesefehler von AsyncStorage: Start mit „System“ statt Hängenbleiben', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('kaputt'));
    mockSystemScheme = 'dark';
    await render(<RootLayout />);
    await settle();
    expect(screen.queryByTestId('root-loading')).toBeNull();
    expect(screen.getByTestId('stack').props.screenOptions.headerStyle).toEqual({ backgroundColor: dark.background });
  });
});

describe('Menü der Startseite: Barrierefreiheit der Darstellungswahl', () => {
  test('genau ein Eintrag ist ausgewählt, jeder hat Rolle „button“ und Mindesthöhe', async () => {
    await render(
      <ThemeProvider>
        <Home />
      </ThemeProvider>,
    );
    await settle();
    await fireEvent.press(screen.getByLabelText('Weitere Optionen'));
    const entries = screen.getAllByRole('button', { name: /Darstellung:/ });
    expect(entries).toHaveLength(3);
    expect(entries.filter((e) => e.props.accessibilityState?.selected === true)).toHaveLength(1);
    for (const e of entries) expect(flat(e.props.style).minHeight).toBeGreaterThanOrEqual(48);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});
