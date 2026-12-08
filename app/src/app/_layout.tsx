import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DebugProvider } from '@/lib/debug';
import { SessionProvider } from '@/lib/session';
import { colors } from '@/lib/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <DebugProvider>
          <StatusBar style="light" />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.background },
              headerTintColor: colors.text,
              headerTitleStyle: { fontWeight: '700' },
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="index" options={{ title: 'ConvoyConnect' }} />
            <Stack.Screen name="welcome" options={{ title: 'Willkommen', headerBackVisible: false }} />
            <Stack.Screen name="profile" options={{ title: 'Profil & Fahrzeug' }} />
            <Stack.Screen name="convoy/new" options={{ title: 'Kolonne erstellen' }} />
            <Stack.Screen name="join" options={{ title: 'Kolonne beitreten' }} />
            <Stack.Screen name="convoy/[id]" options={{ headerShown: false }} />
          </Stack>
        </DebugProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
