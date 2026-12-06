import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { RoleBadge, VehicleAvatar } from '@/components/RoleBadge';
import { WAYPOINT_ICON } from '@/components/RouteEditor';
import { formatAgo, formatDistance, formatDuration, isStale } from '@/domain/format';
import { fromLngLat, haversineMeters, projectOntoPolyline, regionForPoints, type LatLng } from '@/domain/geo';
import {
  hasReachedTarget,
  nextStep,
  pickGroupTarget,
  shouldRecalculateRoute,
  type LastCalculation,
} from '@/domain/navigation';
import { can } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { useConvoyAnalysis } from '@/hooks/useConvoyAnalysis';
import { DARK_MAP_STYLE } from '@/lib/mapStyle';
import { useSession } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { colors, MIN_TOUCH, spacing } from '@/lib/theme';
import type { RouteResult } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';
import { calculateRoute, openInMapsApp } from '@/services/routingService';

let safetyNoticeShown = false;

const toCoord = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

function RoundButton({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.round, pressed && { opacity: 0.7 }]}>
      <Text style={styles.roundIcon}>{icon}</Text>
    </Pressable>
  );
}

/** Live-Karte / Fahrmodus (FA-04, FA-05, FA-11, FA-12; Wireframe 8.3) */
export default function LiveMap() {
  useKeepAwake();
  const { userId } = useSession();
  const { bundle, convoyId, myRole, membersById, positions, ownPosition, locationProblem, banner, dismissBanner, showBanner } = useConvoy();
  // FA-11: Hinweis an das betroffene Mitglied und an den Ersteller
  const { now, ordered, gapStates, routeLine } = useConvoyAnalysis((detachedIds) => {
    if (userId && detachedIds.includes(userId)) {
      showBanner('⚠ Du hast den Anschluss verloren – „Route zur Gruppe“ hilft dir zurück.', 'warning');
    } else if (myRole === 'owner') {
      const names = detachedIds.map((id) => membersById[id]?.profile?.display_name ?? 'Jemand').join(', ');
      showBanner(`⚠ Abgerissen: ${names}. Soll die Gruppe warten?`, 'warning');
    }
  });
  const mapRef = useRef<MapView>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [navTargetId, setNavTargetId] = useState<string | null>(null);
  const [navRoute, setNavRoute] = useState<RouteResult | null>(null);
  const [showSafety, setShowSafety] = useState(!safetyNoticeShown);
  const [hideLocationHint, setHideLocationHint] = useState(false);
  const lastCalc = useRef<LastCalculation | null>(null);
  const calculating = useRef(false);

  const convoy = bundle?.convoy;
  const waypoints = bundle?.waypoints ?? [];
  const me: LatLng | null = ownPosition ? { lat: ownPosition.lat, lng: ownPosition.lng } : null;
  const myGap = userId ? ordered.find((v) => v.userId === userId)?.gapToPredecessorM ?? null : null;
  const iAmDetached = !!userId && gapStates[userId]?.status === 'detached';
  const othersCount = Math.max(0, (bundle?.members.length ?? 1) - 1);
  const nameOf = (id: string) => membersById[id]?.profile?.display_name ?? 'Unbekannt';

  useEffect(() => {
    safetyNoticeShown = true;
  }, []);

  // Fahrt wurde beendet → zurück in die Lobby (Zusammenfassung)
  useEffect(() => {
    if (convoy && convoy.status !== 'active') {
      if (router.canGoBack()) router.back();
      else router.replace(`/convoy/${convoyId}`);
    }
  }, [convoy, convoyId]);

  const initialRegion = useMemo(
    () => regionForPoints([...routeLine, ...waypoints, ...Object.values(positions)]) ?? undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle?.convoy.id],
  );

  const stopNavigation = useCallback(() => {
    setNavTargetId(null);
    setNavRoute(null);
    lastCalc.current = null;
  }, []);

  const startNavigation = (targetId: string) => {
    if (!me) {
      Alert.alert('Eigener Standort fehlt', 'Ohne Standortfreigabe kann keine Route berechnet werden.');
      return;
    }
    setSelectedId(null);
    lastCalc.current = null;
    setNavRoute(null);
    setNavTargetId(targetId);
  };

  const target = navTargetId ? positions[navTargetId] : undefined;
  const navInputs = useRef({ me, target, targetName: '' });
  useEffect(() => {
    navInputs.current = { me, target, targetName: navTargetId ? nameOf(navTargetId) : '' };
  });

  // Navigation zu beweglichem Ziel: Neuberechnung alle 30 s bzw. bei > 200 m Zielbewegung (US-MI-03)
  useEffect(() => {
    if (!navTargetId) return;
    let cancelled = false;
    const step = () => {
      const { me: origin, target: current, targetName } = navInputs.current;
      if (!current) {
        showBanner(`${targetName} ist nicht mehr auf der Karte – Navigation beendet.`, 'info');
        stopNavigation();
        return;
      }
      if (!origin) return;
      const targetPos = { lat: current.lat, lng: current.lng };
      if (hasReachedTarget(origin, targetPos)) {
        showBanner(`✅ Du bist wieder bei ${targetName}!`, 'success');
        stopNavigation();
        return;
      }
      const now = Date.now();
      if (calculating.current || !shouldRecalculateRoute(lastCalc.current, now, targetPos, origin)) return;
      calculating.current = true;
      lastCalc.current = { at: now, target: targetPos, origin };
      calculateRoute([origin, targetPos])
        .then((result) => {
          if (!cancelled) setNavRoute(result);
        })
        .finally(() => {
          calculating.current = false;
        });
    };
    const first = setTimeout(step, 0);
    const timer = setInterval(step, 1000);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [navTargetId, showBanner, stopNavigation]);

  const navLine = useMemo(() => navRoute?.geometry.coordinates.map(fromLngLat) ?? [], [navRoute]);
  const remainingM = navRoute && me ? Math.max(0, navRoute.distance_m - (projectOntoPolyline(me, navLine)?.distanceAlongM ?? 0)) : null;
  const upcoming = navRoute && me ? nextStep(navRoute.steps, navLine, me) : null;

  const recenter = () => {
    const points = [...Object.values(positions), ...(navLine.length ? navLine : [])].map(toCoord);
    if (points.length === 0) return;
    mapRef.current?.fitToCoordinates(points, {
      edgePadding: { top: 160, right: 80, bottom: 320, left: 80 },
      animated: true,
    });
  };

  const routeToGroup = () => {
    if (!userId) return;
    const targetId = pickGroupTarget(ordered, userId);
    if (!targetId) {
      Alert.alert('Niemand in Sicht', 'Es gibt noch keine anderen Fahrzeuge mit Position.');
      return;
    }
    startNavigation(targetId);
  };

  const endRide = () =>
    Alert.alert('Fahrt beenden?', `Die Standortfreigabe endet für alle ${bundle?.members.length ?? 0} Teilnehmenden.`, [
      { text: 'Abbrechen', style: 'cancel' },
      {
        text: 'Beenden',
        style: 'destructive',
        onPress: () => convoyApi.end(convoyId).catch((e) => Alert.alert('Nicht möglich', errorMessage(e))),
      },
    ]);

  const selected = selectedId ? positions[selectedId] : undefined;
  const selectedMember = selectedId ? membersById[selectedId] : undefined;

  if (!convoy || !userId) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        userInterfaceStyle="dark"
        customMapStyle={Platform.OS === 'android' ? DARK_MAP_STYLE : undefined}
        toolbarEnabled={false}
        showsCompass
        onPress={() => setSelectedId(null)}
      >
        {routeLine.length >= 2 ? <Polyline coordinates={routeLine.map(toCoord)} strokeColor={colors.mainRoute} strokeWidth={6} zIndex={1} /> : null}
        {navLine.length >= 2 ? (
          <Polyline coordinates={navLine.map(toCoord)} strokeColor={colors.navRoute} strokeWidth={7} zIndex={2} />
        ) : null}
        {waypoints.map((w, i) => (
          <Marker key={`wp-${i}`} coordinate={toCoord(w)} title={w.label} zIndex={3}>
            <Text style={styles.waypointIcon}>{WAYPOINT_ICON[w.type]}</Text>
          </Marker>
        ))}
        {Object.values(positions).map((p) => {
          const member = membersById[p.userId];
          if (!member) return null;
          const isMe = p.userId === userId;
          const stale = !isMe && isStale(p.lastSeen, now);
          const name = member.profile?.display_name ?? '?';
          return (
            <Marker
              key={p.userId}
              coordinate={toCoord(p)}
              anchor={{ x: 0.5, y: 0.5 }}
              zIndex={isMe ? 10 : 5}
              accessibilityLabel={`${name}${stale ? `, Signal verloren ${formatAgo(p.lastSeen, now)}` : ''}`}
              onPress={(e) => {
                e.stopPropagation();
                if (!isMe) setSelectedId(p.userId);
              }}
            >
              <View style={styles.markerWrap}>
                <VehicleAvatar
                  name={name}
                  color={member.profile?.vehicle_color ?? colors.primary}
                  stale={stale}
                  isMe={isMe}
                  detached={gapStates[p.userId]?.status === 'detached'}
                  size={isMe ? 44 : 40}
                />
                {stale ? <Text style={styles.staleLabel}>{formatAgo(p.lastSeen, now)}</Text> : null}
                {navTargetId === p.userId ? <Text style={styles.targetLabel}>Ziel</Text> : null}
              </View>
            </Marker>
          );
        })}
      </MapView>

      <SafeAreaView style={styles.top} edges={['top', 'left', 'right']} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <View style={styles.topLeft} pointerEvents="box-none">
            <Banner banner={banner} onClose={dismissBanner} />
            {showSafety ? (
              <Banner
                banner={{ id: 'safety', tone: 'info', text: '⚠ Bedienung während der Fahrt nur durch Beifahrer:innen oder im Stand.' }}
                onClose={() => setShowSafety(false)}
              />
            ) : null}
            {locationProblem && !hideLocationHint ? (
              <Banner
                banner={{
                  id: 'location',
                  tone: 'warning',
                  text:
                    locationProblem === 'permission'
                      ? 'Standort nicht freigegeben – die anderen sehen dich nicht. Bitte in den Einstellungen erlauben.'
                      : 'Standort nicht verfügbar – bitte Standort/GPS einschalten. Die anderen sehen dich gerade nicht.',
                }}
                onClose={() => setHideLocationHint(true)}
              />
            ) : null}
          </View>
          <View style={styles.roundColumn}>
            <RoundButton icon="‹" label="Zur Lobby" onPress={() => router.back()} />
            <RoundButton icon="👥" label="Teilnehmende anzeigen" onPress={() => router.push(`/convoy/${convoyId}/members`)} />
            {can(myRole, 'editRoute') ? <RoundButton icon="✏️" label="Route bearbeiten" onPress={() => router.push(`/convoy/${convoyId}/route`)} /> : null}
            <RoundButton icon="🎯" label="Alle Fahrzeuge zeigen" onPress={recenter} />
            {can(myRole, 'startEnd') ? <RoundButton icon="🏁" label="Fahrt beenden" onPress={endRide} /> : null}
          </View>
        </View>
      </SafeAreaView>

      <SafeAreaView style={styles.bottom} edges={['bottom', 'left', 'right']} pointerEvents="box-none">
        {navTargetId ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>➜ Route zu {nameOf(navTargetId)}</Text>
            {upcoming ? (
              <Text style={styles.instruction}>
                In {formatDistance(upcoming.distanceM)}: {upcoming.step.instruction}
              </Text>
            ) : null}
            <Text style={styles.panelText}>
              {navRoute
                ? `${formatDistance(remainingM ?? navRoute.distance_m)} · ca. ${formatDuration(navRoute.duration_s)}${navRoute.approximate ? ' · Luftlinie' : ''}`
                : 'Route wird berechnet …'}
              {target && isStale(target.lastSeen, now) ? ` · letzter bekannter Standort ${formatAgo(target.lastSeen, now)}` : ''}
            </Text>
            <View style={styles.buttonRow}>
              <Button title="Navigation beenden" variant="secondary" onPress={stopNavigation} style={styles.flex} />
              {target ? (
                <Button title="Karten-App" icon="↗" variant="ghost" onPress={() => openInMapsApp(target, nameOf(navTargetId))} />
              ) : null}
            </View>
          </View>
        ) : selected && selectedMember ? (
          <View style={styles.panel}>
            <View style={styles.selectedRow}>
              <VehicleAvatar
                name={selectedMember.profile?.display_name ?? '?'}
                color={selectedMember.profile?.vehicle_color ?? colors.primary}
                stale={isStale(selected.lastSeen, now)}
              />
              <View style={styles.flex}>
                <Text style={styles.panelTitle}>{selectedMember.profile?.display_name}</Text>
                <RoleBadge role={selectedMember.role} />
                <Text style={styles.panelText}>
                  {[
                    selectedMember.profile?.vehicle_model,
                    me ? `${formatDistance(haversineMeters(me, selected))} entfernt` : null,
                    isStale(selected.lastSeen, now) ? `Signal verloren ${formatAgo(selected.lastSeen, now)}` : 'Live',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Auswahl schließen" onPress={() => setSelectedId(null)} style={styles.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>
            <Button
              title={`Route zu ${selectedMember.profile?.display_name ?? 'Fahrzeug'}`}
              icon="➜"
              variant="accent"
              size="large"
              onPress={() => startNavigation(selectedMember.user_id)}
            />
          </View>
        ) : (
          <View style={styles.panel}>
            {iAmDetached && myGap !== null ? (
              <Text style={styles.warning} accessibilityRole="alert">
                ⚠ Abstand zur Gruppe: {formatDistance(myGap)} – du hast den Anschluss verloren
              </Text>
            ) : (
              <Text style={styles.panelText}>
                🔒 Du teilst deinen Standort mit {othersCount} {othersCount === 1 ? 'Person' : 'Personen'}
                {myGap !== null ? ` · Abstand zum Vordermann ${formatDistance(myGap)}` : ''}
              </Text>
            )}
            <Button
              title="Route zur Gruppe"
              icon="➜"
              size="large"
              variant={iAmDetached ? 'accent' : 'primary'}
              disabled={!me}
              onPress={routeToGroup}
            />
            <Text style={styles.hint}>Tipp auf ein Fahrzeug, um dich gezielt dorthin navigieren zu lassen.</Text>
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  top: { position: 'absolute', top: 0, left: 0, right: 0 },
  topRow: { flexDirection: 'row', padding: spacing.md, gap: spacing.sm },
  topLeft: { flex: 1, gap: spacing.sm },
  roundColumn: { gap: spacing.sm },
  round: {
    width: MIN_TOUCH + 4,
    height: MIN_TOUCH + 4,
    borderRadius: (MIN_TOUCH + 4) / 2,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  roundIcon: { color: colors.text, fontSize: 22, fontWeight: '700' },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  panel: {
    margin: spacing.md,
    padding: spacing.lg,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  panelTitle: { color: colors.text, fontSize: 20, fontWeight: '800' },
  panelText: { color: colors.textMuted, fontSize: 15 },
  instruction: { color: colors.navRoute, fontSize: 18, fontWeight: '800' },
  warning: { color: colors.warning, fontSize: 17, fontWeight: '800' },
  hint: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  buttonRow: { flexDirection: 'row', gap: spacing.sm },
  selectedRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  close: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: colors.textMuted, fontSize: 22 },
  markerWrap: { alignItems: 'center' },
  staleLabel: {
    marginTop: 2,
    color: '#FFFFFF',
    backgroundColor: 'rgba(15,23,42,0.85)',
    fontSize: 11,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  targetLabel: {
    marginTop: 2,
    color: '#000000',
    backgroundColor: colors.navRoute,
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  waypointIcon: { fontSize: 26 },
});
