import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { QUICK_STATUS, type QuickStatus } from '@/domain/quickStatus';
import { errorMessage } from '@/lib/supabase';
import { MIN_TOUCH, spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { DebugTag } from '@/lib/debug';
import { convoyApi } from '@/services/convoyService';

const ORDER: QuickStatus[] = ['fuel', 'break', 'breakdown'];

/** Schnellstatus mit einem Tipp senden bzw. wieder aufheben (FA-14, Wireframe 8.3). */
export function QuickStatusBar({ convoyId, active }: { convoyId: string; active: QuickStatus | null }) {
  const styles = useStyles(createStyles);
  const [busy, setBusy] = useState(false);

  const toggle = async (status: QuickStatus) => {
    setBusy(true);
    try {
      await convoyApi.setQuickStatus(convoyId, active === status ? null : status);
    } catch (e) {
      Alert.alert('Status nicht gesendet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.row} accessibilityRole="toolbar">
      {ORDER.map((status) => {
        const selected = active === status;
        return (
          <Pressable
            key={status}
            accessibilityRole="button"
            accessibilityLabel={selected ? `${QUICK_STATUS[status].label} aufheben` : `Status ${QUICK_STATUS[status].label} senden`}
            accessibilityState={{ selected, disabled: busy }}
            disabled={busy}
            onPress={() => toggle(status)}
            style={({ pressed }) => [styles.button, selected && styles.selected, (pressed || busy) && { opacity: 0.7 }]}
          >
            <Text style={styles.text}>
              {QUICK_STATUS[status].icon} {QUICK_STATUS[status].label}
            </Text>
            <DebugTag label={`Status ${QUICK_STATUS[status].label}`} />
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: spacing.sm },
    button: {
      flex: 1,
      minHeight: MIN_TOUCH,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceRaised,
      borderWidth: 2,
      borderColor: 'transparent',
    },
    selected: { borderColor: colors.warning, backgroundColor: colors.warningSurface },
    text: { color: colors.text, fontSize: 14, fontFamily: fonts.bold },
  });
