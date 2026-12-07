import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase, isSupabaseConfigured } from './supabase';
import type { Profile } from './types';

export type ProfileInput = Pick<Profile, 'display_name' | 'vehicle_model' | 'vehicle_color'>;

type SessionContextValue = {
  loading: boolean;
  session: Session | null;
  userId: string | null;
  profile: Profile | null;
  /** E-Mail-Adresse eines gesicherten Kontos; null bei anonymen Konten */
  email: string | null;
  isAnonymous: boolean;
  /** FA-01: anonyme Anmeldung + Profil mit Anzeigename und Fahrzeug */
  signInWithProfile: (input: ProfileInput) => Promise<void>;
  saveProfile: (input: ProfileInput) => Promise<void>;
  /** Konto sichern: E-Mail an das anonyme Konto hängen. true = Code wurde per E-Mail verschickt */
  requestAccountEmail: (email: string) => Promise<boolean>;
  confirmAccountEmail: (email: string, code: string) => Promise<void>;
  /** Anmeldung eines gesicherten Kontos auf einem anderen Gerät per E-Mail-Code */
  requestLoginCode: (email: string) => Promise<void>;
  confirmLoginCode: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const loadedUserRef = useRef<string | null>(null);

  const loadProfile = useCallback(async (userId: string | undefined) => {
    loadedUserRef.current = userId ?? null;
    if (!userId) {
      setProfile(null);
      return;
    }
    const { data, error } = await supabase
      .from('profiles')
      .select('id, display_name, vehicle_model, vehicle_color')
      .eq('id', userId)
      .maybeSingle();
    if (error) console.warn('Profil konnte nicht geladen werden', error.message);
    // Ein inzwischen gespeichertes Profil (z. B. direkt nach der Anmeldung) nicht mit "leer" überschreiben
    setProfile((prev) => data ?? (prev?.id === userId ? prev : null));
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadProfile(data.session?.user.id);
      if (active) setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (!next) {
        loadedUserRef.current = null;
        setProfile(null);
      } else if (next.user.id !== loadedUserRef.current) {
        // Anmeldung als andere Person (z. B. per E-Mail-Code): deren Profil laden.
        // Supabase-Aufrufe nicht direkt im Callback ausführen (sonst Deadlock im Auth-Client).
        const id = next.user.id;
        setTimeout(() => loadProfile(id), 0);
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const saveProfile = useCallback(async (input: ProfileInput) => {
    const { data: userData } = await supabase.auth.getUser();
    const id = userData.user?.id;
    if (!id) throw new Error('Nicht angemeldet.');
    const row = {
      id,
      display_name: input.display_name.trim(),
      vehicle_model: input.vehicle_model?.trim() || null,
      vehicle_color: input.vehicle_color,
    };
    const { data, error } = await supabase
      .from('profiles')
      .upsert(row)
      .select('id, display_name, vehicle_model, vehicle_color')
      .single();
    if (error) throw error;
    setProfile(data);
  }, []);

  const signInWithProfile = useCallback(
    async (input: ProfileInput) => {
      const { data: existing } = await supabase.auth.getSession();
      if (!existing.session) {
        const { error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
      }
      await saveProfile(input);
    },
    [saveProfile],
  );

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
  }, []);

  const requestAccountEmail = useCallback(async (email: string) => {
    const { data, error } = await supabase.auth.updateUser({ email: normalizeEmail(email) });
    if (error) throw error;
    // Ohne E-Mail-Bestätigung im Projekt ist die Adresse sofort gespeichert
    return data.user.email !== normalizeEmail(email);
  }, []);

  const confirmAccountEmail = useCallback(async (email: string, code: string) => {
    const { data, error } = await supabase.auth.verifyOtp({ email: normalizeEmail(email), token: code.trim(), type: 'email_change' });
    if (error) throw error;
    if (data.session) setSession(data.session);
  }, []);

  const requestLoginCode = useCallback(async (email: string) => {
    // Nur bestehende, gesicherte Konten – keine neuen Konten per E-Mail
    const { error } = await supabase.auth.signInWithOtp({ email: normalizeEmail(email), options: { shouldCreateUser: false } });
    if (error) throw error;
  }, []);

  const confirmLoginCode = useCallback(async (email: string, code: string) => {
    const { error } = await supabase.auth.verifyOtp({ email: normalizeEmail(email), token: code.trim(), type: 'email' });
    if (error) throw error;
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      loading,
      session,
      userId: session?.user.id ?? null,
      profile,
      email: session?.user.is_anonymous ? null : (session?.user.email ?? null),
      isAnonymous: session?.user.is_anonymous ?? true,
      signInWithProfile,
      saveProfile,
      requestAccountEmail,
      confirmAccountEmail,
      requestLoginCode,
      confirmLoginCode,
      signOut,
    }),
    [loading, session, profile, signInWithProfile, saveProfile, requestAccountEmail, confirmAccountEmail, requestLoginCode, confirmLoginCode, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession muss innerhalb von <SessionProvider> verwendet werden.');
  return value;
}
