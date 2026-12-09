import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MIN_TOUCH, spacing } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const styles = useStyles(createStyles);
  return (
    <SafeAreaView style={styles.safe} edges={['bottom', 'left', 'right']}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, styles.fill]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles(createStyles);
  return <View style={styles.card}>{children}</View>;
}

export function Heading({ children }: { children: ReactNode }) {
  const styles = useStyles(createStyles);
  return (
    <Text accessibilityRole="header" style={styles.heading}>
      {children}
    </Text>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const styles = useStyles(createStyles);
  return <Text style={styles.muted}>{children}</Text>;
}

export function Body({ children }: { children: ReactNode }) {
  const styles = useStyles(createStyles);
  return <Text style={styles.body}>{children}</Text>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  const styles = useStyles(createStyles);
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" style={styles.error}>
      ⚠ {children}
    </Text>
  );
}

export function TextField({ label, error, ...props }: TextInputProps & { label: string; error?: string | null }) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.textMuted}
        style={[styles.input, error ? styles.inputError : null]}
        {...props}
      />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.lg, gap: spacing.md },
    fill: { flex: 1 },
    card: { backgroundColor: colors.surface, borderRadius: 16, padding: spacing.lg, gap: spacing.sm },
    heading: { color: colors.text, fontSize: 20, fontFamily: fonts.bold },
    body: { color: colors.text, fontSize: 16, fontFamily: fonts.regular },
    muted: { color: colors.textMuted, fontSize: 14, fontFamily: fonts.regular },
    error: { color: colors.danger, fontSize: 14, fontFamily: fonts.semibold },
    field: { gap: spacing.xs },
    label: { color: colors.textMuted, fontSize: 14, fontFamily: fonts.semibold },
    input: {
      minHeight: MIN_TOUCH,
      backgroundColor: colors.surface,
      color: colors.text,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: spacing.md,
      fontSize: 17,
      fontFamily: fonts.regular,
    },
    inputError: { borderColor: colors.danger },
  });
