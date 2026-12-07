import { useState } from 'react';
import { ColorPicker } from './ColorPicker';
import { Button } from './Button';
import { ErrorText, Muted, TextField } from './ui';
import type { ProfileInput } from '@/lib/session';
import { errorMessage } from '@/lib/supabase';
import { VEHICLE_COLORS } from '@/lib/theme';

/** Profil mit Anzeigename und Fahrzeugangaben (FA-01) */
export function ProfileForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: Partial<ProfileInput>;
  submitLabel: string;
  onSubmit: (input: ProfileInput) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.display_name ?? '');
  const [model, setModel] = useState(initial?.vehicle_model ?? '');
  const [color, setColor] = useState<string>(initial?.vehicle_color ?? VEHICLE_COLORS[0]);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      setNameError('Bitte gib einen Anzeigenamen ein – so erkennen dich die anderen auf der Karte.');
      return;
    }
    setNameError(null);
    setSaving(true);
    try {
      await onSubmit({ display_name: name.trim(), vehicle_model: model.trim() || null, vehicle_color: color });
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <TextField label="Anzeigename *" value={name} onChangeText={setName} maxLength={40} placeholder="z. B. Lea" error={nameError} autoComplete="name" />
      <TextField label="Fahrzeugmodell" value={model ?? ''} onChangeText={setModel} maxLength={60} placeholder="z. B. Golf GTI" />
      <Muted>Fahrzeugfarbe (so erscheinst du auf der Karte)</Muted>
      <ColorPicker value={color} onChange={setColor} />
      <ErrorText>{error}</ErrorText>
      <Button title={submitLabel} onPress={submit} loading={saving} size="large" />
    </>
  );
}
