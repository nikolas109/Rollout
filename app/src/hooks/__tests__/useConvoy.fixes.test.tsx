// QA-Befunde im ConvoyProvider: N-3 (Reihenfolge beim Neuladen), B-3 (Kolonne beim Neuladen weg),
// B-7 (kein ungefiltertes DELETE-Abo), B-8 (Standortfreigabe nach Erlauben in den Einstellungen), D1 (Banner)
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { bannerForEvent, ConvoyProvider, useConvoy, useConvoyExit } from '../useConvoy';
import type { ConvoyEvent } from '@/lib/types';

type Handler = { type: string; filter: { event?: string; table?: string; filter?: string }; cb: (payload: unknown) => void };
type FakeChannel = {
  topic: string;
  state: 'closed' | 'joined' | 'leaving' | 'removed';
  handlers: Handler[];
  subscribeCb?: (state: string) => void;
};

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  const client = {
    channel(topic: string) {
      const existing = channels.find((c) => c.topic === `realtime:${topic}`);
      if (existing) return existing;
      const ch = {
        topic: `realtime:${topic}`,
        state: 'closed',
        handlers: [] as Handler[],
        subscribeCb: undefined as FakeChannel['subscribeCb'],
        on(type: string, filter: Handler['filter'], cb: (payload: unknown) => void) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb: (state: string) => void) {
          if (ch.state !== 'closed') return ch;
          ch.state = 'joined';
          ch.subscribeCb = cb;
          setTimeout(() => cb('SUBSCRIBED'), 0);
          return ch;
        },
        send: () => Promise.resolve('ok'),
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
        }, 10),
      );
    },
    realtime: { setAuth: () => Promise.resolve() },
  };
  return { supabase: client, errorMessage: String, isSupabaseConfigured: true, __channels: channels };
});

let mockStatus: 'planned' | 'active' = 'planned';
let mockName = 'Test';

const bundleOf = (name: string) => ({
  convoy: { id: 'c1', name, status: mockStatus, route_geometry: null, created_by: 'boss' },
  members: [
    { convoy_id: 'c1', user_id: 'me', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'boss', role: 'owner', sharing_paused: false, profile: null },
  ],
  permissions: {},
  waypoints: [],
  inviteCode: null,
  lastEvent: null,
  trips: [],
  bans: [],
});

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async () => bundleOf(mockName)),
  fetchPositions: jest.fn(async () => []),
  upsertPosition: jest.fn(async () => undefined),
}));

jest.mock('@/services/locationService', () => ({
  watchOwnPosition: jest.fn(async (onPosition: (p: object) => void) => {
    onPosition({ lat: 50, lng: 7, heading: null, speed: null });
    return { watch: { stop: jest.fn() } };
  }),
  hasLocationPermission: jest.fn(async () => true),
}));

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;
const fetchConvoyBundle = jest.requireMock('@/services/convoyService').fetchConvoyBundle as jest.Mock;
const location = jest.requireMock('@/services/locationService') as { watchOwnPosition: jest.Mock; hasLocationPermission: jest.Mock };

type Snapshot = { convoy: ReturnType<typeof useConvoy>; exit: ReturnType<typeof useConvoyExit> };

function Probe({ onContext }: { onContext: (value: Snapshot) => void }) {
  const convoy = useConvoy();
  const exit = useConvoyExit();
  useEffect(() => {
    onContext({ convoy, exit });
  });
  return <Text>{convoy.bundle?.convoy.name ?? 'lädt'}</Text>;
}

async function renderProvider(convoyId: string) {
  let latest: Snapshot | null = null;
  const view = await render(
    <ConvoyProvider convoyId={convoyId} userId="me">
      <Probe
        onContext={(value) => {
          latest = value;
        }}
      />
    </ConvoyProvider>,
  );
  await waitFor(() => expect(channels.find((c) => c.topic === `realtime:convoy:${convoyId}` && c.state === 'joined')).toBeDefined());
  await waitFor(() => expect(latest!.convoy.bundle).not.toBeNull());
  return { current: () => latest!, view };
}

const joined = (convoyId: string) => channels.find((c) => c.topic === `realtime:convoy:${convoyId}` && c.state === 'joined')!;

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  mockStatus = 'planned';
  mockName = 'Test';
  fetchConvoyBundle.mockImplementation(async () => bundleOf(mockName));
});

describe('N-3: Neuladen mit Reihenfolge-Schutz', () => {
  test('eine ältere, später eintreffende Antwort überschreibt die neuere nicht', async () => {
    const { current } = await renderProvider('n3');
    const older = deferred<unknown>();
    const newer = deferred<unknown>();
    fetchConvoyBundle.mockImplementationOnce(() => older.promise).mockImplementationOnce(() => newer.promise);

    let first: Promise<boolean | void> | undefined;
    let second: Promise<boolean | void> | undefined;
    await act(async () => {
      first = current().convoy.reload();
      second = current().convoy.reload();
    });
    await act(async () => {
      newer.resolve(bundleOf('neu'));
      await second;
    });
    expect(current().convoy.bundle?.convoy.name).toBe('neu');
    await act(async () => {
      older.resolve(bundleOf('alt'));
      await first;
    });
    expect(current().convoy.bundle?.convoy.name).toBe('neu');
    // Beide Aufrufe melden: angezeigt wird ein Stand, der nach ihrem Start geladen wurde
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
  });

  test('reload meldet Erfolg (true) bzw. Fehler (false)', async () => {
    const { current } = await renderProvider('n3b');
    await act(async () => {
      await expect(current().convoy.reload()).resolves.toBe(true);
    });
    fetchConvoyBundle.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await expect(current().convoy.reload()).resolves.toBe(false);
    });
  });
});

describe('B-3: Kolonne beim Neuladen nicht mehr sichtbar', () => {
  test('nach einem geladenen Bundle: Austritt "unavailable", letzter Stand bleibt für den Hinweis', async () => {
    const { current } = await renderProvider('b3');
    expect(current().exit.exitReason).toBeNull();
    fetchConvoyBundle.mockResolvedValueOnce(null);
    await act(async () => {
      await expect(current().convoy.reload()).resolves.toBe(false);
    });
    expect(current().exit.exitReason).toBe('unavailable');
    expect(current().convoy.removed).toBe(true);
    expect(current().convoy.bundle?.convoy.name).toBe('Test');
  });

  test('eigenes Verlassen (expectExit) löst keinen Hinweis aus; expectExit(false) wieder schon', async () => {
    const { current } = await renderProvider('b3b');
    current().convoy.expectExit();
    fetchConvoyBundle.mockResolvedValueOnce(null);
    await act(async () => {
      await current().convoy.reload();
    });
    expect(current().exit.exitReason).toBeNull();

    // B-4: Verlassen gescheitert → Hinweise gelten wieder
    current().convoy.expectExit(false);
    await act(async () => current().exit.reportExit('removed'));
    expect(current().exit.exitReason).toBe('removed');
  });

  test('ohne je geladenes Bundle bleibt es bei der Fehlermeldung (kein Austritt)', async () => {
    fetchConvoyBundle.mockResolvedValueOnce(null);
    let latest: Snapshot | null = null;
    await render(
      <ConvoyProvider convoyId="b3c" userId="me">
        <Probe onContext={(v) => (latest = v)} />
      </ConvoyProvider>,
    );
    await waitFor(() => expect(latest!.convoy.loading).toBe(false));
    expect(latest!.convoy.error).toMatch(/kein Mitglied/);
    expect(latest!.exit.exitReason).toBeNull();
  });

  test('lehnt der Server den Kanal ab (CHANNEL_ERROR, z. B. nicht mehr Mitglied), wird neu geladen', async () => {
    const { current } = await renderProvider('b3d');
    const calls = fetchConvoyBundle.mock.calls.length;
    fetchConvoyBundle.mockResolvedValue(null);
    await act(async () => joined('b3d').subscribeCb!('CHANNEL_ERROR'));
    await waitFor(() => expect(fetchConvoyBundle.mock.calls.length).toBeGreaterThan(calls));
    await waitFor(() => expect(current().exit.exitReason).toBe('unavailable'));
  });

  test('der erste gemeldete Grund bleibt bestehen', async () => {
    const { current } = await renderProvider('b3e');
    await act(async () => current().exit.reportExit('deleted'));
    await act(async () => current().exit.reportExit('removed'));
    expect(current().exit.exitReason).toBe('deleted');
  });
});

describe('B-7: kein ungefiltertes Abo auf Austritte', () => {
  test('alle Postgres-Changes-Abos sind auf die eigene Kolonne gefiltert, kein DELETE auf convoy_members', async () => {
    await renderProvider('b7');
    const changes = joined('b7').handlers.filter((h) => h.type === 'postgres_changes');
    expect(changes.length).toBeGreaterThan(0);
    for (const h of changes) expect(h.filter.filter).toMatch(/=eq\.b7$/);
    expect(changes.some((h) => h.filter.table === 'convoy_members' && h.filter.event === 'DELETE')).toBe(false);
  });

  test('member_left über convoy_events entfernt die Live-Position der Person', async () => {
    mockStatus = 'active';
    const { current } = await renderProvider('b7b');
    const channel = joined('b7b');
    const pos = channel.handlers.find((h) => h.type === 'broadcast')!;
    await act(async () => pos.cb({ payload: { user_id: 'boss', lat: 50.1, lng: 7.1 } }));
    expect(current().convoy.positions.boss).toBeDefined();

    const events = channel.handlers.find((h) => h.filter.table === 'convoy_events')!;
    const event: ConvoyEvent = {
      id: 'e1',
      convoy_id: 'b7b',
      created_by: 'boss',
      type: 'member_left',
      payload: { user_id: 'boss', display_name: 'Boss' },
      created_at: new Date().toISOString(),
    };
    await act(async () => events.cb({ new: event }));
    expect(current().convoy.positions.boss).toBeUndefined();
  });
});

describe('B-8: Standortfreigabe nach Erlauben in den Systemeinstellungen', () => {
  let appStateListeners: ((state: AppStateStatus) => void)[] = [];
  let removeSpy: jest.Mock;

  beforeEach(() => {
    appStateListeners = [];
    removeSpy = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      appStateListeners.push(listener as (state: AppStateStatus) => void);
      return { remove: removeSpy } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    location.watchOwnPosition.mockReset();
    location.hasLocationPermission.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const becomeActive = async () => {
    await act(async () => {
      for (const listener of appStateListeners) listener('active');
    });
  };

  test('verweigert → zurück in der App mit erteilter Berechtigung: Freigabe startet ohne erneuten Dialog', async () => {
    mockStatus = 'active';
    location.watchOwnPosition.mockResolvedValueOnce({ problem: 'permission' }).mockImplementation(async (onPosition: (p: object) => void) => {
      onPosition({ lat: 50, lng: 7, heading: null, speed: null });
      return { watch: { stop: jest.fn() } };
    });
    location.hasLocationPermission.mockResolvedValueOnce(false).mockResolvedValue(true);

    const { current, view } = await renderProvider('b8');
    await waitFor(() => expect(current().convoy.locationProblem).toBe('permission'));
    expect(location.watchOwnPosition).toHaveBeenCalledTimes(1);

    // Noch nicht erlaubt: kein neuer Versuch (sonst erschiene der Systemdialog bei jedem App-Wechsel)
    await becomeActive();
    expect(location.hasLocationPermission).toHaveBeenCalledTimes(1);
    expect(location.watchOwnPosition).toHaveBeenCalledTimes(1);

    // In den Einstellungen erlaubt
    await becomeActive();
    await waitFor(() => expect(location.watchOwnPosition).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(current().convoy.locationProblem).toBeNull());
    expect(current().convoy.ownPosition).not.toBeNull();

    // Läuft die Freigabe, löst ein weiterer Wechsel nichts aus; beim Abbau wird der Listener entfernt
    await becomeActive();
    expect(location.watchOwnPosition).toHaveBeenCalledTimes(2);
    await view.unmount();
    expect(removeSpy).toHaveBeenCalled();
  });

  test('GPS nicht verfügbar → beim Zurückkehren direkt erneut versuchen', async () => {
    mockStatus = 'active';
    location.watchOwnPosition.mockResolvedValueOnce({ problem: 'unavailable' }).mockResolvedValue({ watch: { stop: jest.fn() } });
    const { current } = await renderProvider('b8b');
    await waitFor(() => expect(current().convoy.locationProblem).toBe('unavailable'));
    await becomeActive();
    await waitFor(() => expect(location.watchOwnPosition).toHaveBeenCalledTimes(2));
    expect(location.hasLocationPermission).not.toHaveBeenCalled();
    await waitFor(() => expect(current().convoy.locationProblem).toBeNull());
  });
});

describe('bannerForEvent: member_unbanned', () => {
  const event = (createdBy: string): ConvoyEvent => ({
    id: 'e1',
    convoy_id: 'c1',
    created_by: createdBy,
    type: 'member_unbanned',
    payload: { user_id: 'ben', display_name: 'Ben' },
    created_at: new Date().toISOString(),
  });

  test('Bestätigung nur für den Ersteller, der aufgehoben hat; sonst kein Banner', () => {
    expect(bannerForEvent(event('me'), 'me')).toEqual({ text: 'Sperre für Ben aufgehoben. Ben kann wieder beitreten.', tone: 'success' });
    expect(bannerForEvent(event('boss'), 'me')).toBeNull();
  });
});
