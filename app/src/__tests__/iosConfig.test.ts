import { BackHandler, Platform } from 'react-native';
import { DARK_MAP_STYLE, LIGHT_MAP_STYLE, mapSchemeProps } from '@/lib/mapStyle';

// Node-Module ohne @types/node typisieren (vgl. lib/__tests__/sourceRules.test.ts)
type Dirent = { name: string; isDirectory(): boolean };
const fs = jest.requireActual<{
  existsSync(file: string): boolean;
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

const APP = path.resolve(path.dirname(expect.getState().testPath!), '../..');
const SRC = path.join(APP, 'src');

function readJson<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = path.join(APP, relativePath);
  expect(fs.existsSync(fullPath)).toBe(true);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

function sourceFiles(dir = SRC): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AK 1: app/eas.json (EAS-Profil ios-simulator)', () => {
  type EasJson = {
    cli?: { version?: string; appVersionSource?: string };
    build?: Record<
      string,
      {
        environment?: string;
        distribution?: string;
        developmentClient?: boolean;
        ios?: { simulator?: boolean; buildConfiguration?: string };
      }
    >;
  };

  test('ist gültiges JSON mit Profil build.ios-simulator (Release-Simulator, preview)', () => {
    const eas = readJson<EasJson>('eas.json');
    const profile = eas.build?.['ios-simulator'];

    expect(profile).toBeDefined();
    expect(profile?.environment).toBe('preview');
    expect(profile?.ios?.simulator).toBe(true);
    expect(profile?.ios?.buildConfiguration).toBe('Release');
  });

  test('Grenzfall: kein developmentClient im ios-simulator-Profil (eigenständiges JS-Bundle)', () => {
    const eas = readJson<EasJson>('eas.json');
    const profile = eas.build?.['ios-simulator'];

    expect(profile?.developmentClient).not.toBe(true);
    expect('developmentClient' in (profile ?? {})).toBe(false);
    expect(eas.cli?.appVersionSource).toBe('local');
  });
});

describe('AK 2: app/app.json (iOS-Metadaten)', () => {
  type AppJson = {
    expo: {
      scheme?: string;
      plugins?: unknown[];
      ios?: {
        bundleIdentifier?: unknown;
        buildNumber?: unknown;
        config?: { usesNonExemptEncryption?: unknown };
      };
      android?: { package?: string };
    };
  };

  test('enthält buildNumber als String, usesNonExemptEncryption=false, bundleIdentifier und scheme', () => {
    const { expo } = readJson<AppJson>('app.json');

    expect(typeof expo.ios?.buildNumber).toBe('string');
    expect(expo.ios?.buildNumber).toBe('1');
    expect(expo.ios?.config?.usesNonExemptEncryption).toBe(false);
    expect(expo.ios?.bundleIdentifier).toBe('de.convoyconnect.app');
    expect(expo.scheme).toBe('convoyconnect');
  });

  test('Grenzfall: buildNumber ist keine Zahl, usesNonExemptEncryption strikt boolean false, kein expo-dev-client', () => {
    const { expo } = readJson<AppJson>('app.json');

    expect(expo.ios?.buildNumber).not.toBe(1);
    expect(typeof expo.ios?.config?.usesNonExemptEncryption).toBe('boolean');
    expect(expo.ios?.bundleIdentifier).toBe(expo.android?.package);
    const pluginNames = (expo.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));
    expect(pluginNames).not.toContain('expo-dev-client');
  });
});

describe('AK 3: app/package.json (Skripte für iOS-Simulator und bestehende Start-Skripte)', () => {
  type PackageJson = {
    scripts: Record<string, string>;
    dependencies: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  test('enthält build:ios-sim und run:ios-sim mit Profil ios-simulator', () => {
    const pkg = readJson<PackageJson>('package.json');

    expect(pkg.scripts['build:ios-sim']).toMatch(/\beas(?:-cli@latest)?\s+build\b/);
    expect(pkg.scripts['build:ios-sim']).toContain('--platform ios');
    expect(pkg.scripts['build:ios-sim']).toContain('--profile ios-simulator');

    expect(pkg.scripts['run:ios-sim']).toMatch(/\beas(?:-cli@latest)?\s+build:run\b/);
    expect(pkg.scripts['run:ios-sim']).toContain('--platform ios');
    expect(pkg.scripts['run:ios-sim']).toContain('--profile ios-simulator');
    expect(pkg.scripts['run:ios-sim']).toContain('--latest');
  });

  test('lässt bestehende Skripte "ios" und "android" unverändert', () => {
    const pkg = readJson<PackageJson>('package.json');

    expect(pkg.scripts.ios).toBe('expo start --ios');
    expect(pkg.scripts.android).toBe('expo start --android');
  });

  test('Grenzfall: kein expo-dev-client in den Abhängigkeiten', () => {
    const pkg = readJson<PackageJson>('package.json');

    expect(pkg.dependencies).not.toHaveProperty('expo-dev-client');
    expect(pkg.devDependencies ?? {}).not.toHaveProperty('expo-dev-client');
  });
});

describe('AK 5: iOS-Verhalten (Apple Maps ohne Google-Provider, BackHandler wirkungslos)', () => {
  test('keine MapView nutzt Google-Provider (PROVIDER_GOOGLE oder provider="google")', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const code = fs.readFileSync(file, 'utf8');
      if (/\bPROVIDER_GOOGLE\b/.test(code) || /provider\s*=\s*[{"']google/i.test(code)) {
        offenders.push(path.relative(SRC, file).split(path.sep).join('/'));
      }
    }
    expect(offenders).toEqual([]);
  });

  test('mapSchemeProps setzt auf iOS nur userInterfaceStyle und kein customMapStyle', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    expect(mapSchemeProps('light')).toEqual({ userInterfaceStyle: 'light', customMapStyle: undefined });
    expect(mapSchemeProps('dark')).toEqual({ userInterfaceStyle: 'dark', customMapStyle: undefined });

    jest.replaceProperty(Platform, 'OS', 'android');
    expect(mapSchemeProps('light')).toEqual({ userInterfaceStyle: 'light', customMapStyle: LIGHT_MAP_STYLE });
    expect(mapSchemeProps('dark')).toEqual({ userInterfaceStyle: 'dark', customMapStyle: DARK_MAP_STYLE });
  });

  test('BackHandler.addEventListener ist auf iOS ohne Fehler registrier- und entfernbar (wirkungslos)', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const handler = jest.fn(() => true);
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);

    expect(subscription).toBeDefined();
    expect(typeof subscription.remove).toBe('function');
    expect(() => subscription.remove()).not.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });
});
