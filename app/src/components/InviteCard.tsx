import * as Linking from 'expo-linking';
import { Share, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { Button } from './Button';
import { Card, Heading, Muted } from './ui';

/**
 * Einladungslink, der zur laufenden Umgebung passt: in Expo Go exp://…/--/join?code=…,
 * in einer eigenen App-Version convoyconnect://join?code=… – so öffnet auch die normale Handykamera den Beitritt.
 */
export function inviteUrl(code: string): string {
  return Linking.createURL('join', { queryParams: { code } });
}

/** QR-Code, Code und "Teilen" – nur für den Ersteller und Personen mit dem Recht "invite" */
export function InviteCard({ code, convoyName }: { code: string; convoyName: string }) {
  const styles = useStyles(createStyles);
  const share = () =>
    Share.share({ message: `Komm mit zur Ausfahrt „${convoyName}“ in ConvoyConnect! Code: ${code}\n${inviteUrl(code)}` });

  return (
    <Card>
      <Heading>Einladen</Heading>
      <View style={styles.invite}>
        <View style={styles.qr}>
          <QRCode value={inviteUrl(code)} size={150} backgroundColor="#FFFFFF" color="#000000" />
        </View>
        <View style={styles.codeBox}>
          <Muted>Code</Muted>
          <Text selectable style={styles.code} accessibilityLabel={`Einladungscode ${code.split('').join(' ')}`}>
            {code}
          </Text>
          <Button title="Teilen" icon="📤" variant="secondary" onPress={share} />
        </View>
      </View>
    </Card>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    invite: { flexDirection: 'row', gap: spacing.lg, alignItems: 'center' },
    qr: { padding: spacing.sm, backgroundColor: '#FFFFFF', borderRadius: 12 },
    codeBox: { flex: 1, gap: spacing.sm },
    code: { color: colors.text, fontSize: 30, fontFamily: fonts.extrabold, letterSpacing: 4 },
  });
