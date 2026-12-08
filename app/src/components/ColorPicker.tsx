import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TOUCH, VEHICLE_COLORS } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { DebugTag } from '@/lib/debug';

/** Vorlesbare deutsche Namen statt Hex-Codes (Screenreader); je Eintrag von VEHICLE_COLORS */
export const VEHICLE_COLOR_NAME: Record<(typeof VEHICLE_COLORS)[number], string> = {
  '#2563EB': 'Blau',
  '#DC2626': 'Rot',
  '#16A34A': 'Grün',
  '#F59E0B': 'Orange',
  '#9333EA': 'Lila',
  '#0891B2': 'Türkis',
  '#DB2777': 'Pink',
  '#F8FAFC': 'Weiß',
  '#111827': 'Schwarz',
};

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Fahrzeugfarbe">
      {VEHICLE_COLORS.map((color) => {
        const selected = color.toLowerCase() === value.toLowerCase();
        const label = `Farbe ${VEHICLE_COLOR_NAME[color]}`;
        return (
          <Pressable
            key={color}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={label}
            onPress={() => onChange(color)}
            style={[styles.swatch, { backgroundColor: color }, selected && styles.selected]}
          >
            <DebugTag label={label} />
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = ({ colors }: StyleTokens) =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    swatch: { width: MIN_TOUCH, height: MIN_TOUCH, borderRadius: MIN_TOUCH / 2, borderWidth: 2, borderColor: colors.border },
    selected: { borderWidth: 4, borderColor: colors.selectionRing },
  });
