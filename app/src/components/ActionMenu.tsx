import { Modal, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DebugTag } from '@/lib/debug';
import { colors, MIN_TOUCH, spacing } from '@/lib/theme';

export type MenuAction = { label: string; onPress: () => void; destructive?: boolean; hint?: string };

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
            accessibilityLabel={action.label}
            accessibilityHint={action.hint}
            onPress={() => {
              onClose();
              action.onPress();
            }}
            style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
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

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: spacing.xs },
  item: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderRadius: 12,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  itemText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  destructive: { color: '#FCA5A5' },
  hint: { color: colors.textMuted, fontSize: 13 },
  cancel: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, alignItems: 'center' },
});
