import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase, isSupabaseConfigured } from './supabase';
import type { Profile } from './types';

export type ProfileInput = Pick<Profile, 'display_name' | 'vehicle_model' | 'vehicle_color'>;

type SessionContextValue = {
  loading: boolean;
  session: Session | null;
  userId: string | null;
  profile: Profile | null;
  /** FA-01: anonyme Anmeldung + Profil mit Anzeigename und Fahrzeug */
  signInWithProfile: (input: ProfileInput) => Promise<void>;
  saveProfile: (input: ProfileInput) => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  const loadProfile = useCallback(async (userId: string | undefined) => {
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
    setProfile(data ?? null);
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
      if (!next) setProfile(null);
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

  const value = useMemo<SessionContextValue>(
    () => ({
      loading,
      session,
      userId: session?.user.id ?? null,
      profile,
      signInWithProfile,
      saveProfile,
      signOut,
    }),
    [loading, session, profile, signInWithProfile, saveProfile, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession muss innerhalb von <SessionProvider> verwendet werden.');
  return value;
}
