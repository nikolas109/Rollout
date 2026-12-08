import { CameraView, useCameraPermissions } from 'expo-camera';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Muted, Screen, TextField } from '@/components/ui';
import { isPlausibleInviteCode, normalizeInviteCode, parseInvitePayload } from '@/domain/invite';
import { useSession } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { spacing } from '@/lib/theme';
import { useStyles, type StyleTokens } from '@/lib/themeContext';
import { convoyApi } from '@/services/convoyService';

/** Beitreten per Code oder QR-Code (FA-03, US-MI-01); auch per Link convoyconnect://join?code=… */
export default function JoinScreen() {
  const { session, profile } = useSession();
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(() => normalizeInviteCode(params.code ?? ''));
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scannedRef = useRef(false);
  const styles = useStyles(createStyles);

  const join = useCallback(async (raw: string) => {
    const normalized = normalizeInviteCode(raw);
    if (!isPlausibleInviteCode(normalized)) {
      setError('Der Code besteht aus mindestens 6 Buchstaben/Ziffern, z. B. K7X2QP.');
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const convoyId = await convoyApi.join(normalized);
      router.replace(`/convoy/${convoyId}`);
    } catch (e) {
      setError(errorMessage(e));
      scannedRef.current = false;
    } finally {
      setJoining(false);
    }
  }, []);

  if (!session || !profile) return <Redirect href="/welcome" />;

  const startScan = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setError('Ohne Kamerafreigabe kannst du den Code auch einfach eintippen.');
        return;
      }
    }
    scannedRef.current = false;
    setScanning(true);
  };

  if (scanning) {
    return (
      <View style={styles.scanner}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (scannedRef.current) return;
            const scanned = parseInvitePayload(data);
            if (!scanned) return;
            scannedRef.current = true;
            setScanning(false);
            setCode(scanned);
            join(scanned);
          }}
        />
        <View style={styles.scanOverlay}>
          <Text style={styles.scanText}>QR-Code der Kolonne in den Rahmen halten</Text>
          <View style={styles.frame} />
          <Button title="Abbrechen" variant="secondary" onPress={() => setScanning(false)} />
        </View>
      </View>
    );
  }

  return (
    <Screen>
      <Muted>
        {params.code
          ? 'Code aus der Einladung übernommen – tippe auf „Beitreten“.'
          : 'Den Code bekommst du vom Ersteller oder einer berechtigten Person der Kolonne.'}
      </Muted>
      <TextField
        label="Einladungscode"
        value={code}
        onChangeText={(text) => setCode(normalizeInviteCode(text))}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={12}
        placeholder="K7X2QP"
        error={error}
        returnKeyType="go"
        onSubmitEditing={() => join(code)}
        style={styles.codeInput}
      />
      <Button title="Beitreten" size="large" loading={joining} onPress={() => join(code)} />
      <Button title="QR-Code scannen" icon="📷" variant="secondary" onPress={startScan} />
    </Screen>
  );
}

const createStyles = ({ colors, fonts }: StyleTokens) =>
  StyleSheet.create({
    codeInput: {
      fontSize: 28,
      letterSpacing: 6,
      fontFamily: fonts.extrabold,
      textAlign: 'center',
      minHeight: 64,
      backgroundColor: colors.surface,
      color: colors.text,
      borderRadius: 12,
    },
    scanner: { flex: 1, backgroundColor: '#000' },
    scanOverlay: { flex: 1, justifyContent: 'space-between', alignItems: 'center', padding: spacing.xl },
    scanText: { color: '#FFF', fontSize: 18, fontFamily: fonts.bold, textAlign: 'center', marginTop: spacing.xl },
    frame: { width: 240, height: 240, borderWidth: 4, borderColor: '#FFF', borderRadius: 24 },
  });
