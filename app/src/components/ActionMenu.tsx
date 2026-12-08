import { Modal, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DebugTag } from '@/lib/debug';
import { MIN_TOUCH, spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';

export type MenuAction = {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  hint?: string;
  /** Aktive Wahl in einer Auswahlgruppe (z. B. Darstellung); wird als „ausgewählt“ vorgelesen */
  selected?: boolean;
  /** Vorgelesener Name, falls der sichtbare Text Symbole enthält (Standard: label) */
  accessibilityLabel?: string;
};

/** Einfaches Aktionsmenü von unten (Android-Alerts erlauben nur drei Buttons). */
export function ActionMenu({
  visible,
  title,
  actions,
  onClose,
}: {
  visible: boolean;
  title: string;
  actions: MenuAction[];
  onClose: () => void;
}) {
  const styles = useStyles(createStyles);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Menü schließen" />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {actions.map((action) => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityHint={action.hint}
            accessibilityState={action.selected === undefined ? undefined : { selected: action.selected }}
            onPress={() => {
              onClose();
              action.onPress();
            }}
            style={({ pressed }) => [styles.item, action.selected && styles.selected, pressed && { opacity: 0.7 }]}
          >
            <Text style={[styles.itemText, action.destructive && styles.destructive]}>{action.label}</Text>
            {action.hint ? <Text style={styles.hint}>{action.hint}</Text> : null}
            <DebugTag label={action.label} />
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.item, styles.cancel, pressed && { opacity: 0.7 }]}>
          <Text style={styles.itemText}>Abbrechen</Text>
          <DebugTag label="Abbrechen" />
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: { color: colors.text, fontSize: 18, fontFamily: fonts.extrabold, marginBottom: spacing.xs },
    item: {
      minHeight: MIN_TOUCH,
      justifyContent: 'center',
      backgroundColor: colors.surfaceRaised,
      borderRadius: 12,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    selected: { borderWidth: 2, borderColor: colors.primary },
    itemText: { color: colors.text, fontSize: 16, fontFamily: fonts.semibold },
    destructive: { color: colors.danger },
    hint: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
    cancel: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
  });
