import { StyleSheet, Text, View } from 'react-native';
import { contrastTextColor, initials } from '@/domain/format';
import { ROLE_ICON, ROLE_LABEL, type Role } from '@/domain/permissions';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';

/** Rolle immer mit Icon und Text (US-R-02, NFA-07) */
export function RoleBadge({ role, compact }: { role: Role; compact?: boolean }) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.badge} accessibilityLabel={`Rolle: ${ROLE_LABEL[role]}`}>
      <Text style={styles.badgeText}>
        {ROLE_ICON[role]}
        {compact ? '' : ` ${ROLE_LABEL[role]}`}
      </Text>
    </View>
  );
}

/**
 * Fahrzeugsymbol mit Farbe und Initialen; ausgegraut bei verlorenem Signal (FA-12).
 * Farben aus der Palette, in der es gerendert wird: App-Theme in Listen, Kartenpalette auf der Karte (MapThemeScope).
 */
export function VehicleAvatar({
  name,
  color,
  stale,
  isMe,
  detached,
  size = 40,
}: {
  name: string;
  color: string;
  stale?: boolean;
  isMe?: boolean;
  detached?: boolean;
  size?: number;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const background = stale ? colors.stale : color;
  return (
    <View
      testID="vehicle-avatar"
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: background,
          borderColor: detached ? colors.warning : isMe ? colors.selectionRing : colors.avatarBorder,
          borderWidth: detached || isMe ? 3 : 2,
        },
      ]}
    >
      <Text style={[styles.initials, { color: contrastTextColor(background), fontSize: size * 0.36 }]}>
        {isMe ? 'ICH' : initials(name)}
      </Text>
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    badge: {
      backgroundColor: colors.surfaceRaised,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      alignSelf: 'flex-start',
    },
    badgeText: { color: colors.text, fontSize: 13, fontFamily: fonts.semibold },
    avatar: { alignItems: 'center', justifyContent: 'center' },
    initials: { fontFamily: fonts.extrabold },
  });
