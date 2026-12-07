import { Redirect, router } from 'expo-router';
import { Alert } from 'react-native';
import { Button } from '@/components/Button';
import { EmailCodeForm } from '@/components/EmailCodeForm';
import { ProfileForm } from '@/components/ProfileForm';
import { Card, Heading, Muted, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';

export default function ProfileScreen() {
  const { profile, saveProfile, signOut, email, isAnonymous, requestAccountEmail, confirmAccountEmail } = useSession();
  if (!profile) return <Redirect href="/welcome" />;

  return (
    <Screen>
      <ProfileForm
        initial={profile}
        submitLabel="Speichern"
        onSubmit={async (input) => {
          await saveProfile(input);
          router.back();
        }}
      />

      <Card>
        <Heading>Konto sichern</Heading>
        {isAnonymous ? (
          <>
            <Muted>
              Du bist anonym angemeldet. Verknüpfe eine E-Mail-Adresse, damit du deine Kolonnen nach dem Abmelden oder auf
              einem anderen Gerät wiederfindest. Die Adresse ist für andere nicht sichtbar.
            </Muted>
            <EmailCodeForm
              requestLabel="Code an E-Mail senden"
              onRequestCode={requestAccountEmail}
              onVerifyCode={confirmAccountEmail}
              onDone={() => Alert.alert('Konto gesichert', 'Du kannst dich jetzt auf jedem Gerät mit deiner E-Mail-Adresse anmelden.')}
            />
          </>
        ) : (
          <Muted>✅ Gesichert mit {email}. Auf einem anderen Gerät: „Mit E-Mail-Code anmelden“.</Muted>
        )}
      </Card>

      <Button
        title="Abmelden"
        variant="ghost"
        onPress={() =>
          Alert.alert(
            'Abmelden?',
            isAnonymous
              ? 'Dein Konto ist nicht gesichert – du verlierst den Zugriff auf deine bisherigen Kolonnen.'
              : `Du kannst dich später mit ${email} wieder anmelden.`,
            [
              { text: 'Abbrechen', style: 'cancel' },
              { text: 'Abmelden', style: 'destructive', onPress: signOut },
            ],
          )
        }
      />
    </Screen>
  );
}
