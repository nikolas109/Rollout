import { Redirect, router } from 'expo-router';
import { Alert } from 'react-native';
import { Button } from '@/components/Button';
import { ProfileForm } from '@/components/ProfileForm';
import { Muted, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';

export default function ProfileScreen() {
  const { profile, saveProfile, signOut } = useSession();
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
      <Muted>Du bist mit einem anonymen Konto angemeldet. Beim Abmelden gehen deine Kolonnen auf diesem Gerät verloren.</Muted>
      <Button
        title="Abmelden"
        variant="ghost"
        onPress={() =>
          Alert.alert('Abmelden?', 'Du verlierst den Zugriff auf deine bisherigen Kolonnen.', [
            { text: 'Abbrechen', style: 'cancel' },
            {
              text: 'Abmelden',
              style: 'destructive',
              onPress: signOut,
            },
          ])
        }
      />
    </Screen>
  );
}
