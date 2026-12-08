import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { ExitWatcher } from '@/components/ExitWatcher';
import { ConvoyProvider } from '@/hooks/useConvoy';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';

export default function ConvoyLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId, profile } = useSession();
  if (!userId || !profile) return <Redirect href="/welcome" />;

  return (
    <ConvoyProvider convoyId={id} userId={userId}>
      <ExitWatcher userId={userId} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Kolonne' }} />
        <Stack.Screen name="map" options={{ headerShown: false }} />
        <Stack.Screen name="members" options={{ title: 'Teilnehmende', presentation: 'modal' }} />
        <Stack.Screen name="route" options={{ title: 'Route bearbeiten' }} />
        <Stack.Screen name="plan" options={{ title: 'Neue Fahrt planen' }} />
        <Stack.Screen name="permissions" options={{ title: 'Berechtigungen' }} />
        <Stack.Screen name="moderation" options={{ title: 'Moderator-Dashboard' }} />
      </Stack>
    </ConvoyProvider>
  );
}
