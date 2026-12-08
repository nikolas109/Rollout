// QA-Befunde (niedrig): Löschen auf dem zweiten Gerät des Erstellers, member_unbanned ohne Namen,
// zwei gleichzeitig gemountete ConvoyProvider teilen den persönlichen Kanal "user:<id>".
// Echter exitNoticeService und echtes lib/realtime gegen einen Supabase-Fake, der wie supabase-js zu einem Topic
// denselben Kanal zurückgibt, solange er nicht vollständig entfernt ist.
import { act, render, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Alert, Text } from 'react-native';
import { ExitWatcher } from '@/components/ExitWatcher';
import type { ConvoyEvent } from '@/lib/types';
import { bannerForEvent, ConvoyProvider, useConvoy, useConvoyExit } from '../useConvoy';

jest.mock('expo-router', () => ({ router: { dismissTo: jest.fn() } }));

type Handler = { type: string; filter: { event?: string; table?: string }; cb: (payload: unknown) => void };
type FakeChannel = { topic: string; removed: boolean; handlers: Handler[] };

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  const client = {
    channel(topic: string) {
      const existing = channels.find((c) => c.topic === `realtime:${topic}`);
      if (existing) return existing;
      const ch = {
        topic: `realtime:${topic}`,
        removed: false,
        handlers: [] as Handler[],
        on(type: string, filter: Handler['filter'], cb: (payload: unknown) => void) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb?: (state: string) => void) {
          setTimeout(() => cb?.('SUBSCRIBED'), 0);
          return ch;
        },
        send: () => Promise.resolve('ok'),
      };
      channels.push(ch);
      return ch;
    },
    getChannels: () => channels,
    removeChannel(ch: FakeChannel) {
      return new Promise((resolve) =>
        setTimeout(() => {
          const i = channels.indexOf(ch);
          if (i >= 0) channels.splice(i, 1);
          ch.removed = true;
          resolve('ok');
        }, 5),
      );
    },
    realtime: { setAuth: () => Promise.resolve() },
  };
  return { supabase: client, errorMessage: String, isSupabaseConfigured: true, __channels: channels };
});

type Ban = { user_id: string; display_name: string; banned_at: string };
let mockBans: Record<string, Ban[]> = {};
let mockGone = new Set<string>();

const bundleOf = (id: string, role: 'owner' | 'member') =>
  mockGone.has(id)
    ? null
    : {
        convoy: { id, name: `Kolonne ${id}`, status: 'planned', route_geometry: null, created_by: role === 'owner' ? 'me' : 'boss' },
        members: [{ convoy_id: id, user_id: 'me', role, sharing_paused: false, profile: null }],
        permissions: {},
        waypoints: [],
        inviteCode: null,
        lastEvent: null,
        trips: [],
        bans: mockBans[id] ?? [],
      };

let mockRole: 'owner' | 'member' = 'member';
jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async (id: string) => bundleOf(id, mockRole)),
  fetchPositions: jest.fn(async () => []),
  upsertPosition: jest.fn(async () => undefined),
}));
jest.mock('@/services/locationService', () => ({
  watchOwnPosition: jest.fn(async () => ({ problem: 'unavailable' })),
  hasLocationPermission: jest.fn(async () => false),
}));

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;
const flush = () => new Promise((r) => setTimeout(r, 20));

/** Server sendet einen persönlichen Hinweis an alle aktiven Kanäle "user:me" */
async function sendExit(convoyId: string, reason: string) {
  await act(async () => {
    for (const ch of channels.filter((c) => c.topic === 'realtime:user:me' && !c.removed)) {
      for (const h of ch.handlers) {
        if (h.type === 'broadcast' && h.filter.event === 'convoy_exit') h.cb({ payload: { convoy_id: convoyId, reason } });
      }
    }
  });
}

/** Neues convoy_events-Insert im Kanal der Kolonne */
async function insertEvent(convoyId: string, event: Partial<ConvoyEvent>) {
  await act(async () => {
    const ch = channels.find((c) => c.topic === `realtime:convoy:${convoyId}` && !c.removed)!;
    for (const h of ch.handlers) {
      if (h.type === 'postgres_changes' && h.filter.table === 'convoy_events') h.cb({ new: { convoy_id: convoyId, ...event } });
    }
  });
}

type Snapshot = { convoy: ReturnType<typeof useConvoy>; exit: ReturnType<typeof useConvoyExit> };

function Probe({ onContext }: { onContext: (value: Snapshot) => void }) {
  const convoy = useConvoy();
  const exit = useConvoyExit();
  useEffect(() => {
    onContext({ convoy, exit });
  });
  return <Text>{convoy.bundle?.convoy.name ?? 'lädt'}</Text>;
}

function Convoy({ id, onContext }: { id: string; onContext: (value: Snapshot) => void }) {
  return (
    <ConvoyProvider convoyId={id} userId="me">
      <ExitWatcher userId="me" />
      <Probe onContext={onContext} />
    </ConvoyProvider>
  );
}

let alertSpy: jest.SpyInstance;

beforeEach(() => {
  mockBans = {};
  mockGone = new Set();
  mockRole = 'member';
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  (router.dismissTo as jest.Mock).mockClear();
});

afterEach(() => alertSpy.mockRestore());

describe('Befund 3: zwei gleichzeitig gemountete ConvoyProvider', () => {
  test('Kolonne B öffnen, während A gemountet bleibt: beide erhalten ihre Hinweise über einen geteilten Kanal', async () => {
    let a: Snapshot | null = null;
    let b: Snapshot | null = null;
    const view = await render(<Convoy id="A" onContext={(v) => (a = v)} />);
    await waitFor(() => expect(a!.convoy.bundle).not.toBeNull());
    await act(flush);

    // Einladungslink aus Kolonne A heraus: B liegt zusätzlich im Stack, A bleibt gemountet
    await view.rerender(
      <>
        <Convoy id="A" onContext={(v) => (a = v)} />
        <Convoy id="B" onContext={(v) => (b = v)} />
      </>,
    );
    await waitFor(() => expect(b!.convoy.bundle).not.toBeNull());
    await act(flush);
    expect(channels.filter((c) => c.topic === 'realtime:user:me')).toHaveLength(1);

    await sendExit('A', 'removed');
    expect(a!.exit.exitReason).toBe('removed');
    expect(b!.exit.exitReason).toBeNull();

    await sendExit('B', 'deleted');
    expect(b!.exit.exitReason).toBe('deleted');
    expect(a!.exit.exitReason).toBe('removed');
    await view.unmount();
  });

  test('Schließt eine der beiden Kolonnen, bleibt der Kanal für die andere bestehen; mit der letzten wird er abgemeldet', async () => {
    let a: Snapshot | null = null;
    const view = await render(
      <>
        <Convoy id="A" onContext={(v) => (a = v)} />
        <Convoy id="B" onContext={() => undefined} />
      </>,
    );
    await waitFor(() => expect(a!.convoy.bundle).not.toBeNull());
    await act(flush);

    await view.rerender(<Convoy id="A" onContext={(v) => (a = v)} />);
    await act(flush);
    const personal = channels.filter((c) => c.topic === 'realtime:user:me');
    expect(personal).toHaveLength(1);
    expect(personal[0].removed).toBe(false);
    await sendExit('A', 'left');
    expect(a!.exit.exitReason).toBe('left');

    await view.unmount();
    await act(flush);
    expect(personal[0].removed).toBe(true);
    expect(channels.filter((c) => c.topic === 'realtime:user:me')).toHaveLength(0);
  });

  test('erneutes Öffnen nach dem Abmelden des letzten Listeners abonniert den Kanal neu', async () => {
    let a: Snapshot | null = null;
    const first = await render(<Convoy id="A" onContext={(v) => (a = v)} />);
    await waitFor(() => expect(a!.convoy.bundle).not.toBeNull());
    await first.unmount();

    a = null;
    const second = await render(<Convoy id="A" onContext={(v) => (a = v)} />);
    await waitFor(() => expect(a!.convoy.bundle).not.toBeNull());
    await act(flush);
    expect(channels.filter((c) => c.topic === 'realtime:user:me' && !c.removed)).toHaveLength(1);
    await sendExit('A', 'removed');
    expect(a!.exit.exitReason).toBe('removed');
    await second.unmount();
  });
});

describe('Befund 1: Ersteller löscht auf Gerät A, Gerät B ist offen', () => {
  test('Gerät A (expectExit): eigener Hinweis "deleted" vom Server erzeugt keinen zweiten Hinweis', async () => {
    mockRole = 'owner';
    let a: Snapshot | null = null;
    const view = await render(<Convoy id="K" onContext={(v) => (a = v)} />);
    await waitFor(() => expect(a!.convoy.bundle).not.toBeNull());
    await act(flush);

    a!.convoy.expectExit();
    mockGone.add('K');
    await sendExit('K', 'deleted');
    await act(async () => {
      await a!.convoy.reload();
    });
    expect(a!.exit.exitReason).toBeNull();
    expect(alertSpy).not.toHaveBeenCalled();
    await view.unmount();
  });

  test('Gerät B: Hinweis "Kolonne gelöscht" statt "nicht verfügbar", auch wenn danach das Neuladen nichts mehr findet', async () => {
    mockRole = 'owner';
    let b: Snapshot | null = null;
    const view = await render(<Convoy id="K" onContext={(v) => (b = v)} />);
    await waitFor(() => expect(b!.convoy.bundle).not.toBeNull());
    await act(flush);

    mockGone.add('K');
    await sendExit('K', 'deleted');
    await act(async () => {
      await b!.convoy.reload();
    });
    expect(b!.exit.exitReason).toBe('deleted');
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toBe('Kolonne gelöscht');
    expect(alertSpy.mock.calls[0][1]).toMatch(/„Kolonne K“ wurde vom Ersteller gelöscht/);
    await view.unmount();
  });
});

describe('Befund 2: member_unbanned ohne Namen im Event', () => {
  const unbanned = (createdBy: string): ConvoyEvent => ({
    id: 'e1',
    convoy_id: 'c1',
    created_by: createdBy,
    type: 'member_unbanned',
    payload: { user_id: 'ben' },
    created_at: new Date().toISOString(),
  });

  test('Name kommt aus der Sperrliste des Erstellers; ohne bekannten Namen neutraler Text; andere Mitglieder kein Banner', () => {
    expect(bannerForEvent(unbanned('me'), 'me', (id) => (id === 'ben' ? 'Ben' : undefined))).toEqual({
      text: 'Sperre für Ben aufgehoben. Ben kann wieder beitreten.',
      tone: 'success',
    });
    expect(bannerForEvent(unbanned('me'), 'me')).toEqual({ text: 'Sperre aufgehoben. Die Person kann wieder beitreten.', tone: 'success' });
    expect(bannerForEvent(unbanned('boss'), 'me', () => 'Ben')).toBeNull();
  });

  test('Provider: Banner nennt den Namen aus dem vorherigen Stand der Sperrliste, auch wenn sie inzwischen neu geladen wurde', async () => {
    mockRole = 'owner';
    mockBans = { S: [{ user_id: 'ben', display_name: 'Ben', banned_at: '2026-12-08T10:00:00Z' }] };
    let s: Snapshot | null = null;
    const view = await render(<Convoy id="S" onContext={(v) => (s = v)} />);
    await waitFor(() => expect(s!.convoy.bundle?.bans).toHaveLength(1));
    await act(flush);

    // Sperre aufgehoben; die Sperrliste ist schon neu geladen, bevor das Event eintrifft
    mockBans = {};
    await act(async () => {
      await s!.convoy.reload();
    });
    expect(s!.convoy.bundle?.bans).toEqual([]);

    await insertEvent('S', { id: 'e1', created_by: 'me', type: 'member_unbanned', payload: { user_id: 'ben' } });
    expect(s!.convoy.banner?.text).toBe('Sperre für Ben aufgehoben. Ben kann wieder beitreten.');
    await view.unmount();
  });
});
