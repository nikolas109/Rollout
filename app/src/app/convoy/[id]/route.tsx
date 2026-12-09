import { Redirect, router } from 'expo-router';
import { RouteEditor } from '@/components/RouteEditor';
import { Card, Muted, Screen } from '@/components/ui';
import { can } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { convoyApi } from '@/services/convoyService';

/** Ziel und Wegpunkte ändern – nur Ersteller und Personen mit dem Recht "editRoute" (FA-07, US-MO-02) */
export default function EditRoute() {
  const { bundle, myContext, convoyId } = useConvoy();
  if (!bundle) return null;
  if (!can(myContext, 'editRoute')) return <Redirect href={`/convoy/${convoyId}`} />;

  return (
    <Screen>
      {bundle.convoy.status === 'active' ? (
        <Card>
          <Muted>⚠ Die Fahrt läuft. Bitte nur als Beifahrer:in oder im Stand bearbeiten. Alle sehen die neue Route sofort.</Muted>
        </Card>
      ) : null}
      <RouteEditor
        initial={bundle.waypoints}
        submitLabel="Route speichern & an alle senden"
        onSubmit={async (waypoints, route) => {
          await convoyApi.updateRoute(convoyId, waypoints, route);
          router.back();
        }}
      />
    </Screen>
  );
}
