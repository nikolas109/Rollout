import { StyleSheet, Text, View } from 'react-native';
import { formatClock, formatDistance, spokenDistance } from '@/domain/format';
import type { MainRouteState } from '@/domain/mainRoute';
import { spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';

export const FOLLOW_MAIN_ROUTE = 'Der Hauptroute folgen';
export const OFF_ROUTE = 'Abseits der Route';
export const NO_MAIN_ROUTE = 'Keine Hauptroute festgelegt';

type Props = {
  state: MainRouteState;
  /** Ankunftszeit in ms (Gerätezeit); null = keine ETA */
  arrivalAt: number | null;
  /** Abstand zum nächsten anderen Fahrzeug; null = ausgeblendet */
  nearestM: number | null;
};

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** Vollständiger Satz für Screenreader */
export function mainRouteBarLabel({ state, arrivalAt, nearestM }: Props): string {
  const parts: string[] = [];
  if (state.kind === 'route') {
    parts.push(state.next ? `Nächster Hinweis in ${spokenDistance(state.next.distanceM, true)}: ${sentence(state.next.instruction)}` : `${FOLLOW_MAIN_ROUTE}.`);
  } else if (state.kind === 'offRoute') {
    parts.push(`${OFF_ROUTE}.`);
  } else if (state.kind === 'noRoute') {
    parts.push(`${NO_MAIN_ROUTE}.`);
  }
  if (state.kind === 'route' || state.kind === 'airline') {
    const distance = `Noch ${spokenDistance(state.remainingM)} bis zum Ziel${state.kind === 'airline' ? ' (Luftlinie)' : ''}`;
    parts.push(`${distance}${arrivalAt !== null ? `, Ankunft ${formatClock(arrivalAt)}` : ''}.`);
  } else if (state.kind === 'offRoute' && state.remainingM !== undefined) {
    // Abseits keine Ankunftszeit: sie wäre ohne Rückweg zur Route irreführend
    parts.push(`Noch ${spokenDistance(state.remainingM)} bis zum Ziel.`);
  }
  if (nearestM !== null) parts.push(`Nächstes Fahrzeug ${spokenDistance(nearestM)} entfernt.`);
  return parts.join(' ');
}

/**
 * Schmale Leiste über dem unteren Panel: nächster Abbiegehinweis der Hauptroute, Entfernung zum Ziel, Ankunftszeit
 * und Abstand zum nächsten Fahrzeug. Nur Anzeige – nicht antippbar, Berührungen gehen an die Karte.
 */
export function MainRouteBar(props: Props) {
  const styles = useStyles(createStyles);
  const { state, arrivalAt, nearestM } = props;

  const headline =
    state.kind === 'route' ? (
      <Text style={styles.instruction}>
        {state.next ? `In ${formatDistance(state.next.distanceM)}: ${state.next.instruction}` : FOLLOW_MAIN_ROUTE}
      </Text>
    ) : state.kind === 'offRoute' ? (
      <Text style={styles.warning}>{OFF_ROUTE}</Text>
    ) : state.kind === 'noRoute' ? (
      <Text style={styles.text}>{NO_MAIN_ROUTE}</Text>
    ) : null;

  const details =
    state.kind === 'route' || state.kind === 'airline'
      ? [
          `${formatDistance(state.remainingM)} bis zum Ziel`,
          state.kind === 'airline' ? 'Luftlinie' : null,
          arrivalAt !== null ? `Ankunft ${formatClock(arrivalAt)}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : state.kind === 'offRoute' && state.remainingM !== undefined
        ? `${formatDistance(state.remainingM)} bis zum Ziel`
        : null;

  return (
    <View
      testID="main-route-bar"
      style={styles.bar}
      pointerEvents="none"
      accessible
      accessibilityLabel={mainRouteBarLabel(props)}
    >
      {headline}
      <View style={styles.row}>
        {details ? <Text style={styles.text}>{details}</Text> : null}
        {nearestM !== null ? <Text style={styles.small}>{`Nächstes Fahrzeug ${formatDistance(nearestM)}`}</Text> : null}
      </View>
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    bar: {
      marginHorizontal: spacing.md,
      marginTop: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      gap: 2,
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.md },
    // Gleiche Hervorhebung wie der Abbiegehinweis der Einzel-Navigation (map.tsx, styles.instruction)
    instruction: { color: colors.navRoute, fontSize: 18, fontFamily: fonts.extrabold },
    warning: { color: colors.warning, fontSize: 17, fontFamily: fonts.extrabold },
    text: { flexShrink: 1, color: colors.text, fontSize: 15, fontFamily: fonts.semibold },
    small: { flexShrink: 1, color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
  });
