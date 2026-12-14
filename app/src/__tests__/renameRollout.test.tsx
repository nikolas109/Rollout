import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Share, Text } from 'react-native';
import RootLayout from '@/app/_layout';
import Welcome from '@/app/welcome';
import { InviteCard, inviteUrl } from '@/components/InviteCard';
import { DEMO_FLEET_DRIVERS } from '@/domain/demoFleet';
import { buildInviteLink, INVITE_LINK_PREFIX, parseInvitePayload } from '@/domain/invite';
import { toLngLat, type LatLng } from '@/domain/geo';
import { DebugProvider, useDebug } from '@/lib/debug';
import { ThemeProvider, useTheme } from '@/lib/themeContext';
import type { RouteResult } from '@/lib/types';
import { startDemoFleetTrip, stopDemoFleet } from '@/services/demoFleetService';
import { calculateRoute } from '@/services/routingService';

// Node-Module ohne @types/node typisieren (vgl. iosConfig.test.ts)
type Dirent = { name: string; isDirectory(): boolean };
const fs = jest.requireActual<{
  existsSync(file: string): boolean;
  readdirSync(dir: string, options: { withFileTypes: true }): Dirent[];
  readFileSync(file: string, encoding: 'utf8'): string;
}>('fs');
const path = jest.requireActual<{
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
  dirname(file: string): string;
}>('path');

const APP = path.resolve(path.dirname(expect.getState().testPath!), '../..');
const REPO = path.resolve(APP, '..');

function readJson<T = Record<string, unknown>>(fullPath: string): T {
  expect(fs.existsSync(fullPath)).toBe(true);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

/** Entfernt Zeilenkommentare (außerhalb von Strings) und nachgestellte Kommas aus JSONC. */
function parseJsonc<T = Record<string, unknown>>(raw: string): T {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      if (i < raw.length) out += '\n';
      continue;
    }
    out += ch;
  }
  const withoutTrailingCommas = out.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(withoutTrailingCommas) as T;
}

const capturedScreens: { name: string; options?: { title?: string } }[] = [];

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => 'light' }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('@expo-google-fonts/source-sans-3', () => ({
  SourceSans3_400Regular: 1,
  SourceSans3_600SemiBold: 2,
  SourceSans3_700Bold: 3,
  SourceSans3_800ExtraBold: 4,
  SourceSans3_900Black: 5,
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => {
  const { Text: RNText, View } = jest.requireActual('react-native');
  const Stack = ({ children }: { children: unknown }) => <View testID="stack">{children}</View>;
  Stack.Screen = function StackScreen(props: { name: string; options?: { title?: string } }) {
    capturedScreens.push(props);
    return null;
  };
  return {
    router: { push: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn() },
    Stack,
    Redirect: ({ href }: { href: string }) => <RNText>{`Redirect ${href}`}</RNText>,
    useIsFocused: () => true,
    usePathname: () => '/',
  };
});
jest.mock('expo-linking', () => ({
  createURL: (routePath: string, opts?: { queryParams?: Record<string, string> }) => {
    const code = opts?.queryParams?.code;
    return code ? `rollout://${routePath}?code=${encodeURIComponent(code)}` : `rollout://${routePath}`;
  },
}));
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('@/lib/session', () => ({
  SessionProvider: ({ children }: { children: unknown }) => children,
  useSession: () => ({
    loading: false,
    userId: null,
    session: null,
    profile: null,
    signInWithProfile: jest.fn(async () => undefined),
    requestLoginCode: jest.fn(async () => undefined),
    confirmLoginCode: jest.fn(async () => undefined),
  }),
}));
jest.mock('@/lib/supabase', () => ({ supabaseUrl: 'http://localhost', supabaseKey: 'key' }));
jest.mock('@/services/routingService', () => ({ calculateRoute: jest.fn() }));

type AuthCallback = (event: string, session: { refresh_token?: string } | null) => void;
const authCallbacks: { storageKey?: string; cb: AuthCallback }[] = [];
const mockRefreshSession = jest.fn(async () => ({ data: { user: null } }));
const mockSignInAnonymously = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn((_url: string, _key: string, opts?: { auth?: { storageKey?: string } }) => {
    const storageKey = opts?.auth?.storageKey;
    const query = {
      upsert: jest.fn(async () => ({ error: null })),
      select: () => query,
      eq: () => query,
      order: async () => ({ data: [] }),
      single: async () => ({ data: { status: 'ended', route_geometry: null, route_updated_at: null }, error: null }),
    };
    return {
      auth: {
        onAuthStateChange: jest.fn((cb: AuthCallback) => {
          authCallbacks.push({ storageKey, cb });
        }),
        refreshSession: mockRefreshSession,
        signInAnonymously: mockSignInAnonymously,
      },
      from: () => query,
      rpc: jest.fn(async () => ({ error: null })),
    };
  }),
}));

const mockedCreateClient = createClient as jest.MockedFunction<typeof createClient>;
const mockedCalculateRoute = calculateRoute as jest.MockedFunction<typeof calculateRoute>;
const settle = () => act(async () => {});

beforeEach(async () => {
  capturedScreens.length = 0;
  authCallbacks.length = 0;
  await AsyncStorage.clear();
  jest.clearAllMocks();
  let userSeq = 0;
  mockSignInAnonymously.mockImplementation(async () => ({ data: { user: { id: `demo-user-${++userSeq}` } }, error: null }));
  mockedCalculateRoute.mockImplementation(
    async (points: LatLng[]): Promise<RouteResult> => ({
      geometry: { type: 'LineString', coordinates: points.map(toLngLat) },
      distance_m: 1000,
      duration_s: 100,
      steps: [],
      approximate: false,
    }),
  );
});

afterEach(() => {
  stopDemoFleet();
  jest.restoreAllMocks();
});

describe('Umbenennung zu Rollout: app/app.json', () => {
  type AppJson = {
    expo: {
      name?: unknown;
      slug?: unknown;
      scheme?: unknown;
      ios?: { bundleIdentifier?: unknown };
      android?: { package?: unknown };
      plugins?: unknown[];
    };
  };

  function getPluginConfig(plugins: unknown[] | undefined, pluginName: string): Record<string, unknown> | undefined {
    const entry = (plugins ?? []).find((p) => Array.isArray(p) && p[0] === pluginName) as [string, Record<string, unknown>] | undefined;
    return entry?.[1];
  }

  test('setzt Name, Slug, Scheme (String, kein Array), Bundle-ID und Android-Package auf Rollout', () => {
    const { expo } = readJson<AppJson>(path.join(APP, 'app.json'));

    expect(expo.name).toBe('Rollout');
    expect(expo.slug).toBe('rollout');
    expect(typeof expo.scheme).toBe('string');
    expect(Array.isArray(expo.scheme)).toBe(false);
    expect(expo.scheme).toBe('rollout');
    expect(expo.ios?.bundleIdentifier).toBe('de.rollout.app');
    expect(expo.android?.package).toBe('de.rollout.app');
  });

  test('beide Permission-Texte beginnen mit "Rollout" und enthalten kein "ConvoyConnect"', () => {
    const raw = fs.readFileSync(path.join(APP, 'app.json'), 'utf8');
    const { expo } = JSON.parse(raw) as AppJson;
    const locationCfg = getPluginConfig(expo.plugins, 'expo-location');
    const cameraCfg = getPluginConfig(expo.plugins, 'expo-camera');

    expect(typeof locationCfg?.locationWhenInUsePermission).toBe('string');
    expect(String(locationCfg?.locationWhenInUsePermission).startsWith('Rollout')).toBe(true);
    expect(typeof cameraCfg?.cameraPermission).toBe('string');
    expect(String(cameraCfg?.cameraPermission).startsWith('Rollout')).toBe(true);
    expect(raw.toLowerCase()).not.toContain('convoyconnect');
  });
});

describe('Umbenennung zu Rollout: Deep-Links und Scanner (domain/invite.ts)', () => {
  test('INVITE_LINK_PREFIX und buildInviteLink nutzen rollout://join?code=', () => {
    expect(INVITE_LINK_PREFIX).toBe('rollout://join?code=');
    expect(buildInviteLink('K7X2QP')).toBe('rollout://join?code=K7X2QP');
    expect(parseInvitePayload(buildInviteLink('K7X2QP'))).toBe('K7X2QP');
  });

  test('parseInvitePayload liest URL-kodierte Rollout-Links und alte convoyconnect-Links', () => {
    expect(parseInvitePayload('rollout://join?code=K7X%202QP')).toBe('K7X2QP');
    expect(parseInvitePayload('convoyconnect://join?code=ABC123')).toBe('ABC123');
    expect(parseInvitePayload('exp://192.168.1.5:8081/--/join?code=ab-cd-12')).toBe('ABCD12');
    expect(parseInvitePayload('https://example.org/join?ref=qr&code=XY98ZT#frag')).toBe('XY98ZT');
  });

  test('Grenzwerte und Fehlerfälle: Länge 6/12, zu kurz, zu lang, leer, kaputte %-Kodierung', () => {
    expect(parseInvitePayload(buildInviteLink('AB1234'))).toBe('AB1234');
    expect(parseInvitePayload(buildInviteLink('AB1234CD5678'))).toBe('AB1234CD5678');

    expect(parseInvitePayload('rollout://join?code=AB123')).toBeNull();
    expect(parseInvitePayload('rollout://join?code=AB1234CD56789')).toBeNull();
    expect(parseInvitePayload('rollout://join?code=')).toBeNull();
    expect(parseInvitePayload('rollout://join?code=%E0%A4%A')).toBeNull();
    expect(parseInvitePayload('')).toBeNull();
  });
});

describe('Umbenennung zu Rollout: UI-Texte (InviteCard, _layout, welcome)', () => {
  test('InviteCard teilt den geforderten Text mit Name, Code und Link', async () => {
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await render(<InviteCard code="K7X2QP" convoyName="Eifel-Tour" />);

    await fireEvent.press(screen.getByRole('button', { name: 'Teilen' }));

    expect(shareSpy).toHaveBeenCalledTimes(1);
    expect(shareSpy).toHaveBeenCalledWith({
      message: `Komm mit zur Ausfahrt „Eifel-Tour“ in Rollout! Code: K7X2QP\n${inviteUrl('K7X2QP')}`,
    });
  });

  test('Grenzfall InviteCard: Sonderzeichen im Ausfahrtsnamen bleiben erhalten, kein ConvoyConnect', async () => {
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await render(<InviteCard code="ABC123" convoyName="Alpen & Pass – Frühjahr" />);

    await fireEvent.press(screen.getByRole('button', { name: 'Teilen' }));

    const msg = shareSpy.mock.calls[0]?.[0]?.message ?? '';
    expect(msg).toBe(`Komm mit zur Ausfahrt „Alpen & Pass – Frühjahr“ in Rollout! Code: ABC123\n${inviteUrl('ABC123')}`);
    expect(msg.toLowerCase()).not.toContain('convoyconnect');
  });

  test('Startbildschirm-Titel in _layout.tsx ist "Rollout"', async () => {
    await render(<RootLayout />);
    await settle();

    const indexScreen = capturedScreens.find((s) => s.name === 'index');
    expect(indexScreen).toBeDefined();
    expect(indexScreen?.options?.title).toBe('Rollout');
  });

  test('Willkommenstext in welcome.tsx beginnt mit "Rollout zeigt"', async () => {
    await render(<Welcome />);
    const intro = screen.getByText(/^Rollout zeigt/);
    expect(intro).toBeTruthy();
    expect(screen.queryByText(/ConvoyConnect/i)).toBeNull();
  });
});

describe('Umbenennung zu Rollout: AsyncStorage-Schlüssel ohne Übernahme alter Schlüssel', () => {
  function ThemeProbe() {
    const { preference, setPreference } = useTheme();
    return (
      <>
        <Text testID="theme-pref">{preference}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="set-dark" onPress={() => setPreference('dark')} />
      </>
    );
  }

  function DebugProbe() {
    const { enabled, setEnabled } = useDebug();
    return (
      <>
        <Text testID="debug-enabled">{String(enabled)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="toggle-debug" onPress={() => setEnabled(!enabled)} />
      </>
    );
  }

  test('ThemeProvider nutzt rollout.colorScheme und ignoriert altes convoyconnect.colorScheme', async () => {
    await AsyncStorage.setItem('convoyconnect.colorScheme', 'dark');
    await render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await settle();

    expect(screen.getByTestId('theme-pref').props.children).toBe('system');
    expect(await AsyncStorage.getItem('rollout.colorScheme')).toBeNull();

    await fireEvent.press(screen.getByLabelText('set-dark'));
    expect(await AsyncStorage.getItem('rollout.colorScheme')).toBe('dark');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('rollout.colorScheme', 'dark');
  });

  test('DebugProvider nutzt rollout.debug und ignoriert altes convoyconnect.debug', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await AsyncStorage.setItem('convoyconnect.debug', '1');
    await render(
      <DebugProvider>
        <DebugProbe />
      </DebugProvider>,
    );
    await settle();

    expect(screen.getByTestId('debug-enabled').props.children).toBe('false');
    expect(await AsyncStorage.getItem('rollout.debug')).toBeNull();

    await fireEvent.press(screen.getByLabelText('toggle-debug'));
    expect(screen.getByTestId('debug-enabled').props.children).toBe('true');
    expect(await AsyncStorage.getItem('rollout.debug')).toBe('1');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('rollout.debug', '1');
  });

  test('demoFleetService nutzt rollout.demoFleet.sessions und rollout.demo.<Profilname>, ignoriert convoyconnect.*', async () => {
    await AsyncStorage.setItem('convoyconnect.demoFleet.sessions', JSON.stringify({ [DEMO_FLEET_DRIVERS[0].name]: 'legacy-token' }));

    await startDemoFleetTrip({
      convoyId: 'c1',
      inviteCode: 'K7X2QP',
      meetup: { lat: 50.33, lng: 6.94 },
      startTrip: async () => undefined,
    });

    // Alter Schlüssel wurde nicht übernommen → kein refreshSession mit legacy-token
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(AsyncStorage.getItem).toHaveBeenCalledWith('rollout.demoFleet.sessions');
    expect(AsyncStorage.getItem).not.toHaveBeenCalledWith('convoyconnect.demoFleet.sessions');

    // Jeder Demo-Fahrer erhält storageKey rollout.demo.<Profilname>
    expect(mockedCreateClient).toHaveBeenCalledTimes(DEMO_FLEET_DRIVERS.length);
    const storageKeys = mockedCreateClient.mock.calls.map(([, , opts]) => opts?.auth?.storageKey);
    expect(storageKeys).toEqual(DEMO_FLEET_DRIVERS.map((d) => `rollout.demo.${d.name}`));
    for (const key of storageKeys) {
      expect(key).not.toContain('convoyconnect');
    }

    // Auth-Event speichert Refresh-Token unter rollout.demoFleet.sessions
    const firstDriver = DEMO_FLEET_DRIVERS[0];
    const entry = authCallbacks.find((c) => c.storageKey === `rollout.demo.${firstDriver.name}`);
    expect(entry).toBeDefined();
    entry!.cb('SIGNED_IN', { refresh_token: 'tok-new' });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('rollout.demoFleet.sessions', JSON.stringify({ [firstDriver.name]: 'tok-new' }));
  });
});

describe('Umbenennung zu Rollout: Supabase-Konfiguration und Mail-Templates', () => {
  type SupabaseConfig = {
    project_id?: string;
    auth?: {
      email?: {
        template?: {
          magic_link?: { subject?: string; content_path?: string };
          email_change?: { subject?: string; content_path?: string };
        };
      };
    };
  };

  test('supabase/config.jsonc hat project_id "rollout" und Mail-Betreffe mit "Rollout"', () => {
    const raw = fs.readFileSync(path.join(REPO, 'supabase', 'config.jsonc'), 'utf8');
    const config = parseJsonc<SupabaseConfig>(raw);

    expect(config.project_id).toBe('rollout');
    const magicSubject = config.auth?.email?.template?.magic_link?.subject ?? '';
    const emailChangeSubject = config.auth?.email?.template?.email_change?.subject ?? '';

    expect(magicSubject).toContain('Rollout');
    expect(emailChangeSubject).toContain('Rollout');
    expect(magicSubject.toLowerCase()).not.toContain('convoyconnect');
    expect(emailChangeSubject.toLowerCase()).not.toContain('convoyconnect');
  });

  test('supabase/templates/*.html nennen Rollout, behalten Platzhalter unverändert und enthalten kein ConvoyConnect', () => {
    const templatesDir = path.join(REPO, 'supabase', 'templates');
    const htmlFiles = fs
      .readdirSync(templatesDir, { withFileTypes: true })
      .filter((e) => !e.isDirectory() && e.name.endsWith('.html'))
      .map((e) => e.name)
      .sort();

    expect(htmlFiles).toEqual(['email_change.html', 'magic_link.html']);

    for (const file of htmlFiles) {
      const html = fs.readFileSync(path.join(templatesDir, file), 'utf8');
      expect(html).toContain('Rollout');
      expect(html.toLowerCase()).not.toContain('convoyconnect');
      expect(html).toContain('{{ .Token }}');
    }

    const emailChangeHtml = fs.readFileSync(path.join(templatesDir, 'email_change.html'), 'utf8');
    expect(emailChangeHtml).toContain('{{ .NewEmail }}');
  });
});

describe('Umbenennung zu Rollout: package.json-Namen', () => {
  test.each([
    ['app/package.json', 'rollout-app'],
    ['simulator/package.json', 'rollout-simulator'],
    ['supabase/tests/package.json', 'rollout-db-tests'],
  ])('%s hat name === %s', (relativePath, expectedName) => {
    const pkg = readJson<{ name?: string }>(path.join(REPO, relativePath));
    expect(pkg.name).toBe(expectedName);
  });
});
