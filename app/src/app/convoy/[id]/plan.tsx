import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { TripWizard } from '@/components/TripWizard';
import { Screen } from '@/components/ui';
import { can } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { useGoToLobby } from '@/lib/navigation';
import { convoyApi } from '@/services/convoyService';

/**
 * Neue Fahrt in derselben Kolonne planen – Ersteller und Personen mit dem Recht "planTrip", nach einer beendeten Fahrt (Issue #6).
 * Gleicher Assistent wie beim Anlegen, ohne Namens- und Einladeschritt (Issue #5); vorausgefüllt mit der letzten Route.
 */
export default function PlanTrip() {
  const { bundle, myContext, convoyId } = useConvoy();
  const goToLobby = useGoToLobby();
  // Eigene Planung läuft oder ist gelungen: Den Statuswechsel führt dann onFinish in die Lobby (kein Hinweis)
  const [submitting, setSubmitting] = useState(false);
  // Der Assistent war sichtbar (Fahrt beendet); Anpassung während des Renderns statt im Effekt
  const [sawEnded, setSawEnded] = useState(false);
  const status = bundle?.convoy.status ?? null;
  const allowed = can(myContext, 'planTrip');
  if (status === 'ended' && !sawEnded) setSawEnded(true);

  // Jemand anderes hat inzwischen geplant (oder gestartet): Hinweis statt leerem Bildschirm, zurück in die Lobby
  useEffect(() => {
    if (!status || status === 'ended' || submitting || !allowed) return;
    if (sawEnded) {
      Alert.alert(
        'Fahrt bereits geplant',
        'Inzwischen hat jemand anderes eine neue Fahrt geplant. Deine Eingaben wurden nicht gespeichert. Ändere stattdessen die Route der geplanten Fahrt.',
      );
    }
    goToLobby();
  }, [status, submitting, allowed, sawEnded, goToLobby]);

  if (!bundle) return null;
  if (!allowed) return <Redirect href={`/convoy/${convoyId}`} />;
  if (status !== 'ended') return null;

  return (
    <Screen>
      <TripWizard
        mode="trip"
        initial={bundle.waypoints}
        submitLabel="Fahrt planen"
        onSubmit={async ({ waypoints, route }) => {
          setSubmitting(true);
          try {
            await convoyApi.planTrip(convoyId, waypoints, route);
          } catch (e) {
            setSubmitting(false);
            throw e;
          }
          return convoyId;
        }}
        onFinish={() => goToLobby()}
      />
    </Screen>
  );
}
