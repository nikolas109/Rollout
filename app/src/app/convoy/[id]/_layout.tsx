import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { ExitWatcher } from '@/components/ExitWatcher';
import { ConvoyProvider } from '@/hooks/useConvoy';
import { useSession } from '@/lib/session';
import { useStackScreenOptions } from '@/lib/themeContext';

export default function ConvoyLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId, profile } = useSession();
  const screenOptions = useStackScreenOptions();
  if (!userId || !profile) return <Redirect href="/welcome" />;

  return (
    <ConvoyProvider convoyId={id} userId={userId}>
      <ExitWatcher userId={userId} />
      <Stack screenOptions={screenOptions}>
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
