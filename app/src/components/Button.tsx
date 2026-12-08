import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { DebugTag } from '@/lib/debug';
import { colors, MIN_TOUCH, spacing } from '@/lib/theme';

type Variant = 'primary' | 'secondary' | 'danger' | 'accent' | 'ghost';

const BACKGROUND: Record<Variant, string> = {
  primary: colors.primary,
  secondary: colors.surfaceRaised,
  danger: colors.danger,
  accent: colors.navRoute,
  ghost: 'transparent',
};

const TEXT: Record<Variant, string> = {
  primary: colors.primaryText,
  secondary: colors.text,
  danger: '#FFFFFF',
  accent: '#000000',
  ghost: colors.text,
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'normal',
  disabled,
  loading,
  icon,
  style,
  accessibilityLabel,
  accessibilityHint,
}: {
  title: string;
  onPress: () => void;
  variant?: Variant;
  size?: 'normal' | 'large' | 'small';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  /** Nur nötig, wenn der sichtbare Titel allein nicht eindeutig ist (z. B. gleiche Buttons in einer Liste) */
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [
        styles.base,
        size === 'large' && styles.large,
        size === 'small' && styles.small,
        { backgroundColor: BACKGROUND[variant], opacity: inactive ? 0.5 : pressed ? 0.8 : 1 },
        variant === 'ghost' && styles.ghost,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={TEXT[variant]} />
      ) : (
        <View style={styles.row}>
          {icon ? <Text style={[styles.text, size === 'large' && styles.largeText, { color: TEXT[variant] }]}>{icon} </Text> : null}
          <Text style={[styles.text, size === 'large' && styles.largeText, size === 'small' && styles.smallText, { color: TEXT[variant] }]}>
            {title}
          </Text>
        </View>
      )}
      <DebugTag label={accessibilityLabel ?? title} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    borderRadius: 12,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  large: { minHeight: 64, borderRadius: 16 },
  small: { paddingHorizontal: spacing.md },
  ghost: { borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center' },
  text: { fontSize: 16, fontWeight: '600' },
  largeText: { fontSize: 20, fontWeight: '800', letterSpacing: 0.5 },
  smallText: { fontSize: 14 },
});
