import { Pressable, StyleSheet, View } from 'react-native';
import { colors, MIN_TOUCH, VEHICLE_COLORS } from '@/lib/theme';
import { DebugTag } from '@/lib/debug';

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Fahrzeugfarbe">
      {VEHICLE_COLORS.map((color) => {
        const selected = color.toLowerCase() === value.toLowerCase();
        return (
          <Pressable
            key={color}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`Farbe ${color}`}
            onPress={() => onChange(color)}
            style={[styles.swatch, { backgroundColor: color }, selected && styles.selected]}
          >
            <DebugTag label={`Farbe ${color}`} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  swatch: { width: MIN_TOUCH, height: MIN_TOUCH, borderRadius: MIN_TOUCH / 2, borderWidth: 2, borderColor: colors.border },
  selected: { borderWidth: 4, borderColor: '#FFFFFF' },
});
