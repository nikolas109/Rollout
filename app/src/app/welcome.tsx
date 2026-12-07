import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { EmailCodeForm } from '@/components/EmailCodeForm';
import { ProfileForm } from '@/components/ProfileForm';
import { Card, Heading, Muted, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';

export default function Welcome() {
  const { session, profile, signInWithProfile, requestLoginCode, confirmLoginCode } = useSession();
  const [emailLogin, setEmailLogin] = useState(false);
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
      {emailLogin ? (
        <Card>
          <Heading>Mit E-Mail-Code anmelden</Heading>
          <Muted>Für Konten, die du unter „Profil & Fahrzeug → Konto sichern“ mit einer E-Mail-Adresse verknüpft hast.</Muted>
          <EmailCodeForm requestLabel="Code senden" onRequestCode={requestLoginCode} onVerifyCode={confirmLoginCode} />
          <Button title="Zurück" variant="ghost" size="small" onPress={() => setEmailLogin(false)} />
        </Card>
      ) : (
        <>
          <ProfileForm submitLabel="Los geht's" onSubmit={signInWithProfile} />
          <Button title="Schon ein gesichertes Konto? Mit E-Mail-Code anmelden" variant="ghost" size="small" onPress={() => setEmailLogin(true)} />
        </>
      )}
    </Screen>
  );
}
