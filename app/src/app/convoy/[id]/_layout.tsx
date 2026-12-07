import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Alert } from 'react-native';
import { ConvoyProvider, useConvoy } from '@/hooks/useConvoy';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';

function RemovedWatcher() {
  const { removed, bundle } = useConvoy();
  useEffect(() => {
    if (!removed) return;
    Alert.alert('Entfernt', `Du wurdest aus „${bundle?.convoy.name ?? 'der Kolonne'}“ entfernt.`);
    router.dismissTo('/');
  }, [removed, bundle?.convoy.name]);
  return null;
}

export default function ConvoyLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId, profile } = useSession();
  if (!userId || !profile) return <Redirect href="/welcome" />;

  return (
    <ConvoyProvider convoyId={id} userId={userId}>
      <RemovedWatcher />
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
      </Stack>
    </ConvoyProvider>
  );
}
