import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { bannerForEvent, BROADCAST_INTERVAL_MS, ConvoyProvider, useConvoy } from '../useConvoy';
import type { ConvoyEvent } from '@/lib/types';

type FakeChannel = {
  topic: string;
  state: 'closed' | 'joined' | 'leaving' | 'removed';
  sent: unknown[];
  handlers: { type: string; filter: { event?: string; table?: string }; cb: (payload: unknown) => void }[];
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
        handlers: [] as FakeChannel['handlers'],
        on(type: string, filter: FakeChannel['handlers'][number]['filter'], cb: (payload: unknown) => void) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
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
// Eigene Rolle und Einzelrechte im geladenen Bundle (Berechtigungen)
let mockMyRole: 'owner' | 'member' = 'owner';
let mockPermissions: Record<string, string[]> = {};

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async () => ({
    convoy: { id: 'c1', name: 'Test', status: mockStatus, route_geometry: null, created_by: 'me' },
    members: [
      { convoy_id: 'c1', user_id: 'me', role: mockMyRole, profile: null },
      { convoy_id: 'c1', user_id: 'boss', role: mockMyRole === 'owner' ? 'member' : 'owner', profile: null },
    ],
    permissions: mockPermissions,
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

describe('Berechtigungen', () => {
  const fetchConvoyBundle = jest.requireMock('@/services/convoyService').fetchConvoyBundle as jest.Mock;
  const event = (payload: Record<string, unknown>, type: ConvoyEvent['type'] = 'permission_changed'): ConvoyEvent => ({
    id: `e${Math.random()}`,
    convoy_id: 'c2',
    created_by: 'boss',
    type,
    payload,
    created_at: new Date().toISOString(),
  });

  beforeEach(() => {
    mockStatus = 'planned';
    mockMyRole = 'member';
    mockPermissions = { me: ['invite', 'editRoute'] };
  });

  async function renderProvider() {
    let latest: ReturnType<typeof useConvoy> | null = null;
    await render(
      <ConvoyProvider convoyId="c2" userId="me">
        <Probe
          onContext={(value) => {
            latest = value;
          }}
        />
      </ConvoyProvider>,
    );
    await waitFor(() => expect(channels.find((c) => c.topic === 'realtime:convoy:c2' && c.state === 'joined')).toBeDefined());
    return () => latest!;
  }

  /** Simuliert ein Realtime-INSERT in convoy_events */
  const emitEvent = async (row: ConvoyEvent) => {
    const channel = channels.find((c) => c.topic === 'realtime:convoy:c2' && c.state === 'joined')!;
    const handler = channel.handlers.find((h) => h.filter.table === 'convoy_events' && h.filter.event === 'INSERT')!;
    await act(async () => handler.cb({ new: row }));
  };

  test('liefert myPermissions, myContext und permissionsOf aus dem Bundle', async () => {
    const current = await renderProvider();
    await waitFor(() => expect(current().bundle).not.toBeNull());
    expect(current().myRole).toBe('member');
    expect(current().myPermissions).toEqual(['invite', 'editRoute']);
    expect(current().myContext).toEqual({ role: 'member', permissions: ['invite', 'editRoute'] });
    expect(current().permissionsOf('boss')).toEqual([]);
  });

  test('permission_changed lädt das Bundle neu; Rechte und Banner folgen nur für die betroffene Person', async () => {
    const current = await renderProvider();
    await waitFor(() => expect(current().myPermissions).toEqual(['invite', 'editRoute']));

    // Änderung bei einer anderen Person: Neuladen, aber kein Banner
    const callsBefore = fetchConvoyBundle.mock.calls.length;
    await emitEvent(event({ user_id: 'someone', permission: 'invite', granted: true, remaining: 1 }));
    expect(current().banner).toBeNull();
    await waitFor(() => expect(fetchConvoyBundle.mock.calls.length).toBeGreaterThan(callsBefore));

    // Letztes Recht entzogen: Banner für mich, nach dem Neuladen keine Rechte mehr
    mockPermissions = {};
    await emitEvent(event({ user_id: 'me', permission: 'invite', granted: false, remaining: 0 }));
    expect(current().banner?.text).toBe('Du hast keine Moderationsrechte mehr.');
    await waitFor(() => expect(current().myPermissions).toEqual([]));
    expect(current().myContext.permissions).toEqual([]);
  });
});

describe('bannerForEvent: permission_changed', () => {
  const event = (payload: Record<string, unknown>): ConvoyEvent => ({
    id: 'e1',
    convoy_id: 'c1',
    created_by: 'boss',
    type: 'permission_changed',
    payload,
    created_at: '2026-12-08T12:00:00Z',
  });

  test('nur für die betroffene Person', () => {
    expect(bannerForEvent(event({ user_id: 'other', granted: true, remaining: 1 }), 'me')).toBeNull();
  });

  test('Erteilung: Erfolg', () => {
    expect(bannerForEvent(event({ user_id: 'me', granted: true, remaining: 1 }), 'me')).toEqual({
      text: '🛡️ Deine Berechtigungen wurden geändert.',
      tone: 'success',
    });
  });

  test('Entzug mit verbleibenden Rechten: Info', () => {
    expect(bannerForEvent(event({ user_id: 'me', granted: false, remaining: 2 }), 'me')).toEqual({
      text: '🛡️ Deine Berechtigungen wurden geändert.',
      tone: 'info',
    });
  });

  test('letztes Recht entzogen', () => {
    expect(bannerForEvent(event({ user_id: 'me', granted: false, remaining: 0 }), 'me')).toEqual({
      text: 'Du hast keine Moderationsrechte mehr.',
      tone: 'info',
    });
  });
});
