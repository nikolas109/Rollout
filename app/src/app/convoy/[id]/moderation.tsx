import { Redirect, router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { InviteCard } from '@/components/InviteCard';
import { Card, Muted, Screen } from '@/components/ui';
import { can, canModerate, PERMISSION_ICON, PERMISSION_LABEL, type Permission } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { errorMessage } from '@/lib/supabase';
import { spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { confirmEndTrip, confirmStartTrip } from '@/lib/tripConfirm';
import { convoyApi } from '@/services/convoyService';

/** Eine freigegebene Funktion: Überschrift mit Icon und Text, darunter Bedienung und ggf. Hinweis */
function Feature({ permission, children, hint }: { permission: Permission; children: ReactNode; hint?: string | null }) {
  const styles = useStyles(createStyles);
  return (
    <View testID={`feature-${permission}`}>
      <Card>
        <Text style={styles.title}>
          {PERMISSION_ICON[permission]} {PERMISSION_LABEL[permission]}
        </Text>
        {children}
        {hint ? <Muted>{hint}</Muted> : null}
      </Card>
    </View>
  );
}

/**
 * Moderator-Dashboard: bündelt NUR die freigegebenen Funktionen. Fehlende Rechte werden ausgeblendet, nicht ausgegraut.
 * Löschen, Übergabe und Berechtigungen gehören nicht hierher (nur beim Ersteller, siehe Lobby und 🔑).
 */
export default function Moderation() {
  const { bundle, myContext, convoyId } = useConvoy();
  const styles = useStyles(createStyles);
  const [busy, setBusy] = useState<'start' | 'end' | null>(null);

  if (!bundle) return null;
  // Auch nach dem letzten Rechteentzug (Bundle wird über convoy_events neu geladen)
  if (!canModerate(myContext)) return <Redirect href={`/convoy/${convoyId}`} />;

  const { convoy, members, inviteCode } = bundle;
  const status = convoy.status;

  const run = async (key: 'start' | 'end', action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } catch (e) {
      Alert.alert('Aktion nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const toMembers = () => router.push(`/convoy/${convoyId}/members`);

  return (
    <Screen>
      <Muted>Hier findest du alle Funktionen, die dir der Ersteller freigegeben hat.</Muted>

      {can(myContext, 'invite') ? (
        <View testID="feature-invite">
          {inviteCode ? (
            <InviteCard code={inviteCode} convoyName={convoy.name} />
          ) : (
            <Card>
              <Text style={styles.title}>
                {PERMISSION_ICON.invite} {PERMISSION_LABEL.invite}
              </Text>
              <Muted>Der Einladungscode wird geladen …</Muted>
            </Card>
          )}
        </View>
      ) : null}

      {can(myContext, 'editRoute') ? (
        <Feature permission="editRoute" hint={status === 'ended' ? 'Die Fahrt ist beendet. Plane stattdessen eine neue Fahrt.' : null}>
          <Button
            title="Route bearbeiten"
            icon="✏️"
            variant="secondary"
            disabled={status === 'ended'}
            onPress={() => router.push(`/convoy/${convoyId}/route`)}
          />
        </Feature>
      ) : null}

      {can(myContext, 'planTrip') ? (
        <Feature
          permission="planTrip"
          hint={
            status === 'planned'
              ? 'Es ist bereits eine Fahrt geplant. Ändere stattdessen deren Route.'
              : status === 'active'
                ? 'Eine neue Fahrt lässt sich erst planen, wenn die laufende beendet ist.'
                : null
          }
        >
          <Button
            title="Neue Fahrt planen"
            icon="🗺️"
            variant="secondary"
            disabled={status !== 'ended'}
            onPress={() => router.push(`/convoy/${convoyId}/plan`)}
          />
        </Feature>
      ) : null}

      {can(myContext, 'removeMembers') ? (
        <Feature permission="removeMembers" hint="Personen mit eigenen Berechtigungen kann nur der Ersteller entfernen.">
          <Button title="Zur Teilnehmerliste" icon="👥" variant="secondary" onPress={toMembers} accessibilityHint="Mitglieder entfernen" />
        </Feature>
      ) : null}

      {can(myContext, 'tagVehicles') ? (
        <Feature permission="tagVehicles" hint="Markieren über „Mehr …“ bei einer Person.">
          <Button title="Fahrzeuge markieren" icon="🏷️" variant="secondary" onPress={toMembers} />
        </Feature>
      ) : null}

      {can(myContext, 'startEnd') ? (
        <Feature permission="startEnd" hint={status === 'ended' ? 'Plane zuerst eine neue Fahrt, dann kann sie gestartet werden.' : null}>
          {status === 'active' ? (
            <Button
              title="Fahrt beenden"
              variant="danger"
              loading={busy === 'end'}
              onPress={() => confirmEndTrip(members.length, () => run('end', () => convoyApi.end(convoyId)))}
            />
          ) : (
            <Button
              title="Fahrt starten"
              icon="🚦"
              disabled={status !== 'planned'}
              loading={busy === 'start'}
              onPress={() => confirmStartTrip(members.length, () => run('start', () => convoyApi.start(convoyId)))}
            />
          )}
        </Feature>
      ) : null}
    </Screen>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    title: { color: colors.text, fontSize: 17, fontFamily: fonts.bold, marginBottom: spacing.xs },
  });
