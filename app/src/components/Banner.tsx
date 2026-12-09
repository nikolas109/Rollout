import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MIN_TOUCH, spacing, type Palette } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import { DebugTag } from '@/lib/debug';
import type { Banner as BannerData } from '@/hooks/useConvoy';

const tones = (c: Palette): Record<BannerData['tone'], { bg: string; fg: string }> => ({
  info: { bg: c.surfaceRaised, fg: c.text },
  warning: { bg: c.warning, fg: c.onWarning },
  success: { bg: c.success, fg: c.onSuccess },
});

/** Hinweis-Banner (FA-10): gut sichtbar, mit einem Tipp schließbar, verschwindet automatisch. */
export function Banner({ banner, onClose }: { banner: BannerData | null; onClose?: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  if (!banner) return null;
  const tone = tones(colors)[banner.tone];
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.banner, { backgroundColor: tone.bg }, !onClose && styles.noClose]}>
      <Text style={[styles.text, { color: tone.fg }]}>{banner.text}</Text>
      {onClose ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Hinweis schließen" onPress={onClose} style={styles.close}>
          <Text style={[styles.closeText, { color: tone.fg }]}>✕</Text>
          <DebugTag label="Hinweis schließen" />
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = ({ fonts }: StyleTokens) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 14,
      paddingLeft: spacing.lg,
      gap: spacing.sm,
      shadowColor: '#000',
      shadowOpacity: 0.3,
      shadowRadius: 6,
      elevation: 6,
    },
    text: { flex: 1, fontSize: 16, fontFamily: fonts.bold, paddingVertical: spacing.md },
    noClose: { paddingRight: spacing.lg },
    close: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
    closeText: { fontSize: 20, fontFamily: fonts.bold },
  });
