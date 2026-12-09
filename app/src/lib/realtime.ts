import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/** Laufende Kanal-Abmeldungen je Topic – überdauern Effekt-Neustarts und Provider-Remounts. */
const pendingRemovals = new Map<string, Promise<unknown>>();

/**
 * Vor dem Abonnieren eines privaten Kanals aufrufen. supabase.channel() liefert einen noch nicht vollständig
 * entfernten Kanal mit gleichem Topic zurück – daher erst auf das Ende des vorherigen Abmeldens warten,
 * Reste entfernen und das aktuelle Token für die Kanalrechte setzen.
 */
export async function prepareTopic(topic: string): Promise<void> {
  await pendingRemovals.get(topic);
  const leftover = supabase.getChannels().find((c) => c.topic === `realtime:${topic}`);
  if (leftover) await supabase.removeChannel(leftover);
  await supabase.realtime.setAuth();
}

/** Kanal abmelden; ein späteres prepareTopic für dasselbe Topic wartet darauf. */
export function releaseChannel(topic: string, channel: RealtimeChannel): void {
  const removal = supabase.removeChannel(channel).catch(() => undefined);
  pendingRemovals.set(topic, removal);
  removal.finally(() => {
    if (pendingRemovals.get(topic) === removal) pendingRemovals.delete(topic);
  });
}
