import { StyleSheet, Text, View } from 'react-native';
import { contrastTextColor, initials } from '@/domain/format';
import { ROLE_ICON, ROLE_LABEL, type Role } from '@/domain/permissions';
import { colors } from '@/lib/theme';

/** Rolle immer mit Icon und Text (US-R-02, NFA-07) */
export function RoleBadge({ role, compact }: { role: Role; compact?: boolean }) {
  return (
    <View style={styles.badge} accessibilityLabel={`Rolle: ${ROLE_LABEL[role]}`}>
      <Text style={styles.badgeText}>
        {ROLE_ICON[role]}
        {compact ? '' : ` ${ROLE_LABEL[role]}`}
      </Text>
    </View>
  );
}

/** Fahrzeugsymbol mit Farbe und Initialen; ausgegraut bei verlorenem Signal (FA-12) */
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
  const background = stale ? colors.stale : color;
  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: background,
          borderColor: detached ? colors.warning : isMe ? '#FFFFFF' : 'rgba(0,0,0,0.6)',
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

const styles = StyleSheet.create({
  badge: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  badgeText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  initials: { fontWeight: '800' },
});
