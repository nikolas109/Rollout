import {
  SourceSans3_400Regular,
  SourceSans3_600SemiBold,
  SourceSans3_700Bold,
  SourceSans3_800ExtraBold,
  SourceSans3_900Black,
} from '@expo-google-fonts/source-sans-3';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DebugProvider } from '@/lib/debug';
import { SessionProvider } from '@/lib/session';
import { fonts } from '@/lib/theme';
import { ThemeProvider, useStackScreenOptions, useTheme } from '@/lib/themeContext';

/** Source Sans 3 in den Gewichten 400, 600, 700, 800 und 900 – Namen wie die Font-Tokens */
const FONT_ASSETS = {
  [fonts.regular]: SourceSans3_400Regular,
  [fonts.semibold]: SourceSans3_600SemiBold,
  [fonts.bold]: SourceSans3_700Bold,
  [fonts.extrabold]: SourceSans3_800ExtraBold,
  [fonts.black]: SourceSans3_900Black,
};

export default function RootLayout() {
  const [loaded, error] = useFonts(FONT_ASSETS);
  // Ladefehler: Systemschrift, sonst läuft die App normal
  const failed = !!error;
  return (
    <SafeAreaProvider>
      <ThemeProvider systemFonts={failed}>
        <Root fontsReady={loaded || failed} />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({ fontsReady }: { fontsReady: boolean }) {
  const { colors, scheme, ready } = useTheme();
  const screenOptions = useStackScreenOptions();
  // Gespeicherte Darstellung noch unbekannt (höchstens PREFERENCE_TIMEOUT_MS): nichts zeichnen, der native Start-
  // bildschirm bleibt stehen. Eine Fläche im Systemschema würde bei gespeicherter Gegenwahl kurz aufblitzen.
  if (!ready) return null;
  // Bis die Schrift geladen ist: nur eine Fläche in der Hintergrundfarbe des wirksamen Schemas
  if (!fontsReady) return <View testID="root-loading" style={{ flex: 1, backgroundColor: colors.background }} />;

  return (
    <SessionProvider>
      <DebugProvider>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={screenOptions}>
          <Stack.Screen name="index" options={{ title: 'ConvoyConnect' }} />
          <Stack.Screen name="welcome" options={{ title: 'Willkommen', headerBackVisible: false }} />
          <Stack.Screen name="profile" options={{ title: 'Profil & Fahrzeug' }} />
          <Stack.Screen name="convoy/new" options={{ title: 'Kolonne erstellen' }} />
          <Stack.Screen name="join" options={{ title: 'Kolonne beitreten' }} />
          <Stack.Screen name="convoy/[id]" options={{ headerShown: false }} />
        </Stack>
      </DebugProvider>
    </SessionProvider>
  );
}
