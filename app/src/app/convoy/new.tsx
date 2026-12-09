import { Redirect, router } from 'expo-router';
import { TripWizard } from '@/components/TripWizard';
import { Screen } from '@/components/ui';
import { useSession } from '@/lib/session';
import { convoyApi } from '@/services/convoyService';

/**
 * Kolonne Schritt für Schritt anlegen (FA-02, US-E-01, Issue #5):
 * Treffpunkt → Ziel → Zwischenstopps → Name → Zusammenfassung → Einladen
 */
export default function NewConvoy() {
  const { session, profile } = useSession();
  if (!session || !profile) return <Redirect href="/welcome" />;

  return (
    <Screen>
      <TripWizard
        mode="convoy"
        submitLabel="Kolonne erstellen"
        onSubmit={({ name, waypoints, route }) => convoyApi.create(name, waypoints, route)}
        onFinish={(id) => router.replace(`/convoy/${id}`)}
      />
    </Screen>
  );
}
