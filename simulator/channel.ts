// Abonnieren des privaten Kolonnenkanals. Jeder Fehler (auch aus setAuth) landet in der zurückgegebenen Promise.

type SubscribeState = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED' | string;

/** Minimale Schnittstelle von SupabaseClient, damit sich die Funktion ohne Server testen lässt */
export type ChannelClient<C> = {
  realtime: { setAuth: () => Promise<unknown> };
  channel: (topic: string, options: { config: { private: boolean } }) => C;
};
export type SubscribableChannel = { subscribe: (cb: (state: SubscribeState, err?: Error) => void) => unknown };

export async function subscribePrivateChannel<C extends SubscribableChannel>(
  client: ChannelClient<C>,
  topic: string,
  label: string,
  timeoutMs = 15_000,
): Promise<C> {
  await client.realtime.setAuth();
  const channel = client.channel(topic, { config: { private: true } });
  return new Promise<C>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Kanal-Timeout für ${label}`)), timeoutMs);
    channel.subscribe((state, err) => {
      if (state === 'SUBSCRIBED') {
        clearTimeout(timeout);
        resolve(channel);
      } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
        clearTimeout(timeout);
        reject(new Error(`Kanal für ${label}: ${state} ${err?.message ?? ''}`));
      }
    });
  });
}
