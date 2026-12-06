import { StyleSheet, Text, View } from 'react-native';
import type { DemoControls } from '@/hooks/useConvoy';
import { spacing } from '@/lib/theme';
import { Button } from './Button';

const MODE_TEXT = {
  follow: 'Dein Fahrzeug fährt simuliert mit der Kolonne mit.',
  hold: 'Dein Fahrzeug steht (rote Ampel) – die Kolonne fährt weiter.',
  catchUp: 'Dein Fahrzeug holt auf …',
} as const;

/** Steuerung des Demo-Modus – deutlich als Demo gekennzeichnet, jederzeit beendbar. */
export function DemoPanel({ demo }: { demo: DemoControls }) {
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

const styles = StyleSheet.create({
  panel: {
    marginHorizontal: spacing.md,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: '#3B0764',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#A855F7',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: {
    color: '#FFFFFF',
    fontWeight: '900',
    backgroundColor: '#7E22CE',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  text: { flex: 1, color: '#F3E8FF', fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
});
