import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionMenu } from '@/components/ActionMenu';
import { Button } from '@/components/Button';
import { RoleBadge } from '@/components/RoleBadge';
import { Card, ErrorText, Heading, Muted } from '@/components/ui';
import { formatDistance } from '@/domain/format';
import { displayRole } from '@/domain/permissions';
import { STATUS_LABEL } from '@/lib/labels';
import { useSession } from '@/lib/session';
import { errorMessage, isSupabaseConfigured } from '@/lib/supabase';
import type { SchemePreference } from '@/domain/sun';
import { spacing } from '@/lib/theme';
import { useStyles, useTheme, type StyleTokens } from '@/lib/themeContext';
import { DebugTag, useDebug } from '@/lib/debug';
import { fetchMyConvoys, type MyConvoy } from '@/services/convoyService';

/** Darstellung im ☰-Menü: Karten folgen bei „System“ dem Sonnenstand, die Oberfläche dem Gerät */
const SCHEME_OPTIONS: { value: SchemePreference; icon: string; label: string; hint: string }[] = [
  { value: 'system', icon: '🌓', label: 'System', hint: 'Oberfläche wie das Gerät, Karten nachts dunkel und tagsüber hell.' },
  { value: 'light', icon: '☀️', label: 'Hell', hint: 'Oberfläche und Karten immer hell.' },
  { value: 'dark', icon: '🌙', label: 'Dunkel', hint: 'Oberfläche und Karten immer dunkel.' },
];

function ConfigMissing() {
  const styles = useStyles(createStyles);
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        <Heading>Supabase ist nicht konfiguriert</Heading>
        <Muted>
          Lege die Datei app/.env an (Vorlage: app/.env.example) und trage EXPO_PUBLIC_SUPABASE_URL sowie
          EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ein. Danach den Dev-Server mit „npx expo start --clear“ neu starten.
        </Muted>
      </View>
    </SafeAreaView>
  );
}

export default function Home() {
  const { loading, session, profile, userId } = useSession();
  const [convoys, setConvoys] = useState<MyConvoy[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const debug = useDebug();
  const theme = useTheme();
  const { colors } = theme;
  const styles = useStyles(createStyles);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setConvoys(await fetchMyConvoys(userId));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (!isSupabaseConfigured) return <ConfigMissing />;
  if (loading) return <ActivityIndicator style={styles.loading} color={colors.text} size="large" />;
  if (!session || !profile) return <Redirect href="/welcome" />;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom', 'left', 'right']}>
      <ActionMenu
        visible={menuOpen}
        title="Optionen"
        onClose={() => setMenuOpen(false)}
        actions={[
          ...SCHEME_OPTIONS.map(({ value, icon, label, hint }) => {
            const active = theme.preference === value;
            return {
              // Sichtbar: Symbol und ✓ (ohne Farbe erkennbar); vorgelesen: nur Name und Zustand „ausgewählt“
              label: `${icon} Darstellung: ${label}${active ? ' ✓' : ''}`,
              accessibilityLabel: `Darstellung: ${label}`,
              hint,
              selected: active,
              onPress: () => theme.setPreference(value),
            };
          }),
          debug.enabled
            ? { label: '🐞 Debug-Modus ausschalten', onPress: () => debug.setEnabled(false) }
            : {
                label: '🐞 Debug-Modus einschalten',
                hint: 'Zeigt oben rechts Seite und Modus und nummeriert alle Buttons.',
                onPress: () => debug.setEnabled(true),
              },
        ]}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.text}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
      >
        <View style={styles.topRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Profil bearbeiten" onPress={() => router.push('/profile')} style={styles.profile}>
            <View style={[styles.colorDot, { backgroundColor: profile.vehicle_color }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.profileName}>Hallo {profile.display_name}!</Text>
              <Muted>{profile.vehicle_model || 'Fahrzeug noch nicht angegeben'} · Profil bearbeiten ›</Muted>
            </View>
            <DebugTag label="Profil bearbeiten" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Weitere Optionen"
            onPress={() => setMenuOpen(true)}
            style={({ pressed }) => [styles.menuButton, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.menuIcon}>⋯</Text>
            <DebugTag label="⋯ Weitere Optionen" />
          </Pressable>
        </View>

        <View style={styles.actions}>
          <Button title="Kolonne erstellen" icon="＋" size="large" onPress={() => router.push('/convoy/new')} style={styles.action} />
          <Button title="Beitreten" icon="🔑" size="large" variant="secondary" onPress={() => router.push('/join')} style={styles.action} />
        </View>

        <Heading>Meine Kolonnen</Heading>
        <ErrorText>{error}</ErrorText>
        {convoys === null ? <ActivityIndicator color={colors.text} /> : null}
        {convoys?.length === 0 ? (
          <Card>
            <Muted>Du bist noch in keiner Kolonne. Erstelle eine neue Ausfahrt oder tritt mit einem Code bei.</Muted>
          </Card>
        ) : null}
        {convoys?.map(({ convoy, role, permissions }) => (
          <Pressable
            key={convoy.id}
            accessibilityRole="button"
            accessibilityLabel={`${convoy.name}, ${STATUS_LABEL[convoy.status]}`}
            onPress={() => router.push(`/convoy/${convoy.id}`)}
            style={({ pressed }) => [styles.convoy, pressed && { opacity: 0.8 }]}
          >
            <View style={styles.convoyHeader}>
              <Text style={styles.convoyName}>{convoy.name}</Text>
              <Text style={styles.status}>{STATUS_LABEL[convoy.status]}</Text>
            </View>
            <RoleBadge role={displayRole({ role, permissions })} />
            {convoy.route_distance_m ? <Muted>Hauptroute {formatDistance(convoy.route_distance_m)}</Muted> : null}
            <DebugTag label={`Kolonne „${convoy.name}“`} />
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    loading: { flex: 1, backgroundColor: colors.background },
    topRow: { flexDirection: 'row', gap: spacing.sm },
    menuButton: { width: 56, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 16 },
    menuIcon: { color: colors.text, fontSize: 26, fontFamily: fonts.extrabold },
    content: { padding: spacing.lg, gap: spacing.md },
    profile: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.surface, padding: spacing.lg, borderRadius: 16 },
    colorDot: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: colors.border },
    profileName: { color: colors.text, fontSize: 18, fontFamily: fonts.bold },
    actions: { flexDirection: 'row', gap: spacing.md },
    action: { flex: 1 },
    convoy: { backgroundColor: colors.surface, borderRadius: 16, padding: spacing.lg, gap: spacing.sm },
    convoyHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
    convoyName: { color: colors.text, fontSize: 18, fontFamily: fonts.bold, flex: 1 },
    status: { color: colors.textMuted, fontSize: 14, fontFamily: fonts.semibold },
  });
