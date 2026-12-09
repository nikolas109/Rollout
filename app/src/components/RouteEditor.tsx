import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Marker, Polyline, type MapPressEvent } from 'react-native-maps';
import { formatDistance, formatDuration } from '@/domain/format';
import { DEFAULT_REGION, fromLngLat, regionCenter, regionForPoints, type LatLng } from '@/domain/geo';
import { useMapScheme } from '@/hooks/useMapScheme';
import { mapSchemeProps } from '@/lib/mapStyle';
import { MIN_TOUCH, palettes, spacing } from '@/lib/theme';
import { MapThemeScope, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import type { RouteResult, Waypoint, WaypointType } from '@/lib/types';
import { DebugTag } from '@/lib/debug';
import { calculateRoute, type PlaceSuggestion } from '@/services/routingService';
import { Button } from './Button';
import { PlaceSearch } from './PlaceSearch';
import { ErrorText } from './ui';


const MODES: { type: WaypointType; label: string; icon: string }[] = [
  { type: 'destination', label: 'Ziel', icon: '🏁' },
  { type: 'stop', label: 'Wegpunkt', icon: '⛽' },
  { type: 'meetup', label: 'Treffpunkt', icon: '📍' },
];

export const WAYPOINT_ICON: Record<WaypointType, string> = { destination: '🏁', stop: '⛽', meetup: '📍' };

/** Reihenfolge der Route: Treffpunkt → Wegpunkte → Ziel */
function ordered(meetup: Waypoint | null, stops: Waypoint[], destination: Waypoint | null): Waypoint[] {
  return [...(meetup ? [meetup] : []), ...stops, ...(destination ? [destination] : [])];
}

/** Karten-Editor für Ziel und Wegpunkte (FA-02, FA-07): Tippen setzt Punkte, Marker sind verschiebbar. */
export function RouteEditor({
  initial,
  submitLabel,
  onSubmit,
  validate,
}: {
  initial: Waypoint[];
  submitLabel: string;
  onSubmit: (waypoints: Waypoint[], route: RouteResult | null) => Promise<void>;
  validate?: () => string | null;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const [meetup, setMeetup] = useState<Waypoint | null>(initial.find((w) => w.type === 'meetup') ?? null);
  const [stops, setStops] = useState<Waypoint[]>(initial.filter((w) => w.type === 'stop'));
  const [destination, setDestination] = useState<Waypoint | null>(initial.find((w) => w.type === 'destination') ?? null);
  const [mode, setMode] = useState<WaypointType>(initial.some((w) => w.type === 'destination') ? 'stop' : 'destination');
  const [routeState, setRouteState] = useState<{ key: string; route: RouteResult } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mapRef = useRef<MapView>(null);
  const mapCenter = useRef<LatLng | undefined>(undefined);
  const activeMode = MODES.find((m) => m.type === mode) ?? MODES[0];

  const points = useMemo(() => ordered(meetup, stops, destination), [meetup, stops, destination]);
  const coordinateKey = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  const initialRegion = useMemo(() => regionForPoints(initial) ?? DEFAULT_REGION, [initial]);
  const mapScheme = useMapScheme(regionCenter(initialRegion));
  const hasRoute = points.length >= 2;
  const route = hasRoute && routeState?.key === coordinateKey ? routeState.route : null;
  const routing = hasRoute && !route;

  // Vorschau der Hauptroute, sobald sich Punkte ändern (entprellt, schont das API-Limit)
  useEffect(() => {
    if (points.length < 2) return;
    let cancelled = false;
    const key = coordinateKey;
    const timer = setTimeout(async () => {
      const result = await calculateRoute(points);
      if (!cancelled) setRouteState({ key, route: result });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordinateKey]);

  const placePoint = (lat: number, lng: number, label?: string) => {
    setError(null);
    if (mode === 'destination') setDestination((prev) => ({ type: 'destination', label: label ?? prev?.label ?? 'Ziel', lat, lng }));
    if (mode === 'meetup') setMeetup((prev) => ({ type: 'meetup', label: label ?? prev?.label ?? 'Treffpunkt', lat, lng }));
    if (mode === 'stop')
      setStops((prev) => (prev.length >= 20 ? prev : [...prev, { type: 'stop', label: label ?? `Wegpunkt ${prev.length + 1}`, lat, lng }]));
  };

  const onMapPress = (event: MapPressEvent) => {
    const { latitude, longitude } = event.nativeEvent.coordinate;
    placePoint(latitude, longitude);
  };

  const onPlaceSelected = (place: PlaceSuggestion) => {
    placePoint(place.lat, place.lng, place.name.slice(0, 80));
    // Bereits gesetzte Punkte (ohne den, der ersetzt wird) mit einbeziehen, damit die ganze Route sichtbar ist
    const others = points.filter((p) => mode === 'stop' || p.type !== mode);
    if (others.length === 0) {
      mapRef.current?.animateToRegion({ latitude: place.lat, longitude: place.lng, latitudeDelta: 0.08, longitudeDelta: 0.08 }, 500);
    } else {
      mapRef.current?.fitToCoordinates(
        [...others, place].map((p) => ({ latitude: p.lat, longitude: p.lng })),
        { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true },
      );
    }
  };

  const updatePoint = (index: number, patch: Partial<Waypoint>) => {
    const point = points[index];
    if (point.type === 'destination') setDestination({ ...point, ...patch });
    else if (point.type === 'meetup') setMeetup({ ...point, ...patch });
    else {
      const stopIndex = index - (meetup ? 1 : 0);
      setStops((prev) => prev.map((s, i) => (i === stopIndex ? { ...s, ...patch } : s)));
    }
  };

  const removePoint = (index: number) => {
    const point = points[index];
    if (point.type === 'destination') setDestination(null);
    else if (point.type === 'meetup') setMeetup(null);
    else {
      const stopIndex = index - (meetup ? 1 : 0);
      setStops((prev) => prev.filter((_, i) => i !== stopIndex));
    }
  };

  const submit = async () => {
    const validationError = validate?.() ?? null;
    if (validationError) return setError(validationError);
    if (!destination) return setError('Bitte setze ein Ziel: „Ziel“ wählen, dann Adresse suchen oder auf die Karte tippen.');
    setSubmitting(true);
    setError(null);
    try {
      const finalRoute = hasRoute ? (route ?? (await calculateRoute(points))) : null;
      await onSubmit(points.map((p) => ({ ...p, label: p.label.trim() || (p.type === 'destination' ? 'Ziel' : 'Wegpunkt') })), finalRoute);
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
    } finally {
      setSubmitting(false);
    }
  };

  const routeLine: LatLng[] = route?.geometry.coordinates.map(fromLngLat) ?? [];

  return (
    <View style={styles.container}>
      <View style={styles.modes} accessibilityRole="tablist">
        {MODES.map((m) => (
          <Pressable
            key={m.type}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m.type }}
            onPress={() => setMode(m.type)}
            style={[styles.mode, mode === m.type && styles.modeActive]}
          >
            <Text style={[styles.modeText, mode === m.type && styles.modeTextActive]}>
              {m.icon} {m.label}
            </Text>
            <DebugTag label={`Modus ${m.label}`} />
          </Pressable>
        ))}
      </View>
      <Text style={styles.hint}>
        „{activeMode.label}“ per Adresse suchen oder auf die Karte tippen. Marker lassen sich verschieben.
      </Text>
      <PlaceSearch placeholder={`${activeMode.label}: Adresse oder Ort suchen`} getFocus={() => mapCenter.current} onSelect={onPlaceSelected} />

      <View style={styles.mapWrapper}>
        <MapView
          ref={mapRef}
          style={styles.map}
          initialRegion={initialRegion}
          onPress={onMapPress}
          onRegionChangeComplete={(region) => {
            mapCenter.current = { lat: region.latitude, lng: region.longitude };
          }}
          {...mapSchemeProps(mapScheme)}
          toolbarEnabled={false}
        >
          <MapThemeScope scheme={mapScheme}>
            {routeLine.length >= 2 ? (
              <Polyline coordinates={routeLine.map((p) => ({ latitude: p.lat, longitude: p.lng }))} strokeColor={palettes[mapScheme].mainRoute} strokeWidth={5} />
            ) : null}
            {points.map((p, index) => (
              <Marker
                key={`${p.type}-${index}`}
                coordinate={{ latitude: p.lat, longitude: p.lng }}
                title={p.label}
                draggable
                onDragEnd={(e) => updatePoint(index, { lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
              >
                <Text style={styles.markerIcon}>{WAYPOINT_ICON[p.type]}</Text>
              </Marker>
            ))}
          </MapThemeScope>
        </MapView>
        {routing ? <ActivityIndicator style={styles.spinner} color={colors.text} /> : null}
      </View>

      {route ? (
        <Text style={styles.summary}>
          Hauptroute: {formatDistance(route.distance_m)} · ca. {formatDuration(route.duration_s)}
          {route.approximate ? ' (Luftlinie – Routing-Dienst nicht erreichbar)' : ''}
        </Text>
      ) : null}

      {points.map((p, index) => (
        <View key={`${p.type}-row-${index}`} style={styles.pointRow}>
          <Text style={styles.pointIcon}>{WAYPOINT_ICON[p.type]}</Text>
          <TextInput
            accessibilityLabel={`Bezeichnung für ${p.type === 'destination' ? 'Ziel' : p.type === 'meetup' ? 'Treffpunkt' : 'Wegpunkt'}`}
            value={p.label}
            onChangeText={(label) => updatePoint(index, { label })}
            style={styles.pointInput}
            maxLength={80}
            placeholderTextColor={colors.textMuted}
          />
          <Pressable accessibilityRole="button" accessibilityLabel={`${p.label} entfernen`} onPress={() => removePoint(index)} style={styles.removeButton}>
            <Text style={styles.removeText}>✕</Text>
            <DebugTag label={`${p.label} entfernen`} />
          </Pressable>
        </View>
      ))}

      <ErrorText>{error}</ErrorText>
      <Button title={submitLabel} onPress={submit} loading={submitting} size="large" />
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    container: { gap: spacing.sm },
    modes: { flexDirection: 'row', gap: spacing.sm },
    mode: {
      flex: 1,
      minHeight: MIN_TOUCH,
      borderRadius: 12,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    modeActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    modeText: { color: colors.textMuted, fontFamily: fonts.semibold },
    modeTextActive: { color: colors.primaryText },
    hint: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
    mapWrapper: { height: 320, borderRadius: 16, overflow: 'hidden' },
    map: { flex: 1 },
    spinner: { position: 'absolute', top: 12, right: 12 },
    markerIcon: { fontSize: 28 },
    summary: { color: colors.text, fontSize: 15, fontFamily: fonts.semibold },
    pointRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    pointIcon: { fontSize: 22, width: 30, textAlign: 'center' },
    pointInput: {
      flex: 1,
      minHeight: MIN_TOUCH,
      backgroundColor: colors.surface,
      color: colors.text,
      borderRadius: 12,
      paddingHorizontal: spacing.md,
      fontSize: 16,
      fontFamily: fonts.regular,
    },
    removeButton: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
    removeText: { color: colors.textMuted, fontSize: 20 },
  });
