import { useState } from 'react';
import { errorMessage } from '@/lib/supabase';
import { Button } from './Button';
import { ErrorText, Muted, TextField } from './ui';

/** Zweistufig: E-Mail eingeben → 6-stelligen Code aus der E-Mail eingeben (keine Links, funktioniert in Expo Go). */
export function EmailCodeForm({
  requestLabel,
  onRequestCode,
  onVerifyCode,
  onDone,
}: {
  requestLabel: string;
  /** true = Code wurde verschickt, false = ohne Bestätigung sofort erledigt */
  onRequestCode: (email: string) => Promise<boolean | void>;
  onVerifyCode: (email: string, code: string) => Promise<void>;
  onDone?: () => void;
}) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const request = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Bitte gib eine gültige E-Mail-Adresse ein.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const sent = await onRequestCode(email);
      if (sent === false) onDone?.();
      else setCodeSent(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      await onVerifyCode(email, code);
      onDone?.();
    } catch {
      setError('Der Code stimmt nicht oder ist abgelaufen. Prüfe die E-Mail oder fordere einen neuen Code an.');
    } finally {
      setBusy(false);
    }
  };

  if (!codeSent) {
    return (
      <>
        <TextField
          label="E-Mail-Adresse"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          placeholder="name@beispiel.de"
        />
        <ErrorText>{error}</ErrorText>
        <Button title={requestLabel} variant="secondary" loading={busy} onPress={request} />
      </>
    );
  }

  return (
    <>
      <Muted>Wir haben einen 6-stelligen Code an {email.trim()} geschickt.</Muted>
      <TextField
        label="Code aus der E-Mail"
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        placeholder="123456"
        maxLength={6}
      />
      <ErrorText>{error}</ErrorText>
      <Button title="Bestätigen" loading={busy} disabled={code.length !== 6} onPress={verify} />
      <Button
        title="Andere E-Mail-Adresse"
        variant="ghost"
        size="small"
        onPress={() => {
          setCodeSent(false);
          setCode('');
          setError(null);
        }}
      />
    </>
  );
}
