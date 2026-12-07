import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { BROADCAST_INTERVAL_MS, ConvoyProvider, useConvoy } from '../useConvoy';

type FakeChannel = {
  topic: string;
  state: 'closed' | 'joined' | 'leaving' | 'removed';
  sent: unknown[];
};

// Verhält sich wie realtime-js: channel() liefert einen vorhandenen Kanal mit gleichem Topic zurück, und
// removeChannel() entfernt ihn erst nach der (verzögerten) Bestätigung durch den Server.
jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  const client = {
    channel(topic: string) {
      const existing = channels.find((c) => c.topic === `realtime:${topic}`);
      if (existing) return existing;
      const ch = {
        topic: `realtime:${topic}`,
        state: 'closed',
        sent: [] as unknown[],
        on: () => ch,
        subscribe(cb: (state: string) => void) {
          if (ch.state !== 'closed') return ch;
          ch.state = 'joined';
          setTimeout(() => cb('SUBSCRIBED'), 0);
          return ch;
        },
        send(message: unknown) {
          if (ch.state === 'joined') ch.sent.push(message);
          return Promise.resolve('ok');
        },
      };
      channels.push(ch as FakeChannel);
      return ch;
    },
    getChannels: () => channels,
    removeChannel(ch: FakeChannel) {
      ch.state = 'leaving';
      return new Promise((resolve) =>
        setTimeout(() => {
          channels.splice(channels.indexOf(ch), 1);
          ch.state = 'removed';
          resolve('ok');
        }, 50),
      );
    },
    realtime: { setAuth: () => Promise.resolve() },
  };
  return { supabase: client, errorMessage: String, isSupabaseConfigured: true, __channels: channels };
});

let mockStatus: 'planned' | 'active' = 'planned';

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async () => ({
    convoy: { id: 'c1', name: 'Test', status: mockStatus, route_geometry: null, created_by: 'me' },
    members: [{ convoy_id: 'c1', user_id: 'me', role: 'owner', profile: null }],
    waypoints: [],
    inviteCode: null,
    lastEvent: null,
    trips: [],
  })),
  fetchPositions: jest.fn(async () => []),
  upsertPosition: jest.fn(async () => undefined),
}));

jest.mock('@/services/locationService', () => ({
  watchOwnPosition: jest.fn(async (onPosition: (p: object) => void) => {
    onPosition({ lat: 50, lng: 7, heading: null, speed: null });
    return { watch: { stop: jest.fn() } };
  }),
}));

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;

let context: ReturnType<typeof useConvoy> | null = null;
function Probe({ onContext }: { onContext: (value: ReturnType<typeof useConvoy>) => void }) {
  const value = useConvoy();
  useEffect(() => {
    onContext(value);
  });
  return <Text>{value.bundle?.convoy.status ?? 'lädt'}</Text>;
}

test('nach dem Fahrtstart wird ein frischer Kanal abonniert und die eigene Position gesendet', async () => {
  await render(
    <ConvoyProvider convoyId="c1" userId="me">
      <Probe
        onContext={(value) => {
          context = value;
        }}
      />
    </ConvoyProvider>,
  );
  await waitFor(() => expect(channels.find((c) => c.state === 'joined')).toBeDefined());
  const lobbyChannel = channels.find((c) => c.state === 'joined');

  mockStatus = 'active';
  await act(async () => {
    await context!.reload();
  });

  await waitFor(
    () => {
      const live = channels.find((c) => c.state === 'joined');
      expect(live).toBeDefined();
      expect(live).not.toBe(lobbyChannel);
      expect(live!.sent.length).toBeGreaterThan(0);
    },
    { timeout: BROADCAST_INTERVAL_MS + 2000 },
  );
});
