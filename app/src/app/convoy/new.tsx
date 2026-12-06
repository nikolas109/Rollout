import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { RouteEditor } from '@/components/RouteEditor';
import { Muted, Screen, TextField } from '@/components/ui';
import { useSession } from '@/lib/session';
import type { Waypoint } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';

const NO_WAYPOINTS: Waypoint[] = [];

/** Kolonne mit Name, Ziel und optionalen Wegpunkten anlegen (FA-02, US-E-01) */
export default function NewConvoy() {
  const { session, profile } = useSession();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  if (!session || !profile) return <Redirect href="/welcome" />;

  return (
    <Screen>
      <TextField label="Name der Kolonne *" value={name} onChangeText={setName} maxLength={60} placeholder="z. B. Ausfahrt Eifel" error={nameError} />
      <Muted>Ziel ist Pflicht. Treffpunkt und Wegpunkte (z. B. Tankstopp) sind optional.</Muted>
      <RouteEditor
        initial={NO_WAYPOINTS}
        submitLabel="Kolonne erstellen"
        validate={() => {
          const message = name.trim() ? null : 'Bitte gib der Kolonne einen Namen.';
          setNameError(message);
          return message;
        }}
        onSubmit={async (waypoints, route) => {
          const id = await convoyApi.create(name.trim(), waypoints, route);
          router.replace(`/convoy/${id}`);
        }}
      />
    </Screen>
  );
}
