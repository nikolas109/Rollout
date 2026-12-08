import { Redirect } from 'expo-router';
import { TripWizard } from '@/components/TripWizard';
import { Screen } from '@/components/ui';
import { can } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { useGoToLobby } from '@/lib/navigation';
import { convoyApi } from '@/services/convoyService';

/**
 * Neue Fahrt in derselben Kolonne planen – Ersteller und Moderatoren, nach einer beendeten Fahrt (Issue #6).
 * Gleicher Assistent wie beim Anlegen, ohne Namens- und Einladeschritt (Issue #5); vorausgefüllt mit der letzten Route.
 */
export default function PlanTrip() {
  const { bundle, myRole, convoyId } = useConvoy();
  const goToLobby = useGoToLobby();
  if (!bundle) return null;
  if (!can(myRole, 'planTrip')) return <Redirect href={`/convoy/${convoyId}`} />;
  // Nach dem Planen wechselt der Status; die Navigation übernimmt onFinish (kein zweiter Redirect)
  if (bundle.convoy.status !== 'ended') return null;

  return (
    <Screen>
      <TripWizard
        mode="trip"
        initial={bundle.waypoints}
        submitLabel="Fahrt planen"
        onSubmit={async ({ waypoints, route }) => {
          await convoyApi.planTrip(convoyId, waypoints, route);
          return convoyId;
        }}
        onFinish={() => goToLobby()}
      />
    </Screen>
  );
}
