import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { LatLng } from '@/domain/geo';
import { MIN_TOUCH, spacing } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import { DebugTag } from '@/lib/debug';
import { searchPlaces, type PlaceSuggestion } from '@/services/routingService';

export const SEARCH_DEBOUNCE_MS = 350;
const MIN_CHARS = 3;

/** Adresseingabe mit Vorschlägen beim Tippen (entprellt, ältere Antworten werden verworfen). */
export function PlaceSearch({
  placeholder,
  getFocus,
  onSelect,
}: {
  placeholder: string;
  /** Kartenmitte, damit Treffer in der Nähe zuerst erscheinen */
  getFocus?: () => LatLng | undefined;
  onSelect: (place: PlaceSuggestion) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const [text, setText] = useState('');
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRequest = useRef(0);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onChangeText = (value: string) => {
    setText(value);
    if (timer.current) clearTimeout(timer.current);
    const request = ++latestRequest.current;
    if (value.trim().length < MIN_CHARS) {
      setResults([]);
      setMessage(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      try {
        const found = await searchPlaces(value.trim(), getFocus?.());
        if (request !== latestRequest.current) return;
        setResults(found);
        setMessage(found.length === 0 ? 'Keine Treffer – oder tippe auf die Karte.' : null);
      } catch {
        if (request !== latestRequest.current) return;
        setResults([]);
        setMessage('Adresssuche gerade nicht erreichbar – tippe stattdessen auf die Karte.');
      } finally {
        if (request === latestRequest.current) setLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  const select = (place: PlaceSuggestion) => {
    latestRequest.current++;
    if (timer.current) clearTimeout(timer.current);
    setText('');
    setResults([]);
    setMessage(null);
    setLoading(false);
    onSelect(place);
  };

  return (
    <View style={styles.container}>
      <View style={styles.inputRow}>
        <Text style={styles.icon}>🔍</Text>
        <TextInput
          accessibilityLabel={placeholder}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          value={text}
          onChangeText={onChangeText}
          autoCorrect={false}
          returnKeyType="search"
          style={styles.input}
        />
        {loading ? <ActivityIndicator color={colors.text} /> : null}
      </View>
      {results.map((place) => (
        <Pressable
          key={`${place.label}-${place.lat}-${place.lng}`}
          accessibilityRole="button"
          accessibilityLabel={place.label}
          onPress={() => select(place)}
          style={({ pressed }) => [styles.result, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.resultName}>{place.name}</Text>
          {place.label !== place.name ? <Text style={styles.resultLabel}>{place.label}</Text> : null}
          <DebugTag label={`Vorschlag ${place.label}`} />
        </Pressable>
      ))}
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    container: { gap: spacing.xs },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: MIN_TOUCH,
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.md,
    },
    icon: { fontSize: 16 },
    input: { flex: 1, color: colors.text, fontSize: 16, fontFamily: fonts.regular, minHeight: MIN_TOUCH },
    result: {
      minHeight: MIN_TOUCH,
      justifyContent: 'center',
      backgroundColor: colors.surfaceRaised,
      borderRadius: 10,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    resultName: { color: colors.text, fontSize: 16, fontFamily: fonts.semibold },
    resultLabel: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
    message: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
  });
