import { Redirect } from 'expo-router';
import { RouteEditor } from '@/components/RouteEditor';
import { Card, Muted, Screen } from '@/components/ui';
import { can } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { goToLobby } from '@/lib/navigation';
import { convoyApi } from '@/services/convoyService';

/** Neue Fahrt in derselben Kolonne planen – Ersteller und Moderatoren, nach einer beendeten Fahrt (Issue #6) */
export default function PlanTrip() {
  const { bundle, myRole, convoyId } = useConvoy();
  if (!bundle) return null;
  if (!can(myRole, 'planTrip')) return <Redirect href={`/convoy/${convoyId}`} />;
  // Nach dem Planen wechselt der Status; die Navigation übernimmt onSubmit (kein zweiter Redirect)
  if (bundle.convoy.status !== 'ended') return null;

  return (
    <Screen>
      <Card>
        <Muted>Mitglieder, Rollen und Einladungscode bleiben erhalten. Vorausgefüllt ist die letzte Route.</Muted>
      </Card>
      <RouteEditor
        initial={bundle.waypoints}
        submitLabel="Fahrt planen"
        onSubmit={async (waypoints, route) => {
          await convoyApi.planTrip(convoyId, waypoints, route);
          goToLobby(convoyId);
        }}
      />
    </Screen>
  );
}
