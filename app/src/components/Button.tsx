import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { DebugTag } from '@/lib/debug';
import { MIN_TOUCH, spacing, type Palette } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';

type Variant = 'primary' | 'secondary' | 'danger' | 'accent' | 'ghost';

const background = (c: Palette): Record<Variant, string> => ({
  primary: c.primary,
  secondary: c.surfaceRaised,
  danger: c.danger,
  accent: c.navRoute,
  ghost: 'transparent',
});

const foreground = (c: Palette): Record<Variant, string> => ({
  primary: c.primaryText,
  secondary: c.text,
  danger: c.onDanger,
  accent: c.onNavRoute,
  ghost: c.text,
});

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
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const inactive = disabled || loading;
  const bg = background(colors)[variant];
  const fg = foreground(colors)[variant];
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
        { backgroundColor: bg, opacity: inactive ? 0.5 : pressed ? 0.8 : 1 },
        variant === 'ghost' && styles.ghost,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Text style={[styles.text, size === 'large' && styles.largeText, { color: fg }]}>{icon} </Text> : null}
          <Text style={[styles.text, size === 'large' && styles.largeText, size === 'small' && styles.smallText, { color: fg }]}>
            {title}
          </Text>
        </View>
      )}
      <DebugTag label={accessibilityLabel ?? title} />
    </Pressable>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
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
    text: { fontSize: 16, fontFamily: fonts.semibold },
    largeText: { fontSize: 20, fontFamily: fonts.extrabold, letterSpacing: 0.5 },
    smallText: { fontSize: 14 },
  });
