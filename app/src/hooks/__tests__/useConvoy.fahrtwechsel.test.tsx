// Bugs #10 und #11: Beim Wechsel zur nächsten Fahrt in derselben Kolonne bleibt kein Zustand der alten Fahrt übrig.
// #11: Live-Positionen (auch späte Broadcasts) werden mit dem Fahrtende gelöscht (NFA-04).
// #10: Der Demo-Modus endet mit der Fahrt; Pausieren und Fortsetzen behalten ihn (Changelog_V1-V2.md).
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import type { LivePosition } from '@/lib/types';
import { ConvoyProvider, useConvoy } from '../useConvoy';

type Handler = { type: string; filter: { event?: string; table?: string; filter?: string }; cb: (payload: unknown) => void };
type FakeChannel = { topic: string; state: 'closed' | 'joined' | 'leaving' | 'removed'; handlers: Handler[] };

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
        on(type: string, filter: Handler['filter'], cb: (payload: unknown) => void) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb: (state: string) => void) {
          if (ch.state !== 'closed') return ch;
          ch.state = 'joined';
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

let mockStatus: 'planned' | 'active' | 'ended' = 'active';
let mockPaused = false;

const bundleOf = () => ({
  convoy: { id: 'c1', name: 'Test', status: mockStatus, route_geometry: null, created_by: 'boss' },
  members: [
    { convoy_id: 'c1', user_id: 'me', role: 'member', sharing_paused: mockPaused, profile: null },
    { convoy_id: 'c1', user_id: 'boss', role: 'owner', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'a', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'b', role: 'member', sharing_paused: false, profile: null },
  ],
  permissions: {},
  waypoints: [],
  inviteCode: null,
  lastEvent: null,
  trips: [],
  bans: [],
});

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async () => bundleOf()),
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

type DemoOptions = { onModeChange: (mode: string) => void; initialMode?: string };
jest.mock('@/services/demoDriveService', () => ({
  startDemoDrive: jest.fn((options: DemoOptions) => ({
    stop: jest.fn(),
    // wie der echte Treiber: Moduswechsel wird über onModeChange gemeldet
    setMode: (mode: string) => options.onModeChange(mode),
  })),
}));

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;
const fetchPositions = jest.requireMock('@/services/convoyService').fetchPositions as jest.Mock;
const watchOwnPosition = jest.requireMock('@/services/locationService').watchOwnPosition as jest.Mock;
const startDemoDrive = jest.requireMock('@/services/demoDriveService').startDemoDrive as jest.Mock;

type Convoy = ReturnType<typeof useConvoy>;

function Probe({ onContext }: { onContext: (value: Convoy) => void }) {
  const convoy = useConvoy();
  useEffect(() => {
    onContext(convoy);
  });
  return <Text>{convoy.bundle?.convoy.name ?? 'lädt'}</Text>;
}

async function renderProvider(convoyId: string) {
  let latest: Convoy | null = null;
  const view = await render(
    <ConvoyProvider convoyId={convoyId} userId="me">
      <Probe onContext={(value) => (latest = value)} />
    </ConvoyProvider>,
  );
  await waitFor(() => expect(latest!.bundle).not.toBeNull());
  await waitFor(() => expect(channels.find((c) => c.topic === `realtime:convoy:${convoyId}` && c.state === 'joined')).toBeDefined());
  return { current: () => latest!, view };
}

const flush = () => new Promise((r) => setTimeout(r, 30));

/** Status (bzw. eigene Pause) auf dem Server ändern und neu laden, wie nach einem postgres_changes-Event */
async function serverChange(current: () => Convoy, change: () => void) {
  change();
  await act(async () => {
    await current().reload();
  });
  await act(flush);
}

/** pos-Broadcast an alle Handler des Kolonnen-Kanals, auch eines gerade verlassenen (späte Nachricht) */
async function broadcast(convoyId: string, payload: { user_id: string; lat: number; lng: number }) {
  await act(async () => {
    for (const ch of channels.filter((c) => c.topic === `realtime:convoy:${convoyId}`)) {
      for (const h of ch.handlers) if (h.type === 'broadcast' && h.filter.event === 'pos') h.cb({ payload });
    }
  });
}

const row = (userId: string, lat: number, lng: number, lastSeen: number): LivePosition => ({
  userId,
  lat,
  lng,
  heading: null,
  speed: null,
  lastSeen,
});

beforeEach(() => {
  mockStatus = 'active';
  mockPaused = false;
  fetchPositions.mockReset();
  fetchPositions.mockResolvedValue([]);
  watchOwnPosition.mockClear();
  startDemoDrive.mockClear();
});

describe('#11: Positionen der letzten Fahrt erscheinen bei der nächsten Fahrt nicht wieder', () => {
  test('active → ended → active ohne DB-Zeilen: keine fremden Positionen der alten Fahrt', async () => {
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now())]);
    const { current, view } = await renderProvider('p1');
    await waitFor(() => expect(current().positions.a).toBeDefined());
    await broadcast('p1', { user_id: 'b', lat: 50.2, lng: 7.2 });
    expect(current().positions.b).toBeDefined();

    await serverChange(current, () => (mockStatus = 'ended'));
    expect(current().positions).toEqual({});

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    expect(current().positions.b).toBeUndefined();
    await view.unmount();
  });

  test('active (A, B) → ended → planned → active, DB liefert nur B neu: nur B mit neuen Koordinaten', async () => {
    const t0 = Date.now();
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, t0), row('b', 50.2, 7.2, t0)]);
    const { current, view } = await renderProvider('p2');
    await waitFor(() => expect(current().positions.b).toBeDefined());
    expect(current().positions.a).toBeDefined();

    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'planned'));
    // Ältere lastSeen als der alte Eintrag: ohne Leeren gewönne der alte Stand
    fetchPositions.mockResolvedValueOnce([row('b', 51, 8, t0 - 60_000)]);
    await serverChange(current, () => (mockStatus = 'active'));

    await waitFor(() => expect(current().positions.b).toMatchObject({ lat: 51, lng: 8 }));
    expect(current().positions.a).toBeUndefined();
    await view.unmount();
  });

  test.each(['ended', 'planned'] as const)('ein pos-Broadcast bei Status %s erscheint auch nach dem nächsten active nicht', async (between) => {
    const { current, view } = await renderProvider(`p3-${between}`);
    await serverChange(current, () => (mockStatus = 'ended'));
    if (between === 'planned') await serverChange(current, () => (mockStatus = 'planned'));

    await broadcast(`p3-${between}`, { user_id: 'a', lat: 50.1, lng: 7.1 });

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    await view.unmount();
  });

  test('bei aktiver Fahrt: Broadcasts werden übernommen, neuere lastSeen gewinnt gegen ältere DB-Zeile', async () => {
    let resolveFetch: (rows: LivePosition[]) => void = () => undefined;
    fetchPositions.mockImplementationOnce(() => new Promise((r) => (resolveFetch = r)));
    const { current, view } = await renderProvider('p4');
    await broadcast('p4', { user_id: 'a', lat: 52, lng: 9 });
    await act(async () => resolveFetch([row('a', 50, 7, Date.now() - 60_000), row('b', 50.2, 7.2, Date.now())]));
    await act(flush);
    expect(current().positions.a).toMatchObject({ lat: 52, lng: 9 });
    expect(current().positions.b).toMatchObject({ lat: 50.2, lng: 7.2 });
    await view.unmount();
  });

  test('eine nach Fahrtende eintreffende Antwort von fetchPositions füllt den geleerten Stand nicht wieder', async () => {
    let resolveFetch: (rows: LivePosition[]) => void = () => undefined;
    fetchPositions.mockImplementationOnce(() => new Promise((r) => (resolveFetch = r)));
    const { current, view } = await renderProvider('p5');
    await serverChange(current, () => (mockStatus = 'ended'));
    await act(async () => resolveFetch([row('a', 50.1, 7.1, Date.now())]));
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    await view.unmount();
  });
});

describe('#10: Demo-Modus startet bei der nächsten Fahrt nicht automatisch wieder', () => {
  test('active mit Demo → ended → planned → active: Demo aus, GPS statt startDemoDrive', async () => {
    const { current, view } = await renderProvider('d1');
    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');
    expect(startDemoDrive).toHaveBeenCalledTimes(1);

    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'planned'));
    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockStatus = 'active'));

    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    expect(watchOwnPosition).toHaveBeenCalled();
    await view.unmount();
  });

  test('Pausieren und Fortsetzen während aktiver Fahrt behalten den (geänderten) Demo-Modus', async () => {
    const { current, view } = await renderProvider('d2');
    await act(async () => current().demo.start());
    await act(flush);
    await act(async () => current().demo.setMode('hold'));
    expect(current().demo.mode).toBe('hold');

    await serverChange(current, () => (mockPaused = true));
    expect(current().demo.mode).toBeNull();

    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockPaused = false));
    expect(current().demo.mode).toBe('hold');
    expect(startDemoDrive).toHaveBeenCalledTimes(2);
    expect(startDemoDrive.mock.calls[1][0].initialMode).toBe('hold');
    expect(watchOwnPosition).not.toHaveBeenCalled();
    await view.unmount();
  });
});
