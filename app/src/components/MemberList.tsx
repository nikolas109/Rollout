import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import type { GapState } from '@/domain/convoyOrder';
import { formatAgo, formatDate, formatDistance, isStale } from '@/domain/format';
import { haversineMeters } from '@/domain/geo';
import { can, canManagePermissions, canRemoveMember, displayRole, type Permission, type PermissionContext, type Role } from '@/domain/permissions';
import { activeQuickStatus, QUICK_STATUS, VEHICLE_TAG } from '@/domain/quickStatus';
import { errorMessage } from '@/lib/supabase';
import { spacing } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import type { ConvoyBan, LivePosition, Member } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';
import { ActionMenu, type MenuAction } from './ActionMenu';
import { Button } from './Button';
import { RoleBadge, VehicleAvatar } from './RoleBadge';

const ROLE_ORDER: Record<Role, number> = { owner: 0, moderator: 1, member: 2 };

/**
 * Teilnehmerliste mit Rolle, Verbindungsstatus und Entfernung samt Verwaltung (Berechtigungen, Entfernen, Markieren).
 * Für den Ersteller zusätzlich der Abschnitt „Gesperrt“ mit „Sperre aufheben“.
 */
export function MemberList({
  convoyId,
  members,
  myId,
  myContext,
  permissions,
  bans,
  positions,
  gapStates,
  now,
  showLiveStatus,
}: {
  convoyId: string;
  members: Member[];
  myId: string;
  myContext: PermissionContext;
  /** Einzelrechte je Person aus dem Bundle */
  permissions: Record<string, Permission[]>;
  /** Sperrliste aus dem Bundle (nur beim Ersteller gefüllt) */
  bans?: ConvoyBan[];
  positions?: Record<string, LivePosition>;
  gapStates?: GapState;
  now?: number;
  showLiveStatus?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  const [busy, setBusy] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<Member | null>(null);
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
    Alert.alert(
      `${name} entfernen?`,
      `${name} sieht danach die Karte und die Positionen der Kolonne nicht mehr und kann erst wieder beitreten, wenn der Ersteller die Sperre aufhebt.`,
      [
      { text: 'Abbrechen', style: 'cancel' },
        { text: 'Entfernen', style: 'destructive', onPress: () => run(`remove-${member.user_id}`, () => convoyApi.removeMember(convoyId, member.user_id)) },
      ],
    );
  };

  const confirmUnban = (ban: ConvoyBan) =>
    Alert.alert(`Sperre für ${ban.display_name} aufheben?`, `${ban.display_name} kann danach wieder mit dem Einladungscode beitreten.`, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Aufheben', onPress: () => run(`unban-${ban.user_id}`, () => convoyApi.unbanMember(convoyId, ban.user_id)) },
    ]);

  const visibleBans = can(myContext, 'unbanMembers') ? (bans ?? []) : [];

  // Fahrzeugmarkierung und Ersteller-Rolle übertragen
  const menuActions = (member: Member): MenuAction[] => {
    const name = member.profile?.display_name ?? 'Diese Person';
    const actions: MenuAction[] = [];
    if (can(myContext, 'tagVehicles')) {
      for (const tag of ['lead', 'sweep'] as const) {
        actions.push(
          member.vehicle_tag === tag
            ? { label: `${VEHICLE_TAG[tag].icon} ${VEHICLE_TAG[tag].label}smarkierung entfernen`, onPress: () => run(`tag-${member.user_id}`, () => convoyApi.setVehicleTag(convoyId, member.user_id, null)) }
            : {
                label: `${VEHICLE_TAG[tag].icon} Als ${VEHICLE_TAG[tag].label}sfahrzeug markieren`,
                hint: `Eine bisherige ${VEHICLE_TAG[tag].label}smarkierung wird ersetzt.`,
                onPress: () => run(`tag-${member.user_id}`, () => convoyApi.setVehicleTag(convoyId, member.user_id, tag)),
              },
        );
      }
    }
    if (member.user_id !== myId && can(myContext, 'transferOwnership')) {
      actions.push({
        label: '👑 Ersteller-Rolle übertragen',
        hint: 'Du wirst danach Moderator.',
        destructive: true,
        onPress: () =>
          Alert.alert(`Ersteller-Rolle an ${name} übertragen?`, `${name} kann danach die Fahrt starten, beenden und Berechtigungen vergeben. Du wirst Moderator.`, [
            { text: 'Abbrechen', style: 'cancel' },
            { text: 'Übertragen', style: 'destructive', onPress: () => run(`owner-${member.user_id}`, () => convoyApi.transferOwnership(convoyId, member.user_id)) },
          ]),
      });
    }
    return actions;
  };

  const contextOf = (member: Member): PermissionContext => ({ role: member.role, permissions: permissions[member.user_id] ?? [] });

  const sorted = [...members].sort(
    (a, b) =>
      ROLE_ORDER[displayRole(contextOf(a))] - ROLE_ORDER[displayRole(contextOf(b))] ||
      (a.profile?.display_name ?? '').localeCompare(b.profile?.display_name ?? ''),
  );

  return (
    <View style={styles.list}>
      {sorted.map((member) => {
        const name = member.profile?.display_name ?? 'Unbekannt';
        const isMe = member.user_id === myId;
        const target = contextOf(member);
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
        const quick = now !== undefined ? activeQuickStatus(member.quick_status, member.quick_status_at, now) : null;
        const tag = member.vehicle_tag ? VEHICLE_TAG[member.vehicle_tag] : null;
        const showPermissions = !isMe && member.role !== 'owner' && canManagePermissions(myContext);
        const showRemove = !isMe && canRemoveMember(myContext, target);
        const hasMore = can(myContext, 'tagVehicles') || (!isMe && can(myContext, 'transferOwnership'));

        return (
          <View key={member.user_id} style={styles.row}>
            <VehicleAvatar name={name} color={member.profile?.vehicle_color ?? colors.primary} stale={stale} detached={detached} />
            <View style={styles.info}>
              <Text style={styles.name}>
                {name}
                {isMe ? ' (du)' : ''}
              </Text>
              <RoleBadge role={displayRole(target)} />
              {tag ? <Text style={styles.tag}>{`${tag.icon} ${tag.label}sfahrzeug`}</Text> : null}
              {member.profile?.vehicle_model ? <Text style={styles.muted}>{member.profile.vehicle_model}</Text> : null}
              {member.sharing_paused ? (
                <Text style={styles.muted}>⏸ Freigabe pausiert</Text>
              ) : liveText ? (
                <Text style={styles.muted}>{liveText}</Text>
              ) : null}
              {quick ? <Text style={styles.quick}>{`${QUICK_STATUS[quick].icon} ${QUICK_STATUS[quick].label}`}</Text> : null}
              {detached ? <Text style={styles.detached}>⚠ Abgerissen – Abstand zum Vordermann zu groß</Text> : null}
            </View>
            {showPermissions || showRemove || hasMore ? (
              <View style={styles.actions}>
                {showPermissions ? (
                  <Button
                    size="small"
                    variant="secondary"
                    title="Berechtigungen …"
                    accessibilityHint={`Berechtigungen für ${name} vergeben oder entziehen`}
                    onPress={() => router.push(`/convoy/${convoyId}/permissions`)}
                  />
                ) : null}
                {showRemove ? (
                  <Button
                    size="small"
                    variant="ghost"
                    title="Entfernen"
                    loading={busy === `remove-${member.user_id}`}
                    onPress={() => confirmRemove(member)}
                  />
                ) : null}
                {hasMore ? (
                  <Button size="small" variant="ghost" title="Mehr …" onPress={() => setMenuFor(member)} accessibilityHint={`Weitere Aktionen für ${name}`} />
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {visibleBans.length > 0 ? (
        <View style={styles.bans}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {`🚫 Gesperrt (${visibleBans.length})`}
          </Text>
          <Text style={styles.muted}>Entfernte Personen können erst wieder beitreten, wenn du die Sperre aufhebst.</Text>
          {visibleBans.map((ban) => (
            <View key={ban.user_id} style={styles.row}>
              <View style={styles.info}>
                <Text style={styles.name}>{ban.display_name}</Text>
                <Text style={styles.muted}>{`🚫 Gesperrt seit ${formatDate(ban.banned_at)}`}</Text>
              </View>
              <Button
                size="small"
                variant="secondary"
                icon="🔓"
                title="Sperre aufheben"
                accessibilityLabel={`Sperre für ${ban.display_name} aufheben`}
                accessibilityHint={`${ban.display_name} kann danach wieder mit dem Einladungscode beitreten`}
                loading={busy === `unban-${ban.user_id}`}
                onPress={() => confirmUnban(ban)}
              />
            </View>
          ))}
        </View>
      ) : null}
      <ActionMenu
        visible={!!menuFor}
        title={menuFor?.profile?.display_name ?? 'Aktionen'}
        actions={menuFor ? menuActions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
    </View>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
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
    name: { color: colors.text, fontSize: 17, fontFamily: fonts.bold },
    muted: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.regular },
    detached: { color: colors.warning, fontSize: 13, fontFamily: fonts.bold },
    tag: { color: colors.text, fontSize: 13, fontFamily: fonts.bold },
    quick: { color: colors.warning, fontSize: 14, fontFamily: fonts.bold },
    actions: { gap: spacing.xs },
    bans: { gap: spacing.sm, marginTop: spacing.md },
    sectionTitle: { color: colors.text, fontSize: 17, fontFamily: fonts.bold },
  });
