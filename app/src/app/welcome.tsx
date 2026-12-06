import { Redirect } from 'expo-router';
import { ProfileForm } from '@/components/ProfileForm';
import { Card, Heading, Muted, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';

export default function Welcome() {
  const { session, profile, signInWithProfile } = useSession();
  if (session && profile) return <Redirect href="/" />;

  return (
    <Screen>
      <Heading>🚗🚙🏎️ Gemeinsam ankommen</Heading>
      <Muted>
        ConvoyConnect zeigt bei Kolonnenfahrten alle Fahrzeuge live auf einer Karte und navigiert dich nach einem Abriss mit
        zwei Taps zurück zur Gruppe.
      </Muted>
      <Card>
        <Muted>🔒 Dein Standort wird nur während einer aktiven Fahrt geteilt – nur mit deiner Kolonne – und danach gelöscht.</Muted>
        <Muted>⚠ Bedienung während der Fahrt nur durch Beifahrer:innen oder im Stand.</Muted>
      </Card>
      <ProfileForm submitLabel="Los geht's" onSubmit={signInWithProfile} />
    </Screen>
  );
}
