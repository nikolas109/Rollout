import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import type { GapState } from '@/domain/convoyOrder';
import { formatAgo, formatDistance, isStale } from '@/domain/format';
import { haversineMeters } from '@/domain/geo';
import { canChangeRole, canRemoveMember, type Role } from '@/domain/permissions';
import { errorMessage } from '@/lib/supabase';
import { colors, spacing } from '@/lib/theme';
import type { LivePosition, Member } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';
import { Button } from './Button';
import { RoleBadge, VehicleAvatar } from './RoleBadge';

const ROLE_ORDER: Record<Role, number> = { owner: 0, moderator: 1, member: 2 };

/** Teilnehmerliste mit Rolle, Verbindungsstatus und Entfernung (FA-13) samt Rollenverwaltung (FA-06, FA-09). */
export function MemberList({
  convoyId,
  members,
  myId,
  myRole,
  positions,
  gapStates,
  now,
  showLiveStatus,
}: {
  convoyId: string;
  members: Member[];
  myId: string;
  myRole: Role | null;
  positions?: Record<string, LivePosition>;
  gapStates?: GapState;
  now?: number;
  showLiveStatus?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const mine = positions?.[myId];

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } catch (e) {
      Alert.alert('Aktion nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const confirmRemove = (member: Member) => {
    const name = member.profile?.display_name ?? 'Diese Person';
    Alert.alert(`${name} entfernen?`, `${name} sieht danach die Karte und die Positionen der Kolonne nicht mehr.`, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Entfernen', style: 'destructive', onPress: () => run(`remove-${member.user_id}`, () => convoyApi.removeMember(convoyId, member.user_id)) },
    ]);
  };

  const sorted = [...members].sort(
    (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (a.profile?.display_name ?? '').localeCompare(b.profile?.display_name ?? ''),
  );

  return (
    <View style={styles.list}>
      {sorted.map((member) => {
        const name = member.profile?.display_name ?? 'Unbekannt';
        const isMe = member.user_id === myId;
        const position = positions?.[member.user_id];
        const stale = !!position && now !== undefined && !isMe && isStale(position.lastSeen, now);
        const detached = gapStates?.[member.user_id]?.status === 'detached';
        let liveText: string | null = null;
        if (showLiveStatus) {
          if (!position) liveText = 'Noch keine Position';
          else if (stale && now !== undefined) liveText = `⚪ Signal verloren (${formatAgo(position.lastSeen, now)})`;
          else liveText = '🟢 Live';
          if (position && mine && !isMe) liveText += ` · ${formatDistance(haversineMeters(mine, position))} entfernt`;
        }

        return (
          <View key={member.user_id} style={styles.row}>
            <VehicleAvatar name={name} color={member.profile?.vehicle_color ?? colors.primary} stale={stale} detached={detached} />
            <View style={styles.info}>
              <Text style={styles.name}>
                {name}
                {isMe ? ' (du)' : ''}
              </Text>
              <RoleBadge role={member.role} />
              {member.profile?.vehicle_model ? <Text style={styles.muted}>{member.profile.vehicle_model}</Text> : null}
              {liveText ? <Text style={styles.muted}>{liveText}</Text> : null}
              {detached ? <Text style={styles.detached}>⚠ Abgerissen – Abstand zum Vordermann zu groß</Text> : null}
            </View>
            {!isMe && (canChangeRole(myRole, member.role) || canRemoveMember(myRole, member.role)) ? (
              <View style={styles.actions}>
                {canChangeRole(myRole, member.role) ? (
                  <Button
                    size="small"
                    variant="secondary"
                    title={member.role === 'moderator' ? 'Rechte entziehen' : 'Zum Moderator'}
                    loading={busy === `role-${member.user_id}`}
                    onPress={() =>
                      run(`role-${member.user_id}`, () =>
                        convoyApi.setRole(convoyId, member.user_id, member.role === 'moderator' ? 'member' : 'moderator'),
                      )
                    }
                  />
                ) : null}
                {canRemoveMember(myRole, member.role) ? (
                  <Button
                    size="small"
                    variant="ghost"
                    title="Entfernen"
                    loading={busy === `remove-${member.user_id}`}
                    onPress={() => confirmRemove(member)}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: 14,
  },
  info: { flex: 1, gap: 4 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700' },
  muted: { color: colors.textMuted, fontSize: 13 },
  detached: { color: colors.warning, fontSize: 13, fontWeight: '700' },
  actions: { gap: spacing.xs },
});
