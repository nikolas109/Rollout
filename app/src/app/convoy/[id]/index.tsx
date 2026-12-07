import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import QRCode from 'react-native-qrcode-svg';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { MemberList } from '@/components/MemberList';
import { RoleBadge } from '@/components/RoleBadge';
import { WAYPOINT_ICON } from '@/components/RouteEditor';
import { Card, ErrorText, Heading, Muted, Screen } from '@/components/ui';
import { formatDate, formatDistance, formatDuration } from '@/domain/format';
import { regionForPoints } from '@/domain/geo';
import { can, ROLE_DESCRIPTION } from '@/domain/permissions';
import { useRouteLine } from '@/hooks/useConvoyAnalysis';
import { useConvoy } from '@/hooks/useConvoy';
import { STATUS_LABEL } from '@/lib/labels';
import { goToOverview } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { colors, MIN_TOUCH, spacing } from '@/lib/theme';
import { convoyApi } from '@/services/convoyService';

/**
 * Einladungslink, der zur laufenden Umgebung passt: in Expo Go exp://…/--/join?code=…,
 * in einer eigenen App-Version convoyconnect://join?code=… – so öffnet auch die normale Handykamera den Beitritt.
 */
function inviteUrl(code: string): string {
  return Linking.createURL('join', { queryParams: { code } });
}

function BackHome() {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Zur Übersicht" onPress={goToOverview} style={styles.headerButton}>
      <Text style={styles.headerButtonText}>‹ Übersicht</Text>
    </Pressable>
  );
}

/** Kolonnen-Lobby: Teilnehmende, Ziel, Code teilen, Fahrt starten (Screenfluss 8.2) */
export default function Lobby() {
  const { userId } = useSession();
  const { bundle, loading, error, myRole, convoyId, banner, dismissBanner, expectExit, connection } = useConvoy();
  const routeLine = useRouteLine();
  const [busy, setBusy] = useState<string | null>(null);
  const [showRoleInfo, setShowRoleInfo] = useState(false);
  const previousStatus = useRef<string | null>(null);

  const status = bundle?.convoy.status ?? null;

  // Beim Fahrtstart automatisch in den Fahrmodus wechseln
  useEffect(() => {
    if (previousStatus.current === 'planned' && status === 'active') router.push(`/convoy/${convoyId}/map`);
    previousStatus.current = status;
  }, [status, convoyId]);

  if (loading) return <ActivityIndicator style={styles.loading} size="large" color={colors.text} />;
  if (!bundle || !userId) {
    return (
      <Screen>
        <Stack.Screen options={{ headerLeft: () => <BackHome /> }} />
        <ErrorText>{error ?? 'Kolonne nicht gefunden.'}</ErrorText>
      </Screen>
    );
  }

  const { convoy, members, waypoints, inviteCode, trips } = bundle;

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } catch (e) {
      Alert.alert('Aktion nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const confirm = (title: string, message: string, confirmText: string, action: () => Promise<void>, key: string) =>
    Alert.alert(title, message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: confirmText, style: 'destructive', onPress: () => run(key, action) },
    ]);

  const shareInvite = () => {
    if (!inviteCode) return;
    Share.share({
      message: `Komm mit zur Ausfahrt „${convoy.name}“ in ConvoyConnect! Code: ${inviteCode}\n${inviteUrl(inviteCode)}`,
    });
  };

  const region = regionForPoints([...waypoints, ...routeLine]);

  return (
    <Screen>
      <Stack.Screen options={{ title: convoy.name, headerLeft: () => <BackHome /> }} />
      <Banner banner={banner} onClose={dismissBanner} />

      <Card>
        <View style={styles.row}>
          <Text style={styles.status}>{STATUS_LABEL[convoy.status]}</Text>
          {myRole ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Was darf meine Rolle?" onPress={() => setShowRoleInfo((v) => !v)} style={styles.roleInfo}>
              <RoleBadge role={myRole} />
              <Text style={styles.info}>ⓘ</Text>
            </Pressable>
          ) : null}
        </View>
        {showRoleInfo && myRole ? <Muted>{ROLE_DESCRIPTION[myRole]}</Muted> : null}
        {convoy.route_distance_m ? (
          <Muted>
            Hauptroute {formatDistance(convoy.route_distance_m)} · ca. {formatDuration(convoy.route_duration_s ?? 0)}
          </Muted>
        ) : null}
        {connection === 'offline' && convoy.status !== 'ended' ? (
          <Muted>📡 Verbindung unterbrochen – Änderungen werden nach dem Neuverbinden automatisch geladen.</Muted>
        ) : null}
      </Card>

      {region ? (
        <View style={styles.mapWrapper}>
          <MapView style={styles.map} initialRegion={region} userInterfaceStyle="dark" scrollEnabled={false} zoomEnabled={false} toolbarEnabled={false}>
            {routeLine.length >= 2 ? (
              <Polyline coordinates={routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng }))} strokeColor={colors.mainRoute} strokeWidth={4} />
            ) : null}
            {waypoints.map((w, i) => (
              <Marker key={`${w.type}-${i}`} coordinate={{ latitude: w.lat, longitude: w.lng }} title={w.label}>
                <Text style={styles.markerIcon}>{WAYPOINT_ICON[w.type]}</Text>
              </Marker>
            ))}
          </MapView>
        </View>
      ) : null}

      {waypoints.map((w, i) => (
        <Text key={`${w.type}-label-${i}`} style={styles.waypoint}>
          {WAYPOINT_ICON[w.type]} {w.label}
        </Text>
      ))}

      {convoy.status === 'active' ? (
        <>
          <Button title="Zur Live-Karte" icon="🗺️" size="large" onPress={() => router.push(`/convoy/${convoyId}/map`)} />
          <Muted>🚗 Die Fahrt läuft. Dein Standort wird geteilt, solange diese Kolonne geöffnet ist.</Muted>
        </>
      ) : null}
      {convoy.status === 'planned' && can(myRole, 'startEnd') ? (
        <Button
          title="Fahrt starten"
          icon="🚦"
          size="large"
          loading={busy === 'start'}
          accessibilityHint="Startet die Standortfreigabe für alle Teilnehmenden"
          onPress={() =>
            confirm(
              'Fahrt starten?',
              `Alle ${members.length} Teilnehmenden teilen ab jetzt ihren Standort mit der Kolonne.`,
              'Starten',
              () => convoyApi.start(convoyId),
              'start',
            )
          }
        />
      ) : null}
      {convoy.status === 'planned' && !can(myRole, 'startEnd') ? (
        <Card>
          <Muted>⏳ Warte, bis der Ersteller die Fahrt startet. Dein Standort wird erst dann geteilt.</Muted>
        </Card>
      ) : null}
      {convoy.status === 'ended' ? (
        <Card>
          <Heading>🏁 Fahrt beendet</Heading>
          <Muted>
            {members.length} Teilnehmende
            {convoy.started_at && convoy.ended_at
              ? ` · Dauer ${formatDuration((Date.parse(convoy.ended_at) - Date.parse(convoy.started_at)) / 1000)}`
              : ''}
          </Muted>
          <Muted>Alle Positionsdaten wurden gelöscht. Mitglieder, Rollen und Einladungscode bleiben für die nächste Fahrt erhalten.</Muted>
          {can(myRole, 'planTrip') ? (
            <Button title="Neue Fahrt planen" icon="🗺️" size="large" onPress={() => router.push(`/convoy/${convoyId}/plan`)} />
          ) : (
            <Muted>⏳ Der Ersteller oder ein Moderator kann die nächste Fahrt planen.</Muted>
          )}
        </Card>
      ) : null}

      {inviteCode && can(myRole, 'invite') ? (
        <Card>
          <Heading>Einladen</Heading>
          <View style={styles.invite}>
            <View style={styles.qr}>
              <QRCode value={inviteUrl(inviteCode)} size={150} backgroundColor="#FFFFFF" color="#000000" />
            </View>
            <View style={styles.codeBox}>
              <Muted>Code</Muted>
              <Text selectable style={styles.code} accessibilityLabel={`Einladungscode ${inviteCode.split('').join(' ')}`}>
                {inviteCode}
              </Text>
              <Button title="Teilen" icon="📤" variant="secondary" onPress={shareInvite} />
            </View>
          </View>
        </Card>
      ) : null}

      <Heading>Teilnehmende ({members.length})</Heading>
      {myRole === 'owner' && members.length > 1 ? (
        <Muted>Du kannst nicht mitfahren? Übertrage die Ersteller-Rolle über „Mehr …“ bei einer Person.</Muted>
      ) : null}
      <MemberList convoyId={convoyId} members={members} myId={userId} myRole={myRole} />

      {trips.length > 0 ? (
        <Card>
          <Heading>Vergangene Fahrten ({trips.length})</Heading>
          {trips.map((trip) => (
            <Text key={trip.id} style={styles.trip}>
              🏁 {formatDate(trip.ended_at)} · {trip.destination_label ?? 'Ziel unbekannt'}
              {trip.distance_m ? ` · ${formatDistance(trip.distance_m)}` : ''} · {trip.participants}{' '}
              {trip.participants === 1 ? 'Person' : 'Personen'}
            </Text>
          ))}
        </Card>
      ) : null}

      {convoy.status !== 'ended' && can(myRole, 'editRoute') ? (
        <Button title="Ziel & Wegpunkte bearbeiten" icon="✏️" variant="secondary" onPress={() => router.push(`/convoy/${convoyId}/route`)} />
      ) : null}
      {convoy.status === 'active' && can(myRole, 'startEnd') ? (
        <Button
          title="Fahrt beenden"
          variant="danger"
          loading={busy === 'end'}
          onPress={() =>
            confirm(
              'Fahrt beenden?',
              `Die Standortfreigabe endet für alle ${members.length} Teilnehmenden.`,
              'Beenden',
              () => convoyApi.end(convoyId),
              'end',
            )
          }
        />
      ) : null}
      {convoy.status !== 'active' && can(myRole, 'deleteConvoy') ? (
        <Button
          title="Kolonne löschen"
          variant="ghost"
          loading={busy === 'delete'}
          onPress={() =>
            confirm(
              `„${convoy.name}“ löschen?`,
              'Die Kolonne verschwindet bei allen Teilnehmenden.',
              'Löschen',
              async () => {
                expectExit();
                await convoyApi.remove(convoyId);
                router.dismissTo('/');
              },
              'delete',
            )
          }
        />
      ) : null}
      {can(myRole, 'leave') ? (
        <Button
          title="Kolonne verlassen"
          variant="ghost"
          loading={busy === 'leave'}
          onPress={() =>
            confirm(
              'Kolonne verlassen?',
              'Dein Standort wird sofort nicht mehr geteilt.',
              'Verlassen',
              async () => {
                expectExit();
                await convoyApi.leave(convoyId);
                router.dismissTo('/');
              },
              'leave',
            )
          }
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.background },
  headerButton: { minHeight: MIN_TOUCH, justifyContent: 'center', paddingRight: spacing.md },
  headerButtonText: { color: colors.text, fontSize: 17 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  status: { color: colors.text, fontSize: 17, fontWeight: '700' },
  roleInfo: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: MIN_TOUCH },
  info: { color: colors.textMuted, fontSize: 18 },
  mapWrapper: { height: 180, borderRadius: 16, overflow: 'hidden' },
  map: { flex: 1 },
  markerIcon: { fontSize: 24 },
  waypoint: { color: colors.text, fontSize: 15 },
  trip: { color: colors.text, fontSize: 15 },
  invite: { flexDirection: 'row', gap: spacing.lg, alignItems: 'center' },
  qr: { padding: spacing.sm, backgroundColor: '#FFFFFF', borderRadius: 12 },
  codeBox: { flex: 1, gap: spacing.sm },
  code: { color: colors.text, fontSize: 30, fontWeight: '800', letterSpacing: 4 },
});
