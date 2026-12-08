import { Redirect } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { RoleBadge } from '@/components/RoleBadge';
import { Card, Muted, Screen } from '@/components/ui';
import { canManagePermissions, displayRole, PERMISSION_ICON, PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { DebugTag } from '@/lib/debug';
import { errorMessage } from '@/lib/supabase';
import { MIN_TOUCH, spacing } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import { convoyApi } from '@/services/convoyService';

const keyOf = (userId: string, permission: Permission) => `${userId}:${permission}`;

type Pending = { userId: string; permission: Permission; value: boolean };

/**
 * Berechtigungen vergeben – nur der Ersteller. Pro Person 6 Schalter, die sofort wirken (kein Speichern-Button).
 * Die Anzeige wechselt optimistisch; bei einem Fehler springt der Schalter zurück. Solange eine Anfrage
 * offen ist, ist der Schalter gesperrt. Nach Erfolg gilt der Serverstand, sobald ein danach gestartetes Neuladen
 * geklappt hat – auch wenn er inzwischen anders lautet (z. B. zweites Gerät hat zurückgeschaltet).
 */
export default function Permissions() {
  const { bundle, myContext, convoyId, permissionsOf, reload } = useConvoy();
  const { colors } = useTheme();
  const styles = useStyles(createStyles);
  // Optimistische Schalterstellungen, bis das Bundle sie bestätigt (oder die Anfrage scheitert)
  const [pending, setPending] = useState<Record<string, Pending>>({});
  // Schalter mit offener Anfrage. Der Ref sperrt sofort (auch bei zwei Taps vor dem nächsten Render),
  // der State steuert disabled/busy in der Anzeige.
  const inFlightRef = useRef(new Set<string>());
  const [inFlight, setInFlight] = useState<ReadonlySet<string>>(() => new Set());

  // Bestätigte Werte verwerfen: Sobald ein neues Bundle den Wert enthält, gilt wieder der Serverstand.
  // Anpassung während des Renderns statt im Effekt (https://react.dev/learn/you-might-not-need-an-effect)
  const [seenPermissionsOf, setSeenPermissionsOf] = useState(() => permissionsOf);
  if (seenPermissionsOf !== permissionsOf) {
    setSeenPermissionsOf(() => permissionsOf);
    setPending((prev) => {
      const confirmed = Object.keys(prev).filter((key) => {
        const { userId, permission, value } = prev[key];
        return permissionsOf(userId).includes(permission) === value;
      });
      if (confirmed.length === 0) return prev;
      const next = { ...prev };
      for (const key of confirmed) delete next[key];
      return next;
    });
  }

  if (!bundle) return null;
  if (!canManagePermissions(myContext)) return <Redirect href={`/convoy/${convoyId}`} />;

  const others = bundle.members.filter((m) => m.role !== 'owner');

  const setBusy = (key: string, busy: boolean) => {
    if (busy) inFlightRef.current.add(key);
    else inFlightRef.current.delete(key);
    setInFlight(new Set(inFlightRef.current));
  };

  const toggle = async (userId: string, permission: Permission, granted: boolean) => {
    const key = keyOf(userId, permission);
    // Pro Schalter höchstens eine Anfrage, sonst ist die Reihenfolge auf dem Server offen
    if (inFlightRef.current.has(key)) return;
    setBusy(key, true);
    const entry: Pending = { userId, permission, value: granted };
    setPending((prev) => ({ ...prev, [key]: entry }));
    try {
      await convoyApi.setPermission(convoyId, userId, permission, granted);
    } catch (e) {
      // Rücksprung auf den Serverstand
      setPending((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      Alert.alert('Berechtigung nicht geändert', errorMessage(e));
      return;
    } finally {
      setBusy(key, false);
    }
    // Hat das Neuladen geklappt, zeigt das Bundle den Stand nach der Änderung: Eintrag verwerfen, ab jetzt gilt der
    // Server (auch wenn er inzwischen anders lautet). Scheitert es, bleibt der neue Wert stehen, bis ein Bundle ihn
    // bestätigt – der Schalter springt also nicht ohne Hinweis zurück.
    const loaded = await reload().catch(() => false);
    if (loaded !== true) return;
    setPending((prev) => {
      // Nur den eigenen Eintrag – ein neuerer Tipp auf denselben Schalter bleibt stehen
      if (prev[key] !== entry) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  return (
    <Screen>
      <Muted>Schalter wirken sofort. Wer mindestens ein Recht hat, ist Moderator und findet seine Funktionen im 🛡️ Dashboard.</Muted>
      {others.length === 0 ? (
        <Card>
          <Muted>Noch niemand beigetreten. Lade zuerst Personen ein.</Muted>
        </Card>
      ) : null}
      {others.map((member) => {
        const name = member.profile?.display_name ?? 'Unbekannt';
        const server = permissionsOf(member.user_id);
        const isOn = (p: Permission) => pending[keyOf(member.user_id, p)]?.value ?? server.includes(p);
        const current = PERMISSIONS.filter(isOn);
        return (
          <Card key={member.user_id}>
            <View style={styles.header}>
              <Text style={styles.name}>{name}</Text>
              <RoleBadge role={displayRole({ role: member.role, permissions: current })} />
            </View>
            {PERMISSIONS.map((permission) => {
              const value = isOn(permission);
              const busy = inFlight.has(keyOf(member.user_id, permission));
              const label = `${PERMISSION_LABEL[permission]} für ${name}`;
              return (
                <Pressable
                  key={permission}
                  accessibilityRole="switch"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: value, disabled: busy, busy }}
                  disabled={busy}
                  onPress={() => void toggle(member.user_id, permission, !value)}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.icon}>{PERMISSION_ICON[permission]}</Text>
                  <Text style={styles.label}>{PERMISSION_LABEL[permission]}</Text>
                  {/* Rein optisch; Tippfläche und Bedienungshilfe liegen auf der ganzen Zeile */}
                  <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Switch value={value} disabled={busy} trackColor={{ true: colors.primary, false: colors.surfaceRaised }} />
                  </View>
                  <DebugTag label={label} />
                </Pressable>
              );
            })}
          </Card>
        );
      })}
    </Screen>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
    name: { color: colors.text, fontSize: 18, fontFamily: fonts.bold, flex: 1 },
    row: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    icon: { fontSize: 20, width: 28, textAlign: 'center' },
    label: { color: colors.text, fontSize: 15, fontFamily: fonts.regular, flex: 1 },
  });
