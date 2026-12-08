import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { formatDistance, formatDuration } from '@/domain/format';
import { DEFAULT_REGION, fromLngLat, regionCenter, regionForPoints, type LatLng } from '@/domain/geo';
import {
  emptyDraft,
  firstInvalidStep,
  MAX_STOPS,
  progressLabel,
  STEP_TITLE,
  suggestName,
  validateStep,
  waypointsOf,
  wizardSteps,
  type WizardDraft,
  type WizardMode,
  type WizardStep,
} from '@/domain/tripWizard';
import { useMapScheme } from '@/hooks/useMapScheme';
import { mapSchemeProps } from '@/lib/mapStyle';
import { MIN_TOUCH, palettes, spacing } from '@/lib/theme';
import { MapThemeScope, useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import type { RouteResult, Waypoint, WaypointType } from '@/lib/types';
import { DebugMode, DebugTag } from '@/lib/debug';
import { fetchInviteCode } from '@/services/convoyService';
import { getCurrentPosition } from '@/services/locationService';
import { calculateRoute, type PlaceSuggestion } from '@/services/routingService';
import { Button } from './Button';
import { InviteCard } from './InviteCard';
import { PlaceSearch } from './PlaceSearch';
import { WAYPOINT_ICON } from './RouteEditor';
import { ErrorText, Heading, Muted, TextField } from './ui';

const TYPE_LABEL: Record<WaypointType, string> = { meetup: 'Treffpunkt', destination: 'Ziel', stop: 'Zwischenstopp' };
const toCoord = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

/** Routenvorschau, entprellt wie im Routen-Editor (schont das API-Limit); ohne ORS-Key Luftlinie */
function useRoutePreview(points: Waypoint[]) {
  const [state, setState] = useState<{ key: string; route: RouteResult } | null>(null);
  const key = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  useEffect(() => {
    if (points.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const route = await calculateRoute(points);
      if (!cancelled) setState({ key, route });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const route = points.length >= 2 && state?.key === key ? state.route : null;
  return { route, loading: points.length >= 2 && !route };
}

/** Kleine Karte: zeigt die gesetzten Punkte und ggf. die Route; Tippen setzt einen Punkt */
function WizardMap({ points, route, onPress }: { points: Waypoint[]; route: RouteResult | null; onPress?: (p: LatLng) => void }) {
  const mapRef = useRef<MapView>(null);
  const styles = useStyles(createStyles);
  const initialRegion = useMemo(() => regionForPoints(points) ?? DEFAULT_REGION, []); // eslint-disable-line react-hooks/exhaustive-deps
  const mapScheme = useMapScheme(regionCenter(initialRegion));
  const key = points.map((p) => `${p.lat},${p.lng}`).join('|');
  useEffect(() => {
    if (points.length === 1) {
      mapRef.current?.animateToRegion({ ...toCoord(points[0]), latitudeDelta: 0.08, longitudeDelta: 0.08 }, 400);
    } else if (points.length > 1) {
      mapRef.current?.fitToCoordinates(points.map(toCoord), { edgePadding: { top: 50, right: 50, bottom: 50, left: 50 }, animated: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const line = route?.geometry.coordinates.map(fromLngLat) ?? [];

  return (
    <View style={styles.mapWrapper}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={initialRegion}
        {...mapSchemeProps(mapScheme)}
        toolbarEnabled={false}
        onPress={onPress ? (e) => onPress({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude }) : undefined}
      >
        <MapThemeScope scheme={mapScheme}>
          {line.length >= 2 ? <Polyline coordinates={line.map(toCoord)} strokeColor={palettes[mapScheme].mainRoute} strokeWidth={5} /> : null}
          {points.map((p, i) => (
            <Marker key={`${p.type}-${i}`} coordinate={toCoord(p)} title={p.label}>
              <Text style={styles.markerIcon}>{WAYPOINT_ICON[p.type]}</Text>
            </Marker>
          ))}
        </MapThemeScope>
      </MapView>
    </View>
  );
}

/** Ein gesetzter Punkt mit änderbarer Bezeichnung */
function PointRow({ point, onRename, onRemove }: { point: Waypoint; onRename: (label: string) => void; onRemove: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.pointRow}>
      <Text style={styles.pointIcon}>{WAYPOINT_ICON[point.type]}</Text>
      <TextInput
        accessibilityLabel={`Bezeichnung für ${TYPE_LABEL[point.type]}`}
        value={point.label}
        onChangeText={onRename}
        style={styles.pointInput}
        maxLength={80}
        placeholderTextColor={colors.textMuted}
      />
      <Pressable accessibilityRole="button" accessibilityLabel={`${point.label} entfernen`} onPress={onRemove} style={styles.removeButton}>
        <Text style={styles.removeText}>✕</Text>
        <DebugTag label={`${point.label} entfernen`} />
      </Pressable>
    </View>
  );
}

export type WizardResult = { name: string; waypoints: Waypoint[]; route: RouteResult | null };

/**
 * Geführter Assistent (Issue #5): pro Bildschirm genau eine Sache, Zurück/Weiter behalten alle Eingaben.
 * mode "convoy": Kolonne anlegen inkl. Name und Einladen; mode "trip": neue Fahrt in bestehender Kolonne.
 * onSubmit liefert die Kolonnen-ID; onFinish führt danach in die Lobby.
 */
export function TripWizard({
  mode,
  initial = [],
  submitLabel,
  onSubmit,
  onFinish,
}: {
  mode: WizardMode;
  initial?: Waypoint[];
  submitLabel: string;
  onSubmit: (result: WizardResult) => Promise<string>;
  onFinish: (convoyId: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const steps = wizardSteps(mode);
  const [stepIndex, setStepIndex] = useState(0);
  const [draft, setDraft] = useState<WizardDraft>(() => emptyDraft(initial));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [created, setCreated] = useState<{ id: string; code: string | null } | null>(null);
  const step: WizardStep = steps[stepIndex];
  const points = waypointsOf(draft);
  const { route, loading: routing } = useRoutePreview(step === 'destination' || step === 'stops' || step === 'summary' ? points : []);
  const invalid = validateStep(step, draft);

  // Treffpunkt mit eigenem Standort vorbelegen, wenn die Berechtigung schon erteilt ist (ohne Nachfrage)
  useEffect(() => {
    if (draft.meetup) return;
    let cancelled = false;
    getCurrentPosition({ ask: false }).then((position) => {
      if (position && !cancelled) setDraft((d) => (d.meetup ? d : { ...d, meetup: { type: 'meetup', label: 'Mein Standort', ...position } }));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goBack = () => {
    setError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  };
  const goNext = () => {
    if (invalid) return setError(invalid);
    setError(null);
    const next = steps[stepIndex + 1];
    if (next === 'name' && !draft.name.trim()) setDraft((d) => ({ ...d, name: suggestName(d.destination) }));
    setStepIndex((i) => Math.min(steps.length - 1, i + 1));
  };

  // Android-Zurück: innerhalb des Assistenten einen Schritt zurück, nach dem Erstellen in die Lobby
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (created) {
        onFinish(created.id);
        return true;
      }
      if (stepIndex > 0) {
        setError(null);
        setStepIndex(stepIndex - 1);
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [created, stepIndex, onFinish]);

  const setPoint = (type: 'meetup' | 'destination', position: LatLng, label?: string) => {
    setError(null);
    setDraft((d) => ({ ...d, [type]: { type, label: label ?? d[type]?.label ?? TYPE_LABEL[type], ...position } }));
  };
  const addStop = (position: LatLng, label?: string) => {
    setError(null);
    setDraft((d) =>
      d.stops.length >= MAX_STOPS ? d : { ...d, stops: [...d.stops, { type: 'stop', label: label ?? `Zwischenstopp ${d.stops.length + 1}`, ...position }] },
    );
  };
  const fromPlace = (place: PlaceSuggestion) => ({ position: { lat: place.lat, lng: place.lng }, label: place.name.slice(0, 80) });

  const pickMyLocation = async () => {
    setLocating(true);
    const position = await getCurrentPosition({ ask: true });
    setLocating(false);
    if (position) setPoint('meetup', position, 'Mein Standort');
    else setError('Standort nicht verfügbar – suche den Treffpunkt oder tippe auf die Karte.');
  };

  const submit = async () => {
    const missing = firstInvalidStep(mode, draft);
    if (missing) {
      setStepIndex(steps.indexOf(missing));
      return setError(validateStep(missing, draft));
    }
    setSubmitting(true);
    setError(null);
    try {
      const waypoints = points.map((p) => ({ ...p, label: p.label.trim() || TYPE_LABEL[p.type] }));
      const finalRoute = route ?? (await calculateRoute(waypoints));
      const convoyId = await onSubmit({ name: draft.name.trim(), waypoints, route: finalRoute });
      if (steps.includes('invite')) {
        const code = await fetchInviteCode(convoyId).catch(() => null);
        setCreated({ id: convoyId, code });
        setStepIndex(steps.indexOf('invite'));
      } else {
        onFinish(convoyId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
    } finally {
      setSubmitting(false);
    }
  };

  const routeSummary = route ? (
    <Text style={styles.summary}>
      {formatDistance(route.distance_m)} · ca. {formatDuration(route.duration_s)}
      {route.approximate ? ' (Luftlinie – Routing-Dienst nicht erreichbar)' : ''}
    </Text>
  ) : routing ? (
    <ActivityIndicator color={colors.text} />
  ) : null;

  const renderPointStep = (type: 'meetup' | 'destination') => {
    const point = draft[type];
    return (
      <>
        <Muted>
          {type === 'meetup'
            ? 'Hier startet die Kolonne. Suche eine Adresse, nimm deinen Standort oder tippe auf die Karte.'
            : 'Suche das Ziel oder tippe auf die Karte. Die Route vom Treffpunkt aus siehst du sofort.'}
        </Muted>
        <PlaceSearch
          placeholder={`${TYPE_LABEL[type]}: Adresse oder Ort suchen`}
          getFocus={() => draft.meetup ?? undefined}
          onSelect={(place) => {
            const { position, label } = fromPlace(place);
            setPoint(type, position, label);
          }}
        />
        {type === 'meetup' ? (
          <Button title="Mein Standort" icon="📍" variant="secondary" loading={locating} onPress={pickMyLocation} />
        ) : null}
        {point ? (
          <PointRow
            point={point}
            onRename={(label) => setDraft((d) => ({ ...d, [type]: { ...point, label } }))}
            onRemove={() => setDraft((d) => ({ ...d, [type]: null }))}
          />
        ) : null}
        <WizardMap points={type === 'meetup' ? (point ? [point] : []) : points} route={type === 'destination' ? route : null} onPress={(p) => setPoint(type, p)} />
        {type === 'destination' ? routeSummary : null}
      </>
    );
  };

  const renderStep = () => {
    switch (step) {
      case 'meetup':
      case 'destination':
        return renderPointStep(step);
      case 'stops':
        return (
          <>
            <Muted>Optional: Tankstopp oder Pause unterwegs. Per Suche oder Tipp auf die Karte hinzufügen – oder überspringen.</Muted>
            <PlaceSearch
              placeholder="Zwischenstopp suchen, z. B. Tankstelle"
              getFocus={() => draft.meetup ?? undefined}
              onSelect={(place) => {
                const { position, label } = fromPlace(place);
                addStop(position, label);
              }}
            />
            {draft.stops.map((stop, index) => (
              <PointRow
                key={`stop-${index}`}
                point={stop}
                onRename={(label) => setDraft((d) => ({ ...d, stops: d.stops.map((s, i) => (i === index ? { ...s, label } : s)) }))}
                onRemove={() => setDraft((d) => ({ ...d, stops: d.stops.filter((_, i) => i !== index) }))}
              />
            ))}
            <WizardMap points={points} route={route} onPress={(p) => addStop(p)} />
            {routeSummary}
          </>
        );
      case 'name':
        return (
          <TextField
            label="Name der Kolonne"
            value={draft.name}
            onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
            maxLength={60}
            placeholder="z. B. Ausfahrt Eifel"
            autoFocus
          />
        );
      case 'summary':
        return (
          <>
            {mode === 'convoy' ? <Text style={styles.title}>{draft.name.trim()}</Text> : null}
            <WizardMap points={points} route={route} />
            {routeSummary}
            {points.map((p, i) => (
              <Text key={`summary-${i}`} style={styles.summaryPoint}>
                {WAYPOINT_ICON[p.type]} {p.label}
              </Text>
            ))}
          </>
        );
      case 'invite':
        return (
          <>
            {created?.code ? <InviteCard code={created.code} convoyName={draft.name.trim()} /> : null}
            <Muted>QR-Code und Code findest du jederzeit wieder in der Lobby.</Muted>
          </>
        );
    }
  };

  const isLast = step === 'summary';
  return (
    <View style={styles.container}>
      <View accessible accessibilityLabel={progressLabel(mode, step)}>
        <Text style={styles.progressText}>{progressLabel(mode, step)}</Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressBar, { width: `${((stepIndex + 1) / steps.length) * 100}%` }]} />
        </View>
      </View>
      <Heading>{STEP_TITLE[step]}</Heading>
      <DebugMode text={`Assistent ${progressLabel(mode, step)}: ${step}`} />

      {renderStep()}

      <ErrorText>{error}</ErrorText>
      {invalid && !error && step !== 'stops' ? <Muted>{invalid}</Muted> : null}

      {step === 'invite' ? (
        <Button title="Zur Lobby" icon="➜" size="large" onPress={() => created && onFinish(created.id)} />
      ) : (
        <View style={styles.buttonRow}>
          {stepIndex > 0 ? <Button title="Zurück" icon="‹" variant="secondary" onPress={goBack} disabled={submitting} style={styles.flex} /> : null}
          {isLast ? (
            <Button title={submitLabel} size="large" onPress={submit} loading={submitting} style={styles.flexWide} />
          ) : (
            <Button
              title={step === 'stops' && draft.stops.length === 0 ? 'Überspringen' : 'Weiter'}
              icon="›"
              size="large"
              disabled={!!invalid}
              onPress={goNext}
              style={styles.flexWide}
            />
          )}
        </View>
      )}
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    container: { gap: spacing.md },
    progressText: { color: colors.textMuted, fontSize: 14, fontFamily: fonts.semibold, marginBottom: spacing.xs },
    progressTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surface, overflow: 'hidden' },
    progressBar: { height: 6, backgroundColor: colors.primary },
    mapWrapper: { height: 260, borderRadius: 16, overflow: 'hidden' },
    map: { flex: 1 },
    markerIcon: { fontSize: 28 },
    summary: { color: colors.text, fontSize: 15, fontFamily: fonts.semibold },
    summaryPoint: { color: colors.text, fontSize: 16, fontFamily: fonts.regular },
    title: { color: colors.text, fontSize: 22, fontFamily: fonts.extrabold },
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
    buttonRow: { flexDirection: 'row', gap: spacing.sm },
    flex: { flex: 1 },
    flexWide: { flex: 2 },
  });
