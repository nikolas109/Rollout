import { useKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, BackHandler, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionMenu, type MenuAction } from '@/components/ActionMenu';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { DemoPanel } from '@/components/DemoPanel';
import { MainRouteBar } from '@/components/MainRouteBar';
import { QuickStatusBar } from '@/components/QuickStatusBar';
import { RoleBadge, VehicleAvatar } from '@/components/RoleBadge';
import { WAYPOINT_ICON } from '@/components/RouteEditor';
import { formatAgo, formatDistance, formatDuration, isStale } from '@/domain/format';
import { fromLngLat, haversineMeters, mapLocation, projectOntoPolyline, regionForPoints, type LatLng } from '@/domain/geo';
import {
  airlineProgress,
  arrivalAt,
  nearestVehicle,
  progressOnRoute,
  progressScope,
  remainingOnRoute,
} from '@/domain/mainRoute';
import {
  hasReachedTarget,
  nextStep,
  pickGroupTarget,
  shouldRecalculateRoute,
  type LastCalculation,
} from '@/domain/navigation';
import { can, canManagePermissions, canModerate, displayRole } from '@/domain/permissions';
import type { MapOrientation } from '@/domain/followCamera';
import { activeQuickStatus, QUICK_STATUS, VEHICLE_TAG, type QuickStatus } from '@/domain/quickStatus';
import { useConvoy } from '@/hooks/useConvoy';
import { useConvoyAnalysis } from '@/hooks/useConvoyAnalysis';
import { useFollowCamera } from '@/hooks/useFollowCamera';
import { useMainRouteLocation, useMainRouteSteps, usePreparedMainRoute } from '@/hooks/useMainRouteSteps';
import { useMapScheme } from '@/hooks/useMapScheme';
import { STATUS_LABEL } from '@/lib/labels';
import { mapSchemeProps } from '@/lib/mapStyle';
import { goToOverview, useGoToLobby } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { MIN_TOUCH, palettes, spacing } from '@/lib/theme';
import { MapThemeScope, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import type { RouteResult } from '@/lib/types';
import { DebugMode, DebugTag } from '@/lib/debug';
import { convoyApi } from '@/services/convoyService';
import { calculateRoute, openInMapsApp } from '@/services/routingService';

let safetyNoticeShown = false;

const toCoord = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

type RoundButtonProps = {
  icon: ReactNode;
  label: string;
  onPress: () => void;
  /** Ausgeklappt (☰) */
  active?: boolean;
  /** Eingeschaltet (📍 im Folge-Modus) */
  selected?: boolean;
  disabled?: boolean;
};

function RoundButton({ icon, label, onPress, active, selected, disabled }: RoundButtonProps) {
  const styles = useStyles(createStyles);
  const highlighted = active || selected;
  const state = {
    ...(active === undefined ? {} : { expanded: active }),
    ...(selected === undefined ? {} : { selected }),
    ...(disabled ? { disabled } : {}),
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={Object.keys(state).length ? state : undefined}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.round, highlighted && styles.roundActive, (pressed || disabled) && { opacity: disabled ? 0.4 : 0.7 }]}
    >
      {typeof icon === 'string' ? <Text style={[styles.roundIcon, highlighted && styles.roundIconActive]}>{icon}</Text> : icon}
      <DebugTag label={label} />
    </Pressable>
  );
}

/** Kompassnadel: zeigt immer nach Kartennorden */
function CompassNeedle({ cameraHeading }: { cameraHeading: number }) {
  const styles = useStyles(createStyles);
  return (
    <View style={[styles.needle, { transform: [{ rotate: `${-cameraHeading}deg` }] }]}>
      <Text style={styles.needleNorth}>N</Text>
      <Text style={styles.needleArrow}>▲</Text>
    </View>
  );
}

function compassLabel(following: boolean, orientation: MapOrientation, cameraHeading: number): string {
  if (following) {
    return orientation === 'heading'
      ? 'Karte in Fahrtrichtung ausgerichtet, tippen für Norden'
      : 'Karte nach Norden ausgerichtet, tippen für Fahrtrichtung';
  }
  const normalized = ((cameraHeading % 360) + 360) % 360;
  return Math.min(normalized, 360 - normalized) < 1 ? 'Karte nach Norden ausgerichtet' : 'Karte gedreht, tippen für Norden';
}

/** Inhalt eines Fahrzeug-Markers; Farben aus der Kartenpalette (MapThemeScope), nicht aus dem App-Theme (3.5) */
function VehicleMarker({
  name,
  color,
  isMe,
  stale,
  staleText,
  detached,
  quick,
  tag,
  demo,
  isTarget,
}: {
  name: string;
  color: string | undefined;
  isMe: boolean;
  stale: boolean;
  staleText: string;
  detached: boolean;
  quick: QuickStatus | null;
  tag: { icon: string; label: string } | null;
  demo: boolean;
  isTarget: boolean;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createMarkerStyles);
  return (
    <View style={styles.markerWrap}>
      {quick ? <Text style={styles.quickBadge}>{QUICK_STATUS[quick].icon}</Text> : null}
      <VehicleAvatar name={name} color={color ?? colors.primary} stale={stale} isMe={isMe} detached={detached} size={isMe ? 44 : 40} />
      {tag ? <Text style={styles.tagLabel}>{`${tag.icon} ${tag.label}`}</Text> : null}
      {isMe && demo ? <Text style={styles.demoLabel}>DEMO</Text> : null}
      {stale ? <Text style={styles.staleLabel}>{staleText}</Text> : null}
      {isTarget ? <Text style={styles.targetLabel}>Ziel</Text> : null}
    </View>
  );
}

const ROUND_SIZE = MIN_TOUCH + 4;
/** Höhe der Kamera-Buttons (Kompass, 📍) im unteren Stapel; das eigene Fahrzeug sitzt über dem Rest des Stapels */
const CAMERA_BUTTONS_HEIGHT = 2 * ROUND_SIZE + spacing.sm;
const TOOLS_ANIMATION_MS = 220;

/** Button des ausklappbaren Menüs: gleitet beim Öffnen unter dem ☰-Button hervor nach unten */
function SlideIn({ progress, index, children }: { progress: Animated.Value; index: number; children: ReactNode }) {
  const distance = (index + 1) * (ROUND_SIZE + spacing.sm);
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [-distance, 0] });
  return <Animated.View style={{ opacity: progress, transform: [{ translateY }] }}>{children}</Animated.View>;
}

const DEMO_MODE_LABEL = { follow: 'Folgen', hold: 'Angehalten (Ampel)', catchUp: 'Aufholen' } as const;

/** Live-Karte / Fahrmodus (FA-04, FA-05, FA-11, FA-12; Wireframe 8.3) */
export default function LiveMap() {
  useKeepAwake();
  const { userId } = useSession();
  const {
    bundle,
    convoyId,
    myContext,
    permissionsOf,
    myMember,
    membersById,
    positions,
    ownPosition,
    locationProblem,
    connection,
    demo,
    banner,
    dismissBanner,
    showBanner,
  } = useConvoy();
  const goToLobby = useGoToLobby();
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const focused = useIsFocused();
  // FA-11: Hinweis an das betroffene Mitglied, an den Ersteller und an alle mit dem Recht „Fahrt starten und beenden“
  // (sie entscheiden, ob die Gruppe wartet)
  const { now, ordered, gapStates, routeLine } = useConvoyAnalysis((detachedIds) => {
    if (userId && detachedIds.includes(userId)) {
      showBanner('⚠ Du hast den Anschluss verloren – „Route zur Gruppe“ hilft dir zurück.', 'warning');
    } else if (can(myContext, 'startEnd')) {
      const names = detachedIds.map((id) => membersById[id]?.profile?.display_name ?? 'Jemand').join(', ');
      showBanner(`⚠ Abgerissen: ${names}. Soll die Gruppe warten?`, 'warning');
    }
  });
  const mapRef = useRef<MapView>(null);
  const follow = useFollowCamera(mapRef, ownPosition, !!demo.mode);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [navTargetId, setNavTargetId] = useState<string | null>(null);
  const [navRoute, setNavRoute] = useState<RouteResult | null>(null);
  const [showSafety, setShowSafety] = useState(!safetyNoticeShown);
  const [hideLocationHint, setHideLocationHint] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const canEditRoute = can(myContext, 'editRoute');
  // Bleibt während der Schließen-Animation gerendert
  const [toolsVisible, setToolsVisible] = useState(false);
  const [toolsProgress] = useState(() => new Animated.Value(0));
  const toggleTools = useCallback(() => {
    const open = !toolsOpen;
    setToolsOpen(open);
    if (open) setToolsVisible(true);
    Animated.timing(toolsProgress, {
      toValue: open ? 1 : 0,
      duration: TOOLS_ANIMATION_MS,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !open) setToolsVisible(false);
    });
  }, [toolsOpen, toolsProgress]);
  const insets = useSafeAreaInsets();
  const lastCalc = useRef<LastCalculation | null>(null);
  const calculating = useRef(false);

  const convoy = bundle?.convoy;
  const waypoints = bundle?.waypoints ?? [];
  const me: LatLng | null = ownPosition ? { lat: ownPosition.lat, lng: ownPosition.lng } : null;
  const myGap = userId ? ordered.find((v) => v.userId === userId)?.gapToPredecessorM ?? null : null;
  const iAmDetached = !!userId && gapStates[userId]?.status === 'detached';
  const othersCount = Math.max(0, (bundle?.members.length ?? 1) - 1);
  const nameOf = (id: string) => membersById[id]?.profile?.display_name ?? 'Unbekannt';
  const paused = !!myMember?.sharing_paused;
  const myQuickStatus = activeQuickStatus(myMember?.quick_status, myMember?.quick_status_at, now);

  useEffect(() => {
    safetyNoticeShown = true;
  }, []);

  // Fahrt wurde beendet → zurück in die Lobby (Zusammenfassung)
  useEffect(() => {
    if (convoy && convoy.status !== 'active') goToLobby();
  }, [convoy, goToLobby]);

  // Android-Zurück-Taste führt in die Lobby, statt nichts zu tun oder die App zu schließen (Issue #7).
  // Die Fahrt läuft dort weiter.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        goToLobby();
        return true;
      });
      return () => subscription.remove();
    }, [goToLobby]),
  );

  const initialRegion = useMemo(
    () => regionForPoints([...routeLine, ...waypoints, ...Object.values(positions)]) ?? undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle?.convoy.id],
  );
  // Kartenmodus nach Sonnenstand am eigenen Standort, sonst in der Mitte von Route, Wegpunkten und Positionen (3.4)
  const mapScheme = useMapScheme(me ?? mapLocation(null, [...routeLine, ...waypoints, ...Object.values(positions)]));
  const mapColors = palettes[mapScheme];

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
  const navInputs = useRef({ me, target, targetName: '', route: navRoute });
  useEffect(() => {
    navInputs.current = { me, target, targetName: navTargetId ? nameOf(navTargetId) : '', route: navRoute };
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

  // Leiste zur gemeinsamen Hauptroute: Abbiegehinweise einmal je Routenversion, Restdistanz/ETA aus der gespeicherten Route
  const mainSteps = useMainRouteSteps(convoy?.id, convoy?.route_updated_at, waypoints, convoy?.status === 'active');
  const destination = waypoints.find((w) => w.type === 'destination');
  const destLat = destination?.lat;
  const destLng = destination?.lng;
  const myLat = ownPosition?.lat;
  const myLng = ownPosition?.lng;
  // Geometrie und Hinweise einmal je Version vorbereiten; pro Positions-Update nur eine Projektion (Rechenzeit bei langen Routen)
  const preparedRoute = usePreparedMainRoute(routeLine, mainSteps);
  // Fortschritt gilt nur innerhalb derselben Fahrt und Routenversion (neue Fahrt am selben Rundkurs beginnt am Start)
  const mainScope = convoy ? progressScope(convoy.id, convoy.route_updated_at, convoy.started_at, waypoints) : '';
  const mainLocation = useMainRouteLocation(preparedRoute, mainScope, myLat, myLng);
  const mainProgress = useMemo(() => {
    if (myLat === undefined || myLng === undefined) return null;
    if (!preparedRoute || !mainLocation) {
      const target = destLat === undefined || destLng === undefined ? null : { lat: destLat, lng: destLng };
      return airlineProgress({ lat: myLat, lng: myLng }, target);
    }
    const routeDistanceM = convoy?.route_distance_m ?? null;
    const state = progressOnRoute(preparedRoute, mainLocation, routeDistanceM, convoy?.route_duration_s ?? null);
    // Abseits der Route: kein Hinweis und keine ETA, die Entfernung zum Ziel bleibt sichtbar
    return state.kind === 'offRoute' ? { ...state, remainingM: remainingOnRoute(preparedRoute, mainLocation, routeDistanceM) } : state;
  }, [myLat, myLng, preparedRoute, mainLocation, convoy?.route_distance_m, convoy?.route_duration_s, destLat, destLng]);
  const nearest =
    me && userId
      ? nearestVehicle(
          me,
          userId,
          Object.values(positions).map((p) => ({ ...p, sharingPaused: !!membersById[p.userId]?.sharing_paused })),
          now,
        )
      : null;

  const navLine = useMemo(() => navRoute?.geometry.coordinates.map(fromLngLat) ?? [], [navRoute]);
  const remainingM = navRoute && me ? Math.max(0, navRoute.distance_m - (projectOntoPolyline(me, navLine)?.distanceAlongM ?? 0)) : null;
  const upcoming = navRoute && me ? nextStep(navRoute.steps, navLine, me) : null;

  const showAll = () => {
    follow.stopFollowing();
    recenter();
  };

  const recenter = () => {
    const points = [...Object.values(positions), ...(navLine.length ? navLine : [])].map(toCoord);
    if (points.length === 0) return;
    mapRef.current?.fitToCoordinates(points, {
      edgePadding: { top: 160, right: 80, bottom: 320, left: 80 },
      animated: true,
    });
  };

  // Demo-Modus: Kamera hält alle Fahrzeuge im Bild, damit das Publikum mitverfolgen kann – aber nur außerhalb
  // des Folge-Modus (F1). Verschiebt jemand die Karte selbst, pausiert das Mitführen für 15 s.
  const recenterRef = useRef(recenter);
  const followingRef = useRef(follow.following);
  const userPannedAt = useRef(0);
  useEffect(() => {
    recenterRef.current = recenter;
    followingRef.current = follow.following;
  });
  useEffect(() => {
    if (!demo.mode) return;
    const timer = setInterval(() => {
      if (!followingRef.current && Date.now() - userPannedAt.current > 15_000) recenterRef.current();
    }, 3000);
    return () => clearInterval(timer);
  }, [demo.mode]);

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

  const togglePaused = () =>
    convoyApi.setSharingPaused(convoyId, !paused).catch((e) => Alert.alert('Nicht möglich', errorMessage(e)));

  const startDemo = () =>
    Alert.alert(
      '🧪 Demo-Modus starten?',
      'Dein Fahrzeug fährt simuliert entlang der Hauptroute mit der Kolonne – ohne GPS. Die anderen sehen die simulierte Position. ' +
        'Nur zum Vorführen, nicht während einer echten Fahrt verwenden. Endet automatisch mit der Fahrt oder beim Schließen der App.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        { text: 'Demo starten', onPress: demo.start },
      ],
    );

  const menuActions: MenuAction[] = [
    paused
      ? { label: '▶ Standortfreigabe fortsetzen', onPress: togglePaused }
      : { label: '⏸ Standortfreigabe pausieren', hint: 'Die anderen sehen dich, bis du fortsetzt, nicht mehr.', onPress: togglePaused },
    demo.mode
      ? { label: '🧪 Demo-Modus beenden', hint: 'Zurück zum echten GPS-Standort.', onPress: demo.stop }
      : { label: '🧪 Demo-Modus starten', hint: 'Simulierte eigene Fahrt für Präsentationen.', onPress: startDemo },
    {
      label: '🏠 Zur Übersicht',
      hint: 'Die Fahrt läuft weiter. Deinen Standort teilst du erst wieder, wenn du die Kolonne öffnest.',
      onPress: goToOverview,
    },
    ...(can(myContext, 'startEnd') ? [{ label: '🏁 Fahrt beenden', destructive: true, onPress: endRide }] : []),
  ];

  if (!convoy || !userId) return <View style={styles.container} />;

  return (
    <View style={styles.container} onLayout={follow.onMapLayout}>
      {/* Kein Header auf der Karte: Statusleiste nach Kartenmodus (A5), nur solange die Karte vorne liegt */}
      {focused ? <StatusBar style={mapScheme === 'dark' ? 'light' : 'dark'} /> : null}
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        {...mapSchemeProps(mapScheme)}
        toolbarEnabled={false}
        // Eigener Kompass unten rechts statt des nativen (AK 12)
        showsCompass={false}
        onMapReady={follow.onMapReady}
        onRegionChangeComplete={follow.onRegionChangeComplete}
        onPanDrag={() => {
          userPannedAt.current = Date.now();
          follow.stopFollowing();
        }}
        onPress={() => setSelectedId(null)}
      >
        <MapThemeScope scheme={mapScheme}>
          {routeLine.length >= 2 ? (
            <Polyline coordinates={routeLine.map(toCoord)} strokeColor={mapColors.mainRoute} strokeWidth={6} zIndex={1} />
          ) : null}
          {navLine.length >= 2 ? (
            <Polyline coordinates={navLine.map(toCoord)} strokeColor={mapColors.navRoute} strokeWidth={7} zIndex={2} />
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
            const quick = activeQuickStatus(member.quick_status, member.quick_status_at, now);
            const tag = member.vehicle_tag ? VEHICLE_TAG[member.vehicle_tag] : null;
            return (
              <Marker
                key={`${p.userId}-${navTargetId === p.userId ? 'target' : 'plain'}`}
                coordinate={toCoord(p)}
                anchor={{ x: 0.5, y: 0.5 }}
                zIndex={isMe ? 10 : 5}
                accessibilityLabel={[
                  name,
                  stale ? `Signal verloren ${formatAgo(p.lastSeen, now)}` : null,
                  quick ? QUICK_STATUS[quick].label : null,
                  tag ? `${tag.label}sfahrzeug` : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
                onPress={(e) => {
                  e.stopPropagation();
                  if (!isMe) setSelectedId(p.userId);
                }}
              >
                <VehicleMarker
                  name={name}
                  color={member.profile?.vehicle_color}
                  isMe={isMe}
                  stale={stale}
                  staleText={formatAgo(p.lastSeen, now)}
                  detached={gapStates[p.userId]?.status === 'detached'}
                  quick={quick}
                  tag={tag}
                  demo={!!demo.mode}
                  isTarget={navTargetId === p.userId}
                />
              </Marker>
            );
          })}
        </MapThemeScope>
      </MapView>

      {/* Normale View mit Safe-Area-Abstand: In SafeAreaView lagen die Tippflächen auf iOS neben den sichtbaren Buttons */}
      <View style={[styles.top, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <View style={styles.topLeft} pointerEvents="box-none">
            <Banner banner={banner} onClose={dismissBanner} />
            {showSafety ? (
              <Banner
                banner={{ id: 'safety', tone: 'info', text: '⚠ Bedienung während der Fahrt nur durch Beifahrer:innen oder im Stand.' }}
                onClose={() => setShowSafety(false)}
              />
            ) : null}
            {connection === 'offline' ? (
              <Banner
                banner={{ id: 'connection', tone: 'warning', text: '📡 Verbindung unterbrochen – verbinde neu … Positionen werden danach automatisch aktualisiert.' }}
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
          <View style={styles.toolsColumn}>
            {/* 🔑 und 🛡️ stehen immer links neben dem ☰, unabhängig vom Ausklappzustand */}
            <View style={[styles.toolsToggle, styles.toolsRow]} pointerEvents="box-none">
              {canManagePermissions(myContext) ? (
                <RoundButton icon="🔑" label="Berechtigungen" onPress={() => router.push(`/convoy/${convoyId}/permissions`)} />
              ) : null}
              {canModerate(myContext) ? (
                <RoundButton icon="🛡️" label="Moderator-Dashboard" onPress={() => router.push(`/convoy/${convoyId}/moderation`)} />
              ) : null}
              <RoundButton icon="☰" label={toolsOpen ? 'Menü einklappen' : 'Menü ausklappen'} active={toolsOpen} onPress={toggleTools} />
            </View>
            {toolsVisible ? (
              <View pointerEvents={toolsOpen ? 'box-none' : 'none'} style={styles.roundColumn}>
                <SlideIn progress={toolsProgress} index={0}>
                  <RoundButton icon="‹" label="Zur Lobby" onPress={goToLobby} />
                </SlideIn>
                <SlideIn progress={toolsProgress} index={1}>
                  <RoundButton icon="👥" label="Teilnehmende anzeigen" onPress={() => router.push(`/convoy/${convoyId}/members`)} />
                </SlideIn>
                {canEditRoute ? (
                  <SlideIn progress={toolsProgress} index={2}>
                    <RoundButton icon="✏️" label="Route bearbeiten" onPress={() => router.push(`/convoy/${convoyId}/route`)} />
                  </SlideIn>
                ) : null}
                <SlideIn progress={toolsProgress} index={canEditRoute ? 3 : 2}>
                  <RoundButton icon="🎯" label="Alle Fahrzeuge zeigen" onPress={showAll} />
                </SlideIn>
                <SlideIn progress={toolsProgress} index={canEditRoute ? 4 : 3}>
                  <RoundButton icon="⋯" label="Weitere Aktionen" onPress={() => setMenuOpen(true)} />
                </SlideIn>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      <ActionMenu visible={menuOpen} title="Fahrt" actions={menuActions} onClose={() => setMenuOpen(false)} />
      <DebugMode text={convoy.status !== 'active' ? STATUS_LABEL[convoy.status] : null} />
      <DebugMode text={demo.mode ? `Demo-Modus: ${DEMO_MODE_LABEL[demo.mode]}` : null} />
      <DebugMode text={paused ? 'Freigabe pausiert' : null} />
      <DebugMode text={navTargetId ? `Navigation zu ${nameOf(navTargetId)}` : null} />
      <DebugMode text={selectedId ? `Auswahl: ${nameOf(selectedId)}` : null} />

      <View
        style={[styles.bottom, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}
        pointerEvents="box-none"
        onLayout={(e) => follow.setBottomHeight(Math.max(0, e.nativeEvent.layout.height - CAMERA_BUTTONS_HEIGHT))}
      >
        <View style={styles.cameraButtons} pointerEvents="box-none">
          <RoundButton
            icon={<CompassNeedle cameraHeading={follow.cameraHeading} />}
            label={compassLabel(follow.following, follow.orientation, follow.cameraHeading)}
            onPress={follow.pressCompass}
          />
          <RoundButton
            icon="📍"
            label={follow.following && me ? 'Folgen beenden' : 'Mir folgen'}
            selected={follow.following && !!me}
            disabled={!me}
            onPress={follow.toggleFollowing}
          />
        </View>
        <DemoPanel demo={demo} />
        {/* Nur im normalen Fahrmodus: keine Einzel-Navigation, keine Auswahl, Freigabe aktiv, eigene Position bekannt */}
        {mainProgress && convoy.status === 'active' && !navTargetId && !(selected && selectedMember) && !paused ? (
          <MainRouteBar
            state={mainProgress}
            arrivalAt={mainProgress.kind === 'route' || mainProgress.kind === 'airline' ? arrivalAt(now, mainProgress.remainingS) : null}
            nearestM={nearest?.distanceM ?? null}
          />
        ) : null}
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
                <RoleBadge role={displayRole({ role: selectedMember.role, permissions: permissionsOf(selectedMember.user_id) })} />
                <Text style={styles.panelText}>
                  {[
                    selectedMember.vehicle_tag ? `${VEHICLE_TAG[selectedMember.vehicle_tag].icon} ${VEHICLE_TAG[selectedMember.vehicle_tag].label}` : null,
                    (() => {
                      const quick = activeQuickStatus(selectedMember.quick_status, selectedMember.quick_status_at, now);
                      return quick ? `${QUICK_STATUS[quick].icon} ${QUICK_STATUS[quick].label}` : null;
                    })(),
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
                <DebugTag label="Auswahl schließen" />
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
        ) : paused ? (
          <View style={styles.panel}>
            <Text style={styles.warning} accessibilityRole="alert">
              ⏸ Standortfreigabe pausiert – die anderen sehen dich gerade nicht.
            </Text>
            <Button title="Freigabe fortsetzen" icon="▶" size="large" onPress={togglePaused} />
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
            <QuickStatusBar convoyId={convoyId} active={myQuickStatus} />
          </View>
        )}
      </View>
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    flex: { flex: 1 },
    top: { position: 'absolute', top: 0, left: 0, right: 0 },
    topRow: { flexDirection: 'row', padding: spacing.md, gap: spacing.sm },
    topLeft: { flex: 1, gap: spacing.sm },
    // Etwas tiefer: Ganz oben rechts kamen Taps auf dem iPhone nicht an (Ursache unklar, eine Button-Höhe tiefer geht es)
    toolsColumn: { gap: spacing.sm, marginTop: ROUND_SIZE + spacing.sm, alignItems: 'flex-end' },
    // Über den Buttons, damit sie beim Aus- und Einklappen darunter hervor- bzw. verschwinden
    toolsToggle: { zIndex: 1 },
    toolsRow: { flexDirection: 'row', gap: spacing.sm },
    roundColumn: { gap: spacing.sm },
    round: {
      width: ROUND_SIZE,
      height: ROUND_SIZE,
      borderRadius: ROUND_SIZE / 2,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    roundIcon: { color: colors.text, fontSize: 22, fontFamily: fonts.bold },
    // Geöffnetes Menü: ☰ dick
    roundActive: { borderWidth: 3, borderColor: colors.text },
    roundIconActive: { fontSize: 26, fontFamily: fonts.black },
    bottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
    cameraButtons: { alignSelf: 'flex-end', gap: spacing.sm, marginHorizontal: spacing.md },
    needle: { alignItems: 'center' },
    needleNorth: { color: colors.danger, fontSize: 11, lineHeight: 12, fontFamily: fonts.black },
    needleArrow: { color: colors.text, fontSize: 16, lineHeight: 18, fontFamily: fonts.bold },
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
    panelTitle: { color: colors.text, fontSize: 20, fontFamily: fonts.extrabold },
    panelText: { color: colors.textMuted, fontSize: 15, fontFamily: fonts.regular },
    instruction: { color: colors.navRoute, fontSize: 18, fontFamily: fonts.extrabold },
    warning: { color: colors.warning, fontSize: 17, fontFamily: fonts.extrabold },
    hint: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
    buttonRow: { flexDirection: 'row', gap: spacing.sm },
    selectedRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
    close: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
    closeText: { color: colors.textMuted, fontSize: 22 },
    waypointIcon: { fontSize: 26 },
  });

const createMarkerStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    markerWrap: { alignItems: 'center' },
    quickBadge: { fontSize: 20, marginBottom: -4 },
    tagLabel: {
      marginTop: 2,
      color: colors.text,
      backgroundColor: colors.surface,
      fontSize: 11,
      fontFamily: fonts.bold,
      paddingHorizontal: 4,
      borderRadius: 4,
    },
    demoLabel: {
      marginTop: 2,
      color: colors.primaryText,
      backgroundColor: colors.primary,
      fontSize: 10,
      fontFamily: fonts.black,
      paddingHorizontal: 4,
      borderRadius: 4,
    },
    staleLabel: {
      marginTop: 2,
      color: colors.text,
      backgroundColor: colors.surface,
      fontSize: 11,
      fontFamily: fonts.regular,
      paddingHorizontal: 4,
      borderRadius: 4,
    },
    targetLabel: {
      marginTop: 2,
      color: colors.onNavRoute,
      backgroundColor: colors.navRoute,
      fontSize: 11,
      fontFamily: fonts.extrabold,
      paddingHorizontal: 4,
      borderRadius: 4,
    },
  });
