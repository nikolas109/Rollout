import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH, spacing } from '@/lib/theme';
import { DebugTag } from '@/lib/debug';
import type { Banner as BannerData } from '@/hooks/useConvoy';

const TONE: Record<BannerData['tone'], { bg: string; fg: string }> = {
  info: { bg: colors.surfaceRaised, fg: colors.text },
  warning: { bg: colors.warning, fg: '#000000' },
  success: { bg: '#166534', fg: '#FFFFFF' },
};

/** Hinweis-Banner (FA-10): gut sichtbar, mit einem Tipp schließbar, verschwindet automatisch. */
export function Banner({ banner, onClose }: { banner: BannerData | null; onClose?: () => void }) {
  if (!banner) return null;
  const tone = TONE[banner.tone];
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

const styles = StyleSheet.create({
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
  text: { flex: 1, fontSize: 16, fontWeight: '700', paddingVertical: spacing.md },
  noClose: { paddingRight: spacing.lg },
  close: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: 20, fontWeight: '700' },
});
