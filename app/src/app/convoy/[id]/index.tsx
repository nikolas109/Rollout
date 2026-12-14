import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { ActionMenu, type MenuAction } from '@/components/ActionMenu';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { InviteCard } from '@/components/InviteCard';
import { MemberList } from '@/components/MemberList';
import { RoleBadge } from '@/components/RoleBadge';
import { WAYPOINT_ICON } from '@/components/RouteEditor';
import { Card, ErrorText, Heading, Muted, Screen } from '@/components/ui';
import { formatDate, formatDistance, formatDuration } from '@/domain/format';
import { mapLocation, regionForPoints, type LatLng } from '@/domain/geo';
import {
  can,
  canManagePermissions,
  canModerate,
  displayRole,
  PERMISSION_ICON,
  PERMISSION_LABEL,
  ROLE_DESCRIPTION,
  ROLE_ICON,
  ROLE_LABEL,
  type PermissionContext,
} from '@/domain/permissions';
import { useRouteLine } from '@/hooks/useConvoyAnalysis';
import { useConvoy } from '@/hooks/useConvoy';
import { useMapScheme } from '@/hooks/useMapScheme';
import { STATUS_LABEL } from '@/lib/labels';
import { goToOverview } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { mapSchemeProps } from '@/lib/mapStyle';
import { MIN_TOUCH, palettes, spacing } from '@/lib/theme';
import { MapThemeScope, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import { confirmEndTrip, confirmStartTrip } from '@/lib/tripConfirm';
import { DebugMode, DebugTag, useDebug } from '@/lib/debug';
import { convoyApi } from '@/services/convoyService';
import { startDemoFleetTrip } from '@/services/demoFleetService';
import { getCurrentPosition } from '@/services/locationService';

/** So lange wird beim Start der Demo-Kolonne höchstens auf den eigenen Standort gewartet */
const DEMO_LOCATION_TIMEOUT_MS = 10_000;
const DEMO_NO_LOCATION_NOTICE = 'Standort nicht verfügbar – Fahrer starten am Treffpunkt';

/**
 * Eigener Standort als Mittelpunkt für die Startpunkte der Demo-Fahrer (fragt bei Bedarf nach der Berechtigung).
 * null bei verweigerter Berechtigung, Fehler oder Zeitüberschreitung. Wird nur dafür genutzt, nicht gespeichert.
 */
async function demoSpawnCenter(): Promise<LatLng | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DEMO_LOCATION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([getCurrentPosition({ ask: true }), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function BackHome() {
  const styles = useStyles(createStyles);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Zur Übersicht" onPress={goToOverview} style={styles.headerButton}>
      <Text style={styles.headerButtonText}>‹ Übersicht</Text>
      <DebugTag label="‹ Übersicht" />
    </Pressable>
  );
}

/** Kopfzeilen-Button mit Icon und kurzem Text; Tippfläche mindestens MIN_TOUCH */
function HeaderAction({ icon, caption, label, onPress }: { icon: string; caption: string; label: string; onPress: () => void }) {
  const styles = useStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.headerAction, pressed && { opacity: 0.7 }]}
    >
      <Text style={styles.headerActionIcon}>{icon}</Text>
      <Text style={styles.headerActionCaption}>{caption}</Text>
      <DebugTag label={label} />
    </Pressable>
  );
}

/** 🔑 Berechtigungen (nur Ersteller), 🛡️ Dashboard (Ersteller oder mindestens ein Recht), ☰ Menü (alle) */
function LobbyHeaderActions({
  convoyId,
  context,
  onOpenMenu,
}: {
  convoyId: string;
  context: PermissionContext;
  onOpenMenu: () => void;
}) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.headerActions}>
      {canManagePermissions(context) ? (
        <HeaderAction icon="🔑" caption="Rechte" label="Berechtigungen" onPress={() => router.push(`/convoy/${convoyId}/permissions`)} />
      ) : null}
      {canModerate(context) ? (
        <HeaderAction icon="🛡️" caption="Dashboard" label="Moderator-Dashboard" onPress={() => router.push(`/convoy/${convoyId}/moderation`)} />
      ) : null}
      <HeaderAction icon="☰" caption="Menü" label="Menü" onPress={onOpenMenu} />
    </View>
  );
}

/** Text für „Was darf meine Rolle?“: Rollenbeschreibung, bei Moderatoren zusätzlich die eigenen Rechte */
function roleInfo(context: PermissionContext): { title: string; message: string } {
  const role = displayRole(context);
  const rights =
    role === 'moderator'
      ? `\n\nDeine Berechtigungen:\n${context.permissions.map((p) => `${PERMISSION_ICON[p]} ${PERMISSION_LABEL[p]}`).join('\n')}`
      : '';
  return { title: `${ROLE_ICON[role]} ${ROLE_LABEL[role]}`, message: `${ROLE_DESCRIPTION[role]}${rights}` };
}

/** Kolonnen-Lobby: Teilnehmende, Ziel, Code teilen, Fahrt starten (Screenfluss 8.2) */
export default function Lobby() {
  const { userId } = useSession();
  const { bundle, loading, error, myRole, myContext, convoyId, banner, dismissBanner, showBanner, expectExit, connection } = useConvoy();
  const routeLine = useRouteLine();
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const mapScheme = useMapScheme(mapLocation(null, [...(bundle?.waypoints ?? []), ...routeLine]));
  const [busy, setBusy] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const previousStatus = useRef<string | null>(null);
  const { enabled: debugEnabled } = useDebug();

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

  // Eigenes Verlassen/Löschen: kein Austrittshinweis. Scheitert es, gelten Hinweise wieder (sonst bliebe z. B.
  // ein späteres Entfernen unbemerkt).
  const exitWith = async (action: () => Promise<void>) => {
    expectExit();
    try {
      await action();
    } catch (e) {
      expectExit(false);
      throw e;
    }
    router.dismissTo('/');
  };

  const menuActions: MenuAction[] = [];
  if (myRole) {
    menuActions.push({
      label: 'ⓘ Was darf meine Rolle?',
      onPress: () => {
        const info = roleInfo(myContext);
        Alert.alert(info.title, info.message);
      },
    });
  }
  if (convoy.status === 'active') {
    menuActions.push({ label: '🗺️ Zur Live-Karte', onPress: () => router.push(`/convoy/${convoyId}/map`) });
  }
  if (can(myContext, 'leave')) {
    menuActions.push({
      label: 'Kolonne verlassen',
      destructive: true,
      onPress: () =>
        confirm(
          'Kolonne verlassen?',
          'Dein Standort wird sofort nicht mehr geteilt.',
          'Verlassen',
          () => exitWith(() => convoyApi.leave(convoyId)),
          'leave',
        ),
    });
  }
  if (convoy.status !== 'active' && can(myContext, 'deleteConvoy')) {
    menuActions.push({
      label: 'Kolonne löschen',
      destructive: true,
      onPress: () =>
        confirm(
          `„${convoy.name}“ löschen?`,
          'Die Kolonne verschwindet bei allen Teilnehmenden.',
          'Löschen',
          () => exitWith(() => convoyApi.remove(convoyId)),
          'delete',
        ),
    });
  }

  const region = regionForPoints([...waypoints, ...routeLine]);
  const meetupWaypoint = waypoints.find((w) => w.type === 'meetup') ?? waypoints[0];
  const meetup = meetupWaypoint ? { lat: meetupWaypoint.lat, lng: meetupWaypoint.lng } : (routeLine[0] ?? null);

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: convoy.name,
          headerLeft: () => <BackHome />,
          headerRight: () => <LobbyHeaderActions convoyId={convoyId} context={myContext} onOpenMenu={() => setMenuOpen(true)} />,
        }}
      />
      <DebugMode text={STATUS_LABEL[convoy.status]} />
      <ActionMenu visible={menuOpen} title={convoy.name} actions={menuActions} onClose={() => setMenuOpen(false)} />
      <Banner banner={banner} onClose={dismissBanner} />

      <Card>
        <View style={styles.row}>
          <Text style={styles.status}>{STATUS_LABEL[convoy.status]}</Text>
          {myRole ? <RoleBadge role={displayRole(myContext)} /> : null}
        </View>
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
          <MapView
            style={styles.map}
            initialRegion={region}
            {...mapSchemeProps(mapScheme)}
            scrollEnabled={false}
            zoomEnabled={false}
            toolbarEnabled={false}
          >
            <MapThemeScope scheme={mapScheme}>
              {routeLine.length >= 2 ? (
                <Polyline
                  coordinates={routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
                  strokeColor={palettes[mapScheme].mainRoute}
                  strokeWidth={4}
                />
              ) : null}
              {waypoints.map((w, i) => (
                <Marker key={`${w.type}-${i}`} coordinate={{ latitude: w.lat, longitude: w.lng }} title={w.label}>
                  <Text style={styles.markerIcon}>{WAYPOINT_ICON[w.type]}</Text>
                </Marker>
              ))}
            </MapThemeScope>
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
      {convoy.status === 'planned' && can(myContext, 'startEnd') ? (
        <Button
          title="Fahrt starten"
          icon="🚦"
          size="large"
          loading={busy === 'start'}
          accessibilityHint="Startet die Standortfreigabe für alle Teilnehmenden"
          onPress={() => confirmStartTrip(members.length, () => run('start', () => convoyApi.start(convoyId)))}
        />
      ) : null}
      {debugEnabled && convoy.status === 'planned' && can(myContext, 'startEnd') && inviteCode && meetup ? (
        <Button
          title="Fahrt im Demo-Modus starten"
          icon="🧪"
          variant="secondary"
          loading={busy === 'demoFleet'}
          disabled={busy !== null}
          accessibilityHint="Fünf virtuelle Fahrer tauchen rund um deinen Standort auf, sammeln sich am Treffpunkt und fahren gemeinsam zum Ziel"
          onPress={() =>
            Alert.alert(
              '🧪 Fahrt im Demo-Modus starten?',
              'Niklas, Dave, Julian, Maxi und Yannic treten der Kolonne bei, tauchen in Straßen bis 2 km um deinen Standort auf (ohne Standort: bis 1 km um den Treffpunkt), fahren zum Treffpunkt, warten aufeinander und fahren dann gemeinsam zum Ziel. Die Fahrt startet für alle Teilnehmenden.',
              [
                { text: 'Abbrechen', style: 'cancel' },
                {
                  text: 'Demo starten',
                  onPress: () =>
                    run('demoFleet', async () => {
                      const spawnCenter = await demoSpawnCenter();
                      if (!spawnCenter) showBanner(DEMO_NO_LOCATION_NOTICE, 'warning');
                      await startDemoFleetTrip({ convoyId, inviteCode, meetup, spawnCenter, startTrip: () => convoyApi.start(convoyId) });
                    }),
                },
              ],
            )
          }
        />
      ) : null}
      {convoy.status === 'planned' && !can(myContext, 'startEnd') ? (
        <Card>
          <Muted>⏳ Warte, bis der Ersteller oder eine berechtigte Person die Fahrt startet. Dein Standort wird erst dann geteilt.</Muted>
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
          {can(myContext, 'planTrip') ? (
            <Button title="Neue Fahrt planen" icon="🗺️" size="large" onPress={() => router.push(`/convoy/${convoyId}/plan`)} />
          ) : (
            <Muted>⏳ Der Ersteller oder eine berechtigte Person kann die nächste Fahrt planen.</Muted>
          )}
        </Card>
      ) : null}

      {inviteCode && can(myContext, 'invite') ? <InviteCard code={inviteCode} convoyName={convoy.name} /> : null}

      <Heading>Teilnehmende ({members.length})</Heading>
      {myRole === 'owner' && members.length > 1 ? (
        <Muted>Du kannst nicht mitfahren? Übertrage die Ersteller-Rolle über „Mehr …“ bei einer Person.</Muted>
      ) : null}
      <MemberList
        convoyId={convoyId}
        members={members}
        permissions={bundle.permissions}
        bans={bundle.bans}
        myId={userId}
        myContext={myContext}
      />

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

      {convoy.status !== 'ended' && can(myContext, 'editRoute') ? (
        <Button title="Ziel & Wegpunkte bearbeiten" icon="✏️" variant="secondary" onPress={() => router.push(`/convoy/${convoyId}/route`)} />
      ) : null}
      {convoy.status === 'active' && can(myContext, 'startEnd') ? (
        <Button
          title="Fahrt beenden"
          variant="danger"
          loading={busy === 'end'}
          onPress={() => confirmEndTrip(members.length, () => run('end', () => convoyApi.end(convoyId)))}
        />
      ) : null}
    </Screen>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    loading: { flex: 1, backgroundColor: colors.background },
    headerButton: { minHeight: MIN_TOUCH, justifyContent: 'center', paddingRight: spacing.md },
    headerButtonText: { color: colors.text, fontSize: 17, fontFamily: fonts.regular },
    headerActions: { flexDirection: 'row', alignItems: 'center' },
    headerAction: { minWidth: MIN_TOUCH, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
    headerActionIcon: { color: colors.text, fontSize: 20, fontFamily: fonts.extrabold },
    headerActionCaption: { color: colors.textMuted, fontSize: 10, fontFamily: fonts.semibold },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    status: { color: colors.text, fontSize: 17, fontFamily: fonts.bold },
    mapWrapper: { height: 180, borderRadius: 16, overflow: 'hidden' },
    map: { flex: 1 },
    markerIcon: { fontSize: 24 },
    waypoint: { color: colors.text, fontSize: 15, fontFamily: fonts.regular },
    trip: { color: colors.text, fontSize: 15, fontFamily: fonts.regular },
  });
