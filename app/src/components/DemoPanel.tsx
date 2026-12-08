import { StyleSheet, Text, View } from 'react-native';
import type { DemoControls } from '@/hooks/useConvoy';
import { spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { Button } from './Button';

const MODE_TEXT = {
  follow: 'Dein Fahrzeug fährt simuliert mit der Kolonne mit.',
  hold: 'Dein Fahrzeug steht (rote Ampel) – die Kolonne fährt weiter.',
  catchUp: 'Dein Fahrzeug holt auf …',
} as const;

/** Steuerung des Demo-Modus – deutlich als Demo gekennzeichnet, jederzeit beendbar. */
export function DemoPanel({ demo }: { demo: DemoControls }) {
  const styles = useStyles(createStyles);
  if (!demo.mode) return null;
  return (
    <View style={styles.panel} accessibilityLabel="Demo-Modus aktiv">
      <View style={styles.header}>
        <Text style={styles.badge}>🧪 DEMO</Text>
        <Text style={styles.text}>{MODE_TEXT[demo.mode]}</Text>
      </View>
      <View style={styles.row}>
        {demo.mode === 'hold' ? (
          <Button title="Aufholen" icon="🟢" size="small" onPress={() => demo.setMode('catchUp')} style={styles.flex} />
        ) : (
          <Button
            title="Anhalten (Ampel)"
            icon="🔴"
            size="small"
            variant="secondary"
            onPress={() => demo.setMode('hold')}
            style={styles.flex}
            accessibilityHint="Die Kolonne fährt weiter, bis der Abstand zum Abriss führt"
          />
        )}
        <Button title="Demo beenden" size="small" variant="ghost" onPress={demo.stop} />
      </View>
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    panel: {
      marginHorizontal: spacing.md,
      padding: spacing.md,
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 2,
      borderColor: colors.primary,
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    badge: {
      color: colors.primaryText,
      fontFamily: fonts.black,
      backgroundColor: colors.primary,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: 6,
      overflow: 'hidden',
    },
    text: { flex: 1, color: colors.text, fontSize: 14, fontFamily: fonts.semibold },
    row: { flexDirection: 'row', gap: spacing.sm },
    flex: { flex: 1 },
  });
